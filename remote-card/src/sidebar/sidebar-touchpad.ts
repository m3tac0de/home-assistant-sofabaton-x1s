// The sidebar remote's touchpad face (docs/internal/0.7.4-plan.md, item 3.9, #332).
//
// The touchpad is the D-pad's other face: one surface, one set of rules, so
// it can be used without looking at the phone.
//
//   - a swipe sends one step in its direction, as soon as it is long enough;
//   - holding at the end of a swipe repeats that direction, like holding an
//     arrow on the D-pad;
//   - a tap anywhere on the surface is OK;
//   - holding still sends OK's long press when the page binds one, otherwise
//     the release is a plain OK.
//
// One touch makes one direction: after the swipe fires, later movement of
// the same touch changes nothing. Pure state machine; the pointer wiring is
// in sidebar-remote-element.ts, the timers are the card's
// (remote-card-gestures.ts) so a held swipe repeats at the arrow keys' pace.

import {
  HoldRepeatTimer,
  LongPressTimer,
  type HoldRepeatTimerOptions,
  type LongPressTimerOptions,
} from "../remote-card-gestures";

export type TouchpadDirection = "up" | "down" | "left" | "right";
export type TouchpadTarget = TouchpadDirection | "ok";

export interface TouchpadPoint {
  x: number;
  y: number;
}

/**
 * The face the D-pad shows, "touch" or "wheel", for this browser: the
 * touchpad is how a person likes to hold the phone, so the sidebar remote and
 * the dashboard cards share one choice. (The key's name predates the cards.)
 */
export const TOUCHPAD_FACE_STORAGE_KEY = "sofabaton_x1s:sidebar:face";

export function readTouchpadFace(): boolean {
  try {
    return typeof window !== "undefined" && window.localStorage.getItem(TOUCHPAD_FACE_STORAGE_KEY) === "touch";
  } catch {
    return false;
  }
}

export function writeTouchpadFace(touch: boolean): void {
  try {
    if (typeof window !== "undefined") window.localStorage.setItem(TOUCHPAD_FACE_STORAGE_KEY, touch ? "touch" : "wheel");
  } catch {
    /* storage unavailable: the choice lasts until the page reloads */
  }
}

/** A finger among the device's pointers (a phone, a tablet, a touchscreen laptop). */
export const COARSE_POINTER_QUERY = "(any-pointer: coarse)";

export interface TouchSignals {
  /** navigator.maxTouchPoints: touch points the hardware reports, 0 without a touchscreen. */
  maxTouchPoints?: number;
  /** Whether COARSE_POINTER_QUERY matches. */
  anyCoarsePointer?: boolean;
}

/**
 * Whether to offer the touchpad: either signal says the device takes touch.
 * Leaning towards yes is deliberate: a touchpad toggle on a laptop whose
 * touchscreen nobody uses costs nothing, a phone without one is the real loss.
 */
export function deviceHasTouch(signals: TouchSignals): boolean {
  const points = Number(signals.maxTouchPoints);
  return (Number.isFinite(points) && points > 0) || signals.anyCoarsePointer === true;
}

/** The shortest swipe, as a share of the pad's shorter side, within these bounds (px). */
export const TOUCHPAD_SWIPE_SHARE = 0.1;
export const TOUCHPAD_SWIPE_MIN_PX = 24;
export const TOUCHPAD_SWIPE_MAX_PX = 48;

/** How far a touch must travel to count as a swipe on a pad of this size. */
export function touchpadSwipeThreshold(padSize: number): number {
  const share = Number.isFinite(padSize) && padSize > 0 ? padSize * TOUCHPAD_SWIPE_SHARE : 0;
  return Math.min(TOUCHPAD_SWIPE_MAX_PX, Math.max(TOUCHPAD_SWIPE_MIN_PX, share));
}

/** The direction of a movement once it reaches `threshold`, by its larger axis; null before. */
export function swipeDirection(dx: number, dy: number, threshold: number): TouchpadDirection | null {
  const ax = Math.abs(dx);
  const ay = Math.abs(dy);
  if (Math.max(ax, ay) < threshold) return null;
  if (ax >= ay) return dx > 0 ? "right" : "left";
  return dy > 0 ? "down" : "up";
}

export interface TouchpadHandlers {
  /** Whether the page can send this now (bound and not veiled). */
  canSend(target: TouchpadTarget): boolean;
  hasOkLongPress(): boolean;
  /** A swipe, or one repeat of a held swipe (index 1, 2, ...). */
  onDirection(direction: TouchpadDirection, at: TouchpadPoint, repeatIndex: number): void;
  onOk(at: TouchpadPoint): void;
  onOkLongPress(at: TouchpadPoint): void;
  /** The direction the touch is moving, for the lit chevron; null when it ends. */
  onActiveDirection(direction: TouchpadDirection | null): void;
  /** One haptic per action the user feels: a swipe, a tap, the first repeat, a long press. */
  haptic(): void;
  /** Whether holding at the end of a swipe repeats it (absent: always). The dashboard
   *  card repeats only when its hold-repeat setting covers the D-pad. */
  repeats?(direction: TouchpadDirection): boolean;
}

export interface TouchpadTimerOptions {
  repeat?: HoldRepeatTimerOptions;
  longPress?: LongPressTimerOptions;
}

export class TouchpadGesture {
  private start: TouchpadPoint | null = null;
  private threshold = TOUCHPAD_SWIPE_MIN_PX;
  private direction: TouchpadDirection | null = null;
  private repeat: HoldRepeatTimer | null = null;
  private long: LongPressTimer | null = null;
  private longFired = false;

  constructor(
    private readonly handlers: TouchpadHandlers,
    private readonly timers: TouchpadTimerOptions = {},
  ) {}

  /** True from a touch down to its end. */
  get active(): boolean {
    return this.start != null;
  }

  down(at: TouchpadPoint, threshold: number): void {
    this.stop();
    this.start = { x: at.x, y: at.y };
    this.threshold = threshold > 0 ? threshold : TOUCHPAD_SWIPE_MIN_PX;
    this.direction = null;
    this.longFired = false;
    if (this.handlers.hasOkLongPress() && this.handlers.canSend("ok")) {
      const from = this.start;
      this.long = new LongPressTimer(() => {
        this.longFired = true;
        this.handlers.haptic();
        this.handlers.onOkLongPress(from);
      }, this.timers.longPress);
      this.long.start();
    }
  }

  move(at: TouchpadPoint): void {
    const start = this.start;
    // One direction per touch, and none once the long press has fired.
    if (!start || this.direction || this.longFired) return;
    const direction = swipeDirection(at.x - start.x, at.y - start.y, this.threshold);
    if (!direction) return;
    this.direction = direction;
    this.long?.stop();
    this.long = null;
    if (!this.handlers.canSend(direction)) return;
    const point = { x: at.x, y: at.y };
    this.handlers.onActiveDirection(direction);
    this.handlers.haptic();
    this.handlers.onDirection(direction, point, 0);
    if (this.handlers.repeats && !this.handlers.repeats(direction)) return;
    this.repeat = new HoldRepeatTimer((index) => {
      if (index === 1) this.handlers.haptic();
      this.handlers.onDirection(direction, point, index);
    }, this.timers.repeat);
    this.repeat.start();
  }

  /** The touch lifted: a tap is OK unless the touch swiped or long-pressed. */
  up(): void {
    const start = this.start;
    if (!start) return;
    const swiped = this.direction != null;
    const longFired = this.stop();
    if (swiped || longFired) return;
    if (!this.handlers.canSend("ok")) return;
    this.handlers.haptic();
    this.handlers.onOk(start);
  }

  /** The touch was taken away (cancel, lost capture): nothing more is sent. */
  cancel(): void {
    this.stop();
  }

  /** Ends the touch and its timers. Returns whether the long press fired. */
  private stop(): boolean {
    const hadTouch = this.start != null;
    this.repeat?.stop();
    this.repeat = null;
    if (this.long?.stop()) this.longFired = true;
    this.long = null;
    const longFired = this.longFired;
    this.start = null;
    this.direction = null;
    this.longFired = false;
    if (hadTouch) this.handlers.onActiveDirection(null);
    return longFired;
  }
}
