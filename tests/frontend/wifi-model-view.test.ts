/**
 * The new Wifi Commands model in the control panel (redesign plan R4b-R4d): the
 * command list with its search, filters and Reorder mode, the read-only page of a device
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
  otherDeviceTakeovers,
  placementNotes,
  reasonText,
  removeConsequences,
  renderEmptyCommands,
  renderKeptNotice,
  renderLegacyUpgradeBody,
  renderModelCommandCard,
  renderPlacementChips,
  renderUpgradeDialog,
  withLongPressNames,
  type WifiButtonHolder,
  type WifiModelCommand,
  type WifiModelViewContext,
  type WifiUpgradePreview,
} from "../../custom_components/sofabaton_x1s/www/src/tabs/wifi-model-view";

import type { HassLike } from "../../custom_components/sofabaton_x1s/www/src/shared/ha-context";
import { sanitizeEntityName } from "../../custom_components/sofabaton_x1s/www/src/shared/hub-names";
import { suggestCommandName } from "../../custom_components/sofabaton_x1s/www/src/shared/utils/command-name";
import { actionSummary, describeAction } from "../../custom_components/sofabaton_x1s/www/src/shared/utils/action-description";
import {
  commandMatchesFilter,
  commandMatchesQuery,
  placementTexts,
  renderCommandList,
  renderPowerDock,
  type WifiCommandListView,
} from "../../custom_components/sofabaton_x1s/www/src/tabs/wifi-command-list";

setToolsCardLanguage("en");
const S = TOOLS_CARD_STRINGS.wifiCommands;

/** Home Assistant as far as an Action's words need it. */
const HASS = {
  states: {
    "light.reading_lamp": { state: "on", attributes: { friendly_name: "Reading lamp" } },
    "light.tv_strip": { state: "on", attributes: { friendly_name: "TV light strip" } },
    "script.good_night": { state: "off", attributes: { friendly_name: "Good night" } },
    "scene.cinema": { state: "on", attributes: { friendly_name: "Cinema" } },
    "select.lamp_scene": { state: "on", attributes: { friendly_name: "Lamp scene" } },
    "light.long": { state: "on", attributes: { friendly_name: "Ceiling light above the kitchen table" } },
  },
  entities: { "light.asleep": { name: "Sleeping lamp" } },
  areas: { upstairs: { name: "Upstairs" } },
  devices: { d1: { name: "Bridge", name_by_user: "Hall bridge" } },
  services: { script: { good_night: { name: "Good night everyone" } } },
} as unknown as HassLike;
const NAMES: Record<string, string> = {
  "component.light.services.toggle.name": "Toggle light",
  "component.media_player.services.select_source.name": "Select media player source",
  "component.select.services.select_next.name": "Select next option",
  "component.light.services.decrease_brightness.name": "Decrease brightness \u{1F47B}",
};
const localize = (key: string) => NAMES[key] ?? "";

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
  describeAction: (action) => describeAction(action, HASS, localize),
  storableName: (name) => sanitizeEntityName("X2", name),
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
  // An input is set and shown in the activity editor.
  assert.equal(renderPlacementChips({ slot: 0, name: "HDMI", input_activity_id: "101" }, CTX), nothing);
});

test("a command card shows its Action, or that it fires the sensor", () => {
  const withAction = text(renderModelCommandCard({ slot: 0, name: "Netflix", action: { perform_action: "media_player.select_source" } }, CTX));
  assert.match(withAction, /Select media player source/);
  const sensorOnly = text(renderModelCommandCard({ slot: 3, name: "" }, CTX));
  assert.match(sensorOnly, new RegExp(S.firesSensor));
  assert.match(sensorOnly, /Command 4/);
});

test("an Action reads in Home Assistant's words: its name and what it acts on", () => {
  const say = (action: unknown) => actionSummary(describeAction(action, HASS, localize));
  const toggle = (target: unknown) => ({ action: "perform-action", perform_action: "light.toggle", target });
  assert.deepEqual(say(toggle({ entity_id: "light.reading_lamp" })), { text: "Toggle light · Reading lamp", missing: false });
  assert.deepEqual(say(toggle({ entity_id: ["light.reading_lamp", "light.tv_strip"], area_id: "upstairs" })), { text: "Toggle light · Reading lamp +2", missing: false });
  // Gone from Home Assistant: named first, since it needs a look. One that is only unavailable is not gone.
  assert.deepEqual(say(toggle({ entity_id: ["light.reading_lamp", "light.old"] })), { text: "Toggle light · light.old not found +1", missing: true });
  assert.equal(say(toggle({ entity_id: "light.asleep" })).text, "Toggle light · Sleeping lamp");
  assert.equal(say(toggle({ area_id: ["gone"] })).text, "Toggle light · target not found");
  assert.equal(say(toggle({ device_id: "d1" })).text, "Toggle light · Hall bridge");
  // Older Actions keep their target beside the data; a template stays as written.
  assert.equal(say({ service: "light.toggle", data: { entity_id: "light.tv_strip" } }).text, "Toggle light · TV light strip");
  assert.equal(say(toggle({ entity_id: "{{ states('input_text.lamp') }}" })).text, "Toggle light · {{ states('input_text.lamp') }}");
  // A script goes by its own name; an Action without a translation reads its id as words.
  assert.equal(say({ perform_action: "script.good_night" }).text, "Good night everyone");
  assert.equal(say({ perform_action: "light.turn_on" }).text, "Turn on");
  assert.equal(actionSummary(describeAction(toggle({ entity_id: "light.old" }), null)).missing, false);
  assert.deepEqual(say({ action: "perform-action" }), { text: S.sensorOnly, missing: false });
  assert.equal(describeAction(null, HASS), null);
});

const LISTED: WifiModelCommand[] = [
  { slot: 0, name: "Lights", action: { perform_action: "light.toggle", target: { entity_id: "light.reading_lamp" } }, hard_button: "red", button_leg: "long", activities: ["101", "102", "103"] },
  { slot: 1, name: "Jazz", add_as_favorite: true, activities: ["101"] },
  { slot: 2, name: "HDMI", input_activity_id: "102" },
  { slot: 3, name: "House On" },
  { slot: 4, name: "Spare" },
  // Marked as a favorite without an activity to be one in: it sits nowhere.
  { slot: 5, name: "Nowhere", add_as_favorite: true, activities: [] },
];
const POWER = { on: 4, off: null };

test("the filters sort commands by where they sit, and Not placed is what sits nowhere", () => {
  const names = (filter: Parameters<typeof commandMatchesFilter>[1]) => LISTED.filter((c) => commandMatchesFilter(c, filter, POWER)).map((c) => c.name);
  assert.deepEqual(names("all"), LISTED.map((c) => c.name));
  assert.deepEqual(names("buttons"), ["Lights"]);
  assert.deepEqual(names("favorites"), ["Jazz"]);
  assert.deepEqual(names("unplaced"), ["HDMI", "Spare", "Nowhere"]);
});

test("the search finds a command by name, Action, target and place, in any word order", () => {
  const names = (query: string) => LISTED.filter((c) => commandMatchesQuery(c, query, CTX, POWER)).map((c) => c.name);
  assert.deepEqual(names("lamp toggle"), ["Lights"]);
  assert.deepEqual(names("red long"), ["Lights"]);
  assert.deepEqual(names("favorite"), ["Jazz"]);
  assert.deepEqual(names("game mode"), ["Lights"]);
  assert.deepEqual(names("turns this device on"), ["House On"]);
  assert.deepEqual(names("zzz"), []);
  assert.equal(names("  ").length, LISTED.length);
  assert.deepEqual(placementTexts(LISTED[0], CTX, POWER), ["RED long press in Watch TV, Game Mode, Activity 103"]);
});

test("the list: a count, search from 11 commands, and a second line that follows the filter", () => {
  const calls: string[] = [];
  const handlers = { onOpen: () => {}, onAdd: () => {}, onReorder: () => {}, onQuery: () => calls.push("query"), onFilter: () => calls.push("filter") };
  const view = (extra: Partial<WifiCommandListView> = {}): WifiCommandListView => ({
    commands: LISTED, ctx: CTX, power: POWER, capacity: 50, query: "", filter: "all", disabled: false, ...extra,
  });
  const few = text(renderCommandList(view({ filter: "buttons" }), handlers));
  assert.match(few, /6 of 50/);
  assert.doesNotMatch(few, /wm-search/);
  // Without its pills on screen a filter can't hide anything.
  assert.match(few, /Toggle light · Reading lamp/);
  assert.match(few, /Spare/);
  // Nor can a search left over from a longer list.
  const left = text(renderCommandList(view({ query: "Movie Night" }), handlers));
  assert.match(left, /Spare/);
  assert.doesNotMatch(left, /No command matches/);

  const many = [...LISTED, ...Array.from({ length: 5 }, (_v, i) => ({ slot: 10 + i, name: `More ${i}` }))];
  const all = text(renderCommandList(view({ commands: many }), handlers));
  assert.match(all, /wm-search/);
  const buttons = text(renderCommandList(view({ commands: many, filter: "buttons" }), handlers));
  assert.match(buttons, /RED long press in 3 activities/);
  assert.doesNotMatch(buttons, /Spare/);
  assert.match(text(renderCommandList(view({ commands: many, query: "jaz" }), handlers)), /<mark>Jaz<\/mark>z/);
  assert.match(text(renderCommandList(view({ commands: many, query: "zzz" }), handlers)), /No command matches “zzz”\./);
  // Found, but not under this filter.
  const elsewhere = text(renderCommandList(view({ commands: many, query: "spare", filter: "buttons" }), handlers));
  assert.doesNotMatch(elsewhere, /No command matches/);
  assert.ok(elsewhere.includes(S.noCommandsHere));
  assert.match(text(renderCommandList(view({ commands: many, capacity: 11 }), handlers)), /wm-count--full/);
});

test("the docked power sentences keep their wording", () => {
  const dock = text(renderPowerDock({ on: "House On", off: "" }, { disabled: false, onPick: () => {} })).replace(/<[^>]+>/g, "").replace(/\s+/g, " ");
  assert.match(dock, /When the hub turns this device ON, perform House On\./);
  assert.match(dock, /When the hub turns this device OFF, do nothing\./);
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
  long_presses: [{ command_id: 11, short_command_id: 1, hard_button: "red", activities: ["101"], name: "Netflix Long Press" }],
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

const UPGRADE_HANDLERS = {
  onCancel: () => {}, onConfirm: () => {}, onExpandRemoved: () => {},
  nameField: (id: number, name: string) => `[${id}: ${name}]`,
};
const run = (service: string, target: string | string[] = "", data = {}) =>
  ({ action: "perform-action", perform_action: service, target: target.length ? { entity_id: target } : {}, data });

test("a command's name comes from what its Action does", () => {
  const name = (action: Record<string, unknown>, taken: string[] = [], hub = "X2") =>
    suggestCommandName(action, CTX.describeAction(action), { taken, storable: (value) => sanitizeEntityName(hub, value) });
  assert.equal(name(run("select.select_next", "select.lamp_scene")), "Next Lamp scene");
  assert.equal(name(run("light.toggle", "light.reading_lamp")), "Toggle Reading lamp");
  assert.equal(name(run("light.turn_off", "light.reading_lamp")), "Reading lamp off");
  // A scene or script goes by its own name, a pick from a list by what it picks.
  assert.equal(name(run("scene.turn_on", "scene.cinema")), "Cinema");
  assert.equal(name(run("script.good_night")), "Good night everyone");
  assert.equal(name(run("select.select_option", "select.lamp_scene", { option: "Relax" })), "Relax");
  // Home Assistant's name for the Action: more targets, a long name, no
  // wording of our own, a target that is gone. An emoji is left out.
  assert.equal(name(run("light.toggle", ["light.reading_lamp", "light.tv_strip"])), "Toggle light");
  assert.equal(name(run("light.toggle", "light.long")), "Toggle light");
  assert.equal(name(run("light.decrease_brightness", "light.reading_lamp")), "Decrease brightness");
  assert.equal(name(run("light.toggle", "light.gone")), "Toggle light");
  // Never another command's name, one the hub would change, or a guess.
  assert.equal(name(run("light.toggle", "light.long"), ["toggle LIGHT"]), "");
  assert.equal(name(run("select.select_option", "select.lamp_scene", { option: "Café" }), [], "X1"), "Select option");
  assert.equal(name({ action: "perform-action" }), "");
});

test("a long press gets its Action's name in the upgrade, or the one typed", () => {
  const withActions = (long: Record<string, unknown>, short = run("light.toggle", "light.reading_lamp")): WifiUpgradePreview => ({
    ...PREVIEW,
    commands: PREVIEW.commands!.map((command) => ({ ...command, action: command.slot === 10 ? long : short })),
  });
  const next = withActions(run("select.select_next", "select.lamp_scene"));
  const named = withLongPressNames(next, CTX);
  assert.deepEqual(named.commands!.map((command) => command.name), ["Netflix", "Next Lamp scene"]);
  assert.equal(named.long_presses[0].name, "Next Lamp scene");
  assert.equal(named.sensor_changes[0].after_state, "Living Room Remote/Next Lamp scene/longpress");
  assert.equal(next.commands![1].name, "Netflix Long Press");
  assert.match(text(renderLegacyUpgradeBody(next, CTX, {
    showUnused: false, disabled: false, onToggleUnused: () => {}, onUpgrade: () => {},
  })), /Next Lamp scene/);

  const typed = withLongPressNames(next, CTX, { 11: "Scenes" });
  assert.equal(typed.long_presses[0].name, "Scenes");
  assert.equal(typed.sensor_changes[0].after_state, "Living Room Remote/Scenes/longpress");
  // The same Action as the short press, or none: the old name says more.
  const dim = withActions(run("light.decrease_brightness", "light.reading_lamp", { step_pct: 20 }), run("light.decrease_brightness", "light.reading_lamp", { step_pct: 10 }));
  assert.equal(withLongPressNames(dim, CTX).long_presses[0].name, "Netflix Long Press");
  assert.equal(withLongPressNames(PREVIEW, CTX).long_presses[0].name, "Netflix Long Press");

  const dialog = (names: Record<number, string>) => text(renderUpgradeDialog(
    { deviceName: "Living Room Remote", loading: false, error: "", preview: next, removedExpanded: false, names },
    CTX, UPGRADE_HANDLERS,
  ));
  assert.match(dialog({}), /\[11: Next Lamp scene\]/);
  assert.match(dialog({}), /Select next option · Lamp scene/);
  assert.match(dialog({}), /RED long press[\s\S]*in Watch TV/);
  assert.match(dialog({ 11: "Scenes" }), /\[11: Scenes\]/);
});

test("the upgrade preview shows what goes, what stays and why, and the sensor changes", () => {
  const dialog = text(renderUpgradeDialog(
    { deviceName: "Living Room Remote", loading: false, error: "", preview: PREVIEW, removedExpanded: false },
    CTX,
    UPGRADE_HANDLERS,
  ));
  assert.match(dialog, /Upgrade Living Room Remote/);
  assert.match(dialog, /Removed from the hub \(11\)/);
  assert.match(dialog, /and 3 more/);
  assert.match(dialog, /Kept \(2\)/);
  assert.match(dialog, /points at it: a favorite in Game Mode\./);
  assert.match(dialog, /Living Room Remote\/Netflix Long Press\/longpress/);
  assert.match(dialog, /press_type hold/);
  assert.match(dialog, /New commands for a long press \(1\)/);
  assert.match(dialog, /RED long press[\s\S]*in Watch TV/);

  const loading = renderUpgradeDialog(
    { deviceName: null, loading: true, error: "", preview: null, removedExpanded: false },
    CTX,
    UPGRADE_HANDLERS,
  );
  assert.match(text(loading), /Upgrade Wifi Events/);
  assert.match(text(loading), new RegExp(S.upgradeReading));
});

test("the upgrade preview of a device that was never synced removes nothing from the hub", () => {
  const dialog = (preview: WifiUpgradePreview) => text(renderUpgradeDialog(
    { deviceName: "Living Room Remote", loading: false, error: "", preview, removedExpanded: false }, CTX, UPGRADE_HANDLERS,
  ));
  const fresh = { ...PREVIEW, deployed: false };
  assert.match(dialog(fresh), /Left out \(11\)/);
  assert.ok(dialog(fresh).includes(S.upgradeLeftOutNote));
  assert.doesNotMatch(dialog(fresh), /[Rr]emoved from the hub/);
  assert.doesNotMatch(dialog({ ...fresh, removed: [] }), /[Rr]emoved from the hub|Left out/);
  const page = text(renderLegacyUpgradeBody(fresh, CTX, { showUnused: false, disabled: false, onToggleUnused: () => {}, onUpgrade: () => {} }));
  assert.doesNotMatch(page, /from the hub/);
  assert.match(page, /Show 11 unused entries\s*</);
  assert.ok(text(renderLegacyUpgradeBody(fresh, CTX, { showUnused: true, disabled: false, onToggleUnused: () => {}, onUpgrade: () => {} })).includes(S.upgradeLeftOutNote));
});

test("only an upgrade that deletes a deployed device warns about losing activities", () => {
  const dialog = (fields: Partial<WifiUpgradePreview>) => text(renderUpgradeDialog(
    { deviceName: PREVIEW.device_name, loading: false, error: "", removedExpanded: false,
      preview: { ...PREVIEW, kept: [], command_count: 0, sensor_changes: [], long_presses: [], ...fields } },
    CTX, UPGRADE_HANDLERS,
  ));
  const warning = S.upgradeDeletesDevice(PREVIEW.device_name);
  assert.ok(dialog({}).includes(warning));
  assert.ok(!dialog({}).includes(S.upgradeSensorHold));
  assert.ok(!dialog({ deployed: false }).includes(warning));
  assert.ok(!dialog({ kind: "events" }).includes(warning));
  assert.ok(!dialog({ command_count: 1, long_presses: PREVIEW.long_presses }).includes(warning));
});

test("the upgrade preview tells a long press that stays from one that was off", () => {
  const dialog = (sensor_changes: WifiUpgradePreview["sensor_changes"]) => text(renderUpgradeDialog(
    { deviceName: "Living Room Remote", loading: false, error: "", preview: { ...PREVIEW, sensor_changes }, removedExpanded: false }, CTX, UPGRADE_HANDLERS,
  ));
  const stays = { ...PREVIEW.sensor_changes[0], after_press_type: "long" as const };
  const wasOff = { command_id: 18, before_state: "R/Command 8/longpress", after_state: "R/Command 8 Long Press", after_press_type: "short" as const };
  const said = (html: string) => [html.includes(S.upgradeSensorLongPress), html.includes(S.upgradeSensorRegular)];
  assert.deepEqual(said(dialog([stays])), [true, false]);
  assert.deepEqual(said(dialog([wasOff])), [false, true]);
  const mixed = dialog([stays, wasOff]);
  assert.deepEqual(said(mixed), [true, true]);
  assert.match(mixed, /Before · press_type long[\s\S]*After · press_type long[\s\S]*Before · press_type long[\s\S]*After · press_type short/);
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
    { slot: 0, name: "Netflix", add_as_favorite: true, activities: ["101"], hard_button: "red" },
    CTX,
    { on: 1, off: null },
  );
  assert.deepEqual(lines, [
    "its favorite in Watch TV",
    "RED short press in Watch TV",
    S.removeGoesPowerOn,
  ]);
  assert.deepEqual(removeConsequences({ slot: 4, name: "Plain" }, CTX, { on: 1, off: 2 }), []);
  // Without activities a button works on the device's own page, a long press not on an X2.
  const page = (button_leg: "short" | "long", devicePageLongPress: boolean) =>
    removeConsequences({ slot: 4, name: "Page", hard_button: "red", button_leg }, CTX, { on: null, off: null }, { devicePageLongPress });
  assert.deepEqual(page("short", false), ["RED short press on the device's own page"]);
  assert.deepEqual(page("long", true), ["RED long press on the device's own page"]);
  assert.deepEqual(page("long", false), []);
});

test("the remove dialog says what the next Sync does on the hub", () => {
  const { element } = modelTab();
  const body = () => {
    element._modelRemoveSlot = element._modelCommands[0].slot;
    return text(element._renderRemoveCommandDialog());
  };
  const device = element._wifiDevices[0];
  assert.ok(body().includes(S.removeCommandNotOnHub));
  Object.assign(device, { deployed_device_id: 14, wifi: { deployed_slots: [0, 1] } });
  assert.ok(body().includes(S.removeCommandHubNote));
  // Added since the last Sync.
  device.wifi = { deployed_slots: [1] };
  assert.ok(body().includes(S.removeCommandNotOnHub));

  // The last one: the Sync deletes the device, and an activity left without devices goes too.
  element._modelCommands = [element._modelCommands[0]];
  assert.ok(body().includes(S.removeLastCommandNote("Remote")));
  assert.ok(!body().includes(S.removeCommandNotOnHub));
  device.deployed_device_id = null;
  assert.ok(!body().includes(S.removeLastCommandNote("Remote")));
});

test("deleting a Wifi Device names the hub only when the device is on it", () => {
  const { element } = modelTab();
  element._deleteDeviceKey = "dev-new";
  assert.ok(text(element._renderDeleteDeviceModal()).includes(S.deleteModalBody("Remote", false)));
  element._wifiDevices[0].deployed_device_id = 14;
  assert.ok(text(element._renderDeleteDeviceModal()).includes(S.deleteModalBody("Remote", true)));
});

test("an empty device explains a command and offers one button; kept records say why", () => {
  assert.match(text(renderEmptyCommands({ disabled: false, onAdd: () => {} })), new RegExp(S.emptyCommandsButton));
  const notice = text(renderKeptNotice([
    { command_id: 5, name: "Command 5", reasons: [{ kind: "favorite", activity_id: 101 }] },
    { command_id: 6, name: "HDMI 1", reasons: [{ kind: "input", activity_id: 102 }] },
  ], CTX, () => {}));
  assert.match(notice, /Command 5: a favorite in Watch TV/);
  assert.match(notice, /HDMI 1: the input for Game Mode/);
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
  element._startReorder();
  element._moveInReorder(0, 1);
  // Nothing is saved before Done.
  assert.equal(calls.length, 0);
  assert.deepEqual(element._reorderedCommands().map((c: { name: string }) => c.name), ["B", "A", "C"]);
  await element._saveReorder();
  assert.deepEqual((calls[0][2] as Array<{ name: string }>).map((c) => c.name), ["B", "A", "C"]);
  assert.equal(element._reorderSlots, null);
  // Done without a change saves nothing.
  element._startReorder();
  await element._saveReorder();
  assert.equal(calls.length, 1);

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

test("move to top and bottom, Undo, and commands that change while reordering", async () => {
  const { element, calls } = modelTab();
  const order = () => element._reorderedCommands().map((c: { name: string }) => c.name).join("");
  element._startReorder();
  element._moveToEnd(2, "top");
  assert.equal(order(), "CAB");
  assert.equal(element._listNotice.text, S.movedToTop("C"));
  element._listNotice.undo();
  assert.equal(order(), "ABC");
  assert.equal(element._listNotice, null);
  element._moveToEnd(0, "bottom");
  assert.equal(order(), "BCA");
  // Another browser removed B and added D meanwhile.
  element._modelCommands = [element._modelCommands[0], element._modelCommands[2], { slot: 9, name: "D", activities: [] }];
  assert.equal(order(), "CAD");
  await element._saveReorder();
  assert.deepEqual((calls[0][2] as Array<{ name: string }>).map((c) => c.name), ["C", "A", "D"]);
});

test("Undo puts a removed command back: its place, its slot and its power role", async () => {
  const { element, calls } = modelTab();
  await element._removeCommand(1);
  assert.deepEqual(element._modelCommands.map((c: { name: string }) => c.name), ["A", "C"]);
  assert.equal(calls[0][3], null);
  assert.equal(element._listNotice.text, S.commandRemoved("B"));
  element._listNotice.undo();
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(element._modelCommands.map((c: { name: string; slot: number }) => [c.name, c.slot]), [["A", 0], ["B", 1], ["C", 4]]);
  assert.equal(calls[1][3], 2);
  assert.deepEqual(calls[1][5], [1]);
  // A later save takes the offer away: it was about the list as it was.
  await element._removeCommand(1);
  assert.notEqual(element._listNotice, null);
  await element._saveModel(element._modelCommands);
  assert.equal(element._listNotice, null);
});

test("the Action has its own dialog: kept on Done, dropped on Cancel, gone on Remove", () => {
  const { element } = modelTab();
  element._openCommandDialog(0);
  element._openCommandAction();
  element._handleModelActionChanged({ action: "perform-action", perform_action: "light.toggle" });
  assert.equal(element._commandDialog.action, null);
  element._commandActionDraft = null; // Cancel
  assert.equal(element._describeAction(element._commandDialog.action), null);

  element._openCommandAction();
  element._handleModelActionChanged({ action: "perform-action", perform_action: "light.toggle" });
  element._keepCommandAction(element._commandActionDraft.action);
  assert.equal(element._commandDialog.action.perform_action, "light.toggle");
  assert.equal(element._commandActionDraft, null);
  // Done without an Action picked is no Action.
  element._openCommandAction();
  element._keepCommandAction({ action: "perform-action" });
  assert.equal(element._commandDialog.action, null);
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
  // Bedroom's Fan is on the long press, which stays its own.
  assert.deepEqual(conflicts.otherDevices, []);
  assert.deepEqual(conflicts.shortPress, []);
  const notes = placementNotes(draft, conflicts, CTX, { devicePageLongPress: true }).map((n) => n.text);
  assert.deepEqual(notes, ['Replaces "Netflix" on RED short press in Watch TV']);
});

test("another Wifi Device gives up a button only where it has the same press", () => {
  const taken = (leg: "short" | "long" | "both", holders = OTHER, button = "red") =>
    otherDeviceTakeovers(holders, button, leg, ["101"]).map((t) => [t.holder.name, t.shared, t.whole]);
  assert.deepEqual(taken("short"), []);
  assert.deepEqual(taken("long"), [["Fan", ["101"], false]]);
  assert.deepEqual(taken("both"), [["Fan", ["101"], false]]);
  // A 10-slot command with a long press of its own holds both presses.
  const both = [{ ...OTHER[1], both_legs: true }];
  assert.deepEqual(taken("long", [OTHER[1]], "blue"), []);
  assert.deepEqual(taken("long", both, "blue"), [["Radio", ["101"], true]]);
});

test("a press another device has now is named, and so is the short press next to a long one", () => {
  const uses = [
    { button: "volup", leg: "short" as const, activity: "101", name: "Volume Up", device: "Soundbar", source: "hub" as const },
    { button: "volup", leg: "short" as const, activity: "102", name: "Volume Up", device: "Soundbar", source: "hub" as const },
  ];
  const draft = { ...draftFromCommand(null), name: "Hue", hard_button: "volup", activities: ["101", "102"] };
  const notes = (leg: "short" | "long") => {
    const d = { ...draft, button_leg: leg };
    return placementNotes(d, draftConflicts(d, OWN, OTHER, null, uses), CTX, { devicePageLongPress: true }).map((n) => [n.tone, n.text]);
  };
  assert.deepEqual(notes("short"), [["warn", "Replaces Volume Up on Soundbar in Watch TV, Game Mode"]]);
  assert.deepEqual(notes("long"), [
    ["info", S.longPressNote],
    ["info", S.shortPressContext("VOLUP", "Watch TV, Game Mode", "Volume Up on Soundbar")],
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
    'Replaces "Spotify" on RED long press in Watch TV',
    S.shortPressContext("RED", "Watch TV, Game Mode", "Netflix"),
  ]);
  assert.deepEqual(notes.map((n) => n.tone), ["info", "info", "warn", "info"]);
});

test("a takeover names what else the other command loses", () => {
  const texts = (draft: Partial<ReturnType<typeof draftFromCommand>>, own: WifiModelCommand[], others: WifiButtonHolder[] = []) => {
    const full = { ...draftFromCommand(null), name: "Doorbell", hard_button: "red", activities: ["101"], ...draft };
    return placementNotes(full, draftConflicts(full, own, others), CTX, { devicePageLongPress: true })
      .filter((note) => note.tone === "warn").map((note) => note.text);
  };
  // A favorite's activities are its button's too: the button goes in Game Mode as well.
  const favorite: WifiModelCommand[] = [{ slot: 0, name: "Netflix", add_as_favorite: true, activities: ["101", "102"], hard_button: "red" }];
  assert.deepEqual(texts({}, favorite), [
    'Replaces "Netflix" on RED short press in Watch TV',
    '"Netflix" also loses this button in Game Mode. It stays a favorite.',
  ]);
  assert.deepEqual(texts({ activities: ["101", "102"] }, favorite), ['Replaces "Netflix" on RED short press in Watch TV, Game Mode']);
  // Without the favorite it keeps the button there.
  assert.deepEqual(texts({}, [{ ...favorite[0], add_as_favorite: false }]), ['Replaces "Netflix" on RED short press in Watch TV']);

  // A 10-slot command holds both presses of its button: taking one takes the other.
  const lamp: WifiButtonHolder = { device_key: "b", device_name: "Lights", model: 1, index: 0, name: "Lamp", hard_button: "red", button_leg: "short", both_legs: true, add_as_favorite: false, activities: ["101"] };
  const paired = S.takeoverBoth("Lamp", "Lights", "RED", "Watch TV");
  assert.deepEqual(texts({}, [], [lamp]), [paired]);
  assert.deepEqual(texts({ button_leg: "long" }, [], [lamp]), [paired]);
  assert.deepEqual(texts({}, [], [{ ...lamp, both_legs: false }]), ['Replaces "Lamp" from Lights in Watch TV']);
  const favoriteLamp = { ...lamp, add_as_favorite: true, activities: ["101", "102"] };
  assert.deepEqual(texts({}, [], [favoriteLamp]), [
    S.takeoverBoth("Lamp", "Lights", "RED", "Watch TV, Game Mode"), S.staysFavorite("Lamp"),
  ]);
  assert.deepEqual(texts({}, [], [{ ...favoriteLamp, long_action: true }]), [
    S.takeoverUpgrade("Lamp", "Lights", "RED", "Watch TV, Game Mode"),
  ]);
});

test("a long press without an activity works on the device page, except on an X2", () => {
  const draft = { ...draftFromCommand(null), name: "Hue", hard_button: "red", button_leg: "long" as const };
  const notes = (devicePageLongPress: boolean, patch = {}) =>
    placementNotes({ ...draft, ...patch }, draftConflicts({ ...draft, ...patch }, [], []), CTX, { devicePageLongPress }).map((n) => n.text);
  assert.deepEqual(notes(true), [S.longPressNote, S.buttonDevicePageOnly]);
  assert.deepEqual(notes(false), [S.longPressNeedsActivity]);
  assert.deepEqual(notes(false, { activities: ["101"] }), [S.longPressNote, S.longPressDevicePageNote]);
  assert.deepEqual(notes(false, { button_leg: "short" }), [S.buttonDevicePageOnly]);
});

test("saving applies the takeovers, keeps the list order and leaves a stored input as it is", () => {
  const draft = { ...draftFromCommand(OWN[2]), hard_button: "red", button_leg: "long" as const, activities: ["101"] };
  const editInPlace = applyDraftToCommands(OWN, draft, draftConflicts(draft, OWN, []));
  assert.deepEqual(editInPlace.map((c) => c.slot), [0, 1, 2]);
  assert.equal(editInPlace[1].hard_button, "");
  assert.equal(editInPlace[1].add_as_favorite, true);
  assert.equal(editInPlace[2].button_leg, "long");
  // Part of the record's hash: changing it would ask for a Sync that writes nothing.
  assert.equal(editInPlace[2].input_activity_id, "102");

  const added = { ...draftFromCommand(null), name: "Game" };
  const next = applyDraftToCommands(OWN, added, draftConflicts(added, OWN, []));
  assert.equal(next.length, 4);
  assert.equal(next[2].input_activity_id, "102");
  assert.equal("slot" in next[3], false);
});

test("the dialog names what goes in the activities, once there is something to place", () => {
  const { element } = modelTab();
  element._editorActivities = () => [{ id: 101, name: "Watch TV" }];
  element._openCommandDialog(null);
  const label = () => /wm-placed-label[^>]*>([^<]*)/.exec(text(element._renderModelCommandDialog()))?.[1] ?? null;
  assert.equal(label(), null);
  element._patchCommandDialog({ add_as_favorite: true });
  assert.equal(label(), "Favorite in these activities");
  element._patchCommandDialog({ hard_button: "blue", button_leg: "long" });
  assert.equal(label(), "Favorite and Blue long press in these activities");
  element._patchCommandDialog({ add_as_favorite: false, hard_button: "red", button_leg: "short" });
  assert.equal(label(), "Red short press in these activities");
  assert.doesNotMatch(text(element._renderModelCommandDialog()), /wm-adv/);
});

test("a command with no favorite and no button keeps no activities; no button means a short press", () => {
  const row = commandFromDraft({ ...draftFromCommand(null), name: " Plain ", activities: ["101"], button_leg: "long" });
  assert.equal(row.name, "Plain");
  assert.deepEqual(row.activities, []);
  assert.equal(row.button_leg, "short");
  const notes = placementNotes({ ...draftFromCommand(null), add_as_favorite: true, hard_button: "red" }, draftConflicts(draftFromCommand(null), [], []), CTX, { devicePageLongPress: true });
  assert.deepEqual(notes.map((n) => n.text), [S.pickFavoriteActivities, S.buttonDevicePageOnly]);
});

test("one save carries placement, action and only the other binding shown in the warning", async () => {
  const { element, calls } = modelTab();
  element._wifiDevices.push({
    device_key: "dev-b", device_name: "Bedroom", configured_slot_count: 1, model: 2,
    wifi_commands: [
      { slot: 4, name: "Fan", hard_button: "red", button_leg: "long", activities: ["101"] },
      { slot: 5, name: "Lamp", hard_button: "red", button_leg: "short", activities: ["101"] },
    ],
    wifi: { power_on_command_id: 5, power_off_command_id: null },
  });
  element._editorActivities = () => [{ id: 101, name: "Watch TV" }];
  element._openCommandDialog(0);
  element._patchCommandDialog({ hard_button: "red", button_leg: "short", activities: ["101"], action: { action: "perform-action", perform_action: "light.toggle" } });
  await element._saveCommandDialog();
  // Lamp has RED's short press in another device; Fan's long press stays.
  assert.equal(calls.length, 1);
  assert.equal(calls[0][1], "dev-new");
  assert.deepEqual(calls[0][6], [{
    device_key: "dev-b", model: 2, slot: 5, name: "Lamp", button: "red", leg: "short", paired: false,
    favorite: false, activities: ["101"], shared: ["101"], kept: [],
  }]);
  assert.equal(element._commandDialog, null);
  const saved = (calls.at(-1)?.[2] as Array<Record<string, unknown>>)[0];
  assert.equal(saved.hard_button, "red");
  assert.deepEqual(saved.activities, ["101"]);
  assert.equal((saved.action as { perform_action?: string }).perform_action, "light.toggle");
});

test("a deleted activity is not sent as one the other command keeps the button in", async () => {
  const { element, calls } = modelTab();
  element._editorActivities = () => [{ id: 101, name: "Watch TV" }, { id: 102, name: "Game Mode" }];   // 999 is gone from the hub
  element._wifiDevices.push({ device_key: "old", device_name: "Lights", model: 1, commands: [
    { name: "Lamp", hard_button: "red", activities: ["101", "999"] },
    { name: "Fan", hard_button: "red", activities: ["101", "102", "999"] },
  ] });
  element._openCommandDialog(0);
  element._patchCommandDialog({ hard_button: "red", button_leg: "short", activities: ["101"] });
  await element._saveCommandDialog();
  const moves = calls[0][6] as Array<Record<string, unknown>>;
  assert.deepEqual(moves.map((m) => [m.name, m.activities, m.shared, m.kept]), [
    ["Lamp", ["101", "999"], ["101"], []],
    ["Fan", ["101", "102", "999"], ["101"], ["102"]],
  ]);
});

test("Save and Enter protect a paired Action and an X2 assignment without an activity", async () => {
  const { element, calls } = modelTab();
  element._hubVersion = () => "X2";
  element._editorActivities = () => [{ id: 101, name: "Watch TV" }, { id: 102, name: "Game Mode" }];
  element._openCommandDialog(0);
  element._patchCommandDialog({ hard_button: "red", button_leg: "long", activities: [] });
  await element._saveCommandDialog();
  assert.equal(calls.length, 0);
  assert.ok(text(element._renderModelCommandDialog()).includes(S.longPressNeedsActivity));
  const held = { name: "Lamp", hard_button: "red", long_press_enabled: true, add_as_favorite: true,
    activities: ["101", "102"], long_press_action: { action: "perform-action", perform_action: "light.toggle" } };
  element._wifiDevices.push({ device_key: "old", device_name: "Lights", model: 1, commands: [held] });
  element._patchCommandDialog({ button_leg: "short", activities: ["101"] });
  await element._saveCommandDialog();
  assert.equal(calls.length, 0);
  assert.match(text(element._renderModelCommandDialog()), /Upgrade Lights first to protect/);
  held.add_as_favorite = false;
  await element._saveCommandDialog();
  assert.equal(calls.length, 1);
  assert.equal(element._commandDialog, null);
});

test("a stale assignment keeps the editor open, reloads devices and restores the local list", async () => {
  const { element } = modelTab();
  const original = element._modelCommands;
  let loads = 0;
  element._loadWifiDevices = async () => { loads++; };
  element._wifiDevices.push({ device_key: "old", device_name: "Lights", model: 1,
    commands: [{ name: "Lamp", hard_button: "red", activities: ["101"] }] });
  element._editorActivities = () => [{ id: 101, name: "Watch TV" }];
  element.api = () => ({ setWifiCommandModel: async () => { throw { code: "button_changed" }; } });
  element._openCommandDialog(0);
  element._patchCommandDialog({ hard_button: "red", button_leg: "short", activities: ["101"] });
  await element._saveCommandDialog();
  assert.equal(element._commandDialog.error, S.buttonChanged);
  assert.deepEqual(element._modelCommands, original);
  assert.equal(loads, 1);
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
  const lit = text(renderCommandList({
    commands: [{ slot: 0, name: "A" }, { slot: 4, name: "C" }], ctx: CTX, power: POWER, capacity: 50, query: "", filter: "all", disabled: false, flash,
  }, { onOpen: () => {}, onAdd: () => {}, onReorder: () => {}, onQuery: () => {}, onFilter: () => {} }));
  assert.equal(lit.match(/wifi-ir-flash/g)?.length, 1);
  assert.ok(lit.indexOf("wifi-ir-flash") > lit.indexOf("data-slot=4"));
  element.lastWifiPress = { ...element.lastWifiPress, deviceId: 3 };
  assert.equal(element._modelPressFlash(), null);
});
