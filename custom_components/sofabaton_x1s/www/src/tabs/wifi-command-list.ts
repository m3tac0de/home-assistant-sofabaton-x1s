// The command list of a Wifi Device's page: one compact row per command, with
// search and filters once there are many, and a Reorder mode of its own. Pure
// render functions: the Wifi Commands tab owns the state.

import { css, html, nothing, type TemplateResult } from "lit";
import { keyed } from "lit/directives/keyed.js";
import { TOOLS_CARD_STRINGS } from "../strings";
import { actionSummary } from "../shared/utils/action-description";
import { commandName, type WifiModelCommand, type WifiModelViewContext } from "./wifi-model-view";

/** The command ids the hub's on and off run (slot + 1), or null. */
export interface WifiDevicePower {
  on: number | null;
  off: number | null;
}

export type WifiCommandFilter = "all" | "buttons" | "favorites" | "unplaced";

/** Search and filters show from this many commands. */
export const SEARCH_FROM = 11;
const SENSOR_ICON = "mdi:access-point";

const S = () => TOOLS_CARD_STRINGS.wifiCommands;
const text = (value: unknown) => String(value || "").trim();

function powerOf(command: WifiModelCommand, power: WifiDevicePower) {
  return (["on", "off"] as const).filter((kind) => power[kind] === command.slot + 1);
}

const powerLabel = (kind: "on" | "off") => (kind === "on" ? S().devicePowerOnLabel : S().devicePowerOffLabel);

const isFavorite = (command: WifiModelCommand) => Boolean(command.add_as_favorite) && (command.activities || []).length > 0;

/** "in Watch TV, Game Mode"; from three activities on, their number unless `all`. */
function activitiesText(command: WifiModelCommand, ctx: WifiModelViewContext, all: boolean) {
  const names = (command.activities || []).map(text).filter(Boolean).map((id) => ctx.activityName(id));
  if (!names.length) return "";
  return names.length > 2 && !all ? S().chipInActivities(names.length) : S().chipInActivity(names.join(", "));
}

function placementText(kind: "button" | "favorite", command: WifiModelCommand, ctx: WifiModelViewContext, all = true) {
  const button = kind === "button" ? ctx.buttonLabel(text(command.hard_button)) : "";
  const what = kind === "favorite"
    ? S().chipFavorite
    : command.button_leg === "long" ? S().chipLongPress(button) : S().chipShortPress(button);
  return [what, activitiesText(command, ctx, all)].filter(Boolean).join(" ");
}

/** Where a command sits, in full sentences: read out with its row, shown on
 *  its icons and searched. */
export function placementTexts(command: WifiModelCommand, ctx: WifiModelViewContext, power: WifiDevicePower): string[] {
  return [
    ...powerOf(command, power).map(powerLabel),
    ...(text(command.hard_button) ? [placementText("button", command, ctx)] : []),
    ...(isFavorite(command) ? [placementText("favorite", command, ctx)] : []),
  ];
}

export function commandMatchesFilter(command: WifiModelCommand, filter: WifiCommandFilter, power: WifiDevicePower): boolean {
  switch (filter) {
    case "buttons": return Boolean(text(command.hard_button));
    case "favorites": return isFavorite(command);
    case "unplaced":
      return !text(command.hard_button) && !isFavorite(command) && !powerOf(command, power).length;
    default: return true;
  }
}

/** Each word of the search has to appear in the command's name, its Action,
 *  what that acts on, or where the command sits. */
export function commandMatchesQuery(command: WifiModelCommand, query: string, ctx: WifiModelViewContext, power: WifiDevicePower): boolean {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const action = ctx.describeAction(command.action);
  const haystack = [
    commandName(command),
    ...(action ? [action.name, action.service, ...action.targets.map((target) => target.name)] : [S().sensorOnly]),
    ...placementTexts(command, ctx, power),
  ].join(" ").toLowerCase();
  return words.every((word) => haystack.includes(word));
}

/** The search in force: without its box on screen it can't hide anything. */
export function activeQuery(count: number, query: string): string {
  return count >= SEARCH_FROM ? query : "";
}

function marked(value: string, query: string): string | TemplateResult {
  const wanted = query.trim().toLowerCase();
  const at = wanted ? value.toLowerCase().indexOf(wanted) : -1;
  if (at < 0) return value;
  return html`${value.slice(0, at)}<mark>${value.slice(at, at + wanted.length)}</mark>${value.slice(at + wanted.length)}`;
}

function placementMarks(command: WifiModelCommand, ctx: WifiModelViewContext, power: WifiDevicePower) {
  const button = text(command.hard_button);
  const color = button ? ctx.buttonColor(button) : "";
  return html`<span class="wm-marks">
    ${powerOf(command, power).map((kind) => html`<span title=${powerLabel(kind)}><ha-icon class="wm-power-${kind}" icon="mdi:power"></ha-icon></span>`)}
    ${button
      ? html`<span title=${placementText("button", command, ctx)}>${color
          ? html`<i class="wm-dot" style=${`background:${color}`}></i>`
          : html`<ha-icon icon=${ctx.buttonIcon(button)}></ha-icon>`}${command.button_leg === "long"
          ? html`<ha-icon icon="mdi:timer-sand-full"></ha-icon>`
          : nothing}</span>`
      : nothing}
    ${isFavorite(command)
      ? html`<span title=${placementText("favorite", command, ctx)}><ha-icon class="wm-fav" icon="mdi:heart"></ha-icon></span>`
      : nothing}
  </span>`;
}

const FILTER_PLACEMENT = { buttons: "button", favorites: "favorite" } as const;

/** What takes the icon's place while the commands are put in a new order. The
 *  arrow keys move the command too. */
function dragHandle(name: string, index: number, count: number, onMove: WifiCommandReorder["onMove"]) {
  return html`<span class="wm-row-icon wm-drag" role="button" tabindex="0" aria-label=${TOOLS_CARD_STRINGS.backup.reorderHandleAria(name)}
    @keydown=${(event: KeyboardEvent) => {
      const to = index + (event.key === "ArrowUp" ? -1 : event.key === "ArrowDown" ? 1 : 0);
      if (to === index) return;
      event.preventDefault();
      if (to >= 0 && to < count) onMove(index, to, event.currentTarget as HTMLElement);
    }}><ha-icon icon="mdi:drag-vertical-variant"></ha-icon></span>`;
}

function commandRow(
  command: WifiModelCommand,
  index: number,
  view: WifiCommandListView,
  onOpen: (slot: number) => void,
) {
  const { ctx, power, query, filter } = view;
  const name = commandName(command);
  const action = ctx.describeAction(command.action);
  const summary = actionSummary(action);
  // Under Buttons and Favorites the second line says where the command sits.
  const placement = filter in FILTER_PLACEMENT
    ? placementText(FILTER_PLACEMENT[filter as keyof typeof FILTER_PLACEMENT], command, ctx, false)
    : "";
  const content = html`
      <span class="wm-row-text">
        <span class="wm-row-name">${marked(name, query)}</span>
        <span class="wm-row-sub ${summary.missing && !placement ? "wm-missing" : ""}">${marked(placement || summary.text, query)}</span>
      </span>
      ${placementMarks(command, ctx, power)}`;
  if (view.reorder) {
    return html`<li class="wm-item wm-item--reorder" data-slot=${command.slot}>
      <div class="wm-row">${dragHandle(name, index, view.commands.length, view.reorder.onMove)}${content}</div>
    </li>`;
  }
  return html`<li class="wm-item ${view.highlight === command.slot ? "wm-item--new" : ""}" data-slot=${command.slot}>
    <button class="wm-row" ?disabled=${view.disabled} aria-label=${[name, summary.text, ...placementTexts(command, ctx, power)].join(", ")}
      @click=${() => onOpen(command.slot)}>
      <ha-icon class="wm-row-icon" icon=${action?.icon ?? SENSOR_ICON}></ha-icon>${content}
    </button>
    ${view.flash && view.flash.slot === command.slot
      ? keyed(view.flash.key, html`<div class="wifi-ir-flash" aria-hidden="true"></div>`)
      : nothing}
  </li>`;
}

/** Reorder mode: the same rows, each with a drag handle for its icon. */
export interface WifiCommandReorder {
  /** Home Assistant provides ha-sortable; the arrow keys work without it. */
  sortable: boolean;
  onMove: (from: number, to: number, focus?: HTMLElement) => void;
  onSort: (event: Event) => void;
}

export interface WifiCommandListView {
  commands: WifiModelCommand[];
  ctx: WifiModelViewContext;
  power: WifiDevicePower;
  capacity: number;
  query: string;
  filter: WifiCommandFilter;
  disabled: boolean;
  /** The command a press just reached (its slot), and the press. */
  flash?: { slot: number; key: number } | null;
  /** The command that was just added or put back. */
  highlight?: number | null;
  /** Set while the commands (in their new order) are being moved. */
  reorder?: WifiCommandReorder | null;
}

export interface WifiCommandListHandlers {
  onOpen: (slot: number) => void;
  onAdd: () => void;
  onReorder: () => void;
  onQuery: (query: string) => void;
  onFilter: (filter: WifiCommandFilter) => void;
}

/** ha-sortable's events bubble out of the card, where a dashboard section
 *  takes them for a card that moves. */
const containSortableEvent = (event: Event) => event.stopPropagation();

/** The device's commands in the order of the remote. */
export function renderCommandList(view: WifiCommandListView, handlers: WifiCommandListHandlers) {
  const { commands, ctx, power, reorder } = view;
  const locked = view.disabled || Boolean(reorder);
  const query = activeQuery(commands.length, view.query);
  const full = commands.length >= view.capacity;
  const searchable = commands.length >= SEARCH_FROM;
  const found = commands.filter((command) => commandMatchesQuery(command, query, ctx, power));
  const filters: Array<{ id: WifiCommandFilter; label: string; mark: unknown }> = [
    { id: "all", label: S().filterAll, mark: nothing },
    { id: "buttons", label: TOOLS_CARD_STRINGS.cache.buttons, mark: html`<i class="wm-dot" style=${`background:${ctx.buttonColor("red")}`}></i>` },
    { id: "favorites", label: TOOLS_CARD_STRINGS.cache.favorites, mark: html`<ha-icon class="wm-fav" icon="mdi:heart"></ha-icon>` },
    { id: "unplaced", label: S().filterUnplaced, mark: nothing },
  ];
  const active = searchable ? filters.find((item) => item.id === view.filter) ?? filters[0] : filters[0];
  const shown = found.filter((command) => commandMatchesFilter(command, active.id, power));
  const rows = shown.length
    ? html`<ul class="wm-rows">${shown.map((command, index) => commandRow(command, index, { ...view, query, filter: active.id }, handlers.onOpen))}</ul>`
    : nothing;
  return html`
    <div class="wm-head">
      <h3>${S().commandsHeading}</h3>
      <span class="wm-count ${full ? "wm-count--full" : ""}">${S().commandsOfCapacity(commands.length, view.capacity)}</span>
      <div class="wm-head-actions">${commands.length > 1
        ? html`<button class="wm-btn" ?disabled=${locked} @click=${handlers.onReorder}><ha-icon icon="mdi:swap-vertical"></ha-icon><span>${S().reorderCommands}</span></button>`
        : nothing}
      <button class="wm-btn wm-btn--primary" aria-label=${S().addCommand} title=${full ? S().commandLimitReached : S().addCommand}
        aria-disabled=${String(full)} ?disabled=${locked} @click=${handlers.onAdd}><ha-icon icon="mdi:plus"></ha-icon><span>${S().addDeviceButton}</span></button></div>
    </div>
    ${searchable
      ? html`<div class="wm-tools ${reorder ? "wm-tools--off" : ""}" ?inert=${Boolean(reorder)}>
          <div class="wm-search">
            <ha-icon icon="mdi:magnify"></ha-icon>
            <input type="search" autocomplete="off" placeholder=${S().searchCommands} aria-label=${S().searchCommands} .value=${query}
              @input=${(event: Event) => handlers.onQuery((event.currentTarget as HTMLInputElement).value)}>
            ${query
              ? html`<button aria-label=${S().clearSearch} title=${S().clearSearch} @click=${(event: Event) => {
                  const input = (event.currentTarget as HTMLElement).parentElement?.querySelector("input");
                  handlers.onQuery("");
                  input?.focus();
                }}><ha-icon icon="mdi:close"></ha-icon></button>`
              : nothing}
          </div>
          <div class="wm-filters" role="group" aria-label=${S().filterAria}>
            ${filters.map((item) => html`<button data-filter=${item.id} aria-pressed=${String(item.id === active.id)} @click=${() => handlers.onFilter(item.id)}>
              ${item.mark}${item.label}${item.id === "all"
                ? nothing
                : html`<span>${found.filter((command) => commandMatchesFilter(command, item.id, power)).length}</span>`}</button>`)}
          </div>
        </div>`
      : nothing}
    ${shown.length
      ? reorder?.sortable
        ? html`<ha-sortable draggable-selector=".wm-item" handle-selector=".wm-drag" animation="180" @item-moved=${reorder.onSort}
            @item-added=${containSortableEvent} @item-removed=${containSortableEvent}
            @drag-start=${containSortableEvent} @drag-end=${containSortableEvent}>${rows}</ha-sortable>`
        : rows
      : html`<div class="wm-none">
          <p role="status">${query.trim() && !found.length ? S().noCommandMatches(query.trim()) : S().noCommandsHere}</p>
          <button class="wm-btn" @click=${() => { handlers.onQuery(""); handlers.onFilter("all"); }}>${S().showAllCommands}</button>
        </div>`}
  `;
}

/** Reorder mode's way out, docked where the power sentences were. Nothing is
 *  saved before Done. */
export function renderReorderDock(options: { disabled: boolean; onDone: () => void; onCancel: () => void }) {
  return html`<div class="wm-reorder-dock">
    <span>${S().reorderModeHint}</span>
    <div>
      <button class="wm-btn wm-btn--primary" ?disabled=${options.disabled} @click=${options.onDone}>${S().done}</button>
      <button class="wm-btn" @click=${options.onCancel}>${TOOLS_CARD_STRINGS.common.cancel}</button>
    </div>
  </div>`;
}

/** What the hub runs when it turns the device on and off, docked under the
 *  list: a tap on a sentence opens its picker. */
export function renderPowerDock(
  names: { on: string; off: string },
  options: { disabled: boolean; onPick: (kind: "on" | "off") => void },
) {
  return html`<div class="wm-power-dock">${(["on", "off"] as const).map((kind) => html`
    <button data-power=${kind} ?disabled=${options.disabled} @click=${() => options.onPick(kind)}>
      <ha-icon class="wm-power-${kind}" icon="mdi:power"></ha-icon>
      <span>${powerLabel(kind)}, <b>${names[kind] ? S().devicePowerPerform(names[kind]) : S().hubEventDoNothing}</b>.</span>
    </button>`)}</div>`;
}

/** A short word on what just happened, over the end of the list. */
export function renderListNotice(notice: { text: string; onUndo?: () => void } | null) {
  return html`<div class="wm-notice-anchor" role="status">${notice
    ? html`<div class="wm-notice"><span>${notice.text}</span>${notice.onUndo
        ? html`<button @click=${notice.onUndo}>${TOOLS_CARD_STRINGS.irEmitters.undo}</button>`
        : nothing}</div>`
    : nothing}</div>`;
}

export const wifiCommandListStyles = css`
  .detail-scroll.detail-scroll--list { padding: 0 16px 16px; gap: 0; }
  .wm-head { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; padding: 10px 0 8px; }
  .wm-head h3 { margin: 0; font-size: 16px; font-weight: 700; }
  .wm-head-actions { display: flex; gap: inherit; margin-inline-start: auto; }
  .wm-count { flex: 1 1 0; min-width: max-content; font-size: 14px; color: var(--secondary-text-color); }
  .wm-count--full { font-weight: 600; color: color-mix(in srgb, var(--warning-color, #b58a00) 40%, var(--primary-text-color)); }
  .wm-btn { display: inline-flex; align-items: center; justify-content: center; gap: 6px; min-height: 40px; padding: 0 13px; border: 1px solid var(--divider-color); border-radius: var(--tools-radius-sm); background: none; color: var(--primary-text-color); font: inherit; font-size: 14px; font-weight: 600; white-space: nowrap; cursor: pointer; }
  .wm-btn ha-icon { --mdc-icon-size: 18px; }
  .wm-btn:hover { border-color: color-mix(in srgb, var(--primary-color) 55%, var(--divider-color)); }
  .wm-btn--primary { border-color: var(--primary-color); background: color-mix(in srgb, var(--primary-color) 16%, transparent); }
  .wm-btn[disabled], .wm-btn[aria-disabled="true"] { opacity: 0.5; cursor: default; }

  .wm-tools { position: sticky; top: 0; z-index: 3; margin: 0 -16px; padding: 4px 16px 8px; border-bottom: 1px solid var(--divider-color); background: var(--sb-card-surface, var(--ha-card-background, var(--card-background-color))); }
  /* Kept in place while reordering, so the rows stay where they are, but out
     of the way once the list scrolls. */
  .wm-tools--off { position: static; }
  .wm-tools--off > * { opacity: 0.5; }
  .wm-search { display: flex; align-items: center; gap: 8px; min-height: 44px; padding-inline: 12px 4px; border-radius: 10px; background: var(--sb-field-surface, var(--secondary-background-color)); color: var(--secondary-text-color); }
  .wm-search:focus-within { box-shadow: inset 0 0 0 2px var(--primary-color); }
  .wm-search ha-icon { --mdc-icon-size: 20px; flex: 0 0 auto; }
  /* 16px: below that, an iPhone zooms the page in when the field gets the focus. */
  .wm-search input { flex: 1; min-width: 0; height: 44px; padding: 0; border: 0; outline: 0; background: none; color: var(--primary-text-color); font: inherit; font-size: 16px; -webkit-appearance: none; appearance: none; }
  .wm-search input::placeholder { color: var(--secondary-text-color); opacity: 1; }
  .wm-search input::-webkit-search-cancel-button { display: none; }
  .wm-search button { display: grid; place-items: center; width: 40px; height: 40px; padding: 0; border: 0; background: none; color: inherit; cursor: pointer; }
  .wm-filters { display: flex; gap: 6px; padding-top: 8px; overflow-x: auto; scrollbar-width: none; }
  .wm-filters::-webkit-scrollbar { display: none; }
  .wm-filters button { flex: none; display: inline-flex; align-items: center; justify-content: center; gap: 5px; min-height: 36px; padding: 0 11px; border: 1px solid var(--divider-color); border-radius: 999px; background: none; color: var(--primary-text-color); font: inherit; font-size: 14px; white-space: nowrap; cursor: pointer; }
  .wm-filters button > span { color: var(--secondary-text-color); }
  .wm-filters ha-icon { --mdc-icon-size: 16px; }
  .wm-filters [aria-pressed="true"] { border-color: var(--primary-color); background: color-mix(in srgb, var(--primary-color) 16%, transparent); font-weight: 600; }
  /* A phone-width card: the words alone, so the pills fit beside the list's
     scrollbar and the header stays on one line in the longer languages. */
  @container sofabaton-card (max-width: 520px) {
    .wm-head { gap: 6px; }
    .wm-head .wm-btn { padding: 0 10px; }
    .wm-head .wm-btn ha-icon { display: none; }
    .wm-filters { gap: 4px; }
    .wm-filters button { flex: 1 0 auto; padding: 0 6px; }
    .wm-filters button > span, .wm-filters ha-icon, .wm-filters .wm-dot { display: none; }
  }

  .wm-rows { list-style: none; margin: 0; padding: 0; }
  .wm-item { position: relative; border-bottom: 1px solid var(--divider-color); }
  .wm-row { display: flex; align-items: center; gap: 10px; width: 100%; min-height: 56px; padding: 0 2px; border: 0; background: none; color: inherit; font: inherit; text-align: start; cursor: pointer; }
  .wm-row:hover { background: var(--sb-overlay-hover, transparent); }
  .wm-row:disabled { cursor: default; background: none; }
  .wm-row:focus-visible, .wm-power-dock button:focus-visible { outline: 2px solid var(--primary-color); outline-offset: -2px; }
  .wm-row-icon { --mdc-icon-size: 20px; flex: 0 0 auto; color: var(--secondary-text-color); }
  .wm-row-text { flex: 1; min-width: 0; display: grid; gap: 1px; }
  .wm-row-name, .wm-row-sub { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .wm-row-name { font-size: 15px; font-weight: 500; line-height: 21px; }
  .wm-row-sub { font-size: 13px; line-height: 18px; color: var(--secondary-text-color); }
  .wm-missing { color: color-mix(in srgb, var(--warning-color, #b58a00) 40%, var(--primary-text-color)); }
  .wm-row mark { border-radius: 3px; background: color-mix(in srgb, var(--warning-color, #f59e0b) 32%, transparent); color: inherit; }
  .wm-marks { flex: 0 0 auto; display: flex; align-items: center; gap: 9px; color: var(--secondary-text-color); }
  .wm-marks > span { display: inline-flex; align-items: center; gap: 2px; }
  .wm-marks ha-icon { --mdc-icon-size: 16px; }
  .wm-dot { flex: 0 0 auto; width: 13px; height: 13px; border-radius: 50%; box-shadow: inset 0 0 0 1px rgba(0, 0, 0, 0.25); }
  .wm-power-on { color: color-mix(in srgb, #2e9d4d 80%, var(--primary-text-color)); }
  .wm-power-off { color: color-mix(in srgb, #d9363e 80%, var(--primary-text-color)); }
  .wm-item--new { animation: wm-item-new 1.8s ease-out 1; }
  @keyframes wm-item-new { 0%, 50% { background: color-mix(in srgb, var(--primary-color) 18%, transparent); } }
  @media (prefers-reduced-motion: reduce) { .wm-item--new { animation: none; } }
  .wm-none { display: grid; justify-items: center; gap: 12px; padding: 36px 10px; text-align: center; color: var(--secondary-text-color); }
  .wm-none p { margin: 0; overflow-wrap: anywhere; }

  /* Reorder mode, as in the Hub tab: the same row with a drag handle for its
     icon, on a tint that runs to the card's edges. */
  .wm-item--reorder { margin: 0 -16px; padding: 0 16px; background: color-mix(in srgb, var(--primary-color) 9%, var(--sb-card-surface, var(--ha-card-background, var(--card-background-color)))); }
  .wm-item--reorder .wm-row { box-sizing: border-box; cursor: default; }
  .wm-item--reorder .wm-row:hover { background: none; }
  .wm-item--reorder.sortable-ghost { opacity: 0.45; }
  .wm-drag { display: inline-flex; color: var(--primary-color); outline: 0; cursor: grab; touch-action: none; }
  .wm-drag:active { cursor: grabbing; }
  /* A mouse drags the row by any part of it. A finger has the handle's end of
     the row, because the rest of it has to scroll the list. */
  .wm-drag::after { content: ""; position: absolute; inset-block: 0; inset-inline: 0 auto; width: 56px; }
  @media (hover: hover) and (pointer: fine) { .wm-drag::after { width: 100%; } }
  .wm-drag:focus-visible::after { outline: 2px solid var(--primary-color); outline-offset: -2px; }

  .wm-reorder-dock { flex: 0 0 auto; display: flex; flex-wrap: wrap; align-items: center; gap: 8px; padding: 8px 16px; border-top: 1px solid var(--divider-color); background: var(--sb-field-surface, var(--secondary-background-color)); font-size: 13px; }
  .wm-reorder-dock span { flex: 1 1 140px; color: var(--secondary-text-color); }
  .wm-reorder-dock div { display: flex; flex-wrap: wrap; gap: inherit; }
  .wm-power-dock { flex: 0 0 auto; padding: 2px 16px; border-top: 1px solid var(--divider-color); background: var(--sb-field-surface, var(--secondary-background-color)); font-size: 13px; }
  .wm-power-dock button { display: flex; align-items: center; gap: 8px; width: 100%; min-height: 38px; padding: 0; border: 0; background: none; color: var(--primary-text-color); font: inherit; line-height: 1.35; text-align: start; cursor: pointer; }
  .wm-power-dock button:disabled { cursor: default; }
  .wm-power-dock ha-icon { --mdc-icon-size: 16px; flex: 0 0 auto; }
  /* One line where it fits; a long name or language takes a second. */
  .wm-power-dock span { flex: 1; min-width: 0; padding: 3px 0; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow: hidden; overflow-wrap: anywhere; }
  .wm-power-dock b { font-weight: 600; font-style: italic; text-decoration: underline dotted; text-underline-offset: 3px; }
  .wm-power-dock button:disabled b { text-decoration: none; }
  @container sofabaton-card (max-width: 380px) {
    .wm-power-dock { padding-inline: 10px; font-size: 12px; }
    .wm-power-dock button { gap: 6px; }
  }
  @container sofabaton-card (min-width: 700px) {
    .wm-power-dock { display: flex; gap: 28px; font-size: 14px; }
    .wm-power-dock button { flex: 1 1 0; min-height: 44px; }
  }

  .wm-notice-anchor { position: relative; flex: 0 0 auto; height: 0; z-index: 4; }
  .wm-notice { position: absolute; inset-inline: 14px; bottom: 10px; display: flex; align-items: center; gap: 10px; width: fit-content; min-width: min(280px, 100%); max-width: 460px; margin-inline: auto; box-sizing: border-box; min-height: 46px; padding: 4px 6px 4px 14px; border-radius: 10px; background: var(--primary-text-color); color: var(--sb-scheme-ground, var(--card-background-color)); box-shadow: 0 4px 14px rgba(0, 0, 0, 0.3); font-size: 14px; }
  .wm-notice span { flex: 1; min-width: 0; overflow-wrap: anywhere; }
  .wm-notice button { min-height: 38px; padding: 0 12px; border: 0; background: none; color: inherit; font: inherit; font-weight: 700; text-decoration: underline; text-underline-offset: 3px; cursor: pointer; }
`;
