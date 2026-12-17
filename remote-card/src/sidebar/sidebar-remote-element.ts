// The sidebar remote (docs/internal/sidebar-remote-plan.md): a mobile-first
// view over the remote card's store. Everything the dashboard card knows
// (activities, device mode, keymaps, bound keys, activity loading, drawers,
// long-press bindings, the HA backend) is read from RemoteCardStore; this
// element only decides how it looks and how a finger drives it.

import { LitElement, html, nothing, type PropertyValues, type TemplateResult } from "lit";
import { classMap } from "lit/directives/class-map.js";
import type { HassLike } from "../backend/hass-types";
import { ID, NUMPAD_KEY_IDS, powerButtonEnabled } from "../remote-card-layout";
import { customFavoriteButtonModel, drawerButtonModel } from "../remote-card-render-models";
import { remoteCardDirection, remoteCardLanguage, setRemoteCardLanguage, str } from "../remote-card-strings";
import { runtimeButtonVisibility } from "../remote-card-runtime-display";
import type { RemoteCardConfig } from "../remote-card-types";
import { LAST_DEVICE_STORAGE_PREFIX, RemoteCardStore } from "../state/remote-card-store";
import { sidebarBusyState, type SidebarRuntimeState } from "./sidebar-busy";
import {
  DOCK_MONOGRAM, DOCK_SLOTS, dockIconFor, dockIsFull, dockMonogram, dockScope, dockSlotOf, moveDockSlot,
  pinToFreeSlot, readDockTable, sameDockRef, setDockIcon, unpinDockSlot, withDockSlots, writeDockTable,
  type DockPin, type DockRef, type DockSlot, type DockSlots, type DockTable,
} from "./sidebar-dock";
import { SidebarPressController } from "./sidebar-press";
import {
  COARSE_POINTER_QUERY, TouchpadGesture, deviceHasTouch, readTouchpadFace, touchpadSwipeThreshold,
  writeTouchpadFace, type TouchpadDirection, type TouchpadTarget,
} from "./sidebar-touchpad";
import { wantsLandscape } from "./sidebar-layout";
import { orbitShown, readHidden, withShown, writeHidden, type ShowKey } from "./sidebar-prefs";
import { sidebarRemoteStyles } from "./sidebar-remote-styles";
import { entityTile, entityTileBadge, entityTileStyles, renderEntityTile } from "../entity-icons/entity-tile";
import { isMatterClass, renderMatterGlyph } from "../entity-icons/matter-icon";
import { applySidebarTheme } from "./sidebar-remote-theme";

export const SIDEBAR_REMOTE_TAG = "sofabaton-sidebar-remote";

/** What the panel's options menu offers for the hub on screen
 *  (docs/internal/sidebar-options-menu-plan.md). */
export interface SidebarRemoteOptions {
  /** The device takes touch: only then is the D-pad / touchpad choice offered. */
  touchCapable: boolean;
  /** The touchpad is this browser's choice (kept even where touch is missing). */
  touchFace: boolean;
  /** The X2 key groups (A/B/C, DVR/EXIT, the number pad) apply. */
  isX2: boolean;
  /** The key groups hidden on this hub, in menu order. */
  hidden: ShowKey[];
}

type SheetPane = "favorites" | "macros" | "commands" | "activities" | "devices";
type Derived = ReturnType<RemoteCardStore["deriveRuntimeState"]>;
type Point = { x: number; y: number };

/** A pinnable item of the current scope: a favorite or macro (activity mode) or a device command. */
interface DockItem {
  ref: DockRef;
  label: string;
  /** A favorite's device, as the sheet names it; macros and commands have none (the activity or device on screen says it). */
  owner: string | null;
  ownIcon: string | null;
  send: () => Promise<void>;
}

/** The dock shortcuts are keys to the press controller (a tap sends), under
 *  ids no hub key uses. */
const DOCK_KEY_IDS: Record<DockSlot, number> = { left: -101, right: -102 };

function dockSlotForKey(id: number): DockSlot | null {
  return id === DOCK_KEY_IDS.left ? "left" : id === DOCK_KEY_IDS.right ? "right" : null;
}

/** Spec key per hub key id (the press controller resolves on these). */
const KEY_BY_ID: Record<number, string> = {
  [ID.UP]: "up", [ID.DOWN]: "down", [ID.LEFT]: "left", [ID.RIGHT]: "right", [ID.OK]: "ok",
  [ID.BACK]: "back", [ID.HOME]: "home", [ID.MENU]: "menu",
  [ID.VOL_UP]: "volup", [ID.VOL_DOWN]: "voldn", [ID.MUTE]: "mute",
  [ID.CH_UP]: "chup", [ID.CH_DOWN]: "chdn", [ID.GUIDE]: "guide",
  [ID.REW]: "rew", [ID.PLAY]: "play", [ID.PAUSE]: "pause", [ID.FWD]: "fwd",
  [ID.DVR]: "dvr", [ID.EXIT]: "exit", [ID.A]: "a", [ID.B]: "b", [ID.C]: "c",
  [ID.RED]: "red", [ID.GREEN]: "green", [ID.YELLOW]: "yellow", [ID.BLUE]: "blue",
  [ID.NUM_1]: "num1", [ID.NUM_2]: "num2", [ID.NUM_3]: "num3", [ID.NUM_4]: "num4", [ID.NUM_5]: "num5",
  [ID.NUM_6]: "num6", [ID.NUM_7]: "num7", [ID.NUM_8]: "num8", [ID.NUM_9]: "num9",
  [ID.NUM_0]: "num0", [ID.NUM_DASH]: "numdash", [ID.NUM_ENTER]: "numenter",
};

/** The hub key each touchpad gesture sends (sidebar-touchpad.ts). */
const TOUCHPAD_KEY: Record<TouchpadTarget, number> = {
  up: ID.UP, down: ID.DOWN, left: ID.LEFT, right: ID.RIGHT, ok: ID.OK,
};

/** The keys that drive the touchpad from a keyboard. */
const TOUCHPAD_KEYBOARD: Record<string, TouchpadTarget> = {
  ArrowUp: "up", ArrowDown: "down", ArrowLeft: "left", ArrowRight: "right", Enter: "ok", " ": "ok",
};

const NUMPAD_ORDER: Array<{ id: number; label: string }> = [
  { id: ID.NUM_1, label: "1" }, { id: ID.NUM_2, label: "2" }, { id: ID.NUM_3, label: "3" },
  { id: ID.NUM_4, label: "4" }, { id: ID.NUM_5, label: "5" }, { id: ID.NUM_6, label: "6" },
  { id: ID.NUM_7, label: "7" }, { id: ID.NUM_8, label: "8" }, { id: ID.NUM_9, label: "9" },
  { id: ID.NUM_DASH, label: "−" }, { id: ID.NUM_0, label: "0" }, { id: ID.NUM_ENTER, label: "E" },
];

/** Where a click landed, or undefined for a keyboard activation (detail 0). */
function clickPoint(ev: Event): { x: number; y: number } | undefined {
  if (!(ev instanceof MouseEvent) || !ev.detail) return undefined;
  return { x: ev.clientX, y: ev.clientY };
}

/** Device-class icon for the drawers (the hub's class names are free text). */
function deviceClassIcon(deviceClass: unknown): string {
  const cls = String(deviceClass ?? "").toLowerCase();
  if (cls.includes("wifi") || cls.includes("wi-fi") || cls.includes("network")) return "mdi:wifi";
  if (cls.includes("bluetooth") || cls.includes("bt")) return "mdi:bluetooth";
  return "mdi:remote";
}

/** The sidebar remote's fixed card config: the view has no layout options. */
/** Per entity, the view the remote was last on: "device" or "activity". The
 *  device itself is the store's own last-device memory, so the dashboard card
 *  and the sidebar share it. */
const VIEW_STORAGE_PREFIX = "sofabaton_x1s:sidebar:view:";

function readStored(key: string): string | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStored(key: string, value: string): void {
  try {
    if (typeof window !== "undefined") window.localStorage.setItem(key, value);
  } catch {
    /* storage unavailable: the remote just opens on the activity */
  }
}

/** The device to reopen, when the last view on this entity was that device. */
export function rememberedOpenDevice(entity: string): number | null {
  if (readStored(`${VIEW_STORAGE_PREFIX}${entity}`) !== "device") return null;
  const id = Number(readStored(`${LAST_DEVICE_STORAGE_PREFIX}${entity}`));
  return Number.isFinite(id) ? id : null;
}

function sidebarConfig(entity: string): RemoteCardConfig {
  const openDevice = rememberedOpenDevice(entity);
  return {
    entity,
    hold_repeat: { enabled: true },
    show_favorite_device_names: true,
    show_automation_assist: false,
    max_width: 0,
    // The store reopens this device once the capability resolves (its
    // open_device path, built for the card's configured opening view).
    ...(openDevice != null ? { device_mode: { open_device: openDevice } } : {}),
  } as RemoteCardConfig;
}

export class SofabatonSidebarRemote extends LitElement {
  static styles = [entityTileStyles, sidebarRemoteStyles];

  private readonly _store: RemoteCardStore;
  private _hass: HassLike | null = null;
  private _entityId = "";
  private _hubConnected = true;
  private _runtime: SidebarRuntimeState = null;
  private _lastThemesRef: unknown = undefined;
  private _press: SidebarPressController | null = null;
  /** Landscape split, only when the portrait wheel would be too small (sidebar-layout.ts). */
  private _landscape = false;
  private _sizeObserver: ResizeObserver | null = null;
  /** The rows have been measured once; after that only the ResizeObserver re-measures. */
  private _layoutMeasured = false;
  private _sheet: SheetPane | null = null;
  private _lastDrawer: "favorites" | "macros" = "favorites";
  private _numpadOpen = false;
  private _numpadPageKey = "";
  /** The D-pad's touchpad face is showing (sidebar-touchpad.ts); kept per browser. */
  private _touchFace = readTouchpadFace();
  /** The key groups hidden on `_hiddenEntity`'s hub, read once per entity (sidebar-prefs.ts). */
  private _hiddenEntity = "";
  private _hidden: ShowKey[] = [];
  /** The device takes touch (sidebar-touchpad.ts deviceHasTouch): without it the
   *  touchpad is not offered and the D-pad shows, whatever was stored. */
  private _touchCapable = true;
  private _coarsePointer: MediaQueryList | null = null;
  private readonly _touchpad: TouchpadGesture;
  /** The pointer driving the touchpad, so a second finger is ignored. */
  private _padPointer: number | null = null;
  private _outsideTap: ((ev: Event) => void) | null = null;
  /** The dock shortcuts of `_dockEntity`, read once per entity (sidebar-dock.ts). */
  private _dockEntity = "";
  private _dockTable: DockTable = {};
  /** The dock drawer: open or not, and the side it shows (kept while it slides out). */
  private _dockSheetOpen = false;
  private _dockSheetSlot: DockSlot | null = null;
  /** The pin that opened the dock drawer: focus goes back to it on close. */
  private _dockSheetOpener: HTMLElement | null = null;
  /** The side just pinned: its shortcut pops in once the sheet closes. */
  private _justPinned: DockSlot | null = null;

  constructor() {
    super();
    this._store = new RemoteCardStore(() => this.requestUpdate(), {
      fireEvent: (type, detail) =>
        this.dispatchEvent(new CustomEvent(type, { detail, bubbles: true, composed: true })),
      onHubQueueDrained: () => this.requestUpdate(),
      onCommandPulseChange: () => this.requestUpdate(),
    });
    this._touchpad = new TouchpadGesture({
      canSend: (target) => this._keyEnabled(TOUCHPAD_KEY[target]),
      hasOkLongPress: () => this._store.longPressAvailableForButton(ID.OK, this._scopeFor(ID.OK)),
      onDirection: (direction) => {
        const pad = this._padEl();
        if (pad) this._sendStep(direction, pad);
      },
      onOk: (at) => {
        const pad = this._padEl();
        if (pad) this._send(ID.OK, pad, at);
      },
      onOkLongPress: (at) => {
        const pad = this._padEl();
        if (pad) this._sendLongPress(ID.OK, pad, at);
      },
      onActiveDirection: (direction) => this._lightPadChevron(direction),
      haptic: () => this._haptic(),
    });
  }

  // ---------- host API ----------

  set hubConnected(value: boolean) {
    if (value === this._hubConnected) return;
    this._hubConnected = value;
    this.requestUpdate();
  }

  get hubConnected(): boolean { return this._hubConnected; }

  set hass(value: HassLike) {
    this._hass = value;
    const language = value?.locale?.language ?? value?.language;
    if (setRemoteCardLanguage(language)) this.requestUpdate();
    this.lang = remoteCardLanguage();
    this.dir = remoteCardDirection();
    this._store.setHass(value);
    const themes = value?.themes;
    if (themes !== this._lastThemesRef) {
      this._lastThemesRef = themes;
      this.updateComplete.then(() => this._applyTheme());
    }
  }

  get hass(): HassLike | null {
    return this._hass;
  }

  /** The remote entity of the selected hub ("" = none). */
  set entityId(value: string) {
    const next = String(value ?? "");
    if (next === this._entityId) return;
    this._entityId = next;
    this._sheet = null;
    this._dockSheetOpen = false;
    this._dockSheetSlot = null;
    this._dockSheetOpener = null;
    this._justPinned = null;
    this._numpadOpen = false;
    if (next) {
      this._store.setConfig(sidebarConfig(next));
      // The panel sets `hass` before the entity; the integration probe the
      // store ran then had no target, so run it again now that it has one.
      if (this._hass) this._store.setHass(this._hass);
    }
    this.requestUpdate();
  }

  get entityId(): string {
    return this._entityId;
  }

  /** The hub's runtime state from the panel's poll (long-running operations). */
  set runtime(value: SidebarRuntimeState) {
    this._runtime = value;
    this.requestUpdate();
  }

  get runtime(): SidebarRuntimeState {
    return this._runtime;
  }

  get store(): RemoteCardStore {
    return this._store;
  }

  /** The options menu's rows and their current values (the panel renders the menu). */
  get options(): SidebarRemoteOptions {
    return {
      touchCapable: this._touchCapable,
      touchFace: this._touchFace,
      isX2: this._store.isX2(),
      hidden: [...this._hiddenKeys()],
    };
  }

  /** The options menu's Navigation choice: the touchpad face or the D-pad. */
  setTouchFace(touch: boolean): void {
    if (touch === this._touchFace) return;
    this._touchFace = touch;
    writeTouchpadFace(touch);
    this._touchpad.cancel();
    this._endPad();
    this._numpadOpen = false;
    this.requestUpdate();
  }

  /** The options menu's switches: show or hide a key group on this hub. */
  setShown(key: ShowKey, shown: boolean): void {
    const hidden = this._hiddenKeys();
    if (hidden.includes(key) === !shown) return;
    this._hidden = withShown(hidden, key, shown);
    writeHidden(this._entityId, this._hidden);
    if (key === "numpad" && !shown) this._numpadOpen = false;
    // A row more or less changes the portrait wheel: measure again once it rendered.
    if (key === "colors") this._layoutMeasured = false;
    this.requestUpdate();
  }

  // ---------- lifecycle ----------

  connectedCallback(): void {
    super.connectedCallback();
    this._store.connected();
    // A touchscreen can come and go (a tablet docked, a monitor plugged in):
    // the media query tells, maxTouchPoints is read again with it.
    this._coarsePointer = typeof window !== "undefined" && typeof window.matchMedia === "function"
      ? window.matchMedia(COARSE_POINTER_QUERY)
      : null;
    this._coarsePointer?.addEventListener?.("change", this._onPointerChange);
    this._readTouchCapable();
    this._outsideTap = (ev: Event) => {
      if (!this._numpadOpen) return;
      const path = ev.composedPath();
      const wheel = this.renderRoot.querySelector(".wheel-wrap");
      if (wheel && !path.includes(wheel)) {
        this._numpadOpen = false;
        this.requestUpdate();
      }
    };
    this.addEventListener("pointerdown", this._outsideTap);
    this.addEventListener("keydown", this._onKeydown);
    // Re-attached after a disconnect (HA detaches a panel that sits in a
    // background tab): firstUpdated does not run again, so the root helpers
    // come back here.
    if (this.hasUpdated) this._attachRootHelpers();
  }

  disconnectedCallback(): void {
    super.disconnectedCallback();
    this._store.disconnected();
    this.removeEventListener("keydown", this._onKeydown);
    this._press?.dispose();
    this._press = null;
    this._touchpad.cancel();
    this._endPad();
    this._coarsePointer?.removeEventListener?.("change", this._onPointerChange);
    this._coarsePointer = null;
    if (this._outsideTap) this.removeEventListener("pointerdown", this._outsideTap);
    this._sizeObserver?.disconnect();
    this._sizeObserver = null;
  }

  private readonly _onKeydown = (ev: KeyboardEvent): void => {
    if (ev.key !== "Escape") return;
    if (this._dockSheetOpen) { this._closeDockSheet(); ev.preventDefault(); }
    else if (this._sheet) { this._openSheet(null); ev.preventDefault(); }
    else if (this._numpadOpen) { this._numpadOpen = false; this.requestUpdate(); ev.preventDefault(); }
  };

  protected firstUpdated(): void {
    this._attachRootHelpers();
    this._applyTheme();
  }

  /** The press controller and the size observer; disconnectedCallback
   *  takes both down again. */
  private _attachRootHelpers(): void {
    if (this._press && this._sizeObserver) return;
    // The shadow root, not `.app`: the first render may be the no-hub
    // notice, and a later render swaps the whole tree.
    this._press ??= new SidebarPressController(this.renderRoot, {
      resolve: (el) => {
        const id = Number((el as HTMLElement).dataset.key);
        if (!Number.isFinite(id)) return null;
        return { id, key: KEY_BY_ID[id] ?? String(id) };
      },
      hasLongPress: (id) => dockSlotForKey(id) == null && this._store.longPressAvailableForButton(id, this._scopeFor(id)),
      isEnabled: (id) => this._keyEnabled(id),
      onTap: (id, el, at) => this._send(id, el, at),
      onRepeat: (id, _index, el, at) => this._send(id, el, at),
      onLongPress: (id, el, at) => this._sendLongPress(id, el, at),
      onPressed: (el, pressed) => this._setPressed(el, pressed),
      haptic: () => this._haptic(),
    });
    if (!this._sizeObserver && typeof ResizeObserver !== "undefined") {
      // Its first callback measures, so a re-attached view re-checks its size.
      this._sizeObserver = new ResizeObserver(() => this._measureLayout());
      this._sizeObserver.observe(this);
    }
  }

  protected updated(_changed: PropertyValues): void {
    if (this._lastThemesRef === undefined) this._applyTheme();
    // Never re-measure from inside the update cycle once the rows are known:
    // a measurement that depended on the layout it just produced would
    // re-render forever without yielding, which locks the browser up. The
    // host's size only changes from outside, so the observer owns it.
    if (!this._layoutMeasured) this._measureLayout();
  }

  /** Portrait unless the portrait wheel would be too small; measured from the
   *  rows whose heights are the same in both layouts (sidebar-layout.ts). */
  private _measureLayout(): void {
    const root = this.renderRoot;
    const remote = root.querySelector(".remote") as HTMLElement | null;
    const pull = root.querySelector(".pull") as HTMLElement | null;
    if (!remote || !pull) return;
    // The activity line and three key rows are always there; the color row can
    // be switched off in the options menu.
    const rows = [".activity", ".nav", ".media", ".rockers"]
      .map((sel) => root.querySelector(sel) as HTMLElement | null)
      .filter((el): el is HTMLElement => el != null);
    if (rows.length < 4) return;
    const colors = root.querySelector(".colors") as HTMLElement | null;
    if (colors) rows.push(colors);
    const cs = getComputedStyle(remote);
    this._layoutMeasured = true;
    const landscape = wantsLandscape({
      width: this.clientWidth,
      height: this.clientHeight,
      fixedRows: rows.map((el) => el.offsetHeight),
      pull: pull.offsetHeight,
      gap: parseFloat(cs.rowGap) || 0,
      pad: parseFloat(cs.paddingTop) || 0,
    }, this._landscape);
    if (landscape !== this._landscape) {
      this._landscape = landscape;
      this.requestUpdate();
    }
  }

  private _applyTheme(): void {
    if (!this.isConnected) return;
    applySidebarTheme(this, this.renderRoot as ShadowRoot);
  }

  // ---------- sending ----------

  private _scopeFor(id: number): number | null {
    const store = this._store;
    if (store.mode() === "device") return store.currentDeviceId();
    return (store.commandTarget(id)?.activity_id as number | null | undefined) ?? store.currentActivityId();
  }

  private _keyEnabled(id: number): boolean {
    if (this._busy().inert) return false;
    const dock = dockSlotForKey(id);
    if (dock) return this._dockShortcut(dock) != null;
    return this._store.isEnabled(id);
  }

  /** `showFailure` replaces the red ring for a send that marks itself otherwise (a touchpad step). */
  private _control(request: Promise<void>, el?: Element | null, showFailure?: () => void): void {
    request.catch(() => {
      this._store.controlFailed();
      this._flagFailure(el ?? null, showFailure);
    });
  }

  private _send(id: number, el: Element, at?: { x: number; y: number }): void {
    const dock = dockSlotForKey(id);
    if (dock) return this._fireDockShortcut(dock, el, at);
    this._store.triggerCommandPulse();
    this._ring(el, false, at);
    this._control(this._store.sendCommand(id, this._scopeFor(id)), el);
  }

  /** A touchpad step: sent like its arrow key, marked by a wave towards the swipe's edge
   *  instead of the ring, which says "pressed here", not "one step that way". */
  private _sendStep(direction: TouchpadDirection, pad: Element): void {
    const id = TOUCHPAD_KEY[direction];
    this._store.triggerCommandPulse();
    this._wave(pad, direction);
    this._control(this._store.sendCommand(id, this._scopeFor(id)), pad, () => this._wave(pad, direction, true));
  }

  private _sendLongPress(id: number, el: Element, at?: { x: number; y: number }): void {
    this._store.triggerCommandPulse();
    this._ring(el, false, at);
    this._control(this._store.sendLongPress(id, this._scopeFor(id)), el);
  }

  /** The transmit ring: a thin accent circle expanding out of the key. On
   *  the wheel's quadrants (a quarter of the disc each) and on the sheet's
   *  wide tiles and rows it starts where the finger was, at a key's size,
   *  not from the whole quadrant or row. */
  private _ring(el: Element | null, failed = false, at?: { x: number; y: number }): void {
    const app = this.renderRoot.querySelector(".app") as HTMLElement | null;
    if (!app || !el) return;
    const base = app.getBoundingClientRect();
    const r = el.getBoundingClientRect();
    const fromPoint = el.classList.contains("dir") || el.classList.contains("touchpad") || el.closest(".sheet") != null;
    // 92px: the bare keys' press pill, so the wheel's ring matches theirs
    const d = fromPoint ? 92 : Math.max(r.width, r.height) * 1.1;
    const cx = fromPoint && at ? at.x : r.left + r.width / 2;
    const cy = fromPoint && at ? at.y : r.top + r.height / 2;
    const ring = document.createElement("div");
    ring.className = failed ? "ring err" : "ring";
    // The app's scroll offset, for a browser where it can still be scrolled
    // (overflow: clip unknown): an absolute child moves with the content.
    const left = cx - base.left + app.scrollLeft - d / 2;
    const top = cy - base.top + app.scrollTop - d / 2;
    ring.style.cssText = `left:${left}px;top:${top}px;width:${d}px;height:${d}px`;
    app.appendChild(ring);
    ring.addEventListener("animationend", () => ring.remove());
    setTimeout(() => ring.remove(), 1500);
  }

  /** The touchpad's transmit mark: an arc of the ring's stroke that leaves the pad's
   *  centre and travels towards its edge in the step's direction. One per step, so a
   *  held swipe shows its repeats; red for a refused send. */
  private _wave(pad: Element | null, direction: TouchpadDirection, failed = false): void {
    const app = this.renderRoot.querySelector(".app") as HTMLElement | null;
    if (!app || !pad) return;
    const base = app.getBoundingClientRect();
    const r = pad.getBoundingClientRect();
    const size = Math.min(r.width, r.height);
    // The arc is the top quarter of a circle half the pad's size; it starts at
    // half scale near the centre and ends at full scale just inside the rim.
    const d = size * 0.5;
    const wave = document.createElement("div");
    wave.className = failed ? "wave err" : "wave";
    wave.dataset.dir = direction;
    const left = r.left + r.width / 2 - base.left + app.scrollLeft - d / 2;
    const top = r.top + r.height / 2 - base.top + app.scrollTop - d / 2;
    wave.style.cssText = `left:${left}px;top:${top}px;width:${d}px;height:${d}px;--wave-travel:${size * 0.2}px`;
    app.appendChild(wave);
    wave.addEventListener("animationend", () => wave.remove());
    setTimeout(() => wave.remove(), 1500);
  }

  /** A refused send: a red ring on the key (or the send's own mark) and the panel's hub dot flashes red. */
  private _flagFailure(el: Element | null, showFailure?: () => void): void {
    if (showFailure) showFailure();
    else this._ring(el, true);
    this.dispatchEvent(new CustomEvent("sidebar-remote-failed", { bubbles: true, composed: true }));
    this.requestUpdate();
  }

  private _haptic(): void {
    this.dispatchEvent(new CustomEvent("haptic", { detail: "light", bubbles: true, composed: true }));
  }

  private _setPressed(el: Element, pressed: boolean): void {
    el.classList.toggle("pressed", pressed);
    const dir = (el as HTMLElement).dataset.dir;
    const wheel = this.renderRoot.querySelector(".wheel") as HTMLElement | null;
    // data-tilt drives the 3D rotation and the lighting layer's opacity; it goes on press
    // and off on release. data-light only carries the lighting angle and is never cleared:
    // the layer fades out after release, and clearing the angle with the tilt would snap
    // the light to another edge mid-fade. The next press overwrites it.
    if (dir && wheel) {
      if (pressed) {
        wheel.dataset.tilt = dir;
        wheel.dataset.light = dir;
      } else {
        delete wheel.dataset.tilt;
      }
    }
    const pill = el.closest(".pill") as HTMLElement | null;
    if (pill) {
      if (pressed) {
        const segs = [...pill.children].filter((c) => (c as HTMLElement).offsetParent !== null || getComputedStyle(c).display !== "none");
        const i = segs.indexOf(el);
        const tilt = segs.length === 1 ? "center" : segs.length === 2 ? ["left", "right"][i] : ["left", "center", "right"][i];
        pill.dataset.tilt = tilt;
        if (tilt !== "center") pill.dataset.light = tilt;
      } else {
        delete pill.dataset.tilt;
      }
    }
  }

  // ---------- state ----------

  private _busy() {
    const derived = this._store.deriveRuntimeState();
    const s = str();
    return sidebarBusyState({
      mode: derived.mode,
      isUnavailable: derived.isUnavailable || !this._hubConnected,
      activityLoading: this._store.activityLoadingActive(),
      loadPending: derived.loadPending,
      isPoweredOff: derived.isPoweredOff,
      pendingActivity: derived.selectState?.resolvedValue ?? null,
      deviceId: derived.deviceId ?? null,
      runtime: this._runtime,
      strings: {
        starting: s.sidebar.starting,
        poweringOff: s.sidebar.poweringOff,
        working: s.sidebar.working,
        appConnected: s.sidebar.appConnected,
        operations: s.sidebar.operations,
        off: s.card.poweredOff,
      },
    });
  }

  /** Open a sheet pane (or close with null); the pull handle, pickers and audits use it. */
  openSheet(pane: SheetPane | null): void {
    this._openSheet(pane);
  }

  private _openSheet(pane: SheetPane | null): void {
    if (pane === "favorites" || pane === "macros") this._lastDrawer = pane;
    const opening = pane != null && this._sheet == null;
    this._sheet = pane;
    this._dockSheetOpen = false;
    this.requestUpdate();
    if (opening) {
      // Keyboard users land on the close button; Escape closes.
      void this.updateComplete.then(() => (this.renderRoot.querySelector(".sheet:not(.dsheet) .close") as HTMLElement | null)?.focus({ preventScroll: true }));
    }
  }

  private _togglePull(): void {
    const deviceMode = this._store.mode() === "device";
    if (!deviceMode) return this._openSheet(this._lastDrawer);
    // No device picked yet: the first thing to do is pick one.
    this._openSheet(this._store.currentDeviceId() == null ? "devices" : "commands");
  }

  private _toggleNumpad(): void {
    this._numpadOpen = !this._numpadOpen;
    this.requestUpdate();
  }

  /** The hidden key groups of this hub (sidebar-prefs.ts), read once per entity. */
  private _hiddenKeys(): ShowKey[] {
    if (this._hiddenEntity !== this._entityId) {
      this._hiddenEntity = this._entityId;
      this._hidden = readHidden(this._entityId);
      // Another hub, maybe another color row: measure again once it rendered.
      this._layoutMeasured = false;
    }
    return this._hidden;
  }

  // ---------- the touchpad face (sidebar-touchpad.ts) ----------

  private readonly _onPointerChange = (): void => this._readTouchCapable();

  private _readTouchCapable(): void {
    const capable = deviceHasTouch({
      maxTouchPoints: typeof navigator !== "undefined" ? navigator.maxTouchPoints : undefined,
      anyCoarsePointer: this._coarsePointer?.matches,
    });
    if (capable === this._touchCapable) return;
    this._touchCapable = capable;
    if (!capable) {
      this._touchpad.cancel();
      this._endPad();
    }
    this.requestUpdate();
  }

  private _padEl(): HTMLElement | null {
    return this.renderRoot.querySelector(".touchpad") as HTMLElement | null;
  }

  /** The swipe's direction lights its chevron while the touch lasts; the wave marks the
   *  step. The pad does not tilt like a pressed arrow: while the wheel turns back in 3D,
   *  Chromium's hit test can miss the pad for about 100 ms, which lost a quick next swipe. */
  private _lightPadChevron(direction: string | null): void {
    const pad = this._padEl();
    if (!pad) return;
    if (direction) pad.dataset.dir = direction;
    else delete pad.dataset.dir;
  }

  private readonly _padDown = (ev: PointerEvent): void => {
    if (ev.isPrimary === false || (typeof ev.button === "number" && ev.button !== 0)) return;
    if (this._padPointer != null) return;
    // Like a disabled key: no press, no capture, when the pad can send nothing.
    if (!Object.values(TOUCHPAD_KEY).some((id) => this._keyEnabled(id))) return;
    const pad = ev.currentTarget as HTMLElement;
    ev.preventDefault();
    // Touch is captured by the target already; the mouse is captured so a
    // drag past the pad's edge still belongs to this swipe.
    try {
      pad.setPointerCapture?.(ev.pointerId);
    } catch {
      /* capture is best-effort */
    }
    this._padPointer = ev.pointerId;
    pad.classList.add("pressed");
    const rect = pad.getBoundingClientRect();
    this._touchpad.down({ x: ev.clientX, y: ev.clientY }, touchpadSwipeThreshold(Math.min(rect.width, rect.height)));
  };

  private readonly _padMove = (ev: PointerEvent): void => {
    if (ev.pointerId === this._padPointer) this._touchpad.move({ x: ev.clientX, y: ev.clientY });
  };

  private readonly _padUp = (ev: PointerEvent): void => {
    if (ev.pointerId !== this._padPointer) return;
    this._touchpad.up();
    this._endPad();
  };

  private readonly _padCancel = (ev: PointerEvent): void => {
    if (ev.pointerId !== this._padPointer) return;
    this._touchpad.cancel();
    this._endPad();
  };

  private _endPad(): void {
    this._padPointer = null;
    this._padEl()?.classList.remove("pressed");
  }

  /** Arrow keys and Enter / Space on the focused pad, for a keyboard. */
  private readonly _padKey = (ev: KeyboardEvent): void => {
    const target = TOUCHPAD_KEYBOARD[ev.key];
    if (!target) return;
    ev.preventDefault();
    const id = TOUCHPAD_KEY[target];
    if (!this._keyEnabled(id)) return;
    this._haptic();
    const pad = ev.currentTarget as HTMLElement;
    if (target === "ok") this._send(id, pad);
    else this._sendStep(target, pad);
  };

  private _pickActivity(label: string): void {
    this._openSheet(null);
    this._haptic();
    // Picked from the Activities tab while in device mode: the remote follows.
    if (this._store.mode() !== "activity") {
      this._store.setMode("activity");
      this._rememberView();
    }
    this._control(this._store.setActivity(label));
  }

  private _pickDevice(id: number): void {
    this._openSheet(null);
    // Picked from the Devices tab while in activity mode: the remote follows.
    if (this._store.mode() !== "device") this._store.setMode("device");
    this._store.setDevice(id);
    this._rememberView();
  }

  private _rememberView(): void {
    if (this._entityId) writeStored(`${VIEW_STORAGE_PREFIX}${this._entityId}`, this._store.mode());
  }

  private _toggleMode(): void {
    this._store.toggleMode();
    this._rememberView();
    this._sheet = null;
    this._dockSheetOpen = false;
    this._numpadOpen = false;
    this.requestUpdate();
  }

  private _power(): void {
    const el = this.renderRoot.querySelector(".power");
    const store = this._store;
    // Device mode: the device's power toggle. Activity mode: all off.
    this._control(store.mode() === "device" ? store.toggleDevicePower() : store.setActivity(str().card.poweredOff), el);
  }

  // ---------- dock shortcuts (sidebar-dock.ts) ----------

  private _dockScopeNow(): string | null {
    const store = this._store;
    return dockScope(store.mode(), store.currentActivityId(), store.currentDeviceId());
  }

  private _dockSlots(scope: string): DockSlots {
    if (this._dockEntity !== this._entityId) {
      this._dockEntity = this._entityId;
      this._dockTable = readDockTable(this._entityId);
    }
    return this._dockTable[scope] ?? {};
  }

  private _saveDock(scope: string, slots: DockSlots): void {
    this._dockSlots(scope);
    this._dockTable = withDockSlots(this._dockTable, scope, slots);
    writeDockTable(this._entityId, this._dockTable);
    this.requestUpdate();
  }

  /** Everything pinnable in the current scope, or null while a device's command list is still unknown. */
  private _dockItems(derived: Derived): DockItem[] | null {
    const store = this._store;
    if (derived.mode === "device") {
      const deviceId = Number(derived.deviceId);
      if (derived.deviceId == null || !Number.isFinite(deviceId)) return [];
      if (derived.keymapEntry?.status !== "ready") return null;
      return derived.keymapEntry.commands.map((command) => ({
        ref: { kind: "commands", commandId: Number(command.command_id), deviceId },
        label: command.name,
        owner: null,
        ownIcon: null,
        send: () => store.sendCommand(command.command_id, store.currentDeviceId()),
      }));
    }
    const fallbackDevice = store.currentActivityId();
    const items = (kind: "favorites" | "macros", list: unknown): DockItem[] =>
      (Array.isArray(list) ? (list as Array<Record<string, unknown>>) : []).map((raw) => {
        const model = drawerButtonModel(raw, kind, fallbackDevice);
        return {
          ref: { kind, commandId: model.commandId, deviceId: model.deviceId },
          label: model.label,
          owner: kind === "favorites" ? store.deviceNameForId(model.deviceId) : null,
          ownIcon: model.icon,
          send: () => store.sendDrawerItem(kind, model.commandId, model.deviceId, raw),
        };
      });
    return [...items("favorites", derived.favorites), ...items("macros", derived.macros)];
  }

  /** The scope's slots without pins whose item is gone from the hub; as stored while the lists are unknown. */
  private _liveDockSlots(scope: string, items: DockItem[] | null): DockSlots {
    let slots = this._dockSlots(scope);
    if (!items) return slots;
    for (const slot of DOCK_SLOTS) {
      const pin = slots[slot];
      if (pin && !items.some((it) => sameDockRef(it.ref, pin))) slots = unpinDockSlot(slots, slot);
    }
    return slots;
  }

  /** A pinned side with its live item, or null. */
  private _dockShortcut(slot: DockSlot, derived: Derived = this._store.deriveRuntimeState()): { pin: DockPin; item: DockItem; icon: string } | null {
    const scope = this._dockScopeNow();
    if (!scope) return null;
    const pin = this._dockSlots(scope)[slot];
    const item = pin ? (this._dockItems(derived) ?? []).find((it) => sameDockRef(it.ref, pin)) : undefined;
    return pin && item ? { pin, item, icon: dockIconFor(pin, item.label, item.ownIcon) } : null;
  }

  /** A list's pin: an unpinned item pins into a free side (a full dock pins
   *  nothing more); a pinned one opens its options, Unpin among them. */
  private _pinTapped(ref: DockRef, el: HTMLElement): void {
    const scope = this._dockScopeNow();
    if (!scope) return;
    // The list in front of the user is the truth here: a pin whose item is
    // gone from the hub no longer holds its side.
    const slots = this._liveDockSlots(scope, this._dockItems(this._store.deriveRuntimeState()));
    const pinned = dockSlotOf(slots, ref);
    if (pinned) return this._openDockSheet(pinned, el);
    const free = pinToFreeSlot(slots, ref);
    if (!free) return;
    this._haptic();
    this._justPinned = free.slot;
    this._saveDock(scope, free.slots);
  }

  /** A tap on a dock shortcut sends its item, like the sheet does. */
  private _fireDockShortcut(slot: DockSlot, el: Element, at?: Point): void {
    const shortcut = this._dockShortcut(slot);
    if (!shortcut) return;
    this._store.triggerCommandPulse();
    this._ring(el, false, at);
    this._control(shortcut.item.send(), el);
  }

  /** A pinned item's pin opens the shortcut's options in a drawer stacked on the sheet. */
  private _openDockSheet(slot: DockSlot, opener: HTMLElement): void {
    if (!this._dockShortcut(slot) || this._busy().inert) return;
    this._dockSheetSlot = slot;
    this._dockSheetOpener = opener;
    this._dockSheetOpen = true;
    this.requestUpdate();
    void this.updateComplete.then(() => (this.renderRoot.querySelector(".dsheet .close") as HTMLElement | null)?.focus({ preventScroll: true }));
  }

  /** Back to the sheet underneath, focus on the pin that opened the drawer. */
  private _closeDockSheet(): void {
    if (!this._dockSheetOpen) return;
    // The slot stays set so the content slides out with the drawer.
    this._dockSheetOpen = false;
    this.requestUpdate();
    const opener = this._dockSheetOpener;
    this._dockSheetOpener = null;
    void this.updateComplete.then(() => { if (opener?.isConnected) opener.focus({ preventScroll: true }); });
  }

  private _moveSlot(from: DockSlot, to: DockSlot): void {
    const scope = this._dockScopeNow();
    if (!scope || from === to) return;
    this._dockSheetSlot = to;
    // A shortcut still waiting to pop in moves with it (the two trade places).
    if (this._justPinned) this._justPinned = this._justPinned === from ? to : from;
    this._saveDock(scope, moveDockSlot(this._dockSlots(scope), from, to));
  }

  private _unpin(slot: DockSlot): void {
    const scope = this._dockScopeNow();
    if (!scope) return;
    if (this._justPinned === slot) this._justPinned = null;
    this._haptic();
    this._saveDock(scope, unpinDockSlot(this._dockSlots(scope), slot));
    this._closeDockSheet();
  }

  private _setDockIcon(slot: DockSlot, icon: string | null): void {
    const scope = this._dockScopeNow();
    if (!scope) return;
    this._saveDock(scope, setDockIcon(this._dockSlots(scope), slot, icon));
  }

  /** A shortcut's face: its icon, or the label's initials. */
  private _dockGlyph(icon: string, label: string): TemplateResult {
    return icon === DOCK_MONOGRAM
      ? html`<span class="mono">${dockMonogram(label)}</span>`
      : html`<ha-icon .icon=${icon}></ha-icon>`;
  }

  /** The pin at the end of a sheet item: pins it, or, once pinned, opens the
   *  shortcut's options. Dimmed while the dock is full. */
  private _pinButton(ref: DockRef, label: string, slots: DockSlots): TemplateResult | typeof nothing {
    if (!Number.isFinite(ref.commandId) || !Number.isFinite(ref.deviceId)) return nothing;
    const s = str();
    const pinned = dockSlotOf(slots, ref) != null;
    const blocked = !pinned && dockIsFull(slots);
    return html`<button class=${classMap({ pin: true, on: pinned, blocked })} type="button" data-press
      aria-label=${pinned ? s.sidebar.pinnedToDock(label) : s.sidebar.pinToDock(label)} aria-haspopup=${pinned ? "dialog" : nothing}
      aria-disabled=${blocked ? "true" : nothing} title=${blocked ? s.sidebar.dockFull : nothing}
      @click=${(ev: Event) => this._pinTapped(ref, ev.currentTarget as HTMLElement)}><ha-icon .icon=${pinned ? "mdi:pin" : "mdi:pin-outline"}></ha-icon></button>`;
  }

  private _renderDock(derived: Derived, deviceMode: boolean, inert: boolean): TemplateResult {
    const s = str();
    const popSlot = this._sheet == null && !this._dockSheetOpen ? this._justPinned : null;
    return html`
      <div class="dock">
        <button class="pull" type="button" aria-label=${deviceMode ? s.sidebar.pullHandleCommands : s.sidebar.pullHandle} @click=${this._togglePull}>
          <span class="grip"></span>
          <span class="knob"><ha-icon .icon=${"mdi:chevron-up"}></ha-icon></span>
        </button>
        ${DOCK_SLOTS.map((slot) => {
          const shortcut = this._dockShortcut(slot, derived);
          if (!shortcut) return nothing;
          const { item, icon } = shortcut;
          // A key to the press controller: a tap sends. Its options are on the item's pin in the sheet.
          return html`<button class=${classMap({ sc: true, [slot]: true, new: popSlot === slot })} type="button" data-key=${DOCK_KEY_IDS[slot]}
            aria-label=${item.label} title=${item.label} aria-disabled=${inert ? "true" : nothing}
            @animationend=${() => { this._justPinned = null; this.requestUpdate(); }}>${this._dockGlyph(icon, item.label)}</button>`;
        })}
      </div>
    `;
  }

  /** The dock shortcut's options: a second drawer, stacked on the sheet whose
   *  pin opened it. It always shows that pin's shortcut: Swap sides is an action
   *  that moves it (trading places with the other one), never a picker between the two. */
  private _renderDockSheet(derived: Derived): TemplateResult {
    const s = str();
    const open = this._dockSheetOpen;
    const slot = this._dockSheetSlot;
    const shortcut = slot ? this._dockShortcut(slot, derived) : null;
    const label = shortcut?.item.label ?? "";
    // The automatic icon shows as the picker's placeholder; clearing the picker returns to it.
    const automatic = shortcut ? dockIconFor({ ...shortcut.pin, icon: null }, label, shortcut.item.ownIcon) : DOCK_MONOGRAM;
    return html`
      <div class="sheet dsheet" role="dialog" aria-modal="true" aria-hidden=${open ? "false" : "true"} ?inert=${!open} aria-label=${label}>
        <div class="grip"></div>
        ${shortcut && slot
          ? html`
            <div class="phead">
              <span class="prev">${this._dockGlyph(shortcut.icon, label)}</span>
              <div class="titles">
                <span class="eyebrow">${s.sidebar.dockShortcut}</span>
                <span class="name">${label}</span>
                ${shortcut.item.owner ? html`<span class="owner">${shortcut.item.owner}</span>` : nothing}
              </div>
              <button class="close" type="button" aria-label=${s.sidebar.close} @click=${() => this._closeDockSheet()}><ha-icon .icon=${"mdi:close"}></ha-icon></button>
            </div>
            <div class="dbody">
              <ha-form
                .hass=${this._hass}
                .schema=${[{ name: "icon", selector: { icon: automatic === DOCK_MONOGRAM ? {} : { placeholder: automatic } } }]}
                .data=${{ icon: shortcut.pin.icon ?? "" }}
                .computeLabel=${() => s.sidebar.dockIcon}
                @value-changed=${(ev: CustomEvent<{ value?: Record<string, unknown> }>) => {
                  ev.stopPropagation();
                  const icon = String(ev.detail?.value?.icon ?? "").trim();
                  this._setDockIcon(slot, icon || null);
                }}
              ></ha-form>
              <div class="pfoot">
                <button class="swap" type="button" data-press aria-description=${slot === "left" ? s.sidebar.dockOnLeft : s.sidebar.dockOnRight}
                  @click=${() => this._moveSlot(slot, slot === "left" ? "right" : "left")}>
                  <span class=${classMap({ dot: true, on: slot === "left" })}></span>${s.sidebar.dockSwap}<span class=${classMap({ dot: true, on: slot === "right" })}></span>
                </button>
                <button class="unpin" type="button" data-press @click=${() => this._unpin(slot)}><ha-icon .icon=${"mdi:pin-off-outline"}></ha-icon>${s.sidebar.unpin}</button>
              </div>
            </div>`
          : nothing}
      </div>
    `;
  }

  // ---------- render ----------

  protected render(): TemplateResult {
    if (!this._entityId) {
      return html`<div class="app"><div class="remote"><div class="sp"></div><div class="notice">${str().sidebar.remoteUnavailable}</div><div class="sp"></div></div></div>`;
    }
    const store = this._store;
    const derived = store.deriveRuntimeState();
    const s = str();
    const deviceMode = derived.mode === "device";
    const busy = this._busy();
    const isX2 = derived.isX2;
    const vis = runtimeButtonVisibility({
      isX2,
      showVolume: true,
      showChannel: true,
      showMedia: true,
      showDvr: true,
    });

    // The key groups switched off in the options menu (sidebar-prefs.ts).
    const hidden = this._hiddenKeys();
    const showAbc = isX2 && !hidden.includes("abc");
    const showDvrExit = !hidden.includes("dvr_exit");
    const showColors = !hidden.includes("colors");
    // Number pad: X2, not switched off, any keypad key bound on the current page; resets on page change.
    const numpadAvailable = isX2 && !hidden.includes("numpad") && store.anyKeyBound(NUMPAD_KEY_IDS);
    const pageKey = `${derived.mode}:${deviceMode ? (derived.deviceId ?? "") : (derived.activityId ?? "")}`;
    if (!numpadAvailable || pageKey !== this._numpadPageKey) this._numpadOpen = false;
    this._numpadPageKey = pageKey;
    // The touchpad only where the device takes touch; the stored choice is kept for when it does.
    const touchFace = this._touchFace && this._touchCapable;
    // Nothing it could send (veiled, powered off, nothing bound): the pad is as
    // dead as the D-pad's keys are then, not just quiet.
    const padDead = busy.inert || [ID.UP, ID.DOWN, ID.LEFT, ID.RIGHT, ID.OK].every((id) => !this._keyEnabled(id));

    // Device mode: the device's power key (as the card). Activity mode: the
    // same disc is "all off", shown while an activity is running.
    const showPower = deviceMode
      ? powerButtonEnabled(null) && store.devicePowerConfigured()
      : store.currentActivityId() != null;
    const powerLabel = deviceMode ? s.card.powerButton : s.sidebar.allOff;
    const modeAvailable = store.deviceModeAvailable();
    const currentName = derived.isUnavailable || !this._hubConnected
      ? s.sidebar.hubUnavailable
      : deviceMode
      ? (store.deviceNameForId(derived.deviceId) ?? s.card.selectDevice)
      : derived.selectState?.resolvedValue || derived.currentLabel || s.card.poweredOff;
    const eyebrow = busy.label ?? (deviceMode ? s.card.deviceSelectLabel : s.card.activitySelectLabel);

    const off = (id: number) => !store.isEnabled(id);
    // A key with a long-press binding on this page holds instead of repeating: mark it, quietly.
    const key = (id: number, cls: Record<string, boolean>, body: TemplateResult | string, extra: Record<string, unknown> = {}) => html`
      <button
        class=${classMap({ ...cls, off: off(id) })}
        data-key=${id}
        data-dir=${(extra.dir as string | undefined) ?? nothing}
        aria-label=${s.keys[KEY_BY_ID[id]] ?? String(id)}
        aria-disabled=${off(id) ? "true" : nothing}
        type="button"
      >${body}</button>`;
    const icon = (name: string) => html`<ha-icon .icon=${name}></ha-icon>`;

    const allOff = (...ids: number[]) => ids.every(off);
    const playPause = isX2
      ? html`<div class=${classMap({ pill: true, off: allOff(ID.PLAY, ID.PAUSE) })}>${key(ID.PLAY, { seg: true }, icon("mdi:play-outline"))}${key(ID.PAUSE, { seg: true }, icon("mdi:pause"))}</div>`
      : html`<div class=${classMap({ pill: true, single: true, off: allOff(ID.PAUSE) })}>${key(ID.PAUSE, { seg: true }, icon("mdi:play-pause"))}</div>`;

    return html`
      <div class=${classMap({ app: true, landscape: this._landscape, inert: busy.inert, busy: busy.busy, pick: busy.reason === "no-device" || busy.reason === "off", "powered-off": busy.reason === "off", open: this._sheet != null, "dock-open": this._dockSheetOpen })} data-mode=${derived.mode}>
        <main class=${classMap({ remote: true, "no-colors": !showColors })} aria-busy=${busy.busy ? "true" : "false"}>
          <div class="activity">
            ${modeAvailable
              ? html`<button class="round mode" type="button" title=${s.sidebar.modeToggle} aria-label=${s.sidebar.modeToggle} @click=${this._toggleMode}>
                  ${icon(deviceMode ? "mdi:audio-video" : "mdi:play-circle-outline")}
                </button>`
              : nothing}
            <button class="text" type="button" @click=${() => this._openSheet(deviceMode ? "devices" : "activities")} aria-haspopup="dialog">
              <span class="eyebrow">${eyebrow}${busy.busy ? "…" : ""}</span>
              <span class="name"><span>${currentName}</span>${icon("mdi:chevron-down")}<span class="spin"></span></span>
            </button>
            ${showPower
              ? html`<button class=${classMap({ round: true, power: true, busy: deviceMode && store.powerBusy })} type="button" aria-label=${powerLabel} title=${powerLabel} @click=${this._power}>
                  ${icon("mdi:power")}
                </button>`
              : nothing}
            <span class="bar"></span>
          </div>

          ${derived.noActivitiesMessage ? html`<div class="notice">${derived.noActivitiesMessage}</div>` : nothing}

          <div class="sp"></div>
          <div class=${classMap({ "wheel-area": true, "has-orbit": orbitShown(isX2, hidden) })}>
            <div class=${classMap({ "wheel-wrap": true, flipped: this._numpadOpen, touch: touchFace })}>
              <div class=${classMap({ wheel: true, flipped: this._numpadOpen, touch: touchFace })}>
                <div class="face face-wheel">
                  <div class="disc"></div>
                  <div class="dirs">
                    ${key(ID.UP, { dir: true, up: true }, icon("mdi:chevron-up"), { dir: "up" })}
                    ${key(ID.LEFT, { dir: true, left: true }, icon("mdi:chevron-left"), { dir: "left" })}
                    ${key(ID.RIGHT, { dir: true, right: true }, icon("mdi:chevron-right"), { dir: "right" })}
                    ${key(ID.DOWN, { dir: true, down: true }, icon("mdi:chevron-down"), { dir: "down" })}
                  </div>
                  ${key(ID.OK, { ok: true }, "OK")}
                </div>
                <div class="face face-touch">
                  <div
                    class=${classMap({ touchpad: true, off: allOff(ID.UP, ID.DOWN, ID.LEFT, ID.RIGHT, ID.OK), dead: padDead })}
                    tabindex=${padDead ? "-1" : "0"}
                    aria-disabled=${padDead ? "true" : nothing}
                    role="application"
                    aria-roledescription=${s.sidebar.touchpad}
                    aria-label=${s.sidebar.touchpadHelp}
                    @pointerdown=${this._padDown}
                    @pointermove=${this._padMove}
                    @pointerup=${this._padUp}
                    @pointercancel=${this._padCancel}
                    @lostpointercapture=${this._padCancel}
                    @keydown=${this._padKey}
                    @contextmenu=${(ev: Event) => ev.preventDefault()}
                  >
                    <span class=${classMap({ "tp-hint": true, up: true, off: off(ID.UP) })}>${icon("mdi:chevron-up")}</span>
                    <span class=${classMap({ "tp-hint": true, down: true, off: off(ID.DOWN) })}>${icon("mdi:chevron-down")}</span>
                    <span class=${classMap({ "tp-hint": true, left: true, off: off(ID.LEFT) })}>${icon("mdi:chevron-left")}</span>
                    <span class=${classMap({ "tp-hint": true, right: true, off: off(ID.RIGHT) })}>${icon("mdi:chevron-right")}</span>
                    <span class=${classMap({ "tp-ok": true, off: off(ID.OK) })} aria-hidden="true"></span>
                  </div>
                </div>
                ${numpadAvailable
                  ? html`<div class="numpad face face-pad">
                      ${NUMPAD_ORDER.map((n, i) => html`<button class=${classMap({ off: off(n.id) })} style="--i:${i}" data-key=${n.id} type="button" aria-label=${s.keys[KEY_BY_ID[n.id]] ?? n.label}>${n.label}</button>`)}
                    </div>`
                  : nothing}
              </div>
              ${numpadAvailable
                ? html`<button class="numtoggle" type="button" aria-label=${s.sidebar.numberPad} aria-pressed=${this._numpadOpen ? "true" : "false"} @click=${this._toggleNumpad}>${icon("mdi:dialpad")}</button>`
                : nothing}
              ${vis.dvr && showDvrExit ? key(ID.DVR, { orbit: true, dvr: true }, "DVR") : nothing}
              ${vis.exit && showDvrExit ? key(ID.EXIT, { orbit: true, exit: true }, "EXIT") : nothing}
              ${showAbc ? key(ID.A, { orbit: true, abc: true, a: true }, "A") : nothing}
              ${showAbc ? key(ID.B, { orbit: true, abc: true, b: true }, "B") : nothing}
              ${showAbc ? key(ID.C, { orbit: true, abc: true, c: true }, "C") : nothing}
            </div>
          </div>
          <div class="sp"></div>

          <div class="bare nav">
            ${key(ID.BACK, { seg: true }, icon("mdi:arrow-u-left-top"))}
            ${key(ID.HOME, { seg: true }, icon("mdi:home-outline"))}
            ${key(ID.MENU, { seg: true }, icon("mdi:menu"))}
          </div>

          <div class="bare media">
            ${key(ID.REW, { seg: true }, icon("mdi:rewind-outline"))}
            ${playPause}
            ${key(ID.FWD, { seg: true }, icon("mdi:fast-forward-outline"))}
          </div>


          <div class="rockers">
            <div class=${classMap({ pill: true, vol: true, off: allOff(ID.VOL_DOWN, ID.MUTE, ID.VOL_UP) })}>
              ${key(ID.VOL_DOWN, { seg: true }, "−")}
              ${key(ID.MUTE, { seg: true, lbl: true }, html`${icon("mdi:volume-mute")}<small>VOL</small>`)}
              ${key(ID.VOL_UP, { seg: true }, "+")}
            </div>
            <div class=${classMap({ pill: true, ch: true, off: vis.guide ? allOff(ID.CH_DOWN, ID.GUIDE, ID.CH_UP) : allOff(ID.CH_DOWN, ID.CH_UP) })}>
              ${key(ID.CH_DOWN, { seg: true }, "−")}
              ${vis.guide
                ? key(ID.GUIDE, { seg: true, lbl: true }, html`${icon("mdi:television-guide")}<small>CH</small>`)
                : html`<div class="seg lbl deco" aria-hidden="true">${icon("mdi:television-guide")}<small>CH</small></div>`}
              ${key(ID.CH_UP, { seg: true }, "+")}
            </div>
          </div>

          ${showColors
            ? html`<div class="colors">
                ${key(ID.RED, { red: true }, "")}${key(ID.GREEN, { green: true }, "")}${key(ID.YELLOW, { yellow: true }, "")}${key(ID.BLUE, { blue: true }, "")}
              </div>`
            : nothing}

          <div class="sp"></div>
        </main>

        ${this._renderDock(derived, deviceMode, busy.inert)}

        <div class="scrim" @click=${() => this._openSheet(null)}></div>
        ${this._renderSheet(derived, deviceMode)}
        <div class="scrim dscrim" @click=${() => this._closeDockSheet()}></div>
        ${this._renderDockSheet(derived)}
      </div>
    `;
  }

  private _renderSheet(derived: ReturnType<RemoteCardStore["deriveRuntimeState"]>, deviceMode: boolean): TemplateResult {
    const s = str();
    const pane = this._sheet;
    // The selector sheet is an Activities | Devices picker (Activities alone
    // when device mode is unavailable); the pull handle's sheet is Favorites |
    // Macros in activity mode and the headed Commands list in device mode.
    const picker = pane === "activities" || pane === "devices";
    const headed = pane === "commands" || (picker && !this._store.deviceModeAvailable());
    const tabs: Array<{ pane: SheetPane; icon: string; label: string }> = picker
      ? [{ pane: "activities", icon: "mdi:movie-open-outline", label: s.sidebar.activities }, { pane: "devices", icon: "mdi:audio-video", label: s.sidebar.devices }]
      : [{ pane: "favorites", icon: "mdi:star-outline", label: s.card.favoritesTab }, { pane: "macros", icon: "mdi:playlist-play", label: s.card.macrosTab }];
    const icon = (name: string) => html`<ha-icon .icon=${name}></ha-icon>`;
    const close = html`<button class="close" type="button" aria-label=${s.sidebar.close} @click=${() => this._openSheet(null)}>${icon("mdi:close")}</button>`;
    const title = pane === "devices" ? s.sidebar.devices : pane === "commands" ? s.card.commandsTab
      : pane === "favorites" ? s.card.favoritesTab : pane === "macros" ? s.card.macrosTab : s.sidebar.activities;
    const eyebrow = pane === "commands" ? (this._store.deviceNameForId(derived.deviceId) ?? "") : "";
    return html`
      <div class="sheet" role="dialog" aria-modal="true" aria-hidden=${pane ? "false" : "true"} ?inert=${this._dockSheetOpen} aria-label=${title}>
        <div class="grip"></div>
        ${headed
          ? html`<div class="phead"><div class="titles">${eyebrow ? html`<span class="eyebrow">${eyebrow}</span>` : nothing}<span>${title}</span></div>${close}</div>`
          : html`<div class="segs"><div class="ctl" role="tablist">
              ${tabs.map((tab) => html`<button class=${classMap({ s: true, active: pane === tab.pane })} role="tab" aria-selected=${pane === tab.pane ? "true" : "false"} type="button" @click=${() => this._openSheet(tab.pane)}>${icon(tab.icon)}${tab.label}</button>`)}
            </div>${close}</div>`}
        ${pane === "commands"
          ? html`<label class="filter">${icon("mdi:magnify")}<input type="search" .value=${derived.commandFilter} placeholder=${s.card.filterCommands} @input=${(ev: Event) => this._store.setCommandFilter((ev.target as HTMLInputElement).value)} /></label>`
          : nothing}
        <div class="body">${pane ? this._renderPane(pane, derived, deviceMode) : nothing}</div>
      </div>
    `;
  }

  private _renderPane(pane: SheetPane, derived: ReturnType<RemoteCardStore["deriveRuntimeState"]>, deviceMode: boolean): TemplateResult {
    const s = str();
    const store = this._store;
    const icon = (name: string) => html`<ha-icon .icon=${name}></ha-icon>`;
    const devices = store.devices();
    const classOf = (deviceId: number) => deviceClassIcon(devices.find((d) => d.id === deviceId)?.device_class);
    const fallbackDevice = store.currentActivityId();
    const scope = this._dockScopeNow();
    const slots = scope ? this._liveDockSlots(scope, this._dockItems(derived)) : {};
    // Only the current scope pins: the pin goes on items of the activity or device on screen.
    const pin = (ref: DockRef, label: string) => (scope ? this._pinButton(ref, label, slots) : nothing);

    if (pane === "favorites") {
      const favorites = (derived.favorites as Array<Record<string, unknown>>).map((raw) => ({ raw, model: drawerButtonModel(raw, "favorites", fallbackDevice) }));
      const custom = (derived.customFavorites as Array<Record<string, unknown>>).map((raw) => ({ raw, model: customFavoriteButtonModel(raw, fallbackDevice) }));
      if (!favorites.length && !custom.length) return html`<div class="empty">${s.card.noFavorites}</div>`;
      // Hub order, as the physical remote shows them: one per row on a phone, never more than two.
      return html`<div class="grid">
        ${favorites.map(({ raw, model }) => html`<div class="item">
          <button class="tile" type="button" data-press @click=${(ev: Event) => this._drawerItem("favorites", model, raw, ev.currentTarget as Element, clickPoint(ev))}>
            <span class="ic">${icon(model.icon ?? classOf(model.deviceId))}</span>
            <span class="t"><b>${model.label}</b><small>${store.deviceNameForId(model.deviceId) ?? ""}</small></span>
          </button>
          ${pin({ kind: "favorites", commandId: model.commandId, deviceId: model.deviceId }, model.label)}
        </div>`)}
        ${custom.map(({ model }) => html`
          <button class="tile" type="button" data-press @click=${(ev: Event) => this._customFavorite(model, ev.currentTarget as Element, clickPoint(ev))}>
            <span class="ic">${icon(model.icon ?? classOf(model.deviceId))}</span>
            <span class="t"><b>${model.label}</b><small>${store.deviceNameForId(model.deviceId) ?? ""}</small></span>
          </button>`)}
      </div>`;
    }
    if (pane === "macros") {
      const macros = (derived.macros as Array<Record<string, unknown>>).map((raw) => ({ raw, model: drawerButtonModel(raw, "macros", fallbackDevice) }));
      if (!macros.length) return html`<div class="empty">${s.card.noMacros}</div>`;
      return html`<div class="list">
        ${macros.map(({ raw, model }) => html`<div class="item">
          <button class="lrow" type="button" data-press @click=${(ev: Event) => this._drawerItem("macros", model, raw, ev.currentTarget as Element, clickPoint(ev))}>
            <ha-icon class="li" .icon=${model.icon ?? "mdi:playlist-play"}></ha-icon>
            <span class="t"><b>${model.label}</b></span>
          </button>
          ${pin({ kind: "macros", commandId: model.commandId, deviceId: model.deviceId }, model.label)}
        </div>`)}
      </div>`;
    }
    if (pane === "commands") {
      const commands = derived.commands;
      const deviceIcon = classOf(derived.deviceId ?? -1);
      if (!commands.length) return html`<div class="empty">${derived.keymapLoading ? s.sidebar.working : s.card.noCommands}</div>`;
      const deviceId = Number(derived.deviceId);
      return html`<div class="list">
        ${commands.map((command) => html`<div class="item">
          <button class="lrow" type="button" data-press @click=${(ev: Event) => this._command(command.command_id, ev.currentTarget as Element, clickPoint(ev))}>
            <ha-icon class="li" .icon=${deviceIcon}></ha-icon>
            <span class="t"><b>${command.name}</b></span>
          </button>
          ${pin({ kind: "commands", commandId: Number(command.command_id), deviceId }, command.name)}
        </div>`)}
      </div>`;
    }
    // The hub's own icon on its tile once the record is cached (in its X2
    // color); the class glyph otherwise. The current row keeps its tint.
    const hubVersion = store.hubVersion();
    if (pane === "devices") {
      return html`<div class="rows">
        ${devices.map((device) => {
          const tile = entityTile(hubVersion, device.icon, device.color_id, device.device_class);
          return html`
          <button class=${classMap({ row: true, current: deviceMode && device.id === derived.deviceId })} type="button" data-press @click=${() => this._pickDevice(device.id)}>
            ${tile
              ? renderEntityTile(tile, { badge: entityTileBadge(device.device_class) })
              : html`<span class="ic">${isMatterClass(device.device_class) ? renderMatterGlyph() : icon(deviceClassIcon(device.device_class))}</span>`}
            <span class="name">${device.name}</span>
            <span class="st"></span>
          </button>`;
        })}
      </div>`;
    }
    // activities (all off is the power disc beside the selector)
    const currentId = store.currentActivityId();
    return html`<div class="rows">
      ${derived.activities.map((activity) => {
        const tile = entityTile(hubVersion, activity.icon, activity.color_id);
        return html`
        <button class=${classMap({ row: true, current: activity.id === currentId })} type="button" data-press @click=${() => this._pickActivity(activity.name)}>
          ${tile ? renderEntityTile(tile) : html`<span class="ic">${icon("mdi:movie-open-outline")}</span>`}
          <span class="name">${activity.name}</span>
          <span class="st"></span>
        </button>`;
      })}
    </div>`;
  }

  private _drawerItem(itemType: "favorites" | "macros", model: ReturnType<typeof drawerButtonModel>, raw: Record<string, unknown>, el: Element, at?: { x: number; y: number }): void {
    this._haptic();
    this._store.triggerCommandPulse();
    this._ring(el, false, at);
    this._control(this._store.sendDrawerItem(itemType, model.commandId, model.deviceId, raw), el);
  }

  private _customFavorite(model: ReturnType<typeof customFavoriteButtonModel>, el: Element, at?: { x: number; y: number }): void {
    this._haptic();
    this._store.triggerCommandPulse();
    this._ring(el, false, at);
    this._control(this._store.sendCustomFavoriteCommand(model.commandId, model.deviceId), el);
  }

  private _command(commandId: number, el: Element, at?: { x: number; y: number }): void {
    this._haptic();
    this._store.triggerCommandPulse();
    this._ring(el, false, at);
    this._control(this._store.sendCommand(commandId, this._store.currentDeviceId()), el);
  }
}
