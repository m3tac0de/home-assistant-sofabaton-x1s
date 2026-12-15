// The Virtual Remote card's touchpad face (the sidebar remote's, #332): the
// layout switch on both chains, on by default and independent of the D-pad
// switch, and the editor's write path.

import test from "node:test";
import assert from "node:assert/strict";
import {
  DEVICE_LAYOUT_KEYS,
  LAYOUT_KEYS,
  layoutConfigForDevice,
  touchpadEnabled,
} from "../../remote-card/src/remote-card-layout";
import {
  applyLayoutConfigPatch,
  groupEnabledPatch,
  touchpadEnabledForEditor,
  touchpadTogglePatch,
} from "../../remote-card/src/remote-card-editor-layout";
import { dpadKeySpec } from "../../remote-card/src/sections/key-groups";
import { ID } from "../../remote-card/src/remote-card-layout";

test("show_touchpad is admitted on both layout chains", () => {
  assert.equal(LAYOUT_KEYS.includes("show_touchpad" as never), true);
  assert.equal(DEVICE_LAYOUT_KEYS.includes("show_touchpad" as never), true);
});

test("an unset touchpad is on, whatever the D-pad switch says; a set one is what it says", () => {
  assert.equal(touchpadEnabled({}), true);
  assert.equal(touchpadEnabled(null), true);
  assert.equal(touchpadEnabled({ show_dpad: true }), true);
  assert.equal(touchpadEnabled({ show_dpad: false }), true);
  assert.equal(touchpadEnabled({ show_dpad: false, show_touchpad: false }), false);
  assert.equal(touchpadEnabled({ show_dpad: true, show_touchpad: false }), false);
  assert.equal(touchpadEnabled(layoutConfigForDevice({}, 3)), true);
  assert.equal(
    touchpadEnabled(layoutConfigForDevice({ device_mode: { layouts: { default: { show_touchpad: false } } } }, 3)),
    false,
  );
});

test("the touchpad patch prunes to nothing at the default and stores an off", () => {
  const on = applyLayoutConfigPatch({}, "default", touchpadTogglePatch(true));
  assert.equal("layouts" in on.nextConfig, false);
  const off = applyLayoutConfigPatch({}, "default", touchpadTogglePatch(false));
  assert.equal(off.nextConfig.layouts.default.show_touchpad, false);
  assert.equal(touchpadEnabledForEditor(off.nextConfig, "default"), false);
  assert.equal(touchpadEnabledForEditor(off.nextConfig, "101"), false);

  const device = applyLayoutConfigPatch({}, "device:3", touchpadTogglePatch(false));
  assert.equal(device.nextConfig.device_mode.layouts["3"].show_touchpad, false);
  assert.equal(touchpadEnabledForEditor(device.nextConfig, "device:3"), false);
  assert.equal(touchpadEnabledForEditor(device.nextConfig, "device:default"), true);
});

test("switching the D-pad off leaves the Touchpad switch alone", () => {
  const dpadOff = applyLayoutConfigPatch({}, "default", groupEnabledPatch("dpad", false)!);
  assert.deepEqual(dpadOff.nextConfig.layouts.default, { show_dpad: false });
  assert.equal(touchpadEnabledForEditor(dpadOff.nextConfig, "default"), true);
  const back = applyLayoutConfigPatch(dpadOff.nextConfig, "default", groupEnabledPatch("dpad", true)!);
  assert.equal("layouts" in back.nextConfig, false);
});

test("a touchpad switched off stays off when the D-pad goes off and on again", () => {
  const off = applyLayoutConfigPatch({}, "default", touchpadTogglePatch(false));
  const dpadOff = applyLayoutConfigPatch(off.nextConfig, "default", groupEnabledPatch("dpad", false)!);
  assert.equal(dpadOff.nextConfig.layouts.default.show_touchpad, false);
  const dpadOn = applyLayoutConfigPatch(dpadOff.nextConfig, "default", groupEnabledPatch("dpad", true)!);
  assert.equal(touchpadEnabledForEditor(dpadOn.nextConfig, "default"), false);
});

test("the pad sends the D-pad's own key specs", () => {
  assert.equal(dpadKeySpec("up").id, ID.UP);
  assert.equal(dpadKeySpec("left").cmd, ID.LEFT);
  assert.equal(dpadKeySpec("ok").id, ID.OK);
});
