/**
 * Scrolls a list while a row is dragged against its top or bottom edge.
 *
 * Home Assistant's `ha-sortable` (SortableJS) has its own edge scrolling, but
 * it looks the scroll container up with `document.elementFromPoint`, which
 * stops at the outermost shadow host. It only ever finds the page, never a
 * list that scrolls inside this card, so the card does that part itself. The
 * page stays SortableJS's job: scrolling it here too would double its speed.
 *
 * One controller on the card covers every `ha-sortable` below it: the
 * element's `drag-start` / `drag-end` events are composed, and listening in
 * the capture phase sees them before a tab contains them.
 */
import type { ReactiveController, ReactiveControllerHost } from "lit";

/** How close to an edge the pointer starts the scroll: about one row. */
const EDGE_PX = 56;
/** ... but never more than this share of a short list. */
const EDGE_SHARE = 0.25;
/** Pixels per second where the edge zone starts, and at the edge itself. */
const MIN_SPEED = 120;
const MAX_SPEED = 900;
/** How far the pointer moves towards an edge before that edge scrolls, so
 *  picking up a row that already sits at the edge does not move the list. */
const INTENT_PX = 8;
/** A mouse drag repeats `dragover` while the pointer rests; silence this long
 *  means it left the window. Touch sends nothing while the finger rests. */
const DRAGOVER_SILENCE_MS = 700;
/** The longest time step, for a frame that comes late. */
const MAX_FRAME_MS = 50;
/** How far past its first or last row a list scrolls. */
const END_PX = 12;
/** How far inside the visible list its edge row is looked up. */
const INSIDE_PX = 4;

/** Pixels per second for a pointer at `y` over a box: negative scrolls up,
 *  0 is outside both edge zones. Past the edge it stays at full speed. */
export function edgeScrollSpeed(y: number, top: number, bottom: number): number {
  const zone = Math.min(EDGE_PX, (bottom - top) * EDGE_SHARE);
  if (!(zone > 0)) return 0;
  const speed = (depth: number) => MIN_SPEED + (MAX_SPEED - MIN_SPEED) * Math.min(1, depth / zone) ** 2;
  if (y < top + zone) return -speed(top + zone - y);
  if (y > bottom - zone) return speed(y - (bottom - zone));
  return 0;
}

/** The elements that scroll `from` vertically, innermost first, across shadow
 *  roots. The page itself is left out. */
function scrollersAround(from: Element): HTMLElement[] {
  const found: HTMLElement[] = [];
  let node: Node | null = from;
  while (node) {
    if (node instanceof HTMLElement && node !== document.body && node !== document.documentElement) {
      const overflow = getComputedStyle(node).overflowY;
      if (overflow === "auto" || overflow === "scroll") found.push(node);
    }
    node = node instanceof ShadowRoot ? node.host : (node as Element).assignedSlot ?? node.parentNode;
  }
  return found;
}

/** Headers that stay pinned above the list while its scroller moves. */
function pinnedAbove(list: Element, scroller: HTMLElement): Element[] {
  const found: Element[] = [];
  for (let node: Element | null = list; node && node !== scroller; node = node.parentElement) {
    for (let above = node.previousElementSibling; above; above = above.previousElementSibling) {
      if (getComputedStyle(above).position === "sticky") found.push(above);
    }
  }
  return found;
}

/** `native`: a mouse drag, which the browser reports as `dragover`. */
type Pointer = { x: number; y: number; native: boolean; at: number };
type Scroller = { element: HTMLElement; pinned: Element[] };

const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value));

export class DragEdgeScrollController implements ReactiveController {
  private _list: Element | null = null;
  /** The box around the rows: what SortableJS sorts in. */
  private _rows: Element | null = null;
  private _scrollers: Scroller[] = [];
  private _pointer: Pointer | null = null;
  /** Where the last press landed: a quick drag's first event is already at
   *  its destination, so the travel is counted from here. */
  private _pressY: number | null = null;
  /** The highest and lowest pointer position of this drag (see INTENT_PX). */
  private _minY = Infinity;
  private _maxY = -Infinity;
  private _frame: number | null = null;
  private _lastFrame = 0;
  /** The part of a pixel the last frame could not scroll. */
  private _carry = 0;
  /** Where the last frame left the list. */
  private _left: { element: HTMLElement; top: number } | null = null;

  constructor(private readonly host: ReactiveControllerHost & HTMLElement) {
    host.addController(this);
  }

  hostConnected(): void {
    this.host.addEventListener("pointerdown", this._press, true);
    this.host.addEventListener("drag-start", this._start, true);
    this.host.addEventListener("drag-end", this._stop, true);
  }

  hostDisconnected(): void {
    this.host.removeEventListener("pointerdown", this._press, true);
    this.host.removeEventListener("drag-start", this._start, true);
    this.host.removeEventListener("drag-end", this._stop, true);
    this._stop();
  }

  private readonly _press = (event: PointerEvent) => {
    this._pressY = event.clientY;
  };

  private readonly _start = (event: Event) => {
    const list = event.composedPath()[0];
    if (!(list instanceof Element) || list.localName !== "ha-sortable") return;
    this._stop();
    this._rows = list.firstElementChild;
    this._scrollers = scrollersAround(list).map((element) => ({ element, pinned: pinnedAbove(list, element) }));
    if (!this._rows || !this._scrollers.length) return;
    this._list = list;
    if (this._pressY !== null) this._minY = this._maxY = this._pressY;
    window.addEventListener("dragover", this._track, true);
    window.addEventListener("pointermove", this._track, true);
    window.addEventListener("touchmove", this._track, { capture: true, passive: true });
    this._lastFrame = performance.now();
    this._frame = requestAnimationFrame(this._step);
  };

  private readonly _stop = () => {
    if (this._frame !== null) cancelAnimationFrame(this._frame);
    this._frame = null;
    this._list = null;
    this._rows = null;
    this._scrollers = [];
    this._pointer = null;
    this._minY = Infinity;
    this._maxY = -Infinity;
    this._carry = 0;
    this._left = null;
    window.removeEventListener("dragover", this._track, true);
    window.removeEventListener("pointermove", this._track, true);
    window.removeEventListener("touchmove", this._track, true);
  };

  private readonly _track = (event: Event) => {
    if (!event.isTrusted) return;
    const point = (event as TouchEvent).touches?.[0] ?? (event as MouseEvent);
    this._pointer = { x: point.clientX, y: point.clientY, native: event.type === "dragover", at: performance.now() };
    this._minY = Math.min(this._minY, point.clientY);
    this._maxY = Math.max(this._maxY, point.clientY);
  };

  private readonly _step = (now: number) => {
    // A list that was taken away mid-drag never reports its drag-end.
    if (!this._list?.isConnected) {
      this._stop();
      return;
    }
    const elapsed = Math.min(MAX_FRAME_MS, Math.max(0, now - this._lastFrame));
    this._lastFrame = now;
    this._scroll(elapsed);
    this._frame = requestAnimationFrame(this._step);
  };

  private _scroll(elapsed: number): void {
    const pointer = this._pointer;
    if (!pointer || !this._rows) return;
    if (pointer.native && performance.now() - pointer.at > DRAGOVER_SILENCE_MS) return;
    for (const { element, pinned } of this._scrollers) {
      const box = element.getBoundingClientRect();
      const bottom = Math.min(window.innerHeight, box.bottom);
      let top = Math.max(0, box.top);
      for (const header of pinned) {
        const rect = header.getBoundingClientRect();
        if (rect.top <= box.top + 1) top = Math.max(top, rect.bottom);
      }
      const speed = edgeScrollSpeed(pointer.y, top, bottom);
      if (!speed) continue;
      const travelled = speed < 0 ? this._maxY - pointer.y : pointer.y - this._minY;
      if (travelled < INTENT_PX) return;
      const scrolled = this._scrollBy(element, (speed * elapsed) / 1000, top, bottom);
      this._place(pointer, top, bottom);
      if (scrolled) return;
    }
  }

  /** Scrolls as far as the list goes: not on into the section after it. */
  private _scrollBy(element: HTMLElement, distance: number, top: number, bottom: number): boolean {
    const rows = this._rows!.getBoundingClientRect();
    const room = distance < 0
      ? Math.min(element.scrollTop, top + END_PX - rows.top)
      : Math.min(element.scrollHeight - element.clientHeight - element.scrollTop, rows.bottom + END_PX - bottom);
    if (room < 1) {
      this._carry = 0;
      return false;
    }
    // Browsers scroll a list themselves for a mouse in the last few pixels:
    // leave it to them there, the two together are too fast to follow.
    const own = this._left?.element === element ? element.scrollTop - this._left.top : 0;
    if (own * distance > 0) {
      this._left = { element, top: element.scrollTop };
      return true;
    }
    const wanted = this._carry + distance;
    const whole = Math.trunc(wanted);
    this._carry = wanted - whole;
    if (whole) element.scrollBy({ top: Math.sign(whole) * Math.min(Math.abs(whole), Math.ceil(room)), behavior: "instant" });
    this._left = { element, top: element.scrollTop };
    return true;
  }

  /** Keeps the dragged row at the edge the list scrolls to. SortableJS only
   *  moves it for a pointer over a row, so a pointer on a pinned header or
   *  outside the list would leave it behind where the scroll began. */
  private _place(pointer: Pointer, top: number, bottom: number): void {
    const rows = this._rows!.getBoundingClientRect();
    const x = clamp(pointer.x, rows.left + INSIDE_PX, rows.right - INSIDE_PX);
    const first = Math.max(top, rows.top) + INSIDE_PX;
    const last = Math.min(bottom, rows.bottom) - INSIDE_PX;
    if (first > last) return;
    const y = clamp(pointer.y, first, last);
    if (x === pointer.x && y === pointer.y) return;
    const point = { clientX: x, clientY: y };
    if (pointer.native) {
      const root = this._rows!.getRootNode() as Document | ShadowRoot;
      const row = root.elementFromPoint(x, y);
      if (!row || !this._rows!.contains(row)) return;
      row.dispatchEvent(new MouseEvent("dragover", { ...point, bubbles: true, cancelable: true, composed: true }));
      return;
    }
    // Touch: SortableJS looks under the last move it saw. Which of the two
    // events it listens to depends on its version and the browser.
    document.dispatchEvent(new PointerEvent("pointermove", point));
    document.dispatchEvent(Object.assign(new Event("touchmove"), { touches: [point] }));
  }
}
