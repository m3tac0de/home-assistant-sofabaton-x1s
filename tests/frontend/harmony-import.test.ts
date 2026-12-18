import test from "node:test";
import assert from "node:assert/strict";
import "../../custom_components/sofabaton_x1s/www/src/components/harmony-import";
import "../../custom_components/sofabaton_x1s/www/src/tabs/backup-tab";
import "../../custom_components/sofabaton_x1s/www/src/control-panel-translations";
import { setToolsCardLanguage, TOOLS_CARD_STRINGS } from "../../custom_components/sofabaton_x1s/www/src/strings";
import {
  HarmonyImportController,
  answersFrom,
  commandCounts,
  isIpv4,
  notImportedGroups,
  reasonText,
  summaryCounts,
} from "../../custom_components/sofabaton_x1s/www/src/components/harmony-import-state";
import type {
  HarmonyConvertResponse,
  HarmonyImportBackend,
} from "../../custom_components/sofabaton_x1s/www/src/shared/ha-context";

import { ControlPanelApi } from "../../custom_components/sofabaton_x1s/www/src/shared/api/control-panel-api";

const HarmonyElement = customElements.get("sofabaton-harmony-import") as { new (): HTMLElement };
const BackupTabElement = customElements.get("sofabaton-backup-tab") as { new (): HTMLElement };

function templateText(template: unknown): string {
  if (typeof template === "string") return template;
  if (typeof template === "number") return String(template);
  if (Array.isArray(template)) return template.map(templateText).join("");
  if (template && typeof template === "object") {
    const maybe = template as { strings?: unknown[]; values?: unknown[] };
    const strings = maybe.strings ?? [];
    const values = maybe.values ?? [];
    let text = "";
    for (let index = 0; index < strings.length; index += 1) {
      text += templateText(strings[index]);
      if (index < values.length) text += templateText(values[index]);
    }
    return text;
  }
  return "";
}

function convertResult(overrides: Partial<HarmonyConvertResponse["account"]> = {}, devices = 1): HarmonyConvertResponse {
  return {
    filename: "stock.tar.gz",
    hub_version: "X1S",
    bundle: {
      kind: "hub_bundle", schema_version: 5, hub: { version: "X1S" },
      devices: Array.from({ length: devices }, (_, i) => ({ kind: "device_backup", schema_version: 1, device: { device_id: i + 1, name: `TV ${i + 1}`, device_class: "ir" }, commands: [] })),
      activities: [],
    },
    account: {
      hub_version: "X1S",
      summary: { devices_imported: devices, devices_needing_answers: 2, devices_skipped: 1, commands_imported: 9, commands_not_imported: 1 },
      devices: [
        { harmony_name: "Living Room TV", outcome: "imported", reason: "ir", name: "Living Room TV",
          commands: [{ harmony_name: "PowerOn", outcome: "imported", command_id: 1 },
                     { harmony_name: "Mute", outcome: "imported", command_id: 2 },
                     { harmony_name: "Mute", outcome: "imported", command_id: 3, name: "Mute Off" },
                     { harmony_name: "Source", outcome: "unrenderable:unknown_protocol" }],
          power: { style: "discrete", imported: true }, keys: { VOL_UP: "VolumeUp" } },
        { harmony_name: "Shield", outcome: "skipped", reason: "bluetooth_only" },
      ],
      needs: [
        { id: "ip:uuid:roku:ecp:abc", kind: "device_ip", device: "Roku Express", device_class: "wifi_roku", usn: "uuid:roku:ecp:ABC", ssdp_target: "roku:ecp" },
        { id: "ip:device:9", kind: "device_ip", device: "Sonos", device_class: "wifi_sonos" },
      ],
      ...overrides,
    },
    report: { devices: 14 },
  };
}

class FakeBackend implements HarmonyImportBackend {
  calls: Array<[string, unknown]> = [];
  discoverError: (Error & { code?: string }) | null = null;
  match: string | null = "192.0.2.61";

  async upload(file: File) {
    this.calls.push(["upload", file.name]);
    return { session_id: "s1", filename: file.name, devices: 14 };
  }

  async convert(sessionId: string, answers: Record<string, unknown>) {
    this.calls.push(["convert", answers]);
    return convertResult();
  }

  async discover(sessionId: string, targetId: string) {
    this.calls.push(["discover", targetId]);
    if (this.discoverError) throw this.discoverError;
    return { target_id: targetId, match: this.match };
  }

  async forget(sessionId: string) {
    this.calls.push(["forget", sessionId]);
  }
}

async function reviewedElement(backend: FakeBackend) {
  const element = new HarmonyElement() as HTMLElement & Record<string, any>;
  element.backend = backend;
  element.hubVersion = "X1S";
  element.controller.backend = backend;  // what willUpdate does once the element renders
  await element.controller.chooseFile({ name: "stock.tar.gz" } as File);
  return element;
}

test("answers carry the applied addresses", () => {
  assert.deepEqual(answersFrom({ "ip:a": "192.0.2.5", "ip:b": "192.0.2.6" }),
    { "ip:a": { ip: "192.0.2.5" }, "ip:b": { ip: "192.0.2.6" } });
  assert.equal(isIpv4("192.168.1.20"), true);
  assert.equal(isIpv4("256.1.1.1"), false);
  assert.equal(isIpv4("192.168.01.2"), false);
  assert.equal(isIpv4("192.168.1"), false);
});

test("reasons, groups and counts read the account", () => {
  setToolsCardLanguage("en");
  const S = TOOLS_CARD_STRINGS.harmony;
  assert.equal(reasonText("unrenderable:unknown_protocol"), S.reasonUnknownProtocol);
  assert.equal(reasonText("bluetooth_only"), S.reasonBluetooth);
  assert.equal(reasonText("skip:no_rincon_id"), S.reasonSpeakerId);
  assert.equal(reasonText("skip:unknown_action"), S.reasonUnknownAction);
  assert.equal(reasonText("something:new"), S.reasonOther);
  const device = convertResult().account.devices[0];
  assert.deepEqual(notImportedGroups(device.commands), [{ reason: S.reasonUnknownProtocol, names: ["Source"] }]);
  // Mute and its Mute Off count as one Harmony command.
  assert.deepEqual(commandCounts(device), { imported: 2, total: 3 });
  assert.deepEqual(summaryCounts(convertResult().account), { ready: 1, needs: 2, skipped: 1 });
});

test("choosing a file uploads, converts and shows the review", async () => {
  setToolsCardLanguage("en");
  const backend = new FakeBackend();
  const element = await reviewedElement(backend);
  assert.deepEqual(backend.calls.slice(0, 2), [["upload", "stock.tar.gz"], ["convert", {}]]);
  assert.equal(element.controller.step, "review");
  const text = templateText(element.render());
  const S = TOOLS_CARD_STRINGS.harmony;
  for (const expected of [S.convertedFor("X1S"), S.readyChip(1), S.needsChip(2), "Roku Express", "Sonos", S.needIp, S.manualIp,
    S.commandsCount(2, 3), S.reasonBluetooth, S.continueToRestore]) {
    assert.ok(text.includes(expected), expected);
  }
  // Only the Roku the backup names by USN can be looked up.
  assert.equal(text.split(S.findOnNetwork).length - 1, 1);
});

test("find on network applies a match by USN and says when the device is missing", async () => {
  const backend = new FakeBackend();
  const c = (await reviewedElement(backend)).controller as HarmonyImportController;
  const S = TOOLS_CARD_STRINGS.harmony;
  await c.find("ip:uuid:roku:ecp:abc");
  assert.deepEqual(backend.calls.at(-1), ["convert", { "ip:uuid:roku:ecp:abc": { ip: "192.0.2.61" } }]);
  assert.equal(c.notes["ip:uuid:roku:ecp:abc"], S.foundAt("192.0.2.61"));
  assert.equal(c.addresses["ip:uuid:roku:ecp:abc"], "192.0.2.61");
  backend.match = null;
  const before = backend.calls.length;
  await c.find("ip:uuid:roku:ecp:abc");
  assert.equal(c.notes["ip:uuid:roku:ecp:abc"], S.notFound);
  assert.deepEqual(backend.calls.slice(before), [["discover", "ip:uuid:roku:ecp:abc"]]);
  backend.discoverError = Object.assign(new Error(), { code: "other" });
  await c.find("ip:uuid:roku:ecp:abc");
  assert.equal(c.notes["ip:uuid:roku:ecp:abc"], S.discoveryFailed);
  assert.equal(c.finding, null);
});

test("a typed address must be IPv4, and applied addresses travel with later conversions", async () => {
  const backend = new FakeBackend();
  const c = (await reviewedElement(backend)).controller as HarmonyImportController;
  const before = backend.calls.length;
  c.setAddress("ip:device:9", "sonos.local");
  await c.use("ip:device:9");
  assert.equal(backend.calls.length, before);
  assert.equal(c.notes["ip:device:9"], TOOLS_CARD_STRINGS.harmony.invalidIp);
  c.setAddress("ip:device:9", " 192.0.2.70 ");
  await c.use("ip:device:9");
  assert.deepEqual(backend.calls.at(-1), ["convert", { "ip:device:9": { ip: "192.0.2.70" } }]);
  await c.find("ip:uuid:roku:ecp:abc");
  assert.deepEqual(backend.calls.at(-1), ["convert", {
    "ip:device:9": { ip: "192.0.2.70" }, "ip:uuid:roku:ecp:abc": { ip: "192.0.2.61" } }]);
});

test("a failed conversion keeps the previous result; an expired session starts over", async () => {
  const backend = new FakeBackend();
  const c = (await reviewedElement(backend)).controller as HarmonyImportController;
  const S = TOOLS_CARD_STRINGS.harmony;
  backend.convert = async () => { throw new Error("backend prose"); };
  c.setAddress("ip:device:9", "192.0.2.70");
  await c.use("ip:device:9");
  assert.equal(c.error, null);
  assert.equal(c.notes["ip:device:9"], S.applyFailed("Sonos"));
  assert.equal(c.step, "review");
  assert.equal(c.bundleDetail(), null);
  c.setAddress("ip:device:9", "");
  assert.ok(c.bundleDetail());
  await c.find("ip:uuid:roku:ecp:abc");
  assert.equal(c.notes["ip:uuid:roku:ecp:abc"], S.applyFailed("Roku Express"));
  assert.equal(c.bundleDetail(), null);
  c.setAddress("ip:device:9", "192.0.2.70");
  backend.convert = async () => { throw Object.assign(new Error(), { code: "expired" }); };
  await c.use("ip:device:9");
  assert.equal(c.step, "choose");
  assert.equal(c.error, S.expired);
  assert.equal(c.bundleDetail(), null);
});

test("unapplied addresses and stale conversions cannot reach the restore picker", async () => {
  const backend = new FakeBackend();
  const element = await reviewedElement(backend);
  const c = element.controller as HarmonyImportController;
  const S = TOOLS_CARD_STRINGS.harmony;
  c.setAddress("ip:device:9", "192.0.2.70");
  assert.equal(c.bundleDetail(), null);
  assert.ok(templateText(element.render()).includes(S.pendingIp));
  c.setAddress("ip:device:9", "");
  assert.ok(c.bundleDetail());
  backend.convert = async () => { throw new Error(); };
  await c.setDestination("X2");
  assert.equal(c.bundleDetail(), null);
  assert.equal(c.error, S.modelFailed("X2", "X1S"));
  const text = templateText(element.render());
  assert.ok(text.includes(TOOLS_CARD_STRINGS.activities.retry));
  assert.ok(!text.includes(S.convertedFor("X1S")));
  const next = convertResult();
  next.hub_version = next.account.hub_version = "X2";
  backend.convert = async () => next;
  await c.convert();
  assert.equal(c.bundleDetail(), null);
  next.bundle.hub!.version = "X2";
  await c.convert();
  assert.equal(c.error, null);
  assert.equal(c.bundleDetail()?.bundle.hub?.version, "X2");
});

test("an expired session during a lookup starts over", async () => {
  const backend = new FakeBackend();
  const c = (await reviewedElement(backend)).controller as HarmonyImportController;
  backend.discoverError = Object.assign(new Error(), { code: "expired" });
  await c.find("ip:uuid:roku:ecp:abc");
  assert.equal(c.step, "choose");
  assert.equal(c.error, TOOLS_CARD_STRINGS.harmony.expired);
});

test("continue hands the bundle over and cancel forgets the session", async () => {
  const backend = new FakeBackend();
  const element = await reviewedElement(backend);
  const seen: string[] = [];
  element.addEventListener("harmony-bundle", (event: Event) => seen.push((event as CustomEvent).detail.filename));
  element.addEventListener("harmony-cancel", () => seen.push("cancel"));
  element._continue();
  element._cancel();
  assert.deepEqual(seen, ["stock.tar.gz", "cancel"]);
  assert.deepEqual(backend.calls.at(-1), ["forget", "s1"]);
});

test("the Backup tab offers the import and restores a Harmony bundle merge-only", () => {
  setToolsCardLanguage("en");
  const S = TOOLS_CARD_STRINGS;
  const tab = new BackupTabElement() as HTMLElement & Record<string, any>;
  tab.hub = { entry_id: "hub-1", version: "X1S" };
  assert.ok(templateText(tab._renderRestoreSectionContent()).includes(S.harmony.importButton));
  tab._onHarmonyBundle(new CustomEvent("harmony-bundle", { detail: { bundle: convertResult().bundle, filename: "stock.tar.gz", account: convertResult().account } }));
  assert.equal(tab._restoreFromHarmony, true);
  assert.equal(tab._restoreMode, "merge");
  assert.equal(tab._restoreFilename, "stock.tar.gz");
  const text = templateText(tab._renderRestoreSectionContent());
  assert.ok(text.includes(S.harmony.fromHarmony));
  assert.ok(!text.includes(S.backup.eraseExisting));
});

test("the Harmony copy is translated", () => {
  for (const [locale, expected] of [["de-DE", "Aus Harmony importieren"], ["nl-NL", "Importeren uit Harmony"],
    ["fr-FR", "Importer depuis Harmony"], ["es-ES", "Importar de Harmony"], ["zh-Hans", "从 Harmony 导入"]] as const) {
    setToolsCardLanguage(locale);
    assert.equal(TOOLS_CARD_STRINGS.harmony.importButton, expected);
  }
  setToolsCardLanguage("en");
});

test("device rows show a network device's address and localized assignments and input omissions", async () => {
  setToolsCardLanguage("fr");
  const element = await reviewedElement(new FakeBackend());
  const c = element.controller;
  c.result = convertResult({ needs: [], devices: [
    { harmony_name: "Receiver", source_device_id: 1, outcome: "imported", reason: "ir",
      power: { style: "none", imported: false }, inputs: [{ harmony_name: "HDMI 2", outcome: "skip:command_missing" }] },
    { harmony_name: "Roku", outcome: "imported", reason: "wifi_roku", ip: "192.0.2.19" },
  ] }, 2);
  c.result.bundle.devices[0].button_bindings = [{ button_id: 182, command_name: "VolumeUp" }];
  const S = TOOLS_CARD_STRINGS.harmony;
  const text = templateText(element.render());
  for (const expected of [S.address("192.0.2.19"), S.noCommands, S.noPower, S.inputSkipped("HDMI 2", S.reasonMissingInput),
    S.buttons, "Volume + → VolumeUp"]) assert.ok(text.includes(expected), expected);
  assert.ok(!text.includes("VOL_UP"));
  setToolsCardLanguage("en");
});

test("an empty backup says so and cannot continue", async () => {
  const backend = new FakeBackend();
  backend.convert = async () => convertResult({ devices: [], needs: [] }, 0);
  const element = await reviewedElement(backend);
  assert.ok(templateText(element.render()).includes(TOOLS_CARD_STRINGS.harmony.empty));
  assert.equal(element.controller.canContinue, false);
});

test("the HA upload adapter preserves error codes and localizes the response", async () => {
  setToolsCardLanguage("fr");
  const c = new HarmonyImportController();
  const S = TOOLS_CARD_STRINGS.harmony;
  for (const [code, expected] of Object.entries({
    too_large: S.tooLarge, unsupported_format: S.unsupportedFormat, unrecognized_format: S.unrecognized,
    invalid_json: S.invalidJson, corrupt_archive: S.damagedBackup, no_device_list: S.noDeviceList,
  })) {
    c.backend = new ControlPanelApi({
      fetchWithAuth: async () => ({ ok: false, status: 400, json: async () => ({ code, message: "private details" }) }),
    } as any).harmonyBackend("hub");
    await c.chooseFile({ name: "bad.json" } as File);
    assert.equal(c.error, expected);
  }
  setToolsCardLanguage("en");
});

test("copy confirms only a successful write and provides selectable JSON on failure", async () => {
  const element = await reviewedElement(new FakeBackend());
  const c = element.controller;
  const original = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  try {
    for (const clipboard of [undefined, { writeText: async () => { throw new Error(); } }]) {
      Object.defineProperty(globalThis, "navigator", { value: { clipboard }, configurable: true });
      await c.copyReport();
      assert.equal(c.copied, false);
      assert.ok(templateText(element.render()).includes(TOOLS_CARD_STRINGS.harmony.copyFailed));
      assert.deepEqual(JSON.parse(c.reportText), { devices: 14 });
    }
    let written = "";
    Object.defineProperty(globalThis, "navigator", { value: { clipboard: { writeText: async (s: string) => { written = s; } } }, configurable: true });
    await c.copyReport();
    assert.equal(c.copied, true);
    assert.equal(c.copyFailed, false);
    assert.equal(written, c.reportText);
  } finally {
    if (original) Object.defineProperty(globalThis, "navigator", original);
    else Reflect.deleteProperty(globalThis, "navigator");
  }
});

test("summary labels and lists follow each locale at zero, one and two", () => {
  for (const lang of ["en", "en-GB", "de", "es", "fr", "nl", "zh-Hans"]) {
    setToolsCardLanguage(lang);
    const { harmony: S, backup } = TOOLS_CARD_STRINGS;
    if (lang === "en-GB") assert.match(S.intro, /recognised commands/);
    for (const n of [0, 1, 2]) {
      for (const label of [S.readyChip, S.skippedChip, S.needsChip]) assert.ok(label(n).includes(String(n)));
      assert.ok(S.commandsCount(n, 3).includes(`${n}/3`));
    }
    const names = backup.commandLine("TV", ["A", "B"]);
    if (lang === "fr") assert.equal(names, "TV : A, B");
    if (lang === "zh-Hans") assert.equal(names, "TV：A、B");
  }
  setToolsCardLanguage("en");
});
