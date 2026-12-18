import test from "node:test";
import assert from "node:assert/strict";
import { nothing } from "lit";
import { SofabatonRemoteCardEditor } from "../../remote-card/src/remote-card-editor-element";
import { renderGeneralOptionsSection } from "../../remote-card/src/editor-sections/general-options";
import { renderStylingOptionsSection } from "../../remote-card/src/editor-sections/styling-options";
import { renderGroupOrderSection } from "../../remote-card/src/editor-sections/group-order";
import { REMOTE_CARD_CSS } from "../../remote-card/src/remote-card-styles";
import type { HassLike } from "../../remote-card/src/remote-card-types";
import { str } from "../../remote-card/src/remote-card-strings";
import type { RemoteCardConfig } from "../../remote-card/src/remote-card-types";

// The editor dispatches window events for the preview-activity handshake;
// give Node a minimal window so setConfig/selection changes can run.
if (typeof (globalThis as Record<string, unknown>).window === "undefined") {
  (globalThis as Record<string, unknown>).window = {
    dispatchEvent: () => true,
  };
}

function templateHasString(template: unknown, expected: string): boolean {
  if (typeof template === "string") return template.includes(expected);
  if (Array.isArray(template)) return template.some((value) => templateHasString(value, expected));
  if (template && typeof template === "object") {
    const maybeTemplate = template as { strings?: unknown[]; values?: unknown[] };
    return templateHasString(maybeTemplate.strings ?? [], expected)
      || templateHasString(maybeTemplate.values ?? [], expected);
  }
  return false;
}

function templateText(template: unknown): string {
  if (typeof template === "string") return template;
  if (Array.isArray(template)) return template.map(templateText).join("");
  if (template && typeof template === "object") {
    const maybeTemplate = template as { strings?: unknown[]; values?: unknown[] };
    const strings = maybeTemplate.strings ?? [];
    const values = maybeTemplate.values ?? [];
    let text = "";
    for (let index = 0; index < strings.length; index += 1) {
      text += templateText(strings[index]);
      if (index < values.length) text += templateText(values[index]);
    }
    return text;
  }
  return "";
}

// Tests poke the editor's private mutation methods (house style — see
// backup-tab.test.ts), so the handle is intentionally untyped.
type EditorHandle = Record<string, any> & {
  setConfig(config: RemoteCardConfig): void;
};

function createEditor(config: RemoteCardConfig): {
  editor: EditorHandle;
  changes: Array<Record<string, unknown>>;
} {
  const editor = new SofabatonRemoteCardEditor() as unknown as EditorHandle;
  const changes: Array<Record<string, unknown>> = [];
  (editor as unknown as EventTarget).addEventListener("config-changed", (event) => {
    changes.push((event as CustomEvent<{ config: Record<string, unknown> }>).detail.config);
  });
  editor.setConfig(config);
  return { editor, changes };
}

// ---------- shell: config plumbing ----------

test("editor exposes the active locale direction on its host", () => {
  const { editor } = createEditor({ entity: "" });
  editor.hass = {
    states: {},
    locale: { language: "ar-SA" },
  } as HassLike;
  assert.equal((editor as unknown as HTMLElement).lang, "ar-sa");
  assert.equal((editor as unknown as HTMLElement).dir, "rtl");

  editor.hass = {
    states: {},
    locale: { language: "en-GB" },
  } as HassLike;
  assert.equal((editor as unknown as HTMLElement).dir, "ltr");
});

test("RTL card styling preserves the physical remote-control grid", () => {
  assert.match(REMOTE_CARD_CSS, /:host\(\[dir="rtl"\]\) \.dpad/);
  assert.match(REMOTE_CARD_CSS, /border-inline-start/);
  assert.doesNotMatch(REMOTE_CARD_CSS, /text-align: left !important/);
});

test("editor strips transient keys from incoming config and from fired configs", () => {
  const { editor, changes } = createEditor({
    entity: "remote.living_room",
    preview_activity: "101",
    commands: [{ name: "x" }],
    use_background_override: true,
    background_override: [10, 20, 30],
  } as RemoteCardConfig);

  assert.equal("preview_activity" in editor._config, false);
  assert.equal("commands" in editor._config, false);

  editor._setAutomationAssistEnabled(true);
  assert.equal(changes.length, 1);
  const fired = changes[0];
  assert.equal(fired.show_automation_assist, true);
  assert.equal(fired.entity, "remote.living_room");
  // The helper toggle never reaches the stored config.
  assert.equal("use_background_override" in fired, false);
  assert.equal("preview_activity" in fired, false);
  assert.equal("commands" in fired, false);
  // ...but the real background override survives.
  assert.deepEqual(fired.background_override, [10, 20, 30]);
});

test("merge handler wipes background_override when the toggle turns off", () => {
  const { editor, changes } = createEditor({
    entity: "remote.living_room",
    background_override: [10, 20, 30],
  });

  editor._mergeFormValue({ use_background_override: false });
  assert.equal(changes.length, 1);
  assert.equal("background_override" in changes[0], false);
});

test("merge handler is stable: identical values fire no config-changed", () => {
  const { editor, changes } = createEditor({
    entity: "remote.living_room",
    theme: "Midnight",
  });

  editor._mergeFormValue({ theme: "Midnight" });
  assert.equal(changes.length, 0);
});

test("entity change resets the layout selection to default", () => {
  const { editor, changes } = createEditor({ entity: "remote.living_room" });
  editor._layoutSelection = "101";

  editor._mergeFormValue({ entity: "remote.other" });
  assert.equal(editor._layoutSelection, "default");
  assert.equal(changes.length, 1);
  assert.equal(changes[0].entity, "remote.other");
});

test("an unavailable entity keeps the layout selection instead of jumping to default (CR-F4b-2)", () => {
  const { editor, changes } = createEditor({ entity: "remote.living_room" });
  editor.hass = {
    states: { "remote.living_room": { entity_id: "remote.living_room", state: "unavailable", attributes: {} } },
    locale: { language: "en" },
    callWS: async () => ({}),
  };
  editor._layoutSelection = "device:8";

  const text = templateText(editor.render());

  assert.equal(editor._layoutSelection, "device:8");
  assert.ok(text.includes("Device 8"), "the kept selection is listed");
  assert.equal(changes.length, 0);
});

// ---------- shell: group order mutations ----------

test("moving a group by key swaps it with its visible neighbour", () => {
  const { editor, changes } = createEditor({ entity: "remote.living_room" });

  // Default order starts: activity, macro_favorites, ... — moving activity
  // down swaps it with macro_favorites. Default-layout writes land in
  // layouts.default (top level stays card settings only).
  editor._moveGroupByKey("activity", +1);
  assert.equal(changes.length, 1);
  const layouts = changes[0].layouts as Record<string, { group_order?: string[] }>;
  const order = layouts.default.group_order as string[];
  assert.equal(order[0], "macro_favorites");
  assert.equal(order[1], "activity");
});

test("moving by key skips rows hidden for the current hub (abc on non-X2)", () => {
  const { editor, changes } = createEditor({ entity: "remote.living_room" });

  // colors is last visible on non-X2 (abc hidden): moving it down is a no-op.
  editor._moveGroupByKey("colors", +1);
  assert.equal(changes.length, 0);
});

test("reset on the default selection deletes the stored keys back to defaults", () => {
  // Reset means "built-in defaults", stored as the absence of keys — the
  // saved YAML shrinks instead of materializing the whole default set.
  const { editor, changes } = createEditor({
    entity: "remote.living_room",
    show_nav: false,
    group_order: ["colors", "dpad", "activity"],
    layouts: { default: { show_dvr: false }, "101": { show_nav: false } },
  });

  editor._resetGroupOrder();
  assert.equal(changes.length, 1);
  assert.equal("group_order" in changes[0], false);
  assert.equal("show_nav" in changes[0], false);
  // layouts.default is part of the default layout; other overrides survive.
  assert.deepEqual(changes[0].layouts, { "101": { show_nav: false } });
});

test("device master switch and open_device live in the device_mode block", () => {
  const { editor, changes } = createEditor({ entity: "remote.living_room" });

  editor._setDeviceModeEnabled(false);
  assert.deepEqual(changes.at(-1)?.device_mode, { enabled: false });

  // Re-enabling is the default: the block disappears entirely.
  editor._setDeviceModeEnabled(true);
  assert.equal("device_mode" in (changes.at(-1) ?? {}), false);

  editor._setOpenDevice("9");
  assert.deepEqual(changes.at(-1)?.device_mode, { open_device: 9 });
  editor._setOpenDevice("");
  assert.equal("device_mode" in (changes.at(-1) ?? {}), false);
});

test("initial-view select value routes to open_device; the sentinel clears it", () => {
  const { editor, changes } = createEditor({ entity: "remote.living_room" });

  editor._onInitialViewChanged("9");
  assert.deepEqual(changes.at(-1)?.device_mode, { open_device: 9 });

  // The "current" sentinel (and a cleared select) drop open_device again.
  editor._onInitialViewChanged("current");
  assert.equal("device_mode" in (changes.at(-1) ?? {}), false);

  editor._onInitialViewChanged("9");
  editor._onInitialViewChanged("");
  assert.equal("device_mode" in (changes.at(-1) ?? {}), false);

  editor._onInitialViewChanged("9");
  editor._onInitialViewChanged(undefined);
  assert.equal("device_mode" in (changes.at(-1) ?? {}), false);
});

test("long press switch stores the minimal block and drops it when disabled", () => {
  const { editor, changes } = createEditor({ entity: "remote.living_room" });

  // Already off: no change fired.
  editor._setLongPressEnabled(false);
  assert.equal(changes.length, 0);

  editor._setLongPressEnabled(true);
  assert.deepEqual(changes.at(-1)?.hold_repeat, { enabled: true });

  // Deselecting groups writes explicit false; re-selecting removes it.
  editor._setLongPressGroups(["volume", "dpad"]);
  assert.deepEqual(changes.at(-1)?.hold_repeat, { enabled: true, channel: false });
  editor._setLongPressGroups(["volume", "dpad"]);
  assert.equal(changes.length, 2, "identical selection fires nothing");
  editor._setLongPressGroups(["volume", "channel", "dpad"]);
  assert.deepEqual(changes.at(-1)?.hold_repeat, { enabled: true });

  // Disabling drops the whole block (the group selection with it).
  editor._setLongPressGroups(["channel"]);
  editor._setLongPressEnabled(false);
  assert.equal("hold_repeat" in (changes.at(-1) ?? {}), false);
});

test("reset on a device selection drops only that device layer", () => {
  const { editor, changes } = createEditor({
    entity: "remote.living_room",
    device_mode: {
      open_device: 3,
      layouts: { default: { c_as_rows: true }, "3": { show_nav: false } },
    },
  });
  editor._layoutSelection = "device:3";

  editor._resetGroupOrder();
  assert.equal(changes.length, 1);
  assert.deepEqual(changes[0].device_mode, {
    open_device: 3,
    layouts: { default: { c_as_rows: true } },
  });
});

test("reset on an activity selection drops only that layout override", () => {
  const { editor, changes } = createEditor({
    entity: "remote.living_room",
    layouts: { "101": { show_nav: false }, "102": { show_mid: false } },
  });
  editor._layoutSelection = "101";

  editor._resetGroupOrder();
  assert.equal(changes.length, 1);
  const layouts = changes[0].layouts as Record<string, unknown>;
  assert.equal("101" in layouts, false);
  assert.deepEqual(layouts["102"], { show_mid: false });
});

// ---------- sections: template structure ----------

/** Template serialized with functions dropped, so schema objects are searchable. */
function templateJson(template: unknown): string {
  return JSON.stringify(template, (_key, value) =>
    typeof value === "function" ? undefined : value,
  );
}

function generalOptionsParams(overrides: Record<string, unknown> = {}) {
  return {
    hass: null,
    expanded: true,
    onToggleExpanded: () => undefined,
    automationAssistEnabled: true,
    onSetAutomationAssist: () => undefined,
    deviceMode: null,
    longPress: {
      enabled: false,
      selected: [],
      onSetEnabled: () => undefined,
      onSetSelected: () => undefined,
    },
    ...overrides,
  };
}

test("general options section renders key capture and hold-to-repeat rows, in that order", () => {
  const on = renderGeneralOptionsSection(generalOptionsParams());
  const text = templateText(on);
  assert.match(text, /General options/);
  assert.match(text, /Key capture/);
  assert.match(text, /Enable hold-to-repeat/);
  assert.ok(text.indexOf("Key capture") < text.indexOf("Enable hold-to-repeat"));
  assert.equal(templateHasString(on, "sb-opt-key-capture"), true);
  assert.equal(templateHasString(on, "sb-opt-long-press"), true);
  // No device-mode row unless the shell offers one (x1s hub with devices).
  assert.equal(templateHasString(on, "sb-opt-device-mode"), false);
  // Hold-to-repeat off: the button list stays hidden.
  assert.doesNotMatch(templateJson(on), /"name":"long_press_buttons"/);

  const collapsed = renderGeneralOptionsSection(generalOptionsParams({ expanded: false }));
  assert.equal(templateHasString(collapsed, "sb-exp-collapsed"), true);
});

test("general options section renders the device-mode row between the others and its initial view only when on", () => {
  const off = renderGeneralOptionsSection(
    generalOptionsParams({
      deviceMode: {
        enabled: false,
        openDevice: "current",
        options: [{ value: "current", label: "Current activity" }],
        onSetEnabled: () => undefined,
        onSetOpenDevice: () => undefined,
      },
    }),
  );
  const offText = templateText(off);
  assert.ok(offText.indexOf("Key capture") < offText.indexOf("Enable device mode"));
  assert.ok(offText.indexOf("Enable device mode") < offText.indexOf("Enable hold-to-repeat"));
  assert.doesNotMatch(templateJson(off), /"name":"open_device"/);

  const on = renderGeneralOptionsSection(
    generalOptionsParams({
      deviceMode: {
        enabled: true,
        openDevice: "9",
        options: [
          { value: "current", label: "Current activity" },
          { value: "9", label: "TV" },
        ],
        onSetEnabled: () => undefined,
        onSetOpenDevice: () => undefined,
      },
    }),
  );
  assert.match(templateJson(on), /"name":"open_device"/);
});

test("general options section lists the hold-to-repeat button groups while enabled", () => {
  const on = renderGeneralOptionsSection(
    generalOptionsParams({
      longPress: {
        enabled: true,
        selected: ["volume", "channel", "dpad"],
        onSetEnabled: () => undefined,
        onSetSelected: () => undefined,
      },
    }),
  );
  // The schema carries the three groups with their localized labels.
  const schema = templateJson(on);
  assert.match(schema, /"name":"long_press_buttons"/);
  assert.match(schema, /"value":"volume","label":"Volume"/);
  assert.match(schema, /"value":"channel","label":"Channel"/);
  assert.match(schema, /"value":"dpad","label":"Direction pad"/);
  assert.match(schema, /"multiple":true,"mode":"list"/);
});

test("styling section only offers the color picker while the override is on", () => {
  const base = { entity: "remote.living_room" };
  const schemaNames = (config: RemoteCardConfig): string[] => {
    const result = renderStylingOptionsSection({
      hass: null,
      config,
      expanded: true,
      onToggleExpanded: () => undefined,
      onValueChanged: () => undefined,
    });
    const collect = (template: unknown): string[] => {
      if (Array.isArray(template)) return template.flatMap(collect);
      if (template && typeof template === "object") {
        const record = template as { name?: string; values?: unknown[] };
        const own = typeof record.name === "string" ? [record.name] : [];
        return own.concat(collect(record.values ?? []));
      }
      return [];
    };
    return collect(result);
  };

  assert.equal(schemaNames(base).includes("background_override"), false);
  assert.equal(
    schemaNames({ ...base, use_background_override: true }).includes("background_override"),
    true,
  );
});

function groupOrderParams(overrides: Record<string, unknown> = {}) {
  return {
    hass: null,
    expanded: true,
    selection: "default",
    selectionOptions: [{ value: "default", label: "Default" }],
    selectionNote: "note",
    visibleOrder: ["activity", "macro_favorites", "dpad"],
    isEditorX2: false,
    asRows: false,
    visibleRows: 2,
    sortableReady: false,
    macroEnabled: true,
    favoritesEnabled: true,
    volumeEnabled: true,
    channelEnabled: true,
    mediaEnabled: true,
    dvrEnabled: true,
    showNumpadSwitch: false,
    numpadEnabled: true,
    touchpadEnabled: true,
    isDeviceSelection: false,
    shortcutsStrip: nothing as typeof nothing,
    shortcutsPanel: nothing as typeof nothing,
    commandsEnabled: true,
    powerEnabled: true,
    showDeviceModeSwitch: false,
    deviceModeEnabled: true,
    isGroupEnabled: () => true,
    groupLabel: (key: string) => key,
    onToggleExpanded: () => undefined,
    onSelectLayout: () => undefined,
    onSetMacro: () => undefined,
    onSetFavorites: () => undefined,
    onSetCommands: () => undefined,
    onSetPower: () => undefined,
    onSetDeviceMode: () => undefined,
    onSetVolume: () => undefined,
    onSetChannel: () => undefined,
    onSetMedia: () => undefined,
    onSetDvr: () => undefined,
    onSetNumpad: () => undefined,
    onSetTouchpad: () => undefined,
    onSetGroupEnabled: () => undefined,
    rowMenuKey: null,
    onToggleRowMenu: () => undefined,
    favoriteDeviceNamesAvailable: true,
    favoriteDeviceNames: false,
    onSetFavoriteDeviceNames: () => undefined,
    onSetMfAsRows: () => undefined,
    onSetMfRowVisibleRows: () => undefined,
    onMoveGroupByKey: () => undefined,
    onMoveGroupByVisibleIndex: () => undefined,
    onResetGroupOrder: () => undefined,
    ...overrides,
  };
}

test("group order section renders up/down buttons until ha-sortable is ready", () => {
  const buttons = renderGroupOrderSection(groupOrderParams());
  assert.equal(templateHasString(buttons, "sb-move-wrap"), true);
  assert.equal(templateHasString(buttons, "ha-sortable"), false);

  const sortable = renderGroupOrderSection(groupOrderParams({ sortableReady: true }));
  assert.equal(templateHasString(sortable, "ha-sortable"), true);
  assert.equal(templateHasString(sortable, "sb-drag-handle"), true);
  assert.equal(templateHasString(sortable, "sb-move-wrap"), false);
});

test("with ha-sortable the drag handle still reorders from the keyboard (CR-F4b-6)", () => {
  const moves: Array<[string, number]> = [];
  const result = renderGroupOrderSection(groupOrderParams({
    sortableReady: true,
    onMoveGroupByKey: (key: string, delta: number) => { moves.push([key, delta]); },
  }));
  assert.equal(templateHasString(result, 'role="button"'), true);
  const handlers = collectHandlers(result, "@keydown=");
  // The rows render in visibleOrder: activity, macro_favorites, dpad.
  const fake = (key: string) => ({
    key,
    preventDefault() {},
    stopPropagation() {},
    currentTarget: { getRootNode: () => ({ querySelector: () => null }) },
  });
  (globalThis as { requestAnimationFrame?: unknown }).requestAnimationFrame ??= (fn: () => void) => fn();
  handlers[1](fake("ArrowDown"));
  handlers[0](fake("ArrowUp")); // first row cannot move up
  assert.deepEqual(moves, [["macro_favorites", 1]]);
});

test("layout switches and the rows stepper carry names (CR-F4b-5)", () => {
  const result = renderGroupOrderSection(groupOrderParams());
  assert.equal(templateHasString(result, str().editor.fewerVisibleRows), true);
  assert.equal(templateHasString(result, str().editor.moreVisibleRows), true);
  assert.equal(templateHasString(result, str().editor.macrosFavoritesAsRows), true);
});

function collectHandlers(template: unknown, binding: string): Array<(event: unknown) => void> {
  const found: Array<(event: unknown) => void> = [];
  const visit = (node: unknown) => {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) { node.forEach(visit); return; }
    const { strings, values } = node as { strings?: string[]; values?: unknown[] };
    if (strings && values) {
      values.forEach((value, index) => {
        if (strings[index].trimEnd().endsWith(binding) && typeof value === "function") found.push(value as (event: unknown) => void);
        else visit(value);
      });
    }
  };
  visit(template);
  return found;
}

test("device selections render Commands and Power switches on the mf rows", () => {
  const result = renderGroupOrderSection(
    groupOrderParams({
      isDeviceSelection: true,
      visibleOrder: ["macro_favorites"],
    }),
  );
  const text = templateText(result);
  assert.equal(text.includes("Commands"), true);
  assert.equal(text.includes("Power"), true);
  // Activity selections keep Macros/Favorites and show no Power switch.
  const activity = templateText(
    renderGroupOrderSection(groupOrderParams({ visibleOrder: ["macro_favorites"] })),
  );
  assert.equal(activity.includes("Power"), false);
  assert.equal(activity.includes("Macros"), true);
});

test("the Mode switch follows the Activity/device toggle: off and inert while the row is hidden", () => {
  // The card hides the mode toggle together with the activity row, so the
  // editor switch must read off and be inert while Activity/device is off.
  const params = (activityOn: boolean) =>
    groupOrderParams({
      showDeviceModeSwitch: true,
      deviceModeEnabled: true,
      visibleOrder: ["activity"],
      isGroupEnabled: (key: string) => (key === "activity" ? activityOn : true),
    });
  const off = templateText(renderGroupOrderSection(params(false)));
  assert.equal(off.includes("sb-layout-switch-item is-disabled"), true);
  const on = templateText(renderGroupOrderSection(params(true)));
  assert.equal(on.includes("sb-layout-switch-item is-disabled"), false);
});

test("group order section renders one order row per visible group", () => {
  const result = renderGroupOrderSection(groupOrderParams());
  const text = templateText(result);
  assert.equal(text.match(/sb-layout-row-order/g)?.length, 3);
});

test("the as-rows switch and stepper sit under the list, not in the row menu", () => {
  const result = renderGroupOrderSection(groupOrderParams());
  const text = templateText(result);
  assert.equal(text.includes("sb-mf-rows-row"), true);
  assert.equal(text.includes("Macros/Favorites as rows"), true);
  // The mf rows stepper reflects the disabled state when rows mode is off.
  assert.equal(text.includes("sb-mf-rows-stepper-item is-disabled"), true);
  const open = templateText(
    renderGroupOrderSection(groupOrderParams({ rowMenuKey: "macro_favorites", asRows: false })),
  );
  const panel = open.slice(open.indexOf("sb-row-menu-panel"), open.indexOf("sb-mf-rows-row"));
  assert.equal(panel.includes("Macros/Favorites as rows"), false);
  assert.equal(panel.includes("Show device names"), true);
});

test("only the favorites rows carry the row options button, other rows reserve its slot", () => {
  const result = renderGroupOrderSection(groupOrderParams());
  const text = templateText(result);
  assert.equal(text.match(/sb-row-menu-btn/g)?.length, 1);
  assert.equal(text.match(/sb-row-menu-spacer/g)?.length, 2);
  assert.equal(templateHasString(result, "sb-row-menu-panel"), false);

  // Split rows: the favorites row has the menu, the macros row does not.
  const split = templateText(
    renderGroupOrderSection(
      groupOrderParams({ asRows: true, visibleOrder: ["macros_row", "favorites_row"], rowMenuKey: "favorites_row" }),
    ),
  );
  assert.equal(split.match(/sb-row-menu-btn/g)?.length, 1);
  assert.equal(split.includes("Show device names"), true);
});

test("no row menu where device names cannot apply", () => {
  // No `devices` attribute (official integration, or cache off).
  const noDevices = templateText(
    renderGroupOrderSection(groupOrderParams({ favoriteDeviceNamesAvailable: false, rowMenuKey: "macro_favorites" })),
  );
  assert.equal(noDevices.includes("sb-row-menu-btn"), false);
  assert.equal(noDevices.includes("sb-row-menu-spacer"), false);
  assert.equal(noDevices.includes("Show device names"), false);

  // Device (Commands) layouts: no menu, the as-rows switch is still there.
  const commands = templateText(
    renderGroupOrderSection(
      groupOrderParams({ isDeviceSelection: true, visibleOrder: ["macro_favorites"], rowMenuKey: "macro_favorites" }),
    ),
  );
  assert.equal(commands.includes("sb-row-menu-btn"), false);
  assert.equal(commands.includes("Show device names"), false);
  assert.equal(commands.includes("Commands as rows"), true);
});
