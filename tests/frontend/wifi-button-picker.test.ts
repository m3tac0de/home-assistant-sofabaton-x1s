/**
 * The button picker of a Wifi command: what each press of a key does now,
 * and how a pick ends up in the command's draft.
 */
import test from "node:test";
import assert from "node:assert/strict";
import "../../custom_components/sofabaton_x1s/www/src/tabs/wifi-commands-tab";
import { TOOLS_CARD_STRINGS } from "../../custom_components/sofabaton_x1s/www/src/strings";
import {
  buttonUsesKnown,
  configButtonUses,
  hubButtonUses,
  remoteKeyRows,
  startingLeg,
  usesOfPress,
} from "../../custom_components/sofabaton_x1s/www/src/tabs/wifi-button-picker";
import type { BackupBundlePayload } from "../../custom_components/sofabaton_x1s/www/src/shared/ha-context";

const S = TOOLS_CARD_STRINGS.wifiCommands;
const WifiCommandsTabElement = customElements.get("sofabaton-wifi-commands-tab") as { new (): any };
const VOLUP = 0xb6, VOLDN = 0xb9, MUTE = 0xb8, BLUE = 0xc1;
const KEY: Record<number, string> = { [VOLUP]: "volup", [VOLDN]: "voldn", [MUTE]: "mute", [BLUE]: "blue" };

function text(template: unknown): string {
  if (typeof template === "string" || typeof template === "number") return String(template);
  if (Array.isArray(template)) return template.map(text).join("");
  if (template && typeof template === "object") {
    const t = template as { strings?: unknown[]; values?: unknown[] };
    const strings = t.strings ?? [], values = t.values ?? [];
    if (!strings.length) return values.map(text).join("");
    return strings.map((part, i) => text(part) + (i < values.length ? text(values[i]) : "")).join("");
  }
  return "";
}

const row = (button_id: number, short: [number, number] | null, long: [number, number] | null = null) => ({
  button_id,
  device_id: short?.[0] ?? 0,
  command_id: short?.[1] ?? 0,
  long_press_device_id: long?.[0] ?? null,
  long_press_command_id: long?.[1] ?? null,
});

/** Watch TV (101) and Music (102), a Soundbar (4) and the Wifi Device (14). */
const BUNDLE = {
  kind: "sofabaton_x1s_backup",
  schema_version: 1,
  devices: [
    { device: { device_id: 4, name: "Soundbar" }, commands: [{ command_id: 1, name: "Volume Up" }, { command_id: 2, name: "Volume Down" }, { command_id: 3, name: "Bass Down" }] },
    { device: { device_id: 14, name: "Remote" }, commands: [{ command_id: 1, name: "Curtains Close" }, { command_id: 2, name: "Curtains Open" }] },
  ],
  activities: [
    {
      complete: true, device: { device_id: 101, name: "Watch TV" }, macros: [{ button_id: 5, name: "Movie Night" }],
      button_bindings: [row(VOLUP, [4, 1]), row(VOLDN, [4, 2], [4, 3]), row(MUTE, [101, 5]), row(BLUE, [14, 1], [14, 2])],
    },
    { complete: true, device: { device_id: 102, name: "Music" }, macros: [], button_bindings: [row(VOLUP, [4, 1])] },
  ],
} as unknown as BackupBundlePayload;

const NONE = () => false;
const keyOf = (code: number) => KEY[code] ?? "";

test("the hub's own buttons name the command and its device, a macro its name", () => {
  const uses = hubButtonUses(BUNDLE, NONE, keyOf);
  const line = (button: string, leg: "short" | "long", acts = ["101", "102"]) =>
    usesOfPress(uses, button, leg, acts).map((use) => [use.name, use.device, use.activities]);
  assert.deepEqual(line("volup", "short"), [["Volume Up", "Soundbar", ["101", "102"]]]);
  assert.deepEqual(line("volup", "short", ["102"]), [["Volume Up", "Soundbar", ["102"]]]);
  assert.deepEqual(line("volup", "long"), []);
  assert.deepEqual(line("voldn", "long"), [["Bass Down", "Soundbar", ["101"]]]);
  assert.deepEqual(line("mute", "short"), [["Movie Night", "", ["101"]]]);
});

test("a press that Wifi Commands put on the hub is left to its config", () => {
  const uses = hubButtonUses(BUNDLE, (press) => press.deviceId === 14 && press.commandId === 1 && press.leg === "short", keyOf);
  assert.deepEqual(usesOfPress(uses, "blue", "short", ["101"]), []);
  // The other one was set in the activity editor.
  assert.deepEqual(usesOfPress(uses, "blue", "long", ["101"]).map((use) => use.name), ["Curtains Open"]);
});

test("a 10-slot command with a long press of its own holds both presses", () => {
  const command = { name: "Radio", device_name: "Kitchen", hard_button: "blue", button_leg: "short" as const, activities: ["101"] };
  const legs = (both_legs: boolean) => configButtonUses([{ ...command, both_legs }]).map((use) => use.leg);
  assert.deepEqual(legs(false), ["short"]);
  assert.deepEqual(legs(true), ["short", "long"]);
  assert.deepEqual(configButtonUses([{ ...command, hard_button: "" }]), []);
});

test("a tapped key starts on its free press", () => {
  const uses = hubButtonUses(BUNDLE, NONE, keyOf);
  assert.equal(startingLeg(uses, "volup", ["101"], "short"), "long");
  assert.equal(startingLeg(uses, "voldn", ["101"], "short"), "short");
  assert.equal(startingLeg(uses, "voldn", ["102"], "short"), "short");
});

test("the keys follow the remote; an X2 has a few more", () => {
  const keys = (isX2: boolean) => remoteKeyRows(isX2).flat().filter(Boolean);
  assert.equal(keys(false).length, 20);
  assert.equal(keys(true).length, 27);
  assert.equal(new Set(keys(true)).size, 27);
  assert.ok(!keys(false).some((key) => ["a", "b", "c", "exit", "dvr", "play", "guide"].includes(key)));
});

test("an activity without a copy is not called free", () => {
  assert.equal(buttonUsesKnown(BUNDLE, ["101", "102"]), true);
  assert.equal(buttonUsesKnown(BUNDLE, ["101", "103"]), false);
  assert.equal(buttonUsesKnown(null, []), false);
});

function tab(bundle: BackupBundlePayload | null = BUNDLE) {
  const element = new WifiCommandsTabElement() as any;
  element.hub = { entry_id: "entry-1" };
  element.hass = { callWS: async () => ({ bundle }) };
  element._selectedDeviceKey = "dev-new";
  element._modelCommands = [
    { slot: 0, name: "Curtains Close", activities: ["101"], hard_button: "blue", button_leg: "short" },
    { slot: 1, name: "Curtains Open", activities: [] },
  ];
  element._wifiDevices = [{
    device_key: "dev-new", device_name: "Remote", model: 2, deployed_device_id: 14,
    wifi: { deployed: { commands: [{ slot: 1, hard_button: "blue", button_leg: "long", activities: ["101"] }] } },
  }];
  element._editorActivities = () => [{ id: 101, name: "Watch TV" }, { id: 102, name: "Music" }];
  element._activityName = (id: string) => ({ "101": "Watch TV", "102": "Music" } as Record<string, string>)[id];
  return element;
}

const presses = (element: any) => {
  const html = text(element._renderCommandButtonDialog());
  return [...html.matchAll(/data-leg=(\w+)[\s\S]*?<\/button>/g)].map((m) => [m[1], ...[...m[0].matchAll(/<small[^>]*>([^<]*)<\/small>/g)].map((s) => s[1])]);
};

/** Tap a key as the picker's own handler does. */
function tap(element: any, key: string) {
  const find = (node: any): any => {
    if (Array.isArray(node)) return node.map(find).find(Boolean);
    if (!node || typeof node !== "object" || !node.values) return null;
    if (node.strings?.some((part: string) => part.includes("data-key=")) && node.values.includes(key)) return node.values.find((v: unknown) => typeof v === "function");
    return node.values.map(find).find(Boolean);
  };
  find(element._renderCommandButtonDialog())();
}

test("a pick shows what the press does now, and goes into the draft on Use", async () => {
  const element = tab();
  element._openCommandDialog(1);
  await element._loadButtonBundle();
  element._commandButtonDraft = { button: "", leg: "short" };
  assert.match(text(element._renderCommandButtonDialog()), new RegExp(S.buttonPickerDot("Watch TV", false)));

  tap(element, "volup");
  // Taken by the Soundbar: the long press is offered.
  assert.deepEqual(element._commandButtonDraft, { button: "volup", leg: "long" });
  assert.deepEqual(presses(element), [["short", "Now: Volume Up on Soundbar in Watch TV"], ["long", "Free"]]);

  tap(element, "blue");
  // Its own long press at the last Sync goes with the next one.
  assert.deepEqual(presses(element), [["short", "Now: Curtains Close in Watch TV"], ["long", "Free"]]);
  // Nothing is in the command before Use.
  assert.equal(element._commandDialog.hard_button, "");
});

test("a dot marks a key with no free press; without one there is no explanation of it", async () => {
  const element = tab();
  element._openCommandDialog(1);
  await element._loadButtonBundle();
  element._commandButtonDraft = { button: "", leg: "short" };
  const dotted = () => {
    const html = text(element._renderCommandButtonDialog());
    return [...html.matchAll(/data-key=(\w+)[\s\S]*?<\/button>/g)].filter((m) => m[0].includes("wm-key-dot")).map((m) => m[1]);
  };
  // Volume up and Mute do something on their short press only.
  assert.deepEqual(dotted(), ["voldn"]);
  // The free press has to be free in each chosen activity.
  element._patchCommandDialog({ activities: ["102"] });
  assert.deepEqual(dotted(), []);
  assert.doesNotMatch(text(element._renderCommandButtonDialog()), /in use in Music/);
  element._patchCommandDialog({ activities: ["101", "102"] });
  assert.deepEqual(dotted(), ["voldn"]);
  assert.match(text(element._renderCommandButtonDialog()), /Each press is in use in at least one of these activities: Watch TV, Music/);
});

test("without a copy of the hub no press is called free", async () => {
  const element = tab(null);
  element._openCommandDialog(1);
  await element._loadButtonBundle();
  element._commandButtonDraft = { button: "volup", leg: "short" };
  assert.deepEqual(presses(element), [["short"], ["long"]]);
  assert.match(text(element._renderCommandButtonDialog()), /has no copy of the buttons in at least one of these activities/);
});

test("the button field says a new press was free, and nothing about a stored one", async () => {
  const element = tab();
  element._openCommandDialog(1);
  await element._loadButtonBundle();
  const field = () => text(element._renderModelCommandDialog()).includes(S.pressWasFree);
  element._patchCommandDialog({ hard_button: "volup", button_leg: "long", activities: ["101"] });
  assert.equal(field(), true);
  element._patchCommandDialog({ button_leg: "short" });
  assert.equal(field(), false);
  assert.match(text(element._renderModelCommandDialog()), /Replaces Volume Up on Soundbar in Watch TV/);
  element._openCommandDialog(0);
  assert.equal(field(), false);
});
