import { html, svg } from "lit";
import type {
  CacheHubState,
  ControlPanelHubState,
  ControlPanelLogLine,
  ControlPanelSnapshot,
  HassLike,
  HubClickAction,
  ListenerPorts,
  SidebarPanelMode,
  TabId,
} from "../ha-context";
import { TOOLS_CARD_STRINGS } from "../../strings";
import { localizeBackendOperationLabel, localizeBackendProgress } from "./backend-state-localization";

export function selectedHub(snapshot: ControlPanelSnapshot): ControlPanelHubState | null {
  const hubs = snapshot.state?.hubs ?? [];
  return hubs.find((hub) => hub.entry_id === snapshot.selectedHubEntryId) ?? hubs[0] ?? null;
}

/**
 * Device classes the Hub tab "Add device" dialog can create on a hub line,
 * in display order. Mirrors SUPPORTED_CREATE_CLASSES_BY_HUB in
 * lib/device_class_profiles.py (the WS handler enforces the same table);
 * Roku / Hue / Sonos are supported on every line, generic Wifi HTTP needs
 * X1S or X2, MQTT is X2-only. Bluetooth and RF are deliberately absent.
 */
export function creatableDeviceClasses(hubVersion: string | null | undefined): string[] {
  switch (String(hubVersion ?? "")) {
    case "X1":
      return ["ir", "wifi_roku", "wifi_hue", "wifi_sonos"];
    case "X1S":
      return ["ir", "wifi_roku", "wifi_hue", "wifi_sonos", "wifi_ip"];
    case "X2":
      return ["ir", "wifi_roku", "wifi_hue", "wifi_sonos", "wifi_ip", "wifi_mqtt"];
    default:
      return [];
  }
}

export function selectedHubCache(snapshot: ControlPanelSnapshot): CacheHubState | null {
  const hubs = snapshot.contents?.hubs ?? [];
  return hubs.find((hub) => hub.entry_id === snapshot.selectedHubEntryId) ?? hubs[0] ?? null;
}

export function persistentCacheEnabled(snapshot: ControlPanelSnapshot): boolean {
  return !!snapshot.state?.persistent_cache_enabled;
}

export function sidebarPanelMode(snapshot: ControlPanelSnapshot): SidebarPanelMode {
  const mode = snapshot.state?.sidebar_panel;
  return mode === "all" || mode === "admin" || mode === "links" ? mode : "off";
}

export function sidebarPanelTitle(snapshot: ControlPanelSnapshot): string {
  const title = String(snapshot.state?.sidebar_panel_title ?? "").trim();
  return title || TOOLS_CARD_STRINGS.sidebarPanel.title;
}

export function hubClickAction(snapshot: ControlPanelSnapshot): HubClickAction {
  const action = snapshot.state?.hub_click_action;
  return action === "send" || action === "copy" ? action : "none";
}

/** The integration's own defaults, for a state without them. */
export const DEFAULT_LISTENER_PORTS: ListenerPorts = {
  hub_listen_base: 8200,
  proxy_udp_port: 8102,
  roku_listen_port: 8060,
};

/** The listener ports every hub shares, or null when the backend does not
 *  report them (the Settings tab then has no ports line). */
export function listenerPorts(snapshot: ControlPanelSnapshot): ListenerPorts | null {
  return snapshot.state?.listener_ports ?? null;
}

export function listenerPortDefaults(snapshot: ControlPanelSnapshot): ListenerPorts {
  return snapshot.state?.listener_port_defaults ?? DEFAULT_LISTENER_PORTS;
}

export function sortById<T extends { id?: number; button_id?: number }>(items: T[] = []): T[] {
  return [...items].sort(
    (left, right) => Number(left?.id ?? left?.button_id ?? 0) - Number(right?.id ?? right?.button_id ?? 0),
  );
}

// Follow the hub's stored display order (the record's sort byte) when
// present. A sort of 0 means "never ordered" — those rows keep the legacy
// id order and land after explicitly ordered rows (so a freshly created
// entry appears at the end of an ordered list).
function sortByHubOrder<T extends { id?: number; sort?: number }>(items: T[] = []): T[] {
  const bySort = (value?: number) =>
    Number(value ?? 0) > 0 ? Number(value) : Number.POSITIVE_INFINITY;
  return [...items].sort(
    (left, right) =>
      bySort(left?.sort) - bySort(right?.sort)
      || Number(left?.id ?? 0) - Number(right?.id ?? 0),
  );
}

export function hubActivities(hub: CacheHubState | null) {
  return sortByHubOrder(hub?.activities ?? []);
}

export function hubDevices(hub: CacheHubState | null) {
  return sortByHubOrder(hub?.devices_list ?? []);
}

export function deviceClassIcon(deviceClass?: string | null) {
  switch (String(deviceClass || "").trim().toLowerCase()) {
    case "ir":
      return "mdi:remote";
    case "bluetooth":
      return "mdi:bluetooth";
    case "wifi_roku":
    case "wifi_hue":
    case "wifi_mqtt":
    case "wifi_ip":
    case "wifi_sonos":
      return "mdi:wifi";
    default:
      return "mdi:radio-tower";
  }
}

export function activityFavorites(hub: CacheHubState | null, activityId: number) {
  const rows = hub?.activity_favorites?.[String(activityId)] ?? [];
  return sortById(rows);
}

export function activityMacros(hub: CacheHubState | null, activityId: number) {
  return hub?.activity_macros?.[String(activityId)] ?? [];
}

export function activityButtons(hub: CacheHubState | null, activityId: number) {
  return (hub?.buttons?.[String(activityId)] ?? []).map(Number);
}

export function deviceCommands(hub: CacheHubState | null, deviceId: number) {
  const commands = hub?.commands?.[String(deviceId)] ?? {};
  return Object.entries(commands)
    .map(([id, label]) => ({ id: Number(id), label: String(label || TOOLS_CARD_STRINGS.common.commandFallback(id)) }))
    .sort((left, right) => left.label.localeCompare(right.label));
}

export function buttonName(buttonId: number) {
  return TOOLS_CARD_STRINGS.buttonNames[buttonId] ?? TOOLS_CARD_STRINGS.common.buttonFallback(buttonId);
}

export function isBackendUnavailableError(error: unknown, hass: HassLike | null): boolean {
  if (hass && (hass as { connected?: boolean }).connected === false) return true;
  if (!error) return false;
  const candidate = error as Record<string, unknown>;
  const code = String(
    candidate.code ?? (candidate.error as Record<string, unknown> | undefined)?.code ?? "",
  ).toLowerCase();
  // not_found is one hub the backend cannot resolve (a reloading entry), not
  // a missing integration: it must not blank the whole card (CR-X2-8).
  if (code === "unknown_command" || code === "connection_lost" || code === "disconnected") {
    return true;
  }
  const message = String(
    candidate.message
      ?? (candidate.error as Record<string, unknown> | undefined)?.message
      ?? (error instanceof Error ? error.message : ""),
  );
  if (/unknown[_\s-]?command/i.test(message)) return true;
  if (/connection.*(lost|closed)|disconnected|websocket.*closed/i.test(message)) return true;
  return false;
}

export function formatError(error: unknown): string {
  if (!error) return TOOLS_CARD_STRINGS.common.unknownError;
  if (typeof error === "string") return error;
  if (error instanceof Error && error.message.trim()) return error.message;
  const candidateError = error as Record<string, unknown>;
  const candidates = [
    candidateError.message,
    (candidateError.error as Record<string, unknown> | undefined)?.message,
    (candidateError.body as Record<string, unknown> | undefined)?.message,
    candidateError.error,
    candidateError.code,
    candidateError.statusText,
    candidateError.type,
  ];
  for (const candidate of candidates) {
    if (typeof candidate === "string" && candidate.trim()) return candidate;
  }
  return TOOLS_CARD_STRINGS.common.unknownErrorWithLogs;
}

export function formatLogEntry(entry: ControlPanelLogLine) {
  const rawLine = String(entry.line ?? entry.message ?? entry.msg ?? "");
  const level = String(entry.level ?? "log").toLowerCase();
  const levelToken = level.toUpperCase();

  const formattedMatch = rawLine.match(
    /^(\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(?:,\d+|\.\d+)?)\s+(\S+)\s+([A-Z]+):\s*([\s\S]*)$/,
  );

  const rawTime = String(formattedMatch?.[1] ?? entry.timestamp ?? entry.time ?? entry.ts ?? "").trim();
  let message = formattedMatch?.[4] ?? String(entry.message ?? entry.msg ?? rawLine);

  const entryId = String(entry.entry_id ?? "").trim();
  if (entryId) {
    message = message.replace(new RegExp(`\\[${escapeRegExp(entryId)}\\]`, "g"), "");
  }

  message = message
    .replace(new RegExp(`^${escapeRegExp(levelToken)}:?\\s*`, "i"), "")
    .replace(/\s{2,}/g, " ")
    .trim();

  return {
    time: rawTime,
    level,
    message,
    prefix: levelToken,
    lineText: `${rawTime ? `${rawTime} ` : ""}${message}`.trim(),
  };
}

function escapeRegExp(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function remoteEntities(hass: HassLike | null): string[] {
  return Object.keys(hass?.states ?? {}).filter((id) => id.startsWith("remote."));
}

export function entityForHub(hass: HassLike | null, hub: { entry_id: string } | null): string | null {
  if (!hub) return null;
  return (
    remoteEntities(hass).find((id) => hass?.states?.[id]?.attributes?.entry_id === hub.entry_id) ?? null
  );
}

export function remoteAttrsForHub(hass: HassLike | null, hub: { entry_id: string } | null) {
  const entityId = entityForHub(hass, hub);
  return (entityId ? hass?.states?.[entityId]?.attributes : undefined) ?? {};
}

export function remoteAvailableForHub(hass: HassLike | null, hub: { entry_id: string } | null) {
  const entityId = entityForHub(hass, hub);
  const stateObject = entityId ? hass?.states?.[entityId] : null;
  const state = String(stateObject?.state ?? "").toLowerCase();
  return !!state && state !== "unavailable" && state !== "unknown";
}

/**
 * The hub line ("X1" / "X1S" / "X2") for a hub, upper-cased. The remote
 * entity's `hub_version` attribute is authoritative; the state row's
 * `version` (banner model) is the fallback. Same resolution the Wifi
 * Commands tab uses.
 */
export function hubLineFor(hass: HassLike | null, hub: ControlPanelHubState | null): string {
  const attrs = remoteAttrsForHub(hass, hub);
  return String(attrs.hub_version || hub?.version || "").trim().toUpperCase();
}

export function proxyClientConnected(hass: HassLike | null, hub: ControlPanelHubState | null) {
  const attrs = remoteAttrsForHub(hass, hub);
  if (typeof attrs.proxy_client_connected === "boolean") return attrs.proxy_client_connected;
  return !!hub?.proxy_client_connected;
}

/**
 * The backend's hub_connected decides; the remote entity is only a fast path
 * (its state changes before the next control-panel poll). A remote entity
 * the user disabled is gone from hass.states and must not gate the card
 * (CR-X2-2).
 */
export function hubConnected(hass: HassLike | null, hub: ControlPanelHubState | null) {
  return remoteAvailableForHub(hass, hub) || proxyClientConnected(hass, hub) || !!hub?.hub_connected;
}

/** Firmware below the supported floor: write surfaces are blocked because
 *  the hub ACKs writes and silently drops them. Backend-computed. */
export function firmwareUnsupported(hub: ControlPanelHubState | null) {
  return !!hub?.firmware_unsupported;
}

/** Firmware below the recommended floor (nag only, nothing is blocked). */
export function firmwareOutdated(hub: ControlPanelHubState | null) {
  return !!hub?.firmware_outdated || firmwareUnsupported(hub);
}

export function canRunHubActions(hass: HassLike | null, hub: ControlPanelHubState | null) {
  return remoteAvailableForHub(hass, hub) || !!hub?.actions?.can_sync_remote;
}

export type CardGateState =
  | { kind: "version_mismatch" }
  | { kind: "backend_unavailable" }
  | { kind: "hub_unavailable" }
  | { kind: "pass" };

export type RuntimeState =
  | {
      kind: "app_connected";
      label: string;
      detail?: string | null;
    }
  | {
      kind: "operation_running";
      operation: "backup_export" | "backup_restore" | "cache_refresh" | "entity_sync" | "wifi_deploy" | "hub_write";
      label: string;
      detail: string;
      progress: {
        current: number | null;
        total: number | null;
        percent: number | null;
        indeterminate: boolean;
      };
    }
  | {
      kind: "completion";
      tone: "success" | "error";
      label: string;
      detail?: string | null;
    }
  | {
      kind: "notice";
      label: string;
      detail?: string | null;
    };

export type TabAvailabilityState =
  | { kind: "available" }
  | { kind: "blocked"; title: string; message: string };

export function resolveCardGateState(snapshot: ControlPanelSnapshot): CardGateState {
  if (snapshot.toolsFrontendVersionMismatch) return { kind: "version_mismatch" };
  if (snapshot.backendUnavailable) return { kind: "backend_unavailable" };
  const hub = selectedHub(snapshot);
  if (hub && !hubConnected(snapshot.hass, hub)) return { kind: "hub_unavailable" };
  return { kind: "pass" };
}

/** True when a catalog/cache refresh is running for the given hub. */
export function hubRefreshBusy(snapshot: ControlPanelSnapshot, entryId: string | null | undefined): boolean {
  return !!entryId && entryId in snapshot.refreshBusyByHub;
}

/** Active refresh label for the given hub (null while a label-less section refresh runs or when idle). */
export function hubActiveRefreshLabel(snapshot: ControlPanelSnapshot, entryId: string | null | undefined): string | null {
  return entryId ? snapshot.refreshBusyByHub[entryId] ?? null : null;
}

/** Busy label of an externally-driven hub command (backup, wifi deploy, ...) for the given hub. */
export function hubExternalCommandLabel(snapshot: ControlPanelSnapshot, entryId: string | null | undefined): string | null {
  return entryId ? snapshot.externalHubCommandByHub[entryId] ?? null : null;
}

export function resolveRuntimeState(snapshot: ControlPanelSnapshot): RuntimeState | null {
  const hub = selectedHub(snapshot);
  const entryId = hub?.entry_id ?? null;
  const completionNotice = entryId ? snapshot.runtimeCompletionNoticeByHub[entryId] : undefined;
  const hubRuntime = hub?.runtime_state;
  // A running operation outranks a lingering completion notice: chained
  // flows (the Wifi Events deploy followed by the activity sync) otherwise
  // spend the notice's TTL masking the second operation's narration.
  if (completionNotice && hubRuntime?.kind !== "operation_running") {
    return {
      kind: "completion",
      tone: completionNotice.tone,
      label: completionNotice.label,
      detail: null,
    };
  }

  if (hubRuntime?.kind === "operation_running") {
    const operation = hubRuntime.operation === "backup_restore"
      ? "backup_restore"
      : hubRuntime.operation === "backup_export"
        ? "backup_export"
        : hubRuntime.operation === "cache_refresh"
          ? "cache_refresh"
          : hubRuntime.operation === "entity_sync"
            ? "entity_sync"
            : hubRuntime.operation === "hub_write"
              ? "hub_write"
              : "wifi_deploy";
    const total = Number(hubRuntime.total_steps || 0);
    const current = Number(hubRuntime.current_step || 0);
    const percent = total > 0
      ? Math.max(0, Math.min(100, Math.round((Math.max(0, current) / total) * 100)))
      : null;
    return {
      kind: "operation_running",
      operation,
      label: localizeBackendOperationLabel(hubRuntime.operation),
      // Same localizer the in-panel progress views use, so the dock narrates
      // the phase ("Restoring device 8...") instead of only counting steps.
      // It falls back to the step counter, then to "Working...", whenever the
      // backend has no phase to report. `runtime_state` calls the free-text
      // line `detail` while progress events call it `message`; map it across
      // so the Wifi in-place stages (labelled after the user's own commands,
      // hence phase-less) reach that fallback here too.
      detail: localizeBackendProgress(
        { ...hubRuntime, message: hubRuntime.detail },
        operation,
      ),
      progress: {
        current: Number.isFinite(current) ? current : null,
        total: Number.isFinite(total) && total > 0 ? total : null,
        percent,
        indeterminate: !total || total <= 0,
      },
    };
  }
  if (hubRuntime?.kind === "app_connected") {
    return {
      kind: "app_connected",
      label: TOOLS_CARD_STRINGS.availability.appConnectedOnlyLogs,
      detail: null,
    };
  }

  if (hub && proxyClientConnected(snapshot.hass, hub)) {
    return {
      kind: "app_connected",
      label: TOOLS_CARD_STRINGS.availability.appConnectedOnlyLogs,
      detail: null,
    };
  }

  const externalLabel = hubExternalCommandLabel(snapshot, entryId);
  if (externalLabel !== null) {
    return {
      kind: "notice",
      label: externalLabel || TOOLS_CARD_STRINGS.availability.hubCommandInProgress,
      detail: null,
    };
  }

  if (hubRefreshBusy(snapshot, entryId)) {
    return {
      kind: "notice",
      label: TOOLS_CARD_STRINGS.availability.refreshingCache,
      detail: null,
    };
  }

  return null;
}

export function resolveTabAvailability(snapshot: ControlPanelSnapshot, tabId: TabId): TabAvailabilityState {
  const gateState = resolveCardGateState(snapshot);
  if (gateState.kind !== "pass") {
    return {
      kind: "blocked",
      title: gateState.kind === "hub_unavailable"
        ? TOOLS_CARD_STRINGS.hubUnavailable.title
        : TOOLS_CARD_STRINGS.availability.unavailable,
      message:
        gateState.kind === "version_mismatch"
          ? TOOLS_CARD_STRINGS.availability.refreshDashboard
          : gateState.kind === "backend_unavailable"
            ? TOOLS_CARD_STRINGS.backend.unavailableCopy
            : TOOLS_CARD_STRINGS.hubUnavailable.copy,
    };
  }

  if (tabId === "logs" || tabId === "settings" || tabId === "cache") {
    return { kind: "available" };
  }

  const hub = selectedHub(snapshot);
  // Checked before app-connected: the firmware block persists until the
  // user updates the hub, so it must not be masked by a transient state.
  if (hub && firmwareUnsupported(hub)) {
    const title = tabId === "wifi_commands"
      ? TOOLS_CARD_STRINGS.availability.automationUnavailable
      : TOOLS_CARD_STRINGS.availability.backupUnavailable;
    return {
      kind: "blocked",
      title,
      message: TOOLS_CARD_STRINGS.availability.blockedByFirmware(
        hub.firmware_version ?? "?",
        hub.firmware_min_supported ?? "?",
      ),
    };
  }
  if (hub && proxyClientConnected(snapshot.hass, hub)) {
    const title = tabId === "wifi_commands"
      ? TOOLS_CARD_STRINGS.availability.automationUnavailable
      : TOOLS_CARD_STRINGS.availability.backupUnavailable;
    const message = tabId === "wifi_commands"
      ? TOOLS_CARD_STRINGS.availability.automationBlockedByProxy
      : TOOLS_CARD_STRINGS.availability.backupBlockedByProxy;
    return { kind: "blocked", title, message };
  }

  return { kind: "available" };
}

/** Where a hub's cache stands. The generation counts changes within one
 *  epoch (a hub object's lifetime: an HA restart or entry reload starts a
 *  new one at 0); a newer epoch outranks any generation of an older one. */
export interface CacheVersion {
  epoch: number;
  generation: number;
}

export function cacheVersionOf(
  row: { cache_epoch?: number; cache_generation?: number } | null | undefined,
): CacheVersion | null {
  const generation = Number(row?.cache_generation);
  if (!row || row.cache_generation == null || !Number.isFinite(generation)) return null;
  const epoch = Number(row.cache_epoch);
  return { epoch: Number.isFinite(epoch) ? epoch : 0, generation };
}

export function compareCacheVersion(a: CacheVersion, b: CacheVersion): number {
  return a.epoch !== b.epoch ? a.epoch - b.epoch : a.generation - b.generation;
}

/** "epoch:generation" of the cache rows the card holds for a hub, "" when
 *  unknown. Changes each time those rows are reloaded at a new version:
 *  what open editors watch to follow the cache. */
export function loadedCacheVersionKey(snapshot: ControlPanelSnapshot, entryId: string | null | undefined): string {
  const row = (snapshot.contents?.hubs ?? []).find((hub) => hub.entry_id === entryId);
  const version = cacheVersionOf(row);
  return version ? `${version.epoch}:${version.generation}` : "";
}

/** What the Wifi Commands tab follows: the command-config store's revision,
 *  the cache rows it reads, and the Wifi Device being deployed (none:
 *  empty), which also says when a deploy started elsewhere begins or ends. */
export function wifiChangeKey(
  snapshot: ControlPanelSnapshot,
  hub: ControlPanelHubState | null | undefined,
): string {
  const runtime = hub?.runtime_state;
  const deploying = runtime?.kind === "operation_running" && runtime.operation === "wifi_deploy"
    ? String(runtime.device_key ?? "")
    : "";
  return `${snapshot.state?.config_revision ?? ""}|${loadedCacheVersionKey(snapshot, hub?.entry_id)}|${deploying}`;
}

export function connectionFingerprint(hass: HassLike | null) {
  return remoteEntities(hass)
    .sort()
    .map((id) => {
      const state = String(hass?.states?.[id]?.state ?? "");
      const attrs = hass?.states?.[id]?.attributes ?? {};
      return `${id};${attrs.entry_id ?? ""};${state};${attrs.proxy_client_connected ? "1" : "0"}`;
    })
    .join("||");
}

export function hubIcon(kind: "hero" | "activities" | "devices" | "ip" | "version", classes = "") {
  const className = classes ? ` ${classes}` : "";
  if (kind === "hero") {
    return svg`<svg class=${className.trim()} xmlns="http://www.w3.org/2000/svg" viewBox="0 0 421.04 173.01" aria-hidden="true" fill="currentColor">
      <path d="M87.39,45.33c0,21.03,50.51,44.46,123,44.46s123-23.43,123-44.46S282.87.87,210.39.87s-123,23.43-123,44.46Z"></path>
      <path d="M25.79,116h367c11.44,0,18.11-2.01,23.05-6.95,6.19-6.19,6.93-17.18,1.79-26.73l-28.97-54.94C375.65,4.75,344.58,0,320.79,0h-22.52c2.26.78,4.48,1.59,6.62,2.43,27.41,10.85,42.5,26.08,42.5,42.9s-15.09,32.05-42.5,42.9c-25.35,10.04-58.92,15.56-94.5,15.56s-69.15-5.53-94.5-15.56c-27.41-10.85-42.5-26.08-42.5-42.9S88.48,13.28,115.89,2.43c2.14-.85,4.36-1.65,6.62-2.43h-19.72c-23.82,0-54.95,4.77-67.92,27.47L1.18,85.93c-2.61,7.76-.85,15.91,4.88,22.46,5.4,6.3,13.71,7.61,19.73,7.61Z"></path>
      <path d="M25.79,130c-7.42,0-14.04-1.44-19.67-4.22,5.85,12.19,14.63,22.79,26.26,31.66,9.25,7.11,24.67,15.57,45.76,15.57h264c14.9,0,28.65-4.5,42.02-13.76,12.95-9.01,22.84-19.89,29.61-32.48-6.92,2.72-14.25,3.23-20.98,3.23H25.79Z"></path>
    </svg>`;
  }
  const icon = {
    activities: "mdi:play-circle-outline",
    devices: "mdi:audio-video",
    ip: "mdi:router-wireless",
    version: "mdi:cog-outline",
  }[kind];
  return html`<ha-icon class=${className.trim()} icon=${icon}></ha-icon>`;
}
