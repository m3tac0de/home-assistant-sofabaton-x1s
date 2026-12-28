import test from "node:test";
import assert from "node:assert/strict";
import {
  replayDeviceEntryEdits,
  activityAddableDevices,
  activityButtonBindingItems,
  activityQuickAccessItems,
  activityRoleAssignments,
  roleMappableButtonCount,
  setActivityRoleDevice,
  activityMacroStepItems,
  deviceCommandItems,
  deviceCommandOrder,
  reorderBundleDeviceCommands,
  deviceInputChoices,
  activityMemberRemovalImpact,
  activityMemberViews,
  addActivityMemberDevice,
  removeActivityMemberDevice,
  addActivityMacroCommandStep,
  addActivityUserMacro,
  copyActivityShortcuts,
  copyActivityUserMacro,
  shortcutCopySources,
  copyableActivityMacroSummaries,
  macroCopyValue,
  macroTargetFromValue,
  activityHasFavorite,
  activityShortcutCommandItems,
  activityShortcutDeviceOptions,
  addBundleActivityFavorite,
  addBundleDeviceCommand,
  defaultDecodedSnapshotForClass,
  addDeviceMacroCommandStep,
  nextFreeDeviceCommandId,
  clearActivityDeviceInput,
  removeActivityMacroStep,
  reorderActivityMacroSteps,
  updateActivityMacroStep,
  deviceMacroKeepsTrailingWait,
  deviceMacroStepItems,
  removeDeviceMacroStep,
  reorderDeviceMacroSteps,
  updateDeviceMacroStep,
  setActivityDeviceInput,
  setActivityMacroStepWait,
  setDeviceMacroStepWait,
  synthesizeCommandCode,
  applyBundleDelete,
  wifiEventsSlotCount,
  isWifiEventsLongRecord,
  retireWifiEventLongRecords,
  assertBackupBundleRestoreCompatible,
  bundleButtonCatalog,
  backupDeleteHasCascade,
  bundleDeleteImpact,
  bundleDeviceBrand,
  isManagedWifiBrand,
  deleteActivityButtonBinding,
  deleteBundleActivity,
  deleteBundleActivityQuickAccess,
  deleteBundleDevice,
  deleteBundleDeviceCommand,
  commandDecodedBlock,
  commandRawPayloadHex,
  normalizeCommandPayloadHex,
  updateCommandRawPayload,
  updateCommandDecodedFields,
  decodedFieldPlaceholder,
  decodedFormFields,
  decodedFormRows,
  deviceButtonBindingItems,
  deviceIdleBehavior,
  updateBundleDeviceIdleBehavior,
  IDLE_BEHAVIOR_DISABLED,
  forcedRestoreDeviceIds,
  normalizeHubVersion,
  pruneBackupBundle,
  reconcileActivityPowerMacros,
  reconcileRestoreSelection,
  reorderBundleActivityQuickAccess,
  unboundButtonsForActivity,
  upsertActivityButtonBinding,
  upsertDeviceButtonBinding,
  validateBackupBundle,
  bundleEntityAppearance,
  setBundleEntityAppearance,
} from "../../custom_components/sofabaton_x1s/www/src/tabs/backup-state";
import type { BackupBundlePayload } from "../../custom_components/sofabaton_x1s/www/src/shared/ha-context";

const bundle = {
  kind: "hub_bundle",
  schema_version: 5,
  hub: {
    version: "X1",
  },
  devices: [
    { device: { device_id: 1, name: "TV", device_class: "ir" } },
    { device: { device_id: 2, name: "AVR", device_class: "ir" } },
    { device: { device_id: 3, name: "Streamer", device_class: "wifi_ip" } },
  ],
  activities: [
    { device: { device_id: 101, name: "Watch TV", entity_type: "activity" }, referenced_source_device_ids: [1, 2] },
    { device: { device_id: 102, name: "Game", entity_type: "activity" }, referenced_source_device_ids: [2, 3] },
  ],
};

test("forcedRestoreDeviceIds unions linked devices for selected activities", () => {
  assert.deepEqual(forcedRestoreDeviceIds(bundle, [101]), [1, 2]);
  assert.deepEqual(forcedRestoreDeviceIds(bundle, [101, 102]), [1, 2, 3]);
});

test("reconcileRestoreSelection keeps manual device picks alongside forced ones", () => {
  assert.deepEqual(
    reconcileRestoreSelection({
      bundle,
      selectedActivityIds: [101],
      manualSelectedDeviceIds: [3],
    }),
    {
      forcedDeviceIds: [1, 2],
      selectedDeviceIds: [1, 2, 3],
      selectedActivityIds: [101],
    },
  );
});

test("pruneBackupBundle keeps only selected devices and activities", () => {
  const pruned = pruneBackupBundle({
    bundle,
    selectedActivityIds: [102],
    selectedDeviceIds: [2, 3],
  });
  assert.deepEqual(
    pruned.devices.map((device) => device.device?.device_id),
    [2, 3],
  );
  assert.deepEqual(
    pruned.activities.map((activity) => activity.device?.device_id),
    [102],
  );
});

test("validateBackupBundle rejects wrong kinds and schemas", () => {
  assert.equal(validateBackupBundle(bundle).kind, "hub_bundle");
  assert.throws(() => validateBackupBundle({ kind: "device_backup", schema_version: 5 }), /not a Sofabaton hub bundle/i);
  assert.throws(() => validateBackupBundle({ kind: "hub_bundle", schema_version: 4, devices: [], activities: [] }), /schema_version must be 5/i);
});

test("validateBackupBundle rejects structural cache bundles, accepts explicit full", () => {
  assert.throws(
    () => validateBackupBundle({ ...bundle, payload_profile: "structural" }),
    /structural cache bundle/i,
  );
  assert.equal(validateBackupBundle({ ...bundle, payload_profile: "full_backup" }).kind, "hub_bundle");
  // Legacy files carry no payload_profile: the base fixture above already
  // proves those keep validating.
});

test("normalizeHubVersion canonicalizes known hub model labels", () => {
  assert.equal(normalizeHubVersion("x1"), "X1");
  assert.equal(normalizeHubVersion("Sofabaton X1S"), "X1S");
  assert.equal(normalizeHubVersion("x2 "), "X2");
  assert.equal(normalizeHubVersion("unknown"), null);
});

test("assertBackupBundleRestoreCompatible allows upward-compatible restores only", () => {
  assert.doesNotThrow(() => assertBackupBundleRestoreCompatible(bundle, "X1"));
  assert.doesNotThrow(() => assertBackupBundleRestoreCompatible(bundle, "X1S"));
  assert.doesNotThrow(() => assertBackupBundleRestoreCompatible(bundle, "X2"));
  assert.throws(
    () => assertBackupBundleRestoreCompatible({ ...bundle, hub: { version: "X1S" } }, "X1"),
    /cannot be restored onto a Sofabaton X1 hub/i,
  );
  assert.throws(
    () => assertBackupBundleRestoreCompatible({ ...bundle, hub: { version: "X2" } }, "X1S"),
    /cannot be restored onto a Sofabaton X1S hub/i,
  );
});

test("assertBackupBundleRestoreCompatible rejects missing source or destination hub models", () => {
  assert.throws(
    () => assertBackupBundleRestoreCompatible({ ...bundle, hub: {} }, "X2"),
    /missing its source hub model/i,
  );
  assert.throws(
    () => assertBackupBundleRestoreCompatible(bundle, ""),
    /destination hub model is unknown/i,
  );
});

// Richer fixture for the Phase 1 delete / add helpers: device 1 is
// referenced by activity 101 in three ways (linked device, a favorite,
// and a macro step). Activity 101 also carries an internal power macro
// (button 198) that must survive single-row deletes.
function editableBundle() {
  return {
    kind: "hub_bundle",
    schema_version: 5,
    hub: { version: "X1S" },
    devices: [
      {
        device: { device_id: 1, name: "TV", device_class: "ir" },
        commands: [
          { command_id: 10, name: "Power" },
          { command_id: 11, name: "Volume Up" },
        ],
      },
      { device: { device_id: 2, name: "AVR", device_class: "ir" }, commands: [{ command_id: 20, name: "Power" }] },
    ],
    activities: [
      {
        device: { device_id: 101, name: "Watch TV", entity_type: "activity" },
        referenced_source_device_ids: [1, 2],
        favorite_slots: [
          { button_id: 1, device_id: 1, command_id: 10, name: "TV Power" },
          { button_id: 2, device_id: 2, command_id: 20, name: "AVR Power" },
        ],
        macros: [
          { button_id: 3, name: "Combo", steps: [
            { device_id: 1, command_id: 11 },
            { device_id: 2, command_id: 20 },
          ] },
          { button_id: 198, name: "POWER_ON", steps: [{ device_id: 1, command_id: 10 }] },
        ],
      },
    ],
  };
}

function activity101(b: ReturnType<typeof applyBundleDelete>) {
  return (b.activities ?? []).find((a) => a.device?.device_id === 101);
}

test("deleteBundleActivity removes only the targeted activity", () => {
  const next = deleteBundleActivity(editableBundle(), 101);
  assert.deepEqual(next.activities.map((a) => a.device?.device_id), []);
  assert.equal(next.devices.length, 2);
});

test("deviceIdleBehavior reads only the dedicated field", () => {
  const b = {
    kind: "hub_bundle",
    schema_version: 5,
    hub: { version: "X1" },
    devices: [
      { device: { device_id: 1, idle_behavior: 4, power_mode: 1 } },
      { device: { device_id: 2, power_mode: 3 } },
      { device: { device_id: 3 } },
    ],
    activities: [],
  };
  assert.equal(deviceIdleBehavior(b, 1), 4); // dedicated field
  // power_mode is the record-tail byte (1 on every real device), not a
  // legacy idle spelling: never substituted, missing means unknown.
  assert.equal(deviceIdleBehavior(b, 2), null);
  assert.equal(deviceIdleBehavior(b, 3), null); // neither present
  assert.equal(deviceIdleBehavior(b, 99), null); // missing device
});

test("updateBundleDeviceIdleBehavior writes the dedicated field only on the target", () => {
  const b = {
    kind: "hub_bundle",
    schema_version: 5,
    hub: { version: "X1" },
    devices: [
      { device: { device_id: 1, power_mode: 1 } },
      { device: { device_id: 2, idle_behavior: 1 } },
    ],
    activities: [],
  };
  const next = updateBundleDeviceIdleBehavior(b, 1, IDLE_BEHAVIOR_DISABLED);
  assert.equal(deviceIdleBehavior(next, 1), IDLE_BEHAVIOR_DISABLED);
  assert.equal(deviceIdleBehavior(next, 2), 1); // untouched
  assert.equal(deviceIdleBehavior(b, 1), null); // original not mutated (and power_mode is not read)
});

test("deleteBundleDevice clears references across activities", () => {
  const next = deleteBundleDevice(editableBundle(), 1);
  assert.deepEqual(next.devices.map((d) => d.device?.device_id), [2]);
  const act = activity101(next)!;
  assert.deepEqual(act.referenced_source_device_ids, [2]);
  assert.deepEqual(act.favorite_slots?.map((s) => s.device_id), [2]);
  // The device-1 step is gone; the device-2 step in the same macro stays.
  assert.deepEqual(act.macros?.find((m) => m.button_id === 3)?.steps?.map((s) => s.device_id), [2]);
});

test("deleteBundleDeviceCommand removes the command and its exact references", () => {
  const next = deleteBundleDeviceCommand(editableBundle(), 1, 10);
  const device1 = next.devices.find((d) => d.device?.device_id === 1)!;
  assert.deepEqual(device1.commands?.map((c) => c.command_id), [11]);
  const act = activity101(next)!;
  // Favorite (1,10) removed; favorite (2,20) and the device-1 macro step on
  // command 11 are untouched.
  assert.deepEqual(act.favorite_slots?.map((s) => [s.device_id, s.command_id]), [[2, 20]]);
  assert.deepEqual(act.macros?.find((m) => m.button_id === 3)?.steps?.map((s) => s.command_id), [11, 20]);
});

test("deleteBundleDeviceCommand also removes the deleted command's trailing delay row", () => {
  // A pure wait/delay step (device_id 255 / command_id 255) sits right
  // after the command it belongs to. Deleting command 10 must take its
  // trailing delay too, while the delay that trails the surviving
  // command 11 stays put.
  const b = {
    kind: "hub_bundle",
    schema_version: 5,
    hub: { version: "X1S" },
    devices: [{
      device: { device_id: 1, name: "TV", device_class: "ir" },
      commands: [{ command_id: 10, name: "Power" }, { command_id: 11, name: "Vol Up" }],
    }],
    activities: [{
      device: { device_id: 101, name: "Watch TV", entity_type: "activity" },
      referenced_source_device_ids: [1],
      favorite_slots: [],
      macros: [{ button_id: 3, name: "Seq", steps: [
        { device_id: 1, command_id: 10 },
        { device_id: 255, command_id: 255, delay: 5 },
        { device_id: 1, command_id: 11 },
        { device_id: 255, command_id: 255, delay: 3 },
      ] }],
    }],
  };
  const next = deleteBundleDeviceCommand(b, 1, 10);
  assert.deepEqual(next.activities[0].macros![0].steps, [
    { device_id: 1, command_id: 11 },
    { device_id: 255, command_id: 255, delay: 3 },
  ]);
  // Impact counts steps as the editor shows them: the command and its
  // trailing delay are one step.
  assert.deepEqual(
    bundleDeleteImpact(b, { kind: "command", deviceId: 1, commandId: 10 }),
    { favorites: 0, macroSteps: 1, powerSteps: 0, activities: 0, bindings: 0, members: 0 },
  );
});

test("deleteBundleDeviceCommand prunes the device's own power-macro steps", () => {
  // Live repro (BUG #7): device "Samsungtst"-style bundle where the device's
  // POWER_OFF sequence (button 199) plays the command being deleted. Device
  // macro steps carry no device_id — only command_id — and a trailing delay
  // row (command_id 0xFF) belongs to the step before it.
  const b = {
    kind: "hub_bundle",
    schema_version: 5,
    hub: { version: "X1S" },
    devices: [{
      device: { device_id: 1, name: "TV", device_class: "ir" },
      commands: [{ command_id: 2, name: "Power off" }, { command_id: 3, name: "Power on" }],
      macros: [
        { button_id: 198, name: "POWER_ON", steps: [{ command_id: 3, duration: 0 }] },
        { button_id: 199, name: "POWER_OFF", steps: [
          { command_id: 2, duration: 0 },
          { command_id: 255, duration: 255, delay: 4 },
          { command_id: 3, duration: 0 },
        ] },
        { button_id: 5, name: "User seq", steps: [{ command_id: 2, duration: 0 }] },
      ],
    }],
    activities: [],
  };
  const next = deleteBundleDeviceCommand(b, 1, 2);
  const macros = next.devices[0].macros!;
  // POWER_OFF lost the command-2 step AND its trailing delay; POWER_ON intact.
  assert.deepEqual(macros.find((m) => m.button_id === 199)!.steps, [{ command_id: 3, duration: 0 }]);
  assert.deepEqual(macros.find((m) => m.button_id === 198)!.steps, [{ command_id: 3, duration: 0 }]);
  // The device user macro is pruned too.
  assert.deepEqual(macros.find((m) => m.button_id === 5)!.steps, []);
  // Impact: 1 power-sequence step (its consumed delay is part of it), named
  // separately from the 1 user-macro step.
  assert.deepEqual(
    bundleDeleteImpact(b, { kind: "command", deviceId: 1, commandId: 2 }),
    { favorites: 0, macroSteps: 1, powerSteps: 1, activities: 0, bindings: 0, members: 0 },
  );
});

test("nextFreeDeviceCommandId picks the lowest unused id", () => {
  const b = editableBundle();
  // Device 1 carries commands 10 and 11 → the lowest free id is 1.
  assert.equal(nextFreeDeviceCommandId(b, 1), 1);
  const device1 = b.devices.find((d) => d.device?.device_id === 1)!;
  device1.commands = Array.from({ length: 9 }, (_, i) => ({ command_id: i + 1, name: `C${i + 1}` }));
  assert.equal(nextFreeDeviceCommandId(b, 1), 10);
  assert.equal(nextFreeDeviceCommandId(b, 99), null);
});

test("addBundleDeviceCommand appends a new-flagged row on the target device only", () => {
  const next = addBundleDeviceCommand(editableBundle(), 1, 12, "Netflix", {
    transport: "hub_code_record",
    data_hex: "0a4f23",
  });
  const device1 = next.devices.find((d) => d.device?.device_id === 1)!;
  assert.deepEqual(device1.commands?.map((c) => c.command_id), [10, 11, 12]);
  const added = device1.commands!.find((c) => c.command_id === 12)!;
  assert.equal(added.name, "Netflix");
  assert.deepEqual(added.restore_data, {
    transport: "hub_code_record",
    data_hex: "0a4f23",
    new: true,
  });
  // Other devices untouched.
  const device2 = next.devices.find((d) => d.device?.device_id === 2)!;
  assert.deepEqual(device2.commands?.map((c) => c.command_id), [20]);
});

test("addBundleDeviceCommand is a no-op on a taken id or missing device", () => {
  const base = editableBundle();
  const taken = addBundleDeviceCommand(base, 1, 10, "Dup", { data_hex: "0a" });
  assert.deepEqual(
    taken.devices.find((d) => d.device?.device_id === 1)!.commands?.map((c) => c.command_id),
    [10, 11],
  );
  const missing = addBundleDeviceCommand(base, 99, 1, "Ghost", { data_hex: "0a" });
  assert.deepEqual(missing.devices.map((d) => d.device?.device_id), base.devices.map((d) => d.device?.device_id));
});

test("deleteBundleActivityQuickAccess removes one row and preserves power macros", () => {
  const noFav = deleteBundleActivityQuickAccess(editableBundle(), 101, "favorite", 1);
  assert.deepEqual(activity101(noFav)!.favorite_slots?.map((s) => s.button_id), [2]);
  // Deleting the editable macro (3) removes it; the power macros stay
  // (reconcile keeps 198 and ensures 199 for the still-referenced devices).
  const macroIds = activity101(deleteBundleActivityQuickAccess(editableBundle(), 101, "macro", 3))!
    .macros?.map((m) => m.button_id);
  assert.equal(macroIds?.includes(3), false);
  assert.equal(macroIds?.includes(198), true);
  assert.equal(macroIds?.includes(199), true);
});

test("addBundleActivityFavorite appends at the next editable slot", () => {
  const next = addBundleActivityFavorite(editableBundle(), 101, 1, 11, "Vol Up");
  const slots = activity101(next)!.favorite_slots!;
  // Highest editable button_id is 3 (the macro); the power macro (198) is
  // ignored, so the new favorite lands at slot 4.
  assert.deepEqual(slots[slots.length - 1], { button_id: 4, device_id: 1, command_id: 11, name: "Vol Up" });
  // Missing device / command is a no-op (favorite count unchanged).
  const noop = addBundleActivityFavorite(editableBundle(), 101, 0, 11, "x");
  assert.equal(activity101(noop)!.favorite_slots?.length, 2);
});

test("bundleDeleteImpact counts cascade references", () => {
  const b = editableBundle();
  // device 1 is used by a Combo step (cmd 11) and the POWER_ON macro step (cmd 10) → 2 steps.
  assert.deepEqual(bundleDeleteImpact(b, { kind: "device", deviceId: 1 }), { favorites: 1, macroSteps: 2, powerSteps: 0, activities: 1, bindings: 0, members: 0 });
  assert.deepEqual(bundleDeleteImpact(b, { kind: "command", deviceId: 2, commandId: 20 }), { favorites: 1, macroSteps: 1, powerSteps: 0, activities: 0, bindings: 0, members: 0 });
  assert.deepEqual(bundleDeleteImpact(b, { kind: "activity", activityId: 101 }), { favorites: 0, macroSteps: 0, powerSteps: 0, activities: 0, bindings: 0, members: 0 });
});

test("reorderBundleActivityQuickAccess preserves internal power macros", () => {
  // Reorder the editable quick-access items (favorites 1 & 2 + macro 3).
  // The power macro (button 198) is filtered out of the editable list and
  // must survive untouched rather than being dropped from the rebuilt array.
  const next = reorderBundleActivityQuickAccess(editableBundle(), 101, [
    { kind: "macro", buttonId: 3 },
    { kind: "favorite", buttonId: 1 },
    { kind: "favorite", buttonId: 2 },
  ]);
  const act = activity101(next)!;
  const power = act.macros?.find((m) => m.button_id === 198);
  assert.ok(power, "power macro 198 should survive the reorder");
  assert.deepEqual(power?.steps, [{ device_id: 1, command_id: 10 }]);
  // The editable macro was renumbered to slot 1 (first in the ordered list).
  assert.equal(act.macros?.find((m) => m.name === "Combo")?.button_id, 1);
  // Favorites renumbered to slots 2 and 3, in the given order.
  assert.deepEqual(act.favorite_slots?.map((s) => s.button_id), [2, 3]);
});

test("reorderBundleActivityQuickAccess follows macro-target binding refs", () => {
  // A binding that plays the macro stores device_id = the activity's own id
  // and command_id = the macro's button_id. Renumbering the macro (3 → 1)
  // must rewrite the reference, or the bundle points the binding at the
  // wrong quick-access slot.
  const bundle = editableBundle() as any;
  bundle.activities[0].button_bindings = [
    { button_id: 0xb1, device_id: 101, command_id: 3 },
    { button_id: 0xb2, device_id: 1, command_id: 10, long_press_device_id: 101, long_press_command_id: 3 },
    { button_id: 0xb3, device_id: 1, command_id: 3 },
  ];
  const next = reorderBundleActivityQuickAccess(bundle, 101, [
    { kind: "macro", buttonId: 3 },
    { kind: "favorite", buttonId: 1 },
    { kind: "favorite", buttonId: 2 },
  ]);
  const bindings = activity101(next)!.button_bindings!;
  // Macro-target refs follow the renumbering…
  assert.equal(bindings[0].command_id, 1);
  assert.equal(bindings[1].long_press_command_id, 1);
  // …but a device command that merely shares the numeric id does not.
  assert.equal(bindings[2].command_id, 3);
});

test("activityQuickAccessItems orders by favorites_order (slot table) when present", () => {
  // favorites (bid 1, 2) + macro (bid 3). The hub's 0x61 slot table puts the
  // macro first — a reorder that never renumbered the button_ids. Display must
  // follow the slot table, not the button_ids.
  const b = editableBundle() as any;
  b.activities[0].favorites_order = [3, 1, 2];
  const items = activityQuickAccessItems(b, 101);
  assert.deepEqual(items.map((i) => i.buttonId), [3, 1, 2]);
  assert.deepEqual(items.map((i) => i.kind), ["macro", "favorite", "favorite"]);
});

test("activityQuickAccessItems appends ids missing from favorites_order at the tail", () => {
  // A freshly-added shortcut (macro 3) isn't in the slot table yet → it must
  // sort after every listed entry, in button_id order, not vanish or lead.
  const b = editableBundle() as any;
  b.activities[0].favorites_order = [2, 1];
  assert.deepEqual(activityQuickAccessItems(b, 101).map((i) => i.buttonId), [2, 1, 3]);
});

test("activityQuickAccessItems tolerates stale ids in favorites_order", () => {
  // A deleted favorite still named in the slot table (id 9) is a harmless gap.
  const b = editableBundle() as any;
  b.activities[0].favorites_order = [9, 1, 2, 3];
  assert.deepEqual(activityQuickAccessItems(b, 101).map((i) => i.buttonId), [1, 2, 3]);
});

test("activityQuickAccessItems falls back to button_id order without favorites_order", () => {
  assert.deepEqual(activityQuickAccessItems(editableBundle(), 101).map((i) => i.buttonId), [1, 2, 3]);
});

test("reorderBundleActivityQuickAccess writes favorites_order matching the new order", () => {
  const next = reorderBundleActivityQuickAccess(editableBundle(), 101, [
    { kind: "macro", buttonId: 3 },
    { kind: "favorite", buttonId: 1 },
    { kind: "favorite", buttonId: 2 },
  ]) as any;
  const act = activity101(next)!;
  // Slot table is the dense positional order the renumbered button_ids use.
  assert.deepEqual((act as any).favorites_order, [1, 2, 3]);
  // Re-reading the display list reflects the move (macro now leads).
  assert.deepEqual(activityQuickAccessItems(next, 101).map((i) => i.kind), ["macro", "favorite", "favorite"]);
});

test("applyBundleDelete dispatches by target kind", () => {
  const next = applyBundleDelete(editableBundle(), { kind: "command", deviceId: 1, commandId: 10 });
  assert.deepEqual(
    next.devices.find((d) => d.device?.device_id === 1)?.commands?.map((c) => c.command_id),
    [11],
  );
});

// Fixture with button bindings: a device-level binding (OK → own Power,
// long-press own Vol Up) and two activity-level bindings (Volume Up →
// Soundbar Power; OK → TV Power with a long-press to Soundbar Power).
function bindingBundle() {
  return {
    kind: "hub_bundle",
    schema_version: 5,
    hub: { version: "X2" },
    devices: [
      {
        device: { device_id: 1, name: "TV", device_class: "ir" },
        commands: [{ command_id: 10, name: "Power" }, { command_id: 11, name: "Vol Up" }],
        button_bindings: [
          { button_id: 0xB0, button_name: "OK", command_id: 10, long_press_command_id: 11 },
        ],
      },
      {
        device: { device_id: 2, name: "Soundbar", device_class: "ir" },
        commands: [{ command_id: 20, name: "Power" }],
      },
    ],
    activities: [
      {
        device: { device_id: 101, name: "Watch TV", entity_type: "activity" },
        referenced_source_device_ids: [1, 2],
        button_bindings: [
          { button_id: 0xB6, button_name: "Volume Up", device_id: 2, command_id: 20 },
          {
            button_id: 0xB0, button_name: "OK", device_id: 1, command_id: 10,
            long_press_device_id: 2, long_press_command_id: 20,
          },
        ],
      },
    ],
  };
}

test("bundleButtonCatalog adapts to hub model", () => {
  assert.equal(bundleButtonCatalog({ ...bindingBundle(), hub: { version: "X1S" } }).length, 20);
  assert.equal(bundleButtonCatalog(bindingBundle()).length, 39); // X2 adds 7 extended keys + the 12-key number pad
});

test("activityButtonBindingItems resolves labels and long-press, sorted by button id", () => {
  const items = activityButtonBindingItems(bindingBundle(), 101);
  assert.deepEqual(items.map((i) => i.buttonName), ["OK", "Volume up"]); // 0xB0 before 0xB6
  const ok = items.find((i) => i.buttonName === "OK")!;
  assert.equal(ok.shortPressLabel, "TV · Power");
  assert.equal(ok.longPress?.label, "Soundbar · Power");
});

// Activity with a user macro, for macro-binding tests. A macro binding
// stores device_id = the activity's own id and command_id = the macro
// button_id (mirrors the hub keymap).
function activityWithMacroBundle() {
  return {
    kind: "hub_bundle",
    schema_version: 5,
    hub: { version: "X2" },
    devices: [
      { device: { device_id: 1, name: "TV", device_class: "ir" }, commands: [{ command_id: 10, name: "Power" }] },
    ],
    activities: [
      {
        device: { device_id: 101, name: "Watch TV", entity_type: "activity" },
        referenced_source_device_ids: [1],
        button_bindings: [],
        macros: [
          { button_id: 5, name: "Movie Night", steps: [
            { device_id: 1, command_id: 10, button_code: 0x4E0A, duration: 0, delay: 0xFF },
          ] },
        ],
      },
    ],
  };
}

test("activityButtonBindingItems labels a macro binding (device_id == activity id)", () => {
  const b = upsertActivityButtonBinding(activityWithMacroBundle(), 101, { buttonId: 0xAE, deviceId: 101, commandId: 5 });
  const item = activityButtonBindingItems(b, 101).find((i) => i.buttonId === 0xAE)!;
  assert.equal(item.isMacroTarget, true);
  assert.equal(item.shortPressLabel, "Macro · Movie Night");
});

test("binding a macro does not add the activity's own id to power-macro membership", () => {
  const b = upsertActivityButtonBinding(activityWithMacroBundle(), 101, { buttonId: 0xAE, deviceId: 101, commandId: 5 });
  // device 1 is referenced (via the macro's step); the activity's own id (101) must NOT appear.
  assert.equal(b.activities[0].referenced_source_device_ids!.includes(101), false);
  assert.deepEqual(b.activities[0].referenced_source_device_ids, [1]);
});

test("deleting a macro drops a button bound to it and clears a long-press to it", () => {
  let b = upsertActivityButtonBinding(activityWithMacroBundle(), 101, { buttonId: 0xAE, deviceId: 101, commandId: 5 });
  // A second button uses the macro only as its long press.
  b = upsertActivityButtonBinding(b, 101, {
    buttonId: 0xB2, deviceId: 1, commandId: 10, longPress: { deviceId: 101, commandId: 5 },
  });
  const after = deleteBundleActivityQuickAccess(b, 101, "macro", 5).activities[0].button_bindings!;
  assert.deepEqual(after.map((r) => r.button_id), [0xB2]); // the macro short-press binding is gone
  const survivor = after.find((r) => r.button_id === 0xB2)!;
  assert.equal(survivor.long_press_command_id ?? null, null); // long-press to the macro cleared
  assert.equal(survivor.long_press_device_id ?? null, null);
});

test("deleting a macro reports the buttons it takes with it (CR-F3-3)", () => {
  let b = upsertActivityButtonBinding(activityWithMacroBundle(), 101, { buttonId: 0xAE, deviceId: 101, commandId: 5 });
  b = upsertActivityButtonBinding(b, 101, {
    buttonId: 0xB2, deviceId: 1, commandId: 10, longPress: { deviceId: 101, commandId: 5 },
  });
  const impact = bundleDeleteImpact(b, { kind: "macro", activityId: 101, buttonId: 5 });
  // One binding dropped (0xAE) and one long press cleared (0xB2).
  assert.equal(impact.bindings, 2);
  assert.equal(backupDeleteHasCascade(impact), true);
});

test("deleting a device's last use in an activity reports its power rows (CR-F3-3)", () => {
  // Without the Combo macro, the AVR shortcut is the AVR's only use.
  const bundle = deleteBundleActivityQuickAccess(editableBundle(), 101, "macro", 3);
  const impact = bundleDeleteImpact(bundle, { kind: "favorite", activityId: 101, buttonId: 2 });
  assert.equal(impact.members, 1);
  const after = activity101(deleteBundleActivityQuickAccess(bundle, 101, "favorite", 2))!.referenced_source_device_ids ?? [];
  assert.deepEqual(after, [1]);
  // A delete that leaves every member in place reports none.
  const unbound = bundleDeleteImpact(bundle, { kind: "activity_binding", activityId: 101, buttonId: 0x01 });
  assert.equal(unbound.members, 0);
});

test("deviceButtonBindingItems resolves own-command labels", () => {
  const items = deviceButtonBindingItems(bindingBundle(), 1);
  assert.equal(items.length, 1);
  assert.equal(items[0].shortPressLabel, "Power");
  assert.equal(items[0].longPress?.label, "Vol Up");
});

test("unboundButtonsForActivity excludes already-bound buttons", () => {
  const unbound = unboundButtonsForActivity(bindingBundle(), 101).map((b) => b.code);
  assert.equal(unbound.includes(0xB0), false);
  assert.equal(unbound.includes(0xB6), false);
  assert.equal(unbound.includes(0xAE), true); // Up still free
});

test("upsertActivityButtonBinding adds, then replaces by button id", () => {
  let b = upsertActivityButtonBinding(bindingBundle(), 101, { buttonId: 0xAE, deviceId: 1, commandId: 11 });
  assert.equal(b.activities[0].button_bindings!.length, 3);
  // Replacing the OK binding swaps its command and drops the old long press.
  b = upsertActivityButtonBinding(b, 101, { buttonId: 0xB0, deviceId: 1, commandId: 11 });
  assert.equal(b.activities[0].button_bindings!.length, 3); // replaced, not duplicated
  const ok = b.activities[0].button_bindings!.find((r) => r.button_id === 0xB0)!;
  assert.equal(ok.command_id, 11);
  assert.equal(ok.long_press_command_id, undefined);
});

test("upsertDeviceButtonBinding writes a device-level binding", () => {
  const b = upsertDeviceButtonBinding(bindingBundle(), 2, { buttonId: 0xB8, commandId: 20 });
  const dev2 = b.devices.find((d) => d.device?.device_id === 2)!;
  assert.deepEqual(dev2.button_bindings!.map((r) => [r.button_id, r.command_id]), [[0xB8, 20]]);
});

test("deleteActivityButtonBinding removes one binding", () => {
  let b = deleteActivityButtonBinding(bindingBundle(), 101, 0xB0);
  assert.deepEqual(b.activities[0].button_bindings!.map((r) => r.button_id), [0xB6]);
  assert.deepEqual(b.activities[0].referenced_source_device_ids, [2]);

  b = deleteActivityButtonBinding(b, 101, 0xB6);
  assert.deepEqual(b.activities[0].button_bindings, []);
  assert.deepEqual(b.activities[0].referenced_source_device_ids, []);
});

test("deleting a device cascades to activity button bindings", () => {
  const b = bindingBundle();
  // Device 2 is the short-press target of Volume Up and the long-press of OK.
  assert.equal(bundleDeleteImpact(b, { kind: "device", deviceId: 2 }).bindings, 2);
  const bindings = deleteBundleDevice(b, 2).activities[0].button_bindings!;
  // Volume Up dropped; OK kept with its long press cleared, short press intact.
  assert.deepEqual(bindings.map((r) => r.button_id), [0xB0]);
  assert.equal(bindings[0].long_press_device_id, undefined);
  assert.equal(bindings[0].command_id, 10);
});

test("deleting a command cascades to device and activity bindings", () => {
  const b = bindingBundle();
  assert.equal(bundleDeleteImpact(b, { kind: "command", deviceId: 1, commandId: 10 }).bindings, 2);
  const next = deleteBundleDeviceCommand(b, 1, 10);
  assert.deepEqual(next.devices.find((d) => d.device?.device_id === 1)!.button_bindings, []);
  assert.deepEqual(next.activities[0].button_bindings!.map((r) => r.button_id), [0xB6]);
});

// Activity that references device 1 via a favorite and device 2 via a
// button binding, with no power macros yet.
function powerMacroBundle() {
  return {
    kind: "hub_bundle",
    schema_version: 5,
    hub: { version: "X1S" },
    devices: [
      { device: { device_id: 1, name: "TV" }, commands: [{ command_id: 10, name: "Power" }] },
      { device: { device_id: 2, name: "AVR" }, commands: [{ command_id: 20, name: "Power" }] },
    ],
    activities: [{
      device: { device_id: 101, name: "Watch TV", entity_type: "activity" },
      referenced_source_device_ids: [],
      favorite_slots: [{ button_id: 1, device_id: 1, command_id: 10 }],
      button_bindings: [{ button_id: 0xB6, device_id: 2, command_id: 20 }],
      macros: [],
    }],
  };
}

test("reconcileActivityPowerMacros builds flat power steps for referenced devices", () => {
  const next = reconcileActivityPowerMacros(powerMacroBundle(), 101);
  const act = next.activities[0];
  assert.deepEqual(act.referenced_source_device_ids, [1, 2]);
  const on = act.macros!.find((m) => m.button_id === 198)!;
  const off = act.macros!.find((m) => m.button_id === 199)!;
  // Flat: per device, a 0xC6 then a 0xC5 step (no separate delay rows).
  assert.deepEqual(on.steps!.map((s) => [s.device_id, s.command_id, s.duration, s.delay]), [
    [1, 0xC6, 0, 0xFF], [1, 0xC5, 0, 0xFF],
    [2, 0xC6, 0, 0xFF], [2, 0xC5, 0, 0xFF],
  ]);
  assert.deepEqual(off.steps!.map((s) => [s.device_id, s.command_id, s.delay]), [
    [1, 0xC7, 0xFF], [2, 0xC7, 0xFF],
  ]);
  assert.equal(on.steps!.find((s) => s.command_id === 0xC6)!.button_code, 0);
});

// Real-format POWER_ON: flat, interleaved 0xC6/0xC5 steps where the input
// ordinal lives in each device's own 0xC5 step's `duration` (mirrors the X2
// export that exposed the input-not-showing bug).
function realPowerActivity() {
  return {
    kind: "hub_bundle",
    schema_version: 5,
    hub: { version: "X2" },
    devices: [
      { device: { device_id: 3, name: "Projector" }, commands: [{ command_id: 27, name: "On" }] },
      {
        device: { device_id: 9, name: "Denon" },
        commands: [{ command_id: 52, name: "Input aux1" }],
        input_record: { entries: [{ command_id: 52, input_index: 1, name: "Input aux1" }] },
      },
    ],
    activities: [{
      device: { device_id: 101, name: "Watch a movie", entity_type: "activity" },
      referenced_source_device_ids: [3, 9],
      favorite_slots: [{ button_id: 1, device_id: 9, command_id: 52 }],
      button_bindings: [],
      macros: [
        { button_id: 198, name: "POWER_ON", steps: [
          { device_id: 3, command_id: 198, button_code: 0, duration: 1, delay: 255 },
          { device_id: 9, command_id: 197, button_code: 0, duration: 1, delay: 255 },
          { device_id: 9, command_id: 198, button_code: 0, duration: 1, delay: 255 },
          { device_id: 3, command_id: 197, button_code: 0, duration: 0, delay: 255 },
        ] },
        { button_id: 199, name: "POWER_OFF", steps: [
          { device_id: 3, command_id: 199, button_code: 0, duration: 1, delay: 255 },
          { device_id: 9, command_id: 199, button_code: 0, duration: 1, delay: 255 },
        ] },
      ],
    }],
  };
}

test("activityMemberViews reads each device's input from its own 0xC5 step (flat, interleaved)", () => {
  const devices = activityMemberViews(realPowerActivity(), 101);
  // Device 9's input (ordinal 1) must resolve even though its 0xC5 step is
  // interleaved before device 3's — the bug the X2 backup exposed.
  assert.deepEqual(devices.map((d) => [d.deviceId, d.inputOrdinal, d.inputCommandId]), [
    [3, 0, null], [9, 1, 52],
  ]);
  assert.equal(devices.find((d) => d.deviceId === 9)!.inputCommandName, "Input aux1");
});

test("reconcile preserves power-only devices and existing input ordinals", () => {
  // Device 3 is power-only (no favorite/binding/macro). It must survive an
  // edit, and device 9's configured input must be preserved.
  const next = reconcileActivityPowerMacros(realPowerActivity(), 101);
  const act = next.activities[0];
  assert.deepEqual(act.referenced_source_device_ids, [3, 9]); // device 3 kept
  const on = act.macros!.find((m) => m.button_id === 198)!;
  assert.equal(on.steps!.find((s) => s.device_id === 9 && s.command_id === 197)!.duration, 1);
  assert.deepEqual(on.steps, realPowerActivity().activities[0].macros![0].steps); // idempotent
});

test("adding a favorite appends only the new device's power steps", () => {
  const next = addBundleActivityFavorite(reconcileActivityPowerMacros(powerMacroBundle(), 101), 101, 1, 10, "TV Power");
  const on = next.activities[0].macros!.find((m) => m.button_id === 198)!;
  assert.deepEqual([...new Set(on.steps!.filter((s) => s.command_id === 0xC6).map((s) => s.device_id))], [1, 2]);
});

test("a step naming another activity stays in the macro but never becomes a member", () => {
  // Only a file from an old experiment carries one (the vendor app cannot
  // link activities, L-B25): the editor keeps the row so the restore
  // refuses the file visibly, and never promotes the id to a member.
  const withChain = realPowerActivity();
  withChain.activities[0].macros![1].steps!.push(
    { device_id: 102, command_id: 198, button_code: 0, duration: 0, delay: 255 },
  );
  const next = reconcileActivityPowerMacros(withChain, 101);
  const act = next.activities[0];
  assert.deepEqual(act.referenced_source_device_ids, [3, 9]); // 102 not promoted
  const off = act.macros!.find((m) => m.button_id === 199)!;
  assert.ok(off.steps!.some((s) => s.device_id === 102 && s.command_id === 198)); // chain row preserved
  const on = act.macros!.find((m) => m.button_id === 198)!;
  assert.ok(!on.steps!.some((s) => s.device_id === 102)); // no power rows materialized for it
});

test("a power macro created from scratch gets the canonical POWER_* name (#263)", () => {
  // Fresh integration-created activities carry no 198/199 macros; the row
  // must be created with the protocol name, never the UI fallback label.
  const next = addActivityMacroCommandStep(powerMacroBundle(), 101, 198, 1, 10, 0);
  const on = next.activities[0].macros!.find((m) => m.button_id === 198)!;
  assert.equal(on.name, "POWER_ON");
  const off = next.activities[0].macros!.find((m) => m.button_id === 199);
  if (off) assert.equal(off.name, "POWER_OFF");
});

test("reconcile repairs a corrupted power-macro name (#263)", () => {
  const corrupt = realPowerActivity();
  corrupt.activities[0].macros![0].name = "Macro 198";
  const next = reconcileActivityPowerMacros(corrupt, 101);
  assert.equal(next.activities[0].macros!.find((m) => m.button_id === 198)!.name, "POWER_ON");
});

// Activity referencing device 1 (with HDMI 1 already a configured input) and
// device 2 (no inputs yet), reconciled to flat power steps.
function powerEditorBundle() {
  return reconcileActivityPowerMacros({
    kind: "hub_bundle",
    schema_version: 5,
    hub: { version: "X1S" },
    devices: [
      {
        device: { device_id: 1, name: "TV" },
        commands: [{ command_id: 10, name: "Power" }, { command_id: 12, name: "HDMI 1" }],
        input_record: { entries: [{ command_id: 12, input_index: 1, name: "HDMI 1" }] },
      },
      { device: { device_id: 2, name: "AVR" }, commands: [{ command_id: 20, name: "Power" }] },
    ],
    activities: [{
      device: { device_id: 101, name: "Watch TV", entity_type: "activity" },
      favorite_slots: [
        { button_id: 1, device_id: 1, command_id: 10 },
        { button_id: 2, device_id: 2, command_id: 20 },
      ],
      button_bindings: [],
      macros: [],
    }],
  }, 101);
}

test("synthesizeCommandCode mirrors the X1 formula", () => {
  assert.equal(synthesizeCommandCode(0), 0x4E20);
  assert.equal(synthesizeCommandCode(18), 0x4E32);
});

test("activityMemberViews lists members with their input", () => {
  const devices = activityMemberViews(powerEditorBundle(), 101);
  assert.deepEqual(devices.map((d) => [d.deviceId, d.inputOrdinal]), [[1, 0], [2, 0]]);
});

test("deviceInputChoices groups configured inputs under their hub (renamed) names, then other commands", () => {
  const bundle = {
    kind: "hub_bundle",
    schema_version: 5,
    hub: { version: "X1S" },
    devices: [{
      device: { device_id: 4, name: "Stereo" },
      commands: [
        { command_id: 10, name: "Power" },
        { command_id: 21, name: "Input 1" },
        { command_id: 22, name: "Input 2" },
        { command_id: 23, name: "Input 3" },
      ],
      input_record: { entries: [
        { command_id: 22, input_index: 2, name: "Turntable" },
        { command_id: 21, input_index: 1, name: "Input 1" },
      ] },
    }],
    activities: [],
  };
  const choices = deviceInputChoices(bundle, 4);
  // The hub's order, not the entries' ordinal bytes (issue #340).
  assert.deepEqual(
    choices.inputs.map((item) => [item.commandId, item.label]),
    [[22, "Turntable (Input 2)"], [21, "Input 1"]],
  );
  assert.deepEqual(choices.others.map((item) => [item.commandId, item.label]), [[10, "Power"], [23, "Input 3"]]);
  // A device without an inputs page has no input group: every command is an "other".
  const plain = { ...bundle, devices: [{ ...bundle.devices[0], input_record: undefined }] };
  assert.deepEqual(deviceInputChoices(plain, 4), { inputs: [], others: deviceCommandItems(plain, 4) });
  // A device whose every command is an input leaves the other group empty.
  const allInputs = { ...bundle, devices: [{ ...bundle.devices[0], commands: bundle.devices[0].commands.slice(1, 3) }] };
  assert.deepEqual(deviceInputChoices(allInputs, 4).others, []);
});

test("setActivityDeviceInput reuses an existing device input", () => {
  const next = setActivityDeviceInput(powerEditorBundle(), 101, 1, 12);
  // Device 1 already has command 12 at ordinal 1 → reused, no new entry.
  assert.equal(next.devices.find((d) => d.device?.device_id === 1)!.input_record!.entries!.length, 1);
  const view = activityMemberViews(next, 101).find((d) => d.deviceId === 1)!;
  assert.equal(view.inputOrdinal, 1);
  assert.equal(view.inputCommandId, 12);
  assert.equal(view.inputCommandName, "HDMI 1");
});

test("setActivityDeviceInput appends a new device input when absent", () => {
  const next = setActivityDeviceInput(powerEditorBundle(), 101, 2, 20);
  const dev2 = next.devices.find((d) => d.device?.device_id === 2)!;
  assert.deepEqual(
    dev2.input_record!.entries!.map((e) => [e.command_id, e.input_index, e.fid]),
    [[20, 1, synthesizeCommandCode(20)]],
  );
  assert.equal(activityMemberViews(next, 101).find((d) => d.deviceId === 2)!.inputOrdinal, 1);
});

test("clearActivityDeviceInput resets the input ordinal to 0", () => {
  const set = setActivityDeviceInput(powerEditorBundle(), 101, 1, 12);
  const cleared = clearActivityDeviceInput(set, 101, 1);
  assert.equal(activityMemberViews(cleared, 101).find((d) => d.deviceId === 1)!.inputOrdinal, 0);
});

// Issue #340: an X2 Marantz whose inputs page was trimmed in the vendor app.
// The entries' ordinal bytes (input_index) are not their positions; the hub
// resolves a 0xC5 step's duration as the 1-based position in this list.
function trimmedInputsBundle(inputDuration: number) {
  return {
    kind: "hub_bundle",
    schema_version: 5,
    hub: { version: "X2" },
    devices: [{
      device: { device_id: 1, name: "Marantz AV 20" },
      commands: [
        { command_id: 34, name: "Input aux1" },
        { command_id: 36, name: "Input blu-ray" },
        { command_id: 38, name: "Input cbl/sat" },
        { command_id: 41, name: "Input game" },
        { command_id: 42, name: "Input heos" },
        { command_id: 44, name: "Input media player" },
        { command_id: 53, name: "Input tv audio" },
        { command_id: 60, name: "Input phono" },
      ],
      input_record: { entries: [
        { command_id: 34, input_index: 5, name: "WiiM Pro Plus" },
        { command_id: 36, input_index: 7, name: "Blu-ray" },
        { command_id: 38, input_index: 9, name: "KPN TV+ Box" },
        { command_id: 41, input_index: 1, name: "XBOX Series X" },
        { command_id: 42, input_index: 13, name: "HEOS" },
        { command_id: 44, input_index: 15, name: "Google TV" },
        { command_id: 53, input_index: 24, name: "HDMI eARC" },
      ] },
    }],
    activities: [{
      device: { device_id: 104, name: "WiiM Pro Plus", entity_type: "activity" },
      referenced_source_device_ids: [1],
      favorite_slots: [],
      button_bindings: [],
      macros: [
        { button_id: 198, name: "POWER_ON", steps: [
          { device_id: 1, command_id: 198, button_code: 0, duration: 1, delay: 255 },
          { device_id: 1, command_id: 197, button_code: 0, duration: inputDuration, delay: 255 },
        ] },
        { button_id: 199, name: "POWER_OFF", steps: [
          { device_id: 1, command_id: 199, button_code: 0, duration: 1, delay: 255 },
        ] },
      ],
    }],
  };
}

function marantzInputStep(bundle: { activities?: Array<{ macros?: Array<{ button_id?: number | null; steps?: Array<{ command_id?: number | null; duration?: number | null }> | null }> | null }> | null }) {
  return bundle.activities![0].macros!
    .find((macro) => macro.button_id === 198)!.steps!
    .find((step) => step.command_id === 197)!;
}

test("an input step resolves by position in the inputs list, not by input_index (#340)", () => {
  // duration 5 is the 5th entry (HEOS), not the entry whose byte is 5 (WiiM).
  const heos = activityMemberViews(trimmedInputsBundle(5), 104)[0];
  assert.deepEqual([heos.inputCommandId, heos.inputCommandName], [42, "HEOS"]);
  const wiim = activityMemberViews(trimmedInputsBundle(1), 104)[0];
  assert.deepEqual([wiim.inputCommandId, wiim.inputCommandName], [34, "WiiM Pro Plus"]);
  const step = activityMacroStepItems(trimmedInputsBundle(4), 104, 198).find((item) => item.kind === "input")!;
  assert.equal(step.commandId, 41);
  assert.equal(step.label, "Input · Marantz AV 20: XBOX Series X");
  // The dialog lists the inputs in the hub's order.
  assert.deepEqual(
    deviceInputChoices(trimmedInputsBundle(1), 1).inputs.map((item) => item.commandId),
    [34, 36, 38, 41, 42, 44, 53],
  );
});

test("setActivityDeviceInput writes the input's position, not its input_index (#340)", () => {
  const wiim = setActivityDeviceInput(trimmedInputsBundle(0), 104, 1, 34);
  assert.equal(marantzInputStep(wiim).duration, 1);
  assert.equal(wiim.devices![0].input_record!.entries!.length, 7);
  const heos = setActivityDeviceInput(trimmedInputsBundle(0), 104, 1, 42);
  assert.equal(marantzInputStep(heos).duration, 5);
  // A command that is not an input yet is appended: position 8, and an
  // ordinal byte above every byte on the page.
  const phono = setActivityDeviceInput(trimmedInputsBundle(0), 104, 1, 60);
  assert.equal(marantzInputStep(phono).duration, 8);
  const appended = phono.devices![0].input_record!.entries!.at(-1)!;
  assert.deepEqual([appended.command_id, appended.input_index], [60, 25]);
  assert.equal(activityMemberViews(phono, 104)[0].inputCommandId, 60);
});

function deviceMacroBundle() {
  return {
    kind: "hub_bundle",
    schema_version: 5,
    hub: { version: "X1S" },
    devices: [{
      device: { device_id: 1, name: "TV" },
      commands: [{ command_id: 10, name: "Power" }, { command_id: 11, name: "Vol Up" }],
      macros: [{ button_id: 198, name: "POWER_ON", steps: [{ command_id: 10, duration: 0, delay: 0 }] }],
    }],
    activities: [],
  };
}

test("deviceMacroStepItems folds the trailing delay onto its command as wait", () => {
  // Two commands, no delay yet → command items with wait 0.
  const base = addDeviceMacroCommandStep(deviceMacroBundle(), 1, 198, 11, 0);
  assert.deepEqual(
    deviceMacroStepItems(base, 1, 198).map((i) => [i.kind, i.label, i.hold, i.wait]),
    [["command", "Power", 0, 0], ["command", "Vol Up", 0, 0]],
  );
  // Setting the wait folds onto that same command (no standalone delay row).
  const withWait = setDeviceMacroStepWait(base, 1, 198, 0, 4);
  assert.deepEqual(
    deviceMacroStepItems(withWait, 1, 198).map((i) => [i.kind, i.wait]),
    [["command", 4], ["command", 0]],
  );
});

test("setDeviceMacroStepWait inserts, updates in place, and no-ops at zero", () => {
  const base = addDeviceMacroCommandStep(deviceMacroBundle(), 1, 198, 11, 0); // commands [10, 11]
  const steps = (b: BackupBundlePayload) =>
    b.devices[0].macros!.find((m) => m.button_id === 198)!.steps!;
  // Zero wait on a group with no delay materializes nothing.
  assert.equal(steps(setDeviceMacroStepWait(base, 1, 198, 0, 0)).length, 2);
  // Non-zero inserts a delay row right after the command.
  const ins = setDeviceMacroStepWait(base, 1, 198, 0, 4);
  assert.deepEqual(steps(ins).map((s) => [s.command_id, s.delay]), [[10, 0], [255, 4], [11, 0xFF]]);
  // Re-setting patches the existing delay in place (kept even at 0).
  const upd = setDeviceMacroStepWait(ins, 1, 198, 0, 0);
  assert.deepEqual(steps(upd).map((s) => [s.command_id, s.delay]), [[10, 0], [255, 0], [11, 0xFF]]);
  // A wait on the LAST group of a power sequence persists: it is the
  // device's boot delay before the activity carries on (issue #341).
  const tail = setDeviceMacroStepWait(base, 1, 198, 1, 6);
  assert.deepEqual(steps(tail).map((s) => [s.command_id, s.delay]), [[10, 0], [11, 0xFF], [255, 6]]);
  assert.deepEqual(deviceMacroStepItems(tail, 1, 198).map((i) => i.wait), [0, 6]);
});

test("a single-step power-on sequence holds a delay after its only step (#341)", () => {
  const steps = (b: BackupBundlePayload) =>
    b.devices[0].macros!.find((m) => m.button_id === 198)!.steps!;
  const waited = setDeviceMacroStepWait(deviceMacroBundle(), 1, 198, 0, 10); // 5.0 s
  assert.deepEqual(steps(waited).map((s) => [s.command_id, s.delay]), [[10, 0], [255, 10]]);
  assert.deepEqual(deviceMacroStepItems(waited, 1, 198).map((i) => [i.label, i.wait]), [["Power", 10]]);
  // Power-off sequences keep theirs too.
  let off = addDeviceMacroCommandStep(deviceMacroBundle(), 1, 199, 10);
  off = setDeviceMacroStepWait(off, 1, 199, 0, 4);
  assert.deepEqual(deviceMacroStepItems(off, 1, 199).map((i) => i.wait), [4]);
});

test("editing a power sequence keeps a trailing delay set in the app (#341)", () => {
  // As the app stores it: Power, then Vol Up with a 4.0 s delay after it.
  const bundle = deviceMacroBundle();
  bundle.devices[0].macros = [{ button_id: 198, name: "POWER_ON", steps: [
    { command_id: 10, duration: 0, delay: 0xFF },
    { command_id: 11, duration: 0, delay: 0xFF },
    { command_id: 255, duration: 255, delay: 8 },
  ] }];
  const steps = (b: BackupBundlePayload) =>
    b.devices[0].macros!.find((m) => m.button_id === 198)!.steps!;
  // An unrelated edit (a hold on the first step) leaves the delay alone.
  const held = updateDeviceMacroStep(bundle, 1, 198, 0, { hold: 2 });
  assert.deepEqual(steps(held).map((s) => [s.command_id, s.duration, s.delay]), [
    [10, 2, 0xFF], [11, 0, 0xFF], [255, 255, 8],
  ]);
  // Deleting the last step makes the first one last; the delay goes with
  // the deleted step and the new last step shows its own (none).
  const removed = removeDeviceMacroStep(bundle, 1, 198, 1);
  assert.deepEqual(steps(removed).map((s) => [s.command_id, s.delay]), [[10, 0xFF]]);
  // A reorder carries the delay with its step, also when it lands first.
  const reordered = reorderDeviceMacroSteps(bundle, 1, 198, [1, 0]);
  assert.deepEqual(steps(reordered).map((s) => [s.command_id, s.delay]), [[11, 0xFF], [255, 8], [10, 0xFF]]);
  assert.equal(deviceMacroKeepsTrailingWait(198), true);
  assert.equal(deviceMacroKeepsTrailingWait(199), true);
});

test("a device macro that is not a power sequence still zeroes its trailing wait", () => {
  let b = addDeviceMacroCommandStep(deviceMacroBundle(), 1, 1, 10);
  b = setDeviceMacroStepWait(b, 1, 1, 0, 6);
  const macro = b.devices[0].macros!.find((m) => m.button_id === 1)!;
  // The inserted delay row is patched straight back to 0 (kept, never deleted).
  assert.deepEqual(macro.steps!.map((s) => [s.command_id, s.delay]), [[10, 0xFF], [255, 0]]);
  assert.equal(deviceMacroKeepsTrailingWait(1), false);
});

test("addDeviceMacroCommandStep appends with a hold (delay sentinel 0xFF), and creates the macro if absent", () => {
  const appended = addDeviceMacroCommandStep(deviceMacroBundle(), 1, 198, 11, 4); // hold 4 = 2.0s
  const steps = appended.devices[0].macros!.find((m) => m.button_id === 198)!.steps!;
  assert.deepEqual(steps.map((s) => [s.command_id, s.duration]), [[10, 0], [11, 4]]);
  assert.equal(steps[1].delay, 0xFF); // command-step delay stays the sentinel
  // Adding to a non-existent macro (POWER_OFF) creates it.
  const created = addDeviceMacroCommandStep(deviceMacroBundle(), 1, 199, 10);
  const off = created.devices[0].macros!.find((m) => m.button_id === 199)!;
  assert.equal(off.name, "POWER_OFF");
  assert.deepEqual(off.steps!.map((s) => s.command_id), [10]);
  assert.equal("button_code" in off.steps![0], false);
});

test("updateDeviceMacroStep edits command and hold", () => {
  const added = addDeviceMacroCommandStep(deviceMacroBundle(), 1, 198, 11, 0);
  const edited = updateDeviceMacroStep(added, 1, 198, 1, { commandId: 10, hold: 7 });
  assert.deepEqual(edited.devices[0].macros!.find((m) => m.button_id === 198)!.steps![1], {
    command_id: 10, duration: 7, delay: 0xFF,
  });
});

test("removeDeviceMacroStep and reorderDeviceMacroSteps", () => {
  const two = addDeviceMacroCommandStep(deviceMacroBundle(), 1, 198, 11, 0); // [10, 11]
  assert.deepEqual(deviceMacroStepItems(reorderDeviceMacroSteps(two, 1, 198, [1, 0]), 1, 198).map((i) => i.commandId), [11, 10]);
  assert.deepEqual(deviceMacroStepItems(removeDeviceMacroStep(two, 1, 198, 0), 1, 198).map((i) => i.commandId), [11]);
});

test("a command's attached wait follows it through reorder and remove", () => {
  let three = addDeviceMacroCommandStep(deviceMacroBundle(), 1, 198, 11, 0);
  three = addDeviceMacroCommandStep(three, 1, 198, 11, 0); // commands [10, 11, 11]
  three = setDeviceMacroStepWait(three, 1, 198, 0, 6); // command 10 waits 6
  const steps = (b: typeof three) => b.devices[0].macros!.find((m) => m.button_id === 198)!.steps!;
  // Reordering moves the wait with command 10 while it stays mid-sequence.
  const reordered = reorderDeviceMacroSteps(three, 1, 198, [1, 0, 2]);
  assert.deepEqual(deviceMacroStepItems(reordered, 1, 198).map((i) => [i.commandId, i.wait]), [[11, 0], [10, 6], [11, 0]]);
  assert.deepEqual(steps(reordered).map((s) => s.command_id), [11, 10, 255, 11]);
  // Removing command 10 (group index 1) takes its trailing wait too.
  const removed = removeDeviceMacroStep(reordered, 1, 198, 1);
  assert.deepEqual(steps(removed).map((s) => s.command_id), [11, 11]);
});

test("a wait that lands on the final step is normalized to 0, except in a power sequence", () => {
  // A device macro that is not a power sequence: the trailing wait is dead time.
  let macro = addDeviceMacroCommandStep(deviceMacroBundle(), 1, 1, 10, 0);
  macro = addDeviceMacroCommandStep(macro, 1, 1, 11, 0); // commands [10, 11]
  macro = setDeviceMacroStepWait(macro, 1, 1, 0, 6); // command 10 waits 6
  const macroSteps = (b: typeof macro) => b.devices[0].macros!.find((m) => m.button_id === 1)!.steps!;
  // Reordering command 10 to the end zeroes its now-trailing wait.
  const macroReordered = reorderDeviceMacroSteps(macro, 1, 1, [1, 0]);
  assert.deepEqual(deviceMacroStepItems(macroReordered, 1, 1).map((i) => [i.commandId, i.wait]), [[11, 0], [10, 0]]);
  // Removing the final step zeroes the wait of the step that becomes last.
  const macroRemoved = removeDeviceMacroStep(macro, 1, 1, 1);
  assert.deepEqual(macroSteps(macroRemoved).map((s) => [s.command_id, s.delay]), [[10, 0xFF], [255, 0]]);

  // The power-on sequence keeps it: the device's boot delay (#341).
  let two = addDeviceMacroCommandStep(deviceMacroBundle(), 1, 198, 11, 0); // commands [10, 11]
  two = setDeviceMacroStepWait(two, 1, 198, 0, 6); // command 10 waits 6
  const steps = (b: typeof two) => b.devices[0].macros!.find((m) => m.button_id === 198)!.steps!;
  const reordered = reorderDeviceMacroSteps(two, 1, 198, [1, 0]);
  assert.deepEqual(deviceMacroStepItems(reordered, 1, 198).map((i) => [i.commandId, i.wait]), [[11, 0], [10, 6]]);
  const removed = removeDeviceMacroStep(two, 1, 198, 1);
  assert.deepEqual(steps(removed).map((s) => [s.command_id, s.delay]), [[10, 0], [255, 6]]);
});

function userMacroBundle() {
  return {
    kind: "hub_bundle",
    schema_version: 5,
    hub: { version: "X1S" },
    devices: [
      { device: { device_id: 1, name: "TV" }, commands: [{ command_id: 10, name: "Power" }, { command_id: 11, name: "Vol" }] },
      { device: { device_id: 2, name: "AVR" }, commands: [{ command_id: 20, name: "Power" }] },
    ],
    activities: [{
      device: { device_id: 101, name: "Watch TV", entity_type: "activity" },
      favorite_slots: [],
      button_bindings: [],
      macros: [{ button_id: 1, name: "Combo", steps: [] }],
    }],
  };
}

test("addActivityMacroCommandStep synthesizes button_code and pulls the device into the power macros", () => {
  const next = addActivityMacroCommandStep(userMacroBundle(), 101, 1, 1, 10, 5); // hold 5
  assert.deepEqual(next.activities[0].macros!.find((m) => m.button_id === 1)!.steps![0], {
    device_id: 1, command_id: 10, button_code: synthesizeCommandCode(10), duration: 5, delay: 0xFF,
  });
  assert.deepEqual(next.activities[0].referenced_source_device_ids, [1]);
  assert.equal(next.activities[0].macros!.some((m) => m.button_id === 198), true);
});

test("activityMacroStepItems labels device · command and folds the wait onto it", () => {
  let b = addActivityMacroCommandStep(userMacroBundle(), 101, 1, 1, 10, 0);
  b = addActivityMacroCommandStep(b, 101, 1, 2, 20, 0);
  b = setActivityMacroStepWait(b, 101, 1, 0, 30); // wait after TV · Power
  assert.deepEqual(activityMacroStepItems(b, 101, 1).map((i) => [i.kind, i.label, i.wait]), [
    ["command", "TV · Power", 30], ["command", "AVR · Power", 0],
  ]);
});

test("reorderActivityMacroSteps carries a command's attached wait", () => {
  let b = addActivityMacroCommandStep(userMacroBundle(), 101, 1, 1, 10, 0);
  b = addActivityMacroCommandStep(b, 101, 1, 2, 20, 0);
  b = addActivityMacroCommandStep(b, 101, 1, 1, 11, 0);
  b = setActivityMacroStepWait(b, 101, 1, 0, 12); // TV · Power waits 12
  const reordered = reorderActivityMacroSteps(b, 101, 1, [1, 0, 2]);
  assert.deepEqual(activityMacroStepItems(reordered, 101, 1).map((i) => [i.label, i.wait]), [
    ["AVR · Power", 0], ["TV · Power", 12], ["TV · Vol", 0],
  ]);
  // Landing the waited command last zeroes its wait — the final step's
  // delay is dead time and never survives an edit.
  const toEnd = reorderActivityMacroSteps(b, 101, 1, [1, 2, 0]);
  assert.deepEqual(activityMacroStepItems(toEnd, 101, 1).map((i) => [i.label, i.wait]), [
    ["AVR · Power", 0], ["TV · Vol", 0], ["TV · Power", 0],
  ]);
});

test("removeActivityMacroStep unlinks a device after its final macro reference is removed", () => {
  let b = addActivityMacroCommandStep(userMacroBundle(), 101, 1, 1, 10, 0);
  b = addActivityMacroCommandStep(b, 101, 1, 2, 20, 0);
  assert.deepEqual(b.activities[0].referenced_source_device_ids, [1, 2]);
  // Device 2 has no remaining editable reference, so its generated linkage
  // rows disappear while device 1 remains linked through its macro step.
  b = removeActivityMacroStep(b, 101, 1, 1);
  assert.deepEqual(b.activities[0].referenced_source_device_ids, [1]);
  const powerRows = b.activities[0].macros!
    .filter((macro) => macro.button_id === 198 || macro.button_id === 199)
    .flatMap((macro) => macro.steps ?? []);
  assert.equal(powerRows.some((step) => step.device_id === 2), false);
});

test("updateActivityMacroStep re-synthesizes button_code when the command changes", () => {
  let b = addActivityMacroCommandStep(userMacroBundle(), 101, 1, 1, 10, 0);
  b = updateActivityMacroStep(b, 101, 1, 0, { commandId: 11, hold: 9 });
  assert.deepEqual(b.activities[0].macros!.find((m) => m.button_id === 1)!.steps![0], {
    device_id: 1, command_id: 11, button_code: synthesizeCommandCode(11), duration: 9, delay: 0xFF,
  });
});

test("addActivityUserMacro creates an empty macro at the next slot", () => {
  const macro = addActivityUserMacro(userMacroBundle(), 101, "New Macro").activities[0].macros!.find((m) => m.name === "New Macro")!;
  assert.equal(macro.button_id, 2);
  assert.deepEqual(macro.steps, []);
});

// A second activity that uses only the AVR and has no macros of its own.
function twoActivityMacroBundle() {
  let b = addActivityMacroCommandStep(userMacroBundle(), 101, 1, 1, 10, 5);
  b = addActivityMacroCommandStep(b, 101, 1, 2, 20, 0);
  return {
    ...b,
    activities: [...b.activities, {
      device: { device_id: 102, name: "Music", entity_type: "activity" },
      favorite_slots: [{ button_id: 1, device_id: 2, command_id: 20 }],
      button_bindings: [],
      macros: [],
    }],
  };
}

test("copyableActivityMacroSummaries lists the other activities' user macros, never the own or the power macros", () => {
  const b = twoActivityMacroBundle();
  assert.deepEqual(copyableActivityMacroSummaries(b, 102), [
    { buttonId: 1, name: "Combo", commandStepCount: 2, activityId: 101, activityName: "Watch TV" },
  ]);
  assert.deepEqual(copyableActivityMacroSummaries(b, 101), []);
  // Imported backups can lack source names; both pickers still identify the source as an activity.
  b.activities[0].device!.name = " ";
  assert.equal(copyableActivityMacroSummaries(b, 102)[0].activityName, "Activity 101");
  assert.equal(shortcutCopySources(b, 102)[0].activityName, "Activity 101");
});

test("copyActivityUserMacro copies name and steps verbatim to the next slot and brings the new devices in", () => {
  const b = twoActivityMacroBundle();
  const next = copyActivityUserMacro(b, 102, 101, 1);
  const source = b.activities[0].macros!.find((m) => m.button_id === 1)!;
  const target = next.activities.find((a) => a.device!.device_id === 102)!;
  const copy = target.macros!.find((m) => m.name === "Combo")!;
  // Slot 1 is the favorite, so the macro takes slot 2.
  assert.equal(copy.button_id, 2);
  assert.deepEqual(copy.steps, source.steps);
  assert.notEqual(copy.steps, source.steps);
  // The TV was not used by Music before: the copy makes it a member, power macros included.
  assert.equal((target.referenced_source_device_ids ?? []).includes(1), true);
  assert.equal(target.macros!.some((m) => m.button_id === 198), true);
  // The source activity is untouched.
  assert.deepEqual(next.activities[0], b.activities[0]);
  // An identical copy is not offered a second time; an edited one is a different macro again.
  assert.deepEqual(copyableActivityMacroSummaries(next, 102), []);
  assert.equal(copyableActivityMacroSummaries(addActivityMacroCommandStep(next, 102, 2, 2, 20, 0), 102).length, 1);
});

test("copyActivityUserMacro leaves the bundle alone for a missing source, a power macro or the own activity", () => {
  const b = twoActivityMacroBundle();
  assert.equal(copyActivityUserMacro(b, 102, 101, 9), b);
  assert.equal(copyActivityUserMacro(b, 102, 101, 198), b);
  assert.equal(copyActivityUserMacro(b, 101, 101, 1), b);
});

test("copyActivityShortcuts takes over what the activity lacks, favorites and macros, and never doubles", () => {
  // Watch TV: macro Combo (TV + AVR steps) and a TV favorite; Music: a favorite on the AVR.
  let b = twoActivityMacroBundle();
  b = addBundleActivityFavorite(b, 101, 1, 11, "Vol");
  b = addBundleActivityFavorite(b, 101, 2, 20, "AVR power");
  // Music already has the AVR power favorite: only Combo and Vol are new.
  assert.deepEqual(shortcutCopySources(b, 102), [{ activityId: 101, activityName: "Watch TV", newCount: 2 }]);
  const next = copyActivityShortcuts(b, 102, 101);
  const music = next.activities.find((a) => a.device!.device_id === 102)!;
  assert.deepEqual(
    music.favorite_slots!.map((slot) => [slot.device_id, slot.command_id]),
    [[2, 20], [1, 11]],
  );
  assert.equal(music.macros!.filter((m) => m.name === "Combo").length, 1);
  // The copied shortcuts bring the TV into the activity.
  assert.equal((music.referenced_source_device_ids ?? []).includes(1), true);
  // A second copy finds nothing new and changes nothing.
  assert.equal(shortcutCopySources(next, 102)[0].newCount, 0);
  assert.equal(copyActivityShortcuts(next, 102, 101), next);
  // The other direction: Watch TV has everything Music has.
  assert.equal(shortcutCopySources(next, 101)[0].newCount, 0);
});

test("the macro dropdown values round-trip: an id, a new macro, a copy source", () => {
  assert.deepEqual(macroTargetFromValue("7"), { mode: "existing", macroId: 7, sourceId: null });
  assert.deepEqual(macroTargetFromValue("__new__"), { mode: "new", macroId: null, sourceId: null });
  assert.deepEqual(macroTargetFromValue(macroCopyValue(101, 3)), { mode: "copy", macroId: 3, sourceId: 101 });
});

test("activityMacroStepItems marks power-macro refs as protected and labels them", () => {
  const items = activityMacroStepItems(realPowerActivity(), 101, 198);
  assert.equal(items.every((i) => (i.kind === "power" || i.kind === "input") && i.protected === true), true);
  // The input ref resolves device 9's input command (52) for pre-selection.
  const inputRef = items.find((i) => i.kind === "input" && i.deviceId === 9)!;
  assert.equal(inputRef.label, "Input · Denon: Input aux1");
  assert.equal(inputRef.commandId, 52);
  assert.equal(items.find((i) => i.kind === "power" && i.deviceId === 3)!.label, "Power on · Projector");
});

test("removeActivityMacroStep refuses to delete a mandatory power ref", () => {
  const before = activityMacroStepItems(realPowerActivity(), 101, 198).length;
  const next = removeActivityMacroStep(realPowerActivity(), 101, 198, 0);
  assert.equal(activityMacroStepItems(next, 101, 198).length, before);
});

test("setActivityMacroStepWait edits the wait on a protected power ref without touching the ref", () => {
  const next = setActivityMacroStepWait(realPowerActivity(), 101, 198, 0, 8);
  const items = activityMacroStepItems(next, 101, 198);
  // Same number of (protected) ref rows; group 0's attached wait is now 8.
  assert.equal(items.length, activityMacroStepItems(realPowerActivity(), 101, 198).length);
  assert.equal(items[0].wait, 8);
  assert.equal(items[0].protected, true);
  // The protected ref step itself (device 3, power-on) is unchanged.
  const headStep = next.activities[0].macros!.find((m) => m.button_id === 198)!.steps![0];
  assert.deepEqual([headStep.device_id, headStep.command_id], [3, 198]);
});

test("reconcile inserts repaired input refs after an attached power wait", () => {
  const base = realPowerActivity();
  const partial = {
    ...base,
    activities: [{
      ...base.activities[0],
      macros: base.activities[0].macros!.map((macro) => {
        if (macro.button_id !== 198) return macro;
        return {
          ...macro,
          steps: [
            macro.steps![0],
            { device_id: 0xFF, command_id: 0xFF, button_code: 0xFFFFFFFFFFFF, duration: 0xFF, delay: 8 },
            ...macro.steps!.slice(1).filter((step) => !(step.device_id === 3 && step.command_id === 0xC5)),
          ],
        };
      }),
    }],
  };
  const fixed = reconcileActivityPowerMacros(partial, 101);
  const steps = fixed.activities[0].macros!.find((m) => m.button_id === 198)!.steps!;
  const c6 = steps.findIndex((step) => step.device_id === 3 && step.command_id === 0xC6);
  const c5 = steps.findIndex((step) => step.device_id === 3 && step.command_id === 0xC5);
  assert.deepEqual([steps[c6 + 1].device_id, steps[c6 + 1].command_id, steps[c6 + 1].delay], [0xFF, 0xFF, 8]);
  assert.equal(c5, c6 + 2);
});

test("a user command added to a power macro is a deletable (non-protected) step", () => {
  const added = addActivityMacroCommandStep(realPowerActivity(), 101, 198, 9, 52, 0);
  const cmd = activityMacroStepItems(added, 101, 198).find((i) => i.kind === "command")!;
  assert.equal(cmd.protected, undefined);
  const removed = removeActivityMacroStep(added, 101, 198, cmd.index);
  assert.equal(activityMacroStepItems(removed, 101, 198).some((i) => i.kind === "command"), false);
  // The mandatory refs survive the add + remove.
  assert.equal(activityMacroStepItems(removed, 101, 198).some((i) => i.kind === "power" || i.kind === "input"), true);
});

test("deleting a device's final favorite removes its generated power linkage", () => {
  const seeded = reconcileActivityPowerMacros({
    ...powerMacroBundle(),
    activities: [{
      device: { device_id: 101, name: "Watch TV", entity_type: "activity" },
      favorite_slots: [
        { button_id: 1, device_id: 1, command_id: 10 },
        { button_id: 2, device_id: 2, command_id: 20 },
      ],
      button_bindings: [],
      macros: [],
    }],
  }, 101);
  assert.deepEqual(seeded.activities[0].referenced_source_device_ids, [1, 2]);
  // Device 1's favorite was its final editable reference.
  const afterFav = deleteBundleActivityQuickAccess(seeded, 101, "favorite", 1);
  assert.deepEqual(afterFav.activities[0].referenced_source_device_ids, [2]);
  const on = afterFav.activities[0].macros!.find((m) => m.button_id === 198)!;
  assert.deepEqual([...new Set(on.steps!.filter((s) => s.command_id === 0xC6).map((s) => s.device_id))], [2]);
});

// ── Activity membership editing ─────────────────────────────────────

// Three devices; activity 101 references 1 (favorite) and 2 (binding),
// reconciled so both carry full power refs. Device 3 is unused.
function membershipBundle() {
  return reconcileActivityPowerMacros({
    kind: "hub_bundle",
    schema_version: 5,
    hub: { version: "X1S" },
    devices: [
      {
        device: { device_id: 1, name: "TV" },
        commands: [{ command_id: 10, name: "Power" }, { command_id: 12, name: "HDMI 1" }],
        input_record: { entries: [{ command_id: 12, input_index: 1, name: "HDMI 1" }] },
      },
      { device: { device_id: 2, name: "AVR" }, commands: [{ command_id: 20, name: "Power" }] },
      { device: { device_id: 3, name: "Streamer" }, commands: [{ command_id: 30, name: "Home" }] },
    ],
    activities: [{
      device: { device_id: 101, name: "Watch TV", entity_type: "activity" },
      favorite_slots: [{ button_id: 1, device_id: 1, command_id: 10, name: "TV Power" }],
      button_bindings: [
        { button_id: 0xB6, device_id: 2, command_id: 20 },
        { button_id: 0xB0, device_id: 1, command_id: 10, long_press_device_id: 2, long_press_command_id: 20 },
      ],
      macros: [{ button_id: 3, name: "Combo", steps: [
        { device_id: 1, command_id: 12 },
        { device_id: 255, command_id: 255, delay: 4 },
        { device_id: 2, command_id: 20 },
      ] }],
    }],
  }, 101);
}

test("activityMemberViews lists members with power-on/input/power-off state", () => {
  const views = activityMemberViews(membershipBundle(), 101);
  assert.deepEqual(
    views.map((v) => [v.deviceId, v.powersOn, v.powersOff, v.inputOrdinal]),
    [[1, true, true, 0], [2, true, true, 0]],
  );
  const withInput = setActivityDeviceInput(membershipBundle(), 101, 1, 12);
  const tv = activityMemberViews(withInput, 101).find((v) => v.deviceId === 1)!;
  assert.deepEqual([tv.inputOrdinal, tv.inputCommandId, tv.inputCommandName], [1, 12, "HDMI 1"]);
});

test("activityAddableDevices excludes current members", () => {
  assert.deepEqual(activityAddableDevices(membershipBundle(), 101).map((o) => o.id), [3]);
});

test("addActivityMemberDevice seeds full power refs for the new device", () => {
  const next = addActivityMemberDevice(membershipBundle(), 101, 3);
  const view = activityMemberViews(next, 101).find((v) => v.deviceId === 3)!;
  assert.deepEqual([view.powersOn, view.powersOff, view.inputOrdinal], [true, true, 0]);
  assert.deepEqual(next.activities[0].referenced_source_device_ids, [1, 2, 3]);
  // Membership sticks: a later plain reconcile keeps the device.
  const reconciled = reconcileActivityPowerMacros(next, 101);
  assert.deepEqual(reconciled.activities[0].referenced_source_device_ids, [1, 2, 3]);
});

test("addActivityMemberDevice is a no-op for members, unknown devices, and self", () => {
  const b = membershipBundle();
  assert.deepEqual(addActivityMemberDevice(b, 101, 1), b);
  assert.deepEqual(addActivityMemberDevice(b, 101, 99), b);
  assert.deepEqual(addActivityMemberDevice(b, 101, 101), b);
});

test("removeActivityMemberDevice strips every in-activity reference", () => {
  const next = removeActivityMemberDevice(membershipBundle(), 101, 2);
  const act = next.activities[0];
  assert.deepEqual(act.referenced_source_device_ids, [1]);
  // The volume binding (short press → 2) dropped; OK kept, long press cleared.
  assert.deepEqual(act.button_bindings!.map((r) => r.button_id), [0xB0]);
  assert.equal(act.button_bindings![0].long_press_device_id, undefined);
  // Combo lost device 2's step; device 2 gone from both power macros.
  assert.deepEqual(
    act.macros!.find((m) => m.button_id === 3)!.steps!.map((s) => s.device_id),
    [1, 255],
  );
  assert.equal(activityMemberViews(next, 101).some((v) => v.deviceId === 2), false);
  // The device itself stays in the bundle.
  assert.equal(next.devices.some((d) => d.device?.device_id === 2), true);
});

test("activityMemberRemovalImpact counts scoped user-visible references only", () => {
  const b = membershipBundle();
  // Device 2: volume binding dropped + OK long-press cleared + one Combo step.
  assert.deepEqual(
    activityMemberRemovalImpact(b, 101, 2),
    { favorites: 0, macroSteps: 1, powerSteps: 0, activities: 0, bindings: 2, members: 0 },
  );
  // Device 1: favorite + OK short-press binding + one Combo step (its wait
  // row goes with it, not counted on its own). Power-ref rows are managed
  // detail and never counted.
  assert.deepEqual(
    activityMemberRemovalImpact(b, 101, 1),
    { favorites: 1, macroSteps: 1, powerSteps: 0, activities: 0, bindings: 1, members: 0 },
  );
});

test("reconcile restores missing mandatory power refs for a member", () => {
  const partial = addActivityMemberDevice(membershipBundle(), 101, 3);
  const missing = {
    ...partial,
    activities: [{
      ...partial.activities[0],
      macros: partial.activities[0].macros!.map((m) => {
        if (m.button_id === 198) {
          return { ...m, steps: m.steps!.filter((s) => !(s.device_id === 3 && s.command_id === 0xC6)) };
        }
        if (m.button_id === 199) {
          return { ...m, steps: m.steps!.filter((s) => !(s.device_id === 3 && s.command_id === 0xC7)) };
        }
        return m;
      }),
    }],
  };
  const before = activityMemberViews(missing, 101).find((v) => v.deviceId === 3)!;
  assert.deepEqual([before.powersOn, before.powersOff, before.inputOrdinal], [false, false, 0]);
  const reconciled = reconcileActivityPowerMacros(missing, 101);
  const after = activityMemberViews(reconciled, 101).find((v) => v.deviceId === 3)!;
  assert.deepEqual([after.powersOn, after.powersOff, after.inputOrdinal], [true, true, 0]);
});

// ── Role-based button assignment ─────────────────────────────────────

// AVR (id 9) has a full device-mode volume mapping (with a long press on
// Mute); Streamer (id 7) covers navigation partially (Up/Down/OK only).
// Activity 101 starts with no group bindings.
function roleBundle(hubVersion = "X1S") {
  return {
    kind: "hub_bundle",
    schema_version: 5,
    hub: { version: hubVersion },
    devices: [
      {
        device: { device_id: 9, name: "AVR" },
        commands: [
          { command_id: 90, name: "Vol Up" }, { command_id: 91, name: "Vol Up Fast" },
          { command_id: 92, name: "Vol Down" }, { command_id: 93, name: "Mute" },
        ],
        button_bindings: [
          { button_id: 0xB6, command_id: 90, long_press_command_id: 91 },
          { button_id: 0xB9, command_id: 92 },
          { button_id: 0xB8, command_id: 93 },
        ],
      },
      {
        device: { device_id: 7, name: "Streamer" },
        commands: [
          { command_id: 70, name: "Up" }, { command_id: 71, name: "Down" }, { command_id: 72, name: "OK" },
          { command_id: 77, name: "Play" },
        ],
        button_bindings: [
          { button_id: 0xAE, command_id: 70 },
          { button_id: 0xB2, command_id: 71 },
          { button_id: 0xB0, command_id: 72 },
          { button_id: 0x9C, command_id: 77 },
        ],
      },
    ],
    activities: [{
      device: { device_id: 101, name: "Watch a movie", entity_type: "activity" },
      favorite_slots: [{ button_id: 1, device_id: 9, command_id: 93 }],
      button_bindings: [],
      macros: [],
    }],
  };
}

function roleFor(b: Parameters<typeof activityRoleAssignments>[0], group: string) {
  return activityRoleAssignments(b, 101).find((r) => r.group === group)!;
}

test("activityRoleAssignments reports unused groups with model-aware totals", () => {
  const roles = activityRoleAssignments(roleBundle(), 101);
  assert.deepEqual(roles.map((r) => [r.group, r.state, r.totalCount]), [
    ["volume", "unused", 3],
    ["navigation", "unused", 8],
    ["playback", "unused", 3],
    ["channels", "unused", 2],
  ]);
  // X2 exposes the Play key, growing the playback group to 4, and adds the
  // number pad as a fifth group; X1/X1S never list it.
  assert.equal(roleFor(roleBundle("X2"), "playback").totalCount, 4);
  assert.deepEqual(
    activityRoleAssignments(roleBundle("X2"), 101).map((r) => [r.group, r.totalCount]),
    [["volume", 3], ["navigation", 8], ["playback", 4], ["channels", 2], ["numpad", 12]],
  );
});

test("numpad role copies a device's digit bindings on X2", () => {
  const bundle = roleBundle("X2");
  bundle.devices.push({
    device: { device_id: 11, name: "AVC" },
    commands: [{ command_id: 4, name: "0" }, { command_id: 5, name: "1" }, { command_id: 118, name: "Ok/select" }],
    button_bindings: [
      { button_id: 0x9F, command_id: 4 },
      { button_id: 0xA9, command_id: 5 },
      { button_id: 0x9E, command_id: 118 },
    ],
  } as never);
  assert.equal(roleMappableButtonCount(bundle, 11, "numpad"), 3);
  const next = setActivityRoleDevice(bundle, 101, "numpad", 11);
  const rows = next.activities[0].button_bindings!;
  assert.deepEqual(
    rows.map((r) => [r.button_id, r.device_id, r.command_id, r.button_name]),
    // Rows are kept sorted by button id.
    [[0x9E, 11, 118, "Enter (E)"], [0x9F, 11, 4, "0"], [0xA9, 11, 5, "1"]],
  );
  const role = activityRoleAssignments(next, 101).find((r) => r.group === "numpad")!;
  assert.equal(role.state, "device");
  assert.equal(role.boundCount, 3);
  assert.equal(role.totalCount, 12);
});

test("setActivityRoleDevice copies the device-mode mapping, long press included", () => {
  const next = setActivityRoleDevice(roleBundle(), 101, "volume", 9);
  const rows = next.activities[0].button_bindings!;
  assert.deepEqual(
    rows.map((r) => [r.button_id, r.device_id, r.command_id, r.long_press_device_id ?? 0, r.long_press_command_id ?? 0]),
    [
      [0xB6, 9, 90, 9, 91],
      [0xB8, 9, 93, 0, 0],
      [0xB9, 9, 92, 0, 0],
    ],
  );
  const role = roleFor(next, "volume");
  assert.deepEqual([role.state, role.deviceId, role.boundCount, role.totalCount], ["device", 9, 3, 3]);
  // The AVR joins the activity's power macros via the reconcile.
  assert.equal(activityMemberViews(next, 101).some((v) => v.deviceId === 9), true);
});

test("partial device-mode coverage binds what exists and stays state 'device'", () => {
  assert.equal(roleMappableButtonCount(roleBundle(), 7, "navigation"), 3);
  const next = setActivityRoleDevice(roleBundle(), 101, "navigation", 7);
  const role = roleFor(next, "navigation");
  assert.deepEqual([role.state, role.boundCount, role.totalCount], ["device", 3, 8]);
});

test("X1S playback ignores the X2-only Play key when copying", () => {
  const next = setActivityRoleDevice(roleBundle(), 101, "playback", 7);
  // Streamer only maps Play (0x9C), which doesn't exist on X1S → nothing bound.
  assert.equal(roleFor(next, "playback").state, "unused");
  const x2 = setActivityRoleDevice(roleBundle("X2"), 101, "playback", 7);
  assert.deepEqual([roleFor(x2, "playback").state, roleFor(x2, "playback").boundCount], ["device", 1]);
});

test("diverging from the device-mode mapping reads back as 'customized'", () => {
  const assigned = setActivityRoleDevice(roleBundle(), 101, "volume", 9);
  const tweaked = upsertActivityButtonBinding(assigned, 101, { buttonId: 0xB8, deviceId: 9, commandId: 92 });
  assert.deepEqual([roleFor(tweaked, "volume").state, roleFor(tweaked, "volume").deviceId], ["customized", 9]);
  // Deleting one of the copied bindings is also a divergence.
  const trimmed = deleteActivityButtonBinding(assigned, 101, 0xB9);
  assert.equal(roleFor(trimmed, "volume").state, "customized");
});

test("mixed target devices or macro targets read back as 'custom'", () => {
  const assigned = setActivityRoleDevice(roleBundle(), 101, "volume", 9);
  const mixed = upsertActivityButtonBinding(assigned, 101, { buttonId: 0xB8, deviceId: 7, commandId: 72 });
  assert.equal(roleFor(mixed, "volume").state, "custom");
  // A macro-bound button (target = the activity's own id) is custom too.
  const withMacro = upsertActivityButtonBinding(
    { ...roleBundle(), activities: [{ ...roleBundle().activities[0], macros: [{ button_id: 3, name: "M", steps: [] }] }] },
    101,
    { buttonId: 0xB6, deviceId: 101, commandId: 3 },
  );
  assert.equal(roleFor(withMacro, "volume").state, "custom");
});

test("setActivityRoleDevice(null) clears only that group", () => {
  let b = setActivityRoleDevice(roleBundle(), 101, "volume", 9);
  b = setActivityRoleDevice(b, 101, "navigation", 7);
  const cleared = setActivityRoleDevice(b, 101, "volume", null);
  assert.equal(roleFor(cleared, "volume").state, "unused");
  assert.deepEqual([roleFor(cleared, "navigation").state, roleFor(cleared, "navigation").boundCount], ["device", 3]);
});

// ── Raw payload editing ──────────────────────────────────────────────

function rawPayloadBundle() {
  return {
    kind: "hub_bundle",
    schema_version: 5,
    hub: { version: "X1S" },
    activities: [],
    devices: [
      {
        device: { device_id: 9, name: "Soundbar", device_class: "bluetooth" },
        commands: [
          {
            command_id: 1,
            name: "Power",
            restore_data: {
              transport: "hub_code_record",
              library_type: 0x0e,
              command_code: "00 00 00 00 12 34",
              data_hex: "aa bb cc",
            },
          },
          { command_id: 2, name: "Label only" },
          {
            command_id: 3,
            name: "Decoded",
            restore_data: {
              transport: "hub_code_record",
              library_type: 0x1c,
              data_hex: "0a 0b",
              decoded: { class: "wifi_roku", fields: { path: "/keypress/Home" }, trailer_hex: "" },
            },
          },
        ],
      },
    ],
  } as any;
}

test("normalizeCommandPayloadHex canonicalizes tolerant input and rejects bad hex", () => {
  assert.equal(normalizeCommandPayloadHex("AABBCC"), "aa bb cc");
  assert.equal(normalizeCommandPayloadHex("0xAA 0xBB\ncc,dd"), "aa bb cc dd");
  assert.equal(normalizeCommandPayloadHex(""), null);
  assert.equal(normalizeCommandPayloadHex("abc"), null);
  assert.equal(normalizeCommandPayloadHex("zz"), null);
});

test("commandRawPayloadHex reads data_hex and is null without restore data", () => {
  const bundle = rawPayloadBundle();
  assert.equal(commandRawPayloadHex(bundle, 9, 1), "aa bb cc");
  assert.equal(commandRawPayloadHex(bundle, 9, 2), null);
  assert.equal(commandRawPayloadHex(bundle, 9, 99), null);
});

test("updateCommandRawPayload replaces data_hex and drops a stale decoded block", () => {
  const bundle = rawPayloadBundle();
  const next = updateCommandRawPayload(bundle, 9, 3, "de ad be ef");
  const command = next.devices[0].commands!.find((row: any) => row.command_id === 3)!;
  const restore = command.restore_data as Record<string, any>;
  assert.equal(restore.data_hex, "de ad be ef");
  // The old decoded fields no longer describe the bytes; restore must
  // replay the new hex verbatim, so the block is gone entirely.
  assert.equal("decoded" in restore, false);
  assert.equal(commandDecodedBlock(next, 9, 3), null);
  // Untouched siblings and non-payload fields survive.
  assert.equal(restore.library_type, 0x1c);
  assert.equal(commandRawPayloadHex(next, 9, 1), "aa bb cc");
  // Commands without restore_data are a no-op.
  const untouched = updateCommandRawPayload(bundle, 9, 2, "de ad");
  assert.equal(commandRawPayloadHex(untouched, 9, 2), null);
});

test("updateCommandDecodedFields merges by default and replaces fields and trailer on request", () => {
  const bundle = rawPayloadBundle();
  const merged = commandDecodedBlock(updateCommandDecodedFields(bundle, 9, 3, { extra: 1 }), 9, 3)!;
  assert.deepEqual(merged.fields, { path: "/keypress/Home", extra: 1 });
  assert.equal(merged.edited, true);

  // A wifi_ip kind switch leaves nothing of the old kind behind.
  const replaced = commandDecodedBlock(
    updateCommandDecodedFields(bundle, 9, 3, { url: "https://a/", method: "GET", headers: [], body: "" }, { trailerHex: "f1" }),
    9,
    3,
  )!;
  assert.deepEqual(replaced.fields, { url: "https://a/", method: "GET", headers: [], body: "" });
  assert.equal(replaced.trailerHex, "f1");
  assert.equal(replaced.edited, true);
});

test("the wifi_ip form adds the protocol and host names on the X2 only", () => {
  const x1s = decodedFormFields("wifi_ip", false).map((field) => field.key);
  const x2 = decodedFormFields("wifi_ip", true);
  assert.deepEqual(x1s, ["host", "port", "method", "path", "header", "content_type", "body"]);
  assert.deepEqual(x2.map((field) => field.key), ["scheme", ...x1s]);
  assert.deepEqual(x2[0].options, ["http", "https"]);
  // Other classes are the same on every hub.
  assert.deepEqual(decodedFormFields("wifi_roku", true), decodedFormFields("wifi_roku", false));
});

test("the wifi_ip form groups its address and request line into rows", () => {
  const keys = (isX2: boolean) => decodedFormRows("wifi_ip", isX2).map((row) => row.map((field) => field.key));
  assert.deepEqual(keys(true), [["scheme", "host", "port"], ["method", "path"], ["content_type"], ["header"], ["body"]]);
  assert.deepEqual(keys(false), [["host", "port"], ["method", "path"], ["content_type"], ["header"], ["body"]]);
  // Every field is in a row, once.
  assert.deepEqual(keys(true).flat().sort(), decodedFormFields("wifi_ip", true).map((field) => field.key).sort());
  // Other forms keep one field per row.
  assert.deepEqual(decodedFormRows("wifi_hue", true).map((row) => row.length), [1, 1]);
});

test("the wifi_ip port placeholder follows the protocol", () => {
  const port = decodedFormFields("wifi_ip", true).find((field) => field.key === "port")!;
  assert.equal(decodedFieldPlaceholder(port, { scheme: "http" }), "80");
  assert.equal(decodedFieldPlaceholder(port, { scheme: "https" }), "443");
  const host = decodedFormFields("wifi_ip", false).find((field) => field.key === "host")!;
  assert.equal(decodedFieldPlaceholder(host, {}), "192.168.2.77");
  assert.equal(decodedFieldPlaceholder(decodedFormFields("wifi_roku", false)[0], {}), "");
});

test("reconcile repairs missing power refs in interleaved macros", () => {
  const partial = {
    ...realPowerActivity(),
    activities: [{
      ...realPowerActivity().activities[0],
      macros: realPowerActivity().activities[0].macros!.map((m) => {
        if (m.button_id === 198) {
          return { ...m, steps: m.steps!.filter((s) => !(s.device_id === 3 && s.command_id === 0xC6)) };
        }
        if (m.button_id === 199) {
          return { ...m, steps: m.steps!.filter((s) => !(s.device_id === 3 && s.command_id === 0xC7)) };
        }
        return m;
      }),
    }],
  };
  const fixed = reconcileActivityPowerMacros(partial, 101);
  const onSteps = fixed.activities[0].macros!.find((m) => m.button_id === 198)!.steps!;
  const c6 = onSteps.findIndex((s) => s.device_id === 3 && s.command_id === 0xC6);
  const c5 = onSteps.findIndex((s) => s.device_id === 3 && s.command_id === 0xC5);
  assert.ok(c6 >= 0 && c5 >= 0 && c6 < c5, `expected repaired 0xC6 before 0xC5, got ${c6}/${c5}`);
  const offSteps = fixed.activities[0].macros!.find((m) => m.button_id === 199)!.steps!;
  assert.deepEqual(offSteps.map((s) => [s.device_id, s.command_id]), [[3, 0xC7], [9, 0xC7]]);
});

// ── References to another activity (unsupported, L-B25) ─────────────

// Activity 101's power-off names 102 (a step targeting the other
// activity's id); 102 names 103. Devices give each activity its own
// linked-device footprint.
function chainBundle() {
  return {
    kind: "hub_bundle",
    schema_version: 5,
    hub: { version: "X1S" },
    devices: [
      { device: { device_id: 1, name: "TV" }, commands: [{ command_id: 10, name: "Power" }] },
      { device: { device_id: 2, name: "AVR" }, commands: [{ command_id: 20, name: "Power" }] },
    ],
    activities: [
      {
        device: { device_id: 101, name: "Watch TV", entity_type: "activity" },
        referenced_source_device_ids: [1],
        favorite_slots: [],
        button_bindings: [],
        macros: [{ button_id: 199, name: "POWER_OFF", steps: [
          { device_id: 1, command_id: 0xC7, button_code: 0, duration: 0, delay: 255 },
          { device_id: 102, command_id: 0xC6, button_code: 0, duration: 0, delay: 255 },
        ] }],
      },
      {
        device: { device_id: 102, name: "Home", entity_type: "activity" },
        referenced_source_device_ids: [2],
        favorite_slots: [],
        button_bindings: [],
        macros: [{ button_id: 199, name: "POWER_OFF", steps: [
          { device_id: 103, command_id: 0xC6, button_code: 0, duration: 0, delay: 255 },
        ] }],
      },
      {
        device: { device_id: 103, name: "All Off", entity_type: "activity" },
        referenced_source_device_ids: [],
        favorite_slots: [],
        button_bindings: [],
        macros: [],
      },
    ],
  };
}

test("reconcileRestoreSelection never pulls in an activity another one names", () => {
  // One activity never starts another (L-B25, CR-F3-19): such a step is
  // left for the restore to refuse, and selects nothing by itself.
  const selection = reconcileRestoreSelection({
    bundle: chainBundle(),
    selectedActivityIds: [101],
    manualSelectedDeviceIds: [],
  });
  assert.deepEqual(selection.selectedActivityIds, [101]);
  assert.deepEqual(selection.forcedDeviceIds, [1]);
});

test("isManagedWifiBrand recognizes managed brands and rejects others", () => {
  assert.equal(isManagedWifiBrand("m3-benchwifi-abc123"), true);
  assert.equal(isManagedWifiBrand("m3-default-0ff"), true);
  assert.equal(isManagedWifiBrand("m3tac0de-legacyhash"), true);
  assert.equal(isManagedWifiBrand("m3-"), false); // empty suffix
  assert.equal(isManagedWifiBrand("Samsung"), false);
  assert.equal(isManagedWifiBrand(""), false);
  assert.equal(isManagedWifiBrand("m3thing"), false); // no prefix delimiter
});

test("bundleDeviceBrand reads the device head brand", () => {
  const bundle = {
    kind: "hub_bundle",
    schema_version: 5,
    hub: { name: "H", version: "X1S" },
    devices: [
      { device: { device_id: 8, name: "Lights", brand: "m3-key-hash" }, commands: [] },
      { device: { device_id: 9, name: "TV" }, commands: [] },
    ],
    activities: [],
  } as any;
  assert.equal(bundleDeviceBrand(bundle, 8), "m3-key-hash");
  assert.equal(bundleDeviceBrand(bundle, 9), ""); // no brand field
  assert.equal(bundleDeviceBrand(bundle, 99), ""); // missing device
  assert.equal(bundleDeviceBrand(null, 8), "");
});


// ── defaultDecodedSnapshotForClass (add-command on an empty device) ───────

test("defaultDecodedSnapshotForClass opens each wifi form with neutral defaults", () => {
  const ip = defaultDecodedSnapshotForClass("wifi_ip", { deviceId: 7, commandId: 1 });
  assert.equal(ip?.className, "wifi_ip");
  assert.equal(ip?.fields.method, "GET");
  assert.equal(ip?.fields.port, 80);
  assert.equal(ip?.trailerHex, "");
  assert.equal(ip?.edited, false);
  assert.equal(defaultDecodedSnapshotForClass("wifi_roku", { deviceId: 7, commandId: 1 })?.fields.path, "keypress/");
  assert.equal(defaultDecodedSnapshotForClass("wifi_hue", { deviceId: 7, commandId: 1 })?.fields.path, "api/");
  assert.equal(
    defaultDecodedSnapshotForClass("wifi_sonos", { deviceId: 7, commandId: 1 })?.fields.path,
    "MediaRenderer/AVTransport/Control",
  );
});

test("defaultDecodedSnapshotForClass seeds the MQTT ids and masks them to a byte", () => {
  const mqtt = defaultDecodedSnapshotForClass("WIFI_MQTT", { deviceId: 300, commandId: 5 });
  assert.equal(mqtt?.className, "wifi_mqtt");
  assert.deepEqual(mqtt?.fields, { device_id: 300 & 0xff, command_id: 5 });
  assert.deepEqual(
    defaultDecodedSnapshotForClass("wifi_mqtt", { deviceId: 4, commandId: null })?.fields,
    { device_id: 4, command_id: 1 },
  );
});

test("defaultDecodedSnapshotForClass returns null for IR and non-decodable classes", () => {
  assert.equal(defaultDecodedSnapshotForClass("ir", { deviceId: 1, commandId: 1 }), null);
  assert.equal(defaultDecodedSnapshotForClass("bluetooth", { deviceId: 1, commandId: 1 }), null);
  assert.equal(defaultDecodedSnapshotForClass("rf_433mhz", { deviceId: 1, commandId: 1 }), null);
  assert.equal(defaultDecodedSnapshotForClass("", { deviceId: 1, commandId: 1 }), null);
});


test("deleteBundleDeviceCommand keeps activity membership when membership reconcile is off", () => {
  // Device 1 is a member of activity 101 through its power rows and ONE
  // favorite. Deleting that favorite's command is the live device editor's
  // case: the hub cascades the favorite but leaves membership alone, so the
  // working bundle must keep the power rows and the linked-device mirror.
  const b: BackupBundlePayload = {
    kind: "hub_bundle",
    schema_version: 5,
    hub: { version: "X1S" },
    devices: [
      { device: { device_id: 1, name: "TV" }, commands: [{ command_id: 10, name: "Power" }, { command_id: 11, name: "Mute" }] },
    ],
    activities: [{
      device: { device_id: 101, name: "Watch TV", entity_type: "activity" },
      referenced_source_device_ids: [1],
      favorite_slots: [{ button_id: 1, device_id: 1, command_id: 10, name: "Power" }],
      button_bindings: [{ button_id: 0xB0, device_id: 1, command_id: 11, long_press_device_id: 1, long_press_command_id: 10 }],
      macros: [
        { button_id: 198, name: "POWER_ON", steps: [{ device_id: 1, command_id: 0xC6, button_code: 0, duration: 0, delay: 0xFF }] },
        { button_id: 199, name: "POWER_OFF", steps: [{ device_id: 1, command_id: 0xC7, button_code: 0, duration: 0, delay: 0xFF }] },
      ],
    }],
  } as BackupBundlePayload;

  const live = deleteBundleDeviceCommand(b, 1, 10, { reconcileMembership: false });
  const liveAct = live.activities.find((a) => a.device?.device_id === 101)!;
  assert.deepEqual(liveAct.favorite_slots, []);
  // Long-press leg cleared, short press kept.
  assert.deepEqual(liveAct.button_bindings, [{ button_id: 0xB0, device_id: 1, command_id: 11 }]);
  assert.deepEqual(liveAct.referenced_source_device_ids, [1]);
  assert.deepEqual(liveAct.macros?.map((m) => [m.button_id, m.steps?.length]), [[198, 1], [199, 1]]);

  // Default (offline) behaviour is unchanged: with the binding also gone the
  // device's last editable reference disappears and the reconcile drops it.
  const offlineBase = { ...b, activities: [{ ...b.activities[0], button_bindings: [] }] } as BackupBundlePayload;
  const offline = deleteBundleDeviceCommand(offlineBase, 1, 10);
  const offlineAct = offline.activities.find((a) => a.device?.device_id === 101)!;
  assert.deepEqual(offlineAct.referenced_source_device_ids, []);
});


test("deleteBundleDeviceCommand drops the command's inputs-page entry and keeps the others", () => {
  const b: BackupBundlePayload = {
    kind: "hub_bundle",
    schema_version: 5,
    hub: { version: "X1" },
    devices: [{
      device: { device_id: 1, name: "TV" },
      commands: [{ command_id: 10, name: "HDMI 1" }, { command_id: 11, name: "HDMI 2" }],
      input_record: {
        state_byte: 7,
        entries: [
          { command_id: 10, fid: 10, input_index: 1, name: "HDMI 1" },
          { command_id: 11, fid: 11, input_index: 2, name: "HDMI 2" },
        ],
      },
    }],
    activities: [],
  } as BackupBundlePayload;
  const next = deleteBundleDeviceCommand(b, 1, 10);
  const device = next.devices.find((d) => d.device?.device_id === 1)!;
  assert.deepEqual(device.input_record?.entries?.map((e) => [e.command_id, e.input_index]), [[11, 2]]);
  assert.equal((device.input_record as Record<string, unknown>).state_byte, 7); // opaque fields preserved
  // A device without an inputs page is left without one.
  const plain = deleteBundleDeviceCommand({ ...b, devices: [{ ...b.devices[0], input_record: undefined }] } as BackupBundlePayload, 1, 10);
  assert.equal(plain.devices[0].input_record, undefined);
});

// CR-F2-2 / CR-X6-1: the events device pairs short record s+1 with long
// record s+1+slotCount. The slot count is frozen; counting the working copy
// shifted the pairing onto a neighbour after the first paired delete.
function eventsBundle(slots: number) {
  const commands = [];
  for (let id = 1; id <= slots * 2; id += 1) commands.push({ command_id: id, name: `R${id}` });
  return {
    kind: "hub_bundle", schema_version: 1, hub: { name: "Hub" },
    devices: [{ device: { device_id: 9, name: "Wifi Events", brand: "m3-haevents-abc" }, commands, button_bindings: [], macros: [] }],
    activities: [],
  } as unknown as Parameters<typeof applyBundleDelete>[0];
}

function deleteEvent(bundle: ReturnType<typeof eventsBundle>, shortId: number, slots: number) {
  const opts = { reconcileMembership: false };
  const once = applyBundleDelete(bundle, { kind: "command", deviceId: 9, commandId: shortId }, opts);
  return applyBundleDelete(once, { kind: "command", deviceId: 9, commandId: shortId + slots }, opts);
}

test("two Wifi Event deletes in one session remove their own long records", () => {
  const opened = eventsBundle(25);
  const slots = wifiEventsSlotCount(opened.devices[0]);
  assert.equal(slots, 25);
  let working = deleteEvent(opened, 3, slots);
  working = deleteEvent(working, 5, slots);
  const ids = (working.devices[0].commands ?? []).map((row) => Number(row.command_id));
  for (const gone of [3, 28, 5, 30]) assert.ok(!ids.includes(gone), `record ${gone} deleted`);
  assert.ok(ids.includes(29), "event 4's long record survives");
  // Counting the working copy instead is exactly the bug: 48 records read as 24 slots.
  assert.equal(wifiEventsSlotCount(working.devices[0]), 23);
});

test("the server panel's long-record test reads the frozen slot count", () => {
  assert.equal(isWifiEventsLongRecord(26, 25), true);
  assert.equal(isWifiEventsLongRecord(25, 25), false);
  assert.equal(isWifiEventsLongRecord(26, 0), false);
});


test("activity shortcut pickers skip the commands that are favorites already", () => {
  const b = editableBundle();
  // Activity 101 has TV Power (1:10) and AVR Power (2:20) as favorites.
  assert.equal(activityHasFavorite(b, 101, 1, 10), true);
  assert.equal(activityHasFavorite(b, 101, 1, 11), false);
  assert.deepEqual(activityShortcutCommandItems(b, 101, 1).map((item) => item.commandId), [11]);
  assert.deepEqual(activityShortcutCommandItems(b, 101, 2), []);
  // Only devices with a command left to add are offered: the AVR has none.
  assert.deepEqual(activityShortcutDeviceOptions(b, 101, [{ id: 1 }, { id: 2 }]).map((option) => option.id), [1]);
  // Adding the last TV command exhausts the TV too.
  const next = addBundleActivityFavorite(b, 101, 1, 11, "Volume Up");
  assert.deepEqual(activityShortcutDeviceOptions(next, 101, [{ id: 1 }, { id: 2 }]), []);
  // Another activity is unaffected (missing activity: nothing is taken).
  assert.deepEqual(activityShortcutCommandItems(b, 999, 1).map((item) => item.commandId), [10, 11]);
});

test("retiring the Wifi Events long records follows the hub in a bundle", () => {
  const bundle = {
    devices: [
      eventsBundle(25).devices[0],
      { device: { device_id: 3, name: "TV" }, commands: [{ command_id: 30, name: "Vol" }, { command_id: 31, name: "Mute" }] },
    ],
    activities: [
      {
        device: { device_id: 101, name: "Watch TV" },
        favorite_slots: [{ button_id: 1, device_id: 9, command_id: 27 }, { button_id: 2, device_id: 3, command_id: 30 }],
        button_bindings: [
          { button_id: 0xB0, device_id: 3, command_id: 31, long_press_device_id: 9, long_press_command_id: 28 },
          { button_id: 0xB1, device_id: 9, command_id: 2, long_press_device_id: 3, long_press_command_id: 30 },
        ],
        macros: [{ button_id: 4, steps: [{ device_id: 9, command_id: 26 }, { device_id: 255, command_id: 0 }] }],
      },
    ],
  } as unknown as Parameters<typeof retireWifiEventLongRecords>[0];
  const next = retireWifiEventLongRecords(bundle, 9, 25) as any;
  const ids = next.devices[0].commands.map((row: any) => Number(row.command_id));
  assert.deepEqual(ids, Array.from({ length: 25 }, (_, index) => index + 1));
  assert.equal(next.devices[1].commands.length, 2); // other devices untouched
  const act = next.activities[0];
  assert.equal(act.favorite_slots[0].command_id, 2);
  assert.equal(act.favorite_slots[1].command_id, 30);
  assert.deepEqual(
    act.button_bindings.map((row: any) => [row.command_id, row.long_press_command_id]),
    [[31, 3], [2, 30]],
  );
  assert.equal(act.macros[0].steps[0].command_id, 1);
  assert.equal(act.macros[0].steps[1].command_id, 0);
  // no slot count -> untouched
  assert.equal(retireWifiEventLongRecords(bundle, 9, 0), bundle);
});

test("replayDeviceEntryEdits carries the user's edits onto the replacement device only", () => {
  const baseline = {
    device: { device_id: 9, name: "Wifi Events", device_class: "wifi_ip" },
    commands: [{ command_id: 1, name: "R1" }],
    button_bindings: [{ button_id: 0xB0, device_id: 9, command_id: 1 }],
    macros: [],
  } as any;
  const working = {
    ...baseline,
    device: { ...baseline.device, name: "Events MQTT" },
    button_bindings: [{ button_id: 0xB0, device_id: 9, command_id: 1 }, { button_id: 0xB1, device_id: 9, command_id: 1, long_press_device_id: 9, long_press_command_id: 1 }],
  };
  const fresh = {
    device: { device_id: 12, name: "Wifi Events", device_class: "wifi_mqtt", brand: "m3-haevents-x" },
    commands: [{ command_id: 1, name: "R1 (hub)" }],
    button_bindings: [{ button_id: 0xB0, device_id: 12, command_id: 1 }],
    macros: [{ button_id: 198, name: "POWER_ON", steps: [] }],
  } as any;
  const result = replayDeviceEntryEdits(fresh, baseline, working, 9, 12) as any;
  assert.equal(result.device.device_id, 12);
  assert.equal(result.device.device_class, "wifi_mqtt");
  assert.equal(result.device.name, "Events MQTT");
  // untouched fields take the hub's state
  assert.deepEqual(result.commands, fresh.commands);
  assert.deepEqual(result.macros, fresh.macros);
  // edited fields replay with the id rewritten
  assert.deepEqual(result.button_bindings, [
    { button_id: 0xB0, device_id: 12, command_id: 1 },
    { button_id: 0xB1, device_id: 12, command_id: 1, long_press_device_id: 12, long_press_command_id: 1 },
  ]);
  assert.deepEqual(fresh.button_bindings, [{ button_id: 0xB0, device_id: 12, command_id: 1 }], "fresh entry is not mutated");
  assert.equal(replayDeviceEntryEdits(fresh, baseline, null, 9, 12), fresh);
});

test("an entity's icon and color are read from and written to its block, untouched values left alone", () => {
  const bundle = {
    kind: "hub_bundle",
    hub: { name: "Den", version: "X2" },
    devices: [{ device: { device_id: 3, name: "Amp", icon: 11, color_id: 0 } }],
    activities: [{ device: { device_id: 101, name: "Watch TV" } }],
  } as unknown as BackupBundlePayload;

  assert.deepEqual(bundleEntityAppearance(bundle, "device", 3), { icon: 11, colorId: 0 });
  assert.deepEqual(bundleEntityAppearance(bundle, "activity", 101), { icon: null, colorId: null });

  const recolored = setBundleEntityAppearance(bundle, "device", 3, { icon: null, colorId: 8 });
  assert.deepEqual(bundleEntityAppearance(recolored, "device", 3), { icon: 11, colorId: 8 });
  assert.equal(bundle.devices?.[0].device?.color_id, 0); // the input is not mutated

  const iconed = setBundleEntityAppearance(bundle, "activity", 101, { icon: 34 });
  assert.equal(iconed.activities?.[0].device?.icon, 34);
  assert.equal("color_id" in (iconed.activities?.[0].device ?? {}), false);
});

test("binding a Matter button in an activity makes no member and no power steps", () => {
  // The hub refuses its own Matter device as an activity member (live X2,
  // 2026-11-06): the binding alone runs the button.
  const bundle = bindingBundle() as unknown as BackupBundlePayload;
  bundle.devices = [
    ...(bundle.devices ?? []),
    {
      device: { device_id: 51, name: "Matter", device_class: "matter", device_class_code: 0x1f },
      commands: Array.from({ length: 8 }, (_, i) => ({ command_id: i + 1, name: `Button ${i + 1}` })),
    },
  ] as BackupBundlePayload["devices"];

  const next = upsertActivityButtonBinding(bundle, 101, { buttonId: 0xAE, deviceId: 51, commandId: 2 });
  const activity = (next.activities ?? []).find((a) => Number(a?.device?.device_id) === 101)!;

  assert.ok((activity.button_bindings ?? []).some((row) => row.button_id === 0xAE && row.device_id === 51));
  assert.ok(!(activity.referenced_source_device_ids ?? []).includes(51));
  for (const macro of activity.macros ?? []) {
    assert.ok(!(macro.steps ?? []).some((step) => Number(step?.device_id) === 51), `macro ${macro.button_id}`);
  }
  assert.ok(!activityMemberViews(next, 101).some((view) => Number(view.deviceId) === 51));
});

function orderBundle(msgHex?: string): BackupBundlePayload {
  return {
    kind: "hub_bundle",
    schema_version: 5,
    hub: { version: "X1S" },
    devices: [{
      device: { device_id: 5, name: "AVR", device_class: "ir" },
      commands: [
        { command_id: 1, name: "Power" },
        { command_id: 2, name: "Mute" },
        { command_id: 3, name: "Input TV" },
        { command_id: 4, name: "Sound Movie" },
      ],
      ...(msgHex === undefined ? {} : { key_sort: { device_id: 5, msg_hex: msgHex } }),
    }],
    activities: [],
  } as unknown as BackupBundlePayload;
}

test("deviceCommandOrder follows the stored order, then ids", () => {
  // No stored order: id order, as the hub shows it.
  assert.deepEqual(deviceCommandOrder(orderBundle(), 5), [1, 2, 3, 4]);
  assert.deepEqual(deviceCommandOrder(orderBundle(""), 5), [1, 2, 3, 4]);
  // Positioned first by position; 0xFF is "never positioned"; an id the
  // device does not hold (9) is left out.
  assert.deepEqual(deviceCommandOrder(orderBundle("03 01 09 02 04 03 02 ff"), 5), [3, 4, 1, 2]);
  // Upper case and no spaces read the same.
  assert.deepEqual(deviceCommandOrder(orderBundle("0301040302FF"), 5), [3, 4, 1, 2]);
  assert.deepEqual(deviceCommandOrder(orderBundle(), 99), []);
});

test("deviceCommandItems lists commands in the remote's order", () => {
  const items = deviceCommandItems(orderBundle("03 01 04 02"), 5);
  assert.deepEqual(items.map((item) => item.commandId), [3, 4, 1, 2]);
  assert.equal(items[0].label, "Input TV");
});

test("reorderBundleDeviceCommands writes the full order and leaves the input alone", () => {
  const base = orderBundle();
  const next = reorderBundleDeviceCommands(base, 5, [4, 1]);
  // The commands not named follow by id: none drops off the remote.
  assert.deepEqual(deviceCommandOrder(next, 5), [4, 1, 2, 3]);
  assert.deepEqual(next.devices?.[0].key_sort, { device_id: 5, msg_hex: "04 01 01 02 02 03 03 04" });
  assert.equal(base.devices?.[0].key_sort, undefined);
  // Unknown and repeated ids are ignored.
  assert.deepEqual(deviceCommandOrder(reorderBundleDeviceCommands(base, 5, [9, 2, 2, 3]), 5), [2, 3, 1, 4]);
  // An unknown device leaves the bundle as it is.
  assert.equal(reorderBundleDeviceCommands(base, 99, [1]), base);
});
