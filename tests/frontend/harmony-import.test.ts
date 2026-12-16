import test from "node:test";
import assert from "node:assert/strict";
import "../../custom_components/sofabaton_x1s/www/src/components/harmony-import";
import "../../custom_components/sofabaton_x1s/www/src/tabs/backup-tab";
import "../../custom_components/sofabaton_x1s/www/src/control-panel-translations";
import { setToolsCardLanguage, TOOLS_CARD_STRINGS } from "../../custom_components/sofabaton_x1s/www/src/strings";
import {
  HarmonyImportController,
  answersFromDrafts,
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
        { id: "hue:bridge", kind: "hue_key", device: "Philips Hue", device_class: "wifi_hue", ip: "192.0.2.20" },
      ],
      offers: [{ id: "http:7", device: "AV Receiver", family: "denon_marantz", title: "Denon / Marantz receiver (HTTP)", port: 80, matched: 9, total: 9, ssdp_target: "urn:x" }],
      ...overrides,
    },
    paired: [],
    report: { devices: 14 },
  };
}

class FakeBackend implements HarmonyImportBackend {
  calls: Array<[string, unknown]> = [];
  pairError: (Error & { code?: string }) | null = null;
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
    return { target_id: targetId, match: this.match, candidates: [{ ip: "192.0.2.61", server: "Roku" }] };
  }

  async pairHue(sessionId: string, needId: string, ip?: string) {
    this.calls.push(["pair", { needId, ip }]);
    if (this.pairError) throw this.pairError;
    return { need_id: needId, paired: true, ip: ip ?? "" };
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

test("answers keep valid addresses, and offers only when switched on", () => {
  const answers = answersFromDrafts({
    "ip:a": { ip: "192.0.2.5", port: "", enabled: false },
    "ip:b": { ip: "roku.local", port: "", enabled: false },
    "http:1": { ip: "192.0.2.6", port: "8080", enabled: true },
    "http:2": { ip: "192.0.2.7", port: "80", enabled: false },
    "hue:bridge": { ip: "192.0.2.20", port: "", enabled: false },
  });
  assert.deepEqual(answers, { "ip:a": { ip: "192.0.2.5" }, "http:1": { ip: "192.0.2.6", port: 8080 } });
  assert.equal(isIpv4("192.168.1.20"), true);
  assert.equal(isIpv4("256.1.1.1"), false);
  assert.equal(isIpv4("192.168.1"), false);
});

test("reasons, groups and counts read the account", () => {
  setToolsCardLanguage("en");
  const S = TOOLS_CARD_STRINGS.harmony;
  assert.equal(reasonText("unrenderable:unknown_protocol"), S.reasonUnknownProtocol);
  assert.equal(reasonText("bluetooth_only"), S.reasonBluetooth);
  assert.equal(reasonText("something:new"), S.reasonOther);
  const device = convertResult().account.devices[0];
  assert.deepEqual(notImportedGroups(device.commands), [{ reason: S.reasonUnknownProtocol, names: ["Source"] }]);
  // Mute and its Mute Off count as one Harmony command.
  assert.deepEqual(commandCounts(device), { imported: 2, total: 3 });
  assert.deepEqual(summaryCounts(convertResult().account), { ready: 1, needs: 2, offers: 1, skipped: 1 });
});

test("choosing a file uploads, converts and shows the review", async () => {
  setToolsCardLanguage("en");
  const backend = new FakeBackend();
  const element = await reviewedElement(backend);
  assert.deepEqual(backend.calls.slice(0, 2), [["upload", "stock.tar.gz"], ["convert", {}]]);
  assert.equal(element.controller.step, "review");
  const text = templateText(element.render());
  const S = TOOLS_CARD_STRINGS.harmony;
  for (const expected of [S.convertedFor("X1S"), S.readyChip(1), S.needsChip(2), "Roku Express",
    "Philips Hue", S.hueSteps, "AV Receiver", S.offerToggle, S.commandsCount(2, 3), S.reasonBluetooth, S.continueToRestore]) {
    assert.ok(text.includes(expected), expected);
  }
  // Drafts start from what the backup knows: the bridge's address, the template's port.
  assert.equal(element.controller.drafts["hue:bridge"].ip, "192.0.2.20");
  assert.equal(element.controller.drafts["http:7"].port, "80");
});

test("find on network fills the address and converts with it", async () => {
  const backend = new FakeBackend();
  const element = await reviewedElement(backend);
  await element.controller.find("ip:uuid:roku:ecp:abc");
  assert.deepEqual(backend.calls.at(-1), ["convert", { "ip:uuid:roku:ecp:abc": { ip: "192.0.2.61" } }]);
  assert.equal(element.controller.notes["ip:uuid:roku:ecp:abc"], TOOLS_CARD_STRINGS.harmony.foundAt("192.0.2.61"));
  backend.match = null;
  await element.controller.find("ip:uuid:roku:ecp:abc");
  assert.equal(element.controller.notes["ip:uuid:roku:ecp:abc"], TOOLS_CARD_STRINGS.harmony.pickCandidate);
  assert.deepEqual(element.controller.candidates["ip:uuid:roku:ecp:abc"], [{ ip: "192.0.2.61", server: "Roku" }]);
});

test("a typed address must be IPv4 before it is used", async () => {
  const backend = new FakeBackend();
  const element = await reviewedElement(backend);
  const before = backend.calls.length;
  element.controller.setDraft("ip:uuid:roku:ecp:abc", { ip: "roku.local" });
  await element.controller.use("ip:uuid:roku:ecp:abc");
  assert.equal(backend.calls.length, before);
  assert.equal(element.controller.notes["ip:uuid:roku:ecp:abc"], TOOLS_CARD_STRINGS.harmony.invalidIp);
});

test("pairing reports the link button and converts once paired", async () => {
  const backend = new FakeBackend();
  const element = await reviewedElement(backend);
  const need = convertResult().account.needs[1];
  backend.pairError = Object.assign(new Error("press it"), { code: "link_button" });
  await element.controller.pair(need);
  assert.equal(element.controller.notes[need.id], TOOLS_CARD_STRINGS.harmony.pairLinkButton);
  backend.pairError = null;
  await element.controller.pair(need);
  assert.deepEqual(backend.calls.filter(([name]) => name === "pair").at(-1), ["pair", { needId: need.id, ip: "192.0.2.20" }]);
  assert.equal(element.controller.notes[need.id], TOOLS_CARD_STRINGS.harmony.paired);
  assert.equal(backend.calls.at(-1)?.[0], "convert");
});

test("an offer joins the answers only when switched on", async () => {
  const backend = new FakeBackend();
  const element = await reviewedElement(backend);
  const offer = convertResult().account.offers[0];
  element.controller.setDraft(offer.id, { ip: "192.0.2.40" });
  await element.controller.toggleOffer(offer, true);
  assert.equal(element.controller.canContinue, false);
  await element.controller.use(offer.id);
  assert.deepEqual(backend.calls.at(-1), ["convert", { "http:7": { ip: "192.0.2.40", port: 80 } }]);
  await element.controller.toggleOffer(offer, false);
  assert.deepEqual(backend.calls.at(-1), ["convert", {}]);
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

test("receiver drafts stay private to their row until applied, and block handover", async () => {
  const backend = new FakeBackend();
  const element = await reviewedElement(backend);
  const c = element.controller as HarmonyImportController;
  const offer = c.offers[0];
  await c.toggleOffer(offer, true);
  c.setDraft(offer.id, { ip: "192.0.2.9" });
  assert.equal(c.bundleDetail(), null);
  await c.find("ip:uuid:roku:ecp:abc");
  assert.deepEqual(backend.calls.at(-1), ["convert", { "ip:uuid:roku:ecp:abc": { ip: "192.0.2.61" } }]);
  assert.equal(c.canContinue, false);
  for (const port of ["", "0", "65536", "1.5", "80abc"]) {
    c.setDraft(offer.id, { port });
    await c.use(offer.id);
    assert.equal(c.notes[offer.id], TOOLS_CARD_STRINGS.harmony.invalidPort);
    assert.equal(c.bundleDetail(), null);
  }
  c.discard(offer.id);
  assert.equal(c.drafts[offer.id].enabled, false);
  assert.ok(c.bundleDetail());
});

test("a failed conversion cannot hand over the former IR result, retry reapplies the receiver", async () => {
  const backend = new FakeBackend();
  const element = await reviewedElement(backend);
  const c = element.controller as HarmonyImportController;
  const offer = c.offers[0];
  await c.toggleOffer(offer, true);
  c.setDraft(offer.id, { ip: "192.0.2.7", port: "8080" });
  backend.convert = async () => { throw new Error("backend prose"); };
  await c.use(offer.id);
  assert.equal(c.error, TOOLS_CARD_STRINGS.harmony.convertFailed);
  assert.equal(c.bundleDetail(), null);
  backend.convert = async (_, answers) => {
    assert.deepEqual(answers, { "http:7": { ip: "192.0.2.7", port: 8080 } });
    return convertResult({ offers: [], devices: [
      { harmony_name: "Receiver", outcome: "imported", reason: "wifi_ip", offer, ip: "192.0.2.7", port: 8080 },
    ] });
  };
  await c.retry();
  assert.ok(c.bundleDetail());
  assert.ok(templateText(element.render()).includes("192.0.2.7:8080"));
  backend.convert = FakeBackend.prototype.convert;
  await c.toggleOffer(offer, false);
  assert.deepEqual(backend.calls.at(-1), ["convert", {}]);
});

test("network-only receivers require setup and have no IR toggle", async () => {
  const backend = new FakeBackend();
  const offer = { ...convertResult().account.offers[0], has_ir: false };
  backend.convert = async () => convertResult({
    offers: [offer], needs: [], devices: [{ harmony_name: "AVR", outcome: "needs", reason: "wifi_ip", offer }],
  }, 0);
  const element = await reviewedElement(backend);
  const text = templateText(element.render());
  assert.ok(text.includes(TOOLS_CARD_STRINGS.harmony.httpRequired));
  assert.ok(!text.includes(TOOLS_CARD_STRINGS.harmony.offerToggle));
  assert.ok(text.includes(TOOLS_CARD_STRINGS.harmony.setupFirst));
  assert.equal(element.controller.canContinue, false);
  element.controller.result = convertResult({ devices: [], offers: [], needs: [] }, 0);
  assert.ok(templateText(element.render()).includes(TOOLS_CARD_STRINGS.harmony.empty));
});

test("resolved rows confirm pairing and show localized assignments and input omissions", async () => {
  setToolsCardLanguage("fr");
  const element = await reviewedElement(new FakeBackend());
  const c = element.controller;
  c.result = convertResult({ offers: [], needs: [], devices: [
    { harmony_name: "Receiver", source_device_id: 1, outcome: "imported", reason: "ir",
      power: { style: "none", imported: false }, inputs: [{ harmony_name: "HDMI 2", outcome: "skip:command_missing" }] },
    { harmony_name: "Bridge", outcome: "imported", reason: "wifi_hue", ip: "192.0.2.19" },
  ] }, 2);
  c.result.bundle.devices[0].button_bindings = [{ button_id: 182, command_name: "VolumeUp" }];
  const S = TOOLS_CARD_STRINGS.harmony;
  const text = templateText(element.render());
  for (const expected of [S.paired, "192.0.2.19", S.noCommands, S.noPower, S.inputSkipped("HDMI 2", S.reasonMissingInput),
    S.buttons, "Volume + → VolumeUp"]) assert.ok(text.includes(expected), expected);
  assert.ok(!text.includes("VOL_UP"));
  setToolsCardLanguage("en");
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

test("pairing distinguishes access, connectivity and expired sessions", async () => {
  const backend = new FakeBackend();
  const c = (await reviewedElement(backend)).controller as HarmonyImportController;
  const need = convertResult().account.needs[1];
  const S = TOOLS_CARD_STRINGS.harmony;
  for (const [code, text] of [["access_denied", S.accessDenied], ["unreachable", S.pairUnreachable], ["other", S.pairFailed]]) {
    backend.pairError = Object.assign(new Error(), { code });
    await c.pair(need);
    assert.equal(c.notes[need.id], text);
  }
  backend.pairError = Object.assign(new Error(), { code: "expired" });
  await c.pair(need);
  assert.equal(c.error, S.expired);
  assert.equal(c.canRetry, false);
  assert.equal(c.bundleDetail(), null);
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
