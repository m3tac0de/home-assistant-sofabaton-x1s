// Edge scrolling while a row is dragged: how fast, and where it starts. The
// drag itself (pinned headers, the end of the list, picking a row up at the
// edge) is exercised in tests/playwright/tools-card-harness.spec.js.

import assert from "node:assert/strict";
import test from "node:test";

import { edgeScrollSpeed } from "../../custom_components/sofabaton_x1s/www/src/shared/utils/drag-edge-scroll";

test("edgeScrollSpeed: still in the middle, towards the edge the pointer is at", () => {
  assert.equal(edgeScrollSpeed(400, 100, 700), 0);
  assert.equal(edgeScrollSpeed(156, 100, 700), 0);
  assert.equal(edgeScrollSpeed(644, 100, 700), 0);
  assert.ok(edgeScrollSpeed(155, 100, 700) < 0);
  assert.ok(edgeScrollSpeed(645, 100, 700) > 0);
});

test("edgeScrollSpeed: faster towards the edge, and no faster past it", () => {
  const speeds = [650, 670, 690, 700].map((y) => edgeScrollSpeed(y, 100, 700));
  assert.deepEqual([...speeds].sort((left, right) => left - right), speeds);
  assert.equal(edgeScrollSpeed(700, 100, 700), 900);
  assert.equal(edgeScrollSpeed(780, 100, 700), 900);
  assert.equal(edgeScrollSpeed(20, 100, 700), -900);
});

test("edgeScrollSpeed: a short list keeps a still middle, and an unseen one never scrolls", () => {
  assert.equal(edgeScrollSpeed(150, 100, 200), 0);
  assert.ok(edgeScrollSpeed(120, 100, 200) < 0);
  assert.ok(edgeScrollSpeed(180, 100, 200) > 0);
  assert.equal(edgeScrollSpeed(100, 100, 100), 0);
  assert.equal(edgeScrollSpeed(100, 300, 100), 0);
});
