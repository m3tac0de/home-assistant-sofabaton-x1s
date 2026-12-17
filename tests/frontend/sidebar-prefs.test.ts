// The sidebar remote's display choices (docs/internal/sidebar-options-menu-plan.md):
// which key groups the options menu hides, stored per hub in this browser.

import assert from "node:assert/strict";
import test from "node:test";

import {
  SHOW_KEYS,
  SHOW_STORAGE_PREFIX,
  orbitShown,
  parseHidden,
  readHidden,
  serializeHidden,
  withShown,
  writeHidden,
} from "../../remote-card/src/sidebar/sidebar-prefs";

test("prefs: the groups follow the remote from top to bottom", () => {
  assert.deepEqual(SHOW_KEYS, ["abc", "dvr_exit", "numpad", "colors"]);
});

test("prefs: nothing stored, or anything unreadable, hides nothing", () => {
  assert.deepEqual(parseHidden(null), []);
  assert.deepEqual(parseHidden(""), []);
  assert.deepEqual(parseHidden("not json"), []);
  assert.deepEqual(parseHidden("[\"colors\"]"), []);
  assert.deepEqual(parseHidden("{\"hide\":\"colors\"}"), []);
  assert.deepEqual(parseHidden("null"), []);
});

test("prefs: known groups only, once each, in menu order", () => {
  assert.deepEqual(parseHidden(JSON.stringify({ hide: ["colors", "abc", "colors", "volume", 3, null] })), ["abc", "colors"]);
});

test("prefs: only the hidden groups are stored; nothing hidden stores nothing", () => {
  assert.equal(serializeHidden([]), null);
  assert.equal(serializeHidden(["colors", "abc"]), JSON.stringify({ hide: ["abc", "colors"] }));
  assert.deepEqual(parseHidden(serializeHidden(["numpad", "dvr_exit"])), ["dvr_exit", "numpad"]);
});

test("prefs: a switch shows or hides one group and leaves the others", () => {
  assert.deepEqual(withShown([], "colors", false), ["colors"]);
  assert.deepEqual(withShown(["colors"], "abc", false), ["abc", "colors"]);
  assert.deepEqual(withShown(["abc", "colors"], "abc", true), ["colors"]);
  assert.deepEqual(withShown(["colors"], "colors", false), ["colors"]);
  assert.deepEqual(withShown([], "numpad", true), []);
});

test("prefs: the orbit has satellites while some X2 group is on; never on an X1 / X1S", () => {
  assert.equal(orbitShown(true, []), true);
  assert.equal(orbitShown(true, ["abc", "dvr_exit"]), true);
  assert.equal(orbitShown(true, ["abc", "numpad"]), true);
  assert.equal(orbitShown(true, ["abc", "dvr_exit", "numpad"]), false);
  // The color row is not on the orbit.
  assert.equal(orbitShown(true, ["abc", "dvr_exit", "numpad", "colors"]), false);
  assert.equal(orbitShown(true, ["colors"]), true);
  assert.equal(orbitShown(false, []), false);
});

test("prefs: kept per hub entity; showing everything again removes the key", () => {
  const data = new Map<string, string>();
  const storage = {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
    removeItem: (key: string) => void data.delete(key),
  };
  const had = Object.getOwnPropertyDescriptor(globalThis, "window");
  Object.defineProperty(globalThis, "window", { configurable: true, writable: true, value: { localStorage: storage } });
  try {
    writeHidden("remote.living_room", ["colors", "abc"]);
    assert.equal(data.get(`${SHOW_STORAGE_PREFIX}remote.living_room`), JSON.stringify({ hide: ["abc", "colors"] }));
    assert.deepEqual(readHidden("remote.living_room"), ["abc", "colors"]);
    // Another hub keeps its own choices.
    assert.deepEqual(readHidden("remote.souterrain"), []);
    writeHidden("remote.living_room", []);
    assert.equal(data.has(`${SHOW_STORAGE_PREFIX}remote.living_room`), false);
    // No entity, no storage.
    writeHidden("", ["colors"]);
    assert.equal(data.size, 0);
    assert.deepEqual(readHidden(""), []);
    // Storage that throws (private mode, quota) loses the choice, not the remote.
    Object.defineProperty(globalThis, "window", {
      configurable: true, writable: true,
      value: { localStorage: { getItem: () => { throw new Error("denied"); }, setItem: () => { throw new Error("denied"); }, removeItem: () => {} } },
    });
    assert.deepEqual(readHidden("remote.living_room"), []);
    writeHidden("remote.living_room", ["colors"]);
  } finally {
    if (had) Object.defineProperty(globalThis, "window", had);
    else delete (globalThis as { window?: unknown }).window;
  }
});
