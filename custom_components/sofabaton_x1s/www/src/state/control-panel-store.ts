import type {
  BackupProgressEvent,
  BackupSectionId,
  CacheContentsResponse,
  CacheHubState,
  ControlPanelRuntimeState,
  ControlPanelSnapshot,
  HassLike,
  HubStatePush,
  HubAction,
  HubClickAction,
  SidebarPanelMode,
  HubClickItem,
  HubEventFireEvent,
  ListenerPortKey,
  ListenerPorts,
  RefreshKind,
  RuntimeCompletionNotice,
  SectionId,
  SettingKey,
  SettingsSectionId,
  TabId,
  WifiPressEvent,
  WifiSectionId,
} from "../shared/ha-context";
import { ControlPanelApi, type CreateAppearance } from "../shared/api/control-panel-api";
import {
  cacheVersionOf,
  compareCacheVersion,
  connectionFingerprint,
  entityForHub,
  formatError,
  hubClickAction,
  sidebarPanelMode,
  isBackendUnavailableError,
  persistentCacheEnabled,
  proxyClientConnected,
  remoteAvailableForHub,
  selectedHub,
} from "../shared/utils/control-panel-selectors";
import { buildHubClickNotification } from "../shared/utils/hub-click-notification";
import { backendErrorCode, localizeBackendError, localizeWifiSyncFailure } from "../shared/utils/backend-state-localization";
import { TOOLS_CARD_STRINGS } from "../strings";

const BACKEND_RETRY_MIN_MS = 2000;
const BACKEND_RETRY_MAX_MS = 10000;

// A refresh-all whose operation never shows up in the polled state (it ended
// before the first poll saw it, and its event was lost) settles after this.
const REFRESH_ALL_UNSEEN_MS = 30_000;

// A hub's cache rows are reloaded once its generation moves past the one they
// were read at: a burst of changes is coalesced, but a steady stream (a sync
// writing for a minute) still shows up at least this often.
const CONTENTS_RELOAD_DEBOUNCE_MS = 250;
const CONTENTS_RELOAD_MAX_WAIT_MS = 1500;

// While the hub-state push is live the state poll is only a safety net
// (and the way other hubs' generations come in).
const RUNTIME_POLL_PUSHED_MS = 10_000;

const VIEW_STATE_STORAGE_KEY = "sofabaton_x1s:tools_card:view_state:v1";
const VALID_TABS = new Set<TabId>(["settings", "wifi_commands", "backup", "cache", "logs"]);

/** How a listener ports change ended, for the Settings tab's ports dialog. */
export type ListenerPortsOutcome =
  | { kind: "saved" }
  | { kind: "in_use"; inUse: Partial<Record<ListenerPortKey, number | null>> }
  | { kind: "error"; code: string | null };

/** activeRefreshLabel sentinel for the whole-hub "Refresh all" operation. */
export const REFRESH_ALL_KEY = "__refresh_all__";
const VALID_CACHE_SECTIONS = new Set<SectionId>(["activities", "devices"]);
const VALID_BACKUP_SECTIONS = new Set<BackupSectionId>(["make", "edit", "restore"]);
const VALID_WIFI_SECTIONS = new Set<WifiSectionId>(["wifi", "hub_events"]);
const VALID_SETTINGS_SECTIONS = new Set<SettingsSectionId>(["hub", "global"]);

interface PersistedViewState {
  selectedHubEntryId?: string | null;
  selectedTab?: TabId;
  selectedCacheSection?: SectionId;
  selectedBackupSection?: BackupSectionId;
  selectedWifiSection?: WifiSectionId;
  selectedSettingsSection?: SettingsSectionId;
  openSection?: SectionId | null;
  openBackupSection?: BackupSectionId;
}

interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

function viewStateStorage(): StorageLike | null {
  try {
    if (typeof window !== "undefined" && window.localStorage) return window.localStorage;
  } catch (_error) {
    // Ignore storage access failures.
  }
  return null;
}

function readPersistedViewState(): PersistedViewState {
  const storage = viewStateStorage();
  if (!storage) return {};
  try {
    const parsed = JSON.parse(storage.getItem(VIEW_STATE_STORAGE_KEY) || "{}") as PersistedViewState;
    const selectedHubEntryId = String(parsed?.selectedHubEntryId ?? "").trim() || null;
    const selectedTab = VALID_TABS.has(parsed?.selectedTab as TabId) ? parsed.selectedTab : undefined;
    const selectedCacheSection = VALID_CACHE_SECTIONS.has(parsed?.selectedCacheSection as SectionId)
      ? (parsed.selectedCacheSection as SectionId)
      : VALID_CACHE_SECTIONS.has(parsed?.openSection as SectionId)
        ? (parsed.openSection as SectionId)
        : "activities";
    const selectedBackupSection = VALID_BACKUP_SECTIONS.has(parsed?.selectedBackupSection as BackupSectionId)
      ? (parsed.selectedBackupSection as BackupSectionId)
      : VALID_BACKUP_SECTIONS.has(parsed?.openBackupSection as BackupSectionId)
        ? (parsed.openBackupSection as BackupSectionId)
        : "make";
    const selectedWifiSection = VALID_WIFI_SECTIONS.has(parsed?.selectedWifiSection as WifiSectionId)
      ? (parsed.selectedWifiSection as WifiSectionId)
      : "wifi";
    const selectedSettingsSection = VALID_SETTINGS_SECTIONS.has(parsed?.selectedSettingsSection as SettingsSectionId)
      ? (parsed.selectedSettingsSection as SettingsSectionId)
      : "hub";
    return {
      selectedHubEntryId,
      ...(selectedTab ? { selectedTab } : {}),
      selectedCacheSection,
      selectedBackupSection,
      selectedWifiSection,
      selectedSettingsSection,
    };
  } catch (_error) {
    return {};
  }
}

function normalizeLoadedFrontendVersion(value: unknown): string {
  const version = String(value ?? "").trim();
  return version || "dev";
}

function normalizeExpectedFrontendVersion(value: unknown): string | null {
  const version = String(value ?? "").trim();
  return version || null;
}

/** How the operation that was running in `previous` ended, as far as the
 *  backend reports it in `next`: a registry operation is matched by its id,
 *  a Wifi deploy by its device key. Null when the outcome is unknown (older
 *  backend, record already expired): then nothing is announced. */
export function terminalOutcome(
  previous: ControlPanelRuntimeState | null | undefined,
  next: ControlPanelRuntimeState | null | undefined,
): "success" | "failed" | null {
  if (!previous || previous.kind !== "operation_running" || !next) return null;
  if (previous.operation === "wifi_deploy") {
    const key = String(previous.device_key ?? "");
    return next.last_wifi_deploys?.[key] ?? null;
  }
  const last = next.last_operation;
  if (!last || !previous.operation_id || last.operation_id !== previous.operation_id) return null;
  return last.status === "success" || last.status === "failed" ? last.status : null;
}

const INITIAL_SNAPSHOT: ControlPanelSnapshot = {
  hass: null,
  state: null,
  contents: null,
  toolsFrontendVersionLoaded: "dev",
  toolsFrontendVersionExpected: null,
  toolsFrontendVersionMismatch: false,
  loading: false,
  loadError: null,
  backendUnavailable: false,
  selectedHubEntryId: null,
  selectedTab: "cache",
  selectedCacheSection: "activities",
  selectedBackupSection: "make",
  selectedWifiSection: "wifi",
  selectedSettingsSection: "hub",
  openEntity: null,
  refreshBusyByHub: {},
  externalHubCommandByHub: {},
  runtimeCompletionNoticeByHub: {},
  pendingSettingKey: null,
  pendingActionKey: null,
  logsLines: [],
  logsError: null,
  logsLoading: false,
  logsLoadedEntryId: null,
  logsSubscribedEntryId: null,
  logsStickToBottom: true,
  logsScrollBehavior: "auto",
  pendingScrollEntityKey: null,
  lastWifiPress: null,
  wifiPressSubscribedEntryId: null,
  lastCommandSend: null,
  lastHubEvent: null,
  hubEventsSubscribedEntryId: null,
};

interface ControlPanelStoreOptions {
  loadedFrontendVersion?: string;
}

export class ControlPanelStore {
  private _snapshot: ControlPanelSnapshot = { ...INITIAL_SNAPSHOT };
  private _loadingStatePromise: Promise<void> | null = null;
  private _pendingLiveStateRefresh: Promise<void> | null = null;
  private _isConnected = false;
  private _logsUnsub: (() => void) | null = null;
  private _logsLoadSeq = 0;
  private _logsSubscribeSeq = 0;
  private _lastConnectionFingerprint = "";
  private _backendRetryTimer: ReturnType<typeof setTimeout> | null = null;
  private _backendRetryDelay = BACKEND_RETRY_MIN_MS;
  private _backupOpUnsub: (() => void) | null = null;
  private _backupOpSubscribeSeq = 0;
  // Refresh-all runs waiting for their terminal event, per hub: settled from
  // the polled state when the operation vanishes without one (CR-F1-3).
  private _refreshAllWaits = new Map<string, {
    operationId: string;
    seenRunning: boolean;
    startedAt: number;
    settle: (failure: string | null | undefined) => void;
  }>();
  private _backupOpEntryId: string | null = null;
  private _backupOpId: string | null = null;
  private _runtimeStatePollTimer: ReturnType<typeof setTimeout> | null = null;
  private _runtimeCompletionTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private _wifiPressUnsub: (() => void) | null = null;
  private _wifiPressSubscribeSeq = 0;
  private _hubEventsUnsub: (() => void) | null = null;
  private _hubEventsSubscribeSeq = 0;
  private _hubStateUnsub: (() => void) | null = null;
  private _hubStateEntryId: string | null = null;
  private _hubStateSubscribeSeq = 0;
  // The newest cache version the backend reported per hub (push or poll):
  // only ever moves forward, so an older state response can't hide a change.
  private _reportedVersions = new Map<string, { epoch: number; generation: number }>();
  // Pending per-hub contents reloads (see _scheduleContentsReload).
  private _contentsReloads = new Map<string, {
    timer: ReturnType<typeof setTimeout> | null;
    firstAt: number;
    inflight: boolean;
    again: boolean;
    force: boolean;
  }>();
  // Hub to pre-select when the card was created from a hub-specific entity (via
  // the card picker). Applied once when the hub becomes available; the user can
  // freely switch hubs afterwards.
  private _preferredHubEntryId: string | null = null;
  private _preferredHubApplied = false;
  private readonly _loadedFrontendVersion: string;

  constructor(
    private readonly onChange: (snapshot: ControlPanelSnapshot) => void,
    options: ControlPanelStoreOptions = {},
  ) {
    this._loadedFrontendVersion = normalizeLoadedFrontendVersion(options.loadedFrontendVersion);
    this._snapshot = {
      ...INITIAL_SNAPSHOT,
      ...readPersistedViewState(),
      toolsFrontendVersionLoaded: this._loadedFrontendVersion,
    };
  }

  get snapshot() {
    return this._snapshot;
  }

  connected() {
    this._isConnected = true;
    if (this._snapshot.hass && !this._snapshot.state && !this._loadingStatePromise) {
      void this.loadState();
    } else if (this._snapshot.backendUnavailable) {
      this._scheduleBackendRetry();
    }
    void this._syncBackupOperationFeed();
    void this._syncWifiPressFeed();
    void this._syncHubEventsFeed();
    void this._syncHubStateFeed();
    this._scheduleRuntimeStatePoll();
    if (this._snapshot.selectedTab === "logs") {
      void this.syncLogsFeed();
    }
  }

  disconnected() {
    this._isConnected = false;
    this._snapshot = {
      ...this._snapshot,
      externalHubCommandByHub: {},
      runtimeCompletionNoticeByHub: {},
      lastWifiPress: null,
      lastCommandSend: null,
      lastHubEvent: null,
    };
    this._clearRuntimeStatePoll();
    this._clearRuntimeCompletionTimers();
    this._clearContentsReloads();
    this._clearBackendRetry();
    void this._teardownBackupOperationFeed();
    void this._teardownWifiPressFeed();
    void this._teardownHubEventsFeed();
    void this._teardownHubStateFeed();
    void this.unsubscribeLogs();
  }

  private _clearBackendRetry() {
    if (this._backendRetryTimer) {
      clearTimeout(this._backendRetryTimer);
      this._backendRetryTimer = null;
    }
    this._backendRetryDelay = BACKEND_RETRY_MIN_MS;
  }

  private _clearRuntimeCompletionTimers(entryId?: string) {
    if (entryId !== undefined) {
      const timer = this._runtimeCompletionTimers.get(entryId);
      if (timer) clearTimeout(timer);
      this._runtimeCompletionTimers.delete(entryId);
      return;
    }
    for (const timer of this._runtimeCompletionTimers.values()) clearTimeout(timer);
    this._runtimeCompletionTimers.clear();
  }

  private _clearRuntimeStatePoll() {
    if (this._runtimeStatePollTimer) {
      clearTimeout(this._runtimeStatePollTimer);
      this._runtimeStatePollTimer = null;
    }
  }

  private _scheduleRuntimeStatePoll() {
    this._clearRuntimeStatePoll();
    if (!this._isConnected) return;
    const hub = selectedHub(this._snapshot);
    const isRunning = hub?.runtime_state?.kind === "operation_running";
    const pushed = !!this._hubStateUnsub && !!hub && this._hubStateEntryId === hub.entry_id;
    const interval = pushed ? RUNTIME_POLL_PUSHED_MS : isRunning ? 1000 : 5000;
    this._runtimeStatePollTimer = setTimeout(() => {
      this._runtimeStatePollTimer = null;
      void this._refreshRuntimeState();
    }, interval);
  }

  private async _refreshRuntimeState() {
    if (!this._isConnected) return;
    try {
      await this.loadControlPanelState();
    } catch {
      this._scheduleRuntimeStatePoll();
      return;
    }
    this._scheduleRuntimeStatePoll();
  }

  private _scheduleBackendRetry() {
    if (!this._isConnected) return;
    if (this._backendRetryTimer) return;
    const delay = this._backendRetryDelay;
    this._backendRetryDelay = Math.min(BACKEND_RETRY_MAX_MS, Math.round(delay * 1.5));
    this._backendRetryTimer = setTimeout(() => {
      this._backendRetryTimer = null;
      if (!this._isConnected || !this._snapshot.backendUnavailable) return;
      void this.loadState({ silent: true });
    }, delay);
  }

  private _markBackendUnavailable() {
    const wasUnavailable = this._snapshot.backendUnavailable;
    this._snapshot = {
      ...this._snapshot,
      backendUnavailable: true,
      loadError: null,
      logsError: null,
    };
    if (!wasUnavailable) this._backendRetryDelay = BACKEND_RETRY_MIN_MS;
    this._scheduleBackendRetry();
  }

  private _clearBackendUnavailable() {
    if (!this._snapshot.backendUnavailable) return;
    this._snapshot = { ...this._snapshot, backendUnavailable: false };
    this._clearBackendRetry();
  }

  /** Cache freshness never comes from `hass`: the hub-state push (and the
   *  poll behind it) report each hub's generation. A remote entity's state
   *  or app-connection change still reloads the panel state, and renews the
   *  push subscription (an HA restart drops it). */
  setHass(hass: HassLike) {
    const previousHass = this._snapshot.hass;
    this._snapshot = { ...this._snapshot, hass };
    const nextConnectionFingerprint = connectionFingerprint(hass);

    if (!previousHass) {
      this._lastConnectionFingerprint = nextConnectionFingerprint;
      this.emit();
      return;
    }
    if (nextConnectionFingerprint === this._lastConnectionFingerprint) return;
    this._lastConnectionFingerprint = nextConnectionFingerprint;

    if (
      this._isConnected &&
      !this._snapshot.loading &&
      !this._loadingStatePromise &&
      !this._pendingLiveStateRefresh
    ) {
      this._pendingLiveStateRefresh = this.loadControlPanelState()
        .catch(() => undefined)
        .finally(() => {
          this._pendingLiveStateRefresh = null;
          if (this._isConnected) this.emit();
        });
    }
    if (this._isConnected) {
      void this._teardownHubStateFeed().then(() => this._syncHubStateFeed());
    }
    this.emit();
  }

  selectHub(entryId: string) {
    this._snapshot = {
      ...this._snapshot,
      selectedHubEntryId: entryId,
      openEntity: null,
      logsLoadedEntryId: null,
      logsLines: [],
      logsError: null,
      logsStickToBottom: true,
      logsScrollBehavior: "auto",
      lastWifiPress: null,
      lastCommandSend: null,
      lastHubEvent: null,
    };
    this.persistViewState();
    this.emit();
    void (async () => {
      await this._teardownBackupOperationFeed();
      await this._teardownWifiPressFeed();
      await this._teardownHubEventsFeed();
      await this._teardownHubStateFeed();
      await this.unsubscribeLogs();
      await this.loadControlPanelState();
      await this._syncBackupOperationFeed();
      await this._syncWifiPressFeed();
      await this._syncHubEventsFeed();
      await this._syncHubStateFeed();
      if (this._snapshot.selectedTab === "logs") await this.syncLogsFeed();
    })();
  }

  /**
   * Pre-select a hub by config-entry id (e.g. when the card was instantiated
   * from a hub-specific entity). Applied once when the hub is available; the
   * user can still switch hubs afterwards. Passing null clears the preference.
   */
  setPreferredHub(entryId: string | null) {
    const next = String(entryId ?? "").trim() || null;
    this._preferredHubEntryId = next;
    this._preferredHubApplied = false;
    if (!next) return;
    const hubs = this._snapshot.state?.hubs ?? [];
    if (hubs.some((hub) => hub.entry_id === next)) {
      this._preferredHubApplied = true;
      if (this._snapshot.selectedHubEntryId !== next) this.selectHub(next);
    }
  }

  selectTab(tabId: TabId) {
    this._snapshot = {
      ...this._snapshot,
      selectedTab: tabId,
      logsStickToBottom: tabId === "logs" ? true : this._snapshot.logsStickToBottom,
      logsScrollBehavior: tabId === "logs" ? "auto" : this._snapshot.logsScrollBehavior,
    };
    this.persistViewState();
    if (tabId === "logs") void this.syncLogsFeed();
    else void this.unsubscribeLogs();
    this.emit();
  }

  selectCacheSection(sectionId: SectionId) {
    if (this._snapshot.selectedCacheSection === sectionId && this._snapshot.openEntity === null) return;
    this._snapshot = {
      ...this._snapshot,
      selectedCacheSection: sectionId,
      openEntity: null,
    };
    this.persistViewState();
    this.emit();
  }

  setSelectedBackupSection(sectionId: BackupSectionId) {
    if (this._snapshot.selectedBackupSection === sectionId) return;
    this._snapshot = { ...this._snapshot, selectedBackupSection: sectionId };
    this.persistViewState();
    this.emit();
  }

  setSelectedWifiSection(sectionId: WifiSectionId) {
    if (this._snapshot.selectedWifiSection === sectionId) return;
    this._snapshot = { ...this._snapshot, selectedWifiSection: sectionId };
    this.persistViewState();
    this.emit();
  }

  setSelectedSettingsSection(sectionId: SettingsSectionId) {
    if (this._snapshot.selectedSettingsSection === sectionId) return;
    this._snapshot = { ...this._snapshot, selectedSettingsSection: sectionId };
    this.persistViewState();
    this.emit();
  }

  toggleEntity(key: string) {
    const opening = this._snapshot.openEntity !== key;
    this._snapshot = {
      ...this._snapshot,
      openEntity: opening ? key : null,
      pendingScrollEntityKey: opening ? key : null,
    };
    this.emit();
  }

  clearPendingScrollEntityKey() {
    if (!this._snapshot.pendingScrollEntityKey) return;
    this._snapshot = { ...this._snapshot, pendingScrollEntityKey: null };
  }

  /**
   * Busy state is stored per hub: callers whose operation may outlive the
   * current hub selection (tab subscriptions, async finallys) pass the
   * entry_id captured when the operation started so a late clear/set can
   * never touch another hub's state. Without an entry_id the currently
   * selected hub is used.
   */
  setExternalHubCommandBusy(busy: boolean, label: string | null = null, entryId?: string | null) {
    const key = String(entryId ?? selectedHub(this._snapshot)?.entry_id ?? "").trim();
    if (!key) return;
    const byHub = { ...this._snapshot.externalHubCommandByHub };
    if (busy) byHub[key] = String(label || "").trim() || TOOLS_CARD_STRINGS.backend.hubCommandInProgress;
    else delete byHub[key];
    this._snapshot = {
      ...this._snapshot,
      externalHubCommandByHub: byHub,
    };
    this.emit();
  }

  /** A dock notice: a success clears after 6 s, an error after 8 s (it
   *  often says what to do next). */
  showRuntimeCompletion(
    notice: RuntimeCompletionNotice | null,
    entryId?: string | null,
    ttlMs = notice?.tone === "error" ? 8000 : 6000,
  ) {
    const key = String(entryId ?? selectedHub(this._snapshot)?.entry_id ?? "").trim();
    if (!key) return;
    this._clearRuntimeCompletionTimers(key);
    const byHub = { ...this._snapshot.runtimeCompletionNoticeByHub };
    if (notice) byHub[key] = notice;
    else delete byHub[key];
    this._snapshot = {
      ...this._snapshot,
      runtimeCompletionNoticeByHub: byHub,
    };
    this.emit();
    if (!notice) return;
    this._runtimeCompletionTimers.set(key, setTimeout(() => {
      this._runtimeCompletionTimers.delete(key);
      if (!(key in this._snapshot.runtimeCompletionNoticeByHub)) return;
      const next = { ...this._snapshot.runtimeCompletionNoticeByHub };
      delete next[key];
      this._snapshot = {
        ...this._snapshot,
        runtimeCompletionNoticeByHub: next,
      };
      this.emit();
    }, ttlMs));
  }

  async loadState(options: { silent?: boolean } = {}) {
    if (this._loadingStatePromise) return this._loadingStatePromise;
    const silent = !!options.silent;
    if (!silent) {
      this._snapshot = { ...this._snapshot, loading: true, loadError: null };
      this.emit();
    }
    const api = this.api();
    this._loadingStatePromise = (async () => {
      try {
        const [state, contents] = await Promise.all([api.loadState(), api.loadCacheContents()]);
        this._snapshot = { ...this._snapshot, contents: this._mergeContents(contents) };
        this.applyControlPanelState(state);
        this.syncSelection();
        this._clearBackendUnavailable();
        await this._syncBackupOperationFeed();
        await this._syncWifiPressFeed();
        await this._syncHubEventsFeed();
        await this._syncHubStateFeed();
      } catch (error) {
        if (isBackendUnavailableError(error, this._snapshot.hass)) {
          this._markBackendUnavailable();
        } else {
          this._snapshot = { ...this._snapshot, loadError: formatError(error), backendUnavailable: false };
          this._clearBackendRetry();
        }
      } finally {
        this._loadingStatePromise = null;
        this._snapshot = { ...this._snapshot, loading: false };
        this.emit();
        if (this._snapshot.selectedTab === "logs") void this.syncLogsFeed();
      }
    })();
    return this._loadingStatePromise;
  }

  async loadControlPanelState() {
    try {
      const state = await this.api().loadState();
      this.applyControlPanelState(state);
      this.syncSelection();
      if (this._contentsMissingStateHubs()) {
        const contents = await this.api().loadCacheContents();
        this._snapshot = { ...this._snapshot, contents: this._mergeContents(contents) };
      }
      this._clearBackendUnavailable();
      await this._syncBackupOperationFeed();
      await this._syncWifiPressFeed();
      await this._syncHubEventsFeed();
      await this._syncHubStateFeed();
      this.emit();
    } catch (error) {
      if (isBackendUnavailableError(error, this._snapshot.hass)) {
        this._markBackendUnavailable();
        this.emit();
        return;
      }
      throw error;
    }
  }

  /**
   * True when the control-panel state lists hubs the cache-contents payload
   * doesn't cover yet. That happens when the card stays open across an HA
   * restart: a backend-retry load can succeed in the window where the WS API
   * is registered but the hub entries haven't finished setting up (both
   * payloads come back with an empty hub list), after which the state-only
   * refresh paths (runtime poll, connection changes, hub switches) heal
   * `state` but would leave `contents` empty, pinning the Hub/Backup tabs
   * on "No hubs found" until a manual card reload.
   */
  private _contentsMissingStateHubs(): boolean {
    if (!persistentCacheEnabled(this._snapshot)) return false;
    const stateHubs = this._snapshot.state?.hubs ?? [];
    if (!stateHubs.length) return false;
    const cached = new Set((this._snapshot.contents?.hubs ?? []).map((hub) => hub.entry_id));
    return stateHubs.some((hub) => !cached.has(hub.entry_id));
  }

  async loadCacheContents() {
    const contents = await this.api().loadCacheContents();
    this._snapshot = { ...this._snapshot, contents: this._mergeContents(contents) };
    this.emit();
  }

  /** Fold a contents response into the rows held, hub by hub: a hub's rows
   *  are only replaced by rows read at the same or a newer cache version, so
   *  a full load that raced a per-hub reload can't roll the hub back. */
  private _mergeContents(next: CacheContentsResponse): CacheContentsResponse {
    const current = this._snapshot.contents;
    if (!next?.enabled || !current?.enabled) return next;
    const held = new Map((current.hubs ?? []).map((hub) => [hub.entry_id, hub]));
    return {
      ...next,
      hubs: (next.hubs ?? []).map((hub) => {
        const mine = held.get(hub.entry_id);
        return mine && this._rowsNewer(mine, hub) ? mine : hub;
      }),
    };
  }

  private _rowsNewer(a: CacheHubState, b: CacheHubState): boolean {
    const va = cacheVersionOf(a);
    const vb = cacheVersionOf(b);
    return !!va && !!vb && compareCacheVersion(va, vb) > 0;
  }

  /** Record what the backend reports for each hub's cache, then reload the
   *  rows of every hub that fell behind. `force` also reloads that hub
   *  (an operation on it just ended: its last writes land with the end). */
  private _noteReportedVersions(force: string | null = null) {
    for (const hub of this._snapshot.state?.hubs ?? []) {
      const reported = cacheVersionOf(hub);
      if (!reported) continue;
      const known = this._reportedVersions.get(hub.entry_id);
      if (!known || compareCacheVersion(reported, known) > 0) this._reportedVersions.set(hub.entry_id, reported);
    }
    if (!this._snapshot.contents?.enabled) return;
    for (const hub of this._snapshot.state?.hubs ?? []) {
      if (hub.entry_id === force) this._scheduleContentsReload(hub.entry_id, true);
      else if (this._contentsBehind(hub.entry_id)) this._scheduleContentsReload(hub.entry_id);
    }
  }

  /** True when the rows held for the hub are older than the newest version
   *  the backend reported. A hub with no rows at all is left to the full
   *  load (_contentsMissingStateHubs). */
  private _contentsBehind(entryId: string): boolean {
    const reported = this._reportedVersions.get(entryId);
    if (!reported) return false;
    const row = (this._snapshot.contents?.hubs ?? []).find((hub) => hub.entry_id === entryId);
    if (!row) return false;
    const loaded = cacheVersionOf(row);
    return !loaded || compareCacheVersion(loaded, reported) < 0;
  }

  /** Reload one hub's rows soon: waits for a quiet moment (debounce), but
   *  never longer than the max wait while changes keep coming. */
  private _scheduleContentsReload(entryId: string, force = false) {
    if (!this._isConnected) return;
    let entry = this._contentsReloads.get(entryId);
    if (!entry) {
      entry = { timer: null, firstAt: Date.now(), inflight: false, again: false, force: false };
      this._contentsReloads.set(entryId, entry);
    }
    entry.force = entry.force || force;
    if (entry.inflight) {
      entry.again = true;
      return;
    }
    if (entry.timer) clearTimeout(entry.timer);
    const waited = Date.now() - entry.firstAt;
    const delay = Math.max(0, Math.min(CONTENTS_RELOAD_DEBOUNCE_MS, CONTENTS_RELOAD_MAX_WAIT_MS - waited));
    entry.timer = setTimeout(() => void this._reloadHubContents(entryId), delay);
  }

  private async _reloadHubContents(entryId: string) {
    const entry = this._contentsReloads.get(entryId);
    if (!entry) return;
    entry.timer = null;
    if (!entry.force && !this._contentsBehind(entryId)) {
      // A full load caught up meanwhile.
      this._contentsReloads.delete(entryId);
      return;
    }
    entry.inflight = true;
    entry.again = false;
    entry.force = false;
    let failed = false;
    try {
      const response = await this.api().loadCacheContents(entryId);
      if (this._contentsReloads.get(entryId) === entry) this._applyHubContents(entryId, response);
    } catch {
      // The next report (push or poll) tries again.
      failed = true;
    } finally {
      entry.inflight = false;
      if (this._contentsReloads.get(entryId) === entry) {
        this._contentsReloads.delete(entryId);
        if (!failed && (entry.again || this._contentsBehind(entryId))) {
          this._scheduleContentsReload(entryId, entry.force);
        }
      }
    }
  }

  private _applyHubContents(entryId: string, response: CacheContentsResponse) {
    if (!response?.enabled) {
      // The cache was switched off meanwhile.
      this._snapshot = { ...this._snapshot, contents: response };
      this.emit();
      return;
    }
    const current = this._snapshot.contents;
    if (!current?.enabled) return;
    const incoming = (response.hubs ?? []).find((hub) => hub.entry_id === entryId) ?? null;
    const hubs = [...(current.hubs ?? [])];
    const index = hubs.findIndex((hub) => hub.entry_id === entryId);
    if (!incoming) {
      if (index < 0) return;
      hubs.splice(index, 1);
    } else if (index < 0) {
      hubs.push(incoming);
    } else {
      if (this._rowsNewer(hubs[index], incoming)) return;
      hubs[index] = incoming;
    }
    this._snapshot = { ...this._snapshot, contents: { ...current, hubs } };
    this.emit();
  }

  private _clearContentsReloads() {
    for (const entry of this._contentsReloads.values()) {
      if (entry.timer) clearTimeout(entry.timer);
    }
    this._contentsReloads.clear();
  }

  async setSetting(setting: SettingKey, enabled: boolean) {
    const hub = selectedHub(this._snapshot);
    if (!hub || this._snapshot.pendingSettingKey || this._snapshot.pendingActionKey) return;

    const previousPersistentCacheEnabled = persistentCacheEnabled(this._snapshot);
    this._snapshot = { ...this._snapshot, pendingSettingKey: setting };
    this.applyOptimisticSetting(setting, enabled);

    let cacheJustEnabled = false;
    try {
      await this.api().setSetting(hub.entry_id, setting, enabled);
      if (setting === "persistent_cache") {
        if (enabled) {
          await this.loadCacheContents();
          cacheJustEnabled = !previousPersistentCacheEnabled;
        } else {
          await this.loadControlPanelState();
        }
      } else {
        await this.loadControlPanelState();
      }
    } catch (error) {
      this.applyOptimisticSetting(
        setting,
        setting === "persistent_cache" ? previousPersistentCacheEnabled : !enabled,
      );
      this.showRuntimeCompletion({ tone: "error", label: formatError(error) }, hub.entry_id);
    } finally {
      this._snapshot = { ...this._snapshot, pendingSettingKey: null };
      this.emit();
    }

    // Switching the cache on stores nothing by itself: the Hub tab would
    // open on whatever the hub happened to hold in memory. Follow up with the
    // whole-hub refresh so the user lands on a complete, freshly fetched
    // catalog without having to find "Refresh all" first. Runs after the
    // toggle settles so the switch itself doesn't stay pending for the
    // duration; progress surfaces through the dock like a manual refresh.
    if (cacheJustEnabled) await this.refreshAllForHub();
  }

  /** Persist the global Hub-tab click behavior ("do nothing" / "send" /
   *  "copy"), with the same optimistic-update + rollback flow as the
   *  boolean setting toggles. */
  async setHubClickAction(value: HubClickAction) {
    const hub = selectedHub(this._snapshot);
    if (!hub || this._snapshot.pendingSettingKey || this._snapshot.pendingActionKey) return;

    const previous = hubClickAction(this._snapshot);
    if (previous === value) return;
    this._snapshot = { ...this._snapshot, pendingSettingKey: "hub_click_action" };
    this._applyOptimisticHubClickAction(value);

    try {
      await this.api().setHubClickAction(hub.entry_id, value);
      await this.loadControlPanelState();
    } catch (error) {
      this._applyOptimisticHubClickAction(previous);
      this.showRuntimeCompletion({ tone: "error", label: formatError(error) }, hub.entry_id);
    } finally {
      this._snapshot = { ...this._snapshot, pendingSettingKey: null };
      this.emit();
    }
  }

  /**
   * Change the listener ports every hub shares. Each hub whose listeners
   * move reconnects, so the backend refuses while any hub is busy. A port
   * another program holds comes back as `in_use` (nothing changed); the
   * dialog shows it on its field.
   */
  async setListenerPorts(ports: ListenerPorts): Promise<ListenerPortsOutcome> {
    if (this._snapshot.pendingSettingKey || this._snapshot.pendingActionKey) {
      return { kind: "error", code: "busy" };
    }
    const entryId = selectedHub(this._snapshot)?.entry_id ?? null;
    this._snapshot = { ...this._snapshot, pendingSettingKey: "listener_ports" };
    this.emit();
    try {
      const result = await this.api().setListenerPorts(ports);
      if (!result?.ok) return { kind: "in_use", inUse: result?.in_use ?? {} };
      if (this._snapshot.state && result.listener_ports) {
        this._snapshot = {
          ...this._snapshot,
          state: { ...this._snapshot.state, listener_ports: result.listener_ports },
        };
      }
      this.showRuntimeCompletion({ tone: "success", label: TOOLS_CARD_STRINGS.settings.portsSaved }, entryId);
      await this.loadControlPanelState();
      return { kind: "saved" };
    } catch (error) {
      return { kind: "error", code: backendErrorCode(error) };
    } finally {
      this._snapshot = { ...this._snapshot, pendingSettingKey: null };
      this.emit();
    }
  }

  /** Persist the global sidebar-panel mode ("off" / "all" / "admin"), same
   *  optimistic-update + rollback flow as the Hub-tab click behavior. */
  async setSidebarPanelMode(value: SidebarPanelMode) {
    const hub = selectedHub(this._snapshot);
    if (!hub || this._snapshot.pendingSettingKey || this._snapshot.pendingActionKey) return;

    const previous = sidebarPanelMode(this._snapshot);
    if (previous === value) return;
    this._snapshot = { ...this._snapshot, pendingSettingKey: "sidebar_panel" };
    this._applyOptimisticSidebarPanelMode(value);

    try {
      await this.api().setSidebarPanelMode(hub.entry_id, value);
      await this.loadControlPanelState();
    } catch (error) {
      this._applyOptimisticSidebarPanelMode(previous);
      this.showRuntimeCompletion({ tone: "error", label: formatError(error) }, hub.entry_id);
    } finally {
      this._snapshot = { ...this._snapshot, pendingSettingKey: null };
      this.emit();
    }
  }

  private _applyOptimisticSidebarPanelMode(value: SidebarPanelMode) {
    if (!this._snapshot.state) return;
    this._snapshot = {
      ...this._snapshot,
      state: { ...this._snapshot.state, sidebar_panel: value },
    };
  }

  /**
   * Rename the sidebar panel (global; "" restores the product name). The
   * backend re-registers a shown panel, so the sidebar follows at once.
   * Resolves with `null` on success (state reloaded, so the Settings tab
   * shows the new name) or a failure message for the rename dialog.
   */
  async renameSidebarPanel(title: string): Promise<string | null> {
    const hub = selectedHub(this._snapshot);
    if (!hub) return TOOLS_CARD_STRINGS.errors.noHubSelected;
    if (this._snapshot.pendingSettingKey || this._snapshot.pendingActionKey) {
      return TOOLS_CARD_STRINGS.errors.anotherOperation;
    }
    this._snapshot = { ...this._snapshot, pendingSettingKey: "sidebar_panel" };
    this.emit();
    try {
      const result = await this.api().setSidebarPanelTitle(hub.entry_id, title);
      if (this._snapshot.state) {
        this._snapshot = {
          ...this._snapshot,
          state: { ...this._snapshot.state, sidebar_panel_title: result?.title ?? title },
        };
      }
      await this.loadControlPanelState();
      return null;
    } catch (error) {
      return formatError(error);
    } finally {
      this._snapshot = { ...this._snapshot, pendingSettingKey: null };
      this.emit();
    }
  }

  private _applyOptimisticHubClickAction(value: HubClickAction) {
    if (!this._snapshot.state) return;
    this._snapshot = {
      ...this._snapshot,
      state: { ...this._snapshot.state, hub_click_action: value },
    };
  }

  /** "Send the command": req_activate the clicked Hub-tab row on the hub via
   *  the hub's remote entity, then pulse the bottom dock like an incoming
   *  Wifi press. Failures surface as a dock completion notice. */
  async sendHubClickCommand(item: HubClickItem) {
    const hub = selectedHub(this._snapshot);
    const hass = this._snapshot.hass;
    if (!hub || !hass?.callService) return;
    const entityId = entityForHub(hass, hub);
    if (proxyClientConnected(hass, hub)) {
      // The remote entity is unavailable while the app holds the hub, and
      // the service would send nothing (CR-F1-4).
      this.showRuntimeCompletion(
        { tone: "error", label: TOOLS_CARD_STRINGS.activities.appConnectedTitle },
        hub.entry_id,
      );
      return;
    }
    if (!entityId || !remoteAvailableForHub(hass, hub)) {
      this.showRuntimeCompletion(
        { tone: "error", label: TOOLS_CARD_STRINGS.hubClick.noRemoteEntity },
        hub.entry_id,
      );
      return;
    }
    try {
      // notifyOnError=false: the dock reports a failure, not HA's toast.
      await hass.callService("remote", "send_command", {
        entity_id: entityId,
        command: item.commandId,
        device: item.targetId,
      }, undefined, false);
      this._snapshot = {
        ...this._snapshot,
        lastCommandSend: {
          entryId: hub.entry_id,
          contextLabel: item.contextLabel,
          commandLabel: item.label,
          receivedAt: Date.now(),
        },
      };
      this.emit();
    } catch (error) {
      this.showRuntimeCompletion({ tone: "error", label: formatError(error) }, hub.entry_id);
    }
  }

  /** "Copy the command": drop a persistent notification in the sidebar with
   *  ready-to-paste Lovelace / action YAML for the clicked row — the same
   *  format the remote card's Key capture notification uses. */
  async copyHubClickCommand(item: HubClickItem) {
    const hub = selectedHub(this._snapshot);
    const hass = this._snapshot.hass;
    if (!hub || !hass?.callService) return;
    const entityId = entityForHub(hass, hub);
    if (!entityId) {
      this.showRuntimeCompletion(
        { tone: "error", label: TOOLS_CARD_STRINGS.hubClick.noRemoteEntity },
        hub.entry_id,
      );
      return;
    }
    try {
      await hass.callService(
        "persistent_notification",
        "create",
        buildHubClickNotification(entityId, item),
        undefined,
        false,
      );
      this.showRuntimeCompletion(
        { tone: "success", label: TOOLS_CARD_STRINGS.hubClick.copied(item.label) },
        hub.entry_id,
      );
    } catch (error) {
      this.showRuntimeCompletion({ tone: "error", label: formatError(error) }, hub.entry_id);
    }
  }

  async runAction(action: HubAction) {
    const hub = selectedHub(this._snapshot);
    if (!hub || this._snapshot.pendingSettingKey || this._snapshot.pendingActionKey) return;

    this._snapshot = { ...this._snapshot, pendingActionKey: action };
    try {
      await this.api().runAction(hub.entry_id, action);
      await this.loadControlPanelState();
    } catch (error) {
      this.showRuntimeCompletion({ tone: "error", label: formatError(error) }, hub.entry_id);
    } finally {
      this._snapshot = { ...this._snapshot, pendingActionKey: null };
      this.emit();
    }
  }

  private _setRefreshBusy(entryId: string, label: string | null) {
    this._snapshot = {
      ...this._snapshot,
      refreshBusyByHub: { ...this._snapshot.refreshBusyByHub, [entryId]: label },
    };
    this.emit();
  }

  private _clearRefreshBusy(entryId: string) {
    const byHub = { ...this._snapshot.refreshBusyByHub };
    delete byHub[entryId];
    this._snapshot = { ...this._snapshot, refreshBusyByHub: byHub };
    this.emit();
  }

  /**
   * Whole-hub structural cache refresh ("Refresh all" in the Hub tab).
   * Starts the backend cache_refresh operation and follows its progress;
   * running state and phase messages surface through the bottom dock
   * (hub.runtime_state), so the button itself only spins.
   *
   * Resolves with `null` on success or a failure message — the same one shown
   * in the dock — so embedded starters (the Activities tab's refresh button)
   * can react to the outcome.
   */
  async refreshAllForHub(): Promise<string | null> {
    if (this._isHubCommandBusy()) return TOOLS_CARD_STRINGS.errors.anotherOperation;
    const hub = selectedHub(this._snapshot);
    if (!hub) return TOOLS_CARD_STRINGS.errors.noHubSelected;
    this._setRefreshBusy(hub.entry_id, REFRESH_ALL_KEY);
    let unsubscribe: (() => void) | null = null;
    try {
      const start = await this.api().startCacheRefresh(hub.entry_id);
      // Pull runtime_state promptly so the dock picks up the running operation.
      void this.loadControlPanelState().catch(() => undefined);
      // undefined: the operation ended without a terminal event reaching us
      // (HA restarted under it); the outcome is unknown, so nothing is said.
      const failure = await new Promise<string | null | undefined>((resolve) => {
        this._refreshAllWaits.set(hub.entry_id, {
          operationId: String(start.operation_id || ""),
          seenRunning: false,
          startedAt: Date.now(),
          settle: resolve,
        });
        this.api()
          .subscribeBackupProgress(start.operation_id, (payload: BackupProgressEvent) => {
            if (payload.status === "success") resolve(null);
            else if (payload.status === "failed") {
          resolve(String(payload.error || payload.message || TOOLS_CARD_STRINGS.errors.cacheRefreshFailed));
            }
          })
          .then((unsub) => { unsubscribe = unsub; })
          .catch((error) => resolve(formatError(error)));
      });
      this._refreshAllWaits.delete(hub.entry_id);
      if (failure !== undefined) {
        this.showRuntimeCompletion(
          failure
            ? { tone: "error", label: failure }
            : { tone: "success", label: TOOLS_CARD_STRINGS.cacheRefresh.done },
          hub.entry_id,
        );
      }
      await this.loadState({ silent: true });
      return failure ?? null;
    } catch (error) {
      this._refreshAllWaits.delete(hub.entry_id);
      const failure = formatError(error);
      this.showRuntimeCompletion({ tone: "error", label: failure }, hub.entry_id);
      return failure;
    } finally {
      if (unsubscribe) {
        try { (unsubscribe as () => void)(); } catch { /* ignore */ }
      }
      this._clearRefreshBusy(hub.entry_id);
    }
  }

  /**
   * Immediate live write of the hub's own name. Resolves with `null` on
   * success (state reloaded, so the new name shows everywhere the hub is
   * named) or a localized failure message for the dialog.
   */
  async renameHub(name: string): Promise<string | null> {
    if (this._isHubCommandBusy()) return TOOLS_CARD_STRINGS.errors.anotherOperation;
    const hub = selectedHub(this._snapshot);
    if (!hub) return TOOLS_CARD_STRINGS.errors.noHubSelected;
    this.setExternalHubCommandBusy(true, TOOLS_CARD_STRINGS.settings.renamingHub, hub.entry_id);
    try {
      await this.api().renameHub(hub.entry_id, name);
    } catch (error) {
      return localizeBackendError(error, "hub_rename");
    } finally {
      this.setExternalHubCommandBusy(false, null, hub.entry_id);
    }
    await this.loadState({ silent: true });
    return null;
  }

  /**
   * Immediate live write of the hub's stored activity display order.
   * ``orderedIds`` is the full activity id list in the desired order.
   * Resolves with `null` on success or a failure message for the caller's UI.
   */
  async reorderActivities(orderedIds: number[]): Promise<string | null> {
    if (this._isHubCommandBusy()) return TOOLS_CARD_STRINGS.errors.anotherOperation;
    const hub = selectedHub(this._snapshot);
    if (!hub) return TOOLS_CARD_STRINGS.errors.noHubSelected;
    this.setExternalHubCommandBusy(true, TOOLS_CARD_STRINGS.cache.reorderingActivities, hub.entry_id);
    try {
      await this.api().reorderActivities(hub.entry_id, orderedIds.map((id) => Number(id)));
    } catch (error) {
      return localizeBackendError(error, "catalog_write");
    } finally {
      this.setExternalHubCommandBusy(false, null, hub.entry_id);
    }
    await this.loadState({ silent: true });
    return null;
  }

  /**
   * Immediate live write of the hub's stored device display order.
   * ``orderedIds`` is the full device id list in the desired order.
   * Resolves with `null` on success or a failure message for the caller's UI.
   */
  async reorderDevices(orderedIds: number[]): Promise<string | null> {
    if (this._isHubCommandBusy()) return TOOLS_CARD_STRINGS.errors.anotherOperation;
    const hub = selectedHub(this._snapshot);
    if (!hub) return TOOLS_CARD_STRINGS.errors.noHubSelected;
    this.setExternalHubCommandBusy(true, TOOLS_CARD_STRINGS.cache.reorderingDevices, hub.entry_id);
    try {
      await this.api().reorderDevices(hub.entry_id, orderedIds.map((id) => Number(id)));
    } catch (error) {
      return localizeBackendError(error, "catalog_write");
    } finally {
      this.setExternalHubCommandBusy(false, null, hub.entry_id);
    }
    await this.loadState({ silent: true });
    return null;
  }

  /**
   * Create a fresh, empty activity on the hub, then pull its cache entry so
   * the live editor can capture it right away. Resolves with the assigned
   * activity id or an error message.
   */
  async createActivity(name: string, appearance: CreateAppearance = {}): Promise<{ activityId: number } | { error: string }> {
    if (this._isHubCommandBusy()) return { error: TOOLS_CARD_STRINGS.errors.anotherOperation };
    const hub = selectedHub(this._snapshot);
    if (!hub) return { error: TOOLS_CARD_STRINGS.errors.noHubSelected };
    this.setExternalHubCommandBusy(true, TOOLS_CARD_STRINGS.cache.creatingActivity, hub.entry_id);
    let activityId = 0;
    try {
      const result = await this.api().createActivity(hub.entry_id, name, appearance);
      activityId = Number(result?.activity_id || 0);
      if (!activityId) return { error: TOOLS_CARD_STRINGS.errors.activityIdMissing };
    } catch (error) {
      return { error: localizeBackendError(error, "activity_create") };
    } finally {
      this.setExternalHubCommandBusy(false, null, hub.entry_id);
    }
    // Per-entity cache refresh: makes the new activity part of the
    // persistent/structural cache (and the visible list) before the caller
    // opens the editor on it. The editor's needs-refresh guard covers the
    // case where this refresh fails.
    await this.refreshForHub("activity", activityId, `act-${activityId}`);
    return { activityId };
  }

  /**
   * Create an empty device of `deviceClass` on the hub, then pull its cache
   * entry so the live editor can capture it right away. Resolves with the
   * assigned device id or a stable error code. Mirrors `createActivity`.
   */
  async createDevice(
    name: string,
    deviceClass: string,
    appearance: CreateAppearance = {},
  ): Promise<{ deviceId: number } | { errorCode: string }> {
    if (this._isHubCommandBusy()) return { errorCode: "another_operation" };
    const hub = selectedHub(this._snapshot);
    if (!hub) return { errorCode: "no_hub_selected" };
    this.setExternalHubCommandBusy(true, TOOLS_CARD_STRINGS.cache.creatingDevice, hub.entry_id);
    let deviceId = 0;
    try {
      const result = await this.api().createDevice(hub.entry_id, name, deviceClass, appearance);
      deviceId = Number(result?.device_id || 0);
      if (!deviceId) return { errorCode: "device_id_missing" };
    } catch (error) {
      return { errorCode: backendErrorCode(error) ?? "device_create_failed" };
    } finally {
      this.setExternalHubCommandBusy(false, null, hub.entry_id);
    }
    // Per-entity cache refresh: the new device becomes part of the
    // structural cache (and the visible list) before the editor opens on
    // it; its cache row carries the device_class the editor keys on.
    await this.refreshForHub("device", deviceId, `dev-${deviceId}`);
    return { deviceId };
  }

  /** Resolves false when the refresh failed; the failure is shown in the
   *  dock, never thrown (a create's follow-up refresh must not strand its
   *  dialog, CR-F1-2). */
  async refreshForHub(kind: RefreshKind, targetId: number, key: string): Promise<boolean> {
    if (this._isHubCommandBusy()) return false;
    const hub = selectedHub(this._snapshot);
    if (!hub) return false;
    this._setRefreshBusy(hub.entry_id, key);
    try {
      await this.api().refreshCacheEntry({
        hubEntryId: hub.entry_id,
        entityId: entityForHub(this._snapshot.hass, hub),
        kind,
        targetId,
      });
      await this.loadState({ silent: true });
      return true;
    } catch (error) {
      this.showRuntimeCompletion({ tone: "error", label: formatError(error) }, hub.entry_id);
      return false;
    } finally {
      // Scroll-to-entry only makes sense if the user is still on the hub
      // whose entry was refreshed.
      if (this._snapshot.selectedHubEntryId === hub.entry_id) {
        this._snapshot = { ...this._snapshot, pendingScrollEntityKey: key };
      }
      this._clearRefreshBusy(hub.entry_id);
    }
  }

  async syncLogsFeed() {
    const hub = selectedHub(this._snapshot);
    if (!this._isConnected || this._snapshot.selectedTab !== "logs" || !hub) {
      await this.unsubscribeLogs();
      return;
    }

    const entryId = hub.entry_id;
    if (this._snapshot.logsLoadedEntryId !== entryId && !this._snapshot.logsLoading) {
      this._snapshot = { ...this._snapshot, logsStickToBottom: true };
      this.emit();
      void this.loadHubLogs(entryId);
    }

    if (this._snapshot.logsSubscribedEntryId === entryId) return;

    await this.unsubscribeLogs();
    const subscribeSeq = ++this._logsSubscribeSeq;
    this._snapshot = { ...this._snapshot, logsSubscribedEntryId: entryId };
    this.emit();

    try {
      const unsubscribe = await this.api().subscribeLogs(entryId, (payload) => {
        if (subscribeSeq !== this._logsSubscribeSeq) return;
        if (this._snapshot.logsSubscribedEntryId !== entryId) return;
        this.handleHubLogMessage(entryId, payload);
      });
      if (subscribeSeq !== this._logsSubscribeSeq) {
        try { unsubscribe(); } catch { /* ignore */ }
        return;
      }
      this._logsUnsub = unsubscribe;
      await this.loadHubLogs(entryId, { preserveLines: true });
    } catch (error) {
      if (subscribeSeq !== this._logsSubscribeSeq) return;
      if (isBackendUnavailableError(error, this._snapshot.hass)) {
        this._snapshot = { ...this._snapshot, logsSubscribedEntryId: null };
        this._markBackendUnavailable();
        this.emit();
        return;
      }
      this._snapshot = {
        ...this._snapshot,
        logsError: formatError(error),
        logsSubscribedEntryId: null,
      };
      this.emit();
    }
  }

  onLogsScrolled(metrics: { top: number; clientHeight: number; scrollHeight: number }) {
    const maxScrollTop = Math.max(0, metrics.scrollHeight - metrics.clientHeight);
    this._snapshot = {
      ...this._snapshot,
      logsStickToBottom: maxScrollTop - metrics.top <= 8,
    };
  }

  private async loadHubLogs(entryId: string, options: { preserveLines?: boolean } = {}) {
    const seq = ++this._logsLoadSeq;
    this._snapshot = {
      ...this._snapshot,
      logsLoading: true,
      logsError: null,
      logsScrollBehavior: "auto",
      logsLines: options.preserveLines ? this._snapshot.logsLines : [],
    };
    this.emit();
    try {
      const result = await this.api().getLogs(entryId);
      if (seq !== this._logsLoadSeq) return;
      this._snapshot = {
        ...this._snapshot,
        logsLines: Array.isArray(result?.lines) ? result.lines : [],
        logsLoadedEntryId: entryId,
      };
    } catch (error) {
      if (seq !== this._logsLoadSeq) return;
      if (isBackendUnavailableError(error, this._snapshot.hass)) {
        this._snapshot = { ...this._snapshot, logsLoadedEntryId: entryId };
        this._markBackendUnavailable();
      } else {
        this._snapshot = {
          ...this._snapshot,
          logsError: formatError(error),
          logsLoadedEntryId: entryId,
        };
      }
    } finally {
      if (seq !== this._logsLoadSeq) return;
      this._snapshot = { ...this._snapshot, logsLoading: false };
      this.emit();
    }
  }

  private handleHubLogMessage(entryId: string, payload: unknown) {
    if (!this._isConnected || this._snapshot.selectedTab !== "logs") return;
    const message = payload as Record<string, unknown>;
    const line = {
      ts: String(message.ts ?? ""),
      time: String(message.time ?? ""),
      timestamp: String(message.timestamp ?? ""),
      level: String(message.level ?? "log"),
      message: String(message.message ?? message.msg ?? ""),
      msg: String(message.msg ?? ""),
      line: String(message.line ?? message.message ?? message.msg ?? ""),
      logger: String(message.logger ?? ""),
      entry_id: String(message.entry_id ?? ""),
    };
    this._snapshot = {
      ...this._snapshot,
      logsError: null,
      logsLoadedEntryId: entryId,
      logsLines: [...this._snapshot.logsLines, line].slice(-400),
    };
    this.emit();
  }

  private async unsubscribeLogs() {
    this._logsSubscribeSeq++;
    const unsub = this._logsUnsub;
    this._logsUnsub = null;
    this._snapshot = { ...this._snapshot, logsSubscribedEntryId: null };
    if (!unsub) return;
    try {
      await unsub();
    } catch {
      /* ignore — the backend may already be gone */
    }
  }

  /** Settle refresh-all waits whose operation left the polled state. */
  private _checkRefreshAllWaits() {
    for (const [entryId, wait] of this._refreshAllWaits) {
      const hub = (this._snapshot.state?.hubs ?? []).find((row) => row.entry_id === entryId);
      const active = hub?.active_backup_operation;
      const running = !!active
        && String(active.operation_id || "") === wait.operationId
        && ["pending", "running"].includes(String(active.status || ""));
      if (running) {
        wait.seenRunning = true;
      } else if (wait.seenRunning || Date.now() - wait.startedAt > REFRESH_ALL_UNSEEN_MS) {
        wait.settle(undefined);
      }
    }
  }

  private applyControlPanelState(state: ControlPanelSnapshot["state"]) {
    const previousHub = selectedHub(this._snapshot);
    const previousRuntime = previousHub?.runtime_state;
    const expectedVersion = normalizeExpectedFrontendVersion(state?.tools_frontend_version);
    this._snapshot = {
      ...this._snapshot,
      state,
      loadError: null,
      toolsFrontendVersionExpected: expectedVersion,
      toolsFrontendVersionMismatch:
        expectedVersion !== null && expectedVersion !== this._loadedFrontendVersion,
    };
    const nextHub = selectedHub(this._snapshot);
    const nextRuntime = nextHub?.runtime_state;
    // Plain hub work ("hub_write") locks the panel but has no outcome of
    // its own; it often trails a registry operation for a moment.
    const announced = (runtime: ControlPanelRuntimeState | null | undefined): boolean =>
      runtime?.kind === "operation_running" && runtime.operation !== "hub_write";
    if (
      previousRuntime
      && previousHub?.entry_id === nextHub?.entry_id
      && announced(previousRuntime)
      && !announced(nextRuntime)
      // Cache refreshes report their own completion (success or failure)
      // through refreshAllForHub's progress subscription, which knows the
      // real terminal status — the poll transition doesn't.
      && previousRuntime.operation !== "cache_refresh"
    ) {
      const operation = previousRuntime.operation;
      // The poll only sees the operation disappear; the backend reports how
      // it ended. Announce success only for a known success, an error only
      // for a known failure, and nothing when the outcome is unknown.
      const outcome = terminalOutcome(previousRuntime, nextRuntime);
      const entryId = nextHub?.entry_id ?? previousHub?.entry_id ?? null;
      if (outcome === "success") {
        const incomplete = operation === "backup_export" && nextRuntime?.last_operation?.missing_commands;
        const successLabel = operation === "backup_restore"
          ? TOOLS_CARD_STRINGS.backup.restoreCompletedSuccessfully
          : operation === "backup_export"
            ? TOOLS_CARD_STRINGS.backup.backupCompletedSuccessfully
            : operation === "entity_sync"
              ? TOOLS_CARD_STRINGS.activities.syncSuccess
              : TOOLS_CARD_STRINGS.backup.wifiDeviceDeployedSuccessfully;
        this.showRuntimeCompletion(incomplete
          ? { tone: "error", label: TOOLS_CARD_STRINGS.backup.incompleteTitle }
          : { tone: "success", label: successLabel }, entryId);
      } else if (outcome === "failed") {
        const deployError = operation === "wifi_deploy"
          ? nextRuntime?.last_wifi_deploy_errors?.[String(previousRuntime.device_key ?? "")]
          : null;
        const failureLabel = operation === "backup_restore"
          ? TOOLS_CARD_STRINGS.backup.restoreFailed
          : operation === "backup_export"
            ? TOOLS_CARD_STRINGS.backup.backupFailed
            : deployError
              ? localizeWifiSyncFailure(deployError)
              : TOOLS_CARD_STRINGS.errors.syncFailed;
        this.showRuntimeCompletion({ tone: "error", label: failureLabel }, entryId);
      }
    }
    const ended = previousHub && nextHub && previousHub.entry_id === nextHub.entry_id
      && previousRuntime?.kind === "operation_running" && nextRuntime?.kind !== "operation_running"
      ? nextHub.entry_id
      : null;
    this._noteReportedVersions(ended);
    this._scheduleRuntimeStatePoll();
    this._checkRefreshAllWaits();
  }

  /** One `hub_state/subscribe` event: the hub's panel state replaces its
   *  row (locks and progress follow at once), and its cache version may
   *  start a contents reload. */
  private _applyHubStatePush(entryId: string, payload: HubStatePush) {
    const state = this._snapshot.state;
    const hub = payload && typeof payload === "object" ? payload.hub : null;
    if (!state || !hub || typeof hub !== "object") return;
    if (!state.hubs.some((row) => row.entry_id === entryId)) return;
    const revision = Number(payload.config_revision);
    this.applyControlPanelState({
      ...state,
      ...(Number.isFinite(revision) ? { config_revision: revision } : {}),
      hubs: state.hubs.map((row) => (row.entry_id === entryId ? { ...hub, entry_id: entryId } : row)),
    });
    void this._syncBackupOperationFeed();
    this.emit();
  }

  private async _syncHubStateFeed() {
    const hub = selectedHub(this._snapshot);
    const entryId = String(hub?.entry_id || "").trim() || null;

    if (!this._isConnected || !entryId || !this._snapshot.hass) {
      await this._teardownHubStateFeed();
      return;
    }
    if (this._hubStateEntryId === entryId && this._hubStateUnsub) return;

    await this._teardownHubStateFeed();
    const subscribeSeq = ++this._hubStateSubscribeSeq;
    this._hubStateEntryId = entryId;

    try {
      const unsubscribe = await this.api().subscribeHubState(entryId, (payload) => {
        if (subscribeSeq !== this._hubStateSubscribeSeq || this._hubStateEntryId !== entryId) return;
        this._applyHubStatePush(entryId, payload);
      });
      if (subscribeSeq !== this._hubStateSubscribeSeq) {
        try { unsubscribe(); } catch { /* ignore */ }
        return;
      }
      this._hubStateUnsub = unsubscribe;
      this._scheduleRuntimeStatePoll();
    } catch {
      // Older backend or a transient WS error: the state poll carries on
      // alone, at its old pace.
      if (subscribeSeq === this._hubStateSubscribeSeq) this._hubStateEntryId = null;
    }
  }

  private async _teardownHubStateFeed() {
    this._hubStateSubscribeSeq++;
    const unsub = this._hubStateUnsub;
    this._hubStateUnsub = null;
    this._hubStateEntryId = null;
    if (!unsub) return;
    try {
      await unsub();
    } catch {
      /* ignore */
    }
  }

  private applyOptimisticSetting(setting: SettingKey, enabled: boolean) {
    if (!this._snapshot.state) return;
    const hub = selectedHub(this._snapshot);
    if (!hub) return;

    if (setting === "extended_timeouts") {
      this._snapshot = {
        ...this._snapshot,
        state: { ...this._snapshot.state, extended_timeouts: enabled },
      };
      return;
    }

    if (setting === "persistent_cache") {
      this._snapshot = {
        ...this._snapshot,
        state: {
          ...this._snapshot.state,
          persistent_cache_enabled: enabled,
          hubs: this._snapshot.state.hubs.map((item) => ({
            ...item,
            persistent_cache_enabled: enabled,
          })),
        },
      };
      return;
    }

    const hubs = this._snapshot.state.hubs.map((item) =>
      item.entry_id === hub.entry_id
        ? {
            ...item,
            settings: {
              ...(item.settings ?? {}),
              [setting]: enabled,
            },
          }
        : item,
    );
    this._snapshot = {
      ...this._snapshot,
      state: {
        ...this._snapshot.state,
        hubs,
      },
    };
  }

  /** Reconcile the selected hub with the loaded hub list. Runs on every
   * state load, so it only persists when the selection actually changes:
   * an unconditional write would let every open tab continuously overwrite
   * the shared view state with its own snapshot. */
  private syncSelection() {
    // An empty hub list can be transient (HA restarting with the card open:
    // the WS API answers before the hub entries finish setting up), so keep
    // the current selection instead of persisting null over it: if the hub
    // is truly gone, the fallback below reassigns once hubs reappear, and
    // nothing renders from the selection while the list is empty anyway.
    const hubs = this._snapshot.state?.hubs ?? [];
    if (!hubs.length) return;
    if (
      !this._preferredHubApplied &&
      this._preferredHubEntryId &&
      hubs.some((hub) => hub.entry_id === this._preferredHubEntryId)
    ) {
      this._preferredHubApplied = true;
      this._snapshot = { ...this._snapshot, selectedHubEntryId: this._preferredHubEntryId };
      this.persistViewState();
      return;
    }
    if (!hubs.some((hub) => hub.entry_id === this._snapshot.selectedHubEntryId)) {
      this._snapshot = { ...this._snapshot, selectedHubEntryId: hubs[0].entry_id };
      this.persistViewState();
    }
  }

  private api() {
    if (!this._snapshot.hass) throw new Error(TOOLS_CARD_STRINGS.common.homeAssistantContextUnavailable);
    return new ControlPanelApi(this._snapshot.hass);
  }

  private persistViewState() {
    const storage = viewStateStorage();
    if (!storage) return;
    try {
      storage.setItem(
        VIEW_STATE_STORAGE_KEY,
        JSON.stringify({
          selectedHubEntryId: this._snapshot.selectedHubEntryId,
          selectedTab: this._snapshot.selectedTab,
          selectedCacheSection: this._snapshot.selectedCacheSection,
          selectedBackupSection: this._snapshot.selectedBackupSection,
          selectedWifiSection: this._snapshot.selectedWifiSection,
          selectedSettingsSection: this._snapshot.selectedSettingsSection,
        } satisfies PersistedViewState),
      );
    } catch (_error) {
      // Ignore storage access failures.
    }
  }

  private _isHubCommandBusy() {
    const hub = selectedHub(this._snapshot);
    const entryId = hub?.entry_id ?? null;
    const activeBackupOperation = hub?.active_backup_operation;
    const backupBusy =
      !!activeBackupOperation &&
      ["pending", "running"].includes(String(activeBackupOperation.status || ""));
    return Boolean(
      (entryId && entryId in this._snapshot.refreshBusyByHub) ||
      (entryId && entryId in this._snapshot.externalHubCommandByHub) ||
      this._snapshot.pendingActionKey ||
      backupBusy,
    );
  }

  private async _syncBackupOperationFeed() {
    const hub = selectedHub(this._snapshot);
    const active = hub?.active_backup_operation;
    const entryId = String(hub?.entry_id || "").trim() || null;
    const operationId =
      active && ["pending", "running"].includes(String(active.status || ""))
        ? String(active.operation_id || "").trim() || null
        : null;

    if (!this._isConnected || !entryId || !operationId || !this._snapshot.hass) {
      await this._teardownBackupOperationFeed();
      return;
    }
    if (this._backupOpEntryId === entryId && this._backupOpId === operationId && this._backupOpUnsub) {
      return;
    }

    await this._teardownBackupOperationFeed();
    const subscribeSeq = ++this._backupOpSubscribeSeq;
    this._backupOpEntryId = entryId;
    this._backupOpId = operationId;

    try {
      const unsubscribe = await this.api().subscribeBackupProgress(operationId, (payload) => {
        if (subscribeSeq !== this._backupOpSubscribeSeq) return;
        if (this._backupOpId !== operationId || this._backupOpEntryId !== entryId) return;
        this._applyBackupProgressToSnapshot(entryId, payload);
        if (!["pending", "running"].includes(String(payload.status || ""))) {
          void this._teardownBackupOperationFeed();
        }
      });
      // A second load that raced this one owns the feed now (CR-F1-6).
      if (subscribeSeq !== this._backupOpSubscribeSeq
          || this._backupOpId !== operationId || this._backupOpEntryId !== entryId) {
        try { unsubscribe(); } catch { /* ignore */ }
        return;
      }
      this._backupOpUnsub = unsubscribe;
    } catch {
      if (subscribeSeq !== this._backupOpSubscribeSeq) return;
      this._backupOpEntryId = null;
      this._backupOpId = null;
      this._backupOpUnsub = null;
    }
  }

  private _applyBackupProgressToSnapshot(entryId: string, payload: BackupProgressEvent) {
    if (!this._snapshot.state) return;
    const isRunning = ["pending", "running"].includes(String(payload.status || ""));
    const hubs = this._snapshot.state.hubs.map((hub) =>
      hub.entry_id === entryId
        ? {
            ...hub,
            active_backup_operation: isRunning ? payload : null,
          }
        : hub,
    );
    this._snapshot = {
      ...this._snapshot,
      state: {
        ...this._snapshot.state,
        hubs,
      },
    };
    this.emit();
  }

  private async _teardownBackupOperationFeed() {
    this._backupOpSubscribeSeq++;
    const unsub = this._backupOpUnsub;
    this._backupOpUnsub = null;
    this._backupOpEntryId = null;
    this._backupOpId = null;
    if (!unsub) return;
    try {
      await unsub();
    } catch {
      /* ignore */
    }
  }

  private async _syncWifiPressFeed() {
    const hub = selectedHub(this._snapshot);
    const entryId = String(hub?.entry_id || "").trim() || null;

    if (!this._isConnected || !entryId || !this._snapshot.hass) {
      await this._teardownWifiPressFeed();
      return;
    }
    if (this._snapshot.wifiPressSubscribedEntryId === entryId && this._wifiPressUnsub) {
      return;
    }

    await this._teardownWifiPressFeed();
    const subscribeSeq = ++this._wifiPressSubscribeSeq;
    this._snapshot = { ...this._snapshot, wifiPressSubscribedEntryId: entryId };

    try {
      const unsubscribe = await this.api().subscribeWifiPresses(entryId, (payload) => {
        if (subscribeSeq !== this._wifiPressSubscribeSeq) return;
        if (this._snapshot.wifiPressSubscribedEntryId !== entryId) return;
        this._handleWifiPressMessage(entryId, payload);
      });
      if (subscribeSeq !== this._wifiPressSubscribeSeq) {
        try { unsubscribe(); } catch { /* ignore */ }
        return;
      }
      this._wifiPressUnsub = unsubscribe;
    } catch {
      // Wifi-press events are a UX-only enhancement; if the subscription
      // fails (older backend, transient WS error) we silently degrade
      // and the dock simply won't pulse — no user-visible error.
      if (subscribeSeq === this._wifiPressSubscribeSeq) {
        this._snapshot = { ...this._snapshot, wifiPressSubscribedEntryId: null };
      }
    }
  }

  private _handleWifiPressMessage(entryId: string, payload: unknown) {
    const message = (payload && typeof payload === "object") ? (payload as Record<string, unknown>) : null;
    if (!message) return;
    const timestamp = Number(message.timestamp);
    if (!Number.isFinite(timestamp)) return;
    const pressType = message.press_type === "long" ? "long" : "short";
    const commandIndex =
      typeof message.command_index === "number" && message.command_index >= 0
        ? Math.trunc(message.command_index)
        : null;
    const event: WifiPressEvent = {
      entryId,
      deviceId: typeof message.device_id === "number" ? message.device_id : null,
      deviceName:
        typeof message.device_name === "string" && message.device_name.trim()
          ? String(message.device_name)
          : null,
      commandIndex,
      commandLabel: typeof message.command_label === "string" ? String(message.command_label) : "",
      pressType,
      timestamp,
      // The server timestamp drives identity (so a card reopened mid-pulse
      // doesn't re-trigger); receivedAt drives the animation epoch so the
      // dock pulse restarts cleanly on every fresh press, even repeats.
      receivedAt: Date.now(),
    };
    this._snapshot = { ...this._snapshot, lastWifiPress: event };
    this.emit();
  }

  private async _teardownWifiPressFeed() {
    this._wifiPressSubscribeSeq++;
    const unsub = this._wifiPressUnsub;
    this._wifiPressUnsub = null;
    this._snapshot = { ...this._snapshot, wifiPressSubscribedEntryId: null };
    if (!unsub) return;
    try {
      await unsub();
    } catch {
      /* ignore */
    }
  }

  private async _syncHubEventsFeed() {
    const hub = selectedHub(this._snapshot);
    const entryId = String(hub?.entry_id || "").trim() || null;

    if (!this._isConnected || !entryId || !this._snapshot.hass) {
      await this._teardownHubEventsFeed();
      return;
    }
    if (this._snapshot.hubEventsSubscribedEntryId === entryId && this._hubEventsUnsub) {
      return;
    }

    await this._teardownHubEventsFeed();
    const subscribeSeq = ++this._hubEventsSubscribeSeq;
    this._snapshot = { ...this._snapshot, hubEventsSubscribedEntryId: entryId };

    try {
      const unsubscribe = await this.api().subscribeHubEvents(entryId, (payload) => {
        if (subscribeSeq !== this._hubEventsSubscribeSeq) return;
        if (this._snapshot.hubEventsSubscribedEntryId !== entryId) return;
        this._handleHubEventMessage(entryId, payload);
      });
      if (subscribeSeq !== this._hubEventsSubscribeSeq) {
        try { unsubscribe(); } catch { /* ignore */ }
        return;
      }
      this._hubEventsUnsub = unsubscribe;
    } catch {
      // Hub-event firings are a UX-only enhancement; if the subscription
      // fails (older backend, transient WS error) we silently degrade
      // and the rows in the Events tab simply won't glow.
      if (subscribeSeq === this._hubEventsSubscribeSeq) {
        this._snapshot = { ...this._snapshot, hubEventsSubscribedEntryId: null };
      }
    }
  }

  private _handleHubEventMessage(entryId: string, payload: unknown) {
    const message = (payload && typeof payload === "object") ? (payload as Record<string, unknown>) : null;
    if (!message) return;
    const timestamp = Number(message.timestamp);
    if (!Number.isFinite(timestamp)) return;
    const type = message.type === "redundant_off" || message.type === "activity_change" || message.type === "matter"
      ? message.type
      : null;
    if (!type) return;
    const activityId = (value: unknown) =>
      typeof value === "number" && Number.isFinite(value) ? Math.trunc(value) : null;
    const event: HubEventFireEvent = {
      entryId,
      type,
      fromActivityId: activityId(message.from_activity_id),
      toActivityId: activityId(message.to_activity_id),
      matterButton: type === "matter" ? activityId(message.button) : null,
      matterEventType: type === "matter" && typeof message.event_type === "string" ? message.event_type : null,
      timestamp,
      // Same split as wifi presses: the server timestamp is identity, the
      // local receipt time drives the glow animation epoch.
      receivedAt: Date.now(),
    };
    this._snapshot = { ...this._snapshot, lastHubEvent: event };
    this.emit();
  }

  private async _teardownHubEventsFeed() {
    this._hubEventsSubscribeSeq++;
    const unsub = this._hubEventsUnsub;
    this._hubEventsUnsub = null;
    this._snapshot = { ...this._snapshot, hubEventsSubscribedEntryId: null };
    if (!unsub) return;
    try {
      await unsub();
    } catch {
      /* ignore */
    }
  }

  private emit() {
    this.onChange(this._snapshot);
  }
}
