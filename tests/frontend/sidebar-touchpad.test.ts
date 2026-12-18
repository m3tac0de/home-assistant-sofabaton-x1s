import test from "node:test";
import assert from "node:assert/strict";
import {
  TOUCHPAD_SWIPE_MAX_PX,
  TOUCHPAD_SWIPE_MIN_PX,
  TouchpadGesture,
  deviceHasTouch,
  swipeDirection,
  touchpadSwipeThreshold,
  type TouchpadDirection,
  type TouchpadTarget,
} from "../../remote-card/src/sidebar/sidebar-touchpad";

// A hand-driven clock for the hold-repeat and long-press timers.
class FakeClock {
  now = 0;
  private next = 1;
  private readonly timers = new Map<number, { at: number; fn: () => void; every: number | null }>();

  setTimeout = (fn: () => void, ms: number): unknown => this.add(fn, ms, null);
  setInterval = (fn: () => void, ms: number): unknown => this.add(fn, ms, ms);
  clear = (handle: unknown): void => {
    this.timers.delete(handle as number);
  };

  private add(fn: () => void, ms: number, every: number | null): number {
    const id = this.next++;
    this.timers.set(id, { at: this.now + ms, fn, every });
    return id;
  }

  advance(ms: number): void {
    const end = this.now + ms;
    for (;;) {
      let due: [number, { at: number; fn: () => void; every: number | null }] | null = null;
      for (const entry of this.timers) if (entry[1].at <= end && (!due || entry[1].at < due[1].at)) due = entry;
      if (!due) break;
      const [id, timer] = due;
      this.now = timer.at;
      if (timer.every != null) timer.at += timer.every;
      else this.timers.delete(id);
      timer.fn();
    }
    this.now = end;
  }
}

interface Rig {
  pad: TouchpadGesture;
  clock: FakeClock;
  events: string[];
  enabled: Set<TouchpadTarget>;
}

function rig(options: { okLongPress?: boolean; enabled?: TouchpadTarget[]; repeats?: boolean } = {}): Rig {
  const clock = new FakeClock();
  const events: string[] = [];
  const enabled = new Set<TouchpadTarget>(options.enabled ?? ["up", "down", "left", "right", "ok"]);
  const timers = { setTimeout: clock.setTimeout, clearTimeout: clock.clear, setInterval: clock.setInterval, clearInterval: clock.clear };
  const pad = new TouchpadGesture(
    {
      canSend: (target) => enabled.has(target),
      hasOkLongPress: () => options.okLongPress === true,
      onDirection: (direction: TouchpadDirection, _at, index) => events.push(index ? `${direction}#${index}` : direction),
      onOk: () => events.push("ok"),
      onOkLongPress: () => events.push("ok-long"),
      onActiveDirection: (direction) => events.push(`lit:${direction ?? "-"}`),
      haptic: () => events.push("haptic"),
      ...(options.repeats === undefined ? {} : { repeats: () => options.repeats! }),
    },
    { repeat: timers, longPress: timers },
  );
  return { pad, clock, events, enabled };
}

const sends = (events: string[]) => events.filter((e) => !e.startsWith("lit:") && e !== "haptic");

test("the touchpad is offered when either signal says the device takes touch", () => {
  assert.equal(deviceHasTouch({ maxTouchPoints: 5, anyCoarsePointer: true }), true);
  // A touchscreen laptop: the mouse is the primary pointer, the finger is another one.
  assert.equal(deviceHasTouch({ maxTouchPoints: 10, anyCoarsePointer: false }), true);
  assert.equal(deviceHasTouch({ maxTouchPoints: 0, anyCoarsePointer: true }), true);
  // A desktop without a touchscreen.
  assert.equal(deviceHasTouch({ maxTouchPoints: 0, anyCoarsePointer: false }), false);
  // Neither signal available (no navigator, no matchMedia): no touch claimed.
  assert.equal(deviceHasTouch({}), false);
  assert.equal(deviceHasTouch({ maxTouchPoints: Number.NaN }), false);
});

test("the swipe threshold is a tenth of the pad, kept between 24 and 48 px", () => {
  assert.equal(touchpadSwipeThreshold(300), 30);
  assert.equal(touchpadSwipeThreshold(100), TOUCHPAD_SWIPE_MIN_PX);
  assert.equal(touchpadSwipeThreshold(900), TOUCHPAD_SWIPE_MAX_PX);
  assert.equal(touchpadSwipeThreshold(0), TOUCHPAD_SWIPE_MIN_PX);
  assert.equal(touchpadSwipeThreshold(Number.NaN), TOUCHPAD_SWIPE_MIN_PX);
});

test("a movement has a direction once it reaches the threshold, by its larger axis", () => {
  assert.equal(swipeDirection(29, 0, 30), null);
  assert.equal(swipeDirection(30, 0, 30), "right");
  assert.equal(swipeDirection(-40, 10, 30), "left");
  assert.equal(swipeDirection(5, -31, 30), "up");
  assert.equal(swipeDirection(-12, 50, 30), "down");
  // A perfect diagonal reads as horizontal.
  assert.equal(swipeDirection(40, 40, 30), "right");
});

test("a tap anywhere on the pad is OK", () => {
  const { pad, events } = rig();
  pad.down({ x: 10, y: 10 }, 30);
  pad.move({ x: 18, y: 14 });
  pad.up();
  assert.deepEqual(sends(events), ["ok"]);
  assert.equal(events.filter((e) => e === "haptic").length, 1);
  assert.equal(pad.active, false);
});

test("a swipe sends its direction once, as soon as it is long enough, and the release adds nothing", () => {
  const { pad, events } = rig();
  pad.down({ x: 100, y: 100 }, 30);
  pad.move({ x: 115, y: 102 });
  assert.deepEqual(sends(events), []);
  pad.move({ x: 135, y: 104 });
  assert.deepEqual(sends(events), ["right"]);
  // Later movement of the same touch changes nothing, also in another direction.
  pad.move({ x: 200, y: 104 });
  pad.move({ x: 200, y: 250 });
  pad.up();
  assert.deepEqual(sends(events), ["right"]);
  assert.deepEqual(events.filter((e) => e.startsWith("lit:")), ["lit:right", "lit:-"]);
});

test("holding at the end of a swipe repeats like a held arrow, until the release", () => {
  const { pad, clock, events } = rig();
  pad.down({ x: 100, y: 100 }, 30);
  pad.move({ x: 100, y: 60 });
  clock.advance(399);
  assert.deepEqual(sends(events), ["up"]);
  clock.advance(1);
  clock.advance(500);
  assert.deepEqual(sends(events), ["up", "up#1", "up#2", "up#3"]);
  pad.up();
  clock.advance(1000);
  assert.deepEqual(sends(events), ["up", "up#1", "up#2", "up#3"]);
  // One haptic for the swipe and one when the repeat starts.
  assert.equal(events.filter((e) => e === "haptic").length, 2);
});

test("a quick swipe never repeats", () => {
  const { pad, clock, events } = rig();
  pad.down({ x: 100, y: 100 }, 30);
  pad.move({ x: 40, y: 100 });
  clock.advance(150);
  pad.up();
  clock.advance(2000);
  assert.deepEqual(sends(events), ["left"]);
});

test("holding still sends OK's long press when the page binds one, and the release adds no OK", () => {
  const { pad, clock, events } = rig({ okLongPress: true });
  pad.down({ x: 100, y: 100 }, 30);
  clock.advance(500);
  assert.deepEqual(sends(events), ["ok-long"]);
  // A movement after the long press is not a swipe.
  pad.move({ x: 100, y: 20 });
  pad.up();
  assert.deepEqual(sends(events), ["ok-long"]);
});

test("a swipe before the long press fires cancels it", () => {
  const { pad, clock, events } = rig({ okLongPress: true });
  pad.down({ x: 100, y: 100 }, 30);
  clock.advance(300);
  pad.move({ x: 100, y: 160 });
  clock.advance(300);
  pad.up();
  assert.deepEqual(sends(events), ["down"]);
});

test("without an OK long press, holding still and letting go is a plain OK", () => {
  const { pad, clock, events } = rig();
  pad.down({ x: 100, y: 100 }, 30);
  clock.advance(1500);
  pad.up();
  assert.deepEqual(sends(events), ["ok"]);
});

test("a cancelled touch sends nothing and stops its repeat", () => {
  const { pad, clock, events } = rig();
  pad.down({ x: 100, y: 100 }, 30);
  pad.cancel();
  pad.up();
  assert.deepEqual(sends(events), []);
  pad.down({ x: 100, y: 100 }, 30);
  pad.move({ x: 160, y: 100 });
  clock.advance(450);
  pad.cancel();
  clock.advance(1000);
  assert.deepEqual(sends(events), ["right", "right#1"]);
});

test("a direction or OK the page does not bind sends nothing and gives no haptic", () => {
  const { pad, clock, events } = rig({ enabled: ["up", "down"] });
  pad.down({ x: 100, y: 100 }, 30);
  pad.move({ x: 160, y: 100 });
  clock.advance(1000);
  pad.up();
  pad.down({ x: 100, y: 100 }, 30);
  pad.up();
  assert.deepEqual(events.filter((e) => e !== "lit:-"), []);
  // A bound direction still works.
  pad.down({ x: 100, y: 100 }, 30);
  pad.move({ x: 100, y: 40 });
  pad.up();
  assert.deepEqual(sends(events), ["up"]);
});

test("a new touch ends one that never saw its release", () => {
  const { pad, clock, events } = rig();
  pad.down({ x: 100, y: 100 }, 30);
  pad.move({ x: 160, y: 100 });
  pad.down({ x: 100, y: 100 }, 30);
  clock.advance(1000);
  pad.up();
  assert.deepEqual(sends(events), ["right", "ok"]);
});

test("a card without hold-repeat on the D-pad: a held swipe sends its step once", () => {
  const { pad, clock, events } = rig({ repeats: false });
  pad.down({ x: 100, y: 100 }, 30);
  pad.move({ x: 160, y: 100 });
  clock.advance(2000);
  pad.up();
  assert.deepEqual(sends(events), ["right"]);
});
