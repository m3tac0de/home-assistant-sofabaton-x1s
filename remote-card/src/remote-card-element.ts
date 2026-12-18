// Lit card element for the Sofabaton Virtual Remote. State and actions live
// in RemoteCardStore, the assist/MQTT subsystem in AutomationAssistController;
// sections render the tree while this element keeps the imperative edges:
// per-card theming vars, group radius probing, drawer direction measuring,
// layering z-indexes, and the layout-change crossfade.

import { LitElement, html, nothing, css, unsafeCSS, type PropertyValues } from "lit";
import { repeat } from "lit/directives/repeat.js";
import { createRef, ref, type Ref } from "lit/directives/ref.js";
import {
  SHORTCUT_SLOTS,
  deviceShortcutsFromConfig,
  favoriteDeviceNamesEnabled,
  favoritesButtonEnabled,
  macrosButtonEnabled,
  mfAsRows,
  NUMPAD_KEY_IDS,
  numpadEnabled,
  touchpadEnabled,
  mfRowVisibleRows,
  normalizedGroupOrder,
  keyStyleFromConfig,
  powerButtonEnabled,
  shortcutsRowEnabled,
  tintedPanelsFromConfig,
} from "./remote-card-layout";
import { ensureHaElements } from "./remote-card-compat";
import {
  remoteCardDirection,
  remoteCardLanguage,
  setRemoteCardLanguage,
  str,
} from "./remote-card-strings";
import { REMOTE_CARD_CSS } from "./remote-card-styles";
import { rgbToCss } from "./remote-card-ui-helpers";
import { runtimeButtonVisibility } from "./remote-card-runtime-display";
import { drawerVisibilityState } from "./remote-card-drawer-display";
import { longPressEnabledForKey } from "./remote-card-long-press";
import {
  DRAWER_DIRECTION_RESET_MS,
  commandsOverlayMaxHeight,
  drawerDesiredHeight,
  drawerDirection,
  HOLD_REPEAT_EVENT_TYPE,
  LONG_PRESS_EVENT_TYPE,
  holdRepeatIndexOf,
  isLongPressEvent,
  layeringZIndexes,
} from "./remote-card-gestures";
import {
  COARSE_POINTER_QUERY,
  TouchpadGesture,
  deviceHasTouch,
  readTouchpadFace,
  touchpadSwipeThreshold,
  writeTouchpadFace,
  type TouchpadDirection,
  type TouchpadPoint,
  type TouchpadTarget,
} from "./sidebar/sidebar-touchpad";
import { RemoteCardStore } from "./state/remote-card-store";
import { AutomationAssistController } from "./state/automation-assist-controller";
import { EDITOR } from "./remote-card-shared";
import type { RemoteBackend } from "./backend/remote-backend";
import type { HassLike, RemoteCardConfig } from "./remote-card-types";
import { renderActivityRow } from "./sections/activity-row";
import {
  renderAbc,
  renderColors,
  renderDpad,
  dpadKeySpec,
  renderMedia,
  renderMid,
  renderNavRow,
  renderShortcutsRow,
  keyAccessibleLabel,
  type KeyGroupsParams,
  type KeySpec,
  type ShortcutsRowSlot,
} from "./sections/key-groups";
import {
  renderCommandsDrawer,
  renderCommandsItems,
  renderDrawerItems,
  renderFavoritesItems,
  renderInlineDrawerRow,
  renderMacroFavorites,
  renderPowerRow,
  type CommandsFilterParams,
  type MacroFavoritesParams,
  type PowerKeyParams,
} from "./sections/macro-favorites";
import { renderAssistModal, renderAssistRow } from "./sections/assist";

/** "#rgb" / "#rrggbb" -> "r,g,b" (HA's hex2rgb for --rgb-* companions). */
function hexToRgbTriplet(value: string): string | null {
  const hex = value.trim().slice(1);
  const full = hex.length === 3 ? hex.split("").map((c) => c + c).join("") : hex;
  if (!/^[0-9a-fA-F]{6}$/.test(full)) return null;
  return [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16)).join(",");
}

export class SofabatonRemoteCard extends LitElement {
  static styles = [
    unsafeCSS(REMOTE_CARD_CSS),
    // The legacy wrappers were plain divs; custom-element hosts default to
    // inline, so pin the block display the layout expects.
    css`
      sb-key-button {
        display: block;
      }
    `,
  ];

  private readonly _store: RemoteCardStore;
  private readonly _assist: AutomationAssistController;

  private _haElementsReady = false;
  private _editMode = false;

  // Imperative-edge state (mirrors the legacy fields)
  private _drawerUp = false;
  // Number pad face behind the D-pad (docs/internal/numpad-plan.md §2.4):
  // transient, never saved; reset on any page change or when the gate
  // stops passing.
  private _numpadOpen = false;
  private _numpadPageKey: string | null = null;
  private _drawerResetTimer: ReturnType<typeof setTimeout> | null = null;
  private _drawerContentResetTimer: ReturnType<typeof setTimeout> | null = null;
  private _closingDrawer: "macros" | "favorites" | "commands" | null = null;
  private _drawerMeasureSignature: string | null = null;
  private _drawerMeasurePending = false;
  private _appliedThemeVars: string[] = [];
  private _appliedThemeKey: string | null = null;
  private _lastGroupRadius: string | null = null;
  private _appliedSizingKey: string | null = null;
  private _lastLayeringKey: string | null = null;
  private _lastLayeringTargets: [HTMLElement | null, HTMLElement | null] = [null, null];
  private _layoutSignatureCache: string | null = null;
  private _layoutOverlayEl: HTMLElement | null = null;
  private _lastLayoutSignature: string | null = null;
  private _keymapLoading = false;

  // Activity select dedupe (legacy handleActivitySelect closure state)
  private _lastSelectedActivityValue: string | null = null;
  private _lastSelectedActivityAt = 0;

  private _onOutsidePointerDown: ((e: Event) => void) | null = null;
  private _onResize: (() => void) | null = null;
  private _onPreviewActivity: ((event: Event) => void) | null = null;

  private readonly _cardRef: Ref<HTMLElement> = createRef();
  private readonly _wrapRef: Ref<HTMLElement> = createRef();
  private readonly _layoutContainerRef: Ref<HTMLElement> = createRef();
  private readonly _activityRowRef: Ref<HTMLElement> = createRef();
  private readonly _loadIndicatorRef: Ref<HTMLElement> = createRef();
  private readonly _mfContainerRef: Ref<HTMLElement> = createRef();
  private readonly _dpadRef: Ref<HTMLElement> = createRef();
  // The D-pad's touchpad face (sidebar/sidebar-touchpad.ts): the face this
  // browser chose (shared with the sidebar remote), whether the device takes
  // touch (the toggle is only offered then), and the gesture in progress.
  private _touchFace = readTouchpadFace();
  private _touchCapable = true;
  private _coarsePointer: MediaQueryList | null = null;
  private readonly _padRef: Ref<HTMLElement> = createRef();
  private _padPointer: number | null = null;
  /** The key gate the D-pad was last rendered with, for the gesture's sends. */
  private _padKeyGate: { disableAll: boolean; editMode: boolean } = { disableAll: true, editMode: false };
  private readonly _touchpad = new TouchpadGesture({
    canSend: (target) => this._padCanSend(target),
    hasOkLongPress: () => this._longPressForSpec(dpadKeySpec("ok")),
    onDirection: (direction, _at, index) => this._padStep(direction, index),
    onOk: (at) => this._padTap(at),
    onOkLongPress: () => this._onKeyPress(dpadKeySpec("ok"), new CustomEvent(LONG_PRESS_EVENT_TYPE)),
    onActiveDirection: (direction) => {
      const pad = this._padRef.value;
      if (!pad) return;
      if (direction) pad.dataset.dir = direction;
      else delete pad.dataset.dir;
    },
    haptic: () => this._fireEvent("haptic", "light"),
    repeats: (direction) => longPressEnabledForKey(this._store.config, direction),
  });
  private readonly _macrosOverlayRef: Ref<HTMLElement> = createRef();
  private readonly _favoritesOverlayRef: Ref<HTMLElement> = createRef();
  private readonly _commandsOverlayRef: Ref<HTMLElement> = createRef();
  private readonly _macroFavoritesRowRef: Ref<HTMLElement> = createRef();

  constructor() {
    super();
    this._store = new RemoteCardStore(
      () => this.requestUpdate(),
      {
        fireEvent: (type, detail) => this._fireEvent(type, detail),
        onHubQueueDrained: () => {
          this._assist.syncMqtt();
          this.requestUpdate();
        },
        onCommandPulseChange: () => this._syncLoadIndicator(),
      },
    );
    this._assist = new AutomationAssistController({
      getHass: () => this._store.hass,
      assistEnabled: () => this._store.automationAssistEnabled(),
      entityId: () => String(this._store.config?.entity ?? ""),
      isEditMode: () => this._editMode,
      isX2: () => this._store.isX2(),
      isHubIntegration: () => this._store.isHubIntegration(),
      hubMacAttribute: () =>
        (this._store.remoteState()?.attributes as Record<string, unknown> | undefined)
          ?.hub_mac,
      hubQueueIdle: () => this._store.hubQueueIdle(),
      requestHubBasicData: () => this._store.hubRequestBasicData(),
      activities: () => this._store.activities(),
      activityNameForId: (id) => this._store.activityNameForId(id),
      currentActivityId: () => this._store.currentActivityId(),
      currentActivityLabel: () => this._store.currentActivityLabel(),
      resolveCommandDeviceId: (commandId, deviceId) =>
        this._store.resolveCommandDeviceId(commandId, deviceId),
      callService: (domain, service, data) =>
        this._store.callService(domain, service, data),
      onChange: () => this.requestUpdate(),
    });

    void ensureHaElements().then(() => {
      this._haElementsReady = true;
      this.requestUpdate();
    });
  }

  // ---------- HA card API ----------

  setConfig(config: RemoteCardConfig): void {
    this._store.setConfig(config);
    this._assist.resetActivityBaseline();
    this._drawerUp = false;
    if (this._drawerResetTimer) clearTimeout(this._drawerResetTimer);
    if (this._drawerContentResetTimer) clearTimeout(this._drawerContentResetTimer);
    this._closingDrawer = null;
    this._drawerMeasureSignature = null;
    this._drawerMeasurePending = false;
  }

  set hass(hass: HassLike) {
    const language =
      (hass as { locale?: { language?: string }; language?: string })?.locale
        ?.language ?? (hass as { language?: string })?.language;
    this.setLanguage(language);
    this._store.setHass(hass);
  }

  /** Switch the card's language (HA: from hass.locale; the web remote: from the page). */
  setLanguage(language: string | undefined): void {
    const languageChanged = setRemoteCardLanguage(language);
    this.lang = remoteCardLanguage();
    this.dir = remoteCardDirection();
    if (languageChanged) this.requestUpdate();
  }

  /**
   * Install any RemoteBackend (docs/internal/web-remote-plan.md): the web
   * remote's server adapter. HA dashboards never call this; they set hass.
   */
  setBackend(backend: RemoteBackend | null): void {
    this._store.setBackend(backend);
  }

  get hass(): HassLike | null {
    return this._store.hass;
  }

  set editMode(value: boolean) {
    this._editMode = !!value;
    this._store.setEditMode(this._editMode);
    if (this._editMode && this._assist.active) {
      this._assist.setActive(false);
    }
  }

  get editMode(): boolean {
    return this._editMode;
  }

  getCardSize(): number {
    return 12;
  }

  static getConfigElement(): HTMLElement {
    return document.createElement(EDITOR);
  }

  static getStubConfig(): RemoteCardConfig {
    // Minimal on purpose: absent keys mean their defaults everywhere, so the
    // YAML a fresh card starts with is just the entity. setConfig() layers
    // the runtime defaults (normalizeRemoteCardConfig) either way.
    return { entity: "" };
  }

  // ---------- lifecycle ----------

  connectedCallback(): void {
    super.connectedCallback();
    this._store.connected();
    this._installOutsideCloseHandler();
    // A touchscreen can come and go; the media query tells, maxTouchPoints is read again with it.
    this._coarsePointer = typeof window.matchMedia === "function" ? window.matchMedia(COARSE_POINTER_QUERY) : null;
    this._coarsePointer?.addEventListener?.("change", this._onPointerChange);
    this._readTouchCapable();

    if (!this._onResize) {
      this._onResize = () => {
        if (!this._store.activeDrawer) return;
        this._updateDrawerDirection();
        this._syncLayering();
      };
    }
    window.addEventListener("resize", this._onResize, { passive: true });

    if (!this._onPreviewActivity) {
      this._onPreviewActivity = (event: Event) => {
        const detail = (event as CustomEvent<{ entity?: string; previewActivity?: string }>)
          ?.detail || {};
        const entity = this._store.config?.entity;
        if (detail.entity && entity && detail.entity !== entity) return;
        this._store.setPreviewActivity(detail.previewActivity ?? "");
        if (this._editMode) {
          this.requestUpdate();
        }
      };
    }
    window.addEventListener("sofabaton-preview-activity", this._onPreviewActivity);
  }

  disconnectedCallback(): void {
    super.disconnectedCallback();
    this._removeOutsideCloseHandler();
    this._coarsePointer?.removeEventListener?.("change", this._onPointerChange);
    this._coarsePointer = null;
    this._touchpad.cancel();
    this._padPointer = null;
    if (this._onResize) {
      window.removeEventListener("resize", this._onResize);
      this._onResize = null;
    }
    if (this._onPreviewActivity) {
      window.removeEventListener("sofabaton-preview-activity", this._onPreviewActivity);
    }
    if (this._drawerResetTimer) clearTimeout(this._drawerResetTimer);
    if (this._drawerContentResetTimer) clearTimeout(this._drawerContentResetTimer);
    this._store.disconnected();
    this._assist.disconnected();
  }

  private _fireEvent(type: string, detail: unknown = {}): void {
    this.dispatchEvent(
      new CustomEvent(type, { detail, bubbles: true, composed: true }),
    );
  }

  // ---------- outside close (drawers + activity menu) ----------

  private _installOutsideCloseHandler(): void {
    if (this._onOutsidePointerDown) return;

    this._onOutsidePointerDown = (e: Event) => {
      const path = typeof e.composedPath === "function" ? e.composedPath() : [];

      if (this._store.activeDrawer) {
        const clickedInOverlay =
          (this._macrosOverlayRef.value && path.includes(this._macrosOverlayRef.value)) ||
          (this._favoritesOverlayRef.value && path.includes(this._favoritesOverlayRef.value)) ||
          (this._commandsOverlayRef.value && path.includes(this._commandsOverlayRef.value));
        const clickedInToggleRow =
          this._macroFavoritesRowRef.value && path.includes(this._macroFavoritesRowRef.value);

        if (!(clickedInOverlay || clickedInToggleRow)) {
          this._setActiveDrawer(null);
        }
      }

      if (this._numpadOpen) {
        const dpad = this._dpadRef.value;
        if (!(dpad && path.includes(dpad))) {
          // The tap is not swallowed: like the drawers, tapping Volume while
          // the pad is open both closes it and sends volume.
          this._numpadOpen = false;
          this.requestUpdate();
        }
      }

      if (this._store.activityMenuOpen) {
        const clickedInActivity =
          this._activityRowRef.value && path.includes(this._activityRowRef.value);
        if (!clickedInActivity) {
          this._store.activityMenuOpen = false;
          this._syncLayering();
        }
      }
    };

    document.addEventListener("pointerdown", this._onOutsidePointerDown, true);
  }

  private _removeOutsideCloseHandler(): void {
    if (!this._onOutsidePointerDown) return;
    document.removeEventListener("pointerdown", this._onOutsidePointerDown, true);
    this._onOutsidePointerDown = null;
  }

  // ---------- drawers ----------

  private _toggleDrawer(type: "macros" | "favorites" | "commands"): void {
    this._setActiveDrawer(this._store.activeDrawer === type ? null : type);
  }

  private _retainClosingDrawer(type: "macros" | "favorites" | "commands"): void {
    this._closingDrawer = type;
    if (this._drawerContentResetTimer) clearTimeout(this._drawerContentResetTimer);
    this._drawerContentResetTimer = setTimeout(() => {
      if (this._closingDrawer !== type) return;
      this._closingDrawer = null;
      this._drawerContentResetTimer = null;
      this.requestUpdate();
    }, DRAWER_DIRECTION_RESET_MS);
  }

  private _setActiveDrawer(type: "macros" | "favorites" | "commands" | null): void {
    const previous = this._store.activeDrawer;
    if (previous === type) return;

    if (previous) this._retainClosingDrawer(previous);
    if (type && this._closingDrawer === type) {
      this._closingDrawer = null;
      if (this._drawerContentResetTimer) clearTimeout(this._drawerContentResetTimer);
      this._drawerContentResetTimer = null;
    }

    this._store.activeDrawer = type;
    this._drawerMeasurePending = Boolean(type);
    if (!type) this._scheduleDrawerDirectionReset();
    this._syncLayering();
    this.requestUpdate();
  }

  private _updateDrawerDirection(): void {
    if (!this._store.activeDrawer) return;
    const row = this._macroFavoritesRowRef.value;
    const isCommands = this._store.activeDrawer === "commands";
    const overlay = isCommands
      ? this._commandsOverlayRef.value
      : this._store.activeDrawer === "favorites"
        ? this._favoritesOverlayRef.value
        : this._macrosOverlayRef.value;
    if (!row || !overlay) return;

    const rowRect = row.getBoundingClientRect();
    const cardRect =
      this._cardRef.value &&
      typeof this._cardRef.value.getBoundingClientRect === "function"
        ? this._cardRef.value.getBoundingClientRect()
        : null;

    const nextUp =
      drawerDirection({
        // The commands drawer ignores the 350px cap and takes what the
        // viewport gives it (device-mode-plan.md §4.2).
        desired: drawerDesiredHeight(
          overlay.scrollHeight || 0,
          isCommands ? window.innerHeight : undefined,
        ),
        rowTop: rowRect.top,
        rowBottom: rowRect.bottom,
        cardTop: cardRect?.top ?? null,
        cardBottom: cardRect?.bottom ?? null,
        viewportHeight: window.innerHeight,
      }) === "up";

    if (isCommands) {
      overlay.style.maxHeight = `${commandsOverlayMaxHeight({
        up: nextUp,
        rowTop: rowRect.top,
        rowBottom: rowRect.bottom,
        cardTop: cardRect?.top ?? null,
        cardBottom: cardRect?.bottom ?? null,
        viewportHeight: window.innerHeight,
      })}px`;
    }

    if (nextUp !== this._drawerUp) {
      this._drawerUp = nextUp;
      this.requestUpdate();
    }
  }

  private _scheduleDrawerDirectionReset(): void {
    // Keep the current direction class during the close transition so the
    // drawer collapses in the same direction it opened.
    if (this._drawerResetTimer) clearTimeout(this._drawerResetTimer);
    this._drawerResetTimer = setTimeout(() => {
      if (this._store.activeDrawer) return;
      if (this._drawerUp) {
        this._drawerUp = false;
        this.requestUpdate();
      }
    }, DRAWER_DIRECTION_RESET_MS);
  }

  private _syncLayering(): void {
    const activityRow = this._activityRowRef.value;
    let mfContainer = this._mfContainerRef.value;
    if (!activityRow || !mfContainer) return;

    // Device mode wraps the container in .commands-row (the power key's
    // row grid), which is the positioned ancestor and stacking context;
    // a z-index on the now-static container inside it is inert, so the
    // raise must land on the wrapper or an open drawer stays underneath
    // the selector whenever its group is ordered above the activity row.
    mfContainer =
      (mfContainer.closest(".commands-row") as HTMLElement | null) ?? mfContainer;

    const key = `${this._store.activityMenuOpen ? 1 : 0}:${this._store.activeDrawer || ""}`;
    const targets: [HTMLElement | null, HTMLElement | null] = [activityRow, mfContainer];
    if (
      this._lastLayeringKey === key &&
      this._lastLayeringTargets[0] === targets[0] &&
      this._lastLayeringTargets[1] === targets[1]
    ) {
      return;
    }

    const z = layeringZIndexes(
      Boolean(this._store.activityMenuOpen),
      Boolean(this._store.activeDrawer),
    );
    activityRow.style.zIndex = z.activity;
    mfContainer.style.zIndex = z.drawer;
    this._lastLayeringKey = key;
    this._lastLayeringTargets = targets;
  }

  // ---------- activity select ----------

  private _handleActivitySelect(ev: Event): void {
    if (this._editMode) return;
    const select = ev.target as HTMLElement & { value?: string };
    const value =
      (ev as CustomEvent<{ value?: string }>)?.detail?.value ?? select?.value;
    if (value == null) return;

    const now = Date.now();
    if (
      String(value) === this._lastSelectedActivityValue &&
      now - this._lastSelectedActivityAt < 250
    ) {
      return;
    }
    this._lastSelectedActivityValue = String(value);
    this._lastSelectedActivityAt = now;
    this._fireEvent("haptic", "light");
    this._control(this._store.setActivity(value));
  }

  /** Run a control request: a refusal ends any activity wait instead of
   *  escaping as an unhandled rejection (CR-F4a-7). */
  /** `onFail` adds a send's own failure mark (a touchpad step's red wave). */
  private _control(request: Promise<void>, onFail?: () => void): void {
    request.catch(() => {
      this._store.controlFailed();
      onFail?.();
    });
  }

  // ---------- the D-pad's touchpad face ----------

  private readonly _onPointerChange = (): void => this._readTouchCapable();

  private _readTouchCapable(): void {
    const capable = deviceHasTouch({
      maxTouchPoints: typeof navigator !== "undefined" ? navigator.maxTouchPoints : undefined,
      anyCoarsePointer: this._coarsePointer?.matches,
    });
    if (capable === this._touchCapable) return;
    // No cancel here: the render cancels a gesture when the face goes away,
    // and a configured touchpad (the D-pad off) stays.
    this._touchCapable = capable;
    this.requestUpdate();
  }

  private _toggleTouchFace(): void {
    this._touchFace = !this._touchFace;
    writeTouchpadFace(this._touchFace);
    this._touchpad.cancel();
    this._numpadOpen = false;
    this._fireEvent("haptic", "light");
    this.requestUpdate();
  }

  /** The same gate as the D-pad's keys (renderKey). */
  private _padCanSend(target: TouchpadTarget): boolean {
    const { disableAll, editMode } = this._padKeyGate;
    return !disableAll && (editMode || this._store.isEnabled(dpadKeySpec(target).id));
  }

  /** A swipe step (index 0) or one of its repeats, sent as the arrow key would be. A
   *  repeat goes out as index + 1: Key capture records index 0 and 1, and the swipe
   *  itself is the press, so its first repeat must not record a second one. */
  private _padStep(direction: TouchpadDirection, index: number): void {
    const ev = index > 0 ? new CustomEvent(HOLD_REPEAT_EVENT_TYPE, { detail: index + 1 }) : undefined;
    this._padWave(direction);
    this._onKeyPress(dpadKeySpec(direction), ev, () => this._padWave(direction, true));
  }

  private _padTap(at: TouchpadPoint): void {
    this._padRing(at);
    this._onKeyPress(dpadKeySpec("ok"));
  }

  /** A step's mark: an arc that leaves the pad's centre towards the swipe's edge. */
  private _padWave(direction: TouchpadDirection, failed = false): void {
    const pad = this._padRef.value;
    if (!pad) return;
    const w = pad.clientWidth;
    const h = pad.clientHeight;
    const d = Math.min(w, h) * 0.5;
    const along = direction === "left" || direction === "right" ? w : h;
    const wave = document.createElement("div");
    wave.className = failed ? "tp-wave err" : "tp-wave";
    wave.dataset.dir = direction;
    wave.style.cssText =
      `left:${w / 2 - d / 2}px;top:${h / 2 - d / 2}px;width:${d}px;height:${d}px;` +
      `--sb-wave-travel:${Math.max(0, along / 2 - d / 2 - Math.min(w, h) * 0.05)}px`;
    pad.appendChild(wave);
    wave.addEventListener("animationend", () => wave.remove());
    setTimeout(() => wave.remove(), 1500);
  }

  /** A tap's mark: a ring from the fingertip, as a press. */
  private _padRing(at: TouchpadPoint): void {
    const pad = this._padRef.value;
    if (!pad) return;
    const r = pad.getBoundingClientRect();
    const ring = document.createElement("div");
    ring.className = "tp-ring";
    ring.style.cssText = `left:${at.x - r.left - 30}px;top:${at.y - r.top - 30}px`;
    pad.appendChild(ring);
    ring.addEventListener("animationend", () => ring.remove());
    setTimeout(() => ring.remove(), 1500);
  }

  private readonly _padDown = (ev: PointerEvent): void => {
    if (ev.isPrimary === false || (typeof ev.button === "number" && ev.button !== 0)) return;
    if (this._padPointer != null) return;
    // Like a disabled key: no press, no capture, when the pad can send nothing.
    if (!(["up", "down", "left", "right", "ok"] as const).some((target) => this._padCanSend(target))) return;
    const pad = ev.currentTarget as HTMLElement;
    ev.preventDefault();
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
    this._padPointer = null;
    this._padRef.value?.classList.remove("pressed");
  };

  private readonly _padCancel = (ev: PointerEvent): void => {
    if (ev.pointerId !== this._padPointer) return;
    this._touchpad.cancel();
    this._padPointer = null;
    this._padRef.value?.classList.remove("pressed");
  };

  /** Arrow keys and Enter / Space on the focused pad. */
  private readonly _padKeydown = (ev: KeyboardEvent): void => {
    const target = ({ ArrowUp: "up", ArrowDown: "down", ArrowLeft: "left", ArrowRight: "right", Enter: "ok", " ": "ok" } as Record<string, TouchpadTarget>)[ev.key];
    if (!target) return;
    ev.preventDefault();
    if (!this._padCanSend(target)) return;
    this._fireEvent("haptic", "light");
    if (target === "ok") {
      const r = (ev.currentTarget as HTMLElement).getBoundingClientRect();
      this._padTap({ x: r.left + r.width / 2, y: r.top + r.height / 2 });
    } else {
      this._padStep(target, 0);
    }
  };

  /**
   * Single stable entry point for the activity/device dropdown. The select's
   * listeners are wired ONCE per node (listenersRef), so the closure they
   * capture must not bake in the render-time mode — this delegate reads the
   * mode at event time instead.
   */
  private _handleSelect(ev: Event): void {
    // Mirror deriveRuntimeState's fallback: when the capability drops away
    // the card renders the activity dropdown even while _mode is "device".
    const deviceMode =
      this._store.mode() === "device" && this._store.deviceModeAvailable();
    if (deviceMode) {
      this._handleDeviceSelect(ev);
    } else {
      this._handleActivitySelect(ev);
    }
  }

  private _handleDeviceSelect(ev: Event): void {
    if (this._editMode) return;
    const select = ev.target as HTMLElement & { value?: string };
    const value =
      (ev as CustomEvent<{ value?: string }>)?.detail?.value ?? select?.value;
    if (value == null) return;

    // Same 250ms dedupe as the activity select (shared closure state is fine:
    // only one dropdown is rendered at a time).
    const now = Date.now();
    if (
      String(value) === this._lastSelectedActivityValue &&
      now - this._lastSelectedActivityAt < 250
    ) {
      return;
    }
    this._lastSelectedActivityValue = String(value);
    this._lastSelectedActivityAt = now;
    this._fireEvent("haptic", "light");
    const deviceId = String(value) === "" ? null : Number(value);
    this._store.setDevice(Number.isFinite(deviceId as number) ? deviceId : null);
  }

  private _openNumpad(): void {
    if (this._numpadOpen) return;
    this._numpadOpen = true;
    this._fireEvent("haptic", "light");
    this.requestUpdate();
    // The toggle goes inert with the pad up; hand focus to the first key
    // so a keyboard user is not dropped on the page (CR-F4b-7).
    void this.updateComplete.then(() => this._focusDpadControl(".dpad-face--numpad .key"));
  }

  private _closeNumpad(restoreFocus: boolean): void {
    if (!this._numpadOpen) return;
    this._numpadOpen = false;
    this.requestUpdate();
    if (restoreFocus) void this.updateComplete.then(() => this._focusDpadControl(".dpad-numpad-toggle"));
  }

  // Select by class, never by an internal tag name: the embed renames the
  // card's elements, and a tag inside a selector string is not rewritten.
  private _focusDpadControl(selector: string): void {
    const target = this._dpadRef.value?.querySelector<HTMLElement>(selector);
    const control = target?.shadowRoot?.querySelector<HTMLElement>(".sb-key-control") ?? target;
    control?.focus();
  }

  private _handleModeToggle(): void {
    if (this._editMode) return;
    this._fireEvent("haptic", "light");
    this._setActiveDrawer(null);
    this._numpadOpen = false;
    this._store.toggleMode();
  }

  private _syncLoadIndicator(): void {
    this._loadIndicatorRef.value?.classList.toggle(
      "is-loading",
      this._store.isLoadingActive() || this._keymapLoading,
    );
  }

  // ---------- theming (imperative, on the ha-card like the legacy) ----------

  private _applyLocalTheme(themeName: string | undefined): boolean {
    const root = this._cardRef.value;
    // hass is null on the web remote: no theme registry there, but the
    // background override below is plain config and must still apply.
    const hass = this._store.hass as
      | (HassLike & { themes?: { themes?: Record<string, Record<string, unknown>>; darkMode?: boolean } })
      | null;
    if (!root) return false;

    const bgOverrideCss = rgbToCss(this._store.config?.background_override);
    const themeDef = themeName ? hass?.themes?.themes?.[themeName] : null;
    const themeMode = hass?.themes?.darkMode ? "dark" : "light";
    const appliedKey = `${themeName || ""}||${bgOverrideCss}||${themeMode}||${JSON.stringify(themeDef ?? null)}`;
    if (this._appliedThemeKey === appliedKey) return false;

    for (const cssVar of this._appliedThemeVars) {
      root.style.removeProperty(cssVar);
    }
    this._appliedThemeVars = [];
    this._appliedThemeKey = appliedKey;
    // The group radius var was cleared with the rest; re-probe it below.
    this._lastGroupRadius = null;

    let vars: Record<string, unknown> | null = null;
    if (themeName) {
      const def = themeDef;
      if (def && typeof def === "object") {
        vars = def;

        // Support themes with modes (light/dark)
        const defWithModes = def as { modes?: Record<string, Record<string, unknown>> };
        if (defWithModes.modes && typeof defWithModes.modes === "object") {
          const mode = hass?.themes?.darkMode ? "dark" : "light";
          vars = { ...def, ...(defWithModes.modes?.[mode] || {}) };
          delete (vars as { modes?: unknown }).modes;
        }

        for (const [k, v] of Object.entries(vars)) {
          if (v == null || (typeof v !== "string" && typeof v !== "number")) continue;
          const cssVar = k.startsWith("--") ? k : `--${k}`;
          root.style.setProperty(cssVar, String(v));
          this._appliedThemeVars.push(cssVar);
        }
        // HA parity (applyThemesOnElement/processTheme): every hex value
        // also gets an --rgb-<key> companion unless the theme ships one, so
        // rgba(var(--rgb-primary-color), …) rules follow the card theme
        // instead of the page theme.
        for (const [k, v] of Object.entries(vars)) {
          if (typeof v !== "string" || !v.startsWith("#")) continue;
          const key = k.startsWith("--") ? k.slice(2) : k;
          if (vars[`rgb-${key}`] !== undefined || vars[`--rgb-${key}`] !== undefined) continue;
          const triplet = hexToRgbTriplet(v);
          if (!triplet) continue;
          const cssVar = `--rgb-${key}`;
          root.style.setProperty(cssVar, triplet);
          this._appliedThemeVars.push(cssVar);
        }
      }
    }

    const themeBg =
      vars?.["ha-card-background"] ??
      vars?.["card-background-color"] ??
      vars?.["ha-card-background-color"] ??
      vars?.["primary-background-color"] ??
      null;

    const finalBg = bgOverrideCss || themeBg;

    // A background override can contradict the page theme's text colour
    // (black card on a light dashboard): the overlay/tint base derived from
    // --primary-text-color would land on the wrong side. The override is a
    // known RGB triple, so pick the base from its luminance; key tints,
    // hover/press overlays and the tinted key style read --sb-overlay-base
    // first (see remote-card-styles.ts).
    const override = this._store.config?.background_override;
    if (bgOverrideCss && Array.isArray(override) && override.length === 3) {
      const [r, g, b] = override.map((v) => Number(v) / 255);
      const lin = (c: number) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
      const luminance = 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
      root.style.setProperty("--sb-overlay-base", luminance < 0.4 ? "#ffffff" : "#000000");
      this._appliedThemeVars.push("--sb-overlay-base");
    }

    if (finalBg) {
      root.style.setProperty("--ha-card-background", String(finalBg));
      root.style.setProperty("--card-background-color", String(finalBg));
      root.style.setProperty("--ha-card-background-color", String(finalBg));
      root.style.setProperty("background", String(finalBg));
      root.style.setProperty("background-color", String(finalBg));
      this._appliedThemeVars.push(
        "--ha-card-background",
        "--card-background-color",
        "--ha-card-background-color",
        "background",
        "background-color",
      );
    } else {
      root.style.removeProperty("background");
      root.style.removeProperty("background-color");
    }
    return true;
  }

  private _updateGroupRadius(): void {
    const root = this._cardRef.value;
    if (!root) return;

    const cs = getComputedStyle(root);
    const candidates = [
      "--ha-card-border-radius",
      "--ha-control-border-radius",
      "--mdc-shape-medium",
      "--mdc-shape-small",
      "--mdc-shape-large",
    ];

    let radius = "";
    for (const name of candidates) {
      const v = (cs.getPropertyValue(name) || "").trim();
      if (v) {
        radius = v;
        break;
      }
    }
    if (!radius) radius = "18px";
    if (this._lastGroupRadius === radius) return;
    this._lastGroupRadius = radius;

    root.style.setProperty("--sb-group-radius", radius);
    if (!this._appliedThemeVars.includes("--sb-group-radius")) {
      this._appliedThemeVars.push("--sb-group-radius");
    }
  }

  private _applyHostSizing(): void {
    const mw = this._store.config?.max_width;
    const shrink = this._store.config?.shrink;
    const sizingKey = `${typeof mw}:${String(mw ?? "")}||${typeof shrink}:${String(shrink ?? "")}`;
    if (this._appliedSizingKey === sizingKey) return;
    this._appliedSizingKey = sizingKey;

    if (mw == null || mw === "" || mw === 0) {
      this.style.removeProperty("--remote-max-width");
    } else if (typeof mw === "number" && Number.isFinite(mw) && mw > 0) {
      this.style.setProperty("--remote-max-width", `${mw}px`);
    } else if (typeof mw === "string" && mw.trim()) {
      this.style.setProperty("--remote-max-width", mw.trim());
    }

    const shrinkNum =
      typeof shrink === "number" ? shrink : typeof shrink === "string" ? Number(shrink) : 0;
    if (!Number.isFinite(shrinkNum) || shrinkNum <= 0) {
      this.style.removeProperty("--remote-zoom");
    } else {
      // Map 0..100 -> zoom 1..0 (clamped). Keep a small floor to avoid 0.
      const z = Math.max(0.1, Math.min(1, 1 - shrinkNum / 100));
      this.style.setProperty("--remote-zoom", String(z));
    }
  }

  // ---------- layout-change crossfade ----------

  private _prefersReducedMotion(): boolean {
    return (
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    );
  }

  private _clearLayoutOverlay(): void {
    if (this._layoutOverlayEl) {
      this._layoutOverlayEl.remove();
      this._layoutOverlayEl = null;
    }
  }

  private _maybeAnimateLayoutChange(nextSignature: string): void {
    const layoutContainer = this._layoutContainerRef.value;
    const wrap = this._wrapRef.value;
    if (!layoutContainer || !wrap) return;
    if (this._layoutSignatureCache == null) {
      this._layoutSignatureCache = nextSignature;
      return;
    }
    if (this._layoutSignatureCache === nextSignature) return;
    this._layoutSignatureCache = nextSignature;
    // The server shims keep selection and key state in JS properties;
    // cloneNode reinitializes those controls to their defaults. Render
    // the live layout directly instead of fading that incorrect clone.
    if (this._store.backend?.kind === "server" || this._prefersReducedMotion()) {
      this._clearLayoutOverlay();
      return;
    }

    const wrapRect = wrap.getBoundingClientRect();
    const layoutRect = layoutContainer.getBoundingClientRect();
    if (!wrapRect.width || !layoutRect.width) return;

    this._clearLayoutOverlay();
    const overlay = document.createElement("div");
    overlay.className = "layout-overlay";
    overlay.setAttribute("aria-hidden", "true");
    overlay.style.top = `${layoutRect.top - wrapRect.top}px`;
    overlay.style.left = `${layoutRect.left - wrapRect.left}px`;
    overlay.style.width = `${layoutRect.width}px`;
    overlay.style.height = `${layoutRect.height}px`;
    overlay.appendChild(layoutContainer.cloneNode(true));
    wrap.appendChild(overlay);
    this._layoutOverlayEl = overlay;

    const cleanup = () => {
      if (this._layoutOverlayEl === overlay) {
        overlay.remove();
        this._layoutOverlayEl = null;
      }
    };
    overlay.addEventListener(
      "transitionend",
      (ev) => {
        if (ev.target === overlay) cleanup();
      },
      { once: true },
    );
    requestAnimationFrame(() => {
      overlay.classList.add("layout-overlay--fade");
    });
    setTimeout(cleanup, 320);
  }

  // ---------- render ----------

  render() {
    if (!this._haElementsReady || !this._store.config || !this._store.backend) {
      return nothing;
    }

    const store = this._store;
    const derived = store.deriveRuntimeState();
    const layoutConfig = derived.layoutConfig as Record<string, unknown>;
    this._lastLayoutSignature = derived.layoutSignature;

    const deviceMode = derived.mode === "device";
    this._keymapLoading = Boolean(derived.keymapLoading);

    // ----- side effects the legacy _update ran on every pass -----
    // Assist always observes the REAL activity state: in device mode the
    // derived label is a device name and must not fake activity changes.
    this._assist.observeActivityState({
      currentLabel: deviceMode
        ? this._store.currentActivityLabel()
        : derived.currentLabel,
      activityId: derived.activityId != null ? Number(derived.activityId) : null,
      unavailable: derived.isUnavailable,
    });
    if (!store.automationAssistEnabled() && this._assist.active) {
      this._assist.setActive(false);
    }
    this._assist.syncMqtt();

    const asRows = mfAsRows(layoutConfig);
    const macrosVisible = !deviceMode && macrosButtonEnabled(layoutConfig);
    const favoritesVisible = !deviceMode && favoritesButtonEnabled(layoutConfig);
    const macrosRowOn = asRows && macrosVisible;
    const favoritesRowOn = asRows && favoritesVisible;
    const showMacrosBtn = !asRows && macrosVisible;
    const showFavoritesBtn = !asRows && favoritesVisible;

    // Device mode: the macro/favorites construct becomes the Commands drawer.
    const commandsVisible = deviceMode && derived.showCommandsButton;
    const showCommandsDrawer = commandsVisible && !asRows;
    const commandsAsRow = commandsVisible && asRows;

    // Match the legacy disable expression exactly in activity mode (activity
    // loading, not the command pulse). Device mode disables only while the
    // entity is unavailable or no device is selected — device sends are safe
    // regardless of the hub's activity state.
    const disableAll = deviceMode
      ? derived.isUnavailable || (!this._editMode && derived.deviceId == null)
      : derived.isUnavailable ||
        store.activityLoadingActive() ||
        derived.loadPending ||
        (!this._editMode && derived.isPoweredOff);

    // Mode switches close any drawer belonging to the other mode.
    if (
      (deviceMode &&
        (store.activeDrawer === "macros" || store.activeDrawer === "favorites")) ||
      (!deviceMode && store.activeDrawer === "commands")
    ) {
      this._retainClosingDrawer(store.activeDrawer!);
      this._scheduleDrawerDirectionReset();
      store.activeDrawer = null;
    }

    let drawerDisplayState: ReturnType<typeof drawerVisibilityState> | null = null;
    if (!deviceMode) {
      drawerDisplayState = drawerVisibilityState({
        activeDrawer: store.activeDrawer,
        showMacrosButton: showMacrosBtn,
        showFavoritesButton: showFavoritesBtn,
        editMode: this._editMode,
        macros: derived.macros,
        favorites: derived.favorites,
        customFavorites: derived.customFavorites,
        disableAllButtons: disableAll,
      });

      // Drawer forced closed by visibility changes
      if (drawerDisplayState.closedByVisibility) {
        if (store.activeDrawer) this._retainClosingDrawer(store.activeDrawer);
        this._scheduleDrawerDirectionReset();
      }
      store.activeDrawer = drawerDisplayState.nextActiveDrawer as
        | "macros"
        | "favorites"
        | null;
    } else if (store.activeDrawer === "commands" && !showCommandsDrawer) {
      this._retainClosingDrawer("commands");
      this._scheduleDrawerDirectionReset();
      store.activeDrawer = null;
    }

    const activeDrawerCount =
      store.activeDrawer === "macros"
        ? derived.macros.length
        : store.activeDrawer === "favorites"
          ? derived.favorites.length + derived.customFavorites.length
          : store.activeDrawer === "commands"
            ? derived.commands.length
            : 0;
    const drawerMeasureSignature = `${store.activeDrawer || ""}:${activeDrawerCount}:${derived.commandFilter}:${derived.layoutSignature}`;
    if (this._drawerMeasureSignature !== drawerMeasureSignature) {
      this._drawerMeasureSignature = drawerMeasureSignature;
      this._drawerMeasurePending = Boolean(store.activeDrawer);
    }

    // Number pad availability (docs/internal/numpad-plan.md §4): an X2 on
    // either integration (the official one reports bound keypad ids in
    // assigned_keys and sends them like any assigned key), the layout
    // switch on, and at least one keypad key bound on the current page.
    // With the D-pad off the keypad stands on its own in the D-pad's slot.
    // The edit preview drops the data gate so the switch visualizes like
    // every other layout toggle.
    const numpadAvailable =
      derived.isX2 &&
      numpadEnabled(layoutConfig) &&
      (this._editMode || store.anyKeyBound(NUMPAD_KEY_IDS));
    const numpadPageKey = `${derived.mode}:${
      deviceMode ? (derived.deviceId ?? "") : (derived.activityId ?? "")
    }`;
    if (!numpadAvailable || numpadPageKey !== this._numpadPageKey) {
      this._numpadOpen = false;
    }
    this._numpadPageKey = numpadPageKey;

    // The touchpad face (DpadTouchpadParams): the config decides which faces
    // exist (the D-pad and Touchpad switches are independent). Both on: the
    // toggle, and the stored choice, where the device takes touch; the D-pad
    // elsewhere (the choice is kept). D-pad off, touchpad on: the touchpad
    // alone on any device, because the card gives what is configured (a mouse
    // drags and clicks it, the keyboard steps it). The edit preview offers
    // both regardless, like every other layout switch.
    const dpadOn = Boolean(layoutConfig.show_dpad);
    const touchpadOn = touchpadEnabled(layoutConfig);
    const touchOffered = touchpadOn && (!dpadOn || this._editMode || this._touchCapable);
    const touchToggle = dpadOn && touchOffered;
    const touchShowing = touchOffered && (!dpadOn || this._touchFace);
    if (!touchShowing && this._padPointer != null) {
      this._touchpad.cancel();
      this._padPointer = null;
    }
    this._padKeyGate = { disableAll, editMode: this._editMode };

    const keyParams: KeyGroupsParams = {
      isX2: derived.isX2,
      buttonVisibility: runtimeButtonVisibility({
        isX2: derived.isX2,
        showVolume: derived.showVolume,
        showChannel: derived.showChannel,
        showMedia: derived.showMedia,
        showDvr: derived.showDvr,
      }),
      disableAll,
      editMode: this._editMode,
      isEnabled: (id) => store.isEnabled(id),
      onKeyPress: (spec, ev) => this._onKeyPress(spec, ev),
      holdRepeatForKey: (key) => longPressEnabledForKey(store.config, key),
      longPressForKey: (spec) => this._longPressForSpec(spec),
      showVolume: derived.showVolume,
      showChannel: derived.showChannel,
      showMedia: derived.showMedia,
      showDvr: derived.showDvr,
    };

    const commandsFilter: CommandsFilterParams = {
      value: derived.commandFilter,
      placeholder: str().card.filterCommands,
      onInput: (value) => store.setCommandFilter(value),
    };

    const mfParams: MacroFavoritesParams = {
      visible: Boolean(drawerDisplayState?.showMF),
      showMacrosButton: showMacrosBtn,
      showFavoritesButton: showFavoritesBtn,
      single: drawerDisplayState?.visibleCount === 1,
      macrosDisabled: Boolean(drawerDisplayState?.macrosDisabled),
      favoritesDisabled: Boolean(drawerDisplayState?.favoritesDisabled),
      activeDrawer: store.activeDrawer === "commands" ? null : store.activeDrawer,
      drawerUp: this._drawerUp,
      macros: derived.macros,
      favorites: derived.favorites,
      customFavorites: derived.customFavorites,
      currentActivityId: store.currentActivityId(),
      favoriteDeviceName: favoriteDeviceNamesEnabled(layoutConfig)
        ? (deviceId) => store.deviceNameForId(deviceId) ?? ""
        : null,
      renderMacrosContent:
        store.activeDrawer === "macros" || this._closingDrawer === "macros",
      renderFavoritesContent:
        store.activeDrawer === "favorites" || this._closingDrawer === "favorites",
      containerRef: this._mfContainerRef,
      rowRef: this._macroFavoritesRowRef,
      macrosOverlayRef: this._macrosOverlayRef,
      favoritesOverlayRef: this._favoritesOverlayRef,
      onToggleMacros: () => this._toggleDrawer("macros"),
      onToggleFavorites: () => this._toggleDrawer("favorites"),
      onDrawerItem: ({ model, itemType, rawItem }) => {
        this._assist.recordClick({
          label: model.label,
          commandId: model.commandId,
          deviceId: model.deviceId,
          commandType: model.commandType,
          icon: model.icon,
        });
        store.triggerCommandPulse();
        this._control(store.sendDrawerItem(itemType, model.commandId, model.deviceId, rawItem));
      },
      onCustomFavorite: ({ model, rawFavorite }) => {
        if (this._assist.active) {
          this._assist.setStatus(str().assist.notCaptured);
        }
        if (model.action) {
          void store.runLovelaceAction(model.action, rawFavorite);
          return;
        }
        if (!Number.isFinite(model.commandId) || !Number.isFinite(model.deviceId)) {
          return;
        }
        store.triggerCommandPulse();
        this._control(store.sendCustomFavoriteCommand(model.commandId, model.deviceId));
      },
    };

    // Device-mode power key (plan §8.1): rendered only when the selected
    // device has power configured (backend gate, fail-closed) and the
    // layout has not hidden it. It docks on the commands strip: beside
    // the drawer bar, beside the filter in commands-as-rows mode, and
    // alone right-docked when the Commands strip is hidden. The edit
    // preview drops the data gate: previewing a device layout has no
    // real device selected, and the Power switch should visualize like
    // every other layout toggle (the key is inert in edit mode anyway).
    const powerVisible =
      deviceMode &&
      powerButtonEnabled(layoutConfig) &&
      (this._editMode || store.devicePowerConfigured());
    const powerParams: PowerKeyParams = {
      busy: store.powerBusy,
      disabled: disableAll,
      label: str().card.powerButton,
      onToggle: () => {
        this._control(store.toggleDevicePower());
      },
    };

    // Shortcuts row (shortcuts-row-plan.md): per-device configured slots.
    // Live mode renders only when at least one slot is configured; the edit
    // preview always renders it (ghost slots) so the group's position and
    // toggle visualize like every other layout row. A configured command id
    // that has vanished from the keymap renders disabled, not hidden.
    const shortcutConfigs = deviceMode
      ? deviceShortcutsFromConfig(store.config, derived.deviceId)
      : {};
    const shortcutSlots: ShortcutsRowSlot[] = SHORTCUT_SLOTS.map((slot) => {
      const config = shortcutConfigs[slot];
      if (!config) {
        return { slot, icon: null, label: "", commandId: null, missing: false };
      }
      const keymapCommands =
        derived.keymapEntry?.status === "ready" ? derived.keymapEntry.commands : null;
      const match = keymapCommands?.find(
        (command) => command.command_id === config.command_id,
      );
      return {
        slot,
        icon: config.icon,
        label: match?.name ?? str().assist.commandFallback(config.command_id),
        commandId: config.command_id,
        missing: keymapCommands != null && !match,
      };
    });
    const shortcutsConfigured = shortcutSlots.some((slot) => slot.icon != null);
    const shortcutsVisible =
      deviceMode &&
      shortcutsRowEnabled(layoutConfig) &&
      (shortcutsConfigured || this._editMode);

    const commandsParams = {
      visible: showCommandsDrawer,
      open: store.activeDrawer === "commands",
      disabled: disableAll,
      drawerUp: this._drawerUp,
      commands: derived.commands,
      renderContent:
        store.activeDrawer === "commands" || this._closingDrawer === "commands",
      emptyText: str().card.noCommands,
      tabLabel: str().card.commandsTab,
      filter: commandsFilter,
      onToggle: () => this._toggleDrawer("commands"),
      onCommand: (command: { command_id: number; name: string }) =>
        this._onCommandItem(command),
      containerRef: this._mfContainerRef,
      rowRef: this._macroFavoritesRowRef,
      overlayRef: this._commandsOverlayRef,
    };

    const sharedRows = mfRowVisibleRows(layoutConfig);
    // Volume/channel resolve show_mid as their legacy fallback themselves;
    // the mid row shows whenever either half is visible.
    const midEnabled = derived.showVolume || derived.showChannel;
    const mediaEnabled = derived.isX2
      ? derived.showMedia || derived.showDvr
      : derived.showMedia;

    // Order from the resolved layout itself — in device mode the layout came
    // through the device chain, which store.groupOrderList (activity-keyed)
    // must not re-resolve.
    const order = normalizedGroupOrder(layoutConfig.group_order);
    const keyStyle = keyStyleFromConfig(store.config);
    const tintedPanels = tintedPanelsFromConfig(store.config);
    const wrapClass = [
      "wrap",
      ...(keyStyle === "flat" ? [] : [`wrap--keys-${keyStyle}`]),
      ...(tintedPanels ? ["wrap--panels"] : []),
    ].join(" ");
    const groupTemplates: Record<string, () => unknown> = {
      activity: () =>
        Boolean(layoutConfig.show_activity) ? renderActivityRow({
          hass: store.hass,
          visible: true,
          unavailable: derived.isUnavailable,
          options: deviceMode
            ? (derived.deviceSelectState?.options ?? [])
            : (derived.selectState?.options ?? []),
          selectLabel: deviceMode
            ? str().card.deviceSelectLabel
            : str().card.activitySelectLabel,
          resolvedValue: deviceMode
            ? (derived.deviceSelectState?.resolvedValue ?? "")
            : (derived.selectState?.resolvedValue ?? ""),
          disabled: deviceMode
            ? Boolean(derived.deviceSelectState?.disabled)
            : Boolean(derived.selectState?.disabled),
          loading: store.isLoadingActive() || Boolean(derived.keymapLoading),
          modeToggle: derived.deviceModeAvailable
            ? {
                // Same icon pair as the control panel's Hub-tab subtabs.
                icon: deviceMode ? "mdi:audio-video" : "mdi:play-circle-outline",
                ariaLabel: deviceMode
                  ? str().card.switchToActivityMode
                  : str().card.switchToDeviceMode,
                // Inert in edit mode (the editor's layout selection drives
                // the previewed mode); rendered so the editor's Device mode
                // switch is visualized in the preview.
                onToggle: () => this._handleModeToggle(),
              }
            : null,
          menuOpen: Boolean(store.activityMenuOpen),
          onSelect: (ev) => this._handleSelect(ev),
          onMenuOpened: () => {
            store.activityMenuOpen = true;
            this._syncLayering();
            this.requestUpdate(); // row class mirrors the open menu
          },
          onMenuClosed: () => {
            store.activityMenuOpen = false;
            this._syncLayering();
            this.requestUpdate();
          },
          rowRef: this._activityRowRef,
          loadIndicatorRef: this._loadIndicatorRef,
        }) : nothing,
      macro_favorites: () =>
        deviceMode
          ? showCommandsDrawer
            ? renderCommandsDrawer({
                ...commandsParams,
                power: powerVisible ? powerParams : null,
              })
            : powerVisible && !commandsAsRow
              ? renderPowerRow(powerParams)
              : nothing
          : drawerDisplayState?.showMF
            ? renderMacroFavorites(mfParams)
            : nothing,
      macros_row: () =>
        deviceMode
          ? commandsAsRow
            ? renderInlineDrawerRow({
                kind: "commands",
                visible: true,
                visibleRows: sharedRows,
                items: renderCommandsItems({
                  commands: derived.commands,
                  onCommand: (command) => this._onCommandItem(command),
                }),
                itemCount: derived.commands.length,
                emptyText: str().card.noCommands,
                filter: commandsFilter,
                power: powerVisible ? powerParams : null,
              })
            : nothing
          : macrosRowOn
            ? renderInlineDrawerRow({
                kind: "macros",
                visible: true,
                visibleRows: sharedRows,
                items: renderDrawerItems(mfParams, derived.macros, "macros"),
                itemCount: derived.macros.length,
                emptyText: str().card.noMacros,
              })
            : nothing,
      favorites_row: () =>
        !deviceMode && favoritesRowOn ? renderInlineDrawerRow({
          kind: "favorites",
          visible: true,
          visibleRows: sharedRows,
          items: renderFavoritesItems(mfParams),
          itemCount: derived.customFavorites.length + derived.favorites.length,
          emptyText: str().card.noFavorites,
        }) : nothing,
      dpad: () =>
        renderDpad(keyParams, Boolean(layoutConfig.show_dpad), {
          available: numpadAvailable,
          open: this._numpadOpen,
          hostRef: this._dpadRef,
          onOpen: () => this._openNumpad(),
          onClose: (restoreFocus: boolean) => this._closeNumpad(restoreFocus),
        }, touchOffered ? {
          showing: touchShowing,
          toggle: touchToggle,
          keyboardHint: !dpadOn && !this._touchCapable,
          onToggle: () => this._toggleTouchFace(),
          padRef: this._padRef,
          onPointerDown: this._padDown,
          onPointerMove: this._padMove,
          onPointerUp: this._padUp,
          onPointerCancel: this._padCancel,
          onKeydown: this._padKeydown,
        } : null),
      nav: () => renderNavRow(keyParams, Boolean(layoutConfig.show_nav)),
      mid: () => renderMid(keyParams, midEnabled),
      media: () => renderMedia(keyParams, mediaEnabled),
      colors: () => renderColors(keyParams, Boolean(layoutConfig.show_colors)),
      abc: () => renderAbc(keyParams, Boolean(layoutConfig.show_abc) && derived.isX2),
      shortcuts: () =>
        renderShortcutsRow(
          {
            editMode: this._editMode,
            disableAll,
            slots: shortcutSlots,
            onPress: (slot) => this._onShortcutPress(slot),
          },
          shortcutsVisible,
        ),
    };

    const noticeText = derived.isUnavailable
      ? str().card.remoteUnavailable
      : derived.noActivitiesMessage;
    const noticeTone =
      deviceMode && !derived.isUnavailable && derived.keymapEntry?.status === "error"
        ? "error"
        : "warning";
    const assistEnabled = store.automationAssistEnabled();

    return html`
      <ha-card ${ref(this._cardRef)}>
        ${assistEnabled
          ? renderAssistModal({ visible: true, controller: this._assist })
          : nothing}
        <div class=${wrapClass} ${ref(this._wrapRef)}>
          ${assistEnabled
            ? renderAssistRow({ visible: true, controller: this._assist })
            : nothing}
          <div class="layout-container" ${ref(this._layoutContainerRef)}>
            ${noticeText
              ? html`<div
                  class="sb-notice sb-notice--${noticeTone}"
                  role="status"
                  aria-live="polite"
                >
                  <ha-icon
                    icon=${noticeTone === "error"
                      ? "mdi:alert-circle-outline"
                      : "mdi:alert-outline"}
                  ></ha-icon>
                  <span class="sb-notice__text">${noticeText}</span>
                </div>`
              : nothing}
            ${repeat(
              order.filter((key) => key in groupTemplates),
              (key) => key,
              (key) => groupTemplates[key](),
            )}
          </div>
        </div>
      </ha-card>
    `;
  }

  /**
   * Transparent hub long-press: arm the hold gesture on a hard button only
   * when its keymap row carries a binding on the current scope (activity
   * or device page) AND hold-to-repeat is not claiming the button (the
   * explicit hold_repeat opt-in wins that collision; a hold can only mean
   * one thing). Never armed in edit mode: sends are blocked there anyway.
   */
  private _longPressForSpec(spec: KeySpec): boolean {
    if (this._editMode) return false;
    const store = this._store;
    if (longPressEnabledForKey(store.config, spec.key)) return false;
    const scope =
      store.mode() === "device"
        ? store.currentDeviceId()
        : (store.commandTarget(spec.id)?.activity_id ?? store.currentActivityId());
    return store.longPressAvailableForButton(spec.id, scope);
  }

  private _onKeyPress(spec: KeySpec, ev?: Event, onFail?: () => void): void {
    const deviceMode = this._store.mode() === "device";
    const targetDeviceId = deviceMode
      ? this._store.currentDeviceId()
      : (this._store.commandTarget(spec.id)?.activity_id ??
        this._store.currentActivityId());
    // Hub long-press fire: the card resolves the row's configured
    // (device, command) pair and sends it favorites-style, so this is not
    // the button's short command and must not be captured as one by
    // Automation Assist.
    if (isLongPressEvent(ev)) {
      if (this._assist.active) {
        this._assist.setStatus(str().assist.notCaptured);
      }
      this._store.triggerCommandPulse();
      this._control(this._store.sendLongPress(spec.cmd, targetDeviceId), onFail);
      return;
    }
    // A hold is one press for Key capture: record it on the first repeat
    // (the release tap of a hold that repeated is suppressed) and let the
    // later repeats only send, or every tick would create another
    // persistent notification.
    if (holdRepeatIndexOf(ev) <= 1) {
      this._assist.recordClick({
        label: keyAccessibleLabel(spec),
        commandId: spec.cmd,
        deviceId: targetDeviceId ?? null,
        commandType: "assigned",
        icon: spec.color ? null : spec.icon || null,
        deviceMode,
        deviceName: deviceMode
          ? this._store.deviceNameForId(targetDeviceId)
          : null,
      });
    }
    this._store.triggerCommandPulse();
    this._control(this._store.sendCommand(spec.cmd, targetDeviceId), onFail);
  }

  private _onShortcutPress(slot: ShortcutsRowSlot): void {
    if (slot.commandId == null) return;
    const deviceId = this._store.currentDeviceId();
    if (deviceId == null) return;
    this._assist.recordClick({
      label: slot.label,
      commandId: slot.commandId,
      deviceId,
      commandType: "favorite",
      icon: slot.icon,
      deviceMode: true,
      deviceName: this._store.deviceNameForId(deviceId),
    });
    this._store.triggerCommandPulse();
    this._control(this._store.sendCommand(slot.commandId, deviceId));
  }

  private _onCommandItem(command: { command_id: number; name: string }): void {
    const deviceId = this._store.currentDeviceId();
    if (deviceId == null) return;
    this._assist.recordClick({
      label: command.name,
      commandId: command.command_id,
      deviceId,
      commandType: "favorite",
      icon: null,
      deviceMode: true,
      deviceName: this._store.deviceNameForId(deviceId),
    });
    this._store.triggerCommandPulse();
    this._control(this._store.sendCommand(command.command_id, deviceId));
  }

  protected updated(_changed: PropertyValues): void {
    const themeChanged = this._applyLocalTheme(String(this._store.config?.theme ?? ""));
    if (themeChanged || this._lastGroupRadius == null) this._updateGroupRadius();
    this._applyHostSizing();
    if (this._lastLayoutSignature != null) {
      this._maybeAnimateLayoutChange(this._lastLayoutSignature);
    }
    if (this._drawerMeasurePending) {
      this._drawerMeasurePending = false;
      this._updateDrawerDirection();
    }
    this._syncLayering();
    this._syncLoadIndicator();
  }
}
