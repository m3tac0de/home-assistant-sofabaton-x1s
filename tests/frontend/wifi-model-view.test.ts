/**
 * The new Wifi Commands model in the control panel (redesign plan R4b-R4d): the
 * command cards with their placement chips, the read-only page of a device
 * still on the 10-slot layout, the upgrade preview, and the device list's
 * Upgrade mark.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { nothing } from "lit";
import "../../custom_components/sofabaton_x1s/www/src/tabs/wifi-commands-tab";
import "../../custom_components/sofabaton_x1s/www/src/control-panel-translations";
import { setToolsCardLanguage, TOOLS_CARD_STRINGS } from "../../custom_components/sofabaton_x1s/www/src/strings";
import {
  applyDraftToCommands,
  commandFromDraft,
  draftConflicts,
  draftFromCommand,
  placementNotes,
  reasonText,
  removeConsequences,
  renderEmptyCommands,
  renderKeptNotice,
  renderLegacyUpgradeBody,
  renderModelCommandCard,
  renderPlacementChips,
  renderUpgradeDialog,
  type WifiButtonHolder,
  type WifiModelCommand,
  type WifiModelViewContext,
  type WifiUpgradePreview,
} from "../../custom_components/sofabaton_x1s/www/src/tabs/wifi-model-view";

setToolsCardLanguage("en");
const S = TOOLS_CARD_STRINGS.wifiCommands;

function text(template: unknown): string {
  if (typeof template === "string" || typeof template === "number") return String(template);
  if (Array.isArray(template)) return template.map(text).join("");
  if (template && typeof template === "object") {
    const t = template as { strings?: unknown[]; values?: unknown[] };
    const strings = t.strings ?? [];
    const values = t.values ?? [];
    // A directive's result (keyed) carries values and no strings.
    if (!strings.length) return values.map(text).join("");
    let out = "";
    for (let i = 0; i < strings.length; i += 1) {
      out += text(strings[i]);
      if (i < values.length) out += text(values[i]);
    }
    return out;
  }
  return "";
}

const CTX: WifiModelViewContext = {
  activityName: (id) => ({ "101": "Watch TV", "102": "Game Mode" } as Record<string, string>)[id] || `Activity ${id}`,
  buttonLabel: (key) => key.toUpperCase(),
  buttonIcon: () => "mdi:circle",
  buttonColor: (key) => (key === "red" ? "#ef4444" : ""),
  buttonCodeLabel: (code) => (code === 0xbe ? "RED" : `#${code}`),
  actionText: (action) => String((action as { perform_action?: string } | null)?.perform_action || ""),
};

test("placement chips name the favorite, the button and press, and where", () => {
  const chips = text(renderPlacementChips({
    slot: 10, name: "Netflix Long Press", add_as_favorite: true, activities: ["101", "102"],
    hard_button: "red", button_leg: "long",
  }, CTX));
  assert.match(chips, /Favorite/);
  assert.match(chips, /RED long press/);
  assert.match(chips, /in 2 activities/);
  assert.equal(renderPlacementChips({ slot: 0, name: "Plain" }, CTX), nothing);
  assert.match(text(renderPlacementChips({ slot: 0, name: "HDMI", input_activity_id: "101" }, CTX)), /Input for Watch TV/);
});

test("a command card shows its Action, or that it fires the sensor", () => {
  const withAction = text(renderModelCommandCard({ slot: 0, name: "Netflix", action: { perform_action: "media_player.select_source" } }, CTX));
  assert.match(withAction, /media_player\.select_source/);
  const sensorOnly = text(renderModelCommandCard({ slot: 3, name: "" }, CTX));
  assert.match(sensorOnly, new RegExp(S.firesSensor));
  assert.match(sensorOnly, /Command 4/);
});

const PREVIEW: WifiUpgradePreview = {
  device_key: "abc",
  device_name: "Living Room Remote",
  deployed: true,
  transport: "http",
  source_fingerprint: "fp",
  removed: Array.from({ length: 11 }, (_v, i) => ({ command_id: i + 4, name: `Command ${i + 4}`, kind: "command" })),
  kept: [
    { command_id: 1, name: "Netflix", kind: "command", reasons: [] },
    { command_id: 6, name: "Command 6", kind: "command", reasons: [{ kind: "favorite", activity_id: 102 }] },
  ],
  sensor_changes: [{
    command_id: 11,
    before_state: "Living Room Remote/Netflix/longpress",
    after_state: "Living Room Remote/Netflix Long Press/longpress",
  }],
  long_presses: [{ hard_button: "red", activities: ["101"], name: "Netflix Long Press" }],
  repeats_become_hold: true,
  command_count: 3,
  commands: [
    { slot: 0, name: "Netflix", hard_button: "red", activities: ["101"] },
    { slot: 10, name: "Netflix Long Press", hard_button: "red", button_leg: "long", activities: ["101"] },
  ],
};

test("the legacy page lists the commands as they will be and offers the upgrade", () => {
  let toggled = 0;
  const closed = text(renderLegacyUpgradeBody(PREVIEW, CTX, {
    showUnused: false, disabled: false, onToggleUnused: () => { toggled += 1; }, onUpgrade: () => {},
  }));
  assert.match(closed, new RegExp(S.upgradeCommandsAfter));
  assert.match(closed, /Netflix Long Press/);
  assert.match(closed, /Show 11 unused entries on the hub/);
  assert.doesNotMatch(closed, /Command 9/);
  const open = text(renderLegacyUpgradeBody(PREVIEW, CTX, {
    showUnused: true, disabled: false, onToggleUnused: () => {}, onUpgrade: () => {},
  }));
  assert.match(open, /Command 9/);
  assert.equal(toggled, 0);
});

test("the upgrade preview shows what goes, what stays and why, and the sensor changes", () => {
  const dialog = text(renderUpgradeDialog(
    { deviceName: "Living Room Remote", loading: false, error: "", preview: PREVIEW, removedExpanded: false },
    CTX,
    { onCancel: () => {}, onConfirm: () => {}, onExpandRemoved: () => {} },
  ));
  assert.match(dialog, /Upgrade Living Room Remote/);
  assert.match(dialog, /Removed from the hub \(11\)/);
  assert.match(dialog, /and 3 more/);
  assert.match(dialog, /Kept \(2\)/);
  assert.match(dialog, /points at it: a favorite in Game Mode\./);
  assert.match(dialog, /Living Room Remote\/Netflix Long Press\/longpress/);
  assert.match(dialog, /press_type hold/);
  assert.match(dialog, /A long press of RED in Watch TV runs Netflix Long Press, as it does now\./);

  const loading = renderUpgradeDialog(
    { deviceName: null, loading: true, error: "", preview: null, removedExpanded: false },
    CTX,
    { onCancel: () => {}, onConfirm: () => {}, onExpandRemoved: () => {} },
  );
  assert.match(text(loading), /Upgrade Wifi Events/);
  assert.match(text(loading), new RegExp(S.upgradeReading));
});

test("kept reasons read as plain words", () => {
  assert.equal(reasonText({ kind: "button", activity_id: 101, button_id: 0xbe, press: "long" }, CTX), "a long press of RED in Watch TV");
  assert.equal(reasonText({ kind: "button", activity_id: 101, button_id: 0xbe }, CTX), "the RED button in Watch TV");
  assert.equal(reasonText({ kind: "macro", activity_id: 102 }, CTX), "a macro step in Game Mode");
  assert.equal(reasonText({ kind: "device_page", button_id: 0xbe }, CTX), "RED on the device's own page");
});

const WifiCommandsTabElement = customElements.get("sofabaton-wifi-commands-tab") as { new (): HTMLElement };

test("the device list marks a 10-slot device for its upgrade and counts commands of an upgraded one", () => {
  const element = new WifiCommandsTabElement() as any;
  const legacy = { device_key: "a", device_name: "Old", configured_slot_count: 4, upgrade_available: true, model: 1 };
  const upgraded = { device_key: "b", device_name: "New", configured_slot_count: 7, upgrade_available: false, model: 2 };
  assert.equal(element._deviceStatusLabel(legacy), S.upgradeAction);
  assert.equal(element._deviceStatusIcon(legacy), "mdi:arrow-up-circle-outline");
  assert.notEqual(element._deviceStatusLabel(upgraded), S.upgradeAction);
  element._wifiDevices = [legacy, upgraded];
  const list = text(element._renderDeviceListView());
  assert.match(list, /7 commands/);
  assert.match(list, /4 slots/);
});

// ── the editable page (R4c) ─────────────────────────────────────────

test("removing a command lists what goes with it", () => {
  const lines = removeConsequences(
    { slot: 0, name: "Netflix", add_as_favorite: true, activities: ["101"], hard_button: "red", input_activity_id: "102" },
    CTX,
    { on: 1, off: null },
  );
  assert.deepEqual(lines, [
    "its favorite in Watch TV",
    "RED short press in Watch TV",
    "the input for Game Mode",
    S.removeGoesPowerOn,
  ]);
  assert.deepEqual(removeConsequences({ slot: 4, name: "Plain" }, CTX, { on: 1, off: 2 }), []);
});

test("an empty device explains a command and offers one button; kept records say why", () => {
  assert.match(text(renderEmptyCommands({ disabled: false, onAdd: () => {} })), new RegExp(S.emptyCommandsButton));
  const notice = text(renderKeptNotice([{ command_id: 5, name: "Command 5", reasons: [{ kind: "favorite", activity_id: 101 }] }], CTX, () => {}));
  assert.match(notice, /Command 5: a favorite in Watch TV/);
});

function modelTab() {
  const element = new WifiCommandsTabElement() as any;
  const calls: unknown[][] = [];
  element.hub = { entry_id: "entry-1" };
  element.hass = { callWS: async () => ({}) };
  element._selectedDeviceKey = "dev-new";
  element._wifiDevices = [{ device_key: "dev-new", device_name: "Remote", configured_slot_count: 3, model: 2 }];
  element._modelCommands = [
    { slot: 0, name: "A", activities: [] },
    { slot: 1, name: "B", activities: [] },
    { slot: 4, name: "C", activities: [] },
  ];
  element._modelPowerOn = 2;
  element._modelPowerOff = 5;
  element.api = () => ({
    setWifiCommandModel: async (...args: unknown[]) => {
      calls.push(args);
      const rows = (args[2] as Array<Record<string, unknown>>).map((row) => ({ ...row, slot: row.slot ?? 7 }));
      return { model: 2, wifi_commands: rows, wifi: { power_on_command_id: args[3], power_off_command_id: args[4], capacity: 50 } };
    },
  });
  element._loadWifiDevices = async () => {};
  element._loadCommandSyncProgress = async () => {};
  return { element, calls };
}

test("reordering, adding, removing and power picks save the model", async () => {
  const { element, calls } = modelTab();
  element._moveModelCommand(0, 1);
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual((calls[0][2] as Array<{ name: string }>).map((c) => c.name), ["B", "A", "C"]);

  element._openCommandDialog(null);
  element._commandDialog = { ...element._commandDialog, name: "D" };
  await element._saveCommandDialog();
  const added = (calls[1][2] as Array<{ name: string; slot?: number }>).at(-1);
  assert.equal(added?.name, "D");
  assert.equal(added?.slot, undefined);
  assert.equal(element._commandDialog, null);
  assert.equal(element._modelCommands.at(-1).slot, 7);

  // Removing B (slot 1) clears the power-on that pointed at it.
  element._modelRemoveSlot = 1;
  const dialog = element._renderRemoveCommandDialog();
  assert.match(text(dialog), new RegExp(S.removeGoesPowerOn));
  await element._saveModel(element._modelCommands.filter((c: { slot: number }) => c.slot !== 1), null, element._modelPowerOff);
  assert.equal(calls[2][3], null);

  await element._setDevicePowerTarget("off", 0);
  assert.equal(calls[3][4], 1);
  assert.equal(element._modelPowerOff, 1);

  element._commandDialog = { mode: "add", slot: null, name: "  ", error: "" };
  await element._saveCommandDialog();
  assert.equal(element._commandDialog.error, S.commandNameRequired);
});

// ── the command dialog (R4d) ────────────────────────────────────────

const OWN: WifiModelCommand[] = [
  { slot: 0, name: "Netflix", add_as_favorite: false, activities: ["101", "102"], hard_button: "red", button_leg: "short" },
  { slot: 1, name: "Spotify", add_as_favorite: true, activities: ["101"], hard_button: "red", button_leg: "long" },
  { slot: 2, name: "Lights", add_as_favorite: false, activities: [], hard_button: "", input_activity_id: "102" },
];
const OTHER: WifiButtonHolder[] = [
  { device_key: "dev-b", device_name: "Bedroom", model: 2, index: 4, name: "Fan", hard_button: "red", button_leg: "long", add_as_favorite: false, activities: ["101", "102"] },
  { device_key: "dev-c", device_name: "Kitchen", model: 1, index: 3, name: "Radio", hard_button: "blue", button_leg: "short", add_as_favorite: false, activities: ["101"] },
];

test("a short press on RED replaces this device's RED short press only where both apply", () => {
  const draft = { ...draftFromCommand(null), name: "Hue", hard_button: "red", activities: ["101"] };
  const conflicts = draftConflicts(draft, OWN, OTHER);
  assert.deepEqual(conflicts.sameDevice.map((t) => [t.holder.name, t.shared, t.whole, t.kept]), [["Netflix", ["101"], false, ["102"]]]);
  // Another device writes the button's whole row: either press counts.
  assert.deepEqual(conflicts.otherDevices.map((t) => [t.holder.device_name, t.holder.name, t.shared, t.whole]), [["Bedroom", "Fan", ["101"], false]]);
  assert.deepEqual(conflicts.shortPress, []);
  const notes = placementNotes(draft, conflicts, CTX, { devicePageLongPress: true }).map((n) => n.text);
  assert.deepEqual(notes, [
    S.replacesOnPressIn("Netflix", "RED short press", "Watch TV"),
    S.replacesFromDeviceIn("Fan", "Bedroom", ["Watch TV"]),
  ]);
});

test("a long press says what the short press keeps doing, and replaces a favorite's button outright", () => {
  const draft = { ...draftFromCommand(null), name: "Hue", hard_button: "red", button_leg: "long" as const, activities: ["101", "102"] };
  const conflicts = draftConflicts(draft, OWN, []);
  // Spotify is a favorite: its activities are the favorite's too, so it loses the button.
  assert.deepEqual(conflicts.sameDevice.map((t) => [t.holder.name, t.whole]), [["Spotify", true]]);
  assert.deepEqual(conflicts.shortPress, [{ name: "Netflix", activities: ["101", "102"] }]);
  const notes = placementNotes(draft, conflicts, CTX, { devicePageLongPress: false });
  assert.deepEqual(notes.map((n) => n.text), [
    S.longPressNote,
    S.longPressDevicePageNote,
    S.replacesOnPress("Spotify", "RED long press"),
    S.shortPressContext("RED", "Watch TV, Game Mode", "Netflix"),
  ]);
  assert.deepEqual(notes.map((n) => n.tone), ["info", "info", "warn", "info"]);
});

test("saving applies the takeovers and the input move, and keeps the list order", () => {
  const draft = { ...draftFromCommand(OWN[2]), hard_button: "red", button_leg: "long" as const, activities: ["101"], input_activity_id: "102" };
  const editInPlace = applyDraftToCommands(OWN, draft, draftConflicts(draft, OWN, []));
  assert.deepEqual(editInPlace.map((c) => c.slot), [0, 1, 2]);
  assert.equal(editInPlace[1].hard_button, "");
  assert.equal(editInPlace[1].add_as_favorite, true);
  assert.equal(editInPlace[2].button_leg, "long");

  const added = { ...draftFromCommand(null), name: "Game", input_activity_id: "102" };
  const next = applyDraftToCommands(OWN, added, draftConflicts(added, OWN, []));
  assert.equal(next.length, 4);
  assert.equal(next[2].input_activity_id, "");
  assert.equal(next[3].input_activity_id, "102");
  assert.equal("slot" in next[3], false);
});

test("a command with no favorite and no button keeps no activities; no button means a short press", () => {
  const row = commandFromDraft({ ...draftFromCommand(null), name: " Plain ", activities: ["101"], button_leg: "long" });
  assert.equal(row.name, "Plain");
  assert.deepEqual(row.activities, []);
  assert.equal(row.button_leg, "short");
  const notes = placementNotes({ ...draftFromCommand(null), add_as_favorite: true, hard_button: "red" }, draftConflicts(draftFromCommand(null), [], []), CTX, { devicePageLongPress: true });
  assert.deepEqual(notes.map((n) => n.text), [S.pickFavoriteActivities, S.buttonDevicePageOnly]);
});

test("the dialog saves placement and action, and other devices give up the button first", async () => {
  const { element, calls } = modelTab();
  const order: string[] = [];
  element._wifiDevices.push({
    device_key: "dev-b", device_name: "Bedroom", configured_slot_count: 1, model: 2,
    wifi_commands: [{ slot: 4, name: "Fan", hard_button: "red", button_leg: "long", activities: ["101"] }],
    wifi: { power_on_command_id: 5, power_off_command_id: null },
  });
  element._editorActivities = () => [{ id: 101, name: "Watch TV" }];
  const api = element.api();
  element.api = () => ({
    setWifiCommandModel: async (...args: unknown[]) => {
      order.push(String(args[1]));
      return args[1] === "dev-b" ? {} : api.setWifiCommandModel(...args);
    },
  });
  element._openCommandDialog(0);
  element._patchCommandDialog({ hard_button: "red", button_leg: "short", activities: ["101"], action: { action: "perform-action", perform_action: "light.toggle" } });
  await element._saveCommandDialog();
  // Fan is on RED's long press in another device: whole button there.
  assert.deepEqual(order, ["dev-b", "dev-new"]);
  assert.equal(element._commandDialog, null);
  const saved = (calls.at(-1)?.[2] as Array<Record<string, unknown>>)[0];
  assert.equal(saved.hard_button, "red");
  assert.deepEqual(saved.activities, ["101"]);
  assert.equal((saved.action as { perform_action?: string }).perform_action, "light.toggle");
});

// ── Wifi Events upgrade and the press feed (R4e) ────────────────────

test("Wifi Events on the 25-slot record offer the upgrade; on the new layout they show the limit", () => {
  const element = new WifiCommandsTabElement() as any;
  element._applyWifiEventsState({ events: [{ slot_index: 0, name: "Movie Night" }], model: 1, capacity: 25, upgrade_available: true });
  const legacy = text(element._renderWifiEventsUpgrade());
  assert.match(legacy, new RegExp(S.eventsUpgradeButton));
  element._applyWifiEventsState({ events: [{ slot_index: 0, name: "Movie Night" }], model: 2, capacity: 100, upgrade_available: false });
  assert.match(text(element._renderWifiEventsUpgrade()), new RegExp(S.eventsCapacity(100)));
  element._applyWifiEventsState({ events: [], model: 2, capacity: 100, upgrade_available: false });
  assert.equal(element._renderWifiEventsUpgrade(), nothing);
});

test("a press glows on the upgraded device's command it reached, by slot", () => {
  const { element } = modelTab();
  element._wifiDevices[0].deployed_device_id = 9;
  element.hub = { entry_id: "entry-1" };
  element.lastWifiPress = { entryId: "entry-1", deviceId: 9, deviceName: "Remote", commandIndex: 4, commandLabel: "C", pressType: "hold", timestamp: 1, receivedAt: Date.now() };
  const flash = element._modelPressFlash();
  assert.equal(flash.slot, 4);
  const lit = text(renderModelCommandCard({ slot: 4, name: "C" }, CTX, { onOpen: () => {}, flashKey: flash.key }));
  assert.match(lit, /wifi-ir-flash/);
  assert.doesNotMatch(text(renderModelCommandCard({ slot: 0, name: "A" }, CTX, { onOpen: () => {} })), /wifi-ir-flash/);
  element.lastWifiPress = { ...element.lastWifiPress, deviceId: 3 };
  assert.equal(element._modelPressFlash(), null);
});
