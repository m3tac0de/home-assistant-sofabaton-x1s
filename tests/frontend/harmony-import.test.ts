import test from "node:test";
import assert from "node:assert/strict";
import "../../custom_components/sofabaton_x1s/www/src/tabs/backup-tab";
import "../../custom_components/sofabaton_x1s/www/src/control-panel-translations";
import { setToolsCardLanguage, TOOLS_CARD_STRINGS } from "../../custom_components/sofabaton_x1s/www/src/strings";
import {
  HarmonyImportController,
  answersFrom,
  commandCounts,
  deviceSummary,
  harmonyRows,
  isIpv4,
  notImportedGroups,
  readPickedBackup,
  reasonText,
} from "../../custom_components/sofabaton_x1s/www/src/components/harmony-import-state";
import type {
  HarmonyAnswer,
  HarmonyConvertResponse,
  HarmonyDeviceReport,
  HarmonyImportBackend,
} from "../../custom_components/sofabaton_x1s/www/src/shared/ha-context";

import { ControlPanelApi } from "../../custom_components/sofabaton_x1s/www/src/shared/api/control-panel-api";

const BackupTabElement = customElements.get("sofabaton-backup-tab") as { new (): HTMLElement };
const ROKU = "ip:uuid:roku:ecp:abc";
const SONOS = "ip:device:9";
const gzip = () => new File([new Uint8Array([0x1f, 0x8b, 8, 0])], "stock.tar.gz");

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

/** A conversion the way the backend makes one: the devices keep the backup's order
 *  and the imported ones are numbered from 1, so an answered need renumbers the rest. */
function convertResult(answers: Record<string, HarmonyAnswer> = {}, model = "X1S"): HarmonyConvertResponse {
  const command = { harmony_name: "Play", outcome: "imported", command_id: 1 };
  const network = (id: string, name: string, reason: string): HarmonyDeviceReport => answers[id]
    ? { harmony_name: name, name, outcome: "imported", reason, ip: answers[id].ip, commands: [command] }
    : { harmony_name: name, outcome: "needs", reason };
  const devices: HarmonyDeviceReport[] = [
    network(ROKU, "Roku Express", "wifi_roku"),
    { harmony_name: "Living Room TV", outcome: "imported", reason: "ir", name: "Living Room TV",
      commands: [{ harmony_name: "PowerOn", outcome: "imported", command_id: 1 },
                 { harmony_name: "Mute", outcome: "imported", command_id: 2 },
                 { harmony_name: "Mute", outcome: "imported", command_id: 3, name: "Mute Off" },
                 { harmony_name: "Source", outcome: "unrenderable:unknown_protocol" }],
      inputs: [{ harmony_name: "HDMI 1", outcome: "imported" }, { harmony_name: "HDMI 2", outcome: "skip:command_missing" }],
      power: { style: "discrete", imported: true } },
    { harmony_name: "Shield", outcome: "skipped", reason: "bluetooth_only" },
    network(SONOS, "Sonos", "wifi_sonos"),
    { harmony_name: "Receiver", outcome: "imported", reason: "ir", name: "Receiver", commands: [], power: { style: "none", imported: false } },
  ];
  const imported = devices.filter((device) => device.outcome === "imported");
  imported.forEach((device, i) => { device.source_device_id = i + 1; });
  return {
    filename: "stock.tar.gz",
    hub_version: model,
    bundle: {
      kind: "hub_bundle", schema_version: 5, hub: { version: model },
      devices: imported.map((device) => ({ kind: "device_backup", schema_version: 1,
        device: { device_id: device.source_device_id, name: device.name, device_class: device.reason }, commands: [],
        button_bindings: device.name === "Living Room TV" ? [{ button_id: 182, command_name: "VolumeUp" }] : [] })),
      activities: [],
    } as unknown as HarmonyConvertResponse["bundle"],
    account: {
      hub_version: model,
      summary: { devices_imported: imported.length, devices_needing_answers: 0, devices_skipped: 1, commands_imported: 3, commands_not_imported: 1 },
      devices,
      needs: [
        { id: ROKU, kind: "device_ip", device: "Roku Express", device_class: "wifi_roku", usn: "uuid:roku:ecp:ABC", ssdp_target: "roku:ecp" },
        { id: SONOS, kind: "device_ip", device: "Sonos", device_class: "wifi_sonos" },
      ].filter((need) => !answers[need.id]),
    },
    report: { devices: 14 },
  };
}

class FakeBackend implements HarmonyImportBackend {
  calls: Array<[string, unknown]> = [];
  discoverError: (Error & { code?: string }) | null = null;
  match: string | null = "192.0.2.61";
  model = "X1S";

  async upload(file: File) {
    this.calls.push(["upload", file.name]);
    return { session_id: "s1", filename: file.name, devices: 14 };
  }

  async convert(_sessionId: string, answers: Record<string, HarmonyAnswer>) {
    this.calls.push(["convert", answers]);
    return convertResult(answers, this.model);
  }

  async discover(_sessionId: string, targetId: string) {
    this.calls.push(["discover", targetId]);
    if (this.discoverError) throw this.discoverError;
    return { target_id: targetId, match: this.match };
  }

  async forget(sessionId: string) {
    this.calls.push(["forget", sessionId]);
  }
}

async function converted(backend: FakeBackend): Promise<HarmonyImportController> {
  const c = new HarmonyImportController();
  c.backend = backend;
  await c.setDestination("X1S");
  await c.chooseFile(gzip());
  return c;
}

const names = (c: HarmonyImportController) => c.result!.bundle.devices
  .filter((item) => c.selectedIds.includes(Number(item.device?.device_id))).map((item) => item.device?.name);

/** A Backup tab on its Restore section, over a fake hass that converts. */
function backupTab(backend = new FakeBackend()) {
  const restores: Array<Record<string, any>> = [];
  const tab = new BackupTabElement() as HTMLElement & Record<string, any>;
  tab.hub = { entry_id: "hub-1", version: "X1S" };
  tab.hass = {
    fetchWithAuth: async (path: string, init: { body: File }) => ({ ok: true, status: 200, json: async () => backend.upload(init.body) }),
    callWS: async (message: Record<string, any>) => {
      switch (message.type) {
        case "sofabaton_x1s/harmony/convert": return backend.convert(message.session_id, message.answers);
        case "sofabaton_x1s/harmony/discover": return backend.discover(message.session_id, message.target_id);
        case "sofabaton_x1s/harmony/forget": return backend.forget(message.session_id);
        case "sofabaton_x1s/backup/restore": restores.push(message); return { operation_id: "op-1" };
        default: throw new Error(String(message.type));
      }
    },
    connection: { subscribeMessage: async () => () => undefined },
  };
  tab._discardEditSession = () => undefined;
  return { tab, backend, restores, pick: (file: File) => tab._handleFilePicked({ currentTarget: { files: [file], value: "x" } }),
    text: () => templateText(tab._renderRestoreSectionContent()) };
}

const SOFABATON = { kind: "hub_bundle", schema_version: 5, hub: { version: "X1S" }, activities: [],
  devices: [{ kind: "device_backup", schema_version: 1, device: { device_id: 7, name: "Projector", device_class: "ir" }, commands: [] }] };
const jsonFile = (document: unknown, name = "backup.json", prefix = "") => new File([prefix + JSON.stringify(document)], name);

test("the picker tells a Harmony backup from a Sofabaton one by its content", async () => {
  setToolsCardLanguage("en");
  const S = TOOLS_CARD_STRINGS.harmony;
  const tar = new Uint8Array(512);
  tar.set(new TextEncoder().encode("ustar"), 257);
  for (const file of [gzip(), new File([tar], "download"), new File(["damaged"], "stock.TAR"),
    jsonFile({ format: "harmony-owner-bundle-v3", files: {} }), jsonFile({ DevicesWithFeatures: [] }, "DeviceList.json", "\ufeff")]) {
    assert.equal((await readPickedBackup(file)).kind, "harmony", file.name);
  }
  assert.deepEqual(await readPickedBackup(jsonFile(SOFABATON)), { kind: "sofabaton", document: SOFABATON });
  await assert.rejects(readPickedBackup(jsonFile({ devices: [] })), { message: S.unsupportedFormat });
  for (const file of [new File(["holiday notes"], "notes.json"), jsonFile([]), jsonFile(null), jsonFile({ hello: 1 })]) {
    await assert.rejects(readPickedBackup(file), { message: S.unknownFile });
  }
});

test("answers carry the applied addresses", () => {
  assert.deepEqual(answersFrom({ "ip:a": "192.0.2.5", "ip:b": "192.0.2.6" }),
    { "ip:a": { ip: "192.0.2.5" }, "ip:b": { ip: "192.0.2.6" } });
  assert.equal(isIpv4("192.168.1.20"), true);
  assert.equal(isIpv4("256.1.1.1"), false);
  assert.equal(isIpv4("192.168.01.2"), false);
  assert.equal(isIpv4("192.168.1"), false);
});

test("reasons, rows and counts read the account", () => {
  setToolsCardLanguage("en");
  const S = TOOLS_CARD_STRINGS.harmony;
  assert.equal(reasonText("unrenderable:unknown_protocol"), S.reasonUnknownProtocol);
  assert.equal(reasonText("bluetooth_only"), S.reasonBluetooth);
  assert.equal(reasonText("skip:no_rincon_id"), S.reasonSpeakerId);
  assert.equal(reasonText("skip:unknown_action"), S.reasonUnknownAction);
  assert.equal(reasonText("something:new"), S.reasonOther);
  const { account } = convertResult({ [SONOS]: { ip: "192.0.2.70" } });
  const tv = account.devices[1];
  assert.deepEqual(notImportedGroups(tv.commands), [{ reason: S.reasonUnknownProtocol, names: ["Source"] }]);
  // Mute and its Mute Off count as one Harmony command.
  assert.deepEqual(commandCounts(tv), { imported: 2, total: 3 });
  assert.equal(deviceSummary(tv), "2 of 3 commands · 1 input");
  assert.equal(deviceSummary(account.devices[3]), "1 command · 192.0.2.70");
  assert.equal(deviceSummary(account.devices[4]), S.noCommands);
  const rows = harmonyRows(account);
  assert.deepEqual(rows.needs.map((row) => [row.index, row.need.id]), [[0, ROKU]]);
  assert.deepEqual(rows.ready.map((row) => [row.index, row.id]), [[1, 1], [3, 2], [4, 3]]);
  assert.deepEqual(rows.skipped.map((row) => row.index), [2]);
});

test("a Harmony file from the one picker lands in the restore list", async () => {
  setToolsCardLanguage("en");
  const { harmony: S, backup: B } = TOOLS_CARD_STRINGS;
  const h = backupTab();
  const empty = h.text();
  for (const expected of [B.chooseBackupFile, S.sofabatonFile, S.harmonyFile, S.privacy]) assert.ok(empty.includes(expected), expected);
  await h.pick(gzip());
  assert.deepEqual(h.backend.calls.map(([name]) => name), ["upload", "convert"]);
  const text = h.text();
  for (const expected of [S.listSubtitle("X1S"), S.needsGroup, "Roku Express", "Sonos", "Living Room TV", S.skippedGroup, S.reasonBluetooth,
    S.fromHarmony, B.selectedCount(2), B.startRestore, "stock.tar.gz"]) assert.ok(text.includes(expected), expected);
  // A Harmony import only ever adds, and it has no activities to list.
  for (const unexpected of [B.eraseExisting, B.noActivitiesInFile, S.filesTitle]) assert.ok(!text.includes(unexpected), unexpected);
  assert.equal(h.tab._restoreActionDisabled([]), false);
  // The address field opens on demand; only the device the backup names can be looked up.
  assert.ok(!text.includes(S.findOnNetwork));
  h.tab._harmony.toggleDetails(0);
  h.tab._harmony.toggleDetails(3);
  assert.equal(h.text().replace(S.needIp, "").split(S.findOnNetwork).length - 1, 1);
  assert.ok(h.text().includes(S.needIp) && h.text().includes(S.manualIp));
  for (const help of [S.needIp, S.manualIp, S.notFound, S.discoveryFailed]) {
    assert.ok(help.includes("IPv4") && help.includes(S.useAddress));
  }
});

test("the picker swaps one kind of backup for the other", async () => {
  setToolsCardLanguage("en");
  const { harmony: S, backup: B } = TOOLS_CARD_STRINGS;
  const h = backupTab();
  h.tab._restoreMode = "replace";
  await h.pick(gzip());
  await h.pick(jsonFile(SOFABATON));
  assert.deepEqual(h.backend.calls.at(-1), ["forget", "s1"]);
  assert.ok(h.text().includes("Projector") && h.text().includes(B.eraseExisting));
  assert.ok(!h.text().includes("Living Room TV"));
  await h.pick(gzip());
  assert.ok(!h.text().includes("Projector"));
  await h.pick(new File(["holiday notes"], "notes.json"));
  assert.ok(h.text().includes(S.unknownFile) && h.text().includes(S.filesTitle));
  assert.ok(!h.text().includes("Living Room TV"));
});

test("Start restore sends the ticked Harmony devices as a merge", async () => {
  const h = backupTab();
  h.tab._restoreMode = "replace";
  await h.pick(gzip());
  h.tab._restoreMode = "replace";
  h.tab._harmony.select(1, false);
  await h.tab._harmony.find(ROKU);
  await h.tab._runRestore();
  assert.equal(h.restores.length, 1);
  assert.equal(h.restores[0].mode, "merge");
  assert.deepEqual(h.restores[0].backup.devices.map((item: any) => item.device.name), ["Roku Express", "Receiver"]);
});

test("ticks stay with their device when an address renumbers the bundle", async () => {
  const c = await converted(new FakeBackend());
  assert.deepEqual(names(c), ["Living Room TV", "Receiver"]);
  c.select(1, false);
  assert.deepEqual(names(c), ["Receiver"]);
  await c.find(ROKU);
  assert.deepEqual(names(c), ["Roku Express", "Receiver"]);
  c.setAddress(SONOS, "192.0.2.70");
  await c.use(SONOS);
  assert.deepEqual(names(c), ["Roku Express", "Sonos", "Receiver"]);
  assert.equal(c.added, 3);
  c.selectAll(false);
  assert.deepEqual(names(c), []);
  assert.equal(c.canRestore, false);
  c.selectAll(true);
  assert.equal(names(c).length, 4);
});

test("find on network applies a match by USN and says when the device is missing", async () => {
  setToolsCardLanguage("en");
  const backend = new FakeBackend();
  const c = await converted(backend);
  const S = TOOLS_CARD_STRINGS.harmony;
  backend.match = null;
  await c.find(ROKU);
  assert.equal(c.notes[ROKU], S.notFound);
  assert.deepEqual(backend.calls.at(-1), ["discover", ROKU]);
  backend.discoverError = Object.assign(new Error(), { code: "other" });
  await c.find(ROKU);
  assert.equal(c.notes[ROKU], S.discoveryFailed);
  assert.equal(c.finding, null);
  backend.discoverError = null;
  backend.match = "192.0.2.61";
  await c.find(ROKU);
  assert.deepEqual(backend.calls.at(-1), ["convert", { [ROKU]: { ip: "192.0.2.61" } }]);
  assert.equal(c.result!.account.devices[0].ip, "192.0.2.61");
});

test("a typed address must be IPv4, and applied addresses travel with later conversions", async () => {
  const backend = new FakeBackend();
  const c = await converted(backend);
  const before = backend.calls.length;
  c.setAddress(SONOS, "sonos.local");
  await c.use(SONOS);
  assert.equal(backend.calls.length, before);
  assert.equal(c.notes[SONOS], TOOLS_CARD_STRINGS.harmony.invalidIp);
  c.setAddress(SONOS, " 192.0.2.70 ");
  await c.use(SONOS);
  assert.deepEqual(backend.calls.at(-1), ["convert", { [SONOS]: { ip: "192.0.2.70" } }]);
  await c.find(ROKU);
  assert.deepEqual(backend.calls.at(-1), ["convert", { [SONOS]: { ip: "192.0.2.70" }, [ROKU]: { ip: "192.0.2.61" } }]);
});

test("an applied address can be changed", async () => {
  const backend = new FakeBackend();
  const c = await converted(backend);
  c.setAddress(SONOS, "192.0.2.70");
  await c.use(SONOS);
  await c.find(ROKU);
  assert.equal(c.hasAddress(3), true);
  assert.equal(c.hasAddress(1), false);
  await c.changeAddress(3);
  assert.deepEqual(backend.calls.at(-1), ["convert", { [ROKU]: { ip: "192.0.2.61" } }]);
  const [sonos] = harmonyRows(c.result!.account).needs;
  assert.equal(sonos.need.id, SONOS);
  // The field opens with the old address, and holds up the restore until it is settled.
  assert.equal(c.addressOpen(sonos), true);
  assert.equal(c.addresses[SONOS], "192.0.2.70");
  assert.equal(c.canRestore, false);
  // "Found at" doesn't come back for an address that is no longer applied.
  assert.ok(c.notes[ROKU]);
  await c.changeAddress(1);
  await c.changeAddress(Object.keys((c as any).needIds).map(Number).find((index) => (c as any).needIds[index] === ROKU)!);
  assert.equal(c.notes[ROKU], "");
  await c.find(ROKU);
  c.setAddress(SONOS, "192.0.2.71");
  await c.use(SONOS);
  assert.equal(c.result!.account.devices[3].ip, "192.0.2.71");
  assert.equal(c.canRestore, true);
});

test("a failed conversion keeps the previous result; an expired session starts over", async () => {
  setToolsCardLanguage("en");
  const backend = new FakeBackend();
  const c = await converted(backend);
  const S = TOOLS_CARD_STRINGS.harmony;
  backend.convert = async () => { throw new Error("backend prose"); };
  c.setAddress(SONOS, "192.0.2.70");
  await c.use(SONOS);
  assert.equal(c.error, null);
  assert.equal(c.notes[SONOS], S.applyFailed("Sonos"));
  assert.equal(c.step, "review");
  assert.equal(c.canRestore, false);
  assert.equal(c.unapplied?.device, "Sonos");
  c.setAddress(SONOS, "");
  assert.equal(c.canRestore, true);
  await c.find(ROKU);
  assert.equal(c.notes[ROKU], S.applyFailed("Roku Express"));
  c.setAddress(SONOS, "192.0.2.70");
  backend.convert = async () => { throw Object.assign(new Error(), { code: "expired" }); };
  await c.use(SONOS);
  assert.equal(c.step, "choose");
  assert.equal(c.error, S.expired);
  assert.equal(c.result, null);
});

test("an expired session during a lookup starts over", async () => {
  const backend = new FakeBackend();
  const c = await converted(backend);
  backend.discoverError = Object.assign(new Error(), { code: "expired" });
  await c.find(ROKU);
  assert.equal(c.step, "choose");
  assert.equal(c.error, TOOLS_CARD_STRINGS.harmony.expired);
});

test("the restore says which typed address holds it up", async () => {
  setToolsCardLanguage("en");
  const S = TOOLS_CARD_STRINGS.harmony;
  const h = backupTab();
  await h.pick(gzip());
  h.tab._harmony.setAddress(SONOS, "192.0.2.70");
  assert.equal(h.tab._restoreActionDisabled([1]), true);
  assert.ok(h.text().includes(S.pendingIp) && !h.text().includes(S.fromHarmony));
  h.tab._harmony.setAddress(SONOS, "");
  assert.equal(h.tab._restoreActionDisabled([1]), false);
  assert.ok(h.text().includes(S.fromHarmony));
});

test("another hub model converts again, and a failure needs a successful retry", async () => {
  setToolsCardLanguage("en");
  const S = TOOLS_CARD_STRINGS.harmony;
  const h = backupTab();
  await h.pick(gzip());
  const c = h.tab._harmony as HarmonyImportController;
  const convert = h.backend.convert;
  h.backend.convert = async () => { throw new Error(); };
  await c.setDestination("X2");
  assert.equal(c.canRestore, false);
  assert.equal(c.error, S.modelFailed("X2", "X1S"));
  assert.ok(h.text().includes(TOOLS_CARD_STRINGS.activities.retry));
  // The error speaks for itself: no success line, and no address to settle first.
  assert.ok(!h.text().includes(S.listSubtitle("X1S")));
  c.setAddress(SONOS, "192.0.2.70");
  assert.ok(!h.text().includes(S.pendingIp) && !h.text().includes(S.fromHarmony));
  c.setAddress(SONOS, "");
  h.backend.convert = convert;
  await c.convert();  // still an X1S conversion
  assert.equal(c.canRestore, false);
  h.backend.model = "X2";
  await c.convert();
  assert.equal(c.error, null);
  assert.equal(c.canRestore, true);
  assert.ok(h.text().includes(S.listSubtitle("X2")));
});

test("details name the omissions, power, inputs and localized buttons", async () => {
  setToolsCardLanguage("fr");
  const h = backupTab();
  await h.pick(gzip());
  h.tab._harmony.toggleDetails(1);
  h.tab._harmony.toggleDetails(4);
  const S = TOOLS_CARD_STRINGS.harmony;
  for (const expected of [S.notImported, S.reasonUnknownProtocol, S.power, S.powerImported, S.noPower, "HDMI 1",
    S.inputSkipped("HDMI 2", S.reasonMissingInput), S.buttons, "Volume + → VolumeUp", S.noCommands]) assert.ok(h.text().includes(expected), expected);
  setToolsCardLanguage("en");
});

test("a backup without usable devices says so and cannot be restored", async () => {
  setToolsCardLanguage("en");
  const S = TOOLS_CARD_STRINGS.harmony;
  for (const [keep, expected] of [[() => false, S.empty], [(d: HarmonyDeviceReport) => d.outcome === "skipped", S.noneSupported]] as const) {
    const h = backupTab();
    h.backend.convert = async () => {
      const result = convertResult();
      result.account.devices = result.account.devices.filter(keep);
      result.account.needs = [];
      result.bundle.devices = [];
      return result;
    };
    await h.pick(gzip());
    assert.ok(h.text().includes(expected), expected);
    assert.ok(!h.text().includes(S.fromHarmony));
    assert.equal(h.tab._restoreActionDisabled([]), true);
  }
});

test("the Harmony copy is translated", () => {
  for (const [locale, expected] of [["de-DE", "Nicht importiert"], ["nl-NL", "Niet geïmporteerd"],
    ["fr-FR", "Non importés"], ["es-ES", "No importados"], ["zh-Hans", "未导入"]] as const) {
    setToolsCardLanguage(locale);
    assert.equal(TOOLS_CARD_STRINGS.harmony.skippedGroup, expected);
  }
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

test("copy confirms only a successful write and provides selectable JSON on failure", async () => {
  setToolsCardLanguage("en");
  const h = backupTab();
  await h.pick(gzip());
  const c = h.tab._harmony as HarmonyImportController;
  const original = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  try {
    for (const clipboard of [undefined, { writeText: async () => { throw new Error(); } }]) {
      Object.defineProperty(globalThis, "navigator", { value: { clipboard }, configurable: true });
      await c.copyReport();
      assert.equal(c.copied, false);
      assert.ok(h.text().includes(TOOLS_CARD_STRINGS.harmony.copyFailed));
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

test("counts and lists follow each locale at zero, one and two", () => {
  for (const lang of ["en", "en-GB", "de", "es", "fr", "nl", "zh-Hans"]) {
    setToolsCardLanguage(lang);
    const { harmony: S, backup } = TOOLS_CARD_STRINGS;
    for (const n of [0, 1, 2]) {
      assert.ok(S.inputsSummary(n).includes(String(n)));
      assert.match(S.commandsSummary(n, 3), new RegExp(`${n}\\D+3`));
    }
    // A complete device shows one number.
    assert.deepEqual(S.commandsSummary(3, 3).match(/\d+/g), ["3"]);
    const names = backup.commandLine("TV", ["A", "B"]);
    if (lang === "fr") assert.equal(names, "TV\u00a0: A, B");
    if (lang === "zh-Hans") assert.equal(names, "TV：A、B");
  }
  setToolsCardLanguage("en");
});
