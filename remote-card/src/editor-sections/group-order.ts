import { html, nothing, type TemplateResult } from "lit";
import { html as staticHtml, unsafeStatic } from "lit/static-html.js";
import { ref } from "lit/directives/ref.js";
import {
  MAX_ROW_VISIBLE_ROWS,
  MIN_ROW_VISIBLE_ROWS,
} from "../remote-card-layout";
import {
  selectCloseEvents,
  selectItemTagName,
  selectValueCompat,
} from "../remote-card-compat";
import { MF_MENU_KEYS } from "../remote-card-editor-layout";
import { str } from "../remote-card-strings";
import type { HassLike } from "../remote-card-types";
import { renderEditorExpander } from "./expander";

export interface GroupOrderSectionParams {
  hass: HassLike | null;
  expanded: boolean;
  /** Current layout selection key ("default", an activity id, or "device:*"). */
  selection: string;
  /** kind "default" styles the two Default entries as section heads. */
  selectionOptions: Array<{ value: string; label: string; kind?: "default" }>;
  selectionNote: string;
  /** Visible rows of the group-order list, in order. */
  visibleOrder: string[];
  isEditorX2: boolean;
  asRows: boolean;
  visibleRows: number;
  /** ha-sortable is lazily defined by HA; false renders up/down buttons. */
  sortableReady: boolean;
  macroEnabled: boolean;
  favoritesEnabled: boolean;
  volumeEnabled: boolean;
  channelEnabled: boolean;
  mediaEnabled: boolean;
  dvrEnabled: boolean;
  /**
   * X2 only (either integration): the Number pad switch on the D-pad row
   * (docs/internal/numpad-plan.md). Independent of the D-pad switch: with
   * the D-pad off the keypad stands on its own in that slot.
   */
  showNumpadSwitch: boolean;
  numpadEnabled: boolean;
  /** The Touchpad switch on the D-pad row, every model: the D-pad's touchpad face. */
  touchpadEnabled: boolean;
  /** A device layout ("device:*") is selected: mf rows become Commands. */
  isDeviceSelection: boolean;
  commandsEnabled: boolean;
  powerEnabled: boolean;
  /** x1s integration only: the Device mode switch on the activity row. */
  showDeviceModeSwitch: boolean;
  deviceModeEnabled: boolean;
  /**
   * Mini slot strip for the Shortcuts row's second cell, prebuilt by the
   * shell (editor-sections/shortcuts.ts); nothing outside concrete
   * "device:<id>" selections (the "All devices" layer has no per-device
   * buttons to edit).
   */
  shortcutsStrip: TemplateResult | typeof nothing;
  /**
   * Drop-out slot editor, rendered inside the Shortcuts row (spanning its
   * grid) while a slot is open; nothing otherwise.
   */
  shortcutsPanel: TemplateResult | typeof nothing;
  isGroupEnabled: (key: string) => boolean;
  groupLabel: (key: string) => string;
  onToggleExpanded: () => void;
  onSelectLayout: (value: string) => void;
  onSetMacro: (enabled: boolean) => void;
  onSetFavorites: (enabled: boolean) => void;
  onSetCommands: (enabled: boolean) => void;
  onSetPower: (enabled: boolean) => void;
  onSetDeviceMode: (enabled: boolean) => void;
  onSetVolume: (enabled: boolean) => void;
  onSetChannel: (enabled: boolean) => void;
  onSetMedia: (enabled: boolean) => void;
  onSetDvr: (enabled: boolean) => void;
  onSetNumpad: (enabled: boolean) => void;
  onSetTouchpad: (enabled: boolean) => void;
  onSetGroupEnabled: (key: string, enabled: boolean) => void;
  /** Group-order row whose "..." options panel is open, if any. */
  rowMenuKey: string | null;
  onToggleRowMenu: (key: string) => void;
  /** The `devices` attribute is there to resolve names (x1s + cache on). */
  favoriteDeviceNamesAvailable: boolean;
  favoriteDeviceNames: boolean;
  onSetFavoriteDeviceNames: (enabled: boolean) => void;
  onSetMfAsRows: (enabled: boolean) => void;
  onSetMfRowVisibleRows: (value: number) => void;
  onMoveGroupByKey: (key: string, delta: number) => void;
  onMoveGroupByVisibleIndex: (from: number, to: number) => void;
  onResetGroupOrder: () => void;
}

const stopEvent = (ev: Event) => {
  ev.preventDefault();
  ev.stopPropagation();
};

// ha-sortable events bubble composed; swallow them so the dashboard's own
// sortable grids never interpret our drags as card moves (same containment
// the Control Panel card needs).
const containSortableEvent = (ev: Event) => {
  ev.stopPropagation();
  if (typeof ev.stopImmediatePropagation === "function") {
    ev.stopImmediatePropagation();
  }
};

/** Wire ha-select close events (name varies by HA version) to stop bubbling. */
const containSelectCloseEvents = (el: Element | undefined) => {
  if (!el) return;
  const flagged = el as Element & { __sbCloseContained?: boolean };
  if (flagged.__sbCloseContained) return;
  flagged.__sbCloseContained = true;
  selectCloseEvents().forEach((eventName) => {
    el.addEventListener(eventName, (ev) => ev.stopPropagation());
  });
};

function renderSwitchItem(
  text: string,
  checked: boolean,
  onSet: (value: boolean) => void,
  disabled = false,
): TemplateResult {
  const onChange = (ev: Event) => {
    stopEvent(ev);
    if (disabled) return;
    const target = ev.target as HTMLElement & { checked?: boolean };
    onSet(!!target.checked);
  };
  return html`
    <div class="sb-layout-switch-item${disabled ? " is-disabled" : ""}">
      <ha-switch aria-label=${text} .checked=${checked} .disabled=${disabled} @change=${onChange}></ha-switch>
      <div class="sb-layout-switch-label">${text}</div>
    </div>
  `;
}

const emptySlot = html`
  <div class="sb-layout-switch-item sb-layout-switch-item-empty" aria-hidden="true"></div>
`;

function renderIconButton(
  icon: string,
  aria: string,
  disabled: boolean,
  onClick: () => void,
): TemplateResult {
  return html`
    <button
      type="button"
      class="sb-icon-btn"
      .disabled=${disabled}
      aria-label=${aria}
      @click=${(ev: Event) => {
        stopEvent(ev);
        if (disabled) return;
        onClick();
      }}
    >
      <ha-icon icon=${icon}></ha-icon>
    </button>
  `;
}

/** Layout Options: per-activity layout select, group toggles + reorder, rows mode. */
export function renderGroupOrderSection(params: GroupOrderSectionParams): TemplateResult {
  const selectionValues = new Set(params.selectionOptions.map((o) => o.value));

  const handleLayoutSelect = (ev: Event) => {
    ev.preventDefault();
    ev.stopPropagation();
    ev.stopImmediatePropagation?.();
    const detailValue = (ev as CustomEvent<{ value?: string }>).detail?.value;
    const targetValue = (ev.target as HTMLElement & { value?: string })?.value;
    const selected = detailValue ?? targetValue ?? "";
    params.onSelectLayout(selectionValues.has(selected) ? selected : "default");
  };

  const itemTag = unsafeStatic(selectItemTagName());
  const layoutSelect = html`
    <ha-select
      .fixedMenuPosition=${true}
      .label=${str().editor.layoutSelectLabel}
      .hass=${params.hass}
      .value=${selectValueCompat(params.selection, params.selectionOptions)}
      @selected=${handleLayoutSelect}
      @change=${handleLayoutSelect}
      ${ref(containSelectCloseEvents)}
    >
      ${params.selectionOptions.map(
        (option) => staticHtml`
          <${itemTag}
            class=${option.kind === "default" ? "sb-option-default" : ""}
            .value=${option.value}
          >${option.label}</${itemTag}>
        `,
      )}
    </ha-select>
  `;

  const stepButton = (icon: string, delta: number, label: string) => {
    const disabled =
      !params.asRows ||
      (delta < 0 && params.visibleRows <= MIN_ROW_VISIBLE_ROWS) ||
      (delta > 0 && params.visibleRows >= MAX_ROW_VISIBLE_ROWS);
    return html`
      <button
        type="button"
        class="sb-icon-btn"
        aria-label=${label}
        .disabled=${disabled}
        @click=${(ev: Event) => {
          stopEvent(ev);
          if (disabled) return;
          const next = Math.max(
            MIN_ROW_VISIBLE_ROWS,
            Math.min(MAX_ROW_VISIBLE_ROWS, params.visibleRows + delta),
          );
          if (next === params.visibleRows) return;
          params.onSetMfRowVisibleRows(next);
        }}
      >
        <ha-icon icon=${icon}></ha-icon>
      </button>
    `;
  };

  const mfRow = html`
    <div class="sb-layout-row sb-mf-rows-row">
      <div class="sb-layout-switch-item">
        <ha-switch
          aria-label=${params.isDeviceSelection
            ? str().editor.commandsAsRows
            : str().editor.macrosFavoritesAsRows}
          .checked=${params.asRows}
          @change=${(ev: Event) => {
            stopEvent(ev);
            const target = ev.target as HTMLElement & { checked?: boolean };
            params.onSetMfAsRows(!!target.checked);
          }}
        ></ha-switch>
        <div class="sb-layout-switch-label">
          ${params.isDeviceSelection
            ? str().editor.commandsAsRows
            : str().editor.macrosFavoritesAsRows}
        </div>
      </div>
      <div
        class="sb-layout-switch-item sb-mf-rows-stepper-item${params.asRows ? "" : " is-disabled"}"
      >
        <div class="sb-layout-switch-label">${str().editor.visibleRows}</div>
        <div class="sb-rows-stepper">
          ${stepButton("mdi:minus", -1, str().editor.fewerVisibleRows)}
          <div class="sb-rows-value">${String(params.visibleRows)}</div>
          ${stepButton("mdi:plus", +1, str().editor.moreVisibleRows)}
        </div>
      </div>
    </div>
  `;

  // The "..." options on a favorites row (combined or split): device names
  // on the favorites. Only where the names can resolve; as-rows mode stays
  // in its own row under the list.
  const menuAvailable = !params.isDeviceSelection && params.favoriteDeviceNamesAvailable;
  const hasRowMenu = (key: string): boolean =>
    menuAvailable && MF_MENU_KEYS.has(key);

  const rowMenuPanel = (key: string): TemplateResult => html`
    <div class="sb-row-menu-panel" id=${`sb-row-menu-${key}`}>
      ${renderSwitchItem(
        str().editor.favoriteDeviceNames,
        params.favoriteDeviceNames,
        params.onSetFavoriteDeviceNames,
      )}
    </div>
  `;

  const rowMenuButton = (key: string): TemplateResult => {
    if (!hasRowMenu(key)) {
      return menuAvailable
        ? html`<div class="sb-row-menu-spacer" aria-hidden="true"></div>`
        : html``;
    }
    const open = params.rowMenuKey === key;
    const label = params.groupLabel(key);
    return html`
      <button
        type="button"
        class="sb-icon-btn sb-row-menu-btn${open ? " is-open" : ""}"
        aria-label=${str().editor.rowOptions(label)}
        aria-expanded=${open ? "true" : "false"}
        aria-controls=${`sb-row-menu-${key}`}
        @click=${(ev: Event) => {
          stopEvent(ev);
          params.onToggleRowMenu(key);
        }}
      >
        <ha-icon icon="mdi:dots-horizontal"></ha-icon>
      </button>
    `;
  };

  const rowTail = (key: string, index: number): TemplateResult => html`
    <div class="sb-row-tail">${rowMenuButton(key)}${moveControl(key, index)}</div>
    ${params.rowMenuKey === key && hasRowMenu(key) ? rowMenuPanel(key) : nothing}
  `;

  const moveControl = (key: string, index: number): TemplateResult => {
    if (params.sortableReady) {
      // Drag for pointers; for the keyboard the handle is a button that
      // moves the row with the up/down arrows, and keeps focus (CR-F4b-6).
      const last = params.visibleOrder.length - 1;
      return html`
        <div
          class="sb-drag-handle"
          role="button"
          tabindex="0"
          data-group-key=${key}
          aria-label=${str().editor.reorderGroupHandle(params.groupLabel(key))}
          @keydown=${(ev: KeyboardEvent) => {
            const delta = ev.key === "ArrowUp" ? -1 : ev.key === "ArrowDown" ? 1 : 0;
            if (!delta) return;
            ev.preventDefault();
            ev.stopPropagation();
            if ((delta < 0 && index === 0) || (delta > 0 && index === last)) return;
            const root = (ev.currentTarget as HTMLElement).getRootNode() as ParentNode;
            params.onMoveGroupByKey(key, delta);
            requestAnimationFrame(() => {
              root.querySelector<HTMLElement>(`.sb-drag-handle[data-group-key="${key}"]`)?.focus();
            });
          }}
        >
          <ha-icon icon="mdi:drag-vertical-variant"></ha-icon>
        </div>
      `;
    }
    return html`
      <div class="sb-move-wrap">
        ${renderIconButton(
          "mdi:chevron-up",
          str().editor.moveGroupUp(params.groupLabel(key)),
          index === 0,
          () => params.onMoveGroupByKey(key, -1),
        )}
        ${renderIconButton(
          "mdi:chevron-down",
          str().editor.moveGroupDown(params.groupLabel(key)),
          index === params.visibleOrder.length - 1,
          () => params.onMoveGroupByKey(key, +1),
        )}
      </div>
    `;
  };

  const orderRow = (key: string, index: number): TemplateResult => {
    let cells: TemplateResult | typeof nothing = nothing;
    if (key === "activity" && params.showDeviceModeSwitch) {
      // The mode toggle rides on the activity group's row (same pattern as
      // volume/channel on mid). Hiding the activity row hides the mode
      // toggle with it on the card, so the editor switch mirrors that:
      // shown off and inert while Activity/device is off, back to its
      // stored value when the row returns.
      const activityOn = params.isGroupEnabled(key);
      cells = html`
        ${renderSwitchItem(params.groupLabel(key), activityOn, (val) =>
          params.onSetGroupEnabled(key, val),
        )}
        ${renderSwitchItem(
          str().editor.modeToggle,
          activityOn && params.deviceModeEnabled,
          params.onSetDeviceMode,
          !activityOn,
        )}
      `;
    } else if (
      params.isDeviceSelection &&
      (key === "macro_favorites" || key === "macros_row")
    ) {
      // Device layouts: the macro/favorites construct IS the Commands
      // drawer, and the power key shares its row (plan section 8) --
      // independent toggles, mirroring Macros/Favorites.
      cells = html`
        ${renderSwitchItem(str().editor.commands, params.commandsEnabled, params.onSetCommands)}
        ${renderSwitchItem(str().editor.power, params.powerEnabled, params.onSetPower)}
      `;
    } else if (key === "macro_favorites") {
      // Keep independent toggles, but one shared move control. (The layout
      // selector doubles as the editor's own activity/device mode: activity
      // selections show Macros/Favorites, device selections show Commands.)
      cells = html`
        ${renderSwitchItem(str().editor.macros, params.macroEnabled, params.onSetMacro)}
        ${renderSwitchItem(str().editor.favorites, params.favoritesEnabled, params.onSetFavorites)}
      `;
    } else if (key === "macros_row") {
      cells = html`
        ${renderSwitchItem(str().editor.macros, params.macroEnabled, params.onSetMacro)}
        ${emptySlot}
      `;
    } else if (key === "favorites_row") {
      cells = html`
        ${renderSwitchItem(str().editor.favorites, params.favoritesEnabled, params.onSetFavorites)}
        ${emptySlot}
      `;
    } else if (key === "mid") {
      cells = html`
        ${renderSwitchItem(str().editor.volume, params.volumeEnabled, params.onSetVolume)}
        ${renderSwitchItem(str().editor.channel, params.channelEnabled, params.onSetChannel)}
      `;
    } else if (key === "dpad") {
      // The D-pad and the faces it can switch to: Touchpad on every model,
      // the X2's Number pad. Two cells side by side fit the editor's width,
      // three do not: on an X2 the Touchpad goes on a second line under the
      // Direction pad, the two faces in one column, the keypad beside them.
      const touchpadSwitch = renderSwitchItem(str().editor.touchpad, params.touchpadEnabled, params.onSetTouchpad);
      cells = html`
        ${renderSwitchItem(params.groupLabel(key), params.isGroupEnabled(key), (val) =>
          params.onSetGroupEnabled(key, val),
        )}
        ${params.showNumpadSwitch
          ? html`${renderSwitchItem(str().editor.numpad, params.numpadEnabled, params.onSetNumpad)}<div class="sb-layout-cell-below">${touchpadSwitch}</div>`
          : touchpadSwitch}
      `;
      return html`
        <div class="sb-layout-row sb-layout-row-order${params.showNumpadSwitch ? " sb-layout-row-order--three" : ""}">
          ${cells}${rowTail(key, index)}
        </div>
      `;
    } else if (key === "media") {
      cells = html`
        ${renderSwitchItem(str().editor.mediaControls, params.mediaEnabled, params.onSetMedia)}
        ${params.isEditorX2
          ? renderSwitchItem(str().editor.dvr, params.dvrEnabled, params.onSetDvr)
          : emptySlot}
      `;
    } else if (key === "shortcuts") {
      // The slot editor rides on the group's own row: switch + label, then
      // the three mini slot buttons; the open slot's panel drops out below
      // (rendered inside the row, so ha-sortable drags it as one unit).
      cells = html`
        ${renderSwitchItem(params.groupLabel(key), params.isGroupEnabled(key), (val) =>
          params.onSetGroupEnabled(key, val),
        )}
        ${params.shortcutsStrip === nothing ? emptySlot : params.shortcutsStrip}
      `;
      return html`
        <div class="sb-layout-row sb-layout-row-order">
          ${cells}${rowTail(key, index)}${params.shortcutsPanel}
        </div>
      `;
    } else {
      cells = html`
        ${renderSwitchItem(params.groupLabel(key), params.isGroupEnabled(key), (val) =>
          params.onSetGroupEnabled(key, val),
        )}
        ${emptySlot}
      `;
    }
    return html`
      <div class="sb-layout-row sb-layout-row-order">${cells}${rowTail(key, index)}</div>
    `;
  };

  const rowsHost = html`
    <div class="sb-layout-rows">${params.visibleOrder.map(orderRow)}</div>
  `;

  const rows = params.sortableReady
    ? html`
        <ha-sortable
          draggable-selector=".sb-layout-row-order"
          handle-selector=".sb-drag-handle"
          animation="180"
          @item-added=${containSortableEvent}
          @item-removed=${containSortableEvent}
          @drag-start=${containSortableEvent}
          @drag-end=${containSortableEvent}
          @item-moved=${(ev: CustomEvent<{ oldIndex?: number; newIndex?: number }>) => {
            containSortableEvent(ev);
            const oldIndex = Number(ev.detail?.oldIndex);
            const newIndex = Number(ev.detail?.newIndex);
            if (!Number.isInteger(oldIndex) || !Number.isInteger(newIndex)) return;
            params.onMoveGroupByVisibleIndex(oldIndex, newIndex);
          }}
        >
          ${rowsHost}
        </ha-sortable>
      `
    : rowsHost;

  const body = html`
    <div class="sb-layout-card">
      <div class="sb-layout-row">
        <div class="sb-layout-actions sb-layout-actions-full">${layoutSelect}</div>
      </div>
      <div class="sb-layout-note">${params.selectionNote}</div>
      ${rows}
      ${mfRow}
      <div class="sb-layout-footer">
        <button
          type="button"
          class="sb-reset-btn"
          @click=${(ev: Event) => {
            stopEvent(ev);
            params.onResetGroupOrder();
          }}
        >
          ${str().editor.resetDefaultLayout}
        </button>
      </div>
    </div>
  `;

  return renderEditorExpander({
    expanded: params.expanded,
    icon: "mdi:sort",
    title: str().editor.layoutOptions,
    onToggle: params.onToggleExpanded,
    body,
  });
}
