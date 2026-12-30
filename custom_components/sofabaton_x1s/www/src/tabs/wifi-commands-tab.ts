import { LitElement, css, html, nothing } from "lit";
import { keyed } from "lit/directives/keyed.js";
import { renderSecondaryTabShell, renderSecondaryViewBody, secondaryTabStyles } from "../components/secondary-tab";
import { operationProgressStyles, renderOperationProgress } from "../components/operation-progress";
import { addButtonStyles } from "../shared/styles/add-button-styles";
import { phraseNameStyles, phraseWithName, phraseWithParts } from "../components/phrase-name";
import { DeliveryPillController, deliveryPillStyles, renderReadOnlyDeliveryPill } from "../components/delivery-pill";
import { HubBrokerFormController, hubBrokerFormStyles } from "../components/hub-broker-form";
import type {
  BackupBundlePayload,
  BackupProgressEvent,
  ControlPanelHubState,
  HassLike,
  HassLocalize,
  HubEventFireEvent,
  WifiCommandSyncState,
  WifiDelivery,
  WifiDeviceSummary,
  WifiEvent,
  WifiEventsListResponse,
  WifiPressEvent,
  WifiSectionId,
  MatterEventButton,
  MatterEventsResponse,
} from "../shared/ha-context";
import { ControlPanelApi } from "../shared/api/control-panel-api";
import { entityForHub, remoteAttrsForHub } from "../shared/utils/control-panel-selectors";
import { localizeBackendProgress, localizeWifiSyncFailure } from "../shared/utils/backend-state-localization";
import { deliveryFailed } from "../shared/utils/wifi-delivery";
import { describeAction } from "../shared/utils/action-description";
import {
  findRunningWifiDevice,
  selectedDeviceOwnsPendingSync,
  shouldFinalizeWifiHubLoad,
} from "./wifi-commands-state";
import { sanitizeEntityName, sanitizeWifiName } from "../shared/hub-names";
import { buttonTakeover, hubSupportsPowerInput } from "../shared/hub-rules";
import { TOOLS_CARD_STRINGS } from "../strings";
import { appearanceEditorStyles, appearanceLabelsFrom, renderAppearanceEditor, renderDetailEntityTile, type AppearanceDraft, type AppearanceTab } from "../../../../../remote-card/src/entity-icons/appearance-editor";
import { iconHubLine } from "../../../../../remote-card/src/entity-icons/entity-icons";
import { entityPickerStyles } from "../../../../../remote-card/src/entity-icons/entity-picker";
import { entityTile, entityTileStyles } from "../../../../../remote-card/src/entity-icons/entity-tile";
import { renderMatterGlyph } from "../../../../../remote-card/src/entity-icons/matter-icon";
import { bundleEntityAppearance, renameBundleDevice, setBundleEntityAppearance, WIFI_EVENTS_DEVICE_KEY } from "./backup-state";
import {
  activeQuery,
  renderCommandList,
  renderCommandReorder,
  renderListNotice,
  renderPowerDock,
  SEARCH_FROM,
  wifiCommandListStyles,
  type WifiCommandFilter,
} from "./wifi-command-list";
import {
  applyDraftToCommands,
  commandName,
  draftConflicts,
  draftFromCommand,
  otherDeviceTakeovers,
  ownHolder,
  renderCommandActionDialog,
  renderCommandDialog,
  renderEmptyCommands,
  renderKeptNotice,
  renderLegacyUpgradeBody,
  renderRemoveCommandDialog,
  renderUpgradeDialog,
  wifiModelStyles,
  type WifiButtonHolder,
  type WifiCommandDialogState,
  type WifiCommandDraft,
  type WifiDraftConflicts,
  type WifiKeptRecord,
  type WifiModelCommand,
  type WifiModelViewContext,
  type WifiTakeover,
  withLongPressNames,
  type WifiUpgradeDialogState,
  type WifiUpgradePreview,
} from "./wifi-model-view";
import {
  buttonPickerStyles,
  buttonUsesKnown,
  configButtonUses,
  hubButtonUses,
  renderButtonPickerDialog,
  startingLeg,
  type ButtonPickerState,
  type ButtonUse,
  type HubPress,
  type PressLeg,
} from "./wifi-button-picker";

const SLOT_COUNT = 10;

const ID = {
  UP: 174,
  DOWN: 178,
  LEFT: 175,
  RIGHT: 177,
  OK: 176,
  BACK: 179,
  HOME: 180,
  MENU: 181,
  VOL_UP: 182,
  VOL_DOWN: 185,
  MUTE: 184,
  CH_UP: 183,
  CH_DOWN: 186,
  GUIDE: 157,
  DVR: 155,
  PLAY: 156,
  EXIT: 154,
  A: 153,
  B: 152,
  C: 151,
  REW: 187,
  PAUSE: 188,
  FWD: 189,
  RED: 190,
  GREEN: 191,
  YELLOW: 192,
  BLUE: 193,
} as const;

const HARD_BUTTON_ICONS: Record<string, string> = {
  up: "mdi:arrow-up-bold",
  down: "mdi:arrow-down-bold",
  left: "mdi:arrow-left-bold",
  right: "mdi:arrow-right-bold",
  ok: "mdi:check-circle-outline",
  back: "mdi:arrow-u-left-top",
  home: "mdi:home-outline",
  menu: "mdi:menu",
  volup: "mdi:volume-plus",
  voldn: "mdi:volume-minus",
  mute: "mdi:volume-mute",
  chup: "mdi:chevron-up-circle-outline",
  chdn: "mdi:chevron-down-circle-outline",
  guide: "mdi:television-guide",
  dvr: "mdi:record-rec",
  play: "mdi:play-circle-outline",
  exit: "mdi:close-circle-outline",
  rew: "mdi:rewind",
  pause: "mdi:pause-circle-outline",
  fwd: "mdi:fast-forward",
  red: "mdi:circle",
  green: "mdi:circle",
  yellow: "mdi:circle",
  blue: "mdi:circle",
  a: "mdi:alpha-a-circle-outline",
  b: "mdi:alpha-b-circle-outline",
  c: "mdi:alpha-c-circle-outline",
};

const DEFAULT_KEY_LABELS: Record<string, string> = TOOLS_CARD_STRINGS.wifiCommands.keyLabels;

const HARD_BUTTON_ID_MAP: Record<string, number> = {
  up: ID.UP,
  down: ID.DOWN,
  left: ID.LEFT,
  right: ID.RIGHT,
  ok: ID.OK,
  back: ID.BACK,
  home: ID.HOME,
  menu: ID.MENU,
  volup: ID.VOL_UP,
  voldn: ID.VOL_DOWN,
  mute: ID.MUTE,
  chup: ID.CH_UP,
  chdn: ID.CH_DOWN,
  guide: ID.GUIDE,
  dvr: ID.DVR,
  play: ID.PLAY,
  exit: ID.EXIT,
  rew: ID.REW,
  pause: ID.PAUSE,
  fwd: ID.FWD,
  red: ID.RED,
  green: ID.GREEN,
  yellow: ID.YELLOW,
  blue: ID.BLUE,
  a: ID.A,
  b: ID.B,
  c: ID.C,
};

/** A hub key code -> "red"; "" for a key a command can't go on. */
function hardButtonForCode(code: number): string {
  return Object.keys(HARD_BUTTON_ID_MAP).find((name) => HARD_BUTTON_ID_MAP[name] === code) ?? "";
}

const X2_ONLY_HARD_BUTTON_IDS = new Set<number>([ID.C, ID.B, ID.A, ID.EXIT, ID.DVR, ID.PLAY, ID.GUIDE]);
const DEFAULT_ACTION = { action: "perform-action" };

// The default slot name is a protocol-level value, not UI copy: the backend
// stores it verbatim (_default_slot in command_config.py) and the configured-
// slot detection compares against it. Localizing it makes every empty slot
// look configured in non-English locales, so it must never go through
// TOOLS_CARD_STRINGS.
const defaultCommandSlotName = (idx: number) => `Command ${idx + 1}`;

type PressType = "short" | "long";
type ActiveModal = "details" | "action" | null;

function normalizeTransport(value: unknown): "mqtt" | "http" | null {
  const text = String(value ?? "").trim().toLowerCase();
  if (text === "mqtt" || text === "http") return text;
  return null;
}
type HubEventKey = "power_off" | "redundant_off" | "activity_start" | "activity_stop";
type ActivityEventPhase = "start" | "stop";
type HubEventEditorTarget =
  | { kind: "hub"; key: HubEventKey }
  | { kind: "activity"; id: string; phase: ActivityEventPhase }
  | { kind: "wifi_event"; slotIndex: number }
  | { kind: "matter"; button: number; eventType: string };

// The press types a Matter button can declare, in the order the row shows them.
const MATTER_EVENT_ORDER = ["multi_press_1", "multi_press_2", "long_press", "long_release"];

interface ActivityEventEntry {
  start: WifiCommandAction;
  stop: WifiCommandAction;
}

export function wifiSectionRows(): Array<{ id: WifiSectionId; label: string; icon: string }> {
  return [
    { id: "wifi", label: TOOLS_CARD_STRINGS.wifiCommands.wifiCommandsTabLabel, icon: "mdi:wifi" },
    { id: "hub_events", label: TOOLS_CARD_STRINGS.wifiCommands.eventsTabLabel, icon: "mdi:lightning-bolt-outline" },
  ];
}

export function hubEventRows(): Array<{ key: HubEventKey; label: string; icon: string }> {
  return [
    { key: "power_off", label: TOOLS_CARD_STRINGS.wifiCommands.hubEventPowerOff, icon: "mdi:power" },
    { key: "redundant_off", label: TOOLS_CARD_STRINGS.wifiCommands.hubEventRedundantOff, icon: "mdi:power-off" },
  ];
}

// The activity start/stop pair renders as one combined row (like the
// per-activity lines), so it lives outside HUB_EVENT_ROWS; the editor modal
// still needs a title per key.
export function hubEventModalTitle(key: HubEventKey): string {
  const titles: Record<HubEventKey, string> = {
    power_off: TOOLS_CARD_STRINGS.wifiCommands.hubEventPowerOff,
    redundant_off: TOOLS_CARD_STRINGS.wifiCommands.hubEventRedundantOff,
    activity_start: TOOLS_CARD_STRINGS.wifiCommands.hubEventActivityStart,
    activity_stop: TOOLS_CARD_STRINGS.wifiCommands.hubEventActivityStopModalTitle,
  };
  return titles[key];
}

interface WifiCommandAction {
  action: string;
  perform_action?: string;
  service?: string;
  target?: Record<string, unknown>;
  entity_id?: string | string[];
  device_id?: string | string[];
  area_id?: string | string[];
  data?: Record<string, unknown>;
  service_data?: Record<string, unknown>;
  navigation_path?: string;
  url_path?: string;
}

interface WifiCommandSlot {
  name: string;
  add_as_favorite: boolean;
  hard_button: string;
  long_press_enabled: boolean;
  is_power_on: boolean;
  is_power_off: boolean;
  input_activity_id: string;
  activities: string[];
  action: WifiCommandAction;
  long_press_action: WifiCommandAction;
}

type SyncState = WifiCommandSyncState;

/** The Edit device dialog of a deployed Wifi Device: its hub record's name,
 *  icon and (X2) color, written by the editor's device sync. */
interface WifiDeviceEditDialog {
  deviceKey: string;
  deviceId: number;
  hubVersion: string;
  /** The name the dialog opened with; an untouched name is not rewritten. */
  initialName: string;
  name: string;
  appearance: AppearanceDraft;
  /** The hub record is in the cache: without it there is nothing to sync against. */
  cached: boolean;
  pickerOpen: boolean;
  tab: AppearanceTab;
  error: string;
}

class SofabatonWifiCommandsTab extends LitElement {
  private static readonly _DEVICE_SESSION_KEY_PREFIX = "sofabaton_x1s:wifi_commands:selected_device:";

  // Matches the dock wipe (and the slot/card glow keyframes) at 720ms.
  private static readonly _IR_FLASH_DURATION_MS = 720;
  // After a failed device-list load, hass updates retry at most this often.
  private static readonly _HUB_LOAD_RETRY_MS = 15_000;

  static properties = {
    hass: { attribute: false },
    hub: { attribute: false },
    setHubCommandBusy: { attribute: false },
    showCompletion: { attribute: false },
    refreshControlPanelState: { attribute: false },
    lastWifiPress: { attribute: false },
    changeKey: { type: String },
    hubCommandBusy: { type: Boolean },
    loading: { type: Boolean },
    error: { type: String },
    blockedTitle: { type: String },
    blockedMessage: { type: String },
    _commandsData: { state: true },
    _wifiDevices: { state: true },
    _selectedDeviceKey: { state: true },
    _configLoadedForEntryId: { state: true },
    _commandConfigLoading: { state: true },
    _deviceListLoading: { state: true },
    _syncState: { state: true },
    _commandSyncLoading: { state: true },
    _commandSyncRunning: { state: true },
    _commandSyncDeviceKey: { state: true },
    _activeCommandSlot: { state: true },
    _activeCommandModal: { state: true },
    _confirmClearSlot: { state: true },
    _commandSaveError: { state: true },
    _activeCommandActionTab: { state: true },
    _commandEditorDrafts: { state: true },
    _shortSelectorVersion: { state: true },
    _longSelectorVersion: { state: true },
    _createDeviceModalOpen: { state: true },
    _newDeviceName: { state: true },
    _deviceMutationError: { state: true },
    _deleteDeviceKey: { state: true },
    _deletingDeviceKey: { state: true },
    _creatingDevice: { state: true },
    _maxWifiDevices: { state: true },
    _mqttAvailable: { state: true },
    _newDeviceTransport: { state: true },
    _hubEventActions: { state: true },
    _activityEventActions: { state: true },
    _matterEvents: { state: true },
    _matterActions: { state: true },
    _wifiEventsRows: { state: true },
    _wifiEventsLoading: { state: true },
    _wifiEventsDeviceId: { state: true },
    _wifiEventsRecordNeedsSync: { state: true },
    _wifiEventsUpgradeAvailable: { state: true },
    _wifiEventsCapacity: { state: true },
    _wifiEventsStaleConfirm: { state: true },
    _wifiEventsStaleBusy: { state: true },
    _wifiEventsStaleError: { state: true },
    _wifiEventsShowUnconfigured: { state: true },
    _activityEventsShowUnconfigured: { state: true },
    _matterEventsShowUnconfigured: { state: true },
    selectedSection: { attribute: false },
    setSelectedSection: { attribute: false },
    _devicePowerPickerKind: { state: true },
    _activeHubEventTarget: { state: true },
    _hubEventDraft: { state: true },
    _hubEventSelectorVersion: { state: true },
    _hubEventSaveError: { state: true },
    _hubEventActionsLoadFailed: { state: true },
    _hubEventResetError: { state: true },
    _commandConfigLoadFailed: { state: true },
    _commandsSaveError: { state: true },
    _editDeviceDialog: { state: true },
    _deviceEditRunning: { state: true },
    _deviceEditProgress: { state: true },
    _upgradeDialog: { state: true },
    _showUnusedEntries: { state: true },
    _modelCommands: { state: true },
    _modelPowerOn: { state: true },
    _modelPowerOff: { state: true },
    _modelRemoveSlot: { state: true },
    _commandDialog: { state: true },
    _commandActionDraft: { state: true },
    _commandButtonDraft: { state: true },
    _buttonBundle: { state: true },
    _commandQuery: { state: true },
    _commandFilter: { state: true },
    _reorderSlots: { state: true },
    _listNotice: { state: true },
    _listHighlight: { state: true },
    _powerQuery: { state: true },
    _serviceLocalize: { state: true },
    _keptRecordsByKey: { state: true },
    _haSortableReady: { state: true },
    lastHubEvent: { attribute: false },
  };

  static styles = [secondaryTabStyles, wifiModelStyles, wifiCommandListStyles, buttonPickerStyles, operationProgressStyles, addButtonStyles, phraseNameStyles, deliveryPillStyles, hubBrokerFormStyles, entityTileStyles, entityPickerStyles, appearanceEditorStyles, css`
    :host {
      display: flex;
      flex: 1;
      min-height: 0;
      --tools-radius-sm: calc(var(--ha-card-border-radius, 12px) * 0.85);
      --tools-radius-md: var(--ha-card-border-radius, 12px);
      --tools-radius-lg: calc(var(--ha-card-border-radius, 12px) * 1.33);
      --tools-radius-xl: calc(var(--ha-card-border-radius, 12px) * 1.8);
      --tools-radius-pill: 999px;
    }
    .tab-panel { flex: 1; min-height: 0; display: flex; flex-direction: column; padding: 16px; gap: 14px; overflow: hidden; }
    .tab-panel--detail { padding: 0; }
    .list-view { flex: 1; min-height: 0; display: flex; flex-direction: column; gap: 0; overflow: hidden; }
    .list-scroll { flex: 1; min-height: 0; overflow-y: auto; display: flex; flex-direction: column; gap: 14px; padding: 16px 18px 16px 16px; }
    .detail-view { flex: 1; min-height: 0; display: flex; flex-direction: column; gap: 0; overflow: hidden; }
    .sticky-header, .sticky-footer { position: sticky; z-index: 2; background: var(--ha-card-background, var(--card-background-color)); }
    /* Above the command list's own sticky search row: the HTTP / MQTT dropdown opens from here. */
    .sticky-header { top: 0; z-index: 5; border-bottom: 1px solid var(--divider-color); }
    .sticky-footer { bottom: 0; border-top: 1px solid var(--divider-color); padding: 0; }
    .detail-scroll { flex: 1; min-height: 0; overflow-y: auto; padding: 16px; display: flex; flex-direction: column; gap: 14px; }
    .detail-title-row { display: flex; align-items: center; justify-content: space-between; gap: 12px; min-width: 0; padding: 12px 16px; }
    .detail-title-main { display: flex; align-items: center; gap: 10px; min-width: 0; flex: 1; }
    .detail-title-actions { display: flex; align-items: center; gap: 8px; flex: 0 0 auto; }
    /* One row, as in the editors: back, the device, Sync. By the header's width Sync drops to its icon. */
    .sticky-header { container: editor-header / inline-size; }
    .detail-title-stack { display: flex; flex-direction: column; min-width: 0; flex: 1 1 0; }
    .detail-title-meta { display: flex; align-items: center; gap: 6px; min-width: 0; min-height: 20px; margin-top: 3px; }
    .detail-title-meta:empty { display: none; }
    .detail-sync-icon { display: none; }
    @container editor-header (max-width: 440px) {
      .detail-title-row .back-btn, .detail-title-main > .icon-btn { box-sizing: border-box; width: 44px; height: 44px; padding: 0; justify-content: center; }
      .detail-title-main > .detail-entity-tile { padding: 4px; margin-inline: -4px; }
      .detail-title-actions .detail-sync-btn { box-sizing: border-box; display: inline-flex; align-items: center; justify-content: center; width: 44px; height: 44px; padding: 0; }
      .detail-sync-icon { display: inline-flex; --mdc-icon-size: 20px; }
      .detail-sync-label { display: none; }
      .detail-title-meta .delivery-pill { min-height: 24px; box-sizing: border-box; }
    }
    .detail-title { font-size: 18px; font-weight: 700; color: var(--primary-text-color); min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .back-btn, .list-action-btn, .detail-sync-btn, .device-delete-btn { border: 1px solid var(--divider-color); border-radius: var(--tools-radius-sm); background: transparent; color: var(--primary-text-color); font: inherit; }
    .back-btn, .list-action-btn, .detail-sync-btn { padding: 8px 12px; font-weight: 700; cursor: pointer; }
    .back-btn { display: inline-flex; align-items: center; gap: 8px; }
    /* Home Assistant sets --scale-direction to -1 for an RTL language. */
    .rtl-flip { transform: scaleX(var(--scale-direction, 1)); }
    /* Wrapping flex rather than a two-column grid: a grid column would hold
       its place at any width and squeeze the subtitle into a ragged sliver
       (worst in German). The 240px basis drops the button onto its own row
       once the copy would fall below that — driven by the card's own width,
       so it also works in a narrow card inside a wide window, where the
       viewport media queries below never fire. */
    .list-header { display: flex; flex-wrap: wrap; align-items: flex-start; column-gap: 16px; row-gap: 8px; }
    .list-header-copy { flex: 1 1 240px; min-width: 0; }
    .list-header-copy .section-subtitle { margin-top: 0; }
    .list-header-action { flex: 0 0 auto; margin-left: auto; align-self: flex-start; display: flex; gap: 8px; flex-wrap: wrap; justify-content: flex-end; }
    .device-list { display: grid; gap: 6px; }
    .device-card { position: relative; width: 100%; max-width: 100%; box-sizing: border-box; border: 1px solid var(--divider-color); border-radius: var(--ha-card-border-radius, 12px); padding: 9px 10px 9px 12px; background: var(--secondary-background-color, var(--ha-card-background)); text-align: left; display: flex; align-items: center; gap: 10px; cursor: pointer; overflow: hidden; box-shadow: none; transition: border-color 120ms ease, background-color 120ms ease; }
    .device-card[aria-disabled="true"] { cursor: default; opacity: 0.72; }
    .device-card.pending-delete { border-color: color-mix(in srgb, var(--warning-color, #f59e0b) 45%, var(--divider-color)); }
    /* Wifi command press glow — a soft one-shot primary-color ring on
       the device card (list view) or the slot tile (detail view) when
       the matching command is pressed on the physical remote. Same
       720ms timing as the dock wipe and the same color language, so
       the three signals read as one feature. */
    .wifi-ir-flash {
      position: absolute;
      inset: 0;
      pointer-events: none;
      border-radius: inherit;
      box-shadow:
        inset 0 0 0 2px color-mix(in srgb, var(--primary-color) 75%, transparent),
        inset 0 0 14px color-mix(in srgb, var(--primary-color) 22%, transparent),
        0 0 14px color-mix(in srgb, var(--primary-color) 30%, transparent);
      opacity: 0;
      animation: wifiIrGlow 720ms cubic-bezier(0.22, 0.61, 0.36, 1) 1 forwards;
    }
    @keyframes wifiIrGlow {
      0% { opacity: 0; }
      18% { opacity: 1; }
      80% { opacity: 0.7; }
      100% { opacity: 0; }
    }
    @media (prefers-reduced-motion: reduce) {
      .wifi-ir-flash { animation: none; opacity: 0; }
    }
    .device-card:hover, .back-btn:hover, .list-action-btn:hover, .detail-sync-btn:hover, .device-delete-btn:hover { border-color: color-mix(in srgb, var(--primary-color) 55%, var(--divider-color)); }
    .device-card-main { min-width: 0; flex: 1; display: flex; align-items: center; gap: 8px; }
    .device-card-lead { color: var(--state-icon-color, var(--secondary-text-color)); display: inline-flex; align-items: center; justify-content: center; flex: 0 0 auto; }
    .device-card-lead ha-icon { --mdc-icon-size: 16px; }
    .device-card-copy { flex: 1 1 auto; min-width: 0; display: flex; flex-direction: column; justify-content: center; gap: 0; overflow: hidden; }
    .device-card-name { display: block; font-size: 13px; font-weight: 700; line-height: 1.15; color: var(--primary-text-color); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; min-width: 0; }
    .device-card-meta { font-size: 12px; color: var(--secondary-text-color); display: flex; align-items: center; gap: 8px; flex-wrap: nowrap; min-width: 0; margin-left: auto; flex-shrink: 0; }
    .status-pill { display: inline-flex; align-items: center; gap: 6px; border-radius: 999px; padding: 5px 11px; font-size: 12px; font-weight: 700; border: 1px solid var(--divider-color); background: var(--ha-card-background, var(--card-background-color)); white-space: nowrap; flex: 0 0 auto; }
    /* Tone text is mixed toward the theme's primary text so it follows the
       theme's polarity; the pure tone stays on border and tint. */
    .status-pill.sync-ok { border-color: color-mix(in srgb, #48b851 35%, var(--divider-color)); color: color-mix(in srgb, #2e7d32 40%, var(--primary-text-color)); }
    .status-pill.sync-error { border-color: color-mix(in srgb, var(--error-color, #db4437) 35%, var(--divider-color)); color: color-mix(in srgb, var(--error-color, #db4437) 40%, var(--primary-text-color)); }
    .status-pill.sync-running { border-color: color-mix(in srgb, var(--primary-color) 35%, var(--divider-color)); color: color-mix(in srgb, var(--primary-color) 40%, var(--primary-text-color)); }
    .status-pill.sync-pending { border-color: color-mix(in srgb, var(--warning-color, #f59e0b) 40%, var(--divider-color)); color: color-mix(in srgb, var(--warning-color, #f59e0b) 30%, var(--primary-text-color)); }
    .status-pill.sync-ok { background: color-mix(in srgb, #48b851 16%, var(--ha-card-background, var(--card-background-color))); }
    .status-pill.sync-error { background: color-mix(in srgb, var(--error-color, #db4437) 12%, var(--ha-card-background, var(--card-background-color))); }
    .status-pill.sync-running { background: color-mix(in srgb, var(--primary-color) 12%, var(--ha-card-background, var(--card-background-color))); }
    .status-pill.sync-pending { background: color-mix(in srgb, var(--warning-color, #f59e0b) 12%, var(--ha-card-background, var(--card-background-color))); }
    .status-pill ha-icon { --mdc-icon-size: 18px; }
    .device-status-pill { min-width: 0; }
    .device-status-pill-label { min-width: 0; }
    .transport-choice { display: flex; flex-direction: column; gap: 8px; margin-top: 14px; }
    .transport-choice-label { font-size: 12px; font-weight: 700; color: var(--secondary-text-color); }
    .transport-option { display: flex; align-items: flex-start; gap: 10px; padding: 10px 12px; border: 1px solid var(--divider-color); border-radius: var(--tools-radius-sm); cursor: pointer; }
    .transport-option.selected { border-color: var(--primary-color); }
    .transport-option input { margin-top: 2px; accent-color: var(--primary-color); }
    .transport-option-copy { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
    .transport-option-name { font-size: 13px; font-weight: 700; color: var(--primary-text-color); }
    .transport-option-hint { font-size: 12px; color: var(--secondary-text-color); }
    .transport-choice-note { font-size: 11px; color: var(--secondary-text-color); }
    .transport-option-check { font-size: 12px; color: var(--secondary-text-color); margin-top: 4px; }
    .transport-option-check.problem { color: var(--warning-color, #b58a00); }
    .transport-option-actions { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 6px; }
    .device-card-count { display: block; min-width: 0; font-size: 10px; font-weight: 400; line-height: 1.05; color: var(--secondary-text-color); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .device-card-actions { display: flex; align-items: center; gap: 6px; flex: 0 0 auto; margin-left: 4px; }
    .device-delete-btn { width: 32px; height: 32px; display: inline-flex; align-items: center; justify-content: center; padding: 0; cursor: pointer; color: var(--secondary-text-color); flex: 0 0 auto; }
    .device-delete-btn:disabled {
      cursor: default;
      opacity: 0.42;
      color: var(--disabled-text-color, var(--secondary-text-color));
      border-color: color-mix(in srgb, var(--divider-color) 88%, transparent);
      background: transparent;
    }
    .device-delete-btn:disabled:hover {
      border-color: color-mix(in srgb, var(--divider-color) 88%, transparent);
    }
    .list-action-btn:disabled,
    .detail-sync-btn:disabled {
      cursor: default;
      opacity: 0.42;
      color: var(--disabled-text-color, var(--secondary-text-color));
      border-color: color-mix(in srgb, var(--divider-color) 88%, transparent);
    }
    .list-action-btn:disabled:hover,
    .detail-sync-btn:disabled:hover {
      border-color: color-mix(in srgb, var(--divider-color) 88%, transparent);
    }
    /* Pending: the one filled control in the header, so it reads as something to press.
       Not the pure primary: white on it fails in most themes (2:1 on the iOS orange). The
       accent-text mix turns with the theme and the card surface always reads on it. */
    .detail-sync-btn.sync-btn-primary { --_sync-fill: var(--sb-accent-text, var(--primary-color)); --_sync-ink: var(--sb-popup-surface, var(--sb-card-surface, #fff)); border-color: var(--_sync-fill); background: var(--_sync-fill); color: var(--_sync-ink); }
    .detail-sync-btn.sync-btn-primary:hover { border-color: var(--_sync-fill); box-shadow: 0 0 0 3px color-mix(in srgb, var(--primary-color) 35%, transparent); }
    .detail-sync-btn.detail-sync-btn--state-ok {
      border-color: color-mix(in srgb, #48b851 45%, var(--divider-color));
      background: color-mix(in srgb, #48b851 14%, var(--ha-card-background, var(--card-background-color)));
      color: color-mix(in srgb, #2e7d32 40%, var(--primary-text-color));
      opacity: 1;
    }
    .detail-sync-btn.detail-sync-btn--state-ok:disabled {
      border-color: color-mix(in srgb, #48b851 45%, var(--divider-color));
      background: color-mix(in srgb, #48b851 14%, var(--ha-card-background, var(--card-background-color)));
      color: color-mix(in srgb, #2e7d32 40%, var(--primary-text-color));
      opacity: 1;
    }
    .empty-state-card { border: 1px dashed var(--divider-color); border-radius: var(--tools-radius-md); padding: 18px; color: var(--secondary-text-color); line-height: 1.5; }
    .device-power-options { display: grid; gap: 8px; }
    /* The option repeats the sentence's own words, so it starts with a capital here. */
    .device-power-option span { display: block; }
    .device-power-option span::first-letter { text-transform: uppercase; }
    .device-power-option {
      border: 1px solid var(--divider-color);
      border-radius: var(--tools-radius-sm);
      background: transparent;
      color: var(--primary-text-color);
      font: inherit;
      font-size: 13px;
      font-weight: 600;
      text-align: left;
      padding: 10px 12px;
      cursor: pointer;
      transition: border-color 120ms ease, background-color 120ms ease;
    }
    .device-power-option:hover { border-color: color-mix(in srgb, var(--primary-color) 55%, var(--divider-color)); }
    .device-power-option.active {
      border-color: var(--primary-color);
      background: color-mix(in srgb, var(--primary-color) 14%, transparent);
      color: var(--primary-text-color);
    }
    .hub-events { display: grid; gap: 6px; margin-top: 6px; }
    .hub-event-lines { list-style: none; margin: 2px 0 0; padding: 0; display: grid; gap: 6px; }
    .hub-event-line { position: relative; display: flex; align-items: baseline; gap: 8px; min-width: 0; font-size: 13px; line-height: 1.5; color: var(--primary-text-color); border-radius: var(--tools-radius-sm); }
    .hub-event-icon { color: var(--secondary-text-color); display: inline-flex; flex: 0 0 auto; align-self: center; }
    .hub-event-icon ha-icon, .hub-event-icon svg { --mdc-icon-size: 16px; }
    .matter-device-pick { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; font-size: 13px; color: var(--primary-text-color); }
    .matter-device-pick select { font: inherit; color: inherit; background: var(--card-background-color, transparent); border: 1px solid var(--divider-color); border-radius: var(--tools-radius-sm); padding: 4px 8px; }
    .hub-event-icon.power-on { color: #2e7d32; }
    .hub-event-icon.power-off { color: #c62828; }
    .hub-event-action-link:disabled { cursor: default; opacity: 0.5; color: var(--secondary-text-color); }
    .hub-event-clear:disabled { cursor: default; opacity: 0.42; }
    .hub-event-text { min-width: 0; }
    .hub-event-action-link {
      display: inline;
      border: 0;
      background: transparent;
      padding: 0;
      margin: 0;
      font: inherit;
      font-weight: 700;
      font-style: italic;
      color: var(--primary-text-color);
      cursor: pointer;
      text-decoration: underline dotted;
      text-underline-offset: 3px;
    }
    .hub-event-action-link:hover { color: var(--primary-text-color); text-decoration-color: var(--primary-color); }
    /* Positioning anchor for the event-fired glow: the flash overlay hugs
       just the action link instead of the whole sentence row, so combined
       rows (start + stop in one line) show which hook actually fired.
       inline-block keeps the overlay geometry a single rectangle; the link
       text is short enough that moving it to the next line as a unit is
       fine. */
    .hub-event-action-wrap { position: relative; display: inline-block; }
    .hub-event-action-wrap .wifi-ir-flash { inset: -2px -5px; border-radius: 6px; }
    .hub-event-needs-sync { color: var(--warning-color, #b58a00); font-size: 12px; font-weight: 700; }
    .wifi-events-stale { color: var(--warning-color, #b58a00); }
    .wifi-events-stale .hub-event-action-link { display: inline; font-size: inherit; }
    .wifi-events-stale-actions { display: inline-flex; gap: 8px; margin-left: 8px; vertical-align: middle; }
    .wifi-events-stale-error { color: color-mix(in srgb, var(--error-color, #db4437) 40%, var(--primary-text-color)); margin-left: 8px; }
    .wifi-events-stale-error:first-child { margin-left: 0; }
    .hub-event-longpress-toggle {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      margin-left: 10px;
      font-size: 12px;
      color: var(--secondary-text-color);
      cursor: pointer;
      vertical-align: middle;
    }
    .hub-event-longpress-toggle ha-switch { transform: scale(0.8); }
    .hub-event-clear {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      vertical-align: middle;
      width: 18px;
      height: 18px;
      margin-left: 4px;
      padding: 0;
      border: 1px solid var(--divider-color);
      border-radius: 50%;
      background: transparent;
      color: var(--secondary-text-color);
      cursor: pointer;
    }
    .hub-event-clear:hover { border-color: var(--primary-color); color: var(--primary-text-color); }
    .hub-event-clear ha-icon { --mdc-icon-size: 12px; }
    @container sofabaton-card (max-width: 480px) {
      .hub-event-lines { gap: 10px; }
      /* Multi-line sentences: pin the icon to the first text line so the
         wrapped text hangs cleanly next to it, and give the inline action
         link / clear button finger-sized targets. */
      .hub-event-line { align-items: flex-start; gap: 10px; font-size: 14px; line-height: 1.65; }
      .hub-event-icon { align-self: flex-start; margin-top: 3px; }
      .hub-event-icon ha-icon { --mdc-icon-size: 18px; }
      .hub-event-action-link { padding: 2px 0; text-underline-offset: 4px; }
      .hub-event-clear { width: 24px; height: 24px; margin-left: 6px; }
      .hub-event-clear ha-icon { --mdc-icon-size: 14px; }
    }
    .state { flex: 1; display: flex; align-items: center; justify-content: center; color: var(--secondary-text-color); }
    .state.error { color: var(--error-color, #db4437); }
    .blocked-state {
      flex: 1;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: 8px;
      padding: 24px 16px;
      text-align: center;
      color: var(--secondary-text-color);
      line-height: 1.6;
    }
    .blocked-state-title {
      color: var(--primary-text-color);
      font-size: 16px;
      font-weight: 700;
    }
    .blocked-state-sub {
      max-width: 340px;
      font-size: 13px;
    }
    .acc-title {
      font-size: 11px;
      font-weight: 700;
      letter-spacing: 0.06em;
      text-transform: uppercase;
      color: var(--secondary-text-color);
    }
    .section-title-wrap { display: flex; align-items: center; gap: 8px; }
    .section-pill {
      flex: 0 0 auto;
      font-size: 11px;
      font-weight: 600;
      letter-spacing: 0.02em;
      color: var(--secondary-text-color);
      background: color-mix(in srgb, var(--secondary-text-color) 12%, transparent);
      border-radius: var(--tools-radius-pill);
      padding: 2px 9px;
    }
    /* Expander under a section list revealing the hidden unconfigured rows. */
    .show-unconfigured {
      justify-self: start;
      border: 0;
      background: transparent;
      padding: 0;
      margin: 0;
      font: inherit;
      font-size: 13px;
      color: var(--secondary-text-color);
      cursor: pointer;
      text-decoration: underline dotted;
      text-underline-offset: 3px;
    }
    .show-unconfigured:hover { color: var(--primary-text-color); text-decoration-color: var(--primary-color); }
    .section-subtitle, .dialog-note, .dialog-footer-note, .slot-confirm-sub, .empty-hint { color: var(--secondary-text-color); }
    .section-subtitle { font-size: 13px; line-height: 1.5; }
    .list-view .sticky-footer { border-top: none; }
    .wifi-max-devices-note { display: flex; justify-content: center; padding: 8px 16px 4px; font-size: 13px; color: var(--secondary-text-color); }
    .sync-btn, .dialog-btn, .slot-action-btn { border: 1px solid var(--divider-color); border-radius: var(--tools-radius-sm); padding: 8px 12px; background: transparent; color: var(--primary-text-color); font: inherit; font-size: 13px; font-weight: 700; }
    .sync-btn, .dialog-btn, .slot-action-btn, .activity-chip, .checkbox-row, .slot-btn, .icon-btn, .action-tab { cursor: pointer; }
    .sync-btn:hover, .dialog-btn:hover, .slot-action-btn:hover, .activity-chip:hover, .action-tab:hover { border-color: color-mix(in srgb, var(--primary-color) 55%, var(--divider-color)); }
    .sync-btn-primary, .dialog-btn-primary { border-color: var(--primary-color); background: color-mix(in srgb, var(--primary-color) 18%, transparent); }
    .command-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
    .slot-btn { position: relative; border: 1px solid var(--divider-color); border-radius: var(--tools-radius-md); min-height: 108px; cursor: pointer; padding: 0; text-align: left; display: flex; flex-direction: column; overflow: hidden; background: var(--ha-card-background, var(--card-background-color)); }
    .slot-btn:hover { border-color: var(--primary-color); }
    .slot-btn.slot-empty .slot-main { gap: 12px; align-items: center; justify-content: center; flex-direction: column; min-height: 100%; width: 100%; padding: 0; text-align: center; }
    .slot-btn.slot-confirming {
      justify-content: center;
      padding: 0px 12px;
      gap: 6px;
      min-height: 0;
      height: 100%;
    }
    .slot-main { position: relative; display: flex; align-items: flex-start; gap: 8px; padding: 14px 12px 10px; min-width: 0; width: 100%; border: 0; background: transparent; cursor: pointer; text-align: left; }
    .slot-name, .dialog-title, .slot-confirm-title { color: var(--primary-text-color); font-weight: 700; }
    .slot-name { font-size: 15px; line-height: 1.25; overflow-wrap: anywhere; }
    .slot-text-wrap { min-width: 0; flex: 1; text-align: left; }
    .slot-meta { margin-top: 3px; font-size: 12px; color: var(--secondary-text-color); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; display: flex; align-items: center; gap: 4px; }
    .slot-favorite { color: var(--error-color); display: inline-flex; }
    .slot-favorite ha-icon { --mdc-icon-size: 14px; }
    .slot-meta-icon { color: var(--state-icon-color); display: inline-flex; }
    .slot-meta-icon.warning { color: var(--error-color, #db4437); }
    .slot-meta-icon ha-icon { --mdc-icon-size: 14px; }
    .slot-actions { position: absolute; top: 8px; right: 8px; display: flex; align-items: center; gap: 6px; z-index: 1; }
    .slot-flag,
    .slot-clear { width: 26px; height: 26px; min-width: 26px; border-radius: var(--tools-radius-sm); border: 1px solid var(--divider-color); background: var(--ha-card-background, var(--card-background-color)); color: var(--secondary-text-color); display: inline-flex; align-items: center; justify-content: center; padding: 0; opacity: 0.9; }
    .slot-flag { cursor: default; }
    .slot-flag.power-on { color: #2e7d32; border-color: color-mix(in srgb, #2e7d32 35%, var(--divider-color)); }
    .slot-flag.power-off { color: #c62828; border-color: color-mix(in srgb, #c62828 35%, var(--divider-color)); }
    .slot-flag.power-both { color: #f59e0b; border-color: color-mix(in srgb, #f59e0b 35%, var(--divider-color)); }
    .slot-clear:hover { opacity: 1; border-color: var(--primary-color); }
    .slot-clear ha-icon { --mdc-icon-size: 16px; }
    .slot-flag ha-icon { --mdc-icon-size: 14px; }
    .slot-clear { cursor: pointer; }
    .slot-action-btn { margin: 0 10px 10px; border: 1px solid var(--divider-color); border-radius: var(--tools-radius-sm); min-height: 44px; width: auto; background: var(--secondary-background-color, var(--ha-card-background, var(--card-background-color))); color: var(--primary-text-color); font-size: 14px; font-weight: 500; line-height: 1.2; text-align: left; padding: 10px 12px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; transition: background-color 120ms ease, border-color 120ms ease, box-shadow 120ms ease, transform 80ms ease; }
    .slot-action-btn:hover { border-color: var(--primary-color); background: var(--ha-card-background, var(--card-background-color)); }
    .slot-action-btn:active { transform: translateY(1px); }
    .slot-confirm-title { font-size: 15px; line-height: 1.2; margin: 0; }
    .slot-confirm-sub { font-size: 12px; line-height: 1.3; margin: 0; }
    .slot-confirm-actions { display: flex; gap: 8px; margin-top: 2px; }
    .slot-btn.slot-confirming .dialog-btn {
      min-height: 40px;
      min-width: 72px;
      padding: 0 10px;
      font-size: 13px;
    }
    .modal-backdrop { position: fixed; inset: 0; z-index: 9999; display: flex; align-items: center; justify-content: center; padding: max(18px, var(--sb-dialog-top, 8px)) 18px 18px; background: rgba(0, 0, 0, 0.52); }
    .dialog { width: min(760px, calc(100vw - 36px)); max-height: min(82vh, 900px, 100%); display: flex; flex-direction: column; border-radius: var(--tools-radius-lg); border: 1px solid var(--divider-color); background: var(--sb-dialog-surface, var(--ha-dialog-surface-background, var(--mdc-theme-surface, var(--card-background-color, var(--primary-background-color, #fff))))); position: relative; isolation: isolate; box-shadow: var(--ha-card-box-shadow, 0 8px 28px rgba(0,0,0,0.28)); overflow: hidden; }
    .dialog::before { content: ""; position: absolute; inset: 0; z-index: -1; border-radius: inherit; pointer-events: none; -webkit-backdrop-filter: var(--sb-dialog-backdrop-filter, none); backdrop-filter: var(--sb-dialog-backdrop-filter, none); }
    .dialog.small { width: min(500px, calc(100vw - 36px)); }
    .dialog-header, .dialog-footer { display: flex; align-items: center; gap: 12px; padding: 14px 16px; }
    .dialog-header { border-bottom: 1px solid var(--divider-color); }
    .dialog-title { font-size: 16px; flex: 1; }
    .dialog-close,
    .icon-btn {
      width: 34px;
      height: 34px;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      border: 1px solid var(--divider-color);
      border-radius: var(--tools-radius-sm);
      background: var(--ha-card-background, var(--card-background-color));
      color: var(--secondary-text-color);
      cursor: pointer;
      transition: border-color 120ms ease, background-color 120ms ease, transform 80ms ease, color 120ms ease;
    }
    .dialog-close:hover,
    .icon-btn:hover {
      border-color: var(--primary-color);
      background: color-mix(in srgb, var(--primary-color) 10%, var(--ha-card-background, var(--card-background-color)));
      color: var(--primary-text-color);
    }
    .dialog-close:active,
    .icon-btn:active {
      transform: translateY(1px);
    }
    .dialog-close:focus-visible,
    .icon-btn:focus-visible {
      outline: none;
      box-shadow: 0 0 0 2px color-mix(in srgb, var(--primary-color) 45%, transparent);
    }
    .icon-btn:disabled { opacity: 0.42; cursor: default; pointer-events: none; }
    .dialog-body {
      padding: 16px;
      display: flex;
      flex-direction: column;
      gap: 12px;
      overflow-y: auto;
      /* Fields in dialogs share the card's field surface (card-styles.ts);
         the theme's own input fill is not trusted (Caule aliases it to the
         primary colour) and HA controls fall back to a light default when
         --ha-color-form-background is absent. */
      --ha-color-form-background: var(
        --sb-field-surface,
        var(
          --secondary-background-color,
          color-mix(in srgb, var(--ha-card-background, var(--card-background-color)) 92%, black)
        )
      );
      --ha-color-form-background-hover: var(--ha-color-form-background);
    }
    .dialog-note {
      border: 1px solid color-mix(in srgb, var(--info-color, var(--primary-color)) 42%, var(--divider-color));
      border-radius: var(--tools-radius-md);
      padding: 12px;
      background: color-mix(in srgb, var(--info-color, var(--primary-color)) 12%, var(--ha-card-background, var(--card-background-color)));
      color: var(--primary-text-color);
      font-size: 13px;
      line-height: 1.45;
      display: flex;
      align-items: flex-start;
      gap: 10px;
    }
    .dialog-note::before {
      content: "";
      width: 18px;
      height: 18px;
      border-radius: 50%;
      background: color-mix(in srgb, var(--info-color, var(--primary-color)) 22%, transparent);
      flex: 0 0 18px;
      margin-top: 1px;
    }
    .dialog-footer { border-top: 1px solid var(--divider-color); justify-content: space-between; }
    .dialog-footer-actions { display: flex; gap: 8px; }
    .dialog-footer-note { min-height: 18px; font-size: 13px; color: var(--error-color, #db4437); }
    .config-block { display: grid; gap: 14px; }
    .config-group { display: grid; gap: 14px; padding: 14px; border: 1px solid var(--divider-color); border-radius: var(--tools-radius-md); background: color-mix(in srgb, var(--ha-card-background, transparent) 92%, #000); }
    .checkbox-row { width: 100%; box-sizing: border-box; border: 0; background: transparent; padding: 0; display: grid; grid-template-columns: auto minmax(0, 1fr) auto; align-items: center; column-gap: 10px; row-gap: 2px; font-size: 13px; cursor: pointer; color: inherit; text-align: left; }
    .checkbox-row[disabled] { cursor: default; opacity: 0.6; }
    .checkbox-row.active .checkbox-icon { border-color: var(--primary-color); background: color-mix(in srgb, var(--primary-color) 20%, transparent); }
    .checkbox-left { display: contents; }
    .checkbox-copy { display: flex; flex-direction: column; align-items: flex-start; gap: 2px; min-width: 0; text-align: left; }
    .checkbox-icon { width: 26px; height: 26px; border-radius: 50%; border: 1px solid var(--divider-color); background: color-mix(in srgb, var(--ha-card-background, transparent) 88%, #000); display: flex; align-items: center; justify-content: center; transition: background-color 120ms ease, border-color 120ms ease; }
    .checkbox-icon ha-icon { --mdc-icon-size: 16px; }
    .checkbox-copy > span:first-child { font-size: 14px; line-height: 1.35; }
    .checkbox-subtext { min-height: 1.35em; font-size: 12px; line-height: 1.35; color: var(--secondary-text-color); white-space: normal; }
    .button-conflict-hint { font-size: 12px; line-height: 1.35; color: var(--warning-color, var(--secondary-text-color)); padding: 2px 0 4px; }
    .checkbox-row ha-switch { align-self: center; }
    .checkbox-row.nested-control { padding-left: 36px; }
    .activities-label, .warning-label, .action-helper { font-size: 12px; font-weight: 700; letter-spacing: 0.04em; text-transform: uppercase; color: var(--secondary-text-color); }
    .activities-label.disabled { opacity: 0.55; }
    .activity-chip-row { display: flex; flex-wrap: wrap; gap: 8px; }
    .activity-chip { border: 1px solid var(--divider-color); border-radius: 999px; background: color-mix(in srgb, var(--ha-card-background, transparent) 90%, #000); color: inherit; padding: 6px 12px; font: inherit; }
    .activity-chip.active, .action-tab.active { background: color-mix(in srgb, var(--primary-color) 20%, transparent); border-color: var(--primary-color); color: var(--primary-color); }
    .activity-chip.disabled,
    .activity-chip:disabled,
    .activity-chip.disabled.active,
    .activity-chip:disabled.active {
      opacity: 0.45;
      cursor: default;
      border-color: var(--divider-color);
      background: color-mix(in srgb, var(--ha-card-background, transparent) 90%, #000);
      color: inherit;
      pointer-events: none;
    }
    .activity-chip.disabled:hover,
    .activity-chip:disabled:hover,
    .activity-chip.disabled.active:hover,
    .activity-chip:disabled.active:hover {
      border-color: var(--divider-color);
      background: color-mix(in srgb, var(--ha-card-background, transparent) 90%, #000);
      color: inherit;
    }
    .action-tabs { display: flex; gap: 8px; }
    .action-tab { border: 1px solid var(--divider-color); border-radius: 999px; padding: 7px 12px; background: transparent; color: var(--primary-text-color); font: inherit; font-size: 13px; font-weight: 700; }
    .action-selector-wrap[hidden] { display: none; }
    .hub-events[hidden] { display: none; }
    .dialog-text { font-size: 14px; line-height: 1.55; color: var(--primary-text-color); }
    .dialog-body ha-input,
    .dialog-body ha-textfield,
    .dialog-body ha-selector {
      width: 100%;
      --mdc-select-fill-color: color-mix(in srgb, var(--ha-card-background, var(--card-background-color)) 92%, black);
      --mdc-select-hover-fill-color: color-mix(in srgb, var(--ha-card-background, var(--card-background-color)) 92%, black);
      --mdc-select-idle-line-color: var(--divider-color);
      --mdc-select-hover-line-color: var(--primary-color);
      --mdc-select-focused-line-color: var(--primary-color);
      --mdc-select-label-ink-color: var(--secondary-text-color);
      --mdc-select-ink-color: var(--primary-text-color);
      --mdc-theme-on-surface: var(--primary-text-color);
      --mdc-theme-text-primary-on-background: var(--primary-text-color);
      --mdc-theme-primary: var(--primary-color);
    }
    .dialog-body ha-input {
      --ha-input-padding-top: 0;
      --ha-input-padding-bottom: 0;
    }
    /* The dialogs are position: fixed over the whole window, so they stay on
       a viewport media query — a wide screen should get the centered
       floating dialog even when the card itself is narrow. */
    @media (max-width: 640px) {
      .modal-backdrop { padding: var(--sb-dialog-top, 8px) 0 0; align-items: flex-start; }
      .dialog, .dialog.small { width: 100%; max-height: 100%; border-radius: 0 0 var(--tools-radius-lg) var(--tools-radius-lg); }
      .dialog-footer { padding-bottom: max(env(safe-area-inset-bottom), 12px); }
    }
    @container sofabaton-card (max-width: 480px) {
      .command-grid { grid-template-columns: 1fr; }
      /* .list-header wraps on its own (see above) — no narrow-card override,
         and no full-width stretch: the Add button stays the same pill it is
         in the entity editor. */
      .detail-title-row { gap: 8px; }
      .detail-title-main { min-width: 0; flex: 1; }
      .detail-title-actions { gap: 6px; min-width: max-content; }
      .detail-sync-btn, .list-action-btn { flex: 0 0 auto; white-space: nowrap; }
      .device-card { align-items: center; gap: 10px; padding: 10px 12px; }
      .device-card-main { align-items: center; flex-direction: row; gap: 8px; }
      .device-card-meta { margin-left: auto; flex-wrap: nowrap; gap: 8px; }
      .device-status-pill { padding: 6px; min-width: 32px; justify-content: center; }
      .device-status-pill-label { display: none; }
    }
  `];

  declare hass: HassLike | null;
  declare hub: ControlPanelHubState | null;
  setHubCommandBusy?: ((busy: boolean, label?: string | null, entryId?: string) => void) | null;
  /** The dock's completion notice: how a sync this tab started ended. */
  showCompletion?: ((notice: { tone: "success" | "error"; label: string }, entryId: string) => void) | null;
  refreshControlPanelState?: (() => Promise<void> | void) | null;
  /** Moves when the command-config store is saved or the hub's cache rows
   *  move ("revision|cache version"): the open lists reload. */
  changeKey = "";
  private _followTimer: ReturnType<typeof setTimeout> | null = null;
  hubCommandBusy = false;
  declare loading: boolean;
  declare error: string | null;
  blockedTitle: string | null = null;
  blockedMessage: string | null = null;
  lastWifiPress: WifiPressEvent | null = null;
  private _irFlashClearTimer: ReturnType<typeof setTimeout> | null = null;
  private _irFlashClearForReceivedAt: number | null = null;

  private _commandsData: WifiCommandSlot[] = this._normalizeCommandsForStorage([]);
  private _wifiDevices: WifiDeviceSummary[] = [];
  private _selectedDeviceKey: string | null = null;
  private _configLoadedForEntryId: string | null = null;
  private _commandConfigLoading = false;
  private _deviceListLoading = false;
  private _syncState: SyncState = this._defaultSyncState();
  private _commandSyncLoading = false;
  private _commandSyncRunning = false;
  private _commandSyncDeviceKey: string | null = null;
  private _commandSyncPollTimer: number | null = null;
  private _activeCommandSlot: number | null = null;
  private _activeCommandModal: ActiveModal = null;
  private _confirmClearSlot: number | null = null;
  private _commandSaveError = "";
  private _activeCommandActionTab: PressType = "short";
  private _commandEditorDrafts: Record<number, WifiCommandSlot> = {};
  private _shortSelectorVersion = 0;
  private _longSelectorVersion = 0;
  private _createDeviceModalOpen = false;
  private _newDeviceName = "";
  private _deviceMutationError = "";
  private _deleteDeviceKey: string | null = null;
  private _deletingDeviceKey: string | null = null;
  private _creatingDevice = false;
  private _maxWifiDevices = 5;
  // The MQTT option shows only when the backend reports X2 + MQTT integration.
  private _mqttAvailable = false;
  // New devices default to MQTT where it is offered (the faster path).
  private _newDeviceTransport: "mqtt" | "http" = "mqtt";
  // The selected device's delivery pill: how its presses reach Home
  // Assistant, Test, and on an X2 the method choice.
  private readonly _delivery = new DeliveryPillController(this);
  // The Edit device dialog (deployed devices only) and the device sync it starts.
  private _editDeviceDialog: WifiDeviceEditDialog | null = null;
  private _deviceEditRunning = false;
  private _deviceEditProgress: BackupProgressEvent | null = null;
  // The upgrade to one record per command (Wifi Commands redesign R4b).
  private _upgradeDialog: (WifiUpgradeDialogState & { deviceKey: string }) | null = null;
  private _showUnusedEntries = false;
  // An upgraded device's commands in their remote order, its power ids,
  // and the dialogs of its page (Wifi Commands redesign R4c).
  private _modelCommands: WifiModelCommand[] = [];
  private _modelPowerOn: number | null = null;
  private _modelPowerOff: number | null = null;
  private _modelCapacity = 50;
  private _modelRemoveSlot: number | null = null;
  private _commandDialog: WifiCommandDialogState | null = null;
  // The command's Action while its own dialog is open; Done puts it in the
  // command dialog's draft.
  private _commandActionDraft: { action: WifiCommandAction } | null = null;
  private _commandButtonDraft: ButtonPickerState | null = null;
  private _buttonBundle: { entryId: string; bundle: BackupBundlePayload | null } | null = null;
  private _modelActionVersion = 0;
  // The command list: its search and filter, the new order while reordering
  // (slots), the word on what just happened and the row it is about.
  private _commandQuery = "";
  private _commandFilter: WifiCommandFilter = "all";
  private _reorderSlots: number[] | null = null;
  private _listNotice: { text: string; undo?: () => void } | null = null;
  private _listNoticeTimer: ReturnType<typeof setTimeout> | null = null;
  private _listHighlight: number | null = null;
  private _powerQuery = "";
  // Home Assistant's names for the Actions, per language.
  private _serviceLocalize: HassLocalize | null = null;
  private _serviceLocalizeLanguage: string | null = null;
  private _keptRecordsByKey: Record<string, WifiKeptRecord[]> = {};
  private _haSortableReady = Boolean(customElements.get("ha-sortable"));
  // The hub's MQTT broker link (the create dialog's MQTT option) and the
  // form that points the hub at a broker.
  private readonly _brokerForm = new HubBrokerFormController(this, () => this.hass);
  private _hubEventActions: Record<HubEventKey, WifiCommandAction> = this._defaultHubEventActions();
  private _activityEventActions: Record<string, ActivityEventEntry> = {};
  // The X2's Matter buttons (matter-events-plan): null until loaded, and the
  // section shows only when the backend found this hub's Matter device.
  private _matterEvents: MatterEventsResponse | null = null;
  private _matterActions: Record<string, Record<string, WifiCommandAction>> = {};
  // ── WIFI EVENTS group (docs/internal/wifi-events-plan.md §5) ────────
  private _wifiEventsRows: WifiEvent[] | null = null;
  private _wifiEventsLoading = false;
  private _wifiEventsDeviceId: number | null = null;
  /** The record differs from its last deploy (staged events, or a deploy
   *  from before the single-record model still holding long records). */
  private _wifiEventsRecordNeedsSync = false;
  // The events record's layout (Wifi Commands redesign R4e): a 25-slot
  // record offers the upgrade; the capacity comes from the backend.
  private _wifiEventsUpgradeAvailable = false;
  private _wifiEventsCapacity: number | null = null;
  private _wifiEventsStaleConfirm = false;
  private _wifiEventsStaleBusy = false;
  private _wifiEventsStaleError = "";
  // One-way expanders: unconfigured rows stay hidden until the user asks.
  private _wifiEventsShowUnconfigured = false;
  private _activityEventsShowUnconfigured = false;
  private _matterEventsShowUnconfigured = false;
  selectedSection: WifiSectionId = "wifi";
  setSelectedSection: (section: WifiSectionId) => void = () => {};
  private _devicePowerPickerKind: "on" | "off" | null = null;
  private _activeHubEventTarget: HubEventEditorTarget | null = null;
  private _hubEventDraft: WifiCommandAction | null = null;
  private _hubEventSelectorVersion = 0;
  private _hubEventSaveError = "";
  private _hubEventActionsLoading = false;
  // A failed event-actions or command-config load leaves the maps/slots at
  // defaults; those must never be saved back over the stored config, so the
  // editors stay locked behind a retry until a load succeeds (CR-F3-4).
  private _hubEventActionsLoadFailed = false;
  private _hubEventResetError = "";
  private _commandConfigLoadFailed = false;
  private _commandsSaveError = "";
  // Bumped whenever the hub changes; a device/sync-progress reply is also
  // dropped unless its device is still the selected one (CR-F3-6).
  private _deviceLoadGeneration = 0;
  // The hub whose state the tab holds, and the load chain in flight for it
  // (CR-F3-11): re-entrant calls join the running chain, and a failed list
  // load is not retried on every hass update.
  private _stateEntryId: string | null = null;
  private _hubLoad: { entryId: string; promise: Promise<void> } | null = null;
  private _hubLoadFailedAt: { entryId: string; at: number } | null = null;
  private _deviceSessionRestoreTried = false;
  // Last dirty value announced to the host via `editor-dirty-changed`, so
  // the event only fires on transitions.
  private _dirtyDockNotified = false;
  lastHubEvent: HubEventFireEvent | null = null;
  private _hubEventFlashClearTimer: ReturnType<typeof setTimeout> | null = null;
  private _hubEventFlashClearForReceivedAt: number | null = null;
  connectedCallback() {
    super.connectedCallback();
    if (!this._haSortableReady) {
      void customElements.whenDefined("ha-sortable").then(() => { this._haSortableReady = true; });
    }
    void this._ensureLoadedForCurrentHub();
  }

  disconnectedCallback() {
    super.disconnectedCallback();
    this._clearPollTimer();
    this._setListNotice(null);
    if (this._followTimer) {
      clearTimeout(this._followTimer);
      this._followTimer = null;
    }
    if (this._irFlashClearTimer) {
      clearTimeout(this._irFlashClearTimer);
      this._irFlashClearTimer = null;
      this._irFlashClearForReceivedAt = null;
    }
    if (this._hubEventFlashClearTimer) {
      clearTimeout(this._hubEventFlashClearTimer);
      this._hubEventFlashClearTimer = null;
      this._hubEventFlashClearForReceivedAt = null;
    }
  }

  protected willUpdate(changed: Map<string, unknown>) {
    if (changed.has("_selectedDeviceKey") && this.hasUpdated) this._resetCommandList();
  }

  protected updated(changed: Map<string, unknown>) {
    if (changed.has("hass")) this._loadServiceNames();
    if (changed.has("hub")) this._deviceSessionRestoreTried = false;
    if (changed.has("hub") || changed.has("hass")) void this._ensureLoadedForCurrentHub();
    if (changed.has("changeKey") && changed.get("changeKey") !== undefined) this._scheduleFollow();
    if (changed.has("hub") || changed.has("_selectedDeviceKey")) this._persistSelectedDeviceSession();
    this._scheduleSyncPoll();
    this._notifyDirtyDock();
    this.renderRoot
      .querySelectorAll<HTMLElement>("ha-selector[data-hide-action-type='1']")
      .forEach((element) => this._hideUiActionTypeSelector(element));
  }

  // Tell the host card whether the user is inside a device editor (detail
  // view) whose stored config still needs a deploy to the hub, so its
  // bottom dock can show the dirty banner. Mirrors the render() gating:
  // list view, Events section, and guard states never count as "in the
  // editor", and a running deploy is narrated by the dock itself.
  private _dockSyncNotified = false;

  /** The header Sync button's own conditions (see _renderSyncActionButton). */
  private _dockSyncAllowed(): boolean {
    return this._syncState.sync_needed
      && this._syncState.status !== "running"
      && !this._remoteUnavailable()
      && !(this._hubCommandLocked() && !this._selectedDeviceOwnsPendingSync());
  }

  /** The host dock's Sync button: the same sync the editor's header starts. */
  syncFromDock() {
    if (this._selectedWifiDevice() && this._dockSyncAllowed()) void this._runCommandConfigSync();
  }

  private _notifyDirtyDock() {
    const inEditor = this.selectedSection === "wifi"
      && !this.loading
      && !this.error
      && !!this.hub
      && !(this.blockedTitle && this.blockedMessage)
      && !!this._selectedWifiDevice();
    const dirty = inEditor
      && this._syncState.sync_needed
      && this._syncState.status !== "running";
    const canSync = dirty && this._dockSyncAllowed();
    if (dirty === this._dirtyDockNotified && canSync === this._dockSyncNotified) return;
    this._dirtyDockNotified = dirty;
    this._dockSyncNotified = canSync;
    this.dispatchEvent(new CustomEvent("editor-dirty-changed", {
      detail: { dirty, canSync },
      bubbles: true,
      composed: true,
    }));
  }

  private _useLegacyTextField() {
    return Boolean(customElements.get("ha-textfield")) && !customElements.get("ha-input");
  }

  protected render() {
    if (this.loading) return html`<div class="state">${TOOLS_CARD_STRINGS.common.loading}</div>`;
    if (this.error) return html`<div class="state error">${this.error}</div>`;
    if (!this.hub) return html`<div class="state">${TOOLS_CARD_STRINGS.common.noHubsFound}</div>`;
    if (this.blockedTitle && this.blockedMessage) {
      return html`
        <div class="tab-panel">
          <div class="blocked-state">
            <div class="blocked-state-title">${this.blockedTitle}</div>
            <div class="blocked-state-sub">${this.blockedMessage}</div>
          </div>
        </div>
      `;
    }

    if (this.selectedSection === "hub_events") {
      return html`
        <div class="tab-panel">
          ${renderSecondaryTabShell({
            connected: true,
            items: wifiSectionRows(),
            selectedId: "hub_events",
            onSelect: this._selectSection,
            shellClassName: "secondary-view-shell--edge",
            content: renderSecondaryViewBody({
              connected: true,
              padded: false,
              scroll: false,
              className: "list-view",
              content: this._renderHubEventsView(),
            }),
          })}
          ${this._renderHubEventActionModal()}
        </div>
      `;
    }

    const selectedDevice = this._selectedWifiDevice();
    if (!selectedDevice) {
      return html`
        <div class="tab-panel">
          ${renderSecondaryTabShell({
            connected: true,
            items: wifiSectionRows(),
            selectedId: "wifi",
            onSelect: this._selectSection,
            shellClassName: "secondary-view-shell--edge",
            content: renderSecondaryViewBody({
              connected: true,
              padded: false,
              scroll: false,
              className: "list-view",
              content: this._renderDeviceListView(),
            }),
          })}
          ${this._renderDetailsModal()}
          ${this._renderActionModal()}
          ${this._renderCreateDeviceModal()}
          ${this._renderDeleteDeviceModal()}
        </div>
      `;
    }
    const remoteUnavailable = this._remoteUnavailable();
    const syncRunning = this._syncState.status === "running";

    return this._renderSelectedDeviceView({
      selectedDevice,
      remoteUnavailable,
      syncRunning,
    });
  }

  private _renderSelectedDeviceView({
    selectedDevice,
    remoteUnavailable,
    syncRunning,
  }: {
    selectedDevice: WifiDeviceSummary;
    remoteUnavailable: boolean;
    syncRunning: boolean;
  }) {
    const externallyLocked = this._hubCommandLocked() && !this._selectedDeviceOwnsPendingSync();
    // A device still on the 10-slot layout opens read-only, in the new
    // layout, with its Upgrade (redesign plan N1); an upgraded one lists its
    // commands (made editable in R4c).
    const legacy = Boolean(selectedDevice.upgrade_available);
    const newModel = Number(selectedDevice.model) === 2;
    const showsCommands = !remoteUnavailable && !this._deviceEditRunning && !syncRunning && !this._commandConfigLoadFailed;
    const commandList = showsCommands && newModel && this._modelCommands.length > 0;
    // The sentences on power make room while the user looks for a command or moves one.
    const showsPower = showsCommands && this._supportsPowerInputConfig()
      && (!newModel || (commandList && !this._reorderSlots && !activeQuery(this._modelCommands.length, this._commandQuery)));
    return html`
      <div class="tab-panel tab-panel--detail">
        <div class="detail-view">
          <div class="sticky-header">
            <div class="detail-title-row">
              <div class="detail-title-main">
                <button class="back-btn" aria-label=${TOOLS_CARD_STRINGS.common.backAria} @click=${this._goBackToDeviceList}>
                  <ha-icon class="rtl-flip" icon="mdi:arrow-left"></ha-icon>
                </button>
                ${this._renderDeviceEdit(selectedDevice, remoteUnavailable || syncRunning || externallyLocked)}
                <div class="detail-title-stack">
                  <div class="detail-title">${selectedDevice.device_name}</div>
                  <div class="detail-title-meta">${this._renderDeliveryPill(selectedDevice, remoteUnavailable || syncRunning || externallyLocked)}</div>
                </div>
              </div>
              <div class="detail-title-actions">
                ${legacy && !syncRunning
                  ? this._renderUpgradePill(remoteUnavailable || externallyLocked)
                  : this._renderSyncActionButton({ remoteUnavailable, syncRunning, externallyLocked })}
              </div>
            </div>
          </div>
          <div class="detail-scroll ${commandList ? "detail-scroll--list" : ""}">
            ${remoteUnavailable
              ? nothing
              : this._deviceEditRunning
                ? renderOperationProgress({
                    mode: "restore",
                    title: TOOLS_CARD_STRINGS.activities.syncingTitle,
                    message: localizeBackendProgress(this._deviceEditProgress, "entity_sync"),
                  })
              : syncRunning
                ? renderOperationProgress({
                    mode: "wifi-deploy",
                    title: TOOLS_CARD_STRINGS.wifiCommands.deployingTitle,
                    message: localizeBackendProgress(this._syncState, "wifi_deploy"),
                  })
                : this._commandConfigLoadFailed
                  ? this._renderLoadFailedNotice(
                      TOOLS_CARD_STRINGS.wifiCommands.commandsLoadFailed,
                      () => { void this._loadCommandConfigFromBackend(true); },
                    )
                  : html`
                    ${this._commandsSaveError
                      ? html`<div class="section-subtitle wifi-events-stale" role="alert"><span class="wifi-events-stale-error">${this._commandsSaveError}</span></div>`
                      : nothing}
                    ${legacy
                      ? renderLegacyUpgradeBody(
                          selectedDevice.upgrade_preview as WifiUpgradePreview | null | undefined,
                          this._modelViewContext(),
                          {
                            showUnused: this._showUnusedEntries,
                            disabled: remoteUnavailable || externallyLocked,
                            onToggleUnused: () => { this._showUnusedEntries = !this._showUnusedEntries; },
                            onUpgrade: this._openUpgradeDialog,
                          },
                        )
                      : newModel
                        ? this._renderModelBody(remoteUnavailable || externallyLocked)
                        : html`<div class="command-grid">
                            ${(() => {
                              const press = this._activeWifiPressFlash();
                              return this._commandsList().map((command, idx) => this._renderSlot(command, idx, press));
                            })()}
                          </div>`}
                  `}
          </div>
          ${renderListNotice(this._listNotice
            ? { text: this._listNotice.text, onUndo: this._hubCommandLocked() ? undefined : this._listNotice.undo }
            : null)}
          ${showsPower
            ? renderPowerDock(
                { on: this._devicePowerCommandName("on"), off: this._devicePowerCommandName("off") },
                { disabled: legacy || this._hubCommandLocked(), onPick: (kind) => this._openDevicePowerPicker(kind) },
              )
            : nothing}
        </div>
        ${this._renderDetailsModal()}
        ${this._renderActionModal()}
        ${this._renderCreateDeviceModal()}
        ${this._renderDeleteDeviceModal()}
        ${this._renderDevicePowerPickerModal()}
        ${this._renderEditDeviceDialog()}
        ${this._delivery.renderDialogs()}
        ${this._renderUpgradeDialog()}
        ${this._renderModelCommandDialog()}
        ${this._renderCommandActionDialog()}
        ${this._renderCommandButtonDialog()}
        ${this._renderRemoveCommandDialog()}
      </div>
    `;
  }

  // ── An upgraded device's page (Wifi Commands redesign R4c) ──────────

  /** The pressed command of the selected upgraded device: a press carries
   *  the command's slot as its index. */
  private _modelPressFlash(): { slot: number; key: number } | null {
    const press = this._activeWifiPressFlash();
    if (!press || press.commandIndex == null || !this._pressMatchesDevice(press, this._selectedWifiDevice())) return null;
    return { slot: press.commandIndex, key: press.receivedAt };
  }

  /** Wifi Events on the 25-slot layout: the upgrade's invitation, where
   *  the limit applies (R0 mockup); on the new layout, the limit. */
  private _renderWifiEventsUpgrade() {
    const W = TOOLS_CARD_STRINGS.wifiCommands;
    if (this._wifiEventsUpgradeAvailable) {
      const disabled = this._hubCommandLocked() || this._remoteUnavailable() || this._commandSyncRunning;
      return html`<div class="wm-upgrade-notice wm-events-upgrade">
        <ha-icon icon="mdi:arrow-up-circle-outline"></ha-icon>
        <div class="wm-upgrade-notice-copy">
          <span>${W.eventsUpgradeNotice}</span>
          <button class="wm-upgrade-btn" ?disabled=${disabled} @click=${this._openEventsUpgradeDialog}>${W.eventsUpgradeButton}</button>
        </div>
      </div>`;
    }
    if ((this._wifiEventsRows ?? []).length && this._wifiEventsCapacity) {
      return html`<div class="section-subtitle">${W.eventsCapacity(this._wifiEventsCapacity)}</div>`;
    }
    return nothing;
  }

  private _openEventsUpgradeDialog = async () => {
    const hubEntryId = String(this.hub?.entry_id || "").trim();
    if (!hubEntryId || this._hubCommandLocked()) return;
    const deviceKey = WIFI_EVENTS_DEVICE_KEY;
    this._upgradeDialog = { deviceKey, deviceName: null, loading: true, error: "", preview: null, removedExpanded: false };
    try {
      const preview = await this.api().planWifiUpgrade(hubEntryId, deviceKey);
      if (this._upgradeDialog?.deviceKey !== deviceKey) return;
      this._upgradeDialog = { ...this._upgradeDialog, loading: false, preview: preview as unknown as WifiUpgradePreview };
    } catch (error) {
      if (this._upgradeDialog?.deviceKey !== deviceKey) return;
      this._upgradeDialog = { ...this._upgradeDialog, loading: false, error: localizeWifiSyncFailure(error) };
    }
  };

  /** The events upgrade, then the sync that removes the placeholders. The
   *  Events view has no progress line, so the dock narrates it. */
  private async _confirmEventsUpgrade(fingerprint: string, hubEntryId: string) {
    const strings = TOOLS_CARD_STRINGS.wifiCommands;
    this._commandSyncRunning = true;
    this._setSharedHubCommandBusy(true, strings.upgradeEventsBusy, hubEntryId);
    try {
      const result = await this.api().upgradeWifiDevice(hubEntryId, WIFI_EVENTS_DEVICE_KEY, fingerprint);
      const sync = result?.sync;
      if (sync && sync.status === "failed") {
        this.showCompletion?.({
          tone: "error",
          label: strings.upgradeEventsSyncStopped(localizeWifiSyncFailure(sync.error_code || "sync_failed")),
        }, hubEntryId);
      } else {
        this.showCompletion?.({ tone: "success", label: strings.upgradeEventsDone }, hubEntryId);
      }
    } catch (error) {
      this.showCompletion?.({ tone: "error", label: localizeWifiSyncFailure(error) }, hubEntryId);
    } finally {
      this._commandSyncRunning = false;
      await this._loadWifiEventsRows();
      await this._refreshControlPanelState();
      this._setSharedHubCommandBusy(false, null, hubEntryId);
    }
  }

  private _isModelDevice() {
    return Number(this._selectedWifiDevice()?.model) === 2;
  }

  /** An upgraded device's commands, power and limit from its payload. */
  private _applyModelPayload(payload: Record<string, unknown> | null | undefined) {
    const wifi = (payload?.wifi || {}) as Record<string, unknown>;
    this._modelCommands = (Array.isArray(payload?.wifi_commands) ? payload?.wifi_commands : []) as WifiModelCommand[];
    this._modelPowerOn = typeof wifi.power_on_command_id === "number" ? wifi.power_on_command_id : null;
    this._modelPowerOff = typeof wifi.power_off_command_id === "number" ? wifi.power_off_command_id : null;
    this._modelCapacity = typeof wifi.capacity === "number" ? wifi.capacity : 50;
  }

  private _renderModelBody(locked: boolean) {
    const ctx = this._modelViewContext();
    const commands = this._modelCommands;
    const key = String(this._selectedDeviceKey || "");
    const kept = this._keptRecordsByKey[key] || [];
    const disabled = locked || this._hubCommandLocked();
    return html`
      ${kept.length
        ? renderKeptNotice(kept, ctx, () => {
            const next = { ...this._keptRecordsByKey };
            delete next[key];
            this._keptRecordsByKey = next;
          })
        : nothing}
      ${!commands.length
        ? renderEmptyCommands({ disabled, onAdd: () => this._openCommandDialog(null) })
        : this._reorderSlots
          ? renderCommandReorder(this._reorderedCommands(), { sortable: this._haSortableReady, disabled }, {
              onMove: (from, to, handle) => this._moveInReorder(from, to, handle),
              onMoveToEnd: (from, end) => this._moveToEnd(from, end),
              onSort: this._handleReorderSort,
              onCancel: () => { this._reorderSlots = null; this._setListNotice(null); },
              onDone: () => { void this._saveReorder(); },
            })
          : renderCommandList({
              commands,
              ctx,
              power: { on: this._modelPowerOn, off: this._modelPowerOff },
              capacity: this._modelCapacity,
              query: this._commandQuery,
              filter: this._commandFilter,
              disabled,
              flash: this._modelPressFlash(),
              highlight: this._listHighlight,
            }, {
              onOpen: (slot) => this._openCommandDialog(slot),
              onAdd: this._addCommand,
              onReorder: this._startReorder,
              onQuery: (query) => { this._commandQuery = query; this._showListFromTools(); },
              onFilter: (filter) => { this._commandFilter = filter; this._showListFromTools(); },
            })}
    `;
  }

  // ── The command list's own state ────────────────────────────────────

  private _resetCommandList() {
    this._commandQuery = "";
    this._commandFilter = "all";
    this._reorderSlots = null;
    this._listHighlight = null;
    this._setListNotice(null);
  }

  /** Home Assistant's names for the Actions, once per language. Until they
   *  are there (or on a Home Assistant without them) the ids read as words. */
  private _loadServiceNames() {
    const hass = this.hass;
    const language = String(hass?.locale?.language || hass?.language || "");
    if (!hass?.loadBackendTranslation || this._serviceLocalizeLanguage === language) return;
    this._serviceLocalizeLanguage = language;
    void hass.loadBackendTranslation("services").then((localize) => {
      if (this._serviceLocalizeLanguage === language) this._serviceLocalize = localize;
    }).catch(() => undefined);
  }

  private _setListNotice(notice: { text: string; undo?: () => void } | null) {
    if (this._listNoticeTimer) clearTimeout(this._listNoticeTimer);
    this._listNoticeTimer = notice
      ? setTimeout(() => { this._listNoticeTimer = null; this._listNotice = null; }, 7000)
      : null;
    if (notice || this._listNotice) this._listNotice = notice;
  }

  /** A search or filter picked halfway down starts at the top of its results. */
  private _showListFromTools() {
    void this.updateComplete.then(() => {
      const scroll = this.renderRoot.querySelector<HTMLElement>(".detail-scroll");
      const head = this.renderRoot.querySelector<HTMLElement>(".wm-head");
      if (!scroll || !head) return;
      const top = head.offsetTop - scroll.offsetTop + head.offsetHeight;
      if (scroll.scrollTop > top) scroll.scrollTop = top;
    });
  }

  /** Bring a new or returned command into view and light it up once. */
  private _pointOutCommand(slot: number) {
    this._commandQuery = "";
    this._commandFilter = "all";
    this._listHighlight = slot;
    void this.updateComplete.then(() => {
      this.renderRoot.querySelector<HTMLElement>(`.wm-item[data-slot="${slot}"]`)?.scrollIntoView({ block: "center" });
    });
  }

  private _addCommand = () => {
    if (this._modelCommands.length >= this._modelCapacity) {
      this._setListNotice({ text: TOOLS_CARD_STRINGS.wifiCommands.commandLimitReached });
      return;
    }
    this._openCommandDialog(null);
  };

  private _startReorder = () => {
    if (this._hubCommandLocked()) return;
    this._resetCommandList();
    this._reorderSlots = this._modelCommands.map((command) => command.slot);
  };

  /** The commands in the order being made. One that appeared meanwhile (saved
   *  in another browser) goes last; one that is gone drops out. */
  private _reorderedCommands(): WifiModelCommand[] {
    const slots = this._reorderSlots ?? [];
    const bySlot = new Map(this._modelCommands.map((command) => [command.slot, command]));
    return [
      ...slots.map((slot) => bySlot.get(slot)).filter((command): command is WifiModelCommand => Boolean(command)),
      ...this._modelCommands.filter((command) => !slots.includes(command.slot)),
    ];
  }

  private _moveInReorder(from: number, to: number, handle?: HTMLElement) {
    const slots = this._reorderedCommands().map((command) => command.slot);
    if (from === to || from < 0 || to < 0 || from >= slots.length || to >= slots.length) return;
    slots.splice(to, 0, ...slots.splice(from, 1));
    this._reorderSlots = slots;
    if (!handle) return;
    const list = handle.closest(".wm-rows");
    void this.updateComplete.then(() => {
      const next = list?.querySelectorAll<HTMLElement>(".wm-drag")[to];
      next?.focus({ preventScroll: true });
      next?.scrollIntoView({ block: "nearest" });
    });
  }

  private _moveToEnd(from: number, end: "top" | "bottom") {
    const strings = TOOLS_CARD_STRINGS.wifiCommands;
    const commands = this._reorderedCommands();
    if (!commands[from]) return;
    const before = commands.map((command) => command.slot);
    const name = commandName(commands[from]);
    this._moveInReorder(from, end === "top" ? 0 : commands.length - 1);
    this._setListNotice({
      text: end === "top" ? strings.movedToTop(name) : strings.movedToBottom(name),
      undo: () => {
        this._setListNotice(null);
        if (this._reorderSlots) this._reorderSlots = before;
      },
    });
  }

  private _handleReorderSort = (event: Event) => {
    event.stopPropagation();
    const detail = (event as CustomEvent<{ oldIndex?: number; newIndex?: number }>).detail;
    this._moveInReorder(Number(detail?.oldIndex), Number(detail?.newIndex));
  };

  private async _saveReorder() {
    const next = this._reorderedCommands();
    this._setListNotice(null);
    const changed = next.some((command, index) => command !== this._modelCommands[index]);
    if (changed && !(await this._saveModel(next))) return;
    this._reorderSlots = null;
  }

  /** Remove a command, with a way back while the notice shows. Undo puts the
   *  same command back in its slot: the hub still has its record. */
  private async _removeCommand(slot: number) {
    const id = slot + 1;
    const index = this._modelCommands.findIndex((item) => item.slot === slot);
    if (index < 0) return;
    const command = this._modelCommands[index];
    const power = { on: this._modelPowerOn === id, off: this._modelPowerOff === id };
    const saved = await this._saveModel(
      this._modelCommands.filter((item) => item.slot !== slot),
      power.on ? null : this._modelPowerOn,
      power.off ? null : this._modelPowerOff,
    );
    if (!saved) return;
    this._setListNotice({
      text: TOOLS_CARD_STRINGS.wifiCommands.commandRemoved(commandName(command)),
      undo: () => {
        this._setListNotice(null);
        const next = [...this._modelCommands];
        next.splice(Math.min(index, next.length), 0, command);
        void this._saveModel(
          next,
          power.on && this._modelPowerOn == null ? id : this._modelPowerOn,
          power.off && this._modelPowerOff == null ? id : this._modelPowerOff,
          [slot],
        ).then((ok) => { if (ok) this._pointOutCommand(slot); });
      },
    });
  }

  /** Save an upgraded device's commands (display order) and power; the
   *  backend gives a new command its slot. */
  private async _saveModel(
    commands: WifiModelCommand[],
    powerOn: number | null = this._modelPowerOn,
    powerOff: number | null = this._modelPowerOff,
    restoredSlots: number[] = [],
  ): Promise<boolean> {
    // An undo still on screen would put back a command into another list than it left.
    this._setListNotice(null);
    const hubEntryId = String(this.hub?.entry_id || "").trim();
    const deviceKey = String(this._selectedDeviceKey || "").trim();
    this._commandsSaveError = "";
    if (!hubEntryId || !deviceKey || !this.hass || this._commandConfigLoadFailed) {
      this._commandsSaveError = TOOLS_CARD_STRINGS.wifiCommands.commandsSaveFailed;
      return false;
    }
    const before = { commands: this._modelCommands, on: this._modelPowerOn, off: this._modelPowerOff };
    this._modelCommands = commands;
    this._modelPowerOn = powerOn;
    this._modelPowerOff = powerOff;
    try {
      const payload = await this.api().setWifiCommandModel(hubEntryId, deviceKey, commands, powerOn, powerOff, restoredSlots);
      if (deviceKey === String(this._selectedDeviceKey || "").trim()) this._applyModelPayload(payload);
    } catch (_error) {
      if (deviceKey === String(this._selectedDeviceKey || "").trim()) {
        this._modelCommands = before.commands;
        this._modelPowerOn = before.on;
        this._modelPowerOff = before.off;
      }
      this._commandsSaveError = TOOLS_CARD_STRINGS.wifiCommands.commandsSaveFailed;
      return false;
    }
    await this._loadWifiDevices(true);
    await this._loadCommandSyncProgress(true);
    return true;
  }

  private _renderRemoveCommandDialog() {
    const slot = this._modelRemoveSlot;
    if (slot == null) return nothing;
    const command = this._modelCommands.find((item) => item.slot === slot);
    if (!command) return nothing;
    const device = this._selectedWifiDevice();
    const deviceOnHub = this._deployedHubDeviceId(device) != null;
    return renderRemoveCommandDialog(command, this._modelViewContext(), { on: this._modelPowerOn, off: this._modelPowerOff }, {
      deviceName: device?.device_name ?? "",
      deviceOnHub,
      commandOnHub: deviceOnHub && this._commandDeployed(device, slot),
      last: this._modelCommands.length === 1,
      devicePageLongPress: this._devicePageLongPress(),
    }, {
      onCancel: () => { this._modelRemoveSlot = null; },
      onConfirm: () => {
        this._modelRemoveSlot = null;
        this._commandDialog = null;
        void this._removeCommand(slot);
      },
    });
  }

  /** Whether the hub has this command's record since the last Sync. */
  private _commandDeployed(device: WifiDeviceSummary | null, slot: number): boolean {
    const slots = device?.wifi?.deployed_slots;
    return !Array.isArray(slots) || slots.map(Number).includes(slot);
  }

  /** The X2's device page ignores long presses (bench_359). */
  private _devicePageLongPress(): boolean {
    return !this._hubVersion().includes("X2");
  }

  private _openCommandDialog(slot: number | null) {
    if (this._hubCommandLocked()) return;
    const command = slot == null ? null : this._modelCommands.find((item) => item.slot === slot);
    const draft = draftFromCommand(command);
    this._commandDialog = {
      ...draft,
      mode: command ? "edit" : "add",
      error: "",
    };
    this._commandActionDraft = null;
    this._commandButtonDraft = null;
    void this._loadButtonBundle();
  }

  /** The integration's copy of the hub, for what the buttons do now. It is
   *  read from Home Assistant; the hub is not asked. */
  private async _loadButtonBundle() {
    const entryId = String(this.hub?.entry_id || "").trim();
    if (!entryId) return;
    const bundle = await this._captureStructuralBundle(entryId);
    if (entryId === String(this.hub?.entry_id || "").trim()) this._buttonBundle = { entryId, bundle };
  }

  private _patchCommandDialog(patch: Partial<WifiCommandDialogState>) {
    if (this._commandDialog) this._commandDialog = { ...this._commandDialog, ...patch, error: "" };
  }

  /** Favorite or button with no activity picked yet: start with the first
   *  activity, as the 10-slot editor does. */
  private _withDefaultActivity(patch: Partial<WifiCommandDialogState>): Partial<WifiCommandDialogState> {
    const next = { ...this._commandDialog, ...patch } as WifiCommandDialogState;
    const placed = next.add_as_favorite || Boolean(next.hard_button);
    if (!placed || next.activities.length) return patch;
    const first = this._defaultEditorActivityId();
    return first ? { ...patch, activities: [first] } : patch;
  }

  /** The commands of the other Wifi Devices, for the button rule: an
   *  upgraded device's commands, or a 10-slot device's slots. */
  private _otherDeviceButtonHolders(currentDeviceKey = String(this._selectedDeviceKey || "")): WifiButtonHolder[] {
    const out: WifiButtonHolder[] = [];
    for (const device of this._wifiDevices) {
      if (device.device_key === currentDeviceKey) continue;
      const base = { device_key: device.device_key, device_name: device.device_name };
      if (Number(device.model) === 2) {
        for (const command of (device.wifi_commands || []) as unknown as WifiModelCommand[]) {
          out.push({
            ...base,
            model: 2,
            index: command.slot,
            name: String(command.name || "").trim() || TOOLS_CARD_STRINGS.common.commandFallback(command.slot + 1),
            hard_button: String(command.hard_button || "").trim(),
            button_leg: command.button_leg === "long" ? "long" : "short",
            add_as_favorite: Boolean(command.add_as_favorite),
            activities: (command.activities || []).map(String),
          });
        }
      } else if (Array.isArray(device.commands)) {
        device.commands.forEach((slot, idx) => {
          out.push({
            ...base,
            model: 1,
            index: idx,
            name: String(slot?.name || "").trim() || TOOLS_CARD_STRINGS.common.commandFallback(idx + 1),
            hard_button: String(slot?.hard_button || "").trim(),
            button_leg: "short",
            both_legs: Boolean(slot?.long_press_enabled),
            add_as_favorite: Boolean(slot?.add_as_favorite),
            activities: Array.isArray(slot?.activities) ? slot.activities.map(String) : [],
          });
        });
      }
    }
    return out;
  }

  private _modelDraftConflicts(draft: WifiCommandDraft) {
    return draftConflicts(draft, this._modelCommands, this._otherDeviceButtonHolders(), this._validActivityIdSet(), this._hubButtonUses());
  }

  private _currentButtonBundle(): BackupBundlePayload | null {
    const held = this._buttonBundle;
    return held && held.entryId === String(this.hub?.entry_id || "").trim() ? held.bundle : null;
  }

  /** What the hub does on its buttons outside Wifi Commands' own config. */
  private _hubButtonUses(): ButtonUse[] {
    const bundle = this._currentButtonBundle();
    if (!bundle) return [];
    return hubButtonUses(bundle, this._pressesFromConfig(), hardButtonForCode);
  }

  /** Whether a Wifi Device's press on the hub is its config's: held by a
   *  command now, or at the last Sync and gone with the next one. Any other
   *  press of a Wifi Device was set elsewhere, and a Sync leaves it. */
  private _pressesFromConfig(): (press: HubPress) => boolean {
    const byDevice = new Map<number, WifiModelCommand[] | null>();
    for (const device of this._wifiDevices) {
      const deviceId = this._deployedHubDeviceId(device);
      if (deviceId == null || device.device_key === WIFI_EVENTS_DEVICE_KEY) continue;
      const deployed = (device.wifi?.deployed ?? null) as { commands?: unknown; legacy_commands?: unknown } | null;
      // A 10-slot device's records are its config's, also right after its
      // upgrade and before the Sync that follows.
      byDevice.set(deviceId, Number(device.model) !== 2 || deployed?.legacy_commands ? null : [
        ...(device.device_key === this._selectedDeviceKey ? this._modelCommands : ((device.wifi_commands || []) as unknown as WifiModelCommand[])),
        ...(Array.isArray(deployed?.commands) ? (deployed.commands as WifiModelCommand[]) : []),
      ]);
    }
    return (press) => {
      const commands = byDevice.get(press.deviceId);
      if (commands === undefined) return false;
      return commands === null || commands.some((command) =>
        command.slot + 1 === press.commandId
        && String(command.hard_button || "") === press.button
        && (command.button_leg === "long" ? "long" : "short") === press.leg
        && (command.activities || []).map(String).includes(press.activity));
    };
  }

  /** A press picked in this dialog that nothing has in its activities. */
  private _pressWasFree(dialog: WifiCommandDialogState, conflicts: WifiDraftConflicts): boolean {
    if (!dialog.hard_button || !dialog.activities.length || !buttonUsesKnown(this._currentButtonBundle(), dialog.activities)) return false;
    const stored = this._modelCommands.find((command) => command.slot === dialog.slot);
    if (stored && stored.hard_button === dialog.hard_button && (stored.button_leg === "long" ? "long" : "short") === dialog.button_leg) return false;
    return !conflicts.sameDevice.length && !conflicts.otherDevices.length && !conflicts.hub.length;
  }

  private _renderCommandButtonDialog() {
    const dialog = this._commandDialog;
    const draft = this._commandButtonDraft;
    if (!dialog || !draft) return nothing;
    // Without an activity the command starts in the first one (below).
    const first = this._defaultEditorActivityId();
    const activities = dialog.activities.length ? dialog.activities : first ? [first] : [];
    const uses = [
      ...configButtonUses([
        ...this._modelCommands.filter((command) => command.slot !== dialog.slot).map(ownHolder),
        ...this._otherDeviceButtonHolders(),
      ]),
      ...this._hubButtonUses(),
    ];
    const keep = (button: string, leg: PressLeg) => {
      this._patchCommandDialog(this._withDefaultActivity({ hard_button: button, button_leg: button ? leg : "short" }));
      this._commandButtonDraft = null;
    };
    return renderButtonPickerDialog(draft, {
      isX2: this._hubVersion().includes("X2"),
      activities,
      uses,
      known: buttonUsesKnown(this._currentButtonBundle(), activities),
      hasButton: Boolean(dialog.hard_button),
    }, this._modelViewContext(), {
      onPick: (button) => {
        this._commandButtonDraft = {
          button,
          leg: button === dialog.hard_button ? dialog.button_leg : startingLeg(uses, button, activities, "short"),
        };
        // On a small screen the presses can be below the keys.
        void this.updateComplete.then(() => {
          this.renderRoot?.querySelector?.(".wm-picked")?.scrollIntoView?.({ block: "nearest", behavior: "smooth" });
        });
      },
      onLeg: (leg) => { this._commandButtonDraft = { ...draft, leg }; },
      onCancel: () => { this._commandButtonDraft = null; },
      onClear: () => keep("", "short"),
      onDone: () => keep(draft.button, draft.leg),
    });
  }

  /** Store the other devices' side of a button takeover: an upgraded device
   *  through its model, a 10-slot device through its slots. */
  private async _applyOtherDeviceTakeovers(takeovers: WifiTakeover[]): Promise<boolean> {
    if (!takeovers.length || !this.hass) return true;
    const hubEntryId = String(this.hub?.entry_id || "").trim();
    if (!hubEntryId) return true;
    const byDevice = new Map<string, WifiTakeover[]>();
    for (const takeover of takeovers) {
      byDevice.set(takeover.holder.device_key, [...(byDevice.get(takeover.holder.device_key) || []), takeover]);
    }
    for (const [deviceKey, list] of byDevice) {
      const device = this._wifiDevices.find((item) => item.device_key === deviceKey);
      if (!device) continue;
      const at = new Map(list.map((takeover) => [takeover.holder.index, takeover]));
      try {
        if (Number(device.model) === 2) {
          const wifi = (device.wifi || {}) as { power_on_command_id?: number | null; power_off_command_id?: number | null };
          const rows = ((device.wifi_commands || []) as unknown as WifiModelCommand[]).map((command) => {
            const takeover = at.get(command.slot);
            if (!takeover) return command;
            return takeover.whole
              ? { ...command, hard_button: "", button_leg: "short" as const }
              : { ...command, activities: [...takeover.kept] };
          });
          await this.api().setWifiCommandModel(hubEntryId, deviceKey, rows, wifi.power_on_command_id ?? null, wifi.power_off_command_id ?? null);
        } else if (Array.isArray(device.commands)) {
          const slots = this._normalizeCommandsForStorage(device.commands, device.power_on_command_id, device.power_off_command_id);
          const taken = slots.map((slot, idx) => {
            const takeover = at.get(idx);
            return takeover ? this._slotAfterTakeover(slot, takeover) : slot;
          });
          const { powerOnCommandId, powerOffCommandId } = this._derivePowerCommandIds(taken);
          const normalized = this._normalizeCommandsForStorage(taken, powerOnCommandId, powerOffCommandId);
          await this.api().setWifiCommandConfig(hubEntryId, deviceKey, normalized, powerOnCommandId, powerOffCommandId);
        }
      } catch (_error) {
        return false;
      }
    }
    return true;
  }

  private _sanitizeModelCommandName(value: unknown) {
    // One record per command: no "Long Press" twin to make room for, so a
    // name may fill the hub's 30-character label.
    return sanitizeEntityName(this._hubVersion(), value);
  }

  private _renderModelCommandNameField(dialog: WifiCommandDialogState) {
    return this._renderCommandNameInput("sb-model-command-name", dialog.name, (name) => {
      if (this._commandDialog) this._commandDialog = { ...this._commandDialog, name, error: "" };
    }, () => { void this._saveCommandDialog(); });
  }

  private _renderCommandNameInput(id: string, name: string, onName: (name: string) => void, onEnter?: () => void) {
    const onInput = (event: Event) => {
      const input = event.currentTarget as HTMLElement & { value: string };
      const value = this._sanitizeModelCommandName(input.value);
      input.value = value;
      onName(value);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Enter" && onEnter) { event.preventDefault(); onEnter(); }
    };
    const label = TOOLS_CARD_STRINGS.wifiCommands.commandNameLabel;
    return this._useLegacyTextField()
      ? html`<ha-textfield id=${id} .label=${label} .maxLength=${30} .value=${name}
          @input=${onInput} @change=${onInput} @keydown=${onKey}></ha-textfield>`
      : html`<ha-input id=${id} type="text" .label=${label} .maxlength=${30} .value=${name}
          @input=${onInput} @change=${onInput} @keydown=${onKey}></ha-input>`;
  }

  private _openCommandAction() {
    if (!this._commandDialog) return;
    this._commandActionDraft = { action: this._normalizeCommandAction(this._commandDialog.action) };
    this._modelActionVersion += 1;
  }

  private _handleModelActionChanged(nextValue: unknown) {
    const draft = this._commandActionDraft;
    if (!draft) return;
    const action = this._normalizeCommandAction(nextValue);
    this._commandActionDraft = { action };
    if (this._commandActionRefreshKey(draft.action) !== this._commandActionRefreshKey(action)) this._modelActionVersion += 1;
  }

  /** Done with the Action: into the command's draft. One without an Action
   *  picked is no Action. */
  private _keepCommandAction(action: WifiCommandAction | null) {
    const keep = action && this._describeAction(action) ? action : null;
    this._patchCommandDialog({ action: keep as unknown as Record<string, unknown> | null });
    this._commandActionDraft = null;
  }

  private _renderCommandActionDialog() {
    const dialog = this._commandDialog;
    const draft = this._commandActionDraft;
    if (!dialog || !draft) return nothing;
    return renderCommandActionDialog(
      { name: dialog.name, hasAction: Boolean(this._describeAction(dialog.action)) },
      keyed(this._modelActionVersion, html`
        <ha-selector
          data-hide-action-type="1"
          .hass=${this.hass}
          .selector=${{ ui_action: {} }}
          .label=${TOOLS_CARD_STRINGS.wifiCommands.action}
          .value=${draft.action}
          @value-changed=${(event: CustomEvent) => this._handleModelActionChanged(event.detail?.value)}
        ></ha-selector>
      `),
      {
        onCancel: () => { this._commandActionDraft = null; },
        onDone: () => this._keepCommandAction(this._commandActionDraft?.action ?? null),
        onRemove: () => this._keepCommandAction(null),
      },
    );
  }

  private _renderModelCommandDialog() {
    const dialog = this._commandDialog;
    if (!dialog) return nothing;
    const activities = this._editorActivities().map((activity) => ({ id: String(activity.id), name: activity.name }));
    const conflicts = this._modelDraftConflicts(dialog);
    return renderCommandDialog(dialog, this._modelViewContext(), {
      activities,
      conflicts,
      pressWasFree: this._pressWasFree(dialog, conflicts),
      devicePageLongPress: this._devicePageLongPress(),
      covered: this._commandActionDraft != null || this._commandButtonDraft != null || this._modelRemoveSlot != null,
    }, {
      nameField: this._renderModelCommandNameField(dialog),
    }, {
      onCancel: () => { this._commandDialog = null; },
      onSave: () => { void this._saveCommandDialog(); },
      onRemove: dialog.mode === "edit" && dialog.slot != null
        ? () => { this._modelRemoveSlot = dialog.slot; }
        : undefined,
      onToggleFavorite: () => {
        const current = this._commandDialog;
        if (current) this._patchCommandDialog(this._withDefaultActivity({ add_as_favorite: !current.add_as_favorite }));
      },
      onEditButton: () => { this._commandButtonDraft = { button: dialog.hard_button, leg: dialog.button_leg }; },
      onToggleActivity: (activityId) => {
        const current = this._commandDialog;
        if (!current) return;
        const chosen = new Set(current.activities);
        if (chosen.has(activityId)) chosen.delete(activityId);
        else chosen.add(activityId);
        this._patchCommandDialog({ activities: activities.map((activity) => activity.id).filter((id) => chosen.has(id)) });
      },
      onEditAction: () => this._openCommandAction(),
    });
  }

  private async _saveCommandDialog() {
    const dialog = this._commandDialog;
    if (!dialog) return;
    const strings = TOOLS_CARD_STRINGS.wifiCommands;
    const name = String(dialog.name || "").trim();
    if (!name) {
      this._commandDialog = { ...dialog, error: strings.commandNameRequired };
      return;
    }
    const draft: WifiCommandDraft = { ...draftFromCommand(null), ...dialog, name };
    const conflicts = this._modelDraftConflicts(draft);
    // The other devices give up the button first, as the 10-slot editor
    // does: a failure there leaves this device as it was.
    if (!(await this._applyOtherDeviceTakeovers(conflicts.otherDevices))) {
      if (this._commandDialog) this._commandDialog = { ...this._commandDialog, error: strings.commandsSaveFailed };
      await this._loadWifiDevices(true);
      return;
    }
    const next = applyDraftToCommands(this._modelCommands, draft, conflicts);
    const known = new Set(this._modelCommands.map((command) => command.slot));
    if (await this._saveModel(next)) {
      this._commandDialog = null;
      // A new command goes at the end: show where it went.
      const added = dialog.mode === "add" ? this._modelCommands.find((command) => !known.has(command.slot)) : undefined;
      if (added) this._pointOutCommand(added.slot);
    } else if (this._commandDialog) this._commandDialog = { ...this._commandDialog, error: strings.commandsSaveFailed };
  }

  /** A sync's kept records (D5), shown on the device's page. */
  private _setKeptRecords(deviceKey: string, kept: unknown) {
    const next = { ...this._keptRecordsByKey };
    if (Array.isArray(kept) && kept.length) next[deviceKey] = kept as WifiKeptRecord[];
    else delete next[deviceKey];
    this._keptRecordsByKey = next;
  }

  /** Names and labels the new-model views need. */
  private _modelViewContext(): WifiModelViewContext {
    const keyLabel = (key: string) => DEFAULT_KEY_LABELS[key] || String(key || "").toUpperCase();
    return {
      activityName: (id) => this._activityName(id),
      buttonLabel: keyLabel,
      buttonIcon: (key) => this._commandSlotIcon(key),
      buttonColor: (key) => this._commandSlotIconColor(key),
      buttonCodeLabel: (code) => {
        const key = hardButtonForCode(code);
        return key ? keyLabel(key) : `#${code}`;
      },
      describeAction: (action) => this._describeAction(action),
      storableName: (name) => this._sanitizeModelCommandName(name),
    };
  }

  private _describeAction(action: unknown) {
    return describeAction(action, this.hass, this._serviceLocalize);
  }

  private _renderUpgradePill(disabled: boolean) {
    const label = TOOLS_CARD_STRINGS.wifiCommands.upgradeAction;
    return html`<button class="upgrade-pill" title=${label} ?disabled=${disabled} @click=${this._openUpgradeDialog}>
      <ha-icon icon="mdi:arrow-up-circle-outline"></ha-icon><span>${label}</span>
    </button>`;
  }

  private _renderUpgradeDialog() {
    if (!this._upgradeDialog) return nothing;
    return renderUpgradeDialog(this._upgradeDialog, this._modelViewContext(), {
      onCancel: this._closeUpgradeDialog,
      onConfirm: this._confirmUpgrade,
      onExpandRemoved: () => {
        if (this._upgradeDialog) this._upgradeDialog = { ...this._upgradeDialog, removedExpanded: true };
      },
      nameField: (commandId, name) => this._renderCommandNameInput(`sb-upgrade-name-${commandId}`, name, (value) => {
        const dialog = this._upgradeDialog;
        if (dialog) this._upgradeDialog = { ...dialog, names: { ...dialog.names, [commandId]: value } };
      }),
    });
  }

  /** The upgrade preview, read fresh from the hub (its order, and what
   *  outside Wifi Commands points at a record). */
  private _openUpgradeDialog = async () => {
    const hubEntryId = String(this.hub?.entry_id || "").trim();
    const device = this._selectedWifiDevice();
    if (!hubEntryId || !device || this._hubCommandLocked()) return;
    const deviceKey = device.device_key;
    this._upgradeDialog = {
      deviceKey,
      deviceName: device.device_name,
      loading: true,
      error: "",
      preview: null,
      removedExpanded: false,
    };
    try {
      const preview = await this.api().planWifiUpgrade(hubEntryId, deviceKey);
      if (this._upgradeDialog?.deviceKey !== deviceKey) return;
      this._upgradeDialog = { ...this._upgradeDialog, loading: false, preview: preview as unknown as WifiUpgradePreview };
    } catch (error) {
      if (this._upgradeDialog?.deviceKey !== deviceKey) return;
      this._upgradeDialog = { ...this._upgradeDialog, loading: false, error: localizeWifiSyncFailure(error) };
    }
  };

  private _closeUpgradeDialog = () => {
    this._upgradeDialog = null;
  };

  /** Upgrade, then the sync that removes the records the preview listed;
   *  the page shows its progress as for a Sync. The upgrade stands when
   *  that sync stops: the dock says so and the device asks for a Sync. */
  private _confirmUpgrade = async () => {
    const dialog = this._upgradeDialog;
    const hubEntryId = String(this.hub?.entry_id || "").trim();
    if (!dialog?.preview || !hubEntryId || this._commandSyncRunning || this._hubCommandLocked()) return;
    const deviceKey = dialog.deviceKey;
    // What the dialog shows is what the commands get, typed or suggested.
    const names = Object.fromEntries(withLongPressNames(dialog.preview, this._modelViewContext(), dialog.names)
      .long_presses.map((entry) => [entry.command_id, entry.name.trim()]));
    this._upgradeDialog = null;
    if (deviceKey === WIFI_EVENTS_DEVICE_KEY) {
      await this._confirmEventsUpgrade(dialog.preview.source_fingerprint, hubEntryId);
      return;
    }
    this._showUnusedEntries = false;
    this._syncState = {
      ...this._syncState,
      status: "running",
      current_step: 0,
      phase: null,
      step_kind: null,
      step_name: null,
      message: TOOLS_CARD_STRINGS.wifiCommands.upgradeBusy,
      sync_needed: true,
    };
    this._commandSyncRunning = true;
    this._commandSyncDeviceKey = deviceKey;
    this._setSharedHubCommandBusy(true, TOOLS_CARD_STRINGS.wifiCommands.upgradeBusy, hubEntryId);
    try {
      const result = await this.api().upgradeWifiDevice(hubEntryId, deviceKey, dialog.preview.source_fingerprint, names);
      const sync = result?.sync;
      this._setKeptRecords(deviceKey, sync?.kept_records);
      if (sync && sync.status === "failed") {
        this.showCompletion?.({
          tone: "error",
          label: TOOLS_CARD_STRINGS.wifiCommands.upgradeSyncStopped(localizeWifiSyncFailure(sync.error_code || "sync_failed")),
        }, hubEntryId);
      } else if (sync) {
        this._announceDeployResult(sync.delivery, TOOLS_CARD_STRINGS.wifiCommands.upgradeDone, hubEntryId);
      } else {
        this.showCompletion?.({ tone: "success", label: TOOLS_CARD_STRINGS.wifiCommands.upgradeDone }, hubEntryId);
      }
    } catch (error) {
      this.showCompletion?.({ tone: "error", label: localizeWifiSyncFailure(error) }, hubEntryId);
    } finally {
      this._commandSyncRunning = false;
      this._commandSyncDeviceKey = null;
      await this._loadWifiDevices(true);
      await this._loadCommandSyncProgress(true);
      await this._loadCommandConfigFromBackend(true);
      if (deviceKey === this._selectedDeviceKey) await this._delivery.reload();
      await this._refreshControlPanelState();
      this._setSharedHubCommandBusy(false, null, hubEntryId);
    }
  };

  /** The way into a deployed device's Edit dialog (name, icon and color of
   *  its hub record), as in the editors: the hub icon with a pencil badge, or
   *  a plain pencil until the remote entity publishes the record's icon
   *  (persistent cache on). A device still waiting for its first Sync has no
   *  record to edit yet. */
  private _renderDeviceEdit(device: WifiDeviceSummary, locked: boolean) {
    const deviceId = this._deployedHubDeviceId(device);
    if (deviceId == null) return nothing;
    const label = iconHubLine(this._hubVersion()) != null
      ? TOOLS_CARD_STRINGS.backup.editDevice
      : TOOLS_CARD_STRINGS.backup.renameDevice;
    const disabled = locked || this._deviceEditRunning;
    const appearance = this._hubDeviceAppearance(deviceId);
    const tile = entityTile(this._hubVersion(), appearance.icon, appearance.colorId);
    if (tile) return renderDetailEntityTile(tile, { label, disabled, onClick: this._openEditDeviceDialog });
    return html`<button class="icon-btn" title=${label} aria-label=${label} ?disabled=${disabled} @click=${this._openEditDeviceDialog}>
      <ha-icon icon="mdi:pencil"></ha-icon>
    </button>`;
  }

  /** The record's icon and color from the remote entity's `devices` rows. */
  private _hubDeviceAppearance(deviceId: number): AppearanceDraft {
    const devices = (this._remoteAttrs() as { devices?: unknown }).devices;
    const row = Array.isArray(devices)
      ? (devices.find((item) => Number((item as { id?: unknown })?.id) === deviceId) as Record<string, unknown> | undefined)
      : undefined;
    const icon = Number(row?.icon);
    const colorId = Number(row?.color_id);
    return {
      icon: row?.icon != null && Number.isInteger(icon) ? icon : null,
      colorId: row?.color_id != null && Number.isInteger(colorId) ? colorId : null,
    };
  }

  private _deployedHubDeviceId(device: WifiDeviceSummary | null): number | null {
    const id = Number(device?.deployed_device_id);
    return Number.isInteger(id) && id >= 1 && id <= 255 ? id : null;
  }

  private async _captureStructuralBundle(entryId: string): Promise<BackupBundlePayload | null> {
    try {
      return (await this.api().getStructuralBundle(entryId))?.bundle ?? null;
    } catch {
      return null;
    }
  }

  private _bundleHasDevice(bundle: BackupBundlePayload | null, deviceId: number) {
    return (bundle?.devices ?? []).some((entry) => Number(entry?.device?.device_id) === deviceId);
  }

  private _openEditDeviceDialog = async () => {
    const device = this._selectedWifiDevice();
    const deviceId = this._deployedHubDeviceId(device);
    const entryId = String(this.hub?.entry_id || "").trim();
    if (!device || deviceId == null || !entryId || this._hubCommandLocked() || this._deviceEditRunning) return;
    const bundle = await this._captureStructuralBundle(entryId);
    if (entryId !== String(this.hub?.entry_id || "").trim() || this._selectedDeviceKey !== device.device_key) return;
    const cached = this._bundleHasDevice(bundle, deviceId);
    const name = this._sanitizeWifiDeviceName(device.device_name);
    this._editDeviceDialog = {
      deviceKey: device.device_key,
      deviceId,
      hubVersion: String(bundle?.hub?.version || this._hubVersion()),
      initialName: name,
      name,
      appearance: cached ? bundleEntityAppearance(bundle, "device", deviceId) : { icon: null, colorId: null },
      cached,
      pickerOpen: false,
      tab: "icon",
      error: cached ? "" : TOOLS_CARD_STRINGS.activities.needsRefreshTitle,
    };
  };

  private _patchEditDeviceDialog(patch: Partial<WifiDeviceEditDialog>) {
    if (this._editDeviceDialog) this._editDeviceDialog = { ...this._editDeviceDialog, ...patch };
  }

  private _closeEditDeviceDialog = () => {
    this._editDeviceDialog = null;
  };

  private _renderEditDeviceDialog() {
    const dialog = this._editDeviceDialog;
    if (!dialog) return nothing;
    const S = TOOLS_CARD_STRINGS.backup;
    const appearance = dialog.cached && iconHubLine(dialog.hubVersion) != null;
    const nameField = this._renderEditDeviceNameField(dialog);
    return html`
      <div class="modal-backdrop" @click=${this._closeEditDeviceDialog}>
        <div class="dialog small" @click=${(event: Event) => event.stopPropagation()}>
          <div class="dialog-header">
            <div class="dialog-title">${appearance ? S.editDevice : S.renameDevice}</div>
            <button class="dialog-close" aria-label=${TOOLS_CARD_STRINGS.common.closeAria} @click=${this._closeEditDeviceDialog}><ha-icon icon="mdi:close"></ha-icon></button>
          </div>
          <div class="dialog-body">
            ${appearance
              ? renderAppearanceEditor({
                  hubVersion: dialog.hubVersion,
                  draft: dialog.appearance,
                  open: dialog.pickerOpen,
                  tab: dialog.tab,
                  nameField,
                  labels: appearanceLabelsFrom(TOOLS_CARD_STRINGS.backup),
                  onToggle: () => this._patchEditDeviceDialog({ pickerOpen: !dialog.pickerOpen }),
                  onTab: (tab) => this._patchEditDeviceDialog({ tab }),
                  onPick: (draft) => this._patchEditDeviceDialog({ appearance: draft }),
                })
              : nameField}
          </div>
          <div class="dialog-footer">
            <div class="dialog-footer-note">${dialog.error}</div>
            <div class="dialog-footer-actions">
              <button class="dialog-btn" @click=${this._closeEditDeviceDialog}>${TOOLS_CARD_STRINGS.common.cancel}</button>
              <button class="dialog-btn dialog-btn-primary" ?disabled=${!dialog.cached} @click=${this._saveEditDeviceDialog}>${TOOLS_CARD_STRINGS.common.save}</button>
            </div>
          </div>
        </div>
      </div>
    `;
  }

  private _renderEditDeviceNameField(dialog: WifiDeviceEditDialog) {
    const onInput = (event: Event) => {
      const input = event.currentTarget as HTMLElement & { value: string };
      const value = this._sanitizeWifiDeviceName(input.value);
      input.value = value;
      this._patchEditDeviceDialog(dialog.cached ? { name: value, error: "" } : { name: value });
    };
    const onKeydown = (event: KeyboardEvent) => {
      if (event.key === "Enter") { event.preventDefault(); void this._saveEditDeviceDialog(); }
    };
    return this._useLegacyTextField()
      ? html`
          <ha-textfield
            id="sb-edit-device-name"
            .label=${TOOLS_CARD_STRINGS.wifiCommands.deviceName}
            .maxLength=${20}
            .value=${dialog.name}
            @input=${onInput}
            @change=${onInput}
            @keydown=${onKeydown}
          ></ha-textfield>
        `
      : html`
          <ha-input
            id="sb-edit-device-name"
            type="text"
            .label=${TOOLS_CARD_STRINGS.wifiCommands.deviceName}
            .maxlength=${20}
            .value=${dialog.name}
            @input=${onInput}
            @change=${onInput}
            @keydown=${onKeydown}
          ></ha-input>
        `;
  }

  private _saveEditDeviceDialog = async () => {
    const dialog = this._editDeviceDialog;
    const entryId = String(this.hub?.entry_id || "").trim();
    if (!dialog || !dialog.cached || !entryId) return;
    const name = this._sanitizeWifiDeviceName(dialog.name).trim();
    if (!name) {
      this._patchEditDeviceDialog({ error: TOOLS_CARD_STRINGS.backup.enterName });
      return;
    }
    if (this._hubCommandLocked() || this._deviceEditRunning) {
      this._patchEditDeviceDialog({ error: TOOLS_CARD_STRINGS.errors.anotherOperation });
      return;
    }
    // A fresh capture: the device sync checks its baseline against the cache.
    const baseline = await this._captureStructuralBundle(entryId);
    if (this._editDeviceDialog !== dialog) return;
    if (!baseline || !this._bundleHasDevice(baseline, dialog.deviceId)) {
      this._patchEditDeviceDialog({ cached: false, error: TOOLS_CARD_STRINGS.activities.needsRefreshTitle });
      return;
    }
    // Only what the user changed: an untouched name or pick leaves the
    // record's own bytes, a never-picked color 0 included.
    const base = bundleEntityAppearance(baseline, "device", dialog.deviceId);
    const picked = dialog.appearance;
    const renamed = name !== dialog.initialName ? renameBundleDevice(baseline, dialog.deviceId, name) : baseline;
    const edited = setBundleEntityAppearance(renamed, "device", dialog.deviceId, {
      icon: picked.icon != null && picked.icon !== base.icon ? picked.icon : null,
      colorId: picked.colorId != null && picked.colorId !== base.colorId ? picked.colorId : null,
    });
    this._editDeviceDialog = null;
    if (JSON.stringify(edited) === JSON.stringify(baseline)) return;
    await this._runDeviceEdit(entryId, dialog.deviceKey, dialog.deviceId, baseline, edited);
  };

  /** The editor's device sync, started from here: the hub record takes the
   *  name, icon and color, and the store follows the name (a device that
   *  was in sync stays in sync, entity_sync's managed Wifi rename). */
  private async _runDeviceEdit(
    entryId: string,
    deviceKey: string,
    deviceId: number,
    baseline: BackupBundlePayload,
    edited: BackupBundlePayload,
  ) {
    this._deviceEditRunning = true;
    this._deviceEditProgress = null;
    let ok = false;
    try {
      const start = await this.api().startDeviceSync(entryId, deviceId, baseline, edited);
      await this._refreshControlPanelState();
      const result = await this._awaitDeviceEdit(String(start?.operation_id || ""));
      ok = result.status === "success";
    } catch {
      ok = false;
    } finally {
      this._deviceEditRunning = false;
      this._deviceEditProgress = null;
      this.showCompletion?.(
        ok
          ? { tone: "success", label: TOOLS_CARD_STRINGS.activities.syncSuccess }
          : { tone: "error", label: TOOLS_CARD_STRINGS.errors.syncFailed },
        entryId,
      );
      await this._loadWifiDevices(true);
      if (this._selectedDeviceKey === deviceKey) await this._loadCommandSyncProgress(true);
      await this._refreshControlPanelState();
    }
  }

  /** Follow the device sync to its end; progress feeds the busy screen. */
  private _awaitDeviceEdit(operationId: string): Promise<BackupProgressEvent> {
    return new Promise((resolve, reject) => {
      let unsub: (() => unknown) | null = null;
      let settled = false;
      const finish = (payload: BackupProgressEvent) => {
        if (settled) return;
        settled = true;
        try { unsub?.(); } catch { /* ignore */ }
        void this.api().clearBackupResult(operationId).catch(() => undefined);
        resolve(payload);
      };
      this.api().subscribeBackupProgress(operationId, (payload) => {
        if (payload.status === "success" || payload.status === "failed") {
          finish(payload);
          return;
        }
        this._deviceEditProgress = payload;
      }).then((off) => {
        unsub = off as () => unknown;
        if (settled) {
          try { unsub(); } catch { /* ignore */ }
        }
      }, reject);
    });
  }

  /** The read-only pill of a device row, on every hub: the method on the
   *  hub (or a pending switch, dashed), amber when its presses don't arrive. */
  private _renderTransportPill(device: WifiDeviceSummary) {
    const deployed = normalizeTransport(device.deployed_transport);
    const requested = normalizeTransport(device.requested_transport);
    const pending = Boolean(device.transport_switch_pending);
    return renderReadOnlyDeliveryPill({
      transport: this._pillTransport(deployed, requested, pending),
      pending,
      attention: this._deployedHubDeviceId(device) != null && deliveryFailed(device.delivery),
    });
  }

  private _renderDeviceListView() {
    const canAdd = this._wifiDevices.length < this._maxWifiDevices;
    const irFlash = this._activeWifiPressFlash();
    return html`
      <div class="list-scroll">
        <div class="list-header">
          <div class="list-header-copy">
            <div class="section-subtitle">${TOOLS_CARD_STRINGS.wifiCommands.sectionSubtitle}</div>
          </div>
          <div class="list-header-action">
            <button class="quick-access-add-btn" ?disabled=${!canAdd || this._hubCommandLocked() || this._creatingDevice} @click=${this._openCreateDeviceModal}>
              <ha-icon icon="mdi:plus"></ha-icon>
              <span>${TOOLS_CARD_STRINGS.wifiCommands.addDeviceButton}</span>
            </button>
          </div>
        </div>
        ${this._wifiDevices.length ? html`
          <div class="device-list">
            ${this._wifiDevices.map((device) => html`
              <div
                class="device-card ${device.device_key === this._deletingDeviceKey ? "pending-delete" : ""}"
                role="button"
                tabindex=${this._deletingDeviceKey === device.device_key ? -1 : 0}
                aria-disabled=${String(device.device_key === this._deletingDeviceKey)}
                @click=${device.device_key === this._deletingDeviceKey ? null : () => this._selectWifiDevice(device.device_key)}
                @keydown=${device.device_key === this._deletingDeviceKey ? null : ((event: KeyboardEvent) => {
                  // The delete button's own Enter/Space must reach it (CR-F3-7).
                  if (event.target !== event.currentTarget) return;
                  if (event.key === "Enter" || event.key === " ") { event.preventDefault(); this._selectWifiDevice(device.device_key); }
                })}
              >
                <div class="device-card-main">
                  <span class="device-card-lead"><ha-icon icon="mdi:wifi"></ha-icon></span>
                  <div class="device-card-copy">
                    <div class="device-card-name">${device.device_name}</div>
                    <div class="device-card-count">${Number(device.model) === 2
                      ? TOOLS_CARD_STRINGS.wifiCommands.commandCount(Number(device.configured_slot_count || 0))
                      : TOOLS_CARD_STRINGS.wifiCommands.configuredSlots(Number(device.configured_slot_count || 0))}</div>
                  </div>
                  <div class="device-card-meta">
                    ${this._renderTransportPill(device)}
                    <span class="status-pill device-status-pill ${this._deviceStatusTone(device)}">
                      <ha-icon icon=${this._deviceStatusIcon(device)}></ha-icon>
                      <span class="device-status-pill-label">${this._deviceStatusLabel(device)}</span>
                    </span>
                  </div>
                </div>
                <div class="device-card-actions">
                  <button class="device-delete-btn" title=${TOOLS_CARD_STRINGS.wifiCommands.deleteDeviceAria} ?disabled=${this._hubCommandLocked() || device.device_key === this._deletingDeviceKey} @click=${(event: Event) => this._promptDeleteDevice(device.device_key, event)}>
                    <ha-icon icon="mdi:trash-can-outline"></ha-icon>
                  </button>
                </div>
                ${irFlash && this._pressMatchesDevice(irFlash, device)
                  ? keyed(irFlash.receivedAt, html`<div class="wifi-ir-flash" aria-hidden="true"></div>`)
                  : nothing}
              </div>
            `)}
          </div>
        ` : html`<div class="empty-state-card">${TOOLS_CARD_STRINGS.wifiCommands.emptyDevices}</div>`}
        <div class="sticky-footer">
          ${!canAdd ? html`<div class="wifi-max-devices-note">${TOOLS_CARD_STRINGS.wifiCommands.maximumDevices}</div>` : nothing}
        </div>
      </div>
    `;
  }

  private _configuredCommandOptions() {
    if (this._isModelDevice()) {
      return this._modelCommands.map((command) => ({
        value: String(command.slot + 1),
        label: String(command.name || "").trim() || TOOLS_CARD_STRINGS.common.commandFallback(command.slot + 1),
      }));
    }
    return this._commandsList()
      .map((command, idx) => ({ command, idx }))
      .filter(({ command, idx }) => this._isCommandConfigured(command, idx))
      .map(({ command, idx }) => ({
        value: String(idx + 1),
        label: String(command.name || "").trim()
          || TOOLS_CARD_STRINGS.common.commandFallback(idx + 1),
      }));
  }

  private _devicePowerSelectorValue(kind: "on" | "off") {
    if (this._isModelDevice()) {
      const id = kind === "on" ? this._modelPowerOn : this._modelPowerOff;
      return id != null ? String(id) : "__none__";
    }
    const flagKey = kind === "on" ? "is_power_on" : "is_power_off";
    const idx = this._commandsList().findIndex((command) => Boolean(command[flagKey]));
    return idx >= 0 ? String(idx + 1) : "__none__";
  }

  private async _setDevicePowerTarget(kind: "on" | "off", targetIdx: number) {
    if (this._isModelDevice()) {
      // The picker's value is the command id; targetIdx is that id - 1.
      const id = targetIdx >= 0 ? targetIdx + 1 : null;
      await this._saveModel(
        this._modelCommands,
        kind === "on" ? id : this._modelPowerOn,
        kind === "off" ? id : this._modelPowerOff,
      );
      return;
    }
    const flagKey = kind === "on" ? "is_power_on" : "is_power_off";
    if (this._devicePowerSelectorValue(kind) === (targetIdx >= 0 ? String(targetIdx + 1) : "__none__")) return;
    const next = this._commandsList().map((command, idx) => {
      if (idx === targetIdx) {
        return this._cloneCommandSlot({ ...command, [flagKey]: true });
      }
      return command[flagKey] ? this._cloneCommandSlot({ ...command, [flagKey]: false }) : command;
    });
    await this._setCommands(next);
  }

  private _devicePowerCommandName(kind: "on" | "off") {
    const value = this._devicePowerSelectorValue(kind);
    if (value === "__none__") return "";
    const option = this._configuredCommandOptions().find((item) => item.value === value);
    return option?.label || TOOLS_CARD_STRINGS.common.commandFallback(value);
  }

  private _openDevicePowerPicker(kind: "on" | "off") {
    this._powerQuery = "";
    this._devicePowerPickerKind = kind;
  }

  private _closeDevicePowerPicker = () => {
    this._devicePowerPickerKind = null;
  };

  private _devicePowerRowDefs() {
    return [
      { kind: "on" as const, label: TOOLS_CARD_STRINGS.wifiCommands.devicePowerOnLabel },
      { kind: "off" as const, label: TOOLS_CARD_STRINGS.wifiCommands.devicePowerOffLabel },
    ];
  }

  private _renderDevicePowerPickerModal() {
    if (!this._supportsPowerInputConfig()) return nothing;
    const kind = this._devicePowerPickerKind;
    if (!kind) return nothing;
    const row = this._devicePowerRowDefs().find((item) => item.kind === kind);
    if (!row) return nothing;
    const current = this._devicePowerSelectorValue(kind);
    const strings = TOOLS_CARD_STRINGS.wifiCommands;
    const pick = async (targetIdx: number) => {
      this._devicePowerPickerKind = null;
      await this._setDevicePowerTarget(kind, targetIdx);
    };
    const commands = this._configuredCommandOptions();
    const wanted = this._powerQuery.trim().toLowerCase();
    const shown = commands.filter((option) => option.label.toLowerCase().includes(wanted));
    return html`
      <div class="modal-backdrop" @click=${this._closeDevicePowerPicker}>
        <div class="dialog small" @click=${(event: Event) => event.stopPropagation()}>
          <div class="dialog-header">
            <div class="dialog-title">${row.label}</div>
            <button class="dialog-close" aria-label=${TOOLS_CARD_STRINGS.common.closeAria} @click=${this._closeDevicePowerPicker}><ha-icon icon="mdi:close"></ha-icon></button>
          </div>
          <div class="dialog-body">
            <div class="dialog-note">${TOOLS_CARD_STRINGS.wifiCommands.devicePowerHint}</div>
            ${commands.length >= SEARCH_FROM
              ? html`<div class="wm-search">
                  <ha-icon icon="mdi:magnify"></ha-icon>
                  <input type="search" autocomplete="off" placeholder=${strings.searchCommands} aria-label=${strings.searchCommands} .value=${this._powerQuery}
                    @input=${(event: Event) => { this._powerQuery = (event.currentTarget as HTMLInputElement).value; }}>
                </div>`
              : nothing}
            <div class="device-power-options">
              ${wanted ? nothing : html`<button class="device-power-option ${current === "__none__" ? "active" : ""}" @click=${() => { void pick(-1); }}>
                <span>${strings.hubEventDoNothing}</span>
              </button>`}
              ${shown.map((option) => html`
                <button class="device-power-option ${current === option.value ? "active" : ""}" @click=${() => { void pick(Number(option.value) - 1); }}>
                  <span>${strings.devicePowerPerform(option.label)}</span>
                </button>
              `)}
              ${wanted && !shown.length ? html`<div class="wm-note" role="status">${strings.noCommandMatches(this._powerQuery.trim())}</div>` : nothing}
            </div>
          </div>
        </div>
      </div>
    `;
  }

  private _defaultHubEventActions(): Record<HubEventKey, WifiCommandAction> {
    return {
      power_off: { ...DEFAULT_ACTION },
      redundant_off: { ...DEFAULT_ACTION },
      activity_start: { ...DEFAULT_ACTION },
      activity_stop: { ...DEFAULT_ACTION },
    };
  }

  private _applyHubEventActionsResult(result: { actions?: Record<string, unknown>; activity_actions?: Record<string, unknown> } | null | undefined) {
    const raw = result?.actions || {};
    this._hubEventActions = {
      power_off: this._normalizeCommandAction(raw.power_off),
      redundant_off: this._normalizeCommandAction(raw.redundant_off),
      activity_start: this._normalizeCommandAction(raw.activity_start),
      activity_stop: this._normalizeCommandAction(raw.activity_stop),
    };
    this._activityEventActions = this._normalizeActivityEventActions(result?.activity_actions);
  }

  private _normalizeActivityEventActions(raw: unknown): Record<string, ActivityEventEntry> {
    const source = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
    const normalized: Record<string, ActivityEventEntry> = {};
    for (const [key, value] of Object.entries(source)) {
      const activityId = Number.parseInt(String(key).trim(), 10);
      if (!Number.isFinite(activityId) || activityId < 0) continue;
      const phases = value && typeof value === "object" ? (value as Record<string, unknown>) : {};
      normalized[String(activityId)] = {
        start: this._normalizeCommandAction(phases.start),
        stop: this._normalizeCommandAction(phases.stop),
      };
    }
    return normalized;
  }

  private async _loadHubEventActions(force = false) {
    const hubEntryId = String(this.hub?.entry_id || "").trim();
    if (!hubEntryId || !this.hass) return;
    if (this._hubEventActionsLoading && !force) return;
    this._hubEventActionsLoading = true;
    try {
      const result = await this.api().getHubEventActions(hubEntryId);
      if (hubEntryId !== String(this.hub?.entry_id || "").trim()) return;
      this._applyHubEventActionsResult(result);
      this._hubEventActionsLoadFailed = false;
    } catch (_error) {
      if (hubEntryId !== String(this.hub?.entry_id || "").trim()) return;
      this._hubEventActions = this._defaultHubEventActions();
      this._activityEventActions = {};
      this._hubEventActionsLoadFailed = true;
    } finally {
      this._hubEventActionsLoading = false;
    }
  }

  private async _loadMatterEvents() {
    const hubEntryId = String(this.hub?.entry_id || "").trim();
    if (!hubEntryId || !this.hass) return;
    try {
      const result = await this.api().getMatterEvents(hubEntryId);
      if (hubEntryId !== String(this.hub?.entry_id || "").trim()) return;
      this._applyMatterEventsResult(result);
    } catch (_error) {
      // An older backend, or no Matter: the section stays hidden.
      if (hubEntryId === String(this.hub?.entry_id || "").trim()) this._applyMatterEventsResult(null);
    }
  }

  private _applyMatterEventsResult(result: MatterEventsResponse | null | undefined) {
    this._matterEvents = result ?? null;
    const actions: Record<string, Record<string, WifiCommandAction>> = {};
    for (const [button, presses] of Object.entries(result?.actions ?? {})) {
      actions[button] = Object.fromEntries(
        Object.entries(presses ?? {}).map(([eventType, action]) => [eventType, this._normalizeCommandAction(action)]),
      );
    }
    this._matterActions = actions;
  }

  private _matterAction(button: number, eventType: string): WifiCommandAction {
    return this._normalizeCommandAction(this._matterActions[String(button)]?.[eventType]);
  }

  /** A Matter button counts as configured when any press type it declares
   *  has a custom action (the section pill and the unconfigured filter). */
  private _matterButtonConfigured(button: MatterEventButton): boolean {
    return button.event_types.some((eventType) => this._commandHasCustomAction(this._matterAction(button.button, eventType)));
  }

  private _activityEventEntry(activityId: string): ActivityEventEntry {
    const entry = this._activityEventActions[String(activityId)];
    return {
      start: this._normalizeCommandAction(entry?.start),
      stop: this._normalizeCommandAction(entry?.stop),
    };
  }

  // "Configured" for the section pills and the unconfigured-row filter:
  // the event's one action is a custom action.
  private _wifiEventConfigured(event: WifiEvent): boolean {
    return this._commandHasCustomAction(this._normalizeCommandAction(event.action));
  }

  private _activityEventConfigured(activityId: string): boolean {
    const entry = this._activityEventEntry(activityId);
    return this._commandHasCustomAction(entry.start) || this._commandHasCustomAction(entry.stop);
  }

  private _renderConfiguredPill(configured: number, total: number) {
    if (!total) return nothing;
    return html`<span class="section-pill">${TOOLS_CARD_STRINGS.wifiCommands.eventsConfiguredPill(configured, total)}</span>`;
  }

  private _renderShowUnconfigured(hiddenCount: number, onShow: () => void) {
    if (hiddenCount <= 0) return nothing;
    return html`
      <button class="show-unconfigured" @click=${onShow}>
        ${TOOLS_CARD_STRINGS.wifiCommands.eventsShowUnconfigured(hiddenCount)}
      </button>
    `;
  }

  // ── WIFI EVENTS group (docs/internal/wifi-events-plan.md §5) ────────

  private _wifiEventBySlot(slotIndex: number): WifiEvent | null {
    return (this._wifiEventsRows ?? []).find((event) => event.slot_index === slotIndex) ?? null;
  }

  /** Apply a `wifi_event/*` state payload: rows plus the record-level
   *  deployed device id (null = orphaned or never deployed). */
  private _applyWifiEventsState(
    state: WifiEventsListResponse | null | undefined,
  ): void {
    this._wifiEventsRows = state?.events ?? [];
    const deviceId = state?.device_id;
    this._wifiEventsDeviceId = typeof deviceId === "number" ? deviceId : null;
    this._wifiEventsRecordNeedsSync = Boolean(state?.record_needs_sync);
    this._wifiEventsUpgradeAvailable = Boolean(state?.upgrade_available);
    this._wifiEventsCapacity = typeof state?.capacity === "number" ? state.capacity : null;
  }

  // ── The delivery pill ───────────────────────────────────────────────────
  //
  // The selected device's header pill: how its presses reach Home
  // Assistant, Test, the failed test's guidance and, on an X2, the method
  // choice. A pick is stored on the device and applied by this view's Sync
  // (a switch replaces the device on the hub); before the first Sync it is
  // the method the first Sync uses.

  private _renderDeliveryPill(device: WifiDeviceSummary, locked: boolean) {
    const hubEntryId = String(this.hub?.entry_id || "").trim();
    const onHub = this._deployedHubDeviceId(device) != null;
    const deployed = normalizeTransport(device.deployed_transport);
    const requested = normalizeTransport(device.requested_transport);
    const transport = onHub ? deployed ?? "http" : requested ?? "http";
    const pending = onHub && device.transport_switch_pending && requested && requested !== transport ? requested : null;
    return this._delivery.renderPill({
      hass: this.hass,
      hubEntryId,
      deviceKey: device.device_key,
      onHub,
      transport,
      pending,
      canSwitch: this.hub?.broker_setup_available === true,
      mqttAvailable: this._mqttAvailable,
      locked: locked || this._hubCommandLocked() || this._remoteUnavailable(),
      onPick: (next) => this._setDeviceTransport(device.device_key, next),
      onBusy: (busy, label) => this._setSharedHubCommandBusy(busy, label, hubEntryId),
      onTested: () => { void this._loadWifiDevices(true); },
    });
  }

  /** Store the device's delivery method: on a deployed device a method other
   *  than the hub's makes the next Sync a switch, the hub's own cancels it. */
  private async _setDeviceTransport(deviceKey: string, transport: "mqtt" | "http") {
    const hubEntryId = String(this.hub?.entry_id || "").trim();
    if (!hubEntryId || !this.hass) return;
    try {
      await this.api().setWifiTransport(hubEntryId, deviceKey, transport);
    } catch (error) {
      this.showCompletion?.({ tone: "error", label: localizeWifiSyncFailure(error) }, hubEntryId);
      return;
    }
    await this._loadWifiDevices(true);
    if (deviceKey === this._selectedDeviceKey) await this._loadCommandSyncProgress(true);
  }

  /** The dock line after a deploy: as before when presses arrive; when the
   *  test press did not, the deploy still landed and the dock says so (the
   *  device's panel names what to allow). */
  private _announceDeployResult(delivery: WifiDelivery | null | undefined, successLabel: string, hubEntryId: string) {
    if (deliveryFailed(delivery)) {
      const S = TOOLS_CARD_STRINGS.wifiDelivery;
      this.showCompletion?.({ tone: "error", label: delivery?.status === "not_sent" ? S.syncedNotTestedDock : S.syncedNotDeliveredDock }, hubEntryId);
      return;
    }
    this.showCompletion?.({ tone: "success", label: successLabel }, hubEntryId);
  }

  /** The transport a row's pill shows: the pending wish wins over the
   *  deployed one, as an undeployed device shows its selection. */
  private _pillTransport(
    deployed: "mqtt" | "http" | null,
    requested: "mqtt" | "http" | null,
    pending: boolean,
  ): "mqtt" | "http" {
    if (pending && requested) return requested;
    return deployed ?? requested ?? "http";
  }

  private async _loadWifiEventsRows(): Promise<void> {
    const hubEntryId = String(this.hub?.entry_id || "").trim();
    if (!hubEntryId || !this.hass || this._wifiEventsLoading) return;
    this._wifiEventsLoading = true;
    try {
      const result = await this.api().listWifiEvents(hubEntryId);
      if (hubEntryId !== String(this.hub?.entry_id || "").trim()) return;
      this._applyWifiEventsState(result);
    } catch (_error) {
      this._wifiEventsRows = this._wifiEventsRows ?? [];
    } finally {
      this._wifiEventsLoading = false;
    }
  }

  /** True when configured events survive in the store but their hub-side
   *  device is gone (deployed ownership cleared by the reconcile pass) —
   *  the state behind the orphaned-config notice. Also true for events
   *  that were never deployed at all; the notice's remedies (attach one
   *  to an activity, or remove the config) are the right ones there too. */
  private _wifiEventsOrphaned(): boolean {
    return (this._wifiEventsRows ?? []).length > 0 && this._wifiEventsDeviceId == null;
  }

  private async _removeWifiEventsConfig(): Promise<void> {
    const hubEntryId = String(this.hub?.entry_id || "").trim();
    if (!hubEntryId || !this.hass || this._wifiEventsStaleBusy) return;
    this._wifiEventsStaleBusy = true;
    this._wifiEventsStaleError = "";
    try {
      const result = await this.api().clearWifiEvents(hubEntryId);
      this._applyWifiEventsState(result);
      this._wifiEventsStaleConfirm = false;
    } catch (_error) {
      this._wifiEventsStaleError = TOOLS_CARD_STRINGS.wifiCommands.wifiEventsStaleRemoveFailed;
    } finally {
      this._wifiEventsStaleBusy = false;
    }
  }

  private _actionForHubEventTarget(target: HubEventEditorTarget): WifiCommandAction {
    if (target.kind === "hub") return this._normalizeCommandAction(this._hubEventActions[target.key]);
    if (target.kind === "wifi_event") {
      return this._normalizeCommandAction(this._wifiEventBySlot(target.slotIndex)?.action);
    }
    if (target.kind === "matter") return this._matterAction(target.button, target.eventType);
    return this._activityEventEntry(target.id)[target.phase];
  }

  /** Persist one hub/activity event action. Always ships both maps so the
   *  backend can normalize (and prune stale activity ids) atomically. */
  private async _writeHubEventAction(target: HubEventEditorTarget, action: WifiCommandAction): Promise<boolean> {
    const hubEntryId = String(this.hub?.entry_id || "").trim();
    if (!hubEntryId || !this.hass) return false;
    if (target.kind === "wifi_event") {
      // Narrow endpoint — a wholesale command_config write from this UI
      // could corrupt slot order. No re-deploy: the callback runtime
      // reads the staged slot.
      const result = await this.api().setWifiEventAction(
        hubEntryId,
        target.slotIndex,
        { ...this._normalizeCommandAction(action) },
      );
      if (result?.events) this._applyWifiEventsState(result);
      return true;
    }
    if (target.kind === "matter") {
      const next: Record<string, Record<string, WifiCommandAction>> = Object.fromEntries(
        Object.entries(this._matterActions).map(([button, presses]) => [button, { ...presses }]),
      );
      next[String(target.button)] = { ...(next[String(target.button)] ?? {}), [target.eventType]: this._normalizeCommandAction(action) };
      this._applyMatterEventsResult(await this.api().setMatterEvents(hubEntryId, { actions: next }));
      return true;
    }
    // Both maps ship wholesale; after a failed load they hold defaults, and
    // saving them would erase every stored hub and activity action.
    if (this._hubEventActionsLoadFailed) throw new Error(TOOLS_CARD_STRINGS.wifiCommands.hubEventActionsLoadFailed);
    const nextActions = { ...this._hubEventActions };
    const nextActivityActions: Record<string, ActivityEventEntry> = Object.fromEntries(
      Object.entries(this._activityEventActions).map(([id]) => [id, this._activityEventEntry(id)]),
    );
    if (target.kind === "hub") {
      nextActions[target.key] = this._normalizeCommandAction(action);
    } else {
      const entry = this._activityEventEntry(target.id);
      entry[target.phase] = this._normalizeCommandAction(action);
      nextActivityActions[String(target.id)] = entry;
    }
    const result = await this.api().setHubEventActions(hubEntryId, nextActions, nextActivityActions);
    this._applyHubEventActionsResult(
      result?.actions ? result : { actions: nextActions, activity_actions: nextActivityActions },
    );
    return true;
  }

  private _hubEventActionText(action: WifiCommandAction) {
    if (!this._commandHasCustomAction(action)) return TOOLS_CARD_STRINGS.wifiCommands.hubEventDoNothing;
    return TOOLS_CARD_STRINGS.wifiCommands.hubEventPerform(this._commandActionDetails(action).service);
  }

  private async _resetHubEventAction(target: HubEventEditorTarget) {
    this._hubEventResetError = "";
    try {
      await this._writeHubEventAction(target, { ...DEFAULT_ACTION });
    } catch (_error) {
      // The row keeps its action; say so instead of doing nothing (CR-F3-18).
      this._hubEventResetError = TOOLS_CARD_STRINGS.wifiCommands.hubEventResetFailed;
    }
  }

  private _openHubEventEditor(target: HubEventEditorTarget) {
    this._activeHubEventTarget = target;
    this._hubEventDraft = this._actionForHubEventTarget(target);
    this._hubEventSaveError = "";
    this._hubEventSelectorVersion += 1;
  }

  private _closeHubEventEditor = () => {
    this._activeHubEventTarget = null;
    this._hubEventDraft = null;
    this._hubEventSaveError = "";
  };

  private _saveHubEventAction = async () => {
    const target = this._activeHubEventTarget;
    if (!target) return;
    try {
      const saved = await this._writeHubEventAction(target, this._normalizeCommandAction(this._hubEventDraft));
      if (saved) this._closeHubEventEditor();
    } catch (error) {
      this._hubEventSaveError = String(
        (error as Error)?.message || TOOLS_CARD_STRINGS.wifiCommands.unableSaveAction,
      );
    }
  };

  private _selectSection = (id: WifiSectionId) => {
    this.setSelectedSection(id);
  };

  /** Active hub-event firing while inside the 720ms glow window, scoped to
   *  the current hub. Mirrors `_activeWifiPressFlash` (including the
   *  single deferred cleanup re-render). */
  private _activeHubEventFlash(): HubEventFireEvent | null {
    const event = this.lastHubEvent;
    if (!event) return null;
    const entryId = this.hub?.entry_id ?? null;
    if (!entryId || event.entryId !== entryId) return null;
    const elapsed = Date.now() - event.receivedAt;
    if (elapsed < 0 || elapsed >= SofabatonWifiCommandsTab._IR_FLASH_DURATION_MS) return null;
    if (this._hubEventFlashClearForReceivedAt !== event.receivedAt) {
      if (this._hubEventFlashClearTimer) clearTimeout(this._hubEventFlashClearTimer);
      this._hubEventFlashClearForReceivedAt = event.receivedAt;
      this._hubEventFlashClearTimer = setTimeout(() => {
        this._hubEventFlashClearTimer = null;
        this._hubEventFlashClearForReceivedAt = null;
        this.requestUpdate();
      }, SofabatonWifiCommandsTab._IR_FLASH_DURATION_MS - elapsed + 16);
    }
    return event;
  }

  private _flashMatchesHubEventRow(flash: HubEventFireEvent | null, key: HubEventKey): boolean {
    if (!flash) return false;
    if (key === "redundant_off") return flash.type === "redundant_off";
    if (key === "power_off") {
      return flash.type === "activity_change" && flash.toActivityId == null && flash.fromActivityId != null;
    }
    if (key === "activity_stop") {
      return flash.type === "activity_change" && flash.fromActivityId != null;
    }
    return flash.type === "activity_change" && flash.toActivityId != null;
  }

  private _flashMatchesActivityPhase(
    flash: HubEventFireEvent | null,
    activityId: number,
    phase: ActivityEventPhase,
  ): boolean {
    if (!flash || flash.type !== "activity_change") return false;
    return phase === "start"
      ? flash.toActivityId === activityId
      : flash.fromActivityId === activityId;
  }

  private _hubEventFlashOverlay(active: boolean, flash: HubEventFireEvent | null) {
    if (!active || !flash) return nothing;
    return keyed(flash.receivedAt, html`<div class="wifi-ir-flash" aria-hidden="true"></div>`);
  }

  /** Press-glow for a WIFI EVENTS row: match on the deployed device id +
   *  slot index (the same callback identity the hub dispatches with). A
   *  held button on an event fires the same record, so every press glows. */
  private _pressMatchesWifiEvent(press: WifiPressEvent | null, event: WifiEvent): boolean {
    if (!press || press.deviceId == null || press.commandIndex == null) return false;
    if (event.device_id == null || press.deviceId !== event.device_id) return false;
    return press.commandIndex === event.slot_index;
  }

  /** WIFI EVENTS group (W7: Actions ONLY — no deletes, no toggles, no
   *  deploy affordances here; the event lifecycle lives in the editors'
   *  sync cycle). One row per event: `When <NAME> is pressed <action>.`
   *  An event has one action; which button and which press fires it is
   *  the binding's business (wifi-events-single-record-plan). Passive
   *  needs-sync surfaces only: a per-row badge for a staged event, and one
   *  notice line when the record itself waits for a sync. */
  private _renderWifiEventsGroup(pressFlash: WifiPressEvent | null) {
    const W = TOOLS_CARD_STRINGS.wifiCommands;
    const events = this._wifiEventsRows ?? [];
    const renderAction = (event: WifiEvent) => {
      const action = this._normalizeCommandAction(event.action);
      const configured = this._commandHasCustomAction(action);
      const target: HubEventEditorTarget = { kind: "wifi_event", slotIndex: event.slot_index };
      const flashActive = this._pressMatchesWifiEvent(pressFlash, event);
      return html`<span class="hub-event-action-wrap"><button class="hub-event-action-link" @click=${() => this._openHubEventEditor(target)}>
          ${this._hubEventActionText(action)}</button>${flashActive && pressFlash ? keyed(pressFlash.receivedAt, html`<div class="wifi-ir-flash" aria-hidden="true"></div>`) : nothing}</span>${configured ? html`<button
            class="hub-event-clear"
            title=${W.hubEventClearTitle}
            @click=${() => { void this._resetHubEventAction(target); }}
          ><ha-icon icon="mdi:close"></ha-icon></button>` : nothing}`;
    };
    const orphaned = this._wifiEventsOrphaned();
    // The record waits for a sync that no row badge explains: a deploy from
    // before the single-record model (its long records go on the next Sync).
    const recordNeedsSync = this._wifiEventsRecordNeedsSync
      && !orphaned
      && events.every((event) => event.deployed);
    const configuredCount = events.filter((event) => this._wifiEventConfigured(event)).length;
    const visible = this._wifiEventsShowUnconfigured
      ? events
      : events.filter((event) => this._wifiEventConfigured(event));
    return html`
      <div class="hub-events">
        <div class="section-title-wrap">
          <div class="acc-title">${W.wifiEventsTitle}</div>
          ${this._renderConfiguredPill(configuredCount, events.length)}
        </div>
        <div class="section-subtitle">${W.wifiEventsSubtitle}</div>
        ${orphaned ? this._renderWifiEventsStaleNotice() : nothing}
        ${recordNeedsSync ? html`<div class="section-subtitle wifi-events-stale">${W.wifiEventsRecordNeedsSyncNotice}</div>` : nothing}
        ${this._renderWifiEventsUpgrade()}
        ${events.length ? html`
          ${visible.length ? html`
            <ul class="hub-event-lines">
              ${visible.map((event) => html`
                <li class="hub-event-line">
                  <span class="hub-event-icon"><ha-icon icon="mdi:gesture-tap-button"></ha-icon></span>
                  <span class="hub-event-text">
                    ${phraseWithName(W.wifiEventRowPress, event.name)}${event.deployed || orphaned ? nothing : html` <span class="hub-event-needs-sync">(${W.wifiEventNeedsSyncBadge})</span>`}
                    ${renderAction(event)}.
                  </span>
                </li>
              `)}
            </ul>
          ` : nothing}
          ${this._renderShowUnconfigured(
            this._wifiEventsShowUnconfigured ? 0 : events.length - configuredCount,
            () => { this._wifiEventsShowUnconfigured = true; },
          )}
        ` : html`<div class="empty-hint">${W.wifiEventsEmpty}</div>`}
      </div>
    `;
  }

  /** Second header line for the orphaned state (the hub-side device was
   *  deleted out-of-band): explains the two ways out. The remove phrase
   *  swaps in an inline confirm; the per-row needs-sync badges are
   *  suppressed while this line shows (it says the same thing once). */
  /** A load that failed: its data is not shown (and cannot be saved over the
   *  stored config) until a retry succeeds. */
  private _renderLoadFailedNotice(message: string, retry: () => void) {
    return html`
      <div class="section-subtitle wifi-events-stale" role="alert">
        <span class="wifi-events-stale-error">${message}</span>
        <span class="wifi-events-stale-actions">
          <button class="dialog-btn" @click=${retry}>${TOOLS_CARD_STRINGS.wifiCommands.retryLoad}</button>
        </span>
      </div>
    `;
  }

  private _renderWifiEventsStaleNotice() {
    const W = TOOLS_CARD_STRINGS.wifiCommands;
    if (this._wifiEventsStaleConfirm) {
      return html`
        <div class="section-subtitle wifi-events-stale">
          ${W.wifiEventsStaleConfirmText}
          <span class="wifi-events-stale-actions">
            <button
              class="dialog-btn"
              ?disabled=${this._wifiEventsStaleBusy}
              @click=${() => { void this._removeWifiEventsConfig(); }}
            >${W.wifiEventsStaleConfirmRemove}</button>
            <button
              class="dialog-btn"
              ?disabled=${this._wifiEventsStaleBusy}
              @click=${() => { this._wifiEventsStaleConfirm = false; this._wifiEventsStaleError = ""; }}
            >${TOOLS_CARD_STRINGS.common.cancel}</button>
          </span>
          ${this._wifiEventsStaleError ? html`<span class="wifi-events-stale-error">${this._wifiEventsStaleError}</span>` : nothing}
        </div>
      `;
    }
    return html`
      <div class="section-subtitle wifi-events-stale">
        ${W.wifiEventsStaleNoticePrefix}<button
          class="hub-event-action-link"
          @click=${() => { this._wifiEventsStaleConfirm = true; }}
        >${W.wifiEventsStaleNoticeLink}</button>${W.wifiEventsStaleNoticeSuffix}
      </div>
    `;
  }

  private _renderHubEventsView() {
    const flash = this._activeHubEventFlash();
    const activities = this._editorActivities();
    const configuredActivities = activities.filter((activity) => this._activityEventConfigured(String(activity.id)));
    const visibleActivities = this._activityEventsShowUnconfigured ? activities : configuredActivities;
    const renderHubAction = (key: HubEventKey) => {
      const action = this._hubEventActions[key];
      const configured = this._commandHasCustomAction(action);
      const target: HubEventEditorTarget = { kind: "hub", key };
      return html`<span class="hub-event-action-wrap"><button class="hub-event-action-link" @click=${() => this._openHubEventEditor(target)}>
          ${this._hubEventActionText(action)}</button>${this._hubEventFlashOverlay(this._flashMatchesHubEventRow(flash, key), flash)}</span>${configured ? html`<button
            class="hub-event-clear"
            title=${TOOLS_CARD_STRINGS.wifiCommands.hubEventClearTitle}
            @click=${() => { void this._resetHubEventAction(target); }}
          ><ha-icon icon="mdi:close"></ha-icon></button>` : nothing}`;
    };
    const loadFailed = this._hubEventActionsLoadFailed;
    return html`
      <div class="list-scroll">
        ${this._hubEventResetError
          ? html`<div class="section-subtitle wifi-events-stale" role="alert"><span class="wifi-events-stale-error">${this._hubEventResetError}</span></div>`
          : nothing}
        ${loadFailed
          ? this._renderLoadFailedNotice(
              TOOLS_CARD_STRINGS.wifiCommands.hubEventActionsLoadFailed,
              () => { void this._loadHubEventActions(true); },
            )
          : nothing}
        <div class="hub-events" ?hidden=${loadFailed}>
          <div class="section-title-wrap">
            <div class="acc-title">${TOOLS_CARD_STRINGS.wifiCommands.hubEventsTitle}</div>
          </div>
          <div class="section-subtitle">${TOOLS_CARD_STRINGS.wifiCommands.hubEventsSubtitle}</div>
          <ul class="hub-event-lines">
            ${hubEventRows().map((row) => html`
              <li class="hub-event-line">
                <span class="hub-event-icon"><ha-icon icon=${row.icon}></ha-icon></span>
                <span class="hub-event-text">
                  ${row.label},
                  ${renderHubAction(row.key)}.
                </span>
              </li>
            `)}
            <li class="hub-event-line">
              <span class="hub-event-icon"><ha-icon icon="mdi:play-circle-outline"></ha-icon></span>
              <span class="hub-event-text">
                ${TOOLS_CARD_STRINGS.wifiCommands.hubEventActivityStart},
                ${renderHubAction("activity_start")},
                ${TOOLS_CARD_STRINGS.wifiCommands.hubEventActivityStops},
                ${renderHubAction("activity_stop")}.
              </span>
            </li>
          </ul>
        </div>
        ${this._renderWifiEventsGroup(this._activeWifiPressFlash())}
        ${this._renderUpgradeDialog()}
        ${this._renderMatterEventsGroup(flash)}
        <div class="hub-events" ?hidden=${loadFailed}>
          <div class="section-title-wrap">
            <div class="acc-title">${TOOLS_CARD_STRINGS.wifiCommands.activityEventsTitle}</div>
            ${this._renderConfiguredPill(configuredActivities.length, activities.length)}
          </div>
          <div class="section-subtitle">${TOOLS_CARD_STRINGS.wifiCommands.activityEventsSubtitle}</div>
          ${activities.length ? html`
            ${visibleActivities.length ? html`
              <ul class="hub-event-lines">
                ${visibleActivities.map((activity) => this._renderActivityEventLine(activity, flash))}
              </ul>
            ` : nothing}
            ${this._renderShowUnconfigured(
              this._activityEventsShowUnconfigured ? 0 : activities.length - configuredActivities.length,
              () => { this._activityEventsShowUnconfigured = true; },
            )}
          ` : html`<div class="empty-hint">${TOOLS_CARD_STRINGS.wifiCommands.noActivitiesForEvents}</div>`}
        </div>
      </div>
    `;
  }

  /** MATTER BUTTONS group: shown only when the backend found this hub's
   *  Matter device in Home Assistant's Matter integration. One line per
   *  button in the hub's own name, one action per press type it declares.
   *  When several Matter devices could be this hub's, a picker instead. */
  private _renderMatterEventsGroup(flash: HubEventFireEvent | null) {
    const view = this._matterEvents;
    const W = TOOLS_CARD_STRINGS.wifiCommands;
    if (!view) return nothing;
    const candidates = view.candidates ?? [];
    if (!view.available && !(view.reason === "ambiguous" && candidates.length)) return nothing;
    const buttons = view.available ? view.buttons ?? [] : [];
    const configuredButtons = buttons.filter((button) => this._matterButtonConfigured(button));
    const visible = this._matterEventsShowUnconfigured ? buttons : configuredButtons;
    return html`
      <div class="hub-events matter-events">
        <div class="section-title-wrap">
          <div class="acc-title">${W.matterEventsTitle}</div>
          ${this._renderConfiguredPill(configuredButtons.length, buttons.length)}
        </div>
        <div class="section-subtitle">${W.matterEventsSubtitle}</div>
        ${view.available
          ? html`
              ${visible.length ? html`<ul class="hub-event-lines">
                ${visible.map((button) => this._renderMatterButtonLine(button, flash))}
              </ul>` : nothing}
              ${this._renderShowUnconfigured(
                this._matterEventsShowUnconfigured ? 0 : buttons.length - configuredButtons.length,
                () => { this._matterEventsShowUnconfigured = true; },
              )}`
          : html`<label class="matter-device-pick">
              <span>${W.matterDevicePickTitle}</span>
              <select @change=${(event: Event) => { void this._pickMatterDevice((event.target as HTMLSelectElement).value); }}>
                <option value="" selected>${W.matterDevicePickPlaceholder}</option>
                ${candidates.map((device) => html`<option value=${device.id}>${device.name}</option>`)}
              </select>
            </label>`}
      </div>
    `;
  }

  private _renderMatterButtonLine(button: MatterEventButton, flash: HubEventFireEvent | null) {
    const W = TOOLS_CARD_STRINGS.wifiCommands;
    const types = MATTER_EVENT_ORDER.filter((eventType) => button.event_types.includes(eventType));
    const renderPress = (eventType: string, index: number) => {
      const action = this._matterAction(button.button, eventType);
      const configured = this._commandHasCustomAction(action);
      const target: HubEventEditorTarget = { kind: "matter", button: button.button, eventType };
      const lit = flash?.type === "matter" && flash.matterButton === button.button && flash.matterEventType === eventType;
      const actionControl = html`<span class="hub-event-action-wrap"><button class="hub-event-action-link" @click=${() => this._openHubEventEditor(target)}>
          ${this._hubEventActionText(action)}</button>${this._hubEventFlashOverlay(lit, flash)}</span>${configured ? html`<button
            class="hub-event-clear"
            title=${W.hubEventClearTitle}
            @click=${() => { void this._resetHubEventAction(target); }}
          ><ha-icon icon="mdi:close"></ha-icon></button>` : nothing}`;
      return html`${index ? W.matterEventSeparator : ""}${phraseWithParts(
        W.matterEventPress, W.matterPressLabels[eventType] ?? eventType, actionControl,
      )}`;
    };
    return html`
      <li class="hub-event-line">
        <span class="hub-event-icon">${renderMatterGlyph()}</span>
        <span class="hub-event-text">${phraseWithParts(
          W.matterEventRow,
          html`<span class="phrase-name">${button.name || TOOLS_CARD_STRINGS.common.buttonFallback(button.button)}</span>`,
          types.map(renderPress),
        )}</span>
      </li>
    `;
  }

  private async _pickMatterDevice(deviceId: string) {
    const hubEntryId = String(this.hub?.entry_id || "").trim();
    if (!hubEntryId || !deviceId || !this.hass) return;
    try {
      this._applyMatterEventsResult(await this.api().setMatterEvents(hubEntryId, { deviceId }));
    } catch (_error) {
      await this._loadMatterEvents();
    }
  }

  private _renderActivityEventLine(activity: { id: number; name: string }, flash: HubEventFireEvent | null) {
    const idKey = String(activity.id);
    const entry = this._activityEventEntry(idKey);
    const renderPhase = (phase: ActivityEventPhase) => {
      const action = entry[phase];
      const configured = this._commandHasCustomAction(action);
      const target: HubEventEditorTarget = { kind: "activity", id: idKey, phase };
      return html`<span class="hub-event-action-wrap"><button class="hub-event-action-link" @click=${() => this._openHubEventEditor(target)}>
          ${this._hubEventActionText(action)}</button>${this._hubEventFlashOverlay(this._flashMatchesActivityPhase(flash, activity.id, phase), flash)}</span>${configured ? html`<button
            class="hub-event-clear"
            title=${TOOLS_CARD_STRINGS.wifiCommands.hubEventClearTitle}
            @click=${() => { void this._resetHubEventAction(target); }}
          ><ha-icon icon="mdi:close"></ha-icon></button>` : nothing}`;
    };
    return html`
      <li class="hub-event-line">
        <span class="hub-event-icon"><ha-icon icon="mdi:television-play"></ha-icon></span>
        <span class="hub-event-text">
          ${phraseWithName(TOOLS_CARD_STRINGS.wifiCommands.activityEventStarts, activity.name)},
          ${renderPhase("start")},
          ${TOOLS_CARD_STRINGS.wifiCommands.activityEventStops},
          ${renderPhase("stop")}.
        </span>
      </li>
    `;
  }

  private _hubEventEditorTitle(target: HubEventEditorTarget): string {
    if (target.kind === "hub") {
      return hubEventModalTitle(target.key);
    }
    if (target.kind === "wifi_event") {
      return TOOLS_CARD_STRINGS.wifiCommands.wifiEventModalTitle(this._wifiEventBySlot(target.slotIndex)?.name || "");
    }
    if (target.kind === "matter") {
      const W = TOOLS_CARD_STRINGS.wifiCommands;
      const name = this._matterEvents?.buttons?.find((item) => item.button === target.button)?.name || TOOLS_CARD_STRINGS.common.buttonFallback(target.button);
      return W.matterEventModalTitle(name, W.matterPressLabels[target.eventType] ?? target.eventType);
    }
    const activity = this._editorActivities().find((item) => String(item.id) === String(target.id));
    const name = activity?.name || TOOLS_CARD_STRINGS.wifiCommands.activityEventFallbackName(String(target.id));
    return target.phase === "start"
      ? TOOLS_CARD_STRINGS.wifiCommands.activityEventStartModalTitle(name)
      : TOOLS_CARD_STRINGS.wifiCommands.activityEventStopModalTitle(name);
  }

  private _renderHubEventActionModal() {
    const target = this._activeHubEventTarget;
    if (!target) return nothing;
    const title = this._hubEventEditorTitle(target);
    if (!title) return nothing;
    return html`
      <div class="modal-backdrop" @click=${this._closeHubEventEditor}>
        <div class="dialog" @click=${(event: Event) => event.stopPropagation()}>
          <div class="dialog-header">
            <div class="dialog-title">${title}</div>
            <button class="dialog-close" aria-label=${TOOLS_CARD_STRINGS.common.closeAria} @click=${this._closeHubEventEditor}><ha-icon icon="mdi:close"></ha-icon></button>
          </div>
          <div class="dialog-body">
            <div class="dialog-note">${TOOLS_CARD_STRINGS.wifiCommands.hubEventModalNote}</div>
            <div class="config-block">
              <div class="action-helper">${TOOLS_CARD_STRINGS.wifiCommands.selectTriggeredAction}</div>
              <div class="action-selector-wrap">
                ${keyed(this._hubEventSelectorVersion, html`
                  <ha-selector
                    data-hide-action-type="1"
                    .hass=${this.hass}
                    .selector=${{ ui_action: {} }}
                    .label=${TOOLS_CARD_STRINGS.wifiCommands.action}
                    .value=${this._normalizeCommandAction(this._hubEventDraft)}
                    @value-changed=${(event: CustomEvent) => {
                      this._hubEventDraft = this._normalizeCommandAction(event.detail?.value);
                      this._hubEventSaveError = "";
                    }}
                  ></ha-selector>
                `)}
              </div>
            </div>
          </div>
          <div class="dialog-footer">
            <div class="dialog-footer-note">${this._hubEventSaveError}</div>
            <div class="dialog-footer-actions">
              <button class="dialog-btn" @click=${this._closeHubEventEditor}>${TOOLS_CARD_STRINGS.wifiCommands.createModalCancel}</button>
              <button class="dialog-btn dialog-btn-primary" @click=${this._saveHubEventAction}>${TOOLS_CARD_STRINGS.wifiCommands.save}</button>
            </div>
          </div>
        </div>
      </div>
    `;
  }

  private _renderCreateDeviceModal() {
    if (!this._createDeviceModalOpen) return nothing;
    return html`
      <div class="modal-backdrop" @click=${this._closeCreateDeviceModal}>
        <div class="dialog small" @click=${(event: Event) => event.stopPropagation()}>
          <div class="dialog-header">
            <div class="dialog-title">${TOOLS_CARD_STRINGS.wifiCommands.addDevice}</div>
            <button class="dialog-close" aria-label=${TOOLS_CARD_STRINGS.common.closeAria} @click=${this._closeCreateDeviceModal}><ha-icon icon="mdi:close"></ha-icon></button>
          </div>
          <div class="dialog-body">
            ${this._useLegacyTextField()
              ? html`
                  <ha-textfield
                    id="sb-new-device-name"
                    .label=${TOOLS_CARD_STRINGS.wifiCommands.deviceName}
                    .maxLength=${20}
                    .value=${this._newDeviceName}
                    .disabled=${this._creatingDevice}
                    @input=${(event: Event) => {
                      const input = event.currentTarget as HTMLElement & { value: string };
                      const value = this._sanitizeWifiDeviceName(input.value);
                      input.value = value;
                      this._newDeviceName = value;
                      this._deviceMutationError = "";
                    }}
                    @change=${(event: Event) => {
                      const input = event.currentTarget as HTMLElement & { value: string };
                      const value = this._sanitizeWifiDeviceName(input.value);
                      input.value = value;
                      this._newDeviceName = value;
                      this._deviceMutationError = "";
                    }}
                    @keydown=${(event: KeyboardEvent) => { if (event.key === "Enter") { event.preventDefault(); void this._createWifiDevice(); } }}
                  ></ha-textfield>
                `
              : html`
                  <ha-input
                    id="sb-new-device-name"
                    type="text"
                    .label=${TOOLS_CARD_STRINGS.wifiCommands.deviceName}
                    .maxlength=${20}
                    .value=${this._newDeviceName}
                    .disabled=${this._creatingDevice}
                    @input=${(event: Event) => {
                      const input = event.currentTarget as HTMLElement & { value: string };
                      const value = this._sanitizeWifiDeviceName(input.value);
                      input.value = value;
                      this._newDeviceName = value;
                      this._deviceMutationError = "";
                    }}
                    @change=${(event: Event) => {
                      const input = event.currentTarget as HTMLElement & { value: string };
                      const value = this._sanitizeWifiDeviceName(input.value);
                      input.value = value;
                      this._newDeviceName = value;
                      this._deviceMutationError = "";
                    }}
                    @keydown=${(event: KeyboardEvent) => { if (event.key === "Enter") { event.preventDefault(); void this._createWifiDevice(); } }}
                  ></ha-input>
                `}
            ${this._mqttAvailable
              ? html`
                  <div class="transport-choice">
                    <div class="transport-choice-label">${TOOLS_CARD_STRINGS.wifiCommands.transportLabel}</div>
                    ${(["mqtt", "http"] as const).map(
                      (option) => html`
                        <label class="transport-option ${this._newDeviceTransport === option ? "selected" : ""}">
                          <input
                            type="radio"
                            name="sb-new-device-transport"
                            .checked=${this._newDeviceTransport === option}
                            ?disabled=${this._creatingDevice}
                            @change=${() => this._pickNewDeviceTransport(option)}
                          />
                          <span class="transport-option-copy">
                            <span class="transport-option-name">${option === "mqtt" ? "MQTT" : "HTTP"}</span>
                            <span class="transport-option-hint">${option === "mqtt"
                              ? TOOLS_CARD_STRINGS.wifiCommands.transportMqttHint
                              : TOOLS_CARD_STRINGS.wifiCommands.transportHttpHint}</span>
                            ${option === "mqtt" && this._newDeviceTransport === "mqtt" ? this._renderMqttLinkCheck() : nothing}
                          </span>
                        </label>
                      `,
                    )}
                    <div class="transport-choice-note">${TOOLS_CARD_STRINGS.wifiCommands.transportChangeNote}</div>
                  </div>
                `
              : nothing}
          </div>
          <div class="dialog-footer">
            <div class="dialog-footer-note">${this._deviceMutationError}</div>
            <div class="dialog-footer-actions">
              <button class="dialog-btn" ?disabled=${this._creatingDevice} @click=${this._closeCreateDeviceModal}>${TOOLS_CARD_STRINGS.wifiCommands.createModalCancel}</button>
              <button class="dialog-btn dialog-btn-primary" ?disabled=${this._creatingDevice || this._mqttChoiceBlocked()} @click=${this._createWifiDevice}>${TOOLS_CARD_STRINGS.wifiCommands.createModalCreate}</button>
            </div>
          </div>
        </div>
      </div>
      ${this._brokerForm.render()}
    `;
  }

  /** Pick the new device's delivery; MQTT reads both ends of the broker
   *  link first (once per dialog), so a device that cannot work is never
   *  created (docs/internal/wifi-webhook-transport-plan.md §4.4). */
  private _pickNewDeviceTransport(option: "mqtt" | "http") {
    this._newDeviceTransport = option;
    const entryId = String(this.hub?.entry_id || "").trim();
    if (option === "mqtt" && entryId && this._brokerForm.loadedFor !== entryId) {
      void this._brokerForm.load(entryId);
    }
  }

  /** MQTT is chosen but one end of the broker link is known to be down
   *  (or is still being read). */
  private _mqttChoiceBlocked(): boolean {
    if (this._newDeviceTransport !== "mqtt") return false;
    if (this._brokerForm.loading) return true;
    const state = this._brokerForm.state;
    return state?.ha_connected === false || state?.hub_connected === false;
  }

  private _renderMqttLinkCheck() {
    const D = TOOLS_CARD_STRINGS.wifiDelivery;
    const state = this._brokerForm.state;
    if (this._brokerForm.loading) return html`<span class="transport-option-check">${D.mqttChecking}</span>`;
    if (state?.ha_connected === false) {
      return html`<span class="transport-option-check problem" role="alert">${D.mqttHaNotConnected}</span>`;
    }
    if (state?.hub_connected !== false) return nothing;
    const entryId = String(this.hub?.entry_id || "").trim();
    return html`
      <span class="transport-option-check problem" role="alert">${D.mqttHubNotConnected}</span>
      <span class="transport-option-actions">
        <button
          class="dialog-btn dialog-btn-primary transport-setup-btn"
          ?disabled=${this._creatingDevice}
          @click=${(event: Event) => {
            event.preventDefault();
            this._brokerForm.openFor(entryId, {
              onUseHttp: () => { this._newDeviceTransport = "http"; },
            });
          }}
        >${D.setUpNow}</button>
        <button
          class="dialog-btn transport-use-http-btn"
          ?disabled=${this._creatingDevice}
          @click=${(event: Event) => { event.preventDefault(); this._newDeviceTransport = "http"; }}
        >${D.useHttpInstead}</button>
      </span>
    `;
  }

  private _renderDeleteDeviceModal() {
    const device = this._wifiDevices.find((item) => item.device_key === this._deleteDeviceKey);
    if (!device) return nothing;
    return html`
      <div class="modal-backdrop" @click=${this._closeDeleteDeviceModal}>
        <div class="dialog small" @click=${(event: Event) => event.stopPropagation()}>
          <div class="dialog-header">
            <div class="dialog-title">${TOOLS_CARD_STRINGS.wifiCommands.deleteModalTitle}</div>
            <button class="dialog-close" aria-label=${TOOLS_CARD_STRINGS.common.closeAria} @click=${this._closeDeleteDeviceModal}><ha-icon icon="mdi:close"></ha-icon></button>
          </div>
          <div class="dialog-body">
            <div class="dialog-text">${TOOLS_CARD_STRINGS.wifiCommands.deleteModalBody(device.device_name, this._deployedHubDeviceId(device) != null)}</div>
          </div>
          <div class="dialog-footer">
            <div class="dialog-footer-note">${this._deviceMutationError}</div>
            <div class="dialog-footer-actions">
              <button class="dialog-btn" @click=${this._closeDeleteDeviceModal}>${TOOLS_CARD_STRINGS.wifiCommands.createModalCancel}</button>
              <button class="dialog-btn dialog-btn-primary" @click=${this._deleteWifiDevice}>${TOOLS_CARD_STRINGS.wifiCommands.deleteModalDelete}</button>
            </div>
          </div>
        </div>
      </div>
    `;
  }

  private _renderSlot(command: WifiCommandSlot, idx: number, irFlash: WifiPressEvent | null = null) {
    const isConfirming = this._confirmClearSlot === idx;
    const configured = this._isCommandConfigured(command, idx);
    const flashOverlay = irFlash && this._pressMatchesSlot(irFlash, idx)
      ? keyed(irFlash.receivedAt, html`<div class="wifi-ir-flash" aria-hidden="true"></div>`)
      : nothing;
    if (isConfirming) {
      return html`
        <div class="slot-btn slot-confirming">
            <div class="slot-confirm-title">${TOOLS_CARD_STRINGS.wifiCommands.clearSlotTitle}</div>
          <div class="slot-confirm-sub">${TOOLS_CARD_STRINGS.wifiCommands.clearSlotSubtitle}</div>
          <div class="slot-confirm-actions">
            <button class="dialog-btn" @click=${() => { this._confirmClearSlot = null; }}>${TOOLS_CARD_STRINGS.wifiCommands.clearSlotNo}</button>
            <button class="dialog-btn dialog-btn-primary" @click=${() => this._clearSlot(idx)}>${TOOLS_CARD_STRINGS.wifiCommands.clearSlotYes}</button>
          </div>
          ${flashOverlay}
        </div>
      `;
    }

    if (!configured) {
      return html`
        <button class="slot-btn slot-empty" @click=${() => this._openCommandEditor(idx)}>
          <div class="slot-main">
            <div style="font-size:28px;color:var(--secondary-text-color)">+</div>
            <div class="slot-name">${TOOLS_CARD_STRINGS.wifiCommands.makeCommand}</div>
          </div>
          ${flashOverlay}
        </button>
      `;
    }

    const details = this._commandSlotSummaryDetails(command);
    const metaLabel = this._commandSlotMetaLabel(command);
    const unconfiguredCommand = this._isUnconfiguredCommand(command);

    return html`
      <div class="slot-btn">
        <div class="slot-actions">
          ${this._supportsPowerInputConfig() && command.is_power_on && command.is_power_off
            ? html`<span class="slot-flag power-both" title=${TOOLS_CARD_STRINGS.wifiCommands.powerBothCommand}><ha-icon icon="mdi:power"></ha-icon></span>`
            : this._supportsPowerInputConfig() && command.is_power_on
              ? html`<span class="slot-flag power-on" title=${TOOLS_CARD_STRINGS.wifiCommands.powerOnCommand}><ha-icon icon="mdi:power"></ha-icon></span>`
              : this._supportsPowerInputConfig() && command.is_power_off
                ? html`<span class="slot-flag power-off" title=${TOOLS_CARD_STRINGS.wifiCommands.powerOffCommand}><ha-icon icon="mdi:power"></ha-icon></span>`
                : nothing}
          <button class="slot-clear" aria-label=${TOOLS_CARD_STRINGS.wifiCommands.clearSlotTitle} title=${TOOLS_CARD_STRINGS.wifiCommands.clearSlotTitle} @click=${(event: Event) => { event.stopPropagation(); this._confirmClearSlot = idx; }}><ha-icon icon="mdi:close"></ha-icon></button>
        </div>
        <button class="slot-main" @click=${() => this._openCommandEditor(idx)}>
          <span class="slot-text-wrap">
            <span class="slot-name">${String(command.name || "").trim()
              || TOOLS_CARD_STRINGS.common.commandFallback(idx + 1)}</span>
            <span class="slot-meta">
              ${command.add_as_favorite ? html`<span class="slot-favorite"><ha-icon icon="mdi:heart"></ha-icon></span>` : nothing}
              ${command.hard_button ? html`<span class="slot-meta-icon"><ha-icon icon=${this._commandSlotIcon(command.hard_button)} style=${this._commandSlotIconColor(command.hard_button) ? `color:${this._commandSlotIconColor(command.hard_button)}` : ""}></ha-icon></span>` : nothing}
              ${command.long_press_enabled ? html`<span class="slot-meta-icon"><ha-icon icon="mdi:timer-sand-full"></ha-icon></span>` : nothing}
              ${unconfiguredCommand ? html`<span class="slot-meta-icon warning"><ha-icon icon="mdi:alert-circle"></ha-icon></span>` : nothing}
              <span>${metaLabel}</span>
            </span>
          </span>
        </button>
        <button class="slot-action-btn" @click=${(event: Event) => { event.stopPropagation(); this._openCommandActionEditor(idx); }}>
          ${details.commandSummary === TOOLS_CARD_STRINGS.wifiCommands.noActionConfigured ? TOOLS_CARD_STRINGS.wifiCommands.noActionConfigured : `> ${details.service}`}
        </button>
        ${flashOverlay}
      </div>
    `;
  }

  private _renderDetailsModal() {
    if (this._activeCommandModal !== "details" || !Number.isInteger(this._activeCommandSlot)) return nothing;
    const draft = this._activeCommandDraft();
    if (!draft) return nothing;
    const slotIndex = Number(this._activeCommandSlot);
    const activities = this._editorActivities();
    const selectedActivities = new Set((draft.activities || []).map((id) => String(id)));
    const hasMappedButton = Boolean(String(draft.hard_button || "").trim());
    const activitySelectionEnabled = this._activitySelectionEnabled(draft);

    return html`
      <div class="modal-backdrop" @click=${this._closeOnBackdrop}>
        <div class="dialog" @click=${(event: Event) => event.stopPropagation()}>
          <div class="dialog-header">
            <div class="dialog-title">${TOOLS_CARD_STRINGS.wifiCommands.commandSlotTitle(slotIndex)}</div>
            <button class="dialog-close" aria-label=${TOOLS_CARD_STRINGS.common.closeAria} @click=${this._closeCommandEditor}><ha-icon icon="mdi:close"></ha-icon></button>
          </div>
          <div class="dialog-body">
            <div class="dialog-note">
            ${TOOLS_CARD_STRINGS.wifiCommands.commandSlotDescription}
            </div>
            <div class="config-block">
              <div class="config-group">
                ${this._useLegacyTextField()
                  ? html`
                      <ha-textfield
                        id="sb-command-display-name"
                        .label=${TOOLS_CARD_STRINGS.wifiCommands.commandDisplayName}
                        .maxLength=${20}
                        .value=${draft.name}
                        @input=${(event: Event) => {
                          const input = event.currentTarget as HTMLElement & { value: string };
                          const value = this._sanitizeCommandName(input.value);
                          if (input.value !== value) input.value = value;
                        }}
                        @change=${(event: Event) => {
                          const input = event.currentTarget as HTMLElement & { value: string };
                          const value = this._sanitizeCommandName(input.value);
                          input.value = value;
                          this._updateActiveCommandDraft({ name: value });
                          this._commandSaveError = "";
                        }}
                      ></ha-textfield>
                    `
                  : html`
                      <ha-input
                        id="sb-command-display-name"
                        type="text"
                        .label=${TOOLS_CARD_STRINGS.wifiCommands.commandDisplayName}
                        .maxlength=${20}
                        .value=${draft.name}
                        @input=${(event: Event) => {
                          const input = event.currentTarget as HTMLElement & { value: string };
                          const value = this._sanitizeCommandName(input.value);
                          if (input.value !== value) input.value = value;
                        }}
                        @change=${(event: Event) => {
                          const input = event.currentTarget as HTMLElement & { value: string };
                          const value = this._sanitizeCommandName(input.value);
                          input.value = value;
                          this._updateActiveCommandDraft({ name: value });
                          this._commandSaveError = "";
                        }}
                      ></ha-input>
                    `}
              </div>
              <div class="config-group">
                <button class="checkbox-row ${draft.add_as_favorite ? "active" : ""}" @click=${() => {
                  this._toggleFavoriteRow();
                }}>
                  <span class="checkbox-left">
                    <span class="checkbox-icon"><ha-icon icon="mdi:heart"></ha-icon></span>
                    <span>${TOOLS_CARD_STRINGS.wifiCommands.favorite}</span>
                  </span>
                  <ha-switch
                    .checked=${draft.add_as_favorite}
                    @click=${(event: Event) => event.stopPropagation()}
                    @change=${(event: Event) => this._handleFavoriteSwitchChange(event)}
                  ></ha-switch>
                </button>
                <ha-selector
                  .hass=${this.hass}
                  .selector=${{ select: { mode: "dropdown", options: [{ value: "__none__", label: TOOLS_CARD_STRINGS.wifiCommands.none }, ...this._editorAvailableHardButtonOptions().map((option) => ({ value: option.value, label: option.label }))] } }}
                  .label=${TOOLS_CARD_STRINGS.wifiCommands.physicalButtonAssignment}
                  .value=${this._selectorValueForButton(draft)}
                  @value-changed=${(event: CustomEvent) => this._handleHardButtonChanged(event)}
                ></ha-selector>
                ${this._hardButtonReplacementLabels().map((label) => html`<div class="button-conflict-hint">${label}</div>`)}
                <button class="checkbox-row nested-control ${hasMappedButton && draft.long_press_enabled ? "active" : ""}" ?disabled=${!hasMappedButton} @click=${() => {
                  this._toggleLongPressRow();
                }}>
                  <span class="checkbox-left">
                    <span class="checkbox-icon"><ha-icon icon="mdi:timer-sand-full"></ha-icon></span>
                    <span>${TOOLS_CARD_STRINGS.wifiCommands.enableLongPress}</span>
                  </span>
                  <ha-switch
                    .checked=${hasMappedButton && draft.long_press_enabled}
                    .disabled=${!hasMappedButton}
                    @click=${(event: Event) => event.stopPropagation()}
                    @change=${(event: Event) => this._handleLongPressSwitchChange(event)}
                  ></ha-switch>
                </button>
                <div class="activities-label ${activitySelectionEnabled ? "" : "disabled"}">${TOOLS_CARD_STRINGS.wifiCommands.applyToActivities}</div>
                <div class="activity-chip-row">
                  ${activities.length ? activities.map((activity) => html`
                    <button
                      class="activity-chip ${selectedActivities.has(String(activity.id)) ? "active" : ""} ${activitySelectionEnabled ? "" : "disabled"}"
                      ?disabled=${!activitySelectionEnabled}
                      @click=${(event: Event) => this._toggleActivity(activity.id, event)}
                    >
                      ${activity.name}
                    </button>
                  `) : html`<div class="empty-hint">${TOOLS_CARD_STRINGS.wifiCommands.noActivitiesForHub}</div>`}
                </div>
              </div>
            </div>
          </div>
          <div class="dialog-footer">
            <div class="dialog-footer-note">${this._commandSaveError}</div>
            <div class="dialog-footer-actions">
              <button class="dialog-btn" @click=${this._closeCommandEditor}>${TOOLS_CARD_STRINGS.wifiCommands.createModalCancel}</button>
              <button class="dialog-btn dialog-btn-primary" @click=${this._saveActiveCommandModal}>${TOOLS_CARD_STRINGS.wifiCommands.save}</button>
            </div>
          </div>
        </div>
      </div>
    `;
  }

  private _renderActionModal() {
    if (this._activeCommandModal !== "action" || !Number.isInteger(this._activeCommandSlot)) return nothing;
    const draft = this._activeCommandDraft();
    if (!draft) return nothing;
    const activeTab = this._activeCommandActionTabKey();
    return html`
      <div class="modal-backdrop" @click=${this._closeOnBackdrop}>
        <div class="dialog" @click=${(event: Event) => event.stopPropagation()}>
          <div class="dialog-header">
            <div class="dialog-title">${TOOLS_CARD_STRINGS.wifiCommands.commandSlotActionTitle(Number(this._activeCommandSlot))}</div>
            <button class="dialog-close" aria-label=${TOOLS_CARD_STRINGS.common.closeAria} @click=${this._closeCommandActionEditor}><ha-icon icon="mdi:close"></ha-icon></button>
          </div>
          <div class="dialog-body">
            <div class="dialog-note">
              ${TOOLS_CARD_STRINGS.wifiCommands.actionModalNote}
            </div>
            <div class="config-block">
              ${draft.long_press_enabled ? html`
                <div class="action-tabs">
                  <button class="action-tab ${activeTab === "short" ? "active" : ""}" @click=${() => this._setActiveCommandActionTab("short")}>${TOOLS_CARD_STRINGS.wifiCommands.shortPress}</button>
                  <button class="action-tab ${activeTab === "long" ? "active" : ""}" @click=${() => this._setActiveCommandActionTab("long")}>${TOOLS_CARD_STRINGS.wifiCommands.longPress}</button>
                </div>
              ` : nothing}
              <div class="action-helper">${activeTab === "long" ? TOOLS_CARD_STRINGS.wifiCommands.selectLongPressAction : TOOLS_CARD_STRINGS.wifiCommands.selectTriggeredAction}</div>
              <div class="action-selector-wrap" ?hidden=${activeTab !== "short"}>
                ${keyed(this._shortSelectorVersion, html`
                  <ha-selector
                    data-hide-action-type="1"
                    .hass=${this.hass}
                    .selector=${{ ui_action: {} }}
                    .label=${TOOLS_CARD_STRINGS.wifiCommands.action}
                    .value=${this._commandActionForPress(draft, "short")}
                    @value-changed=${(event: CustomEvent) => this._handleActionChanged("short", event.detail?.value)}
                  ></ha-selector>
                `)}
              </div>
              <div class="action-selector-wrap" ?hidden=${!draft.long_press_enabled || activeTab !== "long"}>
                ${keyed(this._longSelectorVersion, html`
                  <ha-selector
                    data-hide-action-type="1"
                    .hass=${this.hass}
                    .selector=${{ ui_action: {} }}
                    .label=${TOOLS_CARD_STRINGS.wifiCommands.action}
                    .value=${this._commandActionForPress(draft, "long")}
                    @value-changed=${(event: CustomEvent) => this._handleActionChanged("long", event.detail?.value)}
                  ></ha-selector>
                `)}
              </div>
            </div>
          </div>
          <div class="dialog-footer">
            <div class="dialog-footer-note">${this._commandSaveError}</div>
            <div class="dialog-footer-actions">
              <button class="dialog-btn" @click=${this._closeCommandActionEditor}>${TOOLS_CARD_STRINGS.wifiCommands.createModalCancel}</button>
              <button class="dialog-btn dialog-btn-primary" @click=${this._saveActiveCommandModal}>${TOOLS_CARD_STRINGS.wifiCommands.save}</button>
            </div>
          </div>
        </div>
      </div>
    `;
  }

  /** The store or the cache moved (another tab, an automation, a deploy):
   *  reload what this tab lists, shortly after the change settles. The
   *  command editor's drafts are the user's and stay as they are. */
  private _scheduleFollow() {
    if (this._followTimer) clearTimeout(this._followTimer);
    this._followTimer = setTimeout(() => {
      this._followTimer = null;
      void this._followStore();
    }, 300);
  }

  private async _followStore() {
    const entryId = String(this.hub?.entry_id || "").trim();
    // Before the first full load of this hub there is nothing to follow.
    if (!entryId || !this.hass || this._configLoadedForEntryId !== entryId || this._hubLoad) return;
    await this._loadWifiDevices(true);
    await this._loadHubEventActions(true);
    await this._loadMatterEvents();
    await this._loadWifiEventsRows();
    if (this._selectedDeviceKey) {
      await this._loadCommandConfigFromBackend(true);
      await this._loadCommandSyncProgress(true);
    }
  }

  private _ensureLoadedForCurrentHub(): Promise<void> {
    const entryId = String(this.hub?.entry_id || "").trim();
    if (!entryId || !this.hass) return Promise.resolve();
    // Re-entrant calls (every hass or hub update) join the running chain.
    if (this._hubLoad?.entryId === entryId) return this._hubLoad.promise;
    const failed = this._hubLoadFailedAt;
    if (failed?.entryId === entryId && Date.now() - failed.at < SofabatonWifiCommandsTab._HUB_LOAD_RETRY_MS) {
      return Promise.resolve();
    }
    const promise = this._loadForHub(entryId).finally(() => {
      if (this._hubLoad?.promise === promise) this._hubLoad = null;
    });
    this._hubLoad = { entryId, promise };
    return promise;
  }

  private async _loadForHub(entryId: string) {
    // The state resets only when the hub really changes, never for a
    // repeated load of the same hub.
    if (this._stateEntryId !== entryId) {
      this._stateEntryId = entryId;
      this._deviceLoadGeneration += 1;
      this._hubEventActionsLoadFailed = false;
      this._hubEventResetError = "";
      this._commandConfigLoadFailed = false;
      this._commandsSaveError = "";
      this._configLoadedForEntryId = null;
      this._selectedDeviceKey = null;
      this._wifiDevices = [];
      this._commandsData = this._normalizeCommandsForStorage([]);
      this._syncState = this._defaultSyncState();
      this._hubEventActions = this._defaultHubEventActions();
      this._activityEventActions = {};
      this._matterEvents = null;
      this._matterActions = {};
      this._wifiEventsRows = null;
      this._wifiEventsDeviceId = null;
      this._wifiEventsRecordNeedsSync = false;
      this._wifiEventsStaleConfirm = false;
      this._wifiEventsStaleError = "";
      this._delivery.reset();
      this._brokerForm.reset();
    }
    if (this._configLoadedForEntryId === entryId && !this._deviceListLoading && !this._commandConfigLoading && !this._commandSyncLoading) return;
    const deviceListLoaded = await this._loadWifiDevices(true);
    if (!deviceListLoaded) this._hubLoadFailedAt = { entryId, at: Date.now() };
    if (!shouldFinalizeWifiHubLoad({ entryId, deviceListLoaded })) return;
    this._hubLoadFailedAt = null;
    await this._loadHubEventActions(true);
    await this._loadMatterEvents();
    await this._loadWifiEventsRows();
    if (!this._deviceSessionRestoreTried && !this._selectedDeviceKey) {
      this._deviceSessionRestoreTried = true;
      this._restoreSelectedDeviceSession();
    }
    if (this._selectedDeviceKey) {
      await this._loadCommandConfigFromBackend(true);
      await this._loadCommandSyncProgress(true);
    }
    this._configLoadedForEntryId = entryId;
  }

  private _deviceSessionStorageKey(): string | null {
    const entryId = String(this.hub?.entry_id || "").trim();
    if (!entryId) return null;
    return `${SofabatonWifiCommandsTab._DEVICE_SESSION_KEY_PREFIX}${entryId}`;
  }

  private _persistSelectedDeviceSession() {
    const key = this._deviceSessionStorageKey();
    if (!key) return;
    // Avoid wiping the persisted selection on the first render after a hub
    // change — at that point the in-memory key is still null because the
    // async restore hasn't run yet. Without this guard, a reload while in
    // the detail view always drops the user back on the device list.
    if (!this._deviceSessionRestoreTried && !this._selectedDeviceKey) return;
    try {
      const deviceKey = String(this._selectedDeviceKey || "").trim();
      if (!deviceKey) {
        window.localStorage?.removeItem(key);
        return;
      }
      window.localStorage?.setItem(key, JSON.stringify({
        deviceKey,
        savedAt: Date.now(),
      }));
    } catch {
      // Ignore localStorage failures.
    }
  }

  private _restoreSelectedDeviceSession() {
    const key = this._deviceSessionStorageKey();
    if (!key) return;
    try {
      const raw = window.localStorage?.getItem(key);
      if (!raw) return;
      const parsed = JSON.parse(raw) as { deviceKey?: unknown };
      const deviceKey = String(parsed?.deviceKey || "").trim();
      if (!deviceKey) {
        window.localStorage?.removeItem(key);
        return;
      }
      if (!this._wifiDevices.some((device) => String(device.device_key || "").trim() === deviceKey)) {
        window.localStorage?.removeItem(key);
        return;
      }
      this._selectedDeviceKey = deviceKey;
    } catch {
      try {
        window.localStorage?.removeItem(key);
      } catch {
        // Ignore cleanup failures.
      }
    }
  }

  private _entityId() {
    return entityForHub(this.hass, this.hub);
  }

  private _remoteAttrs() {
    return remoteAttrsForHub(this.hass, this.hub);
  }

  private _remoteUnavailable() {
    const entityId = this._entityId();
    return !!entityId && this.hass?.states?.[entityId]?.state === "unavailable";
  }

  private api() {
    return new ControlPanelApi(this.hass as HassLike);
  }

  private _hubVersion() {
    return String(this._remoteAttrs()?.hub_version || this.hub?.version || "").toUpperCase();
  }

  private _supportsPowerInputConfig() {
    return hubSupportsPowerInput(this._hubVersion());
  }

  private _sanitizeCommandName(value: unknown) {
    return sanitizeWifiName(this._hubVersion(), value);
  }

  private _sanitizeWifiDeviceName(value: unknown) {
    return this._sanitizeCommandName(value);
  }

  // entryId is captured by callers when their operation starts so busy
  // set/clear pairs stay scoped to that hub even if the hub picker moves on
  // before the operation's finally runs.
  private _setSharedHubCommandBusy(busy: boolean, label: string | null = null, entryId?: string) {
    const key = (entryId ?? String(this.hub?.entry_id || "")).trim() || undefined;
    this.setHubCommandBusy?.(busy, label, key);
    this.dispatchEvent(new CustomEvent("sofabaton-hub-command-busy-changed", {
      detail: { busy, label, entryId: key ?? null },
      bubbles: true,
      composed: true,
    }));
  }

  private async _refreshControlPanelState() {
    await this.refreshControlPanelState?.();
  }

  private _hubCommandLocked() {
    return Boolean(this.hubCommandBusy || this._runningWifiDevice());
  }

  private _runningWifiDevice() {
    const selectedDevice = this._selectedWifiDevice();
    return findRunningWifiDevice(
      this._wifiDevices,
      this._selectedDeviceKey,
      this._syncState.status,
      selectedDevice?.device_name || "",
    );
  }

  private _selectedDeviceOwnsPendingSync() {
    return selectedDeviceOwnsPendingSync({
      selectedDeviceKey: this._selectedDeviceKey,
      commandSyncRunning: this._commandSyncRunning,
      commandSyncDeviceKey: this._commandSyncDeviceKey,
    });
  }

  private _defaultSyncState(): SyncState {
    return {
      status: "idle",
      current_step: 0,
      total_steps: 0,
      phase: null,
      step_kind: null,
      step_name: null,
      message: TOOLS_CARD_STRINGS.wifiCommands.idle,
      commands_hash: "",
      managed_command_hashes: [],
      sync_needed: false,
    };
  }

  private _selectedWifiDevice() {
    return this._wifiDevices.find((device) => device.device_key === this._selectedDeviceKey) || null;
  }

  private _normalizeCommandAction(action: unknown): WifiCommandAction {
    if (Array.isArray(action)) {
      const first = action.find((item) => item && typeof item === "object");
      const normalized = first || DEFAULT_ACTION;
      if (normalized && typeof normalized === "object" && "action" in normalized) return { ...(normalized as WifiCommandAction) };
      return { ...(normalized as Record<string, unknown>), ...DEFAULT_ACTION } as WifiCommandAction;
    }
    if (action && typeof action === "object") {
      const normalized = action as WifiCommandAction;
      return normalized.action ? { ...normalized } : { ...normalized, ...DEFAULT_ACTION };
    }
    return { ...DEFAULT_ACTION };
  }

  private _commandSlotDefault(idx: number): WifiCommandSlot {
    return {
      name: defaultCommandSlotName(idx),
      add_as_favorite: true,
      hard_button: "",
      long_press_enabled: false,
      is_power_on: false,
      is_power_off: false,
      input_activity_id: "",
      activities: [],
      action: { ...DEFAULT_ACTION },
      long_press_action: { ...DEFAULT_ACTION },
    };
  }

  private _normalizePowerCommandId(value: unknown) {
    const num = Number(value);
    if (!Number.isInteger(num) || num < 1 || num > SLOT_COUNT) return null;
    return num;
  }

  private _derivePowerCommandIds(nextCommands: unknown) {
    let powerOnCommandId: number | null = null;
    let powerOffCommandId: number | null = null;
    if (Array.isArray(nextCommands)) {
      nextCommands.forEach((item, idx) => {
        const record = item && typeof item === "object" ? (item as Record<string, unknown>) : {};
        if (Boolean(record.is_power_on)) powerOnCommandId = idx + 1;
        if (Boolean(record.is_power_off)) powerOffCommandId = idx + 1;
      });
    }
    return { powerOnCommandId, powerOffCommandId };
  }

  private _validActivityIdSet(): Set<string> | null {
    const list = this._editorActivities();
    if (!list.length) return null;
    return new Set(list.map((activity) => String(activity.id)));
  }

  private _normalizeCommandsForStorage(
    nextCommands: unknown,
    powerOnCommandId: unknown = null,
    powerOffCommandId: unknown = null,
  ): WifiCommandSlot[] {
    const normalizedPowerOnId = this._normalizePowerCommandId(powerOnCommandId);
    const normalizedPowerOffId = this._normalizePowerCommandId(powerOffCommandId);
    const validActivityIds = this._validActivityIdSet();
    return Array.from({ length: SLOT_COUNT }, (_, idx) => {
      const item = Array.isArray(nextCommands) ? nextCommands[idx] ?? {} : {};
      const record = item && typeof item === "object" ? (item as Record<string, unknown>) : {};
      const rawInputActivityId = String(record.input_activity_id ?? "");
      const inputActivityId =
        validActivityIds && rawInputActivityId && !validActivityIds.has(rawInputActivityId)
          ? ""
          : rawInputActivityId;
      const addAsFavorite =
        record.add_as_favorite === undefined ? this._commandSlotDefault(idx).add_as_favorite : Boolean(record.add_as_favorite);
      const hardButton = String(record.hard_button ?? "");
      // The activities selection only exists for favorites and hard-button
      // bindings; the editor hides (without clearing) it when both are off.
      // Drop the orphaned list at save time so it cannot silently pull the
      // wifi device into activities on deploy (issue #258).
      const activitiesActive = addAsFavorite || Boolean(hardButton.trim());
      const rawActivities =
        activitiesActive && Array.isArray(record.activities)
          ? record.activities.map((id) => String(id)).filter((id) => id !== "")
          : [];
      const activities = validActivityIds
        ? rawActivities.filter((id) => validActivityIds.has(id))
        : rawActivities;
      return {
        ...this._commandSlotDefault(idx),
        name: this._sanitizeCommandName(record.name ?? defaultCommandSlotName(idx)),
        add_as_favorite: addAsFavorite,
        hard_button: hardButton,
        long_press_enabled: Boolean(record.long_press_enabled) && Boolean(String(record.hard_button ?? "").trim()),
        is_power_on: normalizedPowerOnId === idx + 1,
        is_power_off: normalizedPowerOffId === idx + 1,
        input_activity_id: inputActivityId,
        activities,
        action: this._normalizeCommandAction(record.action),
        long_press_action: this._normalizeCommandAction(record.long_press_action),
      };
    });
  }

  private _commandsList() {
    return this._commandsData.map((slot, idx) => ({
      ...this._commandSlotDefault(idx),
      ...slot,
      action: this._normalizeCommandAction(slot.action),
      long_press_action: this._normalizeCommandAction(slot.long_press_action),
    }));
  }

  private _cloneCommandSlot(slot: Partial<WifiCommandSlot> | null | undefined): WifiCommandSlot {
    return {
      name: this._sanitizeCommandName(slot?.name ?? ""),
      add_as_favorite: Boolean(slot?.add_as_favorite),
      hard_button: String(slot?.hard_button ?? ""),
      long_press_enabled: Boolean(slot?.long_press_enabled) && Boolean(String(slot?.hard_button ?? "").trim()),
      is_power_on: Boolean(slot?.is_power_on),
      is_power_off: Boolean(slot?.is_power_off),
      input_activity_id: String(slot?.input_activity_id ?? ""),
      activities: Array.isArray(slot?.activities) ? slot.activities.map((id) => String(id)).filter((id) => id !== "") : [],
      action: this._normalizeCommandAction(slot?.action),
      long_press_action: this._normalizeCommandAction(slot?.long_press_action),
    };
  }

  private async _loadCommandConfigFromBackend(force = false) {
    const hubEntryId = String(this.hub?.entry_id || "").trim();
    const entryId = String(this.hub?.entry_id || "").trim();
    const deviceKey = String(this._selectedDeviceKey || "").trim();
    if (!hubEntryId || !entryId || !this.hass) return;
    if (this._commandConfigLoading && !force) return;
    if (!deviceKey) return;
    this._commandConfigLoading = true;
    const generation = this._deviceLoadGeneration;
    try {
      const result = await this.api().getWifiCommandConfig(hubEntryId, deviceKey);
      if (!this._deviceLoadStillCurrent(generation, entryId, deviceKey)) return;
      if (Number(result?.model) === 2) this._applyModelPayload(result as Record<string, unknown>);
      else this._applyModelPayload(null);
      this._commandsData = this._normalizeCommandsForStorage(
        result?.commands || [],
        result?.power_on_command_id,
        result?.power_off_command_id,
      );
      this._commandConfigLoadFailed = false;
      this._configLoadedForEntryId = entryId;
    } catch (_error) {
      if (!this._deviceLoadStillCurrent(generation, entryId, deviceKey)) return;
      // Empty slots here must not be saved over the stored ones.
      this._commandsData = this._normalizeCommandsForStorage([]);
      this._commandConfigLoadFailed = true;
    } finally {
      this._commandConfigLoading = false;
    }
  }

  private async _loadCommandSyncProgress(force = false) {
    const hubEntryId = String(this.hub?.entry_id || "").trim();
    const deviceKey = String(this._selectedDeviceKey || "").trim();
    if (!hubEntryId || !this.hass) return;
    if (!deviceKey) return;
    if (this._commandSyncLoading && !force) return;
    this._commandSyncLoading = true;
    const generation = this._deviceLoadGeneration;
    try {
      const result = await this.api().getWifiCommandSyncProgress(hubEntryId, deviceKey);
      if (!this._deviceLoadStillCurrent(generation, hubEntryId, deviceKey)) return;
      this._syncState = {
        status: String(result?.status || "idle"),
        current_step: Number(result?.current_step || 0),
        total_steps: Number(result?.total_steps || 0),
        phase: result?.phase == null ? null : String(result.phase),
        step_kind: result?.step_kind == null ? null : String(result.step_kind),
        step_name: result?.step_name == null ? null : String(result.step_name),
        message: String(result?.message || TOOLS_CARD_STRINGS.wifiCommands.idle),
        commands_hash: String(result?.commands_hash || ""),
        managed_command_hashes: Array.isArray(result?.managed_command_hashes)
          ? result.managed_command_hashes.map((item) => String(item || "")).filter(Boolean)
          : [],
        sync_needed: Boolean(result?.sync_needed),
      };
      if (deviceKey) {
        this._wifiDevices = this._wifiDevices.map((device) =>
          device.device_key === deviceKey
            ? {
                ...device,
                ...this._syncState,
              }
            : device,
        );
      }
    } catch (_error) {
      if (!this._deviceLoadStillCurrent(generation, hubEntryId, deviceKey)) return;
      this._syncState = {
        ...this._defaultSyncState(),
        message: TOOLS_CARD_STRINGS.wifiCommands.unableLoadSyncStatus,
      };
    } finally {
      this._commandSyncLoading = false;
    }
  }

  private async _loadWifiDevices(force = false) {
    const hubEntryId = String(this.hub?.entry_id || "").trim();
    if (!hubEntryId || !this.hass) return false;
    if (this._deviceListLoading && !force) return false;
    this._deviceListLoading = true;
    try {
      const result = await this.api().getWifiCommandDevices(hubEntryId);
      if (hubEntryId !== String(this.hub?.entry_id || "").trim()) return false;
      this._mqttAvailable = Boolean(result?.mqtt_available);
      this._wifiDevices = Array.isArray(result?.devices) ? result.devices : [];
      if (this._selectedDeviceKey && this._syncState.status !== "idle") {
        this._wifiDevices = this._wifiDevices.map((device) =>
          device.device_key === this._selectedDeviceKey
            ? {
                ...device,
                ...this._syncState,
              }
            : device,
        );
      }
      this._maxWifiDevices = Number(result?.max_devices || 5);
      if (this._selectedDeviceKey && !this._wifiDevices.some((device) => device.device_key === this._selectedDeviceKey)) {
        this._selectedDeviceKey = null;
        this._commandsData = this._normalizeCommandsForStorage([]);
        this._syncState = this._defaultSyncState();
      }
      return true;
    } catch (_error) {
      return false;
    } finally {
      this._deviceListLoading = false;
    }
  }

  /** Store the device's slots, then show them. False (with
   *  `_commandsSaveError` set) when nothing was stored: the slots keep what
   *  the backend has, so the view never shows an edit Sync cannot deploy
   *  (CR-F3-5). */
  private async _setCommands(nextCommands: WifiCommandSlot[]): Promise<boolean> {
    const { powerOnCommandId, powerOffCommandId } = this._derivePowerCommandIds(nextCommands);
    const normalized = this._normalizeCommandsForStorage(nextCommands, powerOnCommandId, powerOffCommandId);
    const hubEntryId = String(this.hub?.entry_id || "").trim();
    const deviceKey = String(this._selectedDeviceKey || "").trim();
    this._commandsSaveError = "";
    if (!hubEntryId || !deviceKey || !this.hass || this._commandConfigLoadFailed) {
      this._commandsSaveError = TOOLS_CARD_STRINGS.wifiCommands.commandsSaveFailed;
      return false;
    }
    try {
      await this.api().setWifiCommandConfig(hubEntryId, deviceKey, normalized, powerOnCommandId, powerOffCommandId);
    } catch (_error) {
      this._commandsSaveError = TOOLS_CARD_STRINGS.wifiCommands.commandsSaveFailed;
      return false;
    }
    if (deviceKey === String(this._selectedDeviceKey || "").trim()) this._commandsData = normalized;
    await this._loadWifiDevices(true);
    await this._loadCommandSyncProgress(true);
    return true;
  }

  /** A device/sync-progress reply still belongs to what is on screen. */
  private _deviceLoadStillCurrent(generation: number, entryId: string, deviceKey: string): boolean {
    return generation === this._deviceLoadGeneration
      && entryId === String(this.hub?.entry_id || "").trim()
      && deviceKey === String(this._selectedDeviceKey || "").trim();
  }

  private _ensureCommandDraft(slotIdx: number | null) {
    if (!Number.isInteger(slotIdx)) return null;
    const idx = Number(slotIdx);
    if (!this._commandEditorDrafts[idx]) {
      this._commandEditorDrafts[idx] = this._cloneCommandSlot(this._commandsList()[idx] || this._commandSlotDefault(idx));
    }
    return this._commandEditorDrafts[idx];
  }

  private _activeCommandDraft() {
    return this._ensureCommandDraft(this._activeCommandSlot);
  }

  private _updateActiveCommandDraft(patch: Partial<WifiCommandSlot>) {
    if (!Number.isInteger(this._activeCommandSlot)) return null;
    const idx = Number(this._activeCommandSlot);
    const current = this._ensureCommandDraft(idx);
    if (!current) return null;
    const next = { ...current, ...patch };
    this._commandEditorDrafts = { ...this._commandEditorDrafts, [idx]: this._cloneCommandSlot(next) };
    return this._commandEditorDrafts[idx];
  }

  private _activeCommandActionTabKey(): PressType {
    const draft = this._activeCommandDraft();
    if (!draft?.long_press_enabled) return "short";
    return this._activeCommandActionTab === "long" ? "long" : "short";
  }

  private _setActiveCommandActionTab(tab: PressType) {
    this._activeCommandActionTab = tab === "long" ? "long" : "short";
  }

  private _commandActionForPress(slot: Partial<WifiCommandSlot> | null | undefined, pressType: PressType = "short") {
    return this._normalizeCommandAction(pressType === "long" ? slot?.long_press_action : slot?.action);
  }

  private _commandActionDetails(action: unknown) {
    const normalized = this._normalizeCommandAction(action);
    const explicitService = String(normalized.perform_action || normalized.service || "").trim();
    const service = explicitService || "perform-action";
    const entityIds = normalized.target?.entity_id;
    const ids = Array.isArray(entityIds) ? entityIds.filter(Boolean) : entityIds ? [entityIds] : [];
    const suffix = (value: unknown) => {
      const text = String(value || "").trim();
      if (!text) return "";
      const parts = text.split(".");
      return (parts[parts.length - 1] || text).trim();
    };
    const actionSuffix = suffix(service);
    const entitySuffix = ids.length ? suffix(ids[0]) : "";
    return {
      service,
      entities: ids.length ? ids.join(", ") : TOOLS_CARD_STRINGS.wifiCommands.noTargetEntity,
      commandSummary:
        explicitService && actionSuffix && entitySuffix
          ? `${actionSuffix} ${entitySuffix}`
          : explicitService && actionSuffix
            ? actionSuffix
            : TOOLS_CARD_STRINGS.wifiCommands.noActionConfigured,
    };
  }

  private _commandHasCustomAction(action: unknown) {
    const details = this._commandActionDetails(action);
    return details.service !== "perform-action"
      || details.entities !== TOOLS_CARD_STRINGS.wifiCommands.noTargetEntity;
  }

  private _commandSlotSummaryDetails(command: WifiCommandSlot) {
    const shortDetails = this._commandActionDetails(command.action);
    if (shortDetails.commandSummary !== TOOLS_CARD_STRINGS.wifiCommands.noActionConfigured) return shortDetails;
    if (!command.long_press_enabled) return shortDetails;
    const longDetails = this._commandActionDetails(command.long_press_action);
    return longDetails.commandSummary !== TOOLS_CARD_STRINGS.wifiCommands.noActionConfigured ? longDetails : shortDetails;
  }

  private _commandSaveValidationMessage(slot: WifiCommandSlot | null = null) {
    const draft = slot || this._activeCommandDraft();
    if (!draft) return "";
    if (!String(draft.name ?? "").length || String(draft.name).startsWith(" ")) {
      return TOOLS_CARD_STRINGS.wifiCommands.commandNameLeadingSpace;
    }
    return "";
  }

  private _saveActiveCommandModal = async () => {
    if (!Number.isInteger(this._activeCommandSlot)) return;
    const idx = Number(this._activeCommandSlot);
    const draft = this._activeCommandDraft();
    if (!draft) return;
    const validationMessage = this._commandSaveValidationMessage(draft);
    if (validationMessage) {
      this._commandSaveError = validationMessage;
      return;
    }
    const next = this._commandsList().slice();
    next[idx] = this._cloneCommandSlot(draft);
    if (next[idx].is_power_on) {
      next.forEach((slot, slotIdx) => {
        if (slotIdx !== idx && slot.is_power_on) next[slotIdx] = this._cloneCommandSlot({ ...slot, is_power_on: false });
      });
    }
    if (next[idx].is_power_off) {
      next.forEach((slot, slotIdx) => {
        if (slotIdx !== idx && slot.is_power_off) next[slotIdx] = this._cloneCommandSlot({ ...slot, is_power_off: false });
      });
    }
    const hardButton = String(next[idx].hard_button || "").trim();
    if (hardButton) {
      const activities = next[idx].activities;
      next.forEach((slot, slotIdx) => {
        if (slotIdx === idx) return;
        const takeover = this._buttonTakeoverFrom(slot, hardButton, activities);
        if (takeover) next[slotIdx] = this._slotAfterTakeover(slot, takeover);
      });
      const leg = next[idx].long_press_enabled ? "both" : "short";
      if (!(await this._takeButtonFromOtherDevices(hardButton, leg, activities, String(this._selectedDeviceKey || "")))) {
        this._commandSaveError = TOOLS_CARD_STRINGS.wifiCommands.commandsSaveFailed;
        return;
      }
    }
    // The modal stays open with the error when the save fails (CR-F3-5).
    if (!(await this._setCommands(next))) {
      this._commandSaveError = this._commandsSaveError;
      this._commandsSaveError = "";
      return;
    }
    this._commandSaveError = "";
    delete this._commandEditorDrafts[idx];
    this._commandEditorDrafts = { ...this._commandEditorDrafts };
    this._activeCommandModal = null;
    this._activeCommandSlot = null;
  };

  private _commandActionRefreshKey(action: unknown) {
    const normalized = this._normalizeCommandAction(action);
    const normalizeIdValue = (value: unknown) =>
      Array.isArray(value) ? value.map((item) => String(item || "")).filter(Boolean).sort() : value ? [String(value)] : [];
    const target = normalized.target || {};
    try {
      return JSON.stringify({
        action: String(normalized.action || "").trim(),
        service: String(normalized.perform_action || normalized.service || "").trim(),
        target_entity_id: normalizeIdValue(target.entity_id || normalized.entity_id || normalized.data?.entity_id || normalized.service_data?.entity_id),
        target_device_id: normalizeIdValue(target.device_id || normalized.device_id || normalized.data?.device_id || normalized.service_data?.device_id),
        target_area_id: normalizeIdValue(target.area_id || normalized.area_id || normalized.data?.area_id || normalized.service_data?.area_id),
        navigation_path: String(normalized.navigation_path || "").trim(),
        url_path: String(normalized.url_path || "").trim(),
      });
    } catch (_error) {
      return "";
    }
  }

  private _handleActionChanged(pressType: PressType, nextValue: unknown) {
    const previousValue = this._commandActionForPress(this._activeCommandDraft(), pressType);
    const normalized = this._normalizeCommandAction(nextValue);
    this._updateActiveCommandDraft(pressType === "long" ? { long_press_action: normalized } : { action: normalized });
    this._commandSaveError = "";
    if (this._commandActionRefreshKey(previousValue) !== this._commandActionRefreshKey(normalized)) {
      if (pressType === "long") this._longSelectorVersion += 1;
      else this._shortSelectorVersion += 1;
    }
  }

  private _editorHardButtonOptions() {
    const group = (keys: string[], title: string) =>
      keys.filter((key) => DEFAULT_KEY_LABELS[key]).map((key) => ({
        value: key,
        label: `${title} - ${DEFAULT_KEY_LABELS[key]}`,
      }));
    return [
      ...group(["up", "down", "left", "right", "ok", "back", "home", "menu"], TOOLS_CARD_STRINGS.wifiCommands.navigationGroup),
      ...group(["volup", "voldn", "mute", "chup", "chdn"], TOOLS_CARD_STRINGS.wifiCommands.transportGroup),
      ...group(["play", "pause", "rew", "fwd", "guide", "dvr", "exit"], TOOLS_CARD_STRINGS.wifiCommands.mediaGroup),
      ...group(["a", "b", "c"], TOOLS_CARD_STRINGS.wifiCommands.abcGroup),
      ...group(["red", "green", "yellow", "blue"], TOOLS_CARD_STRINGS.wifiCommands.colorGroup),
    ];
  }

  private _editorAvailableHardButtonOptions() {
    const showX2Keys = this._hubVersion().includes("X2");
    return this._editorHardButtonOptions().filter((option) => {
      const id = HARD_BUTTON_ID_MAP[String(option.value || "")];
      if (!Number.isFinite(id)) return false;
      if (X2_ONLY_HARD_BUTTON_IDS.has(id) && !showX2Keys) return false;
      return true;
    });
  }

  private _selectorValueForButton(draft: WifiCommandSlot) {
    return draft.hard_button ? String(draft.hard_button) : "__none__";
  }

  private _activitySelectionEnabled(slot: WifiCommandSlot | null | undefined) {
    return Boolean(slot?.add_as_favorite) || Boolean(String(slot?.hard_button || "").trim());
  }

  private _defaultEditorActivityId() {
    const firstActivity = this._editorActivities()[0];
    return firstActivity ? String(firstActivity.id) : "";
  }

  private _ensureDefaultAssignedActivity() {
    const draft = this._activeCommandDraft();
    if (!draft || !this._activitySelectionEnabled(draft) || draft.activities.length > 0) return;
    const fallbackActivity = this._defaultEditorActivityId();
    if (!fallbackActivity) return;
    this._updateActiveCommandDraft({ activities: [fallbackActivity] });
  }

  private _activityName(activityId: string) {
    const match = this._editorActivities().find((activity) => String(activity.id) === String(activityId));
    return match?.name || TOOLS_CARD_STRINGS.common.activityFallback(activityId);
  }

  private _isUnconfiguredCommand(command: WifiCommandSlot) {
    return (
      !this._activitySelectionEnabled(command) &&
      !command.is_power_on &&
      !command.is_power_off
    );
  }

  private _commandSlotMetaLabel(command: WifiCommandSlot) {
    const activityCount = Array.isArray(command.activities) ? command.activities.length : 0;
    const assignmentEnabled = this._activitySelectionEnabled(command);
    const powerInput = this._supportsPowerInputConfig();
    if (this._isUnconfiguredCommand(command)) return TOOLS_CARD_STRINGS.wifiCommands.unconfiguredCommand;
    if (powerInput && !assignmentEnabled && command.is_power_on && command.is_power_off) {
      return TOOLS_CARD_STRINGS.wifiCommands.powerBothCommand;
    }
    if (powerInput && !assignmentEnabled && command.is_power_on) {
      return TOOLS_CARD_STRINGS.wifiCommands.powerOnCommand;
    }
    if (powerInput && !assignmentEnabled && command.is_power_off) {
      return TOOLS_CARD_STRINGS.wifiCommands.powerOffCommand;
    }
    return TOOLS_CARD_STRINGS.wifiCommands.inActivities(activityCount);
  }

  private _toggleFavoriteRow() {
    const draft = this._activeCommandDraft();
    if (!draft) return;
    this._updateActiveCommandDraft({ add_as_favorite: !draft.add_as_favorite });
    if (!draft.add_as_favorite) this._ensureDefaultAssignedActivity();
    this._commandSaveError = "";
  }

  private _handleFavoriteSwitchChange(event: Event) {
    const checked = Boolean((event.currentTarget as HTMLInputElement).checked);
    this._updateActiveCommandDraft({ add_as_favorite: checked });
    if (checked) this._ensureDefaultAssignedActivity();
    this._commandSaveError = "";
  }

  /** What saving a slot that binds `button` in `activities` takes from `slot`
   *  (buttonTakeover), with the activities it keeps the button in; null when
   *  it takes nothing. Activities the hub no longer has are not counted. */
  private _buttonTakeoverFrom(
    slot: { hard_button?: unknown; add_as_favorite?: unknown; activities?: unknown } | null | undefined,
    button: string,
    activities: string[],
  ) {
    if (!button || String(slot?.hard_button || "").trim() !== button) return null;
    const valid = this._validActivityIdSet();
    const held = (Array.isArray(slot?.activities) ? slot.activities : [])
      .map((id) => String(id))
      .filter((id) => id !== "" && (!valid || valid.has(id)));
    const takeover = buttonTakeover({ favorite: Boolean(slot?.add_as_favorite), activities: held }, activities);
    return takeover ? { ...takeover, kept: held.filter((id) => !takeover.shared.includes(id)) } : null;
  }

  private _slotAfterTakeover(slot: WifiCommandSlot, takeover: { whole: boolean; kept: string[] }) {
    return takeover.whole
      ? this._cloneCommandSlot({ ...slot, hard_button: "", long_press_enabled: false, long_press_action: { ...DEFAULT_ACTION } })
      : this._cloneCommandSlot({ ...slot, activities: takeover.kept });
  }

  /** One line per command the open slot's button would be taken from, on
   *  this device or another, naming the activities when it keeps the button
   *  elsewhere (issue #306). */
  private _hardButtonReplacementLabels(): string[] {
    const draft = this._activeCommandDraft();
    const buttonId = String(draft?.hard_button || "").trim();
    if (!draft || !buttonId || !Number.isInteger(this._activeCommandSlot)) return [];
    const strings = TOOLS_CARD_STRINGS.wifiCommands;
    const activeIdx = Number(this._activeCommandSlot);
    const currentDeviceKey = String(this._selectedDeviceKey || "");
    const slotName = (slot: { name?: unknown } | null | undefined, idx: number) =>
      String(slot?.name || "").trim() || TOOLS_CARD_STRINGS.common.commandFallback(idx + 1);
    const activityNames = (ids: string[]) => ids.map((id) => this._activityName(id));
    const labels: string[] = [];
    this._commandsList().forEach((slot, idx) => {
      if (idx === activeIdx) return;
      const takeover = this._buttonTakeoverFrom(slot, buttonId, draft.activities);
      if (!takeover) return;
      labels.push(takeover.whole
        ? strings.replacesOnButton(slotName(slot, idx))
        : strings.replacesOnButtonIn(slotName(slot, idx), activityNames(takeover.shared)));
    });
    const leg = draft.long_press_enabled ? "both" : "short";
    for (const takeover of otherDeviceTakeovers(this._otherDeviceButtonHolders(currentDeviceKey), buttonId, leg, draft.activities, this._validActivityIdSet())) {
      const { holder } = takeover;
      labels.push(takeover.whole
        ? strings.replacesFromDevice(holder.name, holder.device_name)
        : strings.replacesFromDeviceIn(holder.name, holder.device_name, activityNames(takeover.shared)));
    }
    return labels;
  }

  private _toggleLongPressRow() {
    const draft = this._activeCommandDraft();
    const hasMappedButton = Boolean(String(draft?.hard_button || "").trim());
    if (!draft || !hasMappedButton) return;
    const nextEnabled = !draft.long_press_enabled;
    this._updateActiveCommandDraft({ long_press_enabled: nextEnabled });
    if (!nextEnabled) this._activeCommandActionTab = "short";
    this._commandSaveError = "";
  }

  private _handleLongPressSwitchChange(event: Event) {
    const checked = Boolean((event.currentTarget as HTMLInputElement).checked);
    this._updateActiveCommandDraft({ long_press_enabled: checked });
    if (!checked) this._activeCommandActionTab = "short";
    this._commandSaveError = "";
  }

  private _handleHardButtonChanged(event: CustomEvent) {
    const rawValue = event.detail?.value ?? (event.currentTarget as { value?: unknown })?.value ?? "";
    const mapped = String(rawValue ?? "");
    const hasButton = mapped !== "__none__" && mapped !== TOOLS_CARD_STRINGS.wifiCommands.none;
    const nextMapped = hasButton ? mapped : "";
    this._updateActiveCommandDraft({
      hard_button: nextMapped,
      long_press_enabled: hasButton ? Boolean(this._activeCommandDraft()?.long_press_enabled) : false,
      long_press_action: hasButton ? this._commandActionForPress(this._activeCommandDraft(), "long") : this._normalizeCommandAction(null),
    });
    if (hasButton) this._ensureDefaultAssignedActivity();
    if (!hasButton) this._activeCommandActionTab = "short";
    this._commandSaveError = "";
    const selector = event.currentTarget as { value?: unknown };
    if (selector) {
      requestAnimationFrame(() => {
        const slotIndex = Number.isInteger(this._activeCommandSlot) ? Number(this._activeCommandSlot) : 0;
        selector.value = this._selectorValueForButton(this._activeCommandDraft() || this._commandSlotDefault(slotIndex));
      });
    }
  }

  private _commandSlotIcon(hardButton: string) {
    return hardButton ? HARD_BUTTON_ICONS[String(hardButton)] || "mdi:gesture-tap-button" : "mdi:gesture-tap-button";
  }

  private _commandSlotIconColor(hardButton: string) {
    const key = String(hardButton || "");
    if (key === "red") return "#ef4444";
    if (key === "green") return "#22c55e";
    if (key === "yellow") return "#facc15";
    if (key === "blue") return "#3b82f6";
    return "";
  }

  private _editorActivities() {
    const list = this._remoteAttrs()?.activities;
    if (!Array.isArray(list)) return [];
    return list
      .map((activity) => ({
        id: Number((activity as { id?: unknown }).id),
        name: String((activity as { name?: unknown }).name ?? ""),
      }))
      .filter((activity) => Number.isFinite(activity.id) && activity.name);
  }

  private _isCommandConfigured(command: WifiCommandSlot, idx: number) {
    const defaults = this._commandSlotDefault(idx);
    return (
      String(command.name || "").trim() !== String(defaults.name) ||
      Boolean(command.add_as_favorite) !== Boolean(defaults.add_as_favorite) ||
      Boolean(command.hard_button) ||
      Boolean(command.long_press_enabled) ||
      Boolean(command.is_power_on) ||
      Boolean(command.is_power_off) ||
      Boolean(String(command.input_activity_id || "").trim()) ||
      (Array.isArray(command.activities) && command.activities.length > 0) ||
      this._commandHasCustomAction(command.action) ||
      (Boolean(command.long_press_enabled) && this._commandHasCustomAction(command.long_press_action))
    );
  }

  private _openCommandEditor(slotIndex: number) {
    this._confirmClearSlot = null;
    this._activeCommandModal = "details";
    this._activeCommandSlot = Number(slotIndex);
    this._activeCommandActionTab = "short";
    this._commandSaveError = "";
    const draft = this._ensureCommandDraft(slotIndex);
    if (draft && this._activitySelectionEnabled(draft) && draft.activities.length === 0) this._ensureDefaultAssignedActivity();
  }

  private _openCommandActionEditor(slotIndex: number) {
    this._confirmClearSlot = null;
    this._activeCommandModal = "action";
    this._activeCommandSlot = Number(slotIndex);
    this._activeCommandActionTab = "short";
    this._commandSaveError = "";
    this._shortSelectorVersion += 1;
    this._longSelectorVersion += 1;
    this._ensureCommandDraft(slotIndex);
  }

  private _closeCommandEditor = () => {
    if (Number.isInteger(this._activeCommandSlot)) {
      delete this._commandEditorDrafts[Number(this._activeCommandSlot)];
      this._commandEditorDrafts = { ...this._commandEditorDrafts };
    }
    this._commandSaveError = "";
    this._activeCommandModal = null;
    this._activeCommandSlot = null;
  };

  private _closeCommandActionEditor = () => {
    if (Number.isInteger(this._activeCommandSlot)) {
      delete this._commandEditorDrafts[Number(this._activeCommandSlot)];
      this._commandEditorDrafts = { ...this._commandEditorDrafts };
    }
    this._commandSaveError = "";
    this._activeCommandModal = null;
    this._activeCommandSlot = null;
  };

  private _closeOnBackdrop = () => {
    if (this._activeCommandModal === "action") this._closeCommandActionEditor();
    else this._closeCommandEditor();
  };

  private _toggleActivity(activityId: number, event?: Event) {
    event?.preventDefault();
    event?.stopPropagation();
    if (!this._activitySelectionEnabled(this._activeCommandDraft())) return;
    const current = new Set((this._activeCommandDraft()?.activities || []).map((id) => String(id)));
    const idKey = String(activityId);
    if (current.has(idKey) && current.size > 1) current.delete(idKey);
    else current.add(idKey);
    this._updateActiveCommandDraft({ activities: Array.from(current) });
    this._commandSaveError = "";
  }

  private async _clearSlot(idx: number) {
    const next = this._commandsList();
    next[idx] = this._commandSlotDefault(idx);
    this._confirmClearSlot = null;
    await this._setCommands(next);
  }

  /** Take a hard button from the other devices' commands in the activities
   *  this save binds it in (buttonTakeover). False when one of them could not
   *  be stored: the caller must not assign the button then, or two devices
   *  would claim it in the same activity. */
  private async _takeButtonFromOtherDevices(buttonId: string, leg: "short" | "both", activities: string[], currentDeviceKey: string): Promise<boolean> {
    if (!buttonId || !this.hass) return true;
    return this._applyOtherDeviceTakeovers(
      otherDeviceTakeovers(this._otherDeviceButtonHolders(currentDeviceKey), buttonId, leg, activities, this._validActivityIdSet()),
    );
  }

  private _deviceStatusLabel(device: WifiDeviceSummary) {
    if (device.device_key === this._deletingDeviceKey) return TOOLS_CARD_STRINGS.wifiCommands.deviceDeleting;
    if (device.status === "running") return TOOLS_CARD_STRINGS.wifiCommands.syncShortRunning;
    if (device.status === "failed") return TOOLS_CARD_STRINGS.wifiCommands.syncShortFailed;
    if (device.upgrade_available) return TOOLS_CARD_STRINGS.wifiCommands.upgradeAction;
    if (device.sync_needed) return TOOLS_CARD_STRINGS.wifiCommands.syncShortNeeded;
    if (device.status === "success") return TOOLS_CARD_STRINGS.wifiCommands.deviceSynced;
    return TOOLS_CARD_STRINGS.wifiCommands.deviceSynced;
  }

  private _deviceStatusIcon(device: WifiDeviceSummary) {
    if (device.device_key === this._deletingDeviceKey) return "mdi:progress-clock";
    if (device.status === "failed") return "mdi:alert-circle-outline";
    if (device.status === "running") return "mdi:progress-clock";
    if (device.upgrade_available) return "mdi:arrow-up-circle-outline";
    if (device.sync_needed) return "mdi:sync-alert";
    return "mdi:check-circle-outline";
  }

  private _deviceStatusTone(device: WifiDeviceSummary) {
    if (device.device_key === this._deletingDeviceKey) return "sync-pending";
    if (device.status === "failed") return "sync-error";
    if (device.status === "running") return "sync-running";
    if (device.upgrade_available) return "sync-pending";
    if (device.sync_needed) return "sync-pending";
    return "sync-ok";
  }

  private _renderSyncActionButton({
    remoteUnavailable,
    syncRunning,
    externallyLocked,
  }: {
    remoteUnavailable: boolean;
    syncRunning: boolean;
    externallyLocked: boolean;
  }) {
    const label = remoteUnavailable
      ? TOOLS_CARD_STRINGS.wifiCommands.actionButtonUnavailable
      : syncRunning
        ? TOOLS_CARD_STRINGS.wifiCommands.actionButtonSyncing
        : externallyLocked
          ? TOOLS_CARD_STRINGS.wifiCommands.actionButtonBusy
          : this._syncState.sync_needed
            ? TOOLS_CARD_STRINGS.wifiCommands.actionButtonSyncToHub
            : TOOLS_CARD_STRINGS.wifiCommands.actionButtonUpToDate;
    const icon = remoteUnavailable
      ? "mdi:sync-off"
      : syncRunning
        ? "mdi:sync"
        : externallyLocked
          ? "mdi:timer-sand"
          : this._syncState.sync_needed
            ? "mdi:sync"
            : "mdi:check";
    const disabled = remoteUnavailable || syncRunning || externallyLocked || !this._syncState.sync_needed;
    const classes = `detail-sync-btn${!disabled && this._syncState.sync_needed ? " sync-btn-primary" : ""}${!remoteUnavailable && !syncRunning && !externallyLocked && !this._syncState.sync_needed ? " detail-sync-btn--state-ok" : ""}`;
    return html`<button class=${classes} title=${label} aria-label=${label} ?disabled=${disabled} @click=${disabled ? null : this._runCommandConfigSync}>
      <ha-icon class="detail-sync-icon" icon=${icon}></ha-icon><span class="detail-sync-label">${label}</span>
    </button>`;
  }

  private _selectWifiDevice(deviceKey: string) {
    this._selectedDeviceKey = String(deviceKey || "").trim();
    void this._loadCommandConfigFromBackend(true);
    void this._loadCommandSyncProgress(true);
  }

  private _goBackToDeviceList = () => {
    this._selectedDeviceKey = null;
    this._commandsData = this._normalizeCommandsForStorage([]);
    if (this._syncState.status !== "running") {
      this._syncState = this._defaultSyncState();
    }
    // Clear the stored selection unconditionally. We can't rely on the
    // `updated()` persist hook for this — when the back-click update
    // happens to coincide with a parent re-render that sends a new hub
    // reference (common, since `hub` is rebuilt from a snapshot),
    // `_deviceSessionRestoreTried` is reset to false in the same cycle
    // and the persist guard skips the removeItem. Next remount would
    // then restore the stale detail view.
    const key = this._deviceSessionStorageKey();
    if (key) {
      try {
        window.localStorage?.removeItem(key);
      } catch {
        // Ignore localStorage failures.
      }
    }
  };

  private _openCreateDeviceModal = () => {
    if (this._hubCommandLocked()) return;
    this._newDeviceName = "";
    this._deviceMutationError = "";
    // The broker link is read again for every dialog: it may have changed.
    this._brokerForm.reset();
    // MQTT is preselected where it is offered (its broker link is read
    // as for a pick), HTTP elsewhere.
    this._newDeviceTransport = "http";
    if (this._mqttAvailable) this._pickNewDeviceTransport("mqtt");
    this._createDeviceModalOpen = true;
  };

  private _closeCreateDeviceModal = () => {
    this._createDeviceModalOpen = false;
    this._deviceMutationError = "";
  };

  private async _createWifiDevice() {
    const hubEntryId = String(this.hub?.entry_id || "").trim();
    const deviceName = this._sanitizeWifiDeviceName(this._newDeviceName);
    if (!hubEntryId || !this.hass) return;
    if (this._hubCommandLocked()) return;
    if (!deviceName) {
      this._deviceMutationError = TOOLS_CARD_STRINGS.wifiCommands.createDeviceNameRequired;
      return;
    }
    this._creatingDevice = true;
    const busyEntryId = String(this.hub?.entry_id || "").trim();
    this._setSharedHubCommandBusy(true, TOOLS_CARD_STRINGS.wifiCommands.createDeviceBusy, busyEntryId);
    try {
      const payload = await this.api().createWifiCommandDevice(
        hubEntryId,
        deviceName,
        this._mqttAvailable ? this._newDeviceTransport : undefined,
      );
      this._closeCreateDeviceModal();
      await this._loadWifiDevices(true);
      this._selectWifiDevice(String(payload?.device_key || ""));
    } catch (error) {
      this._deviceMutationError = String((error as Error)?.message || TOOLS_CARD_STRINGS.wifiCommands.createDeviceFailed);
    } finally {
      this._creatingDevice = false;
      this._setSharedHubCommandBusy(false, null, busyEntryId);
    }
  }

  private _promptDeleteDevice(deviceKey: string, event?: Event) {
    event?.preventDefault();
    event?.stopPropagation();
    if (this._hubCommandLocked()) return;
    this._deviceMutationError = "";
    this._deleteDeviceKey = deviceKey;
  }

  private _closeDeleteDeviceModal = () => {
    this._deleteDeviceKey = null;
    this._deviceMutationError = "";
  };

  private _deleteWifiDevice = async () => {
    const hubEntryId = String(this.hub?.entry_id || "").trim();
    const deviceKey = String(this._deleteDeviceKey || "").trim();
    if (!hubEntryId || !deviceKey || !this.hass) return;
    if (this._hubCommandLocked()) return;
    this._closeDeleteDeviceModal();
    this._deletingDeviceKey = deviceKey;
    const busyEntryId = String(this.hub?.entry_id || "").trim();
    this._setSharedHubCommandBusy(true, TOOLS_CARD_STRINGS.wifiCommands.deleteDeviceBusy, busyEntryId);
    try {
      await this.api().deleteWifiCommandDevice(hubEntryId, deviceKey);
      if (this._selectedDeviceKey === deviceKey) this._goBackToDeviceList();
      await this._loadWifiDevices(true);
      await this._refreshControlPanelState();
    } catch (error) {
      this._deviceMutationError = String((error as Error)?.message || TOOLS_CARD_STRINGS.wifiCommands.deleteDeviceFailed);
      this._deleteDeviceKey = deviceKey;
    } finally {
      this._deletingDeviceKey = null;
      this._setSharedHubCommandBusy(false, null, busyEntryId);
    }
  };

  private _runCommandConfigSync = async () => {
    if (this._commandSyncRunning || this._hubCommandLocked()) return;
    const hubEntryId = String(this.hub?.entry_id || "").trim();
    const deviceKey = String(this._selectedDeviceKey || "").trim();
    if (!hubEntryId) return;
    if (!deviceKey) return;
    await this._startCommandConfigSync();
  };

  /** Deploy the selected device; it ends with the deploy's test press. */
  private async _startCommandConfigSync() {
    const hubEntryId = String(this.hub?.entry_id || "").trim();
    const deviceKey = String(this._selectedDeviceKey || "").trim();
    if (!hubEntryId || !this.hass) return;
    if (this._commandSyncRunning || this._hubCommandLocked()) return;
    this._syncState = {
      ...this._syncState,
      status: "running",
      current_step: 0,
      total_steps: Number(this._syncState.total_steps || 0),
      // Optimistic pre-service state: a stale phase or step from the
      // previous run would be localized ahead of the message, so clear
      // them explicitly.
      phase: null,
      step_kind: null,
      step_name: null,
      message: TOOLS_CARD_STRINGS.wifiCommands.startSync,
      sync_needed: true,
    };
    this._commandSyncRunning = true;
    this._commandSyncDeviceKey = deviceKey;
    this._wifiDevices = this._wifiDevices.map((device) =>
      device.device_key === deviceKey
        ? {
            ...device,
            ...this._syncState,
            status: "running",
          }
        : device,
    );
    const busyEntryId = String(this.hub?.entry_id || "").trim();
    this._setSharedHubCommandBusy(true, TOOLS_CARD_STRINGS.wifiCommands.syncingDeviceFallback, busyEntryId);
    try {
      const result = await this.api().syncWifiCommandConfig(hubEntryId, deviceKey);
      this._setKeptRecords(deviceKey, (result as Record<string, unknown> | null)?.kept_records);
      this._announceDeployResult(result?.delivery, TOOLS_CARD_STRINGS.backup.wifiDeviceDeployedSuccessfully, hubEntryId);
      await this._refreshControlPanelState();
    } catch (error) {
      // The reason goes to the dock, in the user's language; the backend's
      // English detail stays in Home Assistant's log.
      this.showCompletion?.({ tone: "error", label: localizeWifiSyncFailure(error) }, hubEntryId);
      this._syncState = {
        ...this._syncState,
        status: "failed",
        message: TOOLS_CARD_STRINGS.wifiCommands.syncShortFailed,
      };
      this._wifiDevices = this._wifiDevices.map((device) =>
        device.device_key === deviceKey
          ? {
              ...device,
              ...this._syncState,
            }
          : device,
      );
    } finally {
      this._commandSyncRunning = false;
      this._commandSyncDeviceKey = null;
      await this._loadWifiDevices(true);
      await this._loadCommandSyncProgress(true);
      // The deploy ended with its own test press: the pill shows that one.
      if (deviceKey === this._selectedDeviceKey) await this._delivery.reload();
      await this._refreshControlPanelState();
      this._setSharedHubCommandBusy(false, null, busyEntryId);
    }
  }

  private _scheduleSyncPoll() {
    const runningDevice = this._runningWifiDevice();
    const selectedDeviceRunning = this._syncState.status === "running";
    if ((!selectedDeviceRunning && !runningDevice) || this._remoteUnavailable()) {
      this._clearPollTimer();
      return;
    }
    if (this._commandSyncPollTimer != null) return;
    this._commandSyncPollTimer = window.setTimeout(async () => {
      this._commandSyncPollTimer = null;
      if (selectedDeviceRunning && this._selectedDeviceKey) {
        await this._loadCommandSyncProgress(true);
      } else {
        await this._loadWifiDevices(true);
      }
    }, 1000);
  }

  private _clearPollTimer() {
    if (this._commandSyncPollTimer != null) {
      window.clearTimeout(this._commandSyncPollTimer);
      this._commandSyncPollTimer = null;
    }
  }

  /** Active press for the current hub, while still inside the 720ms flash
   *  window. Returns null otherwise. Side-effect: schedules a single
   *  setTimeout to drop the overlay once the window closes so the slot
   *  / device-card DOM stays clean and the next press cleanly remounts
   *  via the `keyed(receivedAt, ...)` wrapper. */
  private _activeWifiPressFlash(): WifiPressEvent | null {
    const press = this.lastWifiPress;
    if (!press) return null;
    const entryId = this.hub?.entry_id ?? null;
    if (!entryId || press.entryId !== entryId) return null;
    const elapsed = Date.now() - press.receivedAt;
    if (elapsed < 0 || elapsed >= SofabatonWifiCommandsTab._IR_FLASH_DURATION_MS) return null;
    if (this._irFlashClearForReceivedAt !== press.receivedAt) {
      if (this._irFlashClearTimer) clearTimeout(this._irFlashClearTimer);
      this._irFlashClearForReceivedAt = press.receivedAt;
      this._irFlashClearTimer = setTimeout(() => {
        this._irFlashClearTimer = null;
        this._irFlashClearForReceivedAt = null;
        this.requestUpdate();
      }, SofabatonWifiCommandsTab._IR_FLASH_DURATION_MS - elapsed + 16);
    }
    return press;
  }

  /** True when the press belongs to the given hub device id. Used both
   *  for the device-card glow (list view) and to gate the slot glow
   *  (detail view), so we never flash a slot on the wrong device. */
  private _pressMatchesDevice(
    press: WifiPressEvent,
    device: WifiDeviceSummary | null | undefined,
  ): boolean {
    if (!device || press.deviceId == null) return false;
    const deployedId = device.deployed_device_id;
    if (typeof deployedId !== "number") return false;
    return deployedId === press.deviceId;
  }

  /** True when the press targets the slot at `idx` of the currently
   *  selected device. Matches by command_index (authoritative — the
   *  same index the hub uses to dispatch the HTTP callback). */
  private _pressMatchesSlot(press: WifiPressEvent, idx: number): boolean {
    if (press.commandIndex == null) return false;
    if (press.commandIndex !== idx) return false;
    return this._pressMatchesDevice(press, this._selectedWifiDevice());
  }

  private _hideUiActionTypeSelector(actionSelector: HTMLElement) {
    const hideInNode = (node: ParentNode | null | undefined) => {
      if (!node || typeof node.querySelectorAll !== "function") return;
      node.querySelectorAll(".dropdown").forEach((dropdown) => {
        const element = dropdown as HTMLElement;
        element.style.display = "none";
        element.setAttribute("aria-hidden", "true");
      });
    };

    const tryHide = () => {
      [actionSelector, actionSelector.shadowRoot].forEach((node) => {
        hideInNode(node);
        const uiAction = node?.querySelector?.("ha-selector-ui_action");
        if (uiAction) {
          hideInNode(uiAction);
          hideInNode((uiAction as HTMLElement).shadowRoot);
          const editorInLight = uiAction.querySelector?.("hui-action-editor");
          if (editorInLight) {
            hideInNode(editorInLight);
            hideInNode((editorInLight as HTMLElement).shadowRoot);
          }
          const editorInShadow = (uiAction as HTMLElement).shadowRoot?.querySelector?.("hui-action-editor");
          if (editorInShadow) {
            hideInNode(editorInShadow);
            hideInNode((editorInShadow as HTMLElement).shadowRoot);
          }
        }
      });
    };

    [0, 50, 150, 350, 700].forEach((delay) => {
      window.setTimeout(() => tryHide(), delay);
    });
  }
}

if (!customElements.get("sofabaton-wifi-commands-tab")) {
  customElements.define("sofabaton-wifi-commands-tab", SofabatonWifiCommandsTab);
}
