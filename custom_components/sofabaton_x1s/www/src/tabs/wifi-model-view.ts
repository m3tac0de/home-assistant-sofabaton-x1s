// Views of the one-record-per-command Wifi model (Wifi Commands redesign,
// docs/internal/wifi-commands-redesign-plan.md section 5). Pure render
// functions: the Wifi Commands tab owns the state and passes callbacks, as
// the editors' detail view does.

import { css, html, nothing, type TemplateResult } from "lit";
import { keyed } from "lit/directives/keyed.js";
import { TOOLS_CARD_STRINGS } from "../strings";
import { buttonTakeover } from "../shared/hub-rules";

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
  after_state: string;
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
  long_presses: Array<{ hard_button: string; activities: string[]; name: string }>;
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
  /** The Action as one line ("media_player.select_source"), or "" when the
   *  command has none and only fires the sensor. */
  actionText(action: unknown): string;
}

const S = () => TOOLS_CARD_STRINGS.wifiCommands;

function activityScope(command: WifiModelCommand, ctx: WifiModelViewContext): string {
  const acts = (command.activities || []).filter((a) => String(a).trim());
  if (!acts.length) return "";
  return acts.length === 1 ? S().chipInActivity(ctx.activityName(String(acts[0]))) : S().chipInActivities(acts.length);
}

/** The placement chips of a command: favorite, button and press, the
 *  activities they apply in, the input it selects. */
export function renderPlacementChips(command: WifiModelCommand, ctx: WifiModelViewContext): TemplateResult | typeof nothing {
  const button = String(command.hard_button || "").trim();
  const favorite = Boolean(command.add_as_favorite) && (command.activities || []).length > 0;
  const scope = activityScope(command, ctx);
  const input = String(command.input_activity_id || "").trim();
  if (!favorite && !button && !input) return nothing;
  const long = command.button_leg === "long";
  const color = button ? ctx.buttonColor(button) : "";
  return html`<div class="wm-chips">
    ${favorite ? html`<span class="wm-chip"><ha-icon class="wm-fav" icon="mdi:heart"></ha-icon>${S().chipFavorite}</span>` : nothing}
    ${button ? html`<span class="wm-chip">
      <ha-icon icon=${long ? "mdi:timer-sand-full" : ctx.buttonIcon(button)} style=${color && !long ? `color:${color}` : ""}></ha-icon>${long
        ? S().chipLongPress(ctx.buttonLabel(button))
        : S().chipShortPress(ctx.buttonLabel(button))}</span>` : nothing}
    ${(favorite || button) && scope ? html`<span class="wm-chip wm-chip--scope">${scope}</span>` : nothing}
    ${input ? html`<span class="wm-chip"><ha-icon icon="mdi:video-input-hdmi"></ha-icon>${S().chipInput(ctx.activityName(input))}</span>` : nothing}
  </div>`;
}

export function renderActionLine(command: WifiModelCommand, ctx: WifiModelViewContext) {
  const text = ctx.actionText(command.action);
  return text
    ? html`<code class="wm-action">› ${text}</code>`
    : html`<span class="wm-action wm-action--sensor">${S().firesSensor}</span>`;
}

/** One command as a card. Read-only unless `onOpen` is given; `leading` is
 *  the drag handle of the editable list (R4c). */
export function renderModelCommandCard(
  command: WifiModelCommand,
  ctx: WifiModelViewContext,
  options: { onOpen?: () => void; onRemove?: () => void; leading?: TemplateResult; removeLabel?: string; flashKey?: number | null } = {},
) {
  const name = String(command.name || "").trim() || TOOLS_CARD_STRINGS.common.commandFallback(command.slot + 1);
  const body = html`
    <span class="wm-card-name">${name}</span>
    ${renderPlacementChips(command, ctx)}
    ${renderActionLine(command, ctx)}
  `;
  return html`<div class="wm-card ${options.onOpen ? "" : "wm-card--readonly"}">
    ${options.leading ?? nothing}
    ${options.onOpen
      ? html`<button class="wm-card-body" @click=${options.onOpen}>${body}</button>`
      : html`<div class="wm-card-body">${body}</div>`}
    ${options.onRemove
      ? html`<button class="wm-remove" title=${options.removeLabel || ""} aria-label=${options.removeLabel || ""} @click=${options.onRemove}><ha-icon icon="mdi:close"></ha-icon></button>`
      : nothing}
    ${options.flashKey != null ? keyed(options.flashKey, html`<div class="wifi-ir-flash" aria-hidden="true"></div>`) : nothing}
  </div>`;
}

/** The read-only page of a device still on the 10-slot layout: one line on
 *  what the upgrade does, its button, and the commands as they will be
 *  (redesign plan N1). */
export function renderLegacyUpgradeBody(
  preview: WifiUpgradePreview | null | undefined,
  ctx: WifiModelViewContext,
  state: { showUnused: boolean; disabled: boolean; onToggleUnused: () => void; onUpgrade: () => void },
) {
  const commands = preview?.commands || [];
  const removed = preview?.removed || [];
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
          : S().upgradeShowUnused(removed.length)}</button>
        ${state.showUnused
          ? html`<div class="wm-unused">
              <div class="wm-note">${S().upgradeUnusedNote}</div>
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
}

const REMOVED_SHOWN = 8;

/** The upgrade preview (redesign plan 4.2): what goes from the hub, what
 *  stays and why, how presses show in the Wifi Commands sensor, and what a
 *  long press does on the remote. Upgrade and Cancel. */
export function renderUpgradeDialog(
  state: WifiUpgradeDialogState,
  ctx: WifiModelViewContext,
  handlers: { onCancel: () => void; onConfirm: () => void; onExpandRemoved: () => void },
) {
  const preview = state.preview;
  const events = preview?.kind === "events" || state.deviceName == null;
  const removed = preview?.removed || [];
  const shownRemoved = state.removedExpanded ? removed : removed.slice(0, REMOVED_SHOWN);
  const kept = preview?.kept || [];
  const changes = preview?.sensor_changes || [];
  const longPresses = preview?.long_presses || [];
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
                  <section class="wm-box">
                    <div class="wm-box-title"><ha-icon icon="mdi:minus-circle-outline"></ha-icon>${S().upgradeRemovedTitle(removed.length)}</div>
                    ${removed.length
                      ? html`<div class="wm-note">${events ? S().upgradeRemovedNoteEvents : S().upgradeRemovedNote}</div>
                        <div class="wm-name-chips">
                          ${shownRemoved.map((entry) => html`<span class="wm-name-chip">${entry.name}</span>`)}
                          ${removed.length > shownRemoved.length
                            ? html`<button class="wm-link" @click=${handlers.onExpandRemoved}>${S().upgradeRemovedMore(removed.length - shownRemoved.length)}</button>`
                            : nothing}
                        </div>`
                      : html`<div class="wm-note">${S().upgradeRemovedNone}</div>`}
                  </section>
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
                  ${changes.length || preview.repeats_become_hold
                    ? html`<section class="wm-box">
                        <div class="wm-box-title"><ha-icon icon="mdi:information-outline"></ha-icon>${S().upgradeSensorTitle}</div>
                        ${changes.length
                          ? html`<div class="wm-states">${changes.map((change) => html`
                              <div class="wm-state-before">${change.before_state}</div>
                              <div class="wm-state-after">${change.after_state}</div>`)}</div>
                            <div class="wm-warn"><ha-icon icon="mdi:alert-outline"></ha-icon><span>${S().upgradeSensorLongPress}</span></div>`
                          : nothing}
                        ${preview.repeats_become_hold
                          ? html`<div class="wm-warn"><ha-icon icon="mdi:alert-outline"></ha-icon><span>${S().upgradeSensorHold}</span></div>`
                          : nothing}
                      </section>`
                    : nothing}
                  ${longPresses.length
                    ? html`<section class="wm-box">
                        <div class="wm-box-title"><ha-icon icon="mdi:timer-sand-full"></ha-icon>${S().upgradeRemoteTitle}</div>
                        ${longPresses.map((entry) => html`<div class="wm-note">${S().upgradeRemoteLongPress(
                          ctx.buttonLabel(entry.hard_button),
                          entry.activities.map((a) => ctx.activityName(String(a))).join(", "),
                          entry.name,
                        )}</div>`)}
                      </section>`
                    : nothing}
                `
                : nothing}
        </div>
        <div class="dialog-footer">
          <div class="dialog-footer-note"></div>
          <div class="dialog-footer-actions">
            <button class="dialog-btn" @click=${handlers.onCancel}>${TOOLS_CARD_STRINGS.common.cancel}</button>
            <button class="dialog-btn dialog-btn-primary" ?disabled=${state.loading || Boolean(state.error) || !preview} @click=${handlers.onConfirm}>${S().upgradeAction}</button>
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

/** The drag handle doubles as the keyboard way to reorder: focus it and
 *  press the up or down arrow (the device editor's pattern). */
function dragHandle(label: string, position: number, count: number, disabled: boolean, onMove: (delta: -1 | 1, from: HTMLElement) => void) {
  return html`<div
    class="wm-drag"
    role="button"
    tabindex=${disabled ? -1 : 0}
    aria-label=${label}
    aria-disabled=${String(disabled)}
    @keydown=${(event: KeyboardEvent) => {
      const delta = event.key === "ArrowUp" ? -1 : event.key === "ArrowDown" ? 1 : 0;
      if (!delta || disabled) return;
      event.preventDefault();
      const target = position + delta;
      if (target < 0 || target >= count) return;
      onMove(delta as -1 | 1, event.currentTarget as HTMLElement);
    }}
  ><ha-icon icon="mdi:drag-vertical-variant"></ha-icon></div>`;
}

/** The device's commands in their remote order: drag (ha-sortable when Home
 *  Assistant provides it) or arrow keys on the handle, open, remove. */
export function renderModelCommandList(
  commands: WifiModelCommand[],
  ctx: WifiModelViewContext,
  options: {
    sortable: boolean;
    disabled: boolean;
    onOpen: (slot: number) => void;
    onRemove: (slot: number) => void;
    onMove: (index: number, delta: -1 | 1, from: HTMLElement) => void;
    onSort: (event: Event) => void;
    /** The command a press just reached (its slot), and the press. */
    flash?: { slot: number; key: number } | null;
  },
) {
  const count = commands.length;
  const rows = commands.map((command, index) => {
    const name = String(command.name || "").trim() || TOOLS_CARD_STRINGS.common.commandFallback(command.slot + 1);
    return html`<div class="wm-sortable-item" data-slot=${command.slot}>${renderModelCommandCard(command, ctx, {
      leading: count > 1 ? dragHandle(TOOLS_CARD_STRINGS.backup.reorderHandleAria(name), index, count, options.disabled, (delta, from) => options.onMove(index, delta, from)) : undefined,
      onOpen: options.disabled ? undefined : () => options.onOpen(command.slot),
      onRemove: options.disabled ? undefined : () => options.onRemove(command.slot),
      removeLabel: S().removeCommandAria(name),
      flashKey: options.flash && options.flash.slot === command.slot ? options.flash.key : null,
    })}</div>`;
  });
  return html`<div class="wm-list wm-list--edit">${options.sortable && count > 1 && !options.disabled
    ? html`<ha-sortable draggable-selector=".wm-sortable-item" handle-selector=".wm-drag" animation="180" @item-moved=${options.onSort}>
        <div class="wm-sortable-container">${rows}</div>
      </ha-sortable>`
    : html`<div class="wm-sortable-container">${rows}</div>`}</div>`;
}

export function renderAddCommandRow(options: { disabled: boolean; atLimit: boolean; onAdd: () => void }) {
  return options.atLimit
    ? html`<div class="wm-note wm-limit">${S().commandLimitReached}</div>`
    : html`<button class="wm-add" ?disabled=${options.disabled} @click=${options.onAdd}>
        <ha-icon icon="mdi:plus"></ha-icon><span>${S().addCommand}</span>
      </button>`;
}

/** A device without commands: one sentence on what a command is, one
 *  button (redesign plan section 2, goal 2). */
export function renderEmptyCommands(options: { disabled: boolean; onAdd: () => void }) {
  return html`<div class="wm-empty">
    <div>${S().emptyCommandsText}</div>
    <button class="wm-add wm-add--first" ?disabled=${options.disabled} @click=${options.onAdd}>
      <ha-icon icon="mdi:plus"></ha-icon><span>${S().emptyCommandsButton}</span>
    </button>
  </div>`;
}

/** What goes with a command when it is removed: its favorite, its button,
 *  the input it selects, the power it switches. */
export function removeConsequences(
  command: WifiModelCommand,
  ctx: WifiModelViewContext,
  power: { on: number | null; off: number | null },
): string[] {
  const out: string[] = [];
  const acts = (command.activities || []).map((a) => ctx.activityName(String(a))).join(", ");
  if (command.add_as_favorite && acts) out.push(S().removeGoesFavorite(acts));
  const button = String(command.hard_button || "").trim();
  if (button && acts) {
    const label = command.button_leg === "long" ? S().chipLongPress(ctx.buttonLabel(button)) : S().chipShortPress(ctx.buttonLabel(button));
    out.push(S().removeGoesButton(label, acts));
  }
  const input = String(command.input_activity_id || "").trim();
  if (input) out.push(S().removeGoesInput(ctx.activityName(input)));
  if (power.on === command.slot + 1) out.push(S().removeGoesPowerOn);
  if (power.off === command.slot + 1) out.push(S().removeGoesPowerOff);
  return out;
}

/** Our own confirm (no browser dialog): what goes with the command, and
 *  that the hub loses it with the next Sync. */
export function renderRemoveCommandDialog(
  command: WifiModelCommand,
  ctx: WifiModelViewContext,
  power: { on: number | null; off: number | null },
  handlers: { onCancel: () => void; onConfirm: () => void },
) {
  const name = String(command.name || "").trim() || TOOLS_CARD_STRINGS.common.commandFallback(command.slot + 1);
  const goes = removeConsequences(command, ctx, power);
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
          <div class="wm-note">${S().removeCommandHubNote}</div>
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
  input_activity_id: string;
}

export interface WifiCommandDialogState extends WifiCommandDraft {
  mode: "add" | "edit";
  error: string;
  /** The Action field shows once the user asks for it, or while the
   *  command has one. */
  actionOpen: boolean;
  advancedOpen: boolean;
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
    input_activity_id: String(command?.input_activity_id || "").trim(),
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
    input_activity_id: draft.input_activity_id,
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
  /** Other Wifi Devices' commands on the same button, either press: each
   *  device writes a button's whole row in an activity, so the two would
   *  overwrite each other at every Sync. */
  otherDevices: WifiTakeover[];
  /** For a long press: what the button's short press runs in those
   *  activities (it stays). */
  shortPress: Array<{ name: string; activities: string[] }>;
  /** The command that selects the same activity's input now. */
  input: { slot: number; name: string } | null;
}

function takeoverOf(holder: WifiButtonHolder, activities: readonly string[], valid: Set<string> | null | undefined): WifiTakeover | null {
  const held = holder.activities.map(String).filter((id) => id !== "" && (!valid || valid.has(id)));
  const takeover = buttonTakeover({ favorite: holder.add_as_favorite, activities: held }, activities);
  return takeover ? { holder, shared: takeover.shared, whole: takeover.whole, kept: held.filter((id) => !takeover.shared.includes(id)) } : null;
}

/** Other devices' commands that lose `button` in `activities` (today's
 *  rule, issue #306). */
export function otherDeviceTakeovers(
  holders: readonly WifiButtonHolder[],
  button: string,
  activities: readonly string[],
  valid?: Set<string> | null,
): WifiTakeover[] {
  if (!button || !activities.length) return [];
  return holders
    .filter((holder) => holder.hard_button === button)
    .map((holder) => takeoverOf(holder, activities, valid))
    .filter((t): t is WifiTakeover => t !== null);
}

function ownHolder(command: WifiModelCommand): WifiButtonHolder {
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
  const inputId = draft.input_activity_id;
  const inputHolder = inputId
    ? own.find((command) => command.slot !== draft.slot && String(command.input_activity_id || "").trim() === inputId)
    : undefined;
  return {
    sameDevice,
    otherDevices: otherDeviceTakeovers(others, button, acts, valid),
    shortPress,
    input: inputHolder ? { slot: inputHolder.slot, name: String(inputHolder.name || "") } : null,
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
    let row = command;
    const takeover = takeovers.get(command.slot);
    if (takeover) {
      row = takeover.whole
        ? { ...row, hard_button: "", button_leg: "short" }
        : { ...row, activities: [...takeover.kept] };
    }
    if (conflicts.input && conflicts.input.slot === command.slot) row = { ...row, input_activity_id: "" };
    return row;
  });
  if (draft.slot == null || !own.some((command) => command.slot === draft.slot)) next.push(commandFromDraft(draft));
  return next;
}

function joinNames(ids: readonly string[], ctx: WifiModelViewContext) {
  return ids.map((id) => ctx.activityName(id)).join(", ");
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
  const press = long ? S().chipLongPress(label) : S().chipShortPress(label);
  if (long) notes.push({ tone: "info", text: S().longPressNote });
  if (long && !options.devicePageLongPress) notes.push({ tone: "info", text: S().longPressDevicePageNote });
  if (draft.add_as_favorite && !draft.activities.length) notes.push({ tone: "info", text: S().pickFavoriteActivities });
  if (button && !draft.activities.length) notes.push({ tone: "info", text: S().buttonDevicePageOnly });
  for (const t of conflicts.sameDevice) {
    notes.push({
      tone: "warn",
      text: t.whole ? S().replacesOnPress(t.holder.name, press) : S().replacesOnPressIn(t.holder.name, press, joinNames(t.shared, ctx)),
    });
  }
  for (const t of conflicts.otherDevices) {
    notes.push({
      tone: "warn",
      text: t.whole
        ? S().replacesFromDevice(t.holder.name, t.holder.device_name)
        : S().replacesFromDeviceIn(t.holder.name, t.holder.device_name, t.shared.map((id) => ctx.activityName(id))),
    });
  }
  for (const line of conflicts.shortPress) {
    notes.push({ tone: "info", text: S().shortPressContext(label, joinNames(line.activities, ctx), line.name) });
  }
  return notes;
}

/** The command dialog: name, an optional Action, the remote placement
 *  (favorite and one button share one activities list, the button's short
 *  or long press) and, under Advanced, the input it selects. */
export function renderCommandDialog(
  state: WifiCommandDialogState,
  ctx: WifiModelViewContext,
  view: {
    activities: Array<{ id: string; name: string }>;
    conflicts: WifiDraftConflicts;
    showAdvanced: boolean;
    devicePageLongPress: boolean;
  },
  // Lit renders whatever the tab hands in (a keyed selector, a field).
  fields: { nameField: unknown; actionField: unknown; buttonField: unknown; inputField: unknown },
  handlers: {
    onCancel: () => void;
    onSave: () => void;
    onRemove?: () => void;
    onToggleFavorite: () => void;
    onLeg: (leg: "short" | "long") => void;
    onToggleActivity: (activityId: string) => void;
    onAddAction: () => void;
    onRemoveAction: () => void;
    onToggleAdvanced: () => void;
  },
) {
  const title = state.mode === "add" ? S().addCommandTitle : S().editCommandTitle;
  const hasAction = Boolean(ctx.actionText(state.action));
  const button = state.hard_button;
  const placed = state.add_as_favorite || Boolean(button);
  const selected = new Set(state.activities);
  const notes = placementNotes(state, view.conflicts, ctx, { devicePageLongPress: view.devicePageLongPress });
  const leg = (value: "short" | "long", icon: string, label: string) => html`
    <button class="wm-leg ${button && state.button_leg === value ? "on" : ""}" role="radio"
      aria-checked=${String(Boolean(button) && state.button_leg === value)} ?disabled=${!button}
      @click=${() => handlers.onLeg(value)}><ha-icon icon=${icon}></ha-icon>${label}</button>`;
  const inputLine = view.conflicts.input
    ? S().activityInputReplaces(view.conflicts.input.name, ctx.activityName(state.input_activity_id))
    : S().activityInputHint;
  return html`
    <div class="modal-backdrop" @click=${handlers.onCancel}>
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
            ${hasAction || state.actionOpen
              ? html`${fields.actionField}
                <button class="wm-text-btn wm-danger" @click=${handlers.onRemoveAction}>${S().removeAction}</button>`
              : html`<div class="wm-note">${S().noActionHint}</div>
                <button class="wm-add wm-add--first" @click=${handlers.onAddAction}><ha-icon icon="mdi:plus"></ha-icon>${S().addAction}</button>`}
          </section>
          <section class="wm-box wm-remote-box">
            <div class="wm-box-title"><ha-icon icon="mdi:remote"></ha-icon>${S().onRemoteTitle}</div>
            <div class="wm-toggle-row">
              <ha-icon class="wm-fav" icon="mdi:heart"></ha-icon>
              <span>${S().chipFavorite}</span>
              <ha-switch .checked=${state.add_as_favorite} aria-label=${S().chipFavorite} @change=${handlers.onToggleFavorite}></ha-switch>
            </div>
            ${fields.buttonField}
            <div class="wm-legs" role="radiogroup" aria-label=${S().pressLegLabel}>
              ${leg("short", "mdi:gesture-tap-button", S().shortPress)}
              ${leg("long", "mdi:timer-sand-full", S().longPress)}
            </div>
            <div class="wm-field-label ${placed ? "" : "disabled"}">${S().applyToActivities}</div>
            <div class="wm-acts">
              ${view.activities.length
                ? view.activities.map((activity) => html`
                  <button class="wm-act ${selected.has(activity.id) ? "on" : ""}" aria-pressed=${String(selected.has(activity.id))}
                    ?disabled=${!placed} @click=${() => handlers.onToggleActivity(activity.id)}>${activity.name}</button>`)
                : html`<div class="wm-note">${S().noActivitiesForHub}</div>`}
            </div>
            ${notes.map((note) => html`<div class=${note.tone === "warn" ? "wm-warn" : "wm-info"}>
              <ha-icon icon=${note.tone === "warn" ? "mdi:alert-outline" : "mdi:information-outline"}></ha-icon><span>${note.text}</span>
            </div>`)}
          </section>
          ${view.showAdvanced
            ? html`<button class="wm-adv ${state.advancedOpen ? "open" : ""}" aria-expanded=${String(state.advancedOpen)} @click=${handlers.onToggleAdvanced}>
                <span>${S().advanced}</span><ha-icon icon="mdi:chevron-down"></ha-icon></button>
              ${state.advancedOpen
                ? html`<section class="wm-box">${fields.inputField}<div class="wm-note">${inputLine}</div></section>`
                : nothing}`
            : nothing}
        </div>
        <div class="dialog-footer">
          <div class="dialog-footer-note">${state.error ? html`<span class="wm-error" role="alert">${state.error}</span>` : nothing}</div>
          <div class="dialog-footer-actions">
            ${handlers.onRemove
              ? html`<button class="dialog-btn wm-danger" @click=${handlers.onRemove}>${S().removeCommandAction}</button>`
              : nothing}
            <button class="dialog-btn" @click=${handlers.onCancel}>${TOOLS_CARD_STRINGS.common.cancel}</button>
            <button class="dialog-btn dialog-btn-primary" @click=${handlers.onSave}>${TOOLS_CARD_STRINGS.common.save}</button>
          </div>
        </div>
      </div>
    </div>
  `;
}

export const wifiModelStyles = css`
  .wm-sortable-container { display: grid; gap: 10px; }
  .wm-drag { flex: 0 0 auto; display: flex; align-items: center; padding: 0 2px 0 8px; color: var(--secondary-text-color); cursor: grab; border-radius: 8px; }
  .wm-drag:focus-visible { outline: 2px solid var(--primary-color); outline-offset: 2px; }
  .wm-drag[aria-disabled="true"] { cursor: default; opacity: 0.5; }
  .wm-add { display: flex; width: 100%; align-items: center; justify-content: center; gap: 8px; margin-top: 10px; padding: 14px; border-radius: 14px; border: 1px dashed var(--divider-color); background: none; color: var(--primary-color); font: inherit; font-weight: 700; cursor: pointer; }
  .wm-add[disabled] { opacity: 0.5; cursor: default; }
  .wm-add--first { width: auto; margin-top: 0; padding: 9px 18px; border-style: solid; border-radius: 999px; }
  .wm-empty { display: grid; gap: 12px; justify-items: start; padding: 18px; border-radius: 14px; border: 1px solid var(--divider-color); line-height: 1.45; }
  .wm-limit { margin-top: 10px; }
  .wm-kept-notice { margin-bottom: 12px; border-color: var(--divider-color); background: color-mix(in srgb, var(--primary-text-color) 4%, transparent); }
  .wm-kept-notice > ha-icon { color: var(--secondary-text-color); }
  .wm-danger, .dialog-footer-actions .dialog-btn.wm-danger { color: var(--error-color, #db4437); }
  .wm-list { display: grid; gap: 10px; }
  .wm-card { position: relative; display: flex; align-items: stretch; gap: 6px; border: 1px solid var(--divider-color); border-radius: 14px; background: var(--ha-card-background, var(--card-background-color)); }
  .wm-card--readonly { background: color-mix(in srgb, var(--secondary-background-color, #f3f3f3) 55%, transparent); }
  .wm-card-body { flex: 1 1 auto; min-width: 0; display: grid; gap: 6px; justify-items: start; padding: 12px 14px; border: 0; background: none; color: inherit; font: inherit; text-align: start; cursor: default; }
  button.wm-card-body { cursor: pointer; }
  .wm-card-name { font-weight: 700; font-size: 15px; overflow-wrap: anywhere; }
  .wm-chips { display: flex; flex-wrap: wrap; gap: 4px 12px; font-size: 13px; color: var(--secondary-text-color); }
  .wm-chip { display: inline-flex; align-items: center; gap: 4px; }
  .wm-chip ha-icon { --mdc-icon-size: 16px; }
  .wm-fav { color: #e53935; }
  .wm-action { font-family: var(--code-font-family, monospace); font-size: 13px; padding: 3px 10px; border-radius: 8px; background: color-mix(in srgb, var(--primary-text-color) 8%, transparent); overflow-wrap: anywhere; }
  .wm-action--sensor { font-family: inherit; color: var(--secondary-text-color); background: none; border: 1px dashed var(--divider-color); }
  .wm-remove { flex: 0 0 auto; align-self: flex-start; margin: 8px 8px 0 0; width: 32px; height: 32px; border-radius: 999px; border: 1px solid var(--divider-color); background: none; color: var(--secondary-text-color); cursor: pointer; display: inline-flex; align-items: center; justify-content: center; }
  .wm-remove ha-icon { --mdc-icon-size: 18px; }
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
  .wm-kept { margin: 0; padding-inline-start: 20px; display: grid; gap: 4px; }
  .wm-states { display: grid; gap: 2px; padding: 8px 10px; border-radius: 8px; border: 1px solid var(--divider-color); font-family: var(--code-font-family, monospace); font-size: 12.5px; background: var(--ha-card-background, var(--card-background-color)); overflow-wrap: anywhere; }
  .wm-state-before { text-decoration: line-through; color: var(--secondary-text-color); }
  .wm-warn { display: flex; gap: 8px; align-items: flex-start; font-size: 13px; line-height: 1.45; color: color-mix(in srgb, var(--warning-color, #b58a00) 75%, var(--primary-text-color)); }
  .wm-warn ha-icon { --mdc-icon-size: 18px; flex: 0 0 auto; }
  .wm-info { display: flex; gap: 8px; align-items: flex-start; font-size: 13px; line-height: 1.45; color: var(--secondary-text-color); }
  .wm-info ha-icon { --mdc-icon-size: 18px; flex: 0 0 auto; }
  .wm-toggle-row { display: flex; align-items: center; gap: 10px; }
  .wm-toggle-row > span { flex: 1 1 auto; font-weight: 600; }
  .wm-toggle-row ha-icon { --mdc-icon-size: 20px; }
  .wm-legs { display: inline-flex; justify-self: start; border: 1px solid var(--divider-color); border-radius: 999px; overflow: hidden; }
  .wm-leg { display: inline-flex; align-items: center; gap: 6px; padding: 6px 14px; border: 0; background: none; color: var(--primary-text-color); font: inherit; font-size: 13px; cursor: pointer; }
  .wm-leg + .wm-leg { border-inline-start: 1px solid var(--divider-color); }
  .wm-leg ha-icon { --mdc-icon-size: 16px; }
  .wm-leg.on { background: color-mix(in srgb, var(--primary-color) 16%, transparent); color: var(--primary-color); font-weight: 700; }
  .wm-leg[disabled] { opacity: 0.45; cursor: default; }
  .wm-field-label { font-size: 13px; font-weight: 600; }
  .wm-field-label.disabled { opacity: 0.5; }
  .wm-acts { display: flex; flex-wrap: wrap; gap: 6px; }
  .wm-act { padding: 5px 12px; border-radius: 999px; border: 1px solid var(--divider-color); background: var(--ha-card-background, var(--card-background-color)); color: var(--primary-text-color); font: inherit; font-size: 13px; cursor: pointer; }
  .wm-act.on { border-color: var(--primary-color); background: color-mix(in srgb, var(--primary-color) 14%, transparent); color: var(--primary-color); font-weight: 600; }
  .wm-act[disabled] { opacity: 0.45; cursor: default; }
  .wm-text-btn { justify-self: start; border: 0; background: none; padding: 2px 0; font: inherit; font-size: 13px; font-weight: 600; cursor: pointer; }
  .wm-adv { display: flex; align-items: center; justify-content: space-between; width: 100%; margin-top: 12px; padding: 10px 14px; border-radius: 12px; border: 1px solid var(--divider-color); background: none; color: var(--primary-text-color); font: inherit; font-weight: 600; cursor: pointer; }
  .wm-adv ha-icon { transition: transform 0.15s ease; }
  .wm-adv.open ha-icon { transform: rotate(180deg); }
  .wm-events-upgrade { margin: 10px 0; font-size: 13px; }
  .wm-events-upgrade .wm-upgrade-btn { font-size: 13px; }
  .upgrade-pill { display: inline-flex; align-items: center; gap: 6px; padding: 7px 14px; border-radius: 999px; border: 1px solid color-mix(in srgb, var(--warning-color, #f59e0b) 55%, var(--divider-color)); background: color-mix(in srgb, var(--warning-color, #f59e0b) 14%, var(--ha-card-background, var(--card-background-color))); color: var(--primary-text-color); font: inherit; font-weight: 700; cursor: pointer; white-space: nowrap; }
  .upgrade-pill[disabled] { opacity: 0.55; cursor: default; }
`;
