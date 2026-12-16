// Key groups (dpad / nav / mid / media / colors / abc) for the Lit card,
// rendered declaratively around create-once <sb-key-button> hosts.

import { html, nothing, type TemplateResult } from "lit";
import { ref, type Ref } from "lit/directives/ref.js";
import { ID, NUMPAD_KEY_IDS } from "../remote-card-layout";
import { midModeState, mediaModeState } from "../remote-card-runtime-display";
import { str } from "../remote-card-strings";
import { automationAssistLabelForKey } from "../remote-card-ui-helpers";
import "../components/sb-key-button";

export interface KeySpec {
  key: string;
  id: number;
  cmd: number;
  label: string;
  icon: string;
  extraClass?: string;
  size?: string;
  color?: string;
  /** The face is a glyph ("E"); screen readers and Key capture use the
   *  key's localized name instead. */
  glyphFace?: boolean;
}

/** Printed key legends and glyphs match the remote in every language. */
export function keyFaceLabel(spec: KeySpec): string {
  return spec.label;
}

/**
 * The key's name for screen readers and Key capture: its localized name
 * whenever the face does not spell it (icons, glyphs, colours), otherwise
 * the face itself (CR-F4b-3).
 */
export function keyAccessibleLabel(spec: KeySpec): string {
  if (spec.glyphFace) return str().keys[spec.key] ?? spec.label;
  return automationAssistLabelForKey(spec.key, spec.color ? spec.key : spec.label);
}

// Mirrors the legacy _render()'s x2-only set.
export const X2_ONLY_KEY_IDS = new Set<number>([
  ID.C,
  ID.B,
  ID.A,
  ID.EXIT,
  ID.DVR,
  ID.PLAY,
  ID.GUIDE,
  ...NUMPAD_KEY_IDS,
]);

const DPAD_KEYS: KeySpec[] = [
  { key: "up", id: ID.UP, cmd: ID.UP, label: "", icon: "mdi:chevron-up", extraClass: "area-up" },
  { key: "left", id: ID.LEFT, cmd: ID.LEFT, label: "", icon: "mdi:chevron-left", extraClass: "area-left" },
  // Language-neutral filled circle instead of a localized "OK" label; the
  // assist capture label still resolves to str().keys.ok via the key fallback.
  { key: "ok", id: ID.OK, cmd: ID.OK, label: "", icon: "mdi:circle", extraClass: "area-ok okKey", size: "big" },
  { key: "right", id: ID.RIGHT, cmd: ID.RIGHT, label: "", icon: "mdi:chevron-right", extraClass: "area-right" },
  { key: "down", id: ID.DOWN, cmd: ID.DOWN, label: "", icon: "mdi:chevron-down", extraClass: "area-down" },
];

/** A D-pad key's spec, so the touchpad sends exactly what the key would. */
export function dpadKeySpec(key: "up" | "down" | "left" | "right" | "ok"): KeySpec {
  return DPAD_KEYS.find((spec) => spec.key === key)!;
}

// The X2's on-screen keypad, phone order (docs/internal/numpad-plan.md
// §2.3). "E" is the remote's own Enter glyph, language neutral like A/B/C;
// its accessible and capture name is str().keys.numenter (glyphFace).
export const NUMPAD_KEYS: KeySpec[] = [
  { key: "num1", id: ID.NUM_1, cmd: ID.NUM_1, label: "1", icon: "", size: "small" },
  { key: "num2", id: ID.NUM_2, cmd: ID.NUM_2, label: "2", icon: "", size: "small" },
  { key: "num3", id: ID.NUM_3, cmd: ID.NUM_3, label: "3", icon: "", size: "small" },
  { key: "num4", id: ID.NUM_4, cmd: ID.NUM_4, label: "4", icon: "", size: "small" },
  { key: "num5", id: ID.NUM_5, cmd: ID.NUM_5, label: "5", icon: "", size: "small" },
  { key: "num6", id: ID.NUM_6, cmd: ID.NUM_6, label: "6", icon: "", size: "small" },
  { key: "num7", id: ID.NUM_7, cmd: ID.NUM_7, label: "7", icon: "", size: "small" },
  { key: "num8", id: ID.NUM_8, cmd: ID.NUM_8, label: "8", icon: "", size: "small" },
  { key: "num9", id: ID.NUM_9, cmd: ID.NUM_9, label: "9", icon: "", size: "small" },
  { key: "numdash", id: ID.NUM_DASH, cmd: ID.NUM_DASH, label: "-", icon: "", size: "small" },
  { key: "num0", id: ID.NUM_0, cmd: ID.NUM_0, label: "0", icon: "", size: "small" },
  { key: "numenter", id: ID.NUM_ENTER, cmd: ID.NUM_ENTER, label: "E", icon: "", size: "small", glyphFace: true },
];

const NAV_KEYS: KeySpec[] = [
  { key: "back", id: ID.BACK, cmd: ID.BACK, label: "", icon: "mdi:arrow-u-left-top" },
  { key: "home", id: ID.HOME, cmd: ID.HOME, label: "", icon: "mdi:home" },
  { key: "menu", id: ID.MENU, cmd: ID.MENU, label: "", icon: "mdi:menu" },
];

const MID_KEYS: KeySpec[] = [
  { key: "volup", id: ID.VOL_UP, cmd: ID.VOL_UP, label: "", icon: "mdi:volume-plus", extraClass: "mid-btn mid-btn-volup" },
  { key: "voldn", id: ID.VOL_DOWN, cmd: ID.VOL_DOWN, label: "", icon: "mdi:volume-minus", extraClass: "mid-btn mid-btn-voldn" },
  // Language-neutral TV-guide glyph instead of the always-English "Guide"
  // text, which was the one label in the icon-only mid cluster and clipped
  // at narrow card widths. Like the OK key, the assist capture label still
  // resolves to the localized str().keys.guide via the key fallback.
  { key: "guide", id: ID.GUIDE, cmd: ID.GUIDE, label: "", icon: "mdi:television-guide", extraClass: "mid-btn mid-btn-guide" },
  { key: "mute", id: ID.MUTE, cmd: ID.MUTE, label: "", icon: "mdi:volume-mute", extraClass: "mid-btn mid-btn-mute" },
  { key: "chup", id: ID.CH_UP, cmd: ID.CH_UP, label: "", icon: "mdi:chevron-up", extraClass: "mid-btn mid-btn-chup" },
  { key: "chdn", id: ID.CH_DOWN, cmd: ID.CH_DOWN, label: "", icon: "mdi:chevron-down", extraClass: "mid-btn mid-btn-chdn" },
];

const MEDIA_KEYS: KeySpec[] = [
  { key: "rew", id: ID.REW, cmd: ID.REW, label: "", icon: "mdi:rewind", extraClass: "area-rew" },
  { key: "play", id: ID.PLAY, cmd: ID.PLAY, label: "", icon: "mdi:play", extraClass: "area-play" },
  { key: "fwd", id: ID.FWD, cmd: ID.FWD, label: "", icon: "mdi:fast-forward", extraClass: "area-fwd" },
  { key: "dvr", id: ID.DVR, cmd: ID.DVR, label: "DVR", icon: "", extraClass: "area-dvr" },
  { key: "pause", id: ID.PAUSE, cmd: ID.PAUSE, label: "", icon: "mdi:pause", extraClass: "area-pause" },
  { key: "exit", id: ID.EXIT, cmd: ID.EXIT, label: "EXIT", icon: "", extraClass: "area-exit" },
];

const COLOR_KEYS: KeySpec[] = [
  { key: "red", id: ID.RED, cmd: ID.RED, label: "", icon: "", color: "#d32f2f" },
  { key: "green", id: ID.GREEN, cmd: ID.GREEN, label: "", icon: "", color: "#388e3c" },
  { key: "yellow", id: ID.YELLOW, cmd: ID.YELLOW, label: "", icon: "", color: "#fbc02d" },
  { key: "blue", id: ID.BLUE, cmd: ID.BLUE, label: "", icon: "", color: "#1976d2" },
];

const ABC_KEYS: KeySpec[] = [
  { key: "a", id: ID.A, cmd: ID.A, label: "A", icon: "", size: "small" },
  { key: "b", id: ID.B, cmd: ID.B, label: "B", icon: "", size: "small" },
  { key: "c", id: ID.C, cmd: ID.C, label: "C", icon: "", size: "small" },
];

export interface KeyGroupsParams {
  isX2: boolean;
  /** runtimeButtonVisibility() map — keys absent from it default to visible. */
  buttonVisibility: Record<string, boolean> | null;
  disableAll: boolean;
  editMode: boolean;
  isEnabled: (id: number) => boolean;
  /**
   * `ev` is the triggering event (a hold repeat carries
   * HOLD_REPEAT_EVENT_TYPE, a hub long-press fire LONG_PRESS_EVENT_TYPE).
   */
  onKeyPress: (spec: KeySpec, ev?: Event) => void;
  /** Long press: true when holding this key should repeat its command. */
  holdRepeatForKey: (key: string) => boolean;
  /** True when holding this key should fire its hub long-press binding. */
  longPressForKey: (spec: KeySpec) => boolean;
  /** midModeState / mediaModeState inputs */
  showVolume: boolean;
  showChannel: boolean;
  showMedia: boolean;
  showDvr: boolean;
}

function renderKey(params: KeyGroupsParams, spec: KeySpec): TemplateResult | typeof nothing {
  const isX2Only = X2_ONLY_KEY_IDS.has(spec.id);
  const layoutVisible =
    params.buttonVisibility && spec.key in params.buttonVisibility
      ? params.buttonVisibility[spec.key]
      : true;
  const shouldShow = isX2Only ? params.isX2 && layoutVisible : layoutVisible;
  if (!shouldShow) return nothing;
  const enabled =
    !params.disableAll && (params.editMode || params.isEnabled(spec.id));
  const wrapClassName = spec.color
    ? "key key--color"
    : `key key--${spec.size ?? "normal"} ${spec.extraClass ?? ""}`.trim();
  const accessibleLabel = keyAccessibleLabel(spec);

  return html`
    <sb-key-button
      class="${wrapClassName}${enabled ? "" : " disabled"}"
      .label=${keyFaceLabel(spec)}
      .icon=${spec.icon || null}
      .accessibilityLabel=${accessibleLabel}
      .color=${spec.color ?? null}
      .sizeVar=${spec.color ? null : "--sb-key-font-size"}
      .disabled=${!enabled}
      .holdRepeat=${params.holdRepeatForKey(spec.key)}
      .longPress=${params.longPressForKey(spec)}
      .onTrigger=${(ev: Event) => params.onKeyPress(spec, ev)}
    ></sb-key-button>
  `;
}

/**
 * Number pad behind the D-pad (docs/internal/numpad-plan.md). `available`
 * is the card's gate (X2, layout switch, a bound key or
 * the edit preview); without it the group renders the plain D-pad and
 * nothing else changes.
 */
export interface DpadNumpadParams {
  available: boolean;
  open: boolean;
  /** The group element, so the outside-close handler can exempt it. */
  hostRef?: Ref<HTMLElement>;
  /**
   * A tap on the small round toggle in the D-pad's dead corner. Open-only:
   * with the keypad up, taps inside the group never close it, only the
   * outside-close handler does. The rest of the frame is inert, so a
   * fat-fingered direction key never flips the face.
   */
  onOpen: () => void;
  /** Keyboard close: Escape, or focus leaving the D-pad group (CR-F4b-7). */
  onClose?: (restoreFocus: boolean) => void;
}

/**
 * The D-pad's touchpad face (the sidebar remote's, sidebar/sidebar-touchpad.ts).
 * Swipe = one step, hold at the end = repeat (when hold-repeat covers the
 * D-pad), tap anywhere = OK. The card owns the gesture; these are its hooks.
 */
export interface DpadTouchpadParams {
  /** The face shows: chosen with the toggle, or the D-pad is off and the touchpad on. */
  showing: boolean;
  /** The bottom-left toggle: both faces configured and the device takes touch (or the edit preview). */
  toggle: boolean;
  keyboardHint?: boolean;
  onToggle: () => void;
  padRef?: Ref<HTMLElement>;
  onPointerDown: (ev: PointerEvent) => void;
  onPointerMove: (ev: PointerEvent) => void;
  onPointerUp: (ev: PointerEvent) => void;
  onPointerCancel: (ev: PointerEvent) => void;
  onKeydown: (ev: KeyboardEvent) => void;
}

function renderTouchpadFace(
  params: KeyGroupsParams,
  touchpad: DpadTouchpadParams,
  numpadOpen: boolean,
): TemplateResult {
  const off = (id: number) => !params.disableAll && !params.editMode && !params.isEnabled(id);
  const dead = params.disableAll || [ID.UP, ID.DOWN, ID.LEFT, ID.RIGHT, ID.OK].every(off);
  // Icon names spelled out: the web remote's icon table is built by scanning for them.
  const hint = (dir: string, id: number, icon: string) =>
    html`<span class="tp-hint tp-hint--${dir}${off(id) ? " off" : ""}"><ha-icon icon=${icon} aria-hidden="true"></ha-icon></span>`;
  return html`
    <div class="dpad-face dpad-face--touch" ?inert=${!touchpad.showing || numpadOpen}>
      <div
        class="dpad-touchpad${dead ? " off" : ""}"
        ${touchpad.padRef ? ref(touchpad.padRef) : nothing}
        tabindex=${dead ? "-1" : "0"}
        aria-disabled=${dead ? "true" : nothing}
        role="application"
        aria-roledescription=${str().editor.touchpad}
        aria-label=${touchpad.keyboardHint ? str().sidebar.touchpadKeyboard : str().sidebar.touchpadHelp}
        title=${touchpad.keyboardHint ? str().sidebar.touchpadKeyboard : nothing}
        @pointerdown=${touchpad.onPointerDown}
        @pointermove=${touchpad.onPointerMove}
        @pointerup=${touchpad.onPointerUp}
        @pointercancel=${touchpad.onPointerCancel}
        @lostpointercapture=${touchpad.onPointerCancel}
        @keydown=${touchpad.onKeydown}
        @contextmenu=${(ev: Event) => ev.preventDefault()}
      >
        ${hint("up", ID.UP, "mdi:chevron-up")}${hint("down", ID.DOWN, "mdi:chevron-down")}
        ${hint("left", ID.LEFT, "mdi:chevron-left")}${hint("right", ID.RIGHT, "mdi:chevron-right")}
        <span class="tp-ok${off(ID.OK) ? " off" : ""}" aria-hidden="true"></span>
      </div>
    </div>
  `;
}

export function renderDpad(
  params: KeyGroupsParams,
  visible: boolean,
  numpad: DpadNumpadParams | null = null,
  touchpad: DpadTouchpadParams | null = null,
): TemplateResult | typeof nothing {
  const ready = Boolean(numpad?.available);
  // D-pad off, touchpad on: the touchpad is the group (the keys face stays
  // in flow, invisible, so the group keeps the D-pad's height).
  const touchOnly = !visible && Boolean(touchpad?.showing);
  if (!visible && !touchOnly) {
    // D-pad off, number pad on: the keypad stands on its own in the D-pad's
    // slot, in flow, no flip and no hint. Nothing at all without the gate.
    if (!ready) return nothing;
    return html`
      <div class="dpad dpad--numpad-only" ${numpad?.hostRef ? ref(numpad.hostRef) : nothing}>
        <div class="dpad-face dpad-face--numpad">
          ${NUMPAD_KEYS.map((k) => renderKey(params, k))}
        </div>
      </div>
    `;
  }
  const open = ready && Boolean(numpad?.open);
  const touchShowing = Boolean(touchpad?.showing);
  const className = [
    "dpad",
    ready ? "dpad--numpad-ready" : "",
    open ? "dpad--numpad-open" : "",
    touchShowing ? "dpad--touch" : "",
  ]
    .filter(Boolean)
    .join(" ");
  // The keys face stays in flow and sets the group's height; the keypad
  // face sits on top inside the same padding, so the rows below never move
  // (Q1). `inert` keeps the hidden face out of tab order and hit testing.
  // Keyboard users close the pad with Escape (focus returns to the toggle)
  // or by tabbing out of the group; pointers keep the outside-tap close
  // (L-B8). A focusout without a new target is the toggle going inert as
  // the pad opens, not the user leaving.
  const onKeydown = (ev: KeyboardEvent) => {
    if (!open || ev.key !== "Escape") return;
    ev.preventDefault();
    ev.stopPropagation();
    numpad?.onClose?.(true);
  };
  const onFocusout = (ev: FocusEvent) => {
    if (!open) return;
    const next = ev.relatedTarget as Node | null;
    if (!next || (ev.currentTarget as HTMLElement).contains(next)) return;
    numpad?.onClose?.(false);
  };
  return html`
    <div
      class=${className}
      ${numpad?.hostRef ? ref(numpad.hostRef) : nothing}
      @keydown=${ready ? onKeydown : null}
      @focusout=${ready ? onFocusout : null}
    >
      <div class="dpad-face dpad-face--keys" ?inert=${open || touchShowing} aria-hidden=${touchShowing ? "true" : nothing}>
        ${DPAD_KEYS.map((k) => renderKey(params, k))}
      </div>
      ${touchpad && (touchShowing || touchpad.toggle) ? renderTouchpadFace(params, touchpad, open) : nothing}
      ${touchpad?.toggle
        ? html`
            <button
              type="button"
              class="dpad-touch-toggle"
              aria-label=${str().editor.touchpad}
              aria-pressed=${touchShowing ? "true" : "false"}
              ?inert=${open}
              @click=${() => touchpad.onToggle()}
            >
              <ha-icon icon=${touchShowing ? "mdi:gamepad-circle-outline" : "mdi:gesture-swipe"} aria-hidden="true"></ha-icon>
            </button>
          `
        : nothing}
      ${ready
        ? html`
            <div class="dpad-face dpad-face--numpad" ?inert=${!open}>
              ${NUMPAD_KEYS.map((k) => renderKey(params, k))}
            </div>
            <button
              type="button"
              class="dpad-numpad-toggle"
              aria-label=${str().editor.numpad}
              ?inert=${open}
              @click=${() => numpad!.onOpen()}
            >
              <ha-icon icon="mdi:dialpad" aria-hidden="true"></ha-icon>
            </button>
          `
        : nothing}
    </div>
  `;
}

export function renderNavRow(params: KeyGroupsParams, visible: boolean): TemplateResult | typeof nothing {
  if (!visible) return nothing;
  return html`<div class="row3">${NAV_KEYS.map((k) => renderKey(params, k))}</div>`;
}

export function renderMid(params: KeyGroupsParams, visible: boolean): TemplateResult | typeof nothing {
  if (!visible) return nothing;
  const midState = midModeState({
    showVolume: params.showVolume,
    showChannel: params.showChannel,
    isX2: params.isX2,
  });
  const className = [
    "mid",
    ...Object.entries(midState.classMap)
      .filter(([, on]) => on)
      .map(([name]) => name),
  ].join(" ");
  return html`<div class=${className}>${MID_KEYS.map((k) => renderKey(params, k))}</div>`;
}

export function renderMedia(params: KeyGroupsParams, visible: boolean): TemplateResult | typeof nothing {
  if (!visible) return nothing;
  const mediaState = mediaModeState({
    isX2: params.isX2,
    showMedia: params.showMedia,
    showDvr: params.showDvr,
  });
  const className = [
    "media",
    ...Object.entries(mediaState.classMap)
      .filter(([, on]) => on)
      .map(([name]) => name),
  ].join(" ");
  return html`<div class=${className}>${MEDIA_KEYS.map((k) => renderKey(params, k))}</div>`;
}

/** One Shortcuts-row slot as the renderer sees it (fixed left/middle/right order). */
export interface ShortcutsRowSlot {
  slot: "left" | "middle" | "right";
  /** null = unconfigured (spacer in live mode, ghost in edit mode). */
  icon: string | null;
  /** Command name (aria label / assist label); "" when unresolved. */
  label: string;
  commandId: number | null;
  /** Command id no longer in the device keymap: rendered disabled, not hidden. */
  missing: boolean;
}

export interface ShortcutsRowParams {
  editMode: boolean;
  disableAll: boolean;
  slots: ShortcutsRowSlot[];
  onPress: (slot: ShortcutsRowSlot) => void;
}

/**
 * Device-mode Shortcuts row: styled exactly like the nav row (row3 +
 * sb-key-button). Unconfigured slots hold their grid cell so configured
 * buttons keep the position they would have in a full row; in edit mode
 * they render as ghost outlines so the editor preview visualizes the row
 * even before any slot is configured. No hold-to-repeat by design.
 */
export function renderShortcutsRow(
  params: ShortcutsRowParams,
  visible: boolean,
): TemplateResult | typeof nothing {
  if (!visible) return nothing;
  return html`
    <div class="row3 shortcuts">
      ${params.slots.map((slot) => {
        if (slot.icon == null) {
          return html`
            <div
              class="key key--normal ${params.editMode ? "shortcut-ghost" : "shortcut-spacer"}"
              aria-hidden="true"
            ></div>
          `;
        }
        const enabled = !params.disableAll && (params.editMode || !slot.missing);
        return html`
          <sb-key-button
            class="key key--normal shortcut-key${enabled ? "" : " disabled"}"
            .label=${""}
            .icon=${slot.icon}
            .accessibilityLabel=${slot.label}
            .sizeVar=${"--sb-key-font-size"}
            .disabled=${!enabled}
            .holdRepeat=${false}
            .onTrigger=${() => params.onPress(slot)}
          ></sb-key-button>
        `;
      })}
    </div>
  `;
}

export function renderColors(params: KeyGroupsParams, visible: boolean): TemplateResult | typeof nothing {
  if (!visible) return nothing;
  return html`
    <div class="colors">
      <div class="colorsGrid">${COLOR_KEYS.map((k) => renderKey(params, k))}</div>
    </div>
  `;
}

export function renderAbc(params: KeyGroupsParams, visible: boolean): TemplateResult | typeof nothing {
  if (!visible) return nothing;
  return html`
    <div class="abc">
      <div class="abcGrid">${ABC_KEYS.map((k) => renderKey(params, k))}</div>
    </div>
  `;
}
