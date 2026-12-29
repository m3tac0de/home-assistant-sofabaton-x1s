export type TabId = "settings" | "wifi_commands" | "backup" | "cache" | "logs";
export type SectionId = "activities" | "devices";
export type BackupSectionId = "make" | "edit" | "restore";
export type WifiSectionId = "wifi" | "hub_events";
/** The Settings tab's subtabs: this hub's settings, and the integration-wide ones. */
export type SettingsSectionId = "hub" | "global";
/** The listener ports every hub shares (the config entries' option keys). */
export type ListenerPortKey = "hub_listen_base" | "proxy_udp_port" | "roku_listen_port";
export type ListenerPorts = Record<ListenerPortKey, number>;
/** control_panel/set_listener_ports: `in_use` holds a free stand-in (or
 *  null) per moved port another program holds; nothing changed then. */
export interface ListenerPortsResult {
  ok: boolean;
  listener_ports?: ListenerPorts;
  in_use?: Partial<Record<ListenerPortKey, number | null>>;
}
export type SettingKey =
  | "persistent_cache"
  | "hex_logging_enabled"
  | "proxy_enabled"
  | "wifi_device_enabled";
/** Global setting: what clicking a row in the Hub tab drawers does. */
export type HubClickAction = "none" | "send" | "copy";
/** Global setting: the "Sofabaton X" sidebar panel is absent, shown to
 *  every user, or to Home Assistant administrators only. */
export type SidebarPanelMode = "off" | "all" | "admin" | "links";
/** Keys the settings tab can hold pending while the backend persists them. */
export type PendingSettingKey = SettingKey | "hub_click_action" | "sidebar_panel" | "listener_ports";
export type HubAction = "find_remote" | "sync_remote";
export type RefreshKind = "activity" | "device";

export interface HassEntityState {
  state?: string;
  attributes?: Record<string, unknown>;
}

export interface HassConnectionLike {
  subscribeMessage<T>(
    callback: (message: T) => void,
    message: Record<string, unknown>,
  ): Promise<() => void>;
}

/** Home Assistant's own translation lookup: "" for a key it does not have. */
export type HassLocalize = (key: string, ...args: unknown[]) => string;

export interface HassLike {
  states: Record<string, HassEntityState>;
  localize?: HassLocalize;
  /** Loads a translation category of the backend's ("services" holds the
   *  Actions' names) and answers with a lookup that includes it. */
  loadBackendTranslation?(category: string, integrations?: string | string[]): Promise<HassLocalize>;
  services?: Record<string, Record<string, { name?: string } | undefined> | undefined>;
  entities?: Record<string, { name?: string | null } | undefined>;
  devices?: Record<string, { name?: string | null; name_by_user?: string | null } | undefined>;
  areas?: Record<string, { name?: string } | undefined>;
  floors?: Record<string, { name?: string } | undefined>;
  locale?: { language?: string };
  language?: string;
  user?: { is_admin?: boolean } | null;
  callWS<T>(message: Record<string, unknown>): Promise<T>;
  /** Home Assistant's authenticated fetch (uploads such as a Harmony backup). */
  fetchWithAuth?(path: string, init?: RequestInit): Promise<Response>;
  callService?(
    domain: string,
    service: string,
    serviceData?: Record<string, unknown>,
    target?: Record<string, unknown>,
    /** Home Assistant shows its own error toast unless this is false: the
     *  card passes false and reports failures in its dock. */
    notifyOnError?: boolean,
  ): Promise<unknown>;
  connection?: HassConnectionLike | null;
}

export interface ControlPanelHubState {
  entry_id: string;
  name?: string;
  version?: string;
  /** MQTT delivery can be offered for this hub (X2 + MQTT integration). */
  mqtt_available?: boolean;
  /** The hub has a broker link of its own to show and set (X2). */
  broker_setup_available?: boolean;
  firmware_version?: number | string | null;
  /** Firmware gate, computed backend-side (the floor tables live in Python).
   *  "outdated" nags (newer firmware recommended); "unsupported" blocks the
   *  write surfaces because such firmware ACKs writes and silently drops
   *  them. Absent fields mean "no confident comparison" and never gate. */
  firmware_outdated?: boolean;
  firmware_unsupported?: boolean;
  firmware_min_recommended?: number | null;
  firmware_min_supported?: number | null;
  ip_address?: string;
  activity_count?: number;
  device_count?: number;
  /** The hub's TCP session, as the backend sees it (no HA entity needed). */
  hub_connected?: boolean;
  proxy_client_connected?: boolean;
  /** Backend-computed: the hub is connected and no app client holds it. */
  actions?: { can_find_remote?: boolean; can_sync_remote?: boolean };
  settings?: Partial<Record<Exclude<SettingKey, "persistent_cache">, boolean>>;
  // icon / color_id: the record's icon id and X2 palette id, absent until
  // the record is cached (the row then keeps its class glyph).
  activities?: Array<{ id: number; name?: string; sort?: number; icon?: number; color_id?: number; favorite_count?: number; macro_count?: number }>;
  devices_list?: Array<{
    id: number;
    name?: string;
    sort?: number;
    icon?: number;
    color_id?: number;
    command_count?: number;
    device_class?: string;
    device_class_code?: number;
    /** An X2 record's IR routing bytes [a, b, c] (its `device.extras`),
     *  once the record is cached; absent off the X2. */
    emitters?: number[];
  }>;
  buttons?: Record<string, number[]>;
  commands?: Record<string, Record<string, string>>;
  activity_favorites?: Record<
    string,
    Array<{ button_id: number; command_id: number; device_id: number; label?: string }>
  >;
  activity_macros?: Record<
    string,
    Array<{ command_id: number; name?: string; label?: string }>
  >;
  active_backup_operation?: BackupProgressEvent | null;
  runtime_state?: ControlPanelRuntimeState | null;
  /** The generation the hub's cache rows are at (moves on every change). */
  cache_generation?: number;
  /** When the generation count started (ms); see cacheVersionOf. */
  cache_epoch?: number;
}

/** One event of `hub_state/subscribe`. */
export interface HubStatePush {
  hub: ControlPanelHubState;
  generation: number;
  config_revision: number;
}

export interface ControlPanelStateResponse {
  persistent_cache_enabled: boolean;
  hub_click_action?: HubClickAction;
  sidebar_panel?: SidebarPanelMode;
  /** The panel's name in the HA sidebar (the product name until renamed). */
  sidebar_panel_title?: string;
  tools_frontend_version: string;
  /** The command-config store's revision (Wifi Commands, Wifi Events, hub
   *  event actions); moves on every save. */
  config_revision?: number;
  /** The listener ports every hub shares, and their defaults. */
  listener_ports?: ListenerPorts;
  listener_port_defaults?: ListenerPorts;
  hubs: ControlPanelHubState[];
}

export interface ControlPanelRuntimeState {
  kind: "idle" | "app_connected" | "operation_running";
  /** "hub_write": an immediate write or a refresh holds the hub. */
  operation?: "wifi_deploy" | "backup_export" | "backup_restore" | "cache_refresh" | "entity_sync" | "hub_write" | null;
  label?: string | null;
  /** Backend-authored English prose. Kept as a last-resort fallback only —
   *  the fields below are what gets localized. */
  detail?: string | null;
  /** Structured progress, mirroring BackupProgressEvent, so the dock can say
   *  what the hub is actually doing in the user's language instead of only
   *  counting steps. */
  phase?: string | null;
  step_kind?: string | null;
  step_device_id?: number | null;
  step_name?: string | null;
  current_device_id?: number | null;
  current_activity_id?: number | null;
  current_step?: number | null;
  total_steps?: number | null;
  device_key?: string | null;
  device_name?: string | null;
  /** Registry id of a running backup/restore/sync operation. */
  operation_id?: string;
  /** When nothing runs: how the most recent registry operation ended. */
  last_operation?: { operation_id?: string | null; status: "success" | "failed"; missing_commands?: boolean } | null;
  /** When nothing runs: last Wifi deploy outcome per device key. */
  last_wifi_deploys?: Record<string, "success" | "failed"> | null;
  /** The failure code of each failed deploy (see localizeWifiSyncFailure). */
  last_wifi_deploy_errors?: Record<string, string> | null;
}

export interface CacheHubState {
  entry_id: string;
  name?: string;
  /** The generation these rows were read at. */
  cache_generation?: number;
  cache_epoch?: number;
  // icon / color_id: the record's icon id and X2 palette id, absent until
  // the record is cached (the row then keeps its class glyph).
  activities?: Array<{ id: number; name?: string; sort?: number; icon?: number; color_id?: number; favorite_count?: number; macro_count?: number }>;
  devices_list?: Array<{
    id: number;
    name?: string;
    sort?: number;
    icon?: number;
    color_id?: number;
    command_count?: number;
    device_class?: string;
    device_class_code?: number;
    /** An X2 record's IR routing bytes [a, b, c] (its `device.extras`),
     *  once the record is cached; absent off the X2. */
    emitters?: number[];
  }>;
  buttons?: Record<string, number[]>;
  commands?: Record<string, Record<string, string>>;
  activity_favorites?: Record<
    string,
    Array<{ button_id: number; command_id: number; device_id: number; label?: string }>
  >;
  activity_macros?: Record<
    string,
    Array<{ command_id: number; name?: string; label?: string }>
  >;
}

export interface CacheContentsResponse {
  enabled: boolean;
  hubs: CacheHubState[];
}

export interface ControlPanelLogLine {
  ts?: string;
  time?: string;
  timestamp?: string;
  level?: string;
  message?: string;
  msg?: string;
  line?: string;
  logger?: string;
  entry_id?: string;
}

export interface LogsResponse {
  lines: ControlPanelLogLine[];
}

/** One configured Wifi Event slot (`sofabaton_x1s/wifi_event/list`): one
 *  hub record, one action. Long press is a property of the button binding,
 *  never of the event (docs/internal/wifi-events-single-record-plan.md). */
export interface WifiEvent {
  slot_index: number;
  name: string;
  action: Record<string, unknown>;
  /** The event's hub record: slot_index + 1. */
  command_id: number;
  /** The deployed hub device id, or null before the first deploy lands. */
  device_id: number | null;
  /** False for a staged slot whose deploy hasn't landed (needs sync). */
  deployed: boolean;
}

/** A Wifi Device's deploy state (command_sync/progress, and folded into each
 *  command_devices/list row). */
export interface WifiCommandSyncState {
  status: string;
  current_step: number;
  total_steps: number;
  /** Stable stage name the deploy pipeline reports; localized for display.
   *  Cleared (null) for the in-place planner's per-step writes, which carry
   *  a structured `step_kind` (+ the command's own label in `step_name`)
   *  instead, falling back to `message` for unknown kinds. */
  phase?: string | null;
  step_kind?: string | null;
  step_name?: string | null;
  message: string;
  /** Why the last sync failed (status "failed"); see localizeWifiSyncFailure. */
  error_code?: string | null;
  commands_hash: string;
  managed_command_hashes: string[];
  sync_needed: boolean;
  /** The desired delivery method differs from the deployed one and can be
   *  deployed now: the next sync replaces the device over the other
   *  transport (docs/internal/wifi-events-transport-plan.md §2). */
  transport_switch_pending?: boolean;
  /** What the deploy's test press found (set when a deploy ends). */
  delivery?: WifiDelivery | null;
}

/** Did a press from the hub reach Home Assistant? Written by the deploy's
 *  test press and by Test again; a real press marks it delivered. */
export interface WifiDelivery {
  /** `not_sent`: the test command could not be sent; delivery is untested. */
  status: "delivered" | "not_delivered" | "not_sent" | string;
  /** `http` (the listener) or `mqtt`. */
  transport?: string;
  /** What the hub calls: the listener's origin or a broker. */
  target?: string;
  hub_ip?: string;
  source_ip?: string;
  latency_s?: number | null;
  checked_at?: string;
  via?: "test" | "press" | string;
}

/** command_config/delivery: how presses of one Wifi Device reach Home
 *  Assistant. */
export interface WifiDeliveryInfo {
  device_key: string;
  /** The deployed transport; null before the first deploy, and for a
   *  device that needs a Sync before anything can arrive. */
  transport: string | null;
  /** The deployed destination. */
  target: string;
  hub_ip: string;
  delivery: WifiDelivery | null;
}

/** hub_mqtt/status: both ends of an X2's MQTT broker link and what the
 *  broker setup form prefills. Never a password. */
export interface HubMqttLinkState {
  available: boolean;
  /** null: unknown (this Home Assistant cannot say). */
  ha_connected: boolean | null;
  ha_broker: { host: string; port: number; tls: boolean } | null;
  /** null: the hub did not answer (another model, an older firmware). */
  hub_connected: boolean | null;
  /** The broker's IPv4 as the hub must reach it ("" when there is none). */
  suggested_host: string;
  suggested_port: number;
  ha_username: string;
  ha_login_available: boolean;
}

export interface WifiDeviceSummary extends WifiCommandSyncState {
  device_key: string;
  device_name: string;
  configured_slot_count: number;
  deployed_device_id?: number | null;
  commands?: Array<Record<string, unknown>>;
  power_on_command_id?: number | null;
  power_off_command_id?: number | null;
  requested_transport?: string;
  deployed_transport?: string | null;
  /** 2 on the one-record-per-command model, 1 on the 10-slot layout. */
  model?: number;
  /** A 10-slot device the user can upgrade (redesign plan D3). */
  upgrade_available?: boolean;
  /** A 10-slot device: what its upgrade would do, from the store alone
   *  (the dialog reads the hub for the real preview). */
  upgrade_preview?: Record<string, unknown> | null;
  /** An upgraded device: its commands in display order. */
  wifi_commands?: Array<Record<string, unknown>>;
  /** An upgraded device's model: power ids, capacity. */
  wifi?: Record<string, unknown>;
}

export interface WifiDevicesListResponse {
  devices?: WifiDeviceSummary[];
  max_devices?: number;
  mqtt_available?: boolean;
}

export interface WifiCommandConfigResponse {
  /** 2: an upgraded device, whose commands are `wifi_commands`. */
  model?: number;
  wifi?: Record<string, unknown>;
  wifi_commands?: unknown[];
  commands?: unknown[];
  power_on_command_id?: number | null;
  power_off_command_id?: number | null;
  requested_transport?: string;
  deployed_transport?: string | null;
}

export interface HubEventActionsResponse {
  actions?: Record<string, unknown>;
  activity_actions?: Record<string, unknown>;
}

/** One of the X2's Matter buttons, as Home Assistant's Matter integration
 *  reports it: the hub's own name for it and the press types it declares. */
export interface MatterEventButton {
  button: number;
  name: string | null;
  entity_id: string;
  event_types: string[];
}

/** The Matter section of the Events subtab (matter-events-plan D5). */
export interface MatterEventsResponse {
  available: boolean;
  reason?: string | null;
  device?: { id: string; name: string } | null;
  candidates?: Array<{ id: string; name: string }>;
  buttons?: MatterEventButton[];
  actions?: Record<string, Record<string, unknown>>;
}

export interface WifiEventsListResponse {
  events: WifiEvent[];
  /** True when the record's staged config differs from the deployed hash —
   *  the Sync press must run the events-record deploy as phase 1 (W7). */
  record_needs_sync?: boolean;
  /** The deployed events-device id, or null before the first deploy ever
   *  (refs use the placeholder id 0 until the Sync flow rewrites them). */
  device_id?: number | null;
  /** The record's slot count. A deploy from before the single-record model
   *  also holds a long record per event at `command_id + slot_count`; the
   *  Sync that retires those moves their references onto the event. */
  slot_count?: number;
  /** 2: one record per event; 1: the 25-slot layout, which the user can
   *  upgrade (`upgrade_available`). `capacity` is how many events fit. */
  model?: number;
  capacity?: number;
  upgrade_available?: boolean;
  /** Delivery method of the events device: the desired one, the one on the
   *  hub (null before the first deploy), whether a switch waits for the next
   *  sync, and whether MQTT can be offered for this hub at all. */
  requested_transport?: string | null;
  deployed_transport?: string | null;
  transport_switch_pending?: boolean;
  mqtt_available?: boolean;
  /** The events device's last delivery check. */
  delivery?: WifiDelivery | null;
}

export interface WifiEventCreateResponse extends WifiEventsListResponse {
  event: {
    slot_index: number;
    name: string;
    command_id: number;
    device_id: number | null;
  };
}

/**
 * Structural view of a virtual-device command blob (wifi_ip, wifi_roku,
 * wifi_hue, wifi_sonos). Populated by the hub when the device class is
 * decodable and the decoder's round-trip verifier passes; null otherwise.
 *
 * The Fetch Blob view uses this as the "Descriptor" mode for these
 * classes, the same way the existing toggle works for X2 descriptive
 * IR payloads (which surface as `parsed_blob`). For the structural
 * classes the rendered descriptor text already lives in `parsed_blob`
 * — this field exposes the raw structured fields for editor surfaces
 * downstream.
 */
export interface BlobFetchDecodedBlock {
  class: string;
  trailer_hex: string;
  fields: Record<string, unknown>;
}

export interface BlobFetchCommandResult {
  command_label?: string | null;
  device_id: number;
  command_id?: number | null;
  device_class?: string | null;
  /** The record's code type (0x1D / 0x1E for RF); null when the command list is not cached. */
  library_type?: number | null;
  blob_kind?: string | null;
  command_blob?: string | null;
  parsed_blob?: string | null;
  decoded?: BlobFetchDecodedBlock | null;
  replay_tail_checksum?: number | null;
  command_checksum?: number | null;
}

export interface BlobFetchResponse {
  device_id: number;
  requested_command_id?: number | null;
  total_commands?: number | null;
  received_command_count?: number | null;
  complete?: boolean;
  commands: BlobFetchCommandResult[];
}

export interface BlobPlayResponse {
  ok: boolean;
}

/** The RF bands a hub learns and sends on (MHz). */
export type RfBand = 433 | 315;

/** Foreign IR code formats the backend can render to the canonical signal. */
export type IrPayloadForeignFormat = "uc_hex";

/**
 * `ir_payload/convert`: a foreign code (Unfolded Circle HEX) rendered by the
 * backend's protocol library into timings + carrier, plus both hex
 * projections so the payload editor never re-derives them locally.
 */
export interface IrPayloadConvertResponse {
  format: IrPayloadForeignFormat;
  timings_us: number[];
  carrier_hz: number;
  pronto_hex: string;
  sofabaton_hex: string;
  protocol: number;
  protocol_name: string;
  bits: number;
  repeat: number;
}

// ── Payload-editor learn mode (IR9) ─────────────────────────────────────
/** One entry of the emitter intercept ring (`ir_emissions/subscribe`). */
export interface IrEmissionRecord {
  label: string;
  command_repr?: string;
  carrier_hz?: number;
  timing_count?: number;
  payload_hex: string;
  when: string;
  count: number;
}
export interface IrEmissionsEvent {
  emissions: IrEmissionRecord[];
}
export interface IrEmitterConsumerEntity {
  entity_id: string;
  name: string;
}
/** A config entry that references the hub's infrared emitter entity. */
export interface IrEmitterConsumer {
  entry_id: string;
  domain: string;
  title: string;
  entities: IrEmitterConsumerEntity[];
}
export interface IrEmitterConsumersResponse {
  available: boolean;
  emitter_entity_id: string | null;
  consumers: IrEmitterConsumer[];
}
/** One paired remote or repeater an X2 device's IR can be routed to. */
export interface IrEmitterPairedRow {
  kind: "remote" | "repeater";
  number: number;
  name: string;
  online: boolean;
  port_cable: boolean | null;
}
/** `ir_emitters/status`: the paired remotes and repeaters (null before the
 *  first read) and when they were read (epoch seconds). */
export interface IrEmitterStatusResponse {
  available: boolean;
  paired: IrEmitterPairedRow[] | null;
  read_at: number | null;
}
/** Events of one hub learn window (`ir_learn/subscribe`): `listening`, then one terminal state. */
export type IrLearnState =
  | "listening"
  | "learned"
  | "timed_out"
  | "interrupted"
  | "cancelled"
  | "refused"
  | "error";
export interface IrLearnEvent {
  state: IrLearnState;
  error_code?: string;
  payload_hex?: string | null;
  carrier_hz?: number;
  duration_count?: number;
  /** RF windows: the band the code was learned on and its code type. */
  band?: number;
  code_type?: number;
  timeout_s?: number;
  interrupted_by?: string;
  /** Diagnostic fallback for old backends; cards must render `error_code`, not this text. */
  message?: string;
}

export interface BackupBundleDeviceBlock {
  device_id: number;
  name?: string | null;
  brand?: string | null;
  device_class?: string | null;
  device_class_code?: number | null;
  entity_type?: string | null;
  // Byte 6 of the wire device record. The hub uses this as the display
  // order in the app / on the physical remote (within a list of devices
  // and within the activity-device list). Lower value sorts first.
  sort?: number | null;
  // Dotted-decimal IPv4 address stored in the device head's tail slot.
  // Populated for the network-IP device classes (wifi_hue / wifi_roku /
  // wifi_sonos rely on this for Host headers and replay addressing);
  // null / empty for non-network devices. wifi_ip carries its IP inside
  // each command blob instead, not here.
  ip_address?: string | null;
  // Automatic-power / idle-behavior mode byte (the hub's 0x0242 reply).
  // One byte encodes the whole "Power On/Off Setup" + "Idle Behavior"
  // story. Lives in its own hub query, captured/restored separately from
  // the device record. Absent on backups that predate idle-behavior
  // capture; the editor then shows the mode as unknown.
  idle_behavior?: number | null;
  // The device record's tail byte. A different value from idle_behavior
  // (it sits at 1 on real hubs) and never stands in for it.
  power_mode?: number | null;
  // The icon id (record byte 5, the app's numbering for the hub line) and
  // the X2 palette id (tail byte 22, 0 = none picked). The sync writes both
  // with the name in one record write.
  icon?: number | null;
  color_id?: number | null;
  // The X2's IR emitter routing, the three bytes after the record's 0xFC
  // marker (null / absent off the X2 or without the block). The IR pill
  // edits b and c; a (single-button RF) is carried, never changed.
  extras?: { a: number; b: number; c: number } | null;
}

export interface BackupBundleDevicePayload {
  kind?: string | null;
  complete?: boolean;
  device?: BackupBundleDeviceBlock | null;
  commands?: BackupBundleCommandRow[] | null;
  button_bindings?: BackupBundleButtonBinding[] | null;
  // The device's own macros (incl. its power-on/off at button 198/199).
  // Steps carry no device_id — they play this device's own commands.
  macros?: BackupBundleMacroRow[] | null;
  // The device's input list (TV inputs etc.), in the hub's order. Activity
  // power-on macros select an input by its 1-based position in `entries`
  // via a 0xC5 step (never by input_index).
  input_record?: BackupBundleInputRecord | null;
  // The order the remote lists the device's commands in: `msg_hex` holds
  // (command_id, position) byte pairs. Absent or empty = id order. A sync
  // writes an edited table as one step (deviceCommandOrder /
  // reorderBundleDeviceCommands in backup-state.ts).
  key_sort?: BackupBundleKeySort | null;
}

export interface BackupBundleKeySort {
  device_id?: number | null;
  msg_hex?: string | null;
}

export interface BackupBundleInputEntry {
  command_id?: number | null;
  // Synthetic command code; restore falls back to 0x4E20 + command_id.
  fid?: number | null;
  // The entry's own ordinal byte (X1S/X2). Opaque: NOT its position (the
  // vendor app keeps it when other inputs are removed); round-trips only.
  input_index?: number | null;
  ordinal?: number | null;
  name?: string | null;
  label?: string | null;
}

export interface BackupBundleInputRecord {
  entries?: BackupBundleInputEntry[] | null;
  // control_keys / favorites / flags / state_byte are preserved opaquely.
  [key: string]: unknown;
}

// A physical-button binding. At the device level a binding plays one of
// the device's own commands (no `device_id`; long-press is same-device).
// At the activity level it targets a command on some source device, so it
// carries `device_id` (and `long_press_device_id` for the long press).
export interface BackupBundleButtonBinding {
  button_id?: number | null;
  button_name?: string | null;
  device_id?: number | null;
  command_id?: number | null;
  command_name?: string | null;
  long_press_device_id?: number | null;
  long_press_command_id?: number | null;
}

export interface BackupBundleCommandRow {
  command_id?: number | null;
  name?: string | null;
  restore_data?: Record<string, unknown> | null;
}

export interface BackupBundleFavoriteSlot {
  button_id?: number | null;
  device_id?: number | null;
  command_id?: number | null;
  name?: string | null;
}

export interface BackupBundleMacroStep {
  device_id?: number | null;
  command_id?: number | null;
  button_code?: number | null;
  duration?: number | null;
  delay?: number | null;
}

export interface BackupBundleMacroRow {
  button_id?: number | null;
  name?: string | null;
  steps?: BackupBundleMacroStep[] | null;
}

export interface BackupBundleActivityPayload {
  kind?: string | null;
  complete?: boolean;
  device?: BackupBundleDeviceBlock | null;
  referenced_source_device_ids?: number[] | null;
  favorite_slots?: BackupBundleFavoriteSlot[] | null;
  macros?: BackupBundleMacroRow[] | null;
  button_bindings?: BackupBundleButtonBinding[] | null;
  /** Quick-access display order: hub ids (favorite fav_ids / macro key ids,
   * one shared namespace) in family-0x61 slot order. An advisory ordering
   * hint, never an identity — a reorder rewrites this slot table WITHOUT
   * renumbering button_ids. Absent on older bundles → button_id order. */
  favorites_order?: number[] | null;
}

export interface BackupBundlePayload {
  kind: string;
  schema_version: number;
  captured_at?: string | null;
  complete?: boolean | null;
  /** "full_backup" (payload-bearing, restorable) or "structural" (blob-free
   * cache bundle, never restorable). Absent on legacy files == full_backup. */
  payload_profile?: string | null;
  hub?: {
    entry_id?: string | null;
    name?: string | null;
    version?: string | null;
  } | null;
  devices: BackupBundleDevicePayload[];
  activities: BackupBundleActivityPayload[];
  /** Commands missing restorable data. IDs and names may still be present. Absent when nothing is missing. */
  missing_commands?: BackupMissingCommand[] | null;
}

export interface BackupMissingCommand {
  device_id?: number | null;
  device_name?: string | null;
  command_id?: number | null;
  name?: string | null;
}

export const BACKUP_BUNDLE_SCHEMA_VERSION = 5;

export interface BackupOperationStartResponse {
  operation_id: string;
}

export interface BackupRestoreResult {
  status: string;
  failed_at?: [string, number | null] | null;
  device_id_map?: Record<string, number> | null;
  restored_devices?: Array<Record<string, unknown>> | null;
  restored_activities?: Array<Record<string, unknown>> | null;
}

export interface BackupProgressEvent {
  operation_id: string;
  kind: string;
  entry_id: string;
  status: string;
  phase?: string | null;
  /** Sync write walks: the plan step's stable kind (localized by the card)
   *  plus its parameters — the targeted device id (entity sync) or the
   *  user's own command label (Wifi in-place sync). */
  step_kind?: string | null;
  step_device_id?: number | null;
  step_name?: string | null;
  mode?: string | null;
  message?: string | null;
  completed_steps?: number | null;
  total_steps?: number | null;
  current_device_id?: number | null;
  current_activity_id?: number | null;
  // Activity-sync surfaces the failed plan step here (string kind + target);
  // distinct from BackupRestoreResult.failed_at (a [phase, index] tuple).
  failed_at?: string | null;
  filename?: string | null;
  backup?: BackupBundlePayload | null;
  /** backup/state sends these instead of the bundle itself. */
  has_backup?: boolean | null;
  backup_summary?: {
    devices: number;
    activities: number;
    missing_commands?: BackupMissingCommand[] | null;
  } | null;
  backup_downloaded?: boolean | null;
  backup_expired?: boolean | null;
  result?: BackupRestoreResult | null;
  error?: string | null;
}

export interface BackupOperationStateResponse {
  backup_export?: BackupProgressEvent | null;
  backup_restore?: BackupProgressEvent | null;
  activity_sync?: BackupProgressEvent | null;
  device_sync?: BackupProgressEvent | null;
  active_operation?: BackupProgressEvent | null;
}

export interface RuntimeCompletionNotice {
  tone: "success" | "error";
  label: string;
}

export interface WifiPressEvent {
  entryId: string;
  deviceId: number | null;
  deviceName: string | null;
  commandIndex: number | null;
  commandLabel: string;
  /** `hold`: a repeat the hub sends while a button stays down (HTTP). */
  pressType: "short" | "long" | "hold";
  timestamp: number;
  receivedAt: number;
}

/** One clickable row in a Hub-tab drawer (favorite / macro / assigned
 *  button inside an activity, or a device command). `targetId` is the hub
 *  entity the command is sent to (device id for favorites and device
 *  commands, activity id for macros and assigned buttons) and `commandId`
 *  the key code sent to it — the same pair `remote.send_command` takes as
 *  `device` / `command`. `contextLabel` names the activity/device the
 *  drawer belongs to, for notifications and the dock pulse tooltip. */
export interface HubClickItem {
  kind: "favorite" | "macro" | "button" | "command";
  label: string;
  contextLabel: string;
  targetId: number;
  commandId: number;
}

/** Local marker that a Hub-tab click just sent a command, driving the same
 *  dock sweep animation as an incoming Wifi press. */
export interface CommandSendFlash {
  entryId: string;
  contextLabel: string;
  commandLabel: string;
  receivedAt: number;
}

/** A hub-level event firing (activity transition or redundant OFF press),
 *  pushed live to drive the row glow in the Events tab. An
 *  `activity_change` frame carries the full transition so one event can
 *  light every affected row (global rows + per-activity start/stop). */
export interface HubEventFireEvent {
  entryId: string;
  type: "activity_change" | "redundant_off" | "matter";
  fromActivityId: number | null;
  toActivityId: number | null;
  /** A Matter press: the hub's button number and Home Assistant's event type. */
  matterButton?: number | null;
  matterEventType?: string | null;
  timestamp: number;
  receivedAt: number;
}

export interface ControlPanelSnapshot {
  hass: HassLike | null;
  state: ControlPanelStateResponse | null;
  contents: CacheContentsResponse | null;
  toolsFrontendVersionLoaded: string;
  toolsFrontendVersionExpected: string | null;
  toolsFrontendVersionMismatch: boolean;
  loading: boolean;
  loadError: string | null;
  backendUnavailable: boolean;
  selectedHubEntryId: string | null;
  selectedTab: TabId;
  selectedCacheSection: SectionId;
  selectedBackupSection: BackupSectionId;
  selectedWifiSection: WifiSectionId;
  selectedSettingsSection: SettingsSectionId;
  openEntity: string | null;
  // Long-running/busy UI state is keyed by hub entry_id so an operation on
  // one hub never surfaces in the dock (or locks the UI) while another hub
  // is selected. Key presence = busy; the value is the display label
  // (refresh entries use null for a label-less section refresh).
  refreshBusyByHub: Record<string, string | null>;
  externalHubCommandByHub: Record<string, string>;
  runtimeCompletionNoticeByHub: Record<string, RuntimeCompletionNotice>;
  pendingSettingKey: PendingSettingKey | null;
  pendingActionKey: HubAction | null;
  logsLines: ControlPanelLogLine[];
  logsError: string | null;
  logsLoading: boolean;
  logsLoadedEntryId: string | null;
  logsSubscribedEntryId: string | null;
  logsStickToBottom: boolean;
  logsScrollBehavior: ScrollBehavior;
  pendingScrollEntityKey: string | null;
  lastWifiPress: WifiPressEvent | null;
  wifiPressSubscribedEntryId: string | null;
  lastCommandSend: CommandSendFlash | null;
  lastHubEvent: HubEventFireEvent | null;
  hubEventsSubscribedEntryId: string | null;
}

// ── Harmony import (plan H5) ───────────────────────────────────────────

export interface HarmonyUploadResponse {
  session_id: string;
  filename: string;
  devices: number;
}

export interface HarmonyCommandReport {
  harmony_name: string;
  outcome: string;
  command_id?: number;
  name?: string;
}

export interface HarmonyInputReport {
  harmony_name: string;
  outcome: string;
  name?: string;
  command?: string;
  dropped?: string[];
}

export interface HarmonyDeviceReport {
  harmony_name: string;
  /** imported | needs | skipped */
  outcome: string;
  reason: string;
  name?: string;
  source_device_id?: number;
  commands?: HarmonyCommandReport[];
  power?: { style?: string; imported?: boolean; reason?: string; from?: string };
  inputs?: HarmonyInputReport[];
  /** A Roku's or Sonos's address. */
  ip?: string;
  keys?: Record<string, string>;
  notes?: string[];
}

/** A Roku's or Sonos's address the user supplies. */
export interface HarmonyNeed {
  id: string;
  /** device_ip */
  kind: string;
  device: string;
  device_class: string;
  usn?: string;
  /** Set when the backup names the unit, so "Find on network" can look it up. */
  ssdp_target?: string;
}

export interface HarmonyAccount {
  hub_version: string;
  summary: {
    devices_imported: number;
    devices_needing_answers: number;
    devices_skipped: number;
    commands_imported: number;
    commands_not_imported: number;
  };
  devices: HarmonyDeviceReport[];
  needs: HarmonyNeed[];
}

export interface HarmonyConvertResponse {
  filename: string;
  hub_version: string;
  bundle: BackupBundlePayload;
  account: HarmonyAccount;
  /** Diagnostic counts and model information, without user labels, codes or addresses. */
  report: Record<string, unknown>;
}

export interface HarmonyDiscoverResponse {
  target_id: string;
  match: string | null;
}

export interface HarmonyAnswer {
  ip: string;
}

/** What the Harmony import panel needs from its host (the HA card or the server panel). */
export interface HarmonyImportBackend {
  upload(file: File): Promise<HarmonyUploadResponse>;
  convert(sessionId: string, answers: Record<string, HarmonyAnswer>): Promise<HarmonyConvertResponse>;
  discover(sessionId: string, targetId: string): Promise<HarmonyDiscoverResponse>;
  forget(sessionId: string): Promise<void>;
}
