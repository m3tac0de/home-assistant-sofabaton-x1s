// Views of the one-record-per-command Wifi model (Wifi Commands redesign,
// docs/internal/wifi-commands-redesign-plan.md section 5). Pure render
// functions: the Wifi Commands tab owns the state and passes callbacks, as
// the editors' detail view does.

import { css, html, nothing, type TemplateResult } from "lit";
import { TOOLS_CARD_STRINGS } from "../strings";
import { buttonTakeover } from "../shared/hub-rules";
import { actionSummary, type ActionDescription } from "../shared/utils/action-description";
import { sameAction, suggestCommandName } from "../shared/utils/command-name";
import { describeButtonUse, usesOfPress, type ButtonUse, type ButtonUseGroup } from "./wifi-button-picker";

/** One command of the new model (the store's `wifi.commands` row). */
export interface WifiModelCommand {
  slot: number;
  name: string;
  action?: Record<string, unknown> | null;
  add_as_favorite?: boolean;
  activities?: string[];
  hard_button?: string;
  button_leg?: "short" | "long";
  input_activity_id?: string;
}

/** Why an entry is kept by the upgrade: something outside Wifi Commands
 *  points at it (redesign plan D5). */
export interface WifiUpgradeReason {
  kind: "favorite" | "button" | "macro" | "device_page" | string;
  activity_id?: number;
  button_id?: number;
  press?: "short" | "long";
  macro_id?: number;
}

export interface WifiUpgradeEntry {
  command_id: number;
  name: string;
  kind: string;
  reasons?: WifiUpgradeReason[];
}

export interface WifiSensorChange {
  command_id: number;
  before_state: string;
  before_press_type?: "short" | "long";
  after_state: string;
  /** "short" for an entry whose long press was off: it stays as a regular
   *  command. A long press that works keeps "long". */
  after_press_type?: "short" | "long";
}

/** A long press of the 10-slot layout, which becomes a command of its own. */
export interface WifiUpgradeLongPress {
  command_id: number;
  /** The command on the same button's short press. */
  short_command_id: number;
  hard_button: string;
  activities: string[];
  name: string;
}

/** command_config/upgrade_plan, and the local preview a 10-slot device's
 *  payload carries. */
export interface WifiUpgradePreview {
  device_key: string;
  device_name: string;
  deployed: boolean;
  transport: string;
  source_fingerprint: string;
  removed: WifiUpgradeEntry[];
  kept: WifiUpgradeEntry[];
  sensor_changes: WifiSensorChange[];
  long_presses: WifiUpgradeLongPress[];
  repeats_become_hold: boolean;
  command_count: number;
  commands?: WifiModelCommand[];
  kind?: "device" | "events";
  capacity?: number;
}

/** What the views need from the tab: names and labels it already knows. */
export interface WifiModelViewContext {
  activityName(activityId: string): string;
  /** "red" -> "RED" (the tab's key labels). */
  buttonLabel(hardButton: string): string;
  buttonIcon(hardButton: string): string;
  buttonColor(hardButton: string): string;
  /** A hub key code (a reason's button_id) -> its label. */
  buttonCodeLabel(code: number): string;
  /** The Action in Home Assistant's words, or null when the command has
   *  none and only fires the sensor. */
  describeAction(action: unknown): ActionDescription | null;
  /** A command name as this hub can hold it. */
  storableName(name: string): string;
}

const S = () => TOOLS_CARD_STRINGS.wifiCommands;

export function commandName(command: Pick<WifiModelCommand, "slot" | "name">): string {
  return String(command.name || "").trim() || TOOLS_CARD_STRINGS.common.commandFallback(command.slot + 1);
}

function activityScope(command: WifiModelCommand, ctx: WifiModelViewContext): string {
  const acts = (command.activities || []).filter((a) => String(a).trim());
  if (!acts.length) return "";
  return acts.length === 1 ? S().chipInActivity(ctx.activityName(String(acts[0]))) : S().chipInActivities(acts.length);
}

/** The placement chips of a command: favorite, button and press, the
 *  activities they apply in. */
export function renderPlacementChips(command: WifiModelCommand, ctx: WifiModelViewContext): TemplateResult | typeof nothing {
  const button = String(command.hard_button || "").trim();
  const favorite = Boolean(command.add_as_favorite) && (command.activities || []).length > 0;
  const scope = activityScope(command, ctx);
  if (!favorite && !button) return nothing;
  const long = command.button_leg === "long";
  const color = button ? ctx.buttonColor(button) : "";
  return html`<div class="wm-chips">
    ${favorite ? html`<span class="wm-chip"><ha-icon class="wm-fav" icon="mdi:heart"></ha-icon>${S().chipFavorite}</span>` : nothing}
    ${button ? html`<span class="wm-chip">
      <ha-icon icon=${long ? "mdi:timer-sand-full" : ctx.buttonIcon(button)} style=${color && !long ? `color:${color}` : ""}></ha-icon>${long
        ? S().chipLongPress(ctx.buttonLabel(button))
        : S().chipShortPress(ctx.buttonLabel(button))}</span>` : nothing}
    ${scope ? html`<span class="wm-chip wm-chip--scope">${scope}</span>` : nothing}
  </div>`;
}

/** One command as a read-only card, for the page of a device that still has
 *  to be upgraded: there is no dialog to look a placement up in. */
export function renderModelCommandCard(command: WifiModelCommand, ctx: WifiModelViewContext) {
  const action = ctx.describeAction(command.action);
  return html`<div class="wm-card">
    <span class="wm-card-name">${commandName(command)}</span>
    ${renderPlacementChips(command, ctx)}
    ${action
      ? html`<span class="wm-action">${actionSummary(action).text}</span>`
      : html`<span class="wm-action wm-action--sensor">${S().firesSensor}</span>`}
  </div>`;
}

/** The preview with a name for each command a long press becomes: the user's
 *  own (`edited`, by command id), else what its Action does. The plan's
 *  "<name> Long Press" stays where the Action gives no better one. */
export function withLongPressNames(
  preview: WifiUpgradePreview,
  ctx: WifiModelViewContext,
  edited: Record<number, string> = {},
): WifiUpgradePreview {
  const commands = [...(preview.commands || [])];
  const at = (id: number) => commands.findIndex((command) => command.slot + 1 === id);
  const names = new Map<number, string>();
  for (const entry of preview.long_presses || []) {
    const index = at(entry.command_id);
    if (index < 0) continue;
    const command = commands[index];
    const action = ctx.describeAction(command.action);
    const short = commands[at(entry.short_command_id)];
    const suggested = sameAction(action, ctx.describeAction(short?.action))
      ? ""
      : suggestCommandName(command.action, action, {
          storable: ctx.storableName,
          taken: commands.filter((other) => other !== command).map(commandName),
        });
    names.set(entry.command_id, suggested || entry.name);
    commands[index] = { ...command, name: suggested || entry.name };
  }
  if (!names.size) return preview;
  // Typed names last, so that typing one never changes the suggested others.
  for (const id of names.keys()) {
    if (edited[id] == null) continue;
    names.set(id, edited[id]);
    commands[at(id)] = { ...commands[at(id)], name: edited[id] };
  }
  const named = <T extends { command_id: number; name: string }>(entry: T): T =>
    names.has(entry.command_id) ? { ...entry, name: names.get(entry.command_id)! } : entry;
  return {
    ...preview,
    commands,
    kept: preview.kept.map(named),
    long_presses: preview.long_presses.map(named),
    sensor_changes: preview.sensor_changes.map((change) => names.has(change.command_id)
      ? { ...change, after_state: `${preview.device_name}/${names.get(change.command_id)!.trim()}/longpress` }
      : change),
  };
}

/** The read-only page of a device still on the 10-slot layout: one line on
 *  what the upgrade does, its button, and the commands as they will be
 *  (redesign plan N1). */
export function renderLegacyUpgradeBody(
  plan: WifiUpgradePreview | null | undefined,
  ctx: WifiModelViewContext,
  state: { showUnused: boolean; disabled: boolean; onToggleUnused: () => void; onUpgrade: () => void },
) {
  const preview = plan ? withLongPressNames(plan, ctx) : null;
  const commands = preview?.commands || [];
  const removed = preview?.removed || [];
  const onHub = preview?.deployed !== false;
  return html`
    <div class="wm-upgrade-notice">
      <ha-icon icon="mdi:arrow-up-circle-outline"></ha-icon>
      <div class="wm-upgrade-notice-copy">
        <div>${S().upgradeNotice}</div>
        <button class="wm-upgrade-btn" ?disabled=${state.disabled} @click=${state.onUpgrade}>
          <ha-icon icon="mdi:arrow-up-circle-outline"></ha-icon><span>${S().upgradeNoticeButton}</span>
        </button>
      </div>
    </div>
    <div class="wm-section-title">${S().upgradeCommandsAfter}</div>
    <div class="wm-list">${commands.map((command) => renderModelCommandCard(command, ctx))}</div>
    ${removed.length
      ? html`<button class="wm-link" @click=${state.onToggleUnused}>${state.showUnused
          ? S().upgradeHideUnused
          : S().upgradeShowUnused(removed.length, onHub)}</button>
        ${state.showUnused
          ? html`<div class="wm-unused">
              <div class="wm-note">${onHub ? S().upgradeUnusedNote : S().upgradeLeftOutNote}</div>
              <div class="wm-name-chips">${removed.map((entry) => html`<span class="wm-name-chip">${entry.name}</span>`)}</div>
            </div>`
          : nothing}`
      : nothing}
  `;
}

export function reasonText(reason: WifiUpgradeReason, ctx: WifiModelViewContext): string {
  const activity = reason.activity_id != null ? ctx.activityName(String(reason.activity_id)) : "";
  const button = reason.button_id != null ? ctx.buttonCodeLabel(Number(reason.button_id)) : "";
  switch (reason.kind) {
    case "favorite": return S().upgradeReasonFavorite(activity);
    case "button": return reason.press === "long" ? S().upgradeReasonLongPress(button, activity) : S().upgradeReasonButton(button, activity);
    case "macro": return S().upgradeReasonMacro(activity);
    case "input": return S().upgradeReasonInput(activity);
    case "device_page": return S().upgradeReasonDevicePage(button);
    default: return activity;
  }
}

export interface WifiUpgradeDialogState {
  /** The device's name for the title; null for the Wifi Events device. */
  deviceName: string | null;
  loading: boolean;
  error: string;
  preview: WifiUpgradePreview | null;
  removedExpanded: boolean;
  /** Names typed for the commands the long presses become, by command id. */
  names?: Record<number, string>;
}

const REMOVED_SHOWN = 8;

/** The upgrade preview (redesign plan 4.2): what goes from the hub, what
 *  stays and why, how presses show in the Wifi Commands sensor, and what a
 *  long press does on the remote. Upgrade and Cancel. */
export function renderUpgradeDialog(
  state: WifiUpgradeDialogState,
  ctx: WifiModelViewContext,
  handlers: {
    onCancel: () => void;
    onConfirm: () => void;
    onExpandRemoved: () => void;
    nameField: (commandId: number, name: string) => unknown;
  },
) {
  const preview = state.preview ? withLongPressNames(state.preview, ctx, state.names) : null;
  const events = preview?.kind === "events" || state.deviceName == null;
  const removed = preview?.removed || [];
  const shownRemoved = state.removedExpanded ? removed : removed.slice(0, REMOVED_SHOWN);
  // A device that was never synced has nothing on the hub to remove.
  const onHub = preview?.deployed !== false;
  // The Kept section excludes new long-press commands. Only the plan's
  // total tells us whether the automatic Sync will delete the device.
  const deletesDevice = !events && preview?.deployed && preview.command_count === 0;
  const changes = preview?.sensor_changes || [];
  const turnsRegular = changes.filter((change) => change.after_press_type === "short");
  const longPresses = preview?.long_presses || [];
  const fromLongPress = new Set(longPresses.map((entry) => entry.command_id));
  const kept = (preview?.kept || []).filter((entry) => !fromLongPress.has(entry.command_id));
  const unnamed = longPresses.some((entry) => !entry.name.trim());
  const title = events ? S().upgradeEventsTitle : S().upgradeDialogTitle(String(state.deviceName));
  return html`
    <div class="modal-backdrop" @click=${handlers.onCancel}>
      <div class="dialog wm-dialog" role="dialog" aria-label=${title} @click=${(event: Event) => event.stopPropagation()}>
        <div class="dialog-header">
          <div class="dialog-title">${title}</div>
          <button class="dialog-close" aria-label=${TOOLS_CARD_STRINGS.common.closeAria} @click=${handlers.onCancel}><ha-icon icon="mdi:close"></ha-icon></button>
        </div>
        <div class="dialog-body">
          <div class="dialog-text">${events ? S().upgradeEventsIntro : S().upgradeDialogIntro}</div>
          ${state.loading
            ? html`<div class="wm-note">${S().upgradeReading}</div>`
            : state.error
              ? html`<div class="wm-error" role="alert">${state.error}</div>`
              : preview
                ? html`
                  ${deletesDevice
                    ? html`<div class="wm-warn" role="alert"><ha-icon icon="mdi:alert-outline"></ha-icon><span>${S().upgradeDeletesDevice(preview.device_name)}</span></div>`
                    : nothing}
                  ${longPresses.length
                    ? html`<section class="wm-box">
                        <div class="wm-box-title"><ha-icon icon="mdi:timer-sand-full"></ha-icon>${S().upgradeLongPressTitle(longPresses.length)}</div>
                        <div class="wm-note">${S().upgradeLongPressNote}</div>
                        ${longPresses.map((entry) => {
                          const command = preview.commands?.find((item) => item.slot + 1 === entry.command_id);
                          return html`<div class="wm-long-press">
                            ${handlers.nameField(entry.command_id, entry.name)}
                            <div class="wm-note">${actionSummary(ctx.describeAction(command?.action)).text}</div>
                            ${command ? renderPlacementChips(command, ctx) : nothing}
                          </div>`;
                        })}
                      </section>`
                    : nothing}
                  ${onHub || removed.length ? html`<section class="wm-box">
                    <div class="wm-box-title"><ha-icon icon="mdi:minus-circle-outline"></ha-icon>${onHub
                      ? S().upgradeRemovedTitle(removed.length)
                      : S().upgradeLeftOutTitle(removed.length)}</div>
                    ${removed.length
                      ? html`<div class="wm-note">${events
                          ? S().upgradeRemovedNoteEvents
                          : onHub ? S().upgradeRemovedNote : S().upgradeLeftOutNote}</div>
                        <div class="wm-name-chips">
                          ${shownRemoved.map((entry) => html`<span class="wm-name-chip">${entry.name}</span>`)}
                          ${removed.length > shownRemoved.length
                            ? html`<button class="wm-link" @click=${handlers.onExpandRemoved}>${S().upgradeRemovedMore(removed.length - shownRemoved.length)}</button>`
                            : nothing}
                        </div>`
                      : html`<div class="wm-note">${S().upgradeRemovedNone}</div>`}
                  </section>` : nothing}
                  <section class="wm-box">
                    <div class="wm-box-title"><ha-icon icon="mdi:check"></ha-icon>${S().upgradeKeptTitle(kept.length)}</div>
                    <ul class="wm-kept">
                      ${kept.map((entry) => html`<li>
                        <span>${entry.name}</span>
                        ${entry.reasons?.length
                          ? html`<div class="wm-note">${S().upgradeKeptBecause(entry.reasons.map((r) => reasonText(r, ctx)).join(", "))}</div>`
                          : nothing}
                      </li>`)}
                    </ul>
                  </section>
                  ${!deletesDevice && (changes.length || preview.repeats_become_hold)
                    ? html`<section class="wm-box">
                        <div class="wm-box-title"><ha-icon icon="mdi:information-outline"></ha-icon>${S().upgradeSensorTitle}</div>
                        ${changes.length
                          ? html`${changes.map((change) => html`<div class="wm-states">
                              <strong>${S().upgradeBefore(change.before_press_type)}</strong>
                              <div class="wm-state-before">${change.before_state}</div>
                              <strong>${S().upgradeAfter(change.after_press_type)}</strong>
                              <div class="wm-state-after">${change.after_state}</div>
                            </div>`)}
                            ${turnsRegular.length < changes.length
                              ? html`<div class="wm-warn"><ha-icon icon="mdi:alert-outline"></ha-icon><span>${S().upgradeSensorLongPress}</span></div>`
                              : nothing}
                            ${turnsRegular.length
                              ? html`<div class="wm-warn"><ha-icon icon="mdi:alert-outline"></ha-icon><span>${S().upgradeSensorRegular}</span></div>`
                              : nothing}`
                          : nothing}
                        ${preview.repeats_become_hold
                          ? html`<div class="wm-warn"><ha-icon icon="mdi:alert-outline"></ha-icon><span>${S().upgradeSensorHold}</span></div>`
                          : nothing}
                      </section>`
                    : nothing}
                `
                : nothing}
        </div>
        <div class="dialog-footer">
          <div class="dialog-footer-note"></div>
          <div class="dialog-footer-actions">
            <button class="dialog-btn" @click=${handlers.onCancel}>${TOOLS_CARD_STRINGS.common.cancel}</button>
            <button class="dialog-btn dialog-btn-primary" ?disabled=${state.loading || Boolean(state.error) || !preview || unnamed} @click=${handlers.onConfirm}>${S().upgradeAction}</button>
          </div>
        </div>
      </div>
    </div>
  `;
}

// ── The editable device page (redesign plan R4c) ────────────────────

/** A record a sync left on the hub because something outside Wifi Commands
 *  points at it (D5); from the sync's `kept_records`. */
export interface WifiKeptRecord {
  command_id: number;
  name: string;
  reasons?: WifiUpgradeReason[];
}

/** A device without commands: one sentence on what a command is, one
 *  button (redesign plan section 2, goal 2). */
export function renderEmptyCommands(options: { disabled: boolean; onAdd: () => void }) {
  return html`<div class="wm-empty">
    <div>${S().emptyCommandsText}</div>
    <button class="wm-add" ?disabled=${options.disabled} @click=${options.onAdd}>
      <ha-icon icon="mdi:plus"></ha-icon><span>${S().emptyCommandsButton}</span>
    </button>
  </div>`;
}

/** What goes with a command when it is removed: its favorite, its button
 *  (in its activities, or on the device's own page), the power it switches. */
export function removeConsequences(
  command: WifiModelCommand,
  ctx: WifiModelViewContext,
  power: { on: number | null; off: number | null },
  options: { devicePageLongPress: boolean } = { devicePageLongPress: true },
): string[] {
  const out: string[] = [];
  const acts = (command.activities || []).map((a) => ctx.activityName(String(a))).join(", ");
  if (command.add_as_favorite && acts) out.push(S().removeGoesFavorite(acts));
  const button = String(command.hard_button || "").trim();
  const long = command.button_leg === "long";
  if (button && (acts || !long || options.devicePageLongPress)) {
    const label = long ? S().chipLongPress(ctx.buttonLabel(button)) : S().chipShortPress(ctx.buttonLabel(button));
    out.push(acts ? S().removeGoesButton(label, acts) : S().upgradeReasonDevicePage(label));
  }
  if (power.on === command.slot + 1) out.push(S().removeGoesPowerOn);
  if (power.off === command.slot + 1) out.push(S().removeGoesPowerOff);
  return out;
}

/** Our own confirm (no browser dialog): what goes with the command, and
 *  what the next Sync does on the hub. Without commands it deletes the
 *  device there, and the hub drops an activity that has no other device. */
export function renderRemoveCommandDialog(
  command: WifiModelCommand,
  ctx: WifiModelViewContext,
  power: { on: number | null; off: number | null },
  view: {
    deviceName: string;
    /** The device is on the hub, and so is this command's record. */
    deviceOnHub: boolean;
    commandOnHub: boolean;
    /** No other command is left on the device. */
    last: boolean;
    devicePageLongPress: boolean;
  },
  handlers: { onCancel: () => void; onConfirm: () => void },
) {
  const name = commandName(command);
  const goes = removeConsequences(command, ctx, power, view);
  const deletesDevice = view.last && view.deviceOnHub;
  return html`
    <div class="modal-backdrop" @click=${handlers.onCancel}>
      <div class="dialog small" role="dialog" aria-label=${S().removeCommandTitle(name)} @click=${(event: Event) => event.stopPropagation()}>
        <div class="dialog-header">
          <div class="dialog-title">${S().removeCommandTitle(name)}</div>
          <button class="dialog-close" aria-label=${TOOLS_CARD_STRINGS.common.closeAria} @click=${handlers.onCancel}><ha-icon icon="mdi:close"></ha-icon></button>
        </div>
        <div class="dialog-body">
          ${goes.length
            ? html`<div class="dialog-text">${S().removeCommandIntro}</div>
              <ul class="wm-kept">${goes.map((line) => html`<li>${line}</li>`)}</ul>`
            : nothing}
          ${deletesDevice
            ? html`<div class="wm-warn"><ha-icon icon="mdi:alert-outline"></ha-icon><span>${S().removeLastCommandNote(view.deviceName)}</span></div>`
            : html`<div class="wm-note">${view.commandOnHub ? S().removeCommandHubNote : S().removeCommandNotOnHub}</div>`}
        </div>
        <div class="dialog-footer">
          <div class="dialog-footer-note"></div>
          <div class="dialog-footer-actions">
            <button class="dialog-btn" @click=${handlers.onCancel}>${TOOLS_CARD_STRINGS.common.cancel}</button>
            <button class="dialog-btn dialog-btn-primary" @click=${handlers.onConfirm}>${S().removeCommandAction}</button>
          </div>
        </div>
      </div>
    </div>
  `;
}

/** After a sync: the records it left on the hub, and why. */
export function renderKeptNotice(kept: WifiKeptRecord[], ctx: WifiModelViewContext, onDismiss: () => void) {
  return html`<div class="wm-upgrade-notice wm-kept-notice" role="status">
    <ha-icon icon="mdi:information-outline"></ha-icon>
    <div class="wm-upgrade-notice-copy">
      <div><strong>${S().keptRecordsTitle}</strong></div>
      <div class="wm-note">${S().keptRecordsIntro}</div>
      <ul class="wm-kept">${kept.map((entry) => html`<li>${S().keptRecordsItem(
        entry.name,
        (entry.reasons || []).map((reason) => reasonText(reason, ctx)).join(", "),
      )}</li>`)}</ul>
      <button class="wm-link" @click=${onDismiss}>${S().keptRecordsDismiss}</button>
    </div>
  </div>`;
}

/** The command dialog's working copy (Wifi Commands redesign R4d). */
export interface WifiCommandDraft {
  /** null for a new command: the backend gives it the lowest free slot. */
  slot: number | null;
  name: string;
  action: Record<string, unknown> | null;
  add_as_favorite: boolean;
  activities: string[];
  hard_button: string;
  button_leg: "short" | "long";
}

export interface WifiCommandDialogState extends WifiCommandDraft {
  mode: "add" | "edit";
  error: string;
}

export function draftFromCommand(command: WifiModelCommand | null | undefined): WifiCommandDraft {
  const button = String(command?.hard_button || "").trim();
  return {
    slot: command ? command.slot : null,
    name: String(command?.name || ""),
    action: command?.action ? { ...command.action } : null,
    add_as_favorite: Boolean(command?.add_as_favorite),
    activities: (command?.activities || []).map(String).filter(Boolean),
    hard_button: button,
    button_leg: button && command?.button_leg === "long" ? "long" : "short",
  };
}

/** The stored row for a draft. Activities only mean something for a
 *  favorite or a button, so a command with neither keeps none. */
export function commandFromDraft(draft: WifiCommandDraft, original?: WifiModelCommand | null): WifiModelCommand {
  const placed = draft.add_as_favorite || Boolean(draft.hard_button);
  const row: Record<string, unknown> = {
    ...(original || {}),
    name: draft.name.trim(),
    action: draft.action ?? { action: "perform-action" },
    add_as_favorite: draft.add_as_favorite,
    activities: placed ? [...draft.activities] : [],
    hard_button: draft.hard_button,
    button_leg: draft.hard_button ? draft.button_leg : "short",
  };
  if (draft.slot != null) row.slot = draft.slot;
  else delete row.slot;
  return row as unknown as WifiModelCommand;
}

/** A command that may hold a button: another command of this device, or
 *  one of another Wifi Device (`index` is its slot, or its place in the
 *  10-slot layout). */
export interface WifiButtonHolder {
  device_key: string;
  device_name: string;
  model: number;
  index: number;
  name: string;
  hard_button: string;
  button_leg: "short" | "long";
  /** A 10-slot command with a long press of its own holds both presses. */
  both_legs?: boolean;
  long_action?: boolean;
  add_as_favorite: boolean;
  activities: string[];
}

export interface WifiTakeover {
  holder: WifiButtonHolder;
  /** The activities that change hands. */
  shared: string[];
  /** The holder loses the button outright (no activity left, or it is a
   *  favorite, whose activities are the same list). */
  whole: boolean;
  /** The holder's activities when it keeps the button elsewhere. */
  kept: string[];
}

export interface WifiDraftConflicts {
  /** This device's commands on the same button and press. */
  sameDevice: WifiTakeover[];
  /** Other Wifi Devices' commands on the same button and press. */
  otherDevices: WifiTakeover[];
  /** For a long press: what the button's short press runs in those
   *  activities (it stays). */
  shortPress: Array<{ name: string; activities: string[] }>;
  /** What the button's press does now outside Wifi Commands, in the draft's
   *  activities: the next Sync puts the command there instead. */
  hub: ButtonUseGroup[];
}

function takeoverOf(holder: WifiButtonHolder, activities: readonly string[], valid: Set<string> | null | undefined): WifiTakeover | null {
  const held = holder.activities.map(String).filter((id) => id !== "" && (!valid || valid.has(id)));
  const takeover = buttonTakeover({ favorite: holder.add_as_favorite, activities: held }, activities);
  return takeover ? { holder, shared: takeover.shared, whole: takeover.whole, kept: held.filter((id) => !takeover.shared.includes(id)) } : null;
}

/** Other Wifi Devices' commands that lose `button` in `activities` (issue
 *  #306). The hub keeps a short and a long press per button, each with its
 *  own device, so only a command on the same press gives way. */
export function otherDeviceTakeovers(
  holders: readonly WifiButtonHolder[],
  button: string,
  leg: "short" | "long" | "both",
  activities: readonly string[],
  valid?: Set<string> | null,
): WifiTakeover[] {
  if (!button || !activities.length) return [];
  return holders
    .filter((holder) => holder.hard_button === button && (leg === "both" || holder.both_legs || holder.button_leg === leg))
    .map((holder) => takeoverOf(holder, activities, valid))
    .filter((t): t is WifiTakeover => t !== null);
}

export function ownHolder(command: WifiModelCommand): WifiButtonHolder {
  return {
    device_key: "",
    device_name: "",
    model: 2,
    index: command.slot,
    name: String(command.name || ""),
    hard_button: String(command.hard_button || "").trim(),
    button_leg: command.button_leg === "long" ? "long" : "short",
    add_as_favorite: Boolean(command.add_as_favorite),
    activities: (command.activities || []).map(String),
  };
}

/** What saving the draft changes elsewhere, in the dialog's words. */
export function draftConflicts(
  draft: WifiCommandDraft,
  own: readonly WifiModelCommand[],
  others: readonly WifiButtonHolder[],
  valid?: Set<string> | null,
  hubUses: readonly ButtonUse[] = [],
): WifiDraftConflicts {
  const button = draft.hard_button;
  const acts = draft.activities;
  const peers = own.filter((command) => command.slot !== draft.slot).map(ownHolder);
  const sameDevice = button && acts.length
    ? peers
      .filter((holder) => holder.hard_button === button && holder.button_leg === draft.button_leg)
      .map((holder) => takeoverOf(holder, acts, valid))
      .filter((t): t is WifiTakeover => t !== null)
    : [];
  const shortPress = button && draft.button_leg === "long" && acts.length
    ? peers
      .filter((holder) => holder.hard_button === button && holder.button_leg === "short")
      .map((holder) => ({ name: holder.name, activities: holder.activities.filter((id) => acts.includes(id) && (!valid || valid.has(id))) }))
      .filter((line) => line.activities.length > 0)
    : [];
  return {
    sameDevice,
    otherDevices: otherDeviceTakeovers(others, button, draft.button_leg, acts, valid),
    shortPress: [
      ...shortPress,
      ...(button && draft.button_leg === "long"
        ? usesOfPress(hubUses, button, "short", acts).map((use) => ({
          name: use.device ? S().buttonUseOnDevice(use.name, use.device) : use.name,
          activities: use.activities,
        }))
        : []),
    ],
    hub: button ? usesOfPress(hubUses, button, draft.button_leg, acts) : [],
  };
}

/** This device's commands after saving the draft: the takeovers applied
 *  to the others, the draft in its place (or added at the end). */
export function applyDraftToCommands(
  own: readonly WifiModelCommand[],
  draft: WifiCommandDraft,
  conflicts: WifiDraftConflicts,
): WifiModelCommand[] {
  const takeovers = new Map(conflicts.sameDevice.map((t) => [t.holder.index, t]));
  const next = own.map((command) => {
    if (command.slot === draft.slot) return commandFromDraft(draft, command);
    const takeover = takeovers.get(command.slot);
    if (!takeover) return command;
    return takeover.whole
      ? { ...command, hard_button: "", button_leg: "short" as const }
      : { ...command, activities: [...takeover.kept] };
  });
  if (draft.slot == null || !own.some((command) => command.slot === draft.slot)) next.push(commandFromDraft(draft));
  return next;
}

function joinNames(ids: readonly string[], ctx: WifiModelViewContext) {
  return ids.map((id) => ctx.activityName(id)).join(", ");
}

/** A paired slot can keep its Action while it still has a button in
 *  another activity. Removing the last binding would orphan the Action. */
function needsUpgrade(t: WifiTakeover): boolean {
  return t.whole && Boolean(t.holder.both_legs && t.holder.long_action);
}

function missingActivity(draft: WifiCommandDraft, devicePageLongPress: boolean): boolean {
  return !devicePageLongPress && Boolean(draft.hard_button) && draft.button_leg === "long" && !draft.activities.length;
}

/** Also checked on Enter, which bypasses the Save button. */
export function placementBlocked(draft: WifiCommandDraft, conflicts: WifiDraftConflicts, devicePageLongPress: boolean): boolean {
  return missingActivity(draft, devicePageLongPress) || conflicts.otherDevices.some(needsUpgrade);
}

function takeoverTexts(t: WifiTakeover, draft: WifiCommandDraft, ctx: WifiModelViewContext): string[] {
  const { name, device_name: device } = t.holder;
  const button = ctx.buttonLabel(draft.hard_button);
  const also = t.whole && t.kept.length > 0;
  if (t.holder.both_legs) {
    const affected = joinNames(also ? [...t.shared, ...t.kept] : t.shared, ctx);
    if (needsUpgrade(t)) return [S().takeoverUpgrade(name, device, button, affected)];
    return [S().takeoverBoth(name, device, button, affected), ...(t.holder.add_as_favorite ? [S().staysFavorite(name)] : [])];
  }
  return [
    device
      ? S().replacesFromDeviceIn(name, device, t.shared.map((id) => ctx.activityName(id)))
      : S().replacesOnPress(name, button, draft.button_leg === "long", joinNames(t.shared, ctx)),
    ...(also ? [S().takeoverAlso(name, joinNames(t.kept, ctx))] : []),
  ];
}

/** The dialog's notes on the remote placement: the long-press notes, the
 *  activities hints, the replaces lines and the short press that stays. */
export function placementNotes(
  draft: WifiCommandDraft,
  conflicts: WifiDraftConflicts,
  ctx: WifiModelViewContext,
  options: { devicePageLongPress: boolean },
): Array<{ tone: "info" | "warn"; text: string }> {
  const notes: Array<{ tone: "info" | "warn"; text: string }> = [];
  const button = draft.hard_button;
  const long = Boolean(button) && draft.button_leg === "long";
  const label = button ? ctx.buttonLabel(button) : "";
  // Without an activity a button works on the device's page, except a long
  // press where that page doesn't use them (X2): the Sync leaves it out.
  const nowhere = missingActivity(draft, options.devicePageLongPress);
  if (long && !nowhere) notes.push({ tone: "info", text: S().longPressNote });
  if (nowhere) notes.push({ tone: "warn", text: S().longPressNeedsActivity });
  else if (long && !options.devicePageLongPress) notes.push({ tone: "info", text: S().longPressDevicePageNote });
  if (draft.add_as_favorite && !draft.activities.length) notes.push({ tone: "info", text: S().pickFavoriteActivities });
  if (button && !draft.activities.length && !nowhere) notes.push({ tone: "info", text: S().buttonDevicePageOnly });
  for (const t of [...conflicts.sameDevice, ...conflicts.otherDevices]) {
    notes.push(...takeoverTexts(t, draft, ctx).map((text) => ({ tone: "warn" as const, text })));
  }
  for (const use of conflicts.hub) {
    notes.push({ tone: "warn", text: S().pressReplaces(describeButtonUse(use, (id) => ctx.activityName(id))) });
  }
  for (const line of conflicts.shortPress) {
    notes.push({ tone: "info", text: S().shortPressContext(label, joinNames(line.activities, ctx), line.name) });
  }
  return notes;
}

/** The command's Action in one field; the editor behind it has a dialog of
 *  its own, since a filled-in Action can take several screens. */
function renderActionField(state: WifiCommandDialogState, ctx: WifiModelViewContext, onEdit: () => void) {
  const action = ctx.describeAction(state.action);
  const targets = (action?.targets ?? []).map((target) => (target.missing ? S().targetNotFound(target.name) : target.name)).join(", ");
  const missing = (action?.targets ?? []).some((target) => target.missing);
  return html`<button class="wm-action-field" @click=${onEdit}>
    <ha-icon icon=${action?.icon ?? "mdi:plus"}></ha-icon>
    <span class="wm-action-field-text">
      <span>${action?.name ?? S().addAction}</span>
      ${action
        ? targets ? html`<small class=${missing ? "wm-missing" : ""}>${targets}</small>` : nothing
        : html`<small>${S().noActionHint}</small>`}
    </span>
    <ha-icon class="rtl-flip" icon="mdi:chevron-right"></ha-icon>
  </button>`;
}

/** The command's button and press in one field; the picker behind it shows
 *  the remote's keys and what each does now. */
function renderButtonField(state: WifiCommandDialogState, ctx: WifiModelViewContext, free: boolean, onEdit: () => void) {
  const button = state.hard_button;
  const color = button ? ctx.buttonColor(button) : "";
  const label = button ? ctx.buttonLabel(button) : "";
  return html`<button class="wm-action-field wm-button-field" @click=${onEdit}>
    <ha-icon icon=${button ? ctx.buttonIcon(button) : "mdi:gesture-tap-button"} style=${color ? `color:${color}` : ""}></ha-icon>
    <span class="wm-action-field-text">
      <span>${button ? (state.button_leg === "long" ? S().chipLongPress(label) : S().chipShortPress(label)) : S().noButton}</span>
      ${button ? (free ? html`<small>${S().pressWasFree}</small>` : nothing) : html`<small>${S().pickButton}</small>`}
    </span>
    <ha-icon class="rtl-flip" icon="mdi:chevron-right"></ha-icon>
  </button>`;
}

/** What the activities under it are for: "Favorite and Blue long press in
 *  these activities". */
export function placementLabel(draft: Pick<WifiCommandDraft, "add_as_favorite" | "hard_button" | "button_leg">, ctx: Pick<WifiModelViewContext, "buttonLabel">): string {
  const label = draft.hard_button ? ctx.buttonLabel(draft.hard_button) : "";
  const press = draft.button_leg === "long" ? S().chipLongPress(label) : S().chipShortPress(label);
  if (!label) return S().placedFavorite;
  return draft.add_as_favorite ? S().placedFavoriteAndButton(press) : S().placedButton(press);
}

/** Home Assistant's Action editor on its own: nothing is kept before Done,
 *  and nothing is saved before the command's Save. */
export function renderCommandActionDialog(
  state: { name: string; hasAction: boolean },
  editor: unknown,
  handlers: { onCancel: () => void; onDone: () => void; onRemove: () => void },
) {
  const name = state.name.trim();
  const title = name ? S().commandActionTitle(name) : S().newCommandActionTitle;
  return html`
    <div class="modal-backdrop" @click=${handlers.onCancel}>
      <div class="dialog wm-dialog wm-action-dialog" role="dialog" aria-label=${title} @click=${(event: Event) => event.stopPropagation()}>
        <div class="dialog-header">
          <div class="dialog-title">${title}</div>
          <button class="dialog-close" aria-label=${TOOLS_CARD_STRINGS.common.closeAria} @click=${handlers.onCancel}><ha-icon icon="mdi:close"></ha-icon></button>
        </div>
        <div class="dialog-body">${editor}</div>
        <div class="dialog-footer">
          <div class="dialog-footer-note">${state.hasAction
            ? html`<button class="dialog-btn wm-danger" @click=${handlers.onRemove}>${S().removeAction}</button>`
            : nothing}</div>
          <div class="dialog-footer-actions">
            <button class="dialog-btn" @click=${handlers.onCancel}>${TOOLS_CARD_STRINGS.common.cancel}</button>
            <button class="dialog-btn dialog-btn-primary" @click=${handlers.onDone}>${S().done}</button>
          </div>
        </div>
      </div>
    </div>
  `;
}

/** The command dialog: name, an optional Action and the remote placement
 *  (favorite and one button share one activities list, which shows once
 *  there is something to put in them). `covered` while a dialog it opened
 *  is in front of it. */
export function renderCommandDialog(
  state: WifiCommandDialogState,
  ctx: WifiModelViewContext,
  view: {
    activities: Array<{ id: string; name: string }>;
    conflicts: WifiDraftConflicts;
    devicePageLongPress: boolean;
    /** A press picked in this dialog that nothing else had. */
    pressWasFree: boolean;
    covered: boolean;
  },
  // Lit renders whatever the tab hands in.
  fields: { nameField: unknown },
  handlers: {
    onCancel: () => void;
    onSave: () => void;
    onRemove?: () => void;
    onToggleFavorite: () => void;
    onEditButton: () => void;
    onToggleActivity: (activityId: string) => void;
    onEditAction: () => void;
  },
) {
  const title = state.mode === "add" ? S().addCommandTitle : S().editCommandTitle;
  const button = state.hard_button;
  const placed = state.add_as_favorite || Boolean(button);
  const selected = new Set(state.activities);
  const notes = placementNotes(state, view.conflicts, ctx, { devicePageLongPress: view.devicePageLongPress });
  return html`
    <div class="modal-backdrop ${view.covered ? "modal-backdrop--covered" : ""}" @click=${handlers.onCancel}>
      <div class="dialog wm-dialog" role="dialog" aria-label=${title} @click=${(event: Event) => event.stopPropagation()}>
        <div class="dialog-header">
          <div class="dialog-title">${title}</div>
          <button class="dialog-close" aria-label=${TOOLS_CARD_STRINGS.common.closeAria} @click=${handlers.onCancel}><ha-icon icon="mdi:close"></ha-icon></button>
        </div>
        <div class="dialog-body">
          <section class="wm-box">
            ${fields.nameField}
            <div class="wm-note">${S().commandNameHint}</div>
          </section>
          <section class="wm-box wm-action-box">
            <div class="wm-box-title"><ha-icon icon="mdi:play-circle-outline"></ha-icon>${S().action}</div>
            ${renderActionField(state, ctx, handlers.onEditAction)}
          </section>
          <section class="wm-box wm-remote-box">
            <div class="wm-box-title"><ha-icon icon="mdi:remote"></ha-icon>${S().onRemoteTitle}</div>
            <div class="wm-toggle-row">
              <ha-icon class="wm-fav" icon="mdi:heart"></ha-icon>
              <span>${S().chipFavorite}</span>
              <ha-switch .checked=${state.add_as_favorite} aria-label=${S().chipFavorite} @change=${handlers.onToggleFavorite}></ha-switch>
            </div>
            <div class="wm-field-label">${S().buttonField}</div>
            ${renderButtonField(state, ctx, view.pressWasFree, handlers.onEditButton)}
            ${placed
              ? html`<div class="wm-field-label wm-placed-label">${placementLabel(state, ctx)}</div>
                <div class="wm-acts">
                  ${view.activities.length
                    ? view.activities.map((activity) => html`
                      <button class="wm-act ${selected.has(activity.id) ? "on" : ""}" aria-pressed=${String(selected.has(activity.id))}
                        @click=${() => handlers.onToggleActivity(activity.id)}>${activity.name}</button>`)
                    : html`<div class="wm-note">${S().noActivitiesForHub}</div>`}
                </div>`
              : nothing}
            ${notes.map((note) => html`<div class=${note.tone === "warn" ? "wm-warn" : "wm-info"}>
              <ha-icon icon=${note.tone === "warn" ? "mdi:alert-outline" : "mdi:information-outline"}></ha-icon><span>${note.text}</span>
            </div>`)}
          </section>
        </div>
        <div class="dialog-footer">
          <div class="dialog-footer-note">${state.error ? html`<span class="wm-error" role="alert">${state.error}</span>` : nothing}</div>
          <div class="dialog-footer-actions">
            ${handlers.onRemove
              ? html`<button class="dialog-btn wm-danger" @click=${handlers.onRemove}>${S().removeCommandAction}</button>`
              : nothing}
            <button class="dialog-btn" @click=${handlers.onCancel}>${TOOLS_CARD_STRINGS.common.cancel}</button>
            <button class="dialog-btn dialog-btn-primary" ?disabled=${placementBlocked(state, view.conflicts, view.devicePageLongPress)} @click=${handlers.onSave}>${TOOLS_CARD_STRINGS.common.save}</button>
          </div>
        </div>
      </div>
    </div>
  `;
}

export const wifiModelStyles = css`
  .wm-add { display: inline-flex; align-items: center; justify-content: center; gap: 8px; padding: 9px 18px; border-radius: 999px; border: 1px solid var(--primary-color); background: color-mix(in srgb, var(--primary-color) 16%, transparent); color: var(--primary-text-color); font: inherit; font-weight: 700; cursor: pointer; }
  .wm-add[disabled] { opacity: 0.5; cursor: default; }
  .wm-empty { display: grid; gap: 12px; justify-items: start; padding: 18px; border-radius: 14px; border: 1px solid var(--divider-color); line-height: 1.45; }
  .wm-kept-notice { margin-bottom: 12px; border-color: var(--divider-color); background: color-mix(in srgb, var(--primary-text-color) 4%, transparent); }
  .wm-kept-notice > ha-icon { color: var(--secondary-text-color); }
  .wm-danger, .dialog-footer-actions .dialog-btn.wm-danger { color: var(--error-color, #db4437); }
  .wm-list { display: grid; gap: 10px; }
  .wm-card { display: grid; gap: 6px; justify-items: start; padding: 12px 14px; border: 1px solid var(--divider-color); border-radius: 14px; background: color-mix(in srgb, var(--secondary-background-color, #f3f3f3) 55%, transparent); }
  .wm-card-name { font-weight: 700; font-size: 15px; overflow-wrap: anywhere; }
  .wm-chips { display: flex; flex-wrap: wrap; gap: 4px 12px; font-size: 13px; color: var(--secondary-text-color); }
  .wm-chip { display: inline-flex; align-items: center; gap: 4px; }
  .wm-chip ha-icon { --mdc-icon-size: 16px; }
  .wm-fav { color: #e53935; }
  .wm-action { font-size: 13px; padding: 3px 10px; border-radius: 8px; background: color-mix(in srgb, var(--primary-text-color) 8%, transparent); overflow-wrap: anywhere; }
  .wm-action--sensor { color: var(--secondary-text-color); background: none; border: 1px dashed var(--divider-color); }
  .wm-action-field { display: flex; align-items: center; gap: 10px; width: 100%; min-height: 56px; padding: 9px 12px; border: 1px solid var(--divider-color); border-radius: 9px; background: var(--ha-card-background, var(--card-background-color)); color: var(--primary-text-color); font: inherit; text-align: start; cursor: pointer; }
  .wm-action-field:hover { border-color: var(--primary-color); }
  .wm-action-field ha-icon { --mdc-icon-size: 20px; flex: 0 0 auto; color: var(--secondary-text-color); }
  .wm-action-field-text { flex: 1; min-width: 0; display: grid; gap: 2px; font-size: 15px; font-weight: 500; overflow-wrap: anywhere; }
  .wm-action-field-text small { font-size: 13px; font-weight: 400; line-height: 1.4; color: var(--secondary-text-color); }
  .wm-action-field-text small.wm-missing { color: color-mix(in srgb, var(--warning-color, #b58a00) 40%, var(--primary-text-color)); }
  /* A dialog that opened the one in front keeps its fields and its place. */
  .modal-backdrop--covered { visibility: hidden; }
  .wm-section-title { margin: 16px 0 8px; font-size: 13px; font-weight: 700; letter-spacing: 0.04em; text-transform: uppercase; color: var(--secondary-text-color); }
  .wm-upgrade-notice { display: flex; gap: 10px; align-items: flex-start; padding: 12px 14px; border-radius: 14px; border: 1px solid color-mix(in srgb, var(--warning-color, #f59e0b) 45%, var(--divider-color)); background: color-mix(in srgb, var(--warning-color, #f59e0b) 10%, transparent); line-height: 1.45; }
  .wm-upgrade-notice > ha-icon { color: var(--warning-color, #b58a00); flex: 0 0 auto; }
  .wm-upgrade-notice-copy { display: grid; gap: 10px; justify-items: start; }
  .wm-upgrade-btn { display: inline-flex; align-items: center; gap: 6px; padding: 7px 14px; border-radius: 999px; border: 1px solid color-mix(in srgb, var(--warning-color, #f59e0b) 55%, var(--divider-color)); background: color-mix(in srgb, var(--warning-color, #f59e0b) 14%, var(--ha-card-background, var(--card-background-color))); color: var(--primary-text-color); font: inherit; font-weight: 600; cursor: pointer; }
  .wm-upgrade-btn[disabled] { opacity: 0.55; cursor: default; }
  .wm-link { margin-top: 12px; border: 0; background: none; padding: 0; color: var(--secondary-text-color); font: inherit; text-decoration: underline dotted; cursor: pointer; text-align: start; }
  .wm-unused { display: grid; gap: 6px; margin-top: 8px; }
  .wm-note { font-size: 13px; line-height: 1.4; color: var(--secondary-text-color); }
  .wm-error { color: var(--error-color, #db4437); }
  .wm-name-chips { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
  .wm-name-chip { padding: 3px 10px; border-radius: 999px; border: 1px dashed var(--divider-color); font-size: 13px; color: var(--secondary-text-color); }
  .wm-dialog { max-width: 560px; }
  .wm-box { display: grid; gap: 8px; margin-top: 12px; padding: 12px 14px; border-radius: 12px; background: color-mix(in srgb, var(--primary-text-color) 5%, transparent); }
  .wm-box-title { display: flex; align-items: center; gap: 8px; font-size: 13px; font-weight: 700; letter-spacing: 0.04em; text-transform: uppercase; color: var(--secondary-text-color); }
  .wm-box-title ha-icon { --mdc-icon-size: 18px; }
  .wm-long-press { display: grid; gap: 2px; }
  .wm-long-press + .wm-long-press { margin-top: 8px; }
  .wm-long-press > :first-child { margin-bottom: 4px; }
  .wm-kept { margin: 0; padding-inline-start: 20px; display: grid; gap: 4px; }
  .wm-states { display: grid; gap: 2px; padding: 8px 10px; border-radius: 8px; border: 1px solid var(--divider-color); font-family: var(--code-font-family, monospace); font-size: 12.5px; background: var(--ha-card-background, var(--card-background-color)); overflow-wrap: anywhere; }
  .wm-states strong { font-family: inherit; }
  .wm-state-before { color: var(--secondary-text-color); margin-bottom: 5px; }
  .wm-warn { display: flex; gap: 8px; align-items: flex-start; font-size: 13px; line-height: 1.45; color: color-mix(in srgb, var(--warning-color, #b58a00) 40%, var(--primary-text-color)); }
  .wm-warn ha-icon { --mdc-icon-size: 18px; flex: 0 0 auto; }
  .wm-info { display: flex; gap: 8px; align-items: flex-start; font-size: 13px; line-height: 1.45; color: var(--secondary-text-color); }
  .wm-info ha-icon { --mdc-icon-size: 18px; flex: 0 0 auto; }
  .wm-toggle-row { display: flex; align-items: center; gap: 10px; }
  .wm-toggle-row > span { flex: 1 1 auto; font-weight: 600; }
  .wm-toggle-row ha-icon { --mdc-icon-size: 20px; }
  .wm-field-label { font-size: 13px; font-weight: 600; }
  .wm-placed-label { margin-top: 4px; }
  .wm-acts { display: flex; flex-wrap: wrap; gap: 6px; }
  .wm-act { padding: 5px 12px; border-radius: 999px; border: 1px solid var(--divider-color); background: var(--ha-card-background, var(--card-background-color)); color: var(--primary-text-color); font: inherit; font-size: 13px; cursor: pointer; }
  .wm-act.on { border-color: var(--primary-color); background: color-mix(in srgb, var(--primary-color) 14%, transparent); color: var(--primary-color); font-weight: 600; }
  .wm-events-upgrade { margin: 10px 0; font-size: 13px; }
  .wm-events-upgrade .wm-upgrade-btn { font-size: 13px; }
  .upgrade-pill { display: inline-flex; align-items: center; gap: 6px; padding: 7px 14px; border-radius: 999px; border: 1px solid color-mix(in srgb, var(--warning-color, #f59e0b) 55%, var(--divider-color)); background: color-mix(in srgb, var(--warning-color, #f59e0b) 14%, var(--ha-card-background, var(--card-background-color))); color: var(--primary-text-color); font: inherit; font-weight: 700; cursor: pointer; white-space: nowrap; }
  .upgrade-pill[disabled] { opacity: 0.55; cursor: default; }
`;
