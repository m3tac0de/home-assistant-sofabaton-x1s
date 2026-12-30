/**
 * The button picker of a Wifi command: the remote's keys where they are on
 * the remote, and for the chosen key what its short and long press do now
 * in the command's activities.
 *
 * What a press does comes from two places. Wifi Commands' own config says
 * it for Wifi commands, synced or not. The integration's copy of the hub
 * says it for everything else (another device's command, a macro, a press
 * set in the activity editor or the Sofabaton app).
 */
import { css, html, nothing } from "lit";
import { TOOLS_CARD_STRINGS } from "../strings";
import type { BackupBundlePayload } from "../shared/ha-context";

const S = () => TOOLS_CARD_STRINGS.wifiCommands;

export type PressLeg = "short" | "long";
export const PRESS_LEGS: readonly PressLeg[] = ["short", "long"];

/** One press of one key in one activity, and what it runs. */
export interface ButtonUse {
  button: string;
  leg: PressLeg;
  activity: string;
  /** The command's (or macro's) name. */
  name: string;
  /** The device's name; "" for a command of this Wifi Device and a macro. */
  device: string;
  /** "config": a Wifi command, which gives the press up when another one
   *  takes it. "hub": anything else, replaced by the next Sync. */
  source: "config" | "hub";
}

/** The same thing in several activities, on one line. */
export interface ButtonUseGroup {
  name: string;
  device: string;
  source: "config" | "hub";
  activities: string[];
}

/** One press as the hub holds it. */
export interface HubPress {
  deviceId: number;
  commandId: number;
  button: string;
  leg: PressLeg;
  activity: string;
}

/** What the hub's activities do on their buttons, apart from what Wifi
 *  Commands put there (`fromConfig`): the config speaks for those. */
export function hubButtonUses(
  bundle: BackupBundlePayload | null,
  fromConfig: (press: HubPress) => boolean,
  buttonForCode: (code: number) => string,
): ButtonUse[] {
  const devices = new Map((bundle?.devices ?? []).map((entry) => [Number(entry?.device?.device_id), entry]));
  const out: ButtonUse[] = [];
  for (const entry of bundle?.activities ?? []) {
    const activityId = Number(entry?.device?.device_id);
    const activity = String(activityId);
    const add = (button: string, leg: PressLeg, deviceId: number, commandId: number) => {
      if (!deviceId || !commandId || fromConfig({ deviceId, commandId, button, leg, activity })) return;
      if (deviceId === activityId) {
        const macro = (entry.macros ?? []).find((row) => Number(row?.button_id) === commandId);
        out.push({ button, leg, activity, name: String(macro?.name || "").trim() || S().buttonUseMacro, device: "", source: "hub" });
        return;
      }
      const device = devices.get(deviceId);
      const command = (device?.commands ?? []).find((row) => Number(row?.command_id) === commandId);
      out.push({
        button,
        leg,
        activity,
        name: String(command?.name || "").trim() || TOOLS_CARD_STRINGS.common.commandFallback(commandId),
        device: String(device?.device?.name || "").trim(),
        source: "hub",
      });
    };
    for (const row of entry?.button_bindings ?? []) {
      const button = buttonForCode(Number(row?.button_id));
      if (!button) continue;
      const deviceId = Number(row?.device_id) || 0;
      add(button, "short", deviceId, Number(row?.command_id) || 0);
      add(button, "long", Number(row?.long_press_device_id) || deviceId, Number(row?.long_press_command_id) || 0);
    }
  }
  return out;
}

/** The presses the commands of a Wifi Device's config hold. */
export function configButtonUses(
  commands: ReadonlyArray<{ name: string; device_name: string; hard_button: string; button_leg: PressLeg; both_legs?: boolean; activities: readonly string[] }>,
): ButtonUse[] {
  return commands.filter((command) => command.hard_button).flatMap((command) =>
    (command.both_legs ? PRESS_LEGS : [command.button_leg]).flatMap((leg) => command.activities.map((activity) => ({
      button: command.hard_button,
      leg,
      activity: String(activity),
      name: command.name,
      device: command.device_name,
      source: "config" as const,
    }))));
}

/** True when the integration's copy of the hub covers these activities. */
export function buttonUsesKnown(bundle: BackupBundlePayload | null, activities: readonly string[]): boolean {
  const have = new Set((bundle?.activities ?? [])
    .filter((entry) => entry?.complete !== false)
    .map((entry) => String(Number(entry?.device?.device_id))));
  return Boolean(bundle) && activities.every((id) => have.has(id));
}

/** The uses of one press in these activities, one line per command. */
export function usesOfPress(uses: readonly ButtonUse[], button: string, leg: PressLeg, activities: readonly string[]): ButtonUseGroup[] {
  const groups = new Map<string, ButtonUseGroup>();
  for (const use of uses) {
    if (use.button !== button || use.leg !== leg || !activities.includes(use.activity)) continue;
    const key = [use.source, use.device, use.name].join("\u0000");
    const group = groups.get(key) ?? { name: use.name, device: use.device, source: use.source, activities: [] };
    if (!group.activities.includes(use.activity)) group.activities.push(use.activity);
    groups.set(key, group);
  }
  return [...groups.values()];
}

/** The press a newly tapped key starts on: the one that is free, and the
 *  one in use now when both or neither are. */
export function startingLeg(uses: readonly ButtonUse[], button: string, activities: readonly string[], current: PressLeg): PressLeg {
  const taken = (leg: PressLeg) => usesOfPress(uses, button, leg, activities).length > 0;
  if (taken("short") === taken("long")) return current;
  return taken("short") ? "long" : "short";
}

/** The keys in rows, as they are on the remote; "" is a gap. */
export function remoteKeyRows(isX2: boolean): string[][] {
  return [
    ["", "up", ""],
    ["left", "ok", "right"],
    ["", "down", ""],
    ["back", "home", "menu"],
    ...(isX2
      ? [["volup", "guide", "chup"], ["voldn", "mute", "chdn"], ["rew", "play", "fwd"], ["dvr", "pause", "exit"]]
      : [["volup", "mute", "chup"], ["voldn", "", "chdn"], ["rew", "pause", "fwd"]]),
    ["red", "green", "yellow", "blue"],
    ...(isX2 ? [["a", "b", "c"]] : []),
  ];
}

export interface ButtonPickerState {
  button: string;
  leg: PressLeg;
}

export interface ButtonPickerView {
  isX2: boolean;
  /** The activities the command goes in: the uses are for these. */
  activities: readonly string[];
  uses: readonly ButtonUse[];
  /** False when the integration has no copy of these activities: then only
   *  Wifi commands are known, and no press is called free. */
  known: boolean;
  /** The command has a button now, so it can be taken off. */
  hasButton: boolean;
}

export interface ButtonPickerContext {
  activityName(activityId: string): string;
  buttonLabel(button: string): string;
  buttonIcon(button: string): string;
  buttonColor(button: string): string;
}

/** The keys that carry letters on the remote itself. */
const LETTER_KEYS = new Set(["ok", "dvr", "exit", "a", "b", "c"]);

/** "Volume Up on Soundbar in Watch TV" */
export function describeButtonUse(use: ButtonUseGroup, activityName: (id: string) => string): string {
  const what = use.device ? S().buttonUseOnDevice(use.name, use.device) : use.name;
  return S().buttonUseIn(what, use.activities.map(activityName).join(", "));
}

export function renderButtonPickerDialog(
  state: ButtonPickerState,
  view: ButtonPickerView,
  ctx: ButtonPickerContext,
  handlers: {
    onPick: (button: string) => void;
    onLeg: (leg: PressLeg) => void;
    onCancel: () => void;
    onClear: () => void;
    onDone: () => void;
  },
) {
  const title = S().buttonPickerTitle;
  const names = view.activities.map((id) => ctx.activityName(id)).join(", ");
  const legs = (button: string) => PRESS_LEGS.map((leg) => ({ leg, uses: usesOfPress(view.uses, button, leg, view.activities) }));
  // A dot is a key with no free press. In a full activity nearly each key
  // does something on its short press, so that alone would say little.
  const isFull = (button: string) => legs(button).every((press) => press.uses.length > 0);
  const rows = remoteKeyRows(view.isX2);
  const anyFull = rows.flat().some((button) => button && isFull(button));
  const key = (button: string) => {
    if (!button) return html`<span></span>`;
    const label = ctx.buttonLabel(button);
    const full = isFull(button);
    const color = ctx.buttonColor(button);
    return html`<button class="wm-key ${state.button === button ? "on" : ""}" data-key=${button} title=${label}
      aria-pressed=${String(state.button === button)} aria-label=${full ? S().buttonKeyFull(label) : label}
      @click=${() => handlers.onPick(button)}>
      ${LETTER_KEYS.has(button)
        ? html`<span class="wm-key-letter">${label}</span>`
        : html`<ha-icon icon=${ctx.buttonIcon(button)} style=${color ? `color:${color}` : ""}></ha-icon>`}
      ${full ? html`<span class="wm-key-dot"></span>` : nothing}
    </button>`;
  };
  const press = ({ leg, uses }: { leg: PressLeg; uses: ButtonUseGroup[] }) => {
    const on = state.leg === leg;
    const lines = uses.map((use) => describeButtonUse(use, (id) => ctx.activityName(id)));
    return html`<button class="wm-press ${on ? "on" : ""}" role="radio" aria-checked=${String(on)} data-leg=${leg} @click=${() => handlers.onLeg(leg)}>
      <ha-icon icon=${on ? "mdi:radiobox-marked" : "mdi:radiobox-blank"}></ha-icon>
      <span class="wm-press-text">
        <span>${leg === "long" ? S().longPress : S().shortPress}</span>
        ${lines.length
          ? lines.map((line) => html`<small class=${on ? "wm-press-replaces" : ""}>${on ? S().pressReplaces(line) : S().pressNow(line)}</small>`)
          : view.known ? html`<small>${S().pressFree}</small>` : nothing}
      </span>
    </button>`;
  };
  return html`
    <div class="modal-backdrop" @click=${handlers.onCancel}>
      <div class="dialog wm-dialog wm-button-dialog" role="dialog" aria-label=${title} @click=${(event: Event) => event.stopPropagation()}>
        <div class="dialog-header">
          <div class="dialog-title">${title}</div>
          <button class="dialog-close" aria-label=${TOOLS_CARD_STRINGS.common.closeAria} @click=${handlers.onCancel}><ha-icon icon="mdi:close"></ha-icon></button>
        </div>
        <div class="dialog-body">
          ${anyFull ? html`<div class="wm-note"><span class="wm-key-dot wm-key-dot--inline"></span>${S().buttonPickerDot(names, view.activities.length > 1)}</div>` : nothing}
          <div class="wm-picker">
          <div class="wm-keypad" dir="ltr" role="group" aria-label=${title}>
            ${rows.map((row) => html`<div class="wm-key-row ${row.length === 4 ? "wm-key-row--four" : ""}">${row.map(key)}</div>`)}
          </div>
          <div class="wm-picked">
            ${state.button
              ? html`<div class="wm-press-head">${ctx.buttonLabel(state.button)}</div>
                <div class="wm-presses" role="radiogroup" aria-label=${S().pressLegLabel}>${legs(state.button).map(press)}</div>`
              : html`<div class="wm-note">${S().buttonPickerHint}</div>`}
            ${view.known ? nothing : html`<div class="wm-info"><ha-icon icon="mdi:information-outline"></ha-icon><span>${S().buttonPickerUnknown}</span></div>`}
          </div>
          </div>
        </div>
        <div class="dialog-footer">
          <div class="dialog-footer-note">${view.hasButton
            ? html`<button class="dialog-btn" @click=${handlers.onClear}>${S().noButton}</button>`
            : nothing}</div>
          <div class="dialog-footer-actions">
            <button class="dialog-btn" @click=${handlers.onCancel}>${TOOLS_CARD_STRINGS.common.cancel}</button>
            <button class="dialog-btn dialog-btn-primary" ?disabled=${!state.button} @click=${handlers.onDone}>${S().useButton}</button>
          </div>
        </div>
      </div>
    </div>
  `;
}

export const buttonPickerStyles = css`
  /* Side by side where there is room, so the presses are in sight. */
  .wm-picker { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 220px), 1fr)); gap: 14px 22px; align-items: center; margin-top: 12px; }
  .wm-keypad { display: grid; gap: 6px; width: 100%; max-width: 300px; justify-self: center; }
  .wm-picked { min-width: 0; }
  .wm-key-row { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 6px; }
  .wm-key-row--four { grid-template-columns: repeat(4, minmax(0, 1fr)); }
  .wm-key { position: relative; display: inline-flex; align-items: center; justify-content: center; min-height: 42px; padding: 0; border: 1px solid var(--divider-color); border-radius: 10px; background: var(--ha-card-background, var(--card-background-color)); color: var(--primary-text-color); font: inherit; cursor: pointer; }
  .wm-key:hover { border-color: var(--primary-color); }
  .wm-key ha-icon { --mdc-icon-size: 20px; }
  .wm-key-letter { font-weight: 700; }
  .wm-key.on { border-color: var(--primary-color); box-shadow: 0 0 0 1px var(--primary-color); background: color-mix(in srgb, var(--primary-color) 16%, transparent); }
  .wm-key-dot { position: absolute; top: 5px; inset-inline-end: 5px; width: 7px; height: 7px; border-radius: 50%; background: var(--warning-color, #f59e0b); }
  .wm-key-dot--inline { position: static; display: inline-block; margin-inline-end: 8px; }
  .wm-press-head { font-size: 15px; font-weight: 700; margin-bottom: 8px; }
  .wm-presses { display: grid; gap: 6px; }
  .wm-press { display: flex; align-items: flex-start; gap: 10px; width: 100%; padding: 9px 12px; border: 1px solid var(--divider-color); border-radius: 9px; background: none; color: var(--primary-text-color); font: inherit; text-align: start; cursor: pointer; }
  .wm-press.on { border-color: var(--primary-color); background: color-mix(in srgb, var(--primary-color) 10%, transparent); }
  .wm-press ha-icon { --mdc-icon-size: 20px; flex: 0 0 auto; color: var(--secondary-text-color); }
  .wm-press.on ha-icon { color: var(--primary-color); }
  .wm-press-text { flex: 1; min-width: 0; display: grid; gap: 2px; font-size: 15px; font-weight: 500; overflow-wrap: anywhere; }
  .wm-press-text small { font-size: 13px; font-weight: 400; line-height: 1.4; color: var(--secondary-text-color); }
  .wm-press-text small.wm-press-replaces { color: color-mix(in srgb, var(--warning-color, #b58a00) 40%, var(--primary-text-color)); }
  .wm-button-dialog .wm-info { margin-top: 12px; }
`;
