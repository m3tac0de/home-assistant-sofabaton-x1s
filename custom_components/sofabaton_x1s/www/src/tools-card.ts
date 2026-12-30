import { LitElement, css, html, nothing } from "lit";
import { keyed } from "lit/directives/keyed.js";
import { cardStyles } from "./shared/styles/card-styles";
import { appearanceToggleStyles } from "../../../../remote-card/src/entity-icons/appearance-editor";
import { entityPickerStyles } from "../../../../remote-card/src/entity-icons/entity-picker";
import { entityTileStyles } from "../../../../remote-card/src/entity-icons/entity-tile";
import { applyThemePolarity } from "./shared/styles/theme-polarity";
import type {
  BackupSectionId,
  HassLike,
  HubAction,
  HubClickItem,
  SettingKey,
  SettingsSectionId,
  TabId,
  WifiPressEvent,
  WifiSectionId,
} from "./shared/ha-context";
import { ControlPanelStore, REFRESH_ALL_KEY } from "./state/control-panel-store";
import {
  hubActivities,
  hubDevices,
  hubClickAction,
  hubConnected,
  hubIcon,
  listenerPortDefaults,
  listenerPorts,
  persistentCacheEnabled,
  sidebarPanelMode,
  sidebarPanelTitle,
  hubActiveRefreshLabel,
  hubExternalCommandLabel,
  hubRefreshBusy,
  creatableDeviceClasses,
  hubLineFor,
  loadedCacheVersionKey,
  proxyClientConnected,
  resolveCardGateState,
  resolveRuntimeState,
  resolveTabAvailability,
  selectedHub,
  selectedHubCache,
} from "./shared/utils/control-panel-selectors";
import { renderHubPicker } from "./components/hub-picker";
import { renderTabBar } from "./components/tab-bar";
import { renderSettingsTab } from "./tabs/settings-tab";
import { renderRenameDialog } from "./components/rename-dialog";
import { HubBrokerFormController, hubBrokerFormStyles } from "./components/hub-broker-form";
import { ListenerPortsFormController, listenerPortsFormStyles } from "./components/listener-ports-form";
import { irEmitterLastRead, irEmitterLastReadKnown, irEmitterStyles, loadIrEmitterLastRead } from "./components/ir-emitter-pill";
import { HUB_NAME_MAX, sanitizeHubName } from "./shared/hub-names";
import { isHubOwnedDeviceClass } from "./shared/hub-rules";
import {
  normalizeSidebarPanelName,
  sanitizeSidebarPanelName,
  SIDEBAR_PANEL_NAME_MAX,
} from "./shared/sidebar-panel-name";
import { phraseNameStyles } from "./components/phrase-name";
import { renderCacheTab, type AddAppearanceDraft } from "./tabs/cache-tab";
import { renderLogsTab } from "./tabs/logs-tab";
import { DOC_URLS } from "./shared/doc-links";
import { DragEdgeScrollController } from "./shared/utils/drag-edge-scroll";
import { setToolsCardLanguage, TOOLS_CARD_STRINGS } from "./strings";
import { toolsCardLocaleLoader } from "./control-panel-language-loader";
import "./tabs/backup-tab";
import "./tabs/wifi-commands-tab";
import "./tabs/activities-tab";

const TOOLS_TYPE = "sofabaton-control-panel";
const LOG_ONCE_KEY = `__${TOOLS_TYPE}_logged__`;
const EDITOR_TYPE = `${TOOLS_TYPE}-editor`;

declare global {
  interface Window {
    customCards?: Array<Record<string, unknown> & { type: string }>;
  }
}

function resolveLoadedToolsFrontendVersion() {
  const version = new URL(import.meta.url, window.location.href).searchParams.get("v");
  return String(version || "").trim() || "dev";
}

const LOADED_TOOLS_FRONTEND_VERSION = resolveLoadedToolsFrontendVersion();
const TOOLS_VERSION = LOADED_TOOLS_FRONTEND_VERSION;
function docLinks(): Partial<Record<TabId, { href: string; label: string }>> {
  return {
    wifi_commands: {
      href: DOC_URLS.wifiCommands,
      label: TOOLS_CARD_STRINGS.tabDocs.wifi_commands,
    },
    backup: {
      href: DOC_URLS.backup,
      label: TOOLS_CARD_STRINGS.tabDocs.backup,
    },
  };
}

function logOnce() {
  const windowWithFlag = window as unknown as Record<string, unknown>;
  if (windowWithFlag[LOG_ONCE_KEY]) return;
  windowWithFlag[LOG_ONCE_KEY] = true;

  const base =
    "padding:2px 10px;" +
    "border-radius:999px;" +
    "font-weight:700;" +
    "font-size:12px;" +
    "line-height:18px;" +
    "border:1px solid transparent;";

  const red = base + "background:#fff;color:#ef4444;border-color:#ef4444;";
  const green = base + "background:#062b12;color:#22c55e;border-color:#22c55e;";
  const yellow = base + "background:#111827;color:#facc15;border-color:#facc15;";
  const blue = base + "background:#fff;color:#3b82f6;border-color:#3b82f6;";
  const gap = "color:transparent;";

  console.log(
    `%cSofabaton%c %c Control %c %c  Panel  %c %c   ${TOOLS_VERSION}   `,
    red,
    gap,
    green,
    gap,
    yellow,
    gap,
    blue,
  );
}

// Compact, self-contained styling for the card-picker / editor preview, which
// renders in a narrow (~330px) tile where the full interactive panel does not fit.
const previewStyles = css`
  .sb-preview {
    display: flex;
    flex-direction: column;
    gap: 14px;
    padding: 16px;
    box-sizing: border-box;
  }
  .sb-preview-header {
    display: flex;
    align-items: center;
    gap: 12px;
  }
  .sb-preview-logo {
    flex: 0 0 auto;
    display: grid;
    place-items: center;
    color: var(--primary-color);
  }
  .sb-preview-hub {
    width: 52px;
    height: auto;
  }
  .sb-preview-sub {
    font-size: 12px;
    line-height: 1.35;
    color: var(--secondary-text-color);
  }
  .sb-preview-grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 8px;
  }
  .sb-preview-chip {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 8px 10px;
    border-radius: 10px;
    background: var(--secondary-background-color, rgba(127, 127, 127, 0.12));
    color: var(--primary-text-color);
    font-size: 12.5px;
    font-weight: 500;
    min-width: 0;
  }
  .sb-preview-chip ha-icon {
    flex: 0 0 auto;
    color: var(--primary-color);
    --mdc-icon-size: 18px;
  }
  .sb-preview-chip span {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .locale-loading {
    display: grid;
    place-items: center;
    min-height: 240px;
  }
  .locale-loading-indicator {
    width: 22px;
    height: 22px;
    border: 2px solid color-mix(in srgb, var(--primary-color) 22%, transparent);
    border-top-color: var(--primary-color);
    border-radius: 50%;
    animation: locale-loading-spin 700ms linear infinite;
  }
  @keyframes locale-loading-spin {
    to { transform: rotate(360deg); }
  }
`;

class SofabatonControlPanelCard extends LitElement {
  static styles = [cardStyles, entityTileStyles, entityPickerStyles, appearanceToggleStyles, previewStyles, phraseNameStyles, hubBrokerFormStyles, listenerPortsFormStyles, irEmitterStyles];

  // Match the dockIrFlash / dockIrIcon keyframes (720ms). After this we
  // drop the overlay nodes so they don't sit in the DOM forever and so
  // the next animation cleanly restarts via Lit's keyed remount.
  private static readonly _IR_FLASH_DURATION_MS = 720;

  private _config: Record<string, unknown> = {};
  private _preview = false;
  private _snapshot;
  private readonly _store;
  private _hubPickerOpen = false;
  private _toolsMenuOpen = false;
  private _lastRenderedTab: TabId | null = null;
  // Entity currently open in the live editor (wrench buttons in the Hub
  // tab); while set, the Hub tab renders the editor instead of the cache.
  private _editingEntity: { kind: "activity" | "device"; id: number } | null = null;
  // True while an open editor (live activity/device editor, a Wifi Commands
  // device editor, or a loaded backup edit draft) holds changes that are not
  // persisted yet. Driven by `editor-dirty-changed` events from the tab
  // elements; cleared here on the paths where the emitting element unmounts
  // without getting a chance to send its own dirty=false (tab switch, editor
  // exit, hub switch while the live editor is open). `_editorSyncPendingKind`
  // picks the dock copy: hub editors need a sync, the backup editor needs a
  // download.
  private _editorSyncPending = false;
  private _editorSyncPendingKind: "sync" | "download" = "sync";
  // Whether the editor behind the dirty flag can start its sync right now:
  // the dock then offers the Sync button, so a change made deep in a
  // sub-view does not need the walk back up to the editor's header.
  private _editorSyncAvailable = false;
  // Re-order mode ("Change order" under the Activities / Devices list).
  private _reorderMode = false;
  private _reorderKind: "activity" | "device" = "activity";
  private _reorderIds: number[] = [];
  private _reorderSyncing = false;
  private _reorderError: string | null = null;
  // The Add dialogs' icon / color draft (null = the create's default).
  private _addAppearance: AddAppearanceDraft = { icon: null, colorId: null, open: false, tab: "icon" };
  // "Add Activity" dialog state.
  private _addActivityOpen = false;
  private _addActivityBusy = false;
  private _addActivityError: string | null = null;
  // "Add Device" dialog state.
  private _addDeviceOpen = false;
  // Settings tab hub rename dialog (the pencil next to the hub name).
  private _hubRenameOpen = false;
  private _hubRenameDraft = "";
  private _hubRenameError = "";
  private _hubRenameBusy = false;
  // Settings tab sidebar panel rename dialog (the pencil behind its name).
  private _sidebarRenameOpen = false;
  private _sidebarRenameDraft = "";
  private _sidebarRenameError = "";
  private _sidebarRenameBusy = false;
  // Settings tab: an X2's MQTT broker line and its setup dialog.
  private readonly _brokerForm = new HubBrokerFormController(this, () => this._snapshot?.hass ?? null);
  private readonly _portsForm = new ListenerPortsFormController(this, (ports) => this._store.setListenerPorts(ports));
  private _addDeviceBusy = false;
  private _addDeviceError: { error_code: string } | null = null;
  private _addDeviceClass = "";
  private _localeLoading = false;
  private _localeRequestId = 0;
  private _irFlashClearTimer: ReturnType<typeof setTimeout> | null = null;
  private _irFlashClearForReceivedAt: number | null = null;
  private _pendingCacheScrollSnapshot: {
    section: string | null;
    sectionTop: number;
    panelTop: number;
  } | null = null;
  private readonly _boundHandleDocumentPointerDown = (event: PointerEvent) => {
    this.handleDocumentPointerDown(event);
  };
  // Theme polarity probe (shared/styles/theme-polarity.ts): a hidden span in
  // the shadow root whose computed colour / background resolve the theme's
  // text colour and card surface. Read after every render.
  private _themeProbe: HTMLElement | null = null;
  private _lastThemesRef: unknown = undefined;
  private _lastLocalizeRef: unknown = undefined;
  private _userIsAdmin: boolean | null = null;

  constructor() {
    super();
    this._store = new ControlPanelStore(
      (snapshot) => {
        this._snapshot = snapshot;
        this.requestUpdate();
      },
      { loadedFrontendVersion: LOADED_TOOLS_FRONTEND_VERSION },
    );
    this._snapshot = this._store.snapshot;
    // Every reorderable list of the tabs: dragging against its edge scrolls it.
    new DragEdgeScrollController(this);
  }

  /** Mounted by the sidebar panel (`host: "panel"`): the panel owns the hub
   *  choice and has its own chrome, so the card drops its top bar (brand + hub picker). */
  private hostedInPanel(): boolean {
    return this._config.host === "panel";
  }

  setConfig(config: Record<string, unknown>) {
    this._config = config || {};
    // `fill_height: true` (the sidebar panel host) sizes the card to its
    // container instead of the fixed `card_height`; card-styles.ts keys the
    // host and ha-card heights on this attribute.
    this.toggleAttribute("fill-height", this._config.fill_height === true);
    this.requestUpdate();
    // When created from a hub-specific entity (card picker), pre-select that hub.
    const hub = typeof this._config.hub === "string" ? this._config.hub.trim() : "";
    this._store.setPreferredHub(hub || null);
  }

  set hass(value: HassLike) {
    const languageChanged = this.selectLanguage(
      value?.locale?.language ?? value?.language,
    );
    const isAdmin = value?.user ? value.user.is_admin === true : null;
    const adminChanged = isAdmin !== this._userIsAdmin;
    this._userIsAdmin = isAdmin;
    if (adminChanged) this.requestUpdate();
    // An admins-only card never starts its hub traffic for other users.
    if (this.adminOnlyBlocked()) return;
    this._store.setHass(value);
    // A theme or dark-mode switch replaces hass.themes without touching any
    // store state; re-render so the polarity probe sees the new variables.
    const themes = (value as { themes?: unknown } | null | undefined)?.themes;
    const themesChanged = themes !== this._lastThemesRef;
    this._lastThemesRef = themes;
    // Home Assistant's Action editor loads its labels when it opens, and
    // `hass.localize` is replaced once they are there. The store keeps a new
    // hass to itself until something it watches changes, so hand this one on:
    // the editor in our dialog would keep the raw keys ("rgb_color") as labels.
    const localizeChanged = value?.localize !== this._lastLocalizeRef;
    this._lastLocalizeRef = value?.localize;
    if (localizeChanged) this._snapshot = this._store.snapshot;
    if (languageChanged || themesChanged || localizeChanged) this.requestUpdate();
  }

  /**
   * Native <select> popups and scrollbars follow `color-scheme`, which no
   * theme variable carries; measure the theme instead and write the scheme
   * plus an opaque popup surface onto the host (card-styles.ts declares the
   * tokens' no-JS fallbacks). Runs after every render because the theme can
   * change without any hass update reaching the store (dark-mode toggle,
   * card-level `theme:`).
   */
  private syncThemePolarity() {
    const root = this.renderRoot;
    if (!(root instanceof ShadowRoot)) return;
    if (!this._themeProbe || !this._themeProbe.isConnected) {
      const probe = document.createElement("span");
      probe.className = "sb-theme-probe";
      probe.setAttribute("aria-hidden", "true");
      root.appendChild(probe);
      this._themeProbe = probe;
    }
    applyThemePolarity(this, this._themeProbe);
  }

  private selectLanguage(language: unknown): boolean {
    const languageChanged = setToolsCardLanguage(language);
    const requestId = ++this._localeRequestId;
    const shouldLoad = toolsCardLocaleLoader.needsLoad(language);
    const loadingChanged = shouldLoad !== this._localeLoading;
    this._localeLoading = shouldLoad;

    if (shouldLoad) {
      void toolsCardLocaleLoader.ensure(language).then(() => {
        if (requestId !== this._localeRequestId) return;
        this._localeLoading = false;
        this.requestUpdate();
      });
    }

    return languageChanged || loadingChanged;
  }

  // HA's hui-card sets `element.preview = true` when rendering inside the card
  // picker / editor preview. Render a compact branded summary instead of the
  // full interactive panel, and don't open live backend subscriptions.
  set preview(value: boolean) {
    const next = Boolean(value);
    if (next === this._preview) return;
    this._preview = next;
    if (next) {
      this._store.disconnected();
    } else if (this.isConnected) {
      this._store.connected();
    }
    this.requestUpdate();
  }

  get preview() {
    return this._preview;
  }

  getCardSize() {
    return this._preview ? 3 : 8;
  }

  static getConfigElement() {
    return document.createElement(EDITOR_TYPE);
  }

  static getStubConfig() {
    return {
      card_height: 600,
    };
  }

  connectedCallback() {
    super.connectedCallback();
    logOnce();
    document.addEventListener("pointerdown", this._boundHandleDocumentPointerDown, true);
    if (!this._preview) this._store.connected();
  }

  disconnectedCallback() {
    super.disconnectedCallback();
    this._store.disconnected();
    document.removeEventListener("pointerdown", this._boundHandleDocumentPointerDown, true);
    this._hubPickerOpen = false;
    this._toolsMenuOpen = false;
    if (this._irFlashClearTimer) {
      clearTimeout(this._irFlashClearTimer);
      this._irFlashClearTimer = null;
      this._irFlashClearForReceivedAt = null;
    }
  }

  protected willUpdate() {
    if (this._lastRenderedTab === "cache") {
      this._pendingCacheScrollSnapshot = this.captureCacheScrollState();
    }
  }

  protected updated() {
    this.syncThemePolarity();
    const pendingEntityKey = this._snapshot.pendingScrollEntityKey;
    if (this._snapshot.selectedTab === "cache") {
      this.restoreCacheScrollState(this._pendingCacheScrollSnapshot, pendingEntityKey);
      this._pendingCacheScrollSnapshot = null;
      if (pendingEntityKey) this._store.clearPendingScrollEntityKey();
    } else {
      this._pendingCacheScrollSnapshot = null;
      if (pendingEntityKey) this._store.clearPendingScrollEntityKey();
    }

    if (this._snapshot.selectedTab === "logs" && this._snapshot.logsStickToBottom) {
      const consoleElement = this.renderRoot.querySelector<HTMLElement>("#logs-console");
      if (consoleElement) consoleElement.scrollTop = consoleElement.scrollHeight;
    }
    const consoleElement = this.renderRoot.querySelector<HTMLElement>("#logs-console");
    if (consoleElement) {
      consoleElement.onscroll = () =>
        this._store.onLogsScrolled({
          top: consoleElement.scrollTop,
          clientHeight: consoleElement.clientHeight,
          scrollHeight: consoleElement.scrollHeight,
        });
    }

    this._lastRenderedTab = this._snapshot.selectedTab;
    this.syncBrokerLine();
    this.syncIrEmitterRead();
  }

  /** The Hub tab's device rows warn from an X2's last paired-device read:
   *  asked of Home Assistant once per hub (no hub exchange); the editor's IR
   *  pill reads the hub itself and keeps the result for the rows. */
  private syncIrEmitterRead() {
    const hub = selectedHub(this._snapshot);
    const entryId = String(hub?.entry_id ?? "");
    if (this._snapshot.selectedTab !== "cache" || !entryId || irEmitterLastReadKnown(entryId)) return;
    if (hubLineFor(this._snapshot.hass, hub) !== "X2") return;
    void loadIrEmitterLastRead(this._snapshot.hass, entryId).then((read) => {
      if (read?.paired) this.requestUpdate();
    });
  }

  /** The Settings tab reads an X2's broker link once per hub it shows (one
   *  hub exchange); other tabs and models never ask. */
  private syncBrokerLine() {
    const hub = selectedHub(this._snapshot);
    const entryId = String(hub?.entry_id ?? "");
    const wanted = this._snapshot.selectedTab === "settings"
      && hub?.broker_setup_available === true
      && entryId !== "";
    if (!wanted) {
      if (this._brokerForm.loadedFor && this._brokerForm.loadedFor !== entryId) this._brokerForm.reset();
      return;
    }
    if (this._brokerForm.loadedFor !== entryId) void this._brokerForm.load(entryId);
  }

  private handleDocumentPointerDown(event: PointerEvent) {
    const path = event.composedPath();
    const hubPickerRoot = this.renderRoot.querySelector("#hub-picker-root");
    const toolsMenuRoot = this.renderRoot.querySelector("#tools-tab-menu-root");
    const clickedHubPicker = hubPickerRoot ? path.includes(hubPickerRoot) : false;
    const clickedToolsMenu = toolsMenuRoot ? path.includes(toolsMenuRoot) : false;

    let changed = false;
    if (this._hubPickerOpen && !clickedHubPicker) {
      this._hubPickerOpen = false;
      changed = true;
    }
    if (this._toolsMenuOpen && !clickedToolsMenu) {
      this._toolsMenuOpen = false;
      changed = true;
    }
    if (changed) this.requestUpdate();
  }

  private toggleHubPicker() {
    this._hubPickerOpen = !this._hubPickerOpen;
    if (this._hubPickerOpen) this._toolsMenuOpen = false;
    this.requestUpdate();
  }

  private toggleToolsMenu() {
    this._toolsMenuOpen = !this._toolsMenuOpen;
    if (this._toolsMenuOpen) this._hubPickerOpen = false;
    this.requestUpdate();
  }

  private closeToolsMenu() {
    if (!this._toolsMenuOpen) return;
    this._toolsMenuOpen = false;
    this.requestUpdate();
  }

  private handleTabSelect(tabId: TabId) {
    this._toolsMenuOpen = false;
    // Leaving the Hub tab abandons an open edit session (same behavior the
    // standalone Activities tab had when switching away) and any pending
    // re-order / add-activity interaction.
    if (tabId !== "cache") {
      this._editingEntity = null;
      this.resetActivityListInteractions();
    }
    // Switching tabs unmounts whichever editor raised the dirty flag; it
    // can't send dirty=false itself at that point.
    if (tabId !== this._snapshot.selectedTab) this._editorSyncPending = false;
    this._store.selectTab(tabId);
  }

  private _handleEditorDirtyChanged = (
    event: CustomEvent<{ dirty: boolean; kind?: "sync" | "download"; canSync?: boolean }>,
  ) => {
    const dirty = Boolean(event.detail?.dirty);
    const kind = event.detail?.kind === "download" ? "download" : "sync";
    const canSync = dirty && kind === "sync" && Boolean(event.detail?.canSync);
    if (dirty === this._editorSyncPending && kind === this._editorSyncPendingKind && canSync === this._editorSyncAvailable) return;
    this._editorSyncPending = dirty;
    this._editorSyncPendingKind = kind;
    this._editorSyncAvailable = canSync;
    this.requestUpdate();
  };

  // The dock's Sync button: the open editor runs its own sync, exactly as its header button does.
  private _syncFromDock = () => {
    this.renderRoot
      .querySelector<HTMLElement & { syncFromDock?: () => void }>("sofabaton-activities-tab, sofabaton-wifi-commands-tab")
      ?.syncFromDock?.();
  };

  // Drops re-order mode and the Add Activity dialog (tab switch, hub switch).
  private resetActivityListInteractions() {
    this._reorderMode = false;
    this._reorderIds = [];
    this._reorderSyncing = false;
    this._reorderError = null;
    this._addActivityOpen = false;
    this._addActivityBusy = false;
    this._addActivityError = null;
    this._addDeviceOpen = false;
    this._addDeviceBusy = false;
    this._addDeviceError = null;
    this._addDeviceClass = "";
  }

  // ── Activity / Device re-order mode ────────────────────────────────

  private startReorder(kind: "activity" | "device") {
    if (this._reorderMode) return;
    // Close any open drawer first, then snapshot the current display order
    // as the working order.
    const openEntity = this._snapshot.openEntity;
    if (openEntity) this._store.toggleEntity(openEntity);
    const cacheHub = selectedHubCache(this._snapshot);
    // The X2's Matter device is the hub's own and has no stored order.
    this._reorderIds = (kind === "activity"
      ? hubActivities(cacheHub)
      : hubDevices(cacheHub).filter((row) => !isHubOwnedDeviceClass(row.device_class)))
      .map((row) => Number(row.id));
    this._reorderMode = true;
    this._reorderKind = kind;
    this._reorderSyncing = false;
    this._reorderError = null;
    this.requestUpdate();
  }

  private cancelReorder() {
    if (this._reorderSyncing) return;
    this.resetActivityListInteractions();
    this.requestUpdate();
  }

  private moveReorderItem(oldIndex: number, newIndex: number) {
    const ids = [...this._reorderIds];
    if (oldIndex < 0 || oldIndex >= ids.length || newIndex < 0 || newIndex >= ids.length) return;
    const [moved] = ids.splice(oldIndex, 1);
    ids.splice(newIndex, 0, moved);
    this._reorderIds = ids;
    this.requestUpdate();
  }

  private async syncReorder() {
    if (!this._reorderMode || this._reorderSyncing) return;
    this._reorderSyncing = true;
    this._reorderError = null;
    this.requestUpdate();
    const failure = this._reorderKind === "activity"
      ? await this._store.reorderActivities(this._reorderIds)
      : await this._store.reorderDevices(this._reorderIds);
    this._reorderSyncing = false;
    if (failure) {
      this._reorderError = failure;
    } else {
      this.resetActivityListInteractions();
    }
    this.requestUpdate();
  }

  // ── Add Activity flow (name prompt → live editor) ──────────────────

  private openAddActivity() {
    this._addActivityOpen = true;
    this._addActivityBusy = false;
    this._addActivityError = null;
    this._addAppearance = { icon: null, colorId: null, open: false, tab: "icon" };
    this.requestUpdate();
  }

  private closeAddActivity() {
    if (this._addActivityBusy) return;
    this._addActivityOpen = false;
    this._addActivityError = null;
    this.requestUpdate();
  }

  private async confirmAddActivity(name: string) {
    if (this._addActivityBusy) return;
    this._addActivityBusy = true;
    this._addActivityError = null;
    this.requestUpdate();
    const result = await this._store.createActivity(name, {
      icon: this._addAppearance.icon,
      colorId: this._addAppearance.colorId,
    });
    this._addActivityBusy = false;
    if ("error" in result) {
      this._addActivityError = result.error;
      this.requestUpdate();
      return;
    }
    // Open the live editor on the freshly assigned id; from here the flow
    // mirrors the Edit (wrench) behavior exactly.
    this._addActivityOpen = false;
    this._editingEntity = { kind: "activity", id: result.activityId };
    this.requestUpdate();
  }

  // ── Add Device flow (name + class prompt → live editor) ────────────

  private openAddDevice() {
    this._addDeviceOpen = true;
    this._addDeviceBusy = false;
    this._addDeviceError = null;
    this._addAppearance = { icon: null, colorId: null, open: false, tab: "icon" };
    this._addDeviceClass = creatableDeviceClasses(
      hubLineFor(this._snapshot.hass, selectedHub(this._snapshot)),
    )[0] ?? "";
    this.requestUpdate();
  }

  private selectAddDeviceClass(deviceClass: string) {
    this._addDeviceClass = deviceClass;
    this.requestUpdate();
  }

  private closeAddDevice() {
    if (this._addDeviceBusy) return;
    this._addDeviceOpen = false;
    this._addDeviceError = null;
    this.requestUpdate();
  }

  private async confirmAddDevice(name: string, deviceClass: string) {
    if (this._addDeviceBusy) return;
    this._addDeviceBusy = true;
    this._addDeviceError = null;
    this.requestUpdate();
    const result = await this._store.createDevice(name, deviceClass, {
      icon: this._addAppearance.icon,
      colorId: this._addAppearance.colorId,
    });
    this._addDeviceBusy = false;
    if ("errorCode" in result) {
      this._addDeviceError = { error_code: result.errorCode };
      this.requestUpdate();
      return;
    }
    // Open the live editor on the freshly assigned id; from here the flow
    // mirrors the Edit (wrench) behavior exactly.
    this._addDeviceOpen = false;
    this._editingEntity = { kind: "device", id: result.deviceId };
    this.requestUpdate();
  }

  private openHubRename() {
    const hub = selectedHub(this._snapshot);
    if (!hub) return;
    this._hubRenameDraft = sanitizeHubName(String(hub.name ?? ""));
    this._hubRenameError = "";
    this._hubRenameBusy = false;
    this._hubRenameOpen = true;
    this.requestUpdate();
  }

  private closeHubRename() {
    if (this._hubRenameBusy) return;
    this._hubRenameOpen = false;
    this._hubRenameDraft = "";
    this._hubRenameError = "";
    this.requestUpdate();
  }

  private handleHubRenameInput(value: string) {
    // Drop what the hub name cannot carry as the user types, like the
    // editor's rename dialogs, so what they see is the name that gets
    // written.
    this._hubRenameDraft = sanitizeHubName(value);
    this._hubRenameError = "";
    this.requestUpdate();
  }

  private async confirmHubRename() {
    if (this._hubRenameBusy) return;
    const hub = selectedHub(this._snapshot);
    const next = sanitizeHubName(this._hubRenameDraft);
    if (!next) {
      this._hubRenameError = TOOLS_CARD_STRINGS.backup.enterName;
      this.requestUpdate();
      return;
    }
    if (next === String(hub?.name ?? "")) {
      this.closeHubRename();
      return;
    }
    this._hubRenameBusy = true;
    this._hubRenameError = "";
    this.requestUpdate();
    const error = await this._store.renameHub(next);
    this._hubRenameBusy = false;
    if (error) {
      this._hubRenameError = error;
      this.requestUpdate();
      return;
    }
    this._hubRenameOpen = false;
    this._hubRenameDraft = "";
    this.requestUpdate();
  }

  private renderHubRenameDialog() {
    return renderRenameDialog({
      open: this._hubRenameOpen,
      title: TOOLS_CARD_STRINGS.settings.renameHub,
      label: TOOLS_CARD_STRINGS.settings.hubNameLabel,
      helper: TOOLS_CARD_STRINGS.settings.hubNameHelper,
      value: this._hubRenameDraft,
      error: this._hubRenameError,
      maxLength: HUB_NAME_MAX,
      busy: this._hubRenameBusy,
      inputId: "sb-settings-hub-name",
      onInput: (value) => this.handleHubRenameInput(value),
      onCancel: () => this.closeHubRename(),
      onConfirm: () => void this.confirmHubRename(),
    });
  }

  private openSidebarRename() {
    this._sidebarRenameDraft = sidebarPanelTitle(this._snapshot);
    this._sidebarRenameError = "";
    this._sidebarRenameBusy = false;
    this._sidebarRenameOpen = true;
    this.requestUpdate();
  }

  private closeSidebarRename() {
    if (this._sidebarRenameBusy) return;
    this._sidebarRenameOpen = false;
    this._sidebarRenameDraft = "";
    this._sidebarRenameError = "";
    this.requestUpdate();
  }

  private handleSidebarRenameInput(value: string) {
    this._sidebarRenameDraft = sanitizeSidebarPanelName(value);
    this._sidebarRenameError = "";
    this.requestUpdate();
  }

  private async confirmSidebarRename() {
    if (this._sidebarRenameBusy) return;
    // Empty restores the product name (the backend stores nothing then).
    const next = normalizeSidebarPanelName(this._sidebarRenameDraft);
    if ((next || TOOLS_CARD_STRINGS.sidebarPanel.title) === sidebarPanelTitle(this._snapshot)) {
      this.closeSidebarRename();
      return;
    }
    this._sidebarRenameBusy = true;
    this._sidebarRenameError = "";
    this.requestUpdate();
    const error = await this._store.renameSidebarPanel(next);
    this._sidebarRenameBusy = false;
    if (error) {
      this._sidebarRenameError = error;
      this.requestUpdate();
      return;
    }
    this._sidebarRenameOpen = false;
    this._sidebarRenameDraft = "";
    this.requestUpdate();
  }

  private renderSidebarRenameDialog() {
    return renderRenameDialog({
      open: this._sidebarRenameOpen,
      title: TOOLS_CARD_STRINGS.settings.renameSidebarPanel,
      label: TOOLS_CARD_STRINGS.settings.sidebarPanelNameLabel,
      helper: TOOLS_CARD_STRINGS.settings.sidebarPanelNameHelper,
      value: this._sidebarRenameDraft,
      error: this._sidebarRenameError,
      maxLength: SIDEBAR_PANEL_NAME_MAX,
      busy: this._sidebarRenameBusy,
      inputId: "sb-settings-sidebar-name",
      onInput: (value) => this.handleSidebarRenameInput(value),
      onCancel: () => this.closeSidebarRename(),
      onConfirm: () => void this.confirmSidebarRename(),
    });
  }

  private handleSettingToggle(setting: SettingKey, enabled: boolean) {
    void this._store.setSetting(setting, enabled);
  }

  private handleAction(action: HubAction) {
    void this._store.runAction(action);
  }

  // Inner drawer rows in the Hub tab, dispatched per the global Hub Tab
  // Clicks setting. Sends are skipped while another hub operation runs;
  // copies are local (a persistent notification) and always allowed.
  private handleHubItemClick(item: HubClickItem) {
    const action = hubClickAction(this._snapshot);
    if (action === "send") {
      if (this.isSharedHubCommandBusy()) return;
      void this._store.sendHubClickCommand(item);
    } else if (action === "copy") {
      void this._store.copyHubClickCommand(item);
    }
  }

  private isSharedHubCommandBusy() {
    const hub = selectedHub(this._snapshot);
    const hubEntryId = hub?.entry_id ?? null;
    return Boolean(
      resolveRuntimeState(this._snapshot)?.kind === "operation_running" ||
      hubRefreshBusy(this._snapshot, hubEntryId) ||
      hubExternalCommandLabel(this._snapshot, hubEntryId) !== null ||
      this._snapshot.pendingActionKey,
    );
  }

  private captureCacheScrollState() {
    const state = {
      section: this._snapshot.selectedCacheSection || null,
      sectionTop: 0,
      panelTop: 0,
    };
    const body = this.cacheScrollBody();
    const panel = this.renderRoot.querySelector<HTMLElement>(".tab-panel");
    if (body) state.sectionTop = body.scrollTop || 0;
    if (panel) state.panelTop = panel.scrollTop || 0;
    return state;
  }

  private cacheScrollBody() {
    return this.renderRoot.querySelector<HTMLElement>(".cache-panel-body");
  }

  private restoreCacheScrollState(
    snapshot: { section: string | null; sectionTop: number; panelTop: number } | null,
    pendingEntityKey: string | null,
  ) {
    if (!snapshot) {
      if (pendingEntityKey) {
        requestAnimationFrame(() => this.scrollEntityToTop(pendingEntityKey));
      }
      return;
    }

    requestAnimationFrame(() => {
      const panel = this.renderRoot.querySelector<HTMLElement>(".tab-panel");
      if (panel) panel.scrollTop = Number(snapshot.panelTop || 0);

      const body = this.cacheScrollBody();
      if (body) body.scrollTop = Number(snapshot.sectionTop || 0);

      if (pendingEntityKey) {
        requestAnimationFrame(() => this.scrollEntityToTop(pendingEntityKey));
      }
    });
  }

  private scrollEntityToTop(key: string) {
    const entity = this.renderRoot.querySelector<HTMLElement>(`#entity-${key}`);
    if (!entity) return;
    const body = entity.closest(".cache-panel-body, .secondary-panel-body") as HTMLElement | null;
    if (!body) return;
    const entityTop = entity.getBoundingClientRect().top;
    const bodyTop = body.getBoundingClientRect().top;
    body.scrollTo({
      top: body.scrollTop + (entityTop - bodyTop),
      behavior: "smooth",
    });
  }

  private renderConnectivityPill(hub: ReturnType<typeof selectedHub>) {
    if (!hub) return null;
    const connected = hubConnected(this._snapshot.hass, hub);
    const proxyOn = proxyClientConnected(this._snapshot.hass, hub);
    return html`
      <div class="dock-pill-pair" role="group" aria-label=${TOOLS_CARD_STRINGS.card.connectivityAria}>
        <span class="dock-pill-half ${connected ? "dock-pill-half--hub-on" : "dock-pill-half--hub-off"}">${TOOLS_CARD_STRINGS.card.hubShort}</span>
        <span class="dock-pill-half ${proxyOn ? "dock-pill-half--app-on" : "dock-pill-half--app-off"}">${TOOLS_CARD_STRINGS.card.appShort}</span>
      </div>
    `;
  }

  private renderBrandLabel() {
    const version =
      String(this._snapshot.toolsFrontendVersionExpected ?? this._snapshot.toolsFrontendVersionLoaded ?? "").trim()
      || TOOLS_CARD_STRINGS.backend.unknownVersion;
    return html`<div class="card-brand">${TOOLS_CARD_STRINGS.card.brand(version)}</div>`;
  }

  private renderBottomDock(hub: ReturnType<typeof selectedHub>) {
    const runtimeState = resolveRuntimeState(this._snapshot);
    // Runtime activity (running operation / completion notice) always wins
    // over the editor dirty banner: while a sync is actually running the
    // dock should narrate that, not nag about the changes it is persisting.
    const editorSyncPending = this._editorSyncPending && !runtimeState;
    const docLink = runtimeState || editorSyncPending ? null : docLinks()[this._snapshot.selectedTab] ?? null;
    const statusText = runtimeState ? runtimeState.detail || runtimeState.label : null;
    const progressPercent = runtimeState?.kind === "operation_running" ? runtimeState.progress.percent : null;
    const dockClass = runtimeState?.kind === "completion"
      ? `card-bottom-dock card-bottom-dock--${runtimeState.tone}`
      : editorSyncPending
        ? "card-bottom-dock card-bottom-dock--dirty"
        : "card-bottom-dock";
    const irFlash = this._activeIrFlash(hub?.entry_id ?? null);

    return html`
      <div class=${dockClass}>
        ${runtimeState?.kind === "operation_running"
          ? html`
              <div
                class="card-bottom-dock-progress-line"
                data-indeterminate=${runtimeState.progress.indeterminate ? "true" : "false"}
                style=${runtimeState.progress.indeterminate || progressPercent == null ? "width: 35%" : `width:${progressPercent}%`}
              ></div>
            `
          : null}
        ${irFlash
          ? keyed(
              irFlash.receivedAt,
              html`
                <div
                  class="card-bottom-dock-ir-flash"
                  title=${irFlash.title}
                  aria-hidden="true"
                ></div>
              `,
            )
          : nothing}
        <div class="card-bottom-dock-center">
          ${runtimeState
            ? html`<span class="card-bottom-dock-status">${statusText}</span>`
            : editorSyncPending
              ? html`<span class="card-bottom-dock-status">${this._editorSyncPendingKind === "download"
                  ? TOOLS_CARD_STRINGS.dock.unsavedBackupChanges
                  : TOOLS_CARD_STRINGS.dock.unsyncedChanges}</span>${this._editorSyncPendingKind === "sync" && this._editorSyncAvailable
                  ? html`<button class="card-bottom-dock-action" type="button" @click=${this._syncFromDock}>${TOOLS_CARD_STRINGS.dock.syncNow}</button>`
                  : nothing}`
              : docLink
                ? html`<a class="card-bottom-dock-link" href=${docLink.href} target="_blank" rel="noreferrer noopener">${docLink.label}</a>`
                : nothing}
        </div>
        <div class="card-bottom-dock-right">
          ${this.renderConnectivityPill(hub)}
        </div>
      </div>
    `;
  }

  // The dock sweep runs both for incoming Wifi presses (server push) and
  // for commands the user just sent by clicking a Hub-tab row; whichever
  // happened last (for the selected hub) drives the animation.
  private _activeIrFlash(selectedEntryId: string | null): { receivedAt: number; title: string } | null {
    if (!selectedEntryId) return null;
    const candidates: Array<{ receivedAt: number; title: string }> = [];
    const press = this._snapshot.lastWifiPress;
    if (press && press.entryId === selectedEntryId) {
      candidates.push({ receivedAt: press.receivedAt, title: this._irFlashTitle(press) });
    }
    const send = this._snapshot.lastCommandSend;
    if (send && send.entryId === selectedEntryId) {
      candidates.push({
        receivedAt: send.receivedAt,
        title: `${send.contextLabel} • ${send.commandLabel}`,
      });
    }
    const latest = candidates.sort((left, right) => right.receivedAt - left.receivedAt)[0] ?? null;
    if (!latest) return null;
    const elapsed = Date.now() - latest.receivedAt;
    if (elapsed < 0 || elapsed >= SofabatonControlPanelCard._IR_FLASH_DURATION_MS) return null;
    if (this._irFlashClearForReceivedAt !== latest.receivedAt) {
      if (this._irFlashClearTimer) clearTimeout(this._irFlashClearTimer);
      this._irFlashClearForReceivedAt = latest.receivedAt;
      this._irFlashClearTimer = setTimeout(() => {
        this._irFlashClearTimer = null;
        this._irFlashClearForReceivedAt = null;
        this.requestUpdate();
      }, SofabatonControlPanelCard._IR_FLASH_DURATION_MS - elapsed + 16);
    }
    return latest;
  }

  private _irFlashTitle(press: WifiPressEvent) {
    const device = press.deviceName?.trim() || TOOLS_CARD_STRINGS.card.wifiDeviceFallback;
    const command = press.commandLabel?.trim() || TOOLS_CARD_STRINGS.card.wifiCommandFallback;
    if (press.pressType === "hold") return TOOLS_CARD_STRINGS.card.irHold(device, command);
    return press.pressType === "long"
      ? TOOLS_CARD_STRINGS.card.irLongPress(device, command)
      : TOOLS_CARD_STRINGS.card.irPress(device, command);
  }

  /** The editor's "Only Home Assistant admins" option (CR-X2-1). This is a
   *  UI gate: the integration's services and WS commands stay open. */
  private adminOnlyBlocked(): boolean {
    return this._config.admin_only === true && this._userIsAdmin !== true;
  }

  /** The inline height of .card-inner: the configured pixel height, or
   *  100% of the host when `fill_height` is on. */
  private cardHeightStyle(): string {
    if (this._config.fill_height === true) return "height:100%";
    return `height:${Number(this._config.card_height ?? 600)}px`;
  }

  private renderAdminOnly(heightStyle: string) {
    return html`
      <ha-card>
        <div class="card-inner" style=${heightStyle}>
          <div class="card-body">
            <div class="backend-unavailable-state">
              <div class="backend-unavailable-icon"><ha-icon icon="mdi:shield-account-outline"></ha-icon></div>
              <div class="backend-unavailable-title">${TOOLS_CARD_STRINGS.adminOnly.title}</div>
              <div class="backend-unavailable-copy">${TOOLS_CARD_STRINGS.adminOnly.copy}</div>
            </div>
          </div>
        </div>
      </ha-card>
    `;
  }

  private renderBackendUnavailable(heightStyle: string) {
    return html`
      <ha-card>
        <div class="card-inner" style=${heightStyle}>
          <div class="card-body">
            <div class="backend-unavailable-state">
              <div class="backend-unavailable-icon"><ha-icon icon="mdi:cloud-off-outline"></ha-icon></div>
              <div class="backend-unavailable-title">${TOOLS_CARD_STRINGS.backend.unavailableTitle}</div>
              <div class="backend-unavailable-copy">
                ${TOOLS_CARD_STRINGS.backend.unavailableCopy}
              </div>
            </div>
          </div>
        </div>
      </ha-card>
    `;
  }

  private renderVersionMismatch(heightStyle: string) {
    return html`
      <ha-card>
        <div class="card-inner" style=${heightStyle}>
          <div class="card-body">
            <div class="version-mismatch-state">
              <div class="version-mismatch-header">
                <div class="version-mismatch-icon"><ha-icon icon="mdi:alert-circle"></ha-icon></div>
                <div class="version-mismatch-title">${TOOLS_CARD_STRINGS.backend.versionMismatchTitle}</div>
              </div>
              <div class="version-mismatch-copy">
                ${TOOLS_CARD_STRINGS.backend.versionMismatchCopy}
              </div>
              <div class="version-mismatch-versions">
                <div class="version-mismatch-row">
                  <div class="version-mismatch-label">${TOOLS_CARD_STRINGS.backend.backendExpects}</div>
                  <div class="version-mismatch-value">${this._snapshot.toolsFrontendVersionExpected || TOOLS_CARD_STRINGS.backend.unknownVersion}</div>
                </div>
                <div class="version-mismatch-row">
                  <div class="version-mismatch-label">${TOOLS_CARD_STRINGS.backend.cardLoaded}</div>
                  <div class="version-mismatch-value">${this._snapshot.toolsFrontendVersionLoaded}</div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </ha-card>
    `;
  }

  private renderHubUnavailable() {
    return html`
      <div class="card-body">
        <div class="card-blocked-state">
          <div class="card-blocked-icon"><ha-icon icon="mdi:lan-disconnect"></ha-icon></div>
          <div class="card-blocked-title">${TOOLS_CARD_STRINGS.hubUnavailable.title}</div>
          <div class="card-blocked-copy">
            ${TOOLS_CARD_STRINGS.hubUnavailable.copy}
          </div>
        </div>
      </div>
    `;
  }

  private renderPreview() {
    const features: Array<{ icon: string; label: string }> = [
      { icon: "mdi:database-outline", label: TOOLS_CARD_STRINGS.tabs.cache },
      { icon: "mdi:robot-outline", label: TOOLS_CARD_STRINGS.tabs.wifiCommands },
      { icon: "mdi:cloud-upload-outline", label: TOOLS_CARD_STRINGS.tabs.backup },
      { icon: "mdi:cog-outline", label: TOOLS_CARD_STRINGS.tabs.settings },
      { icon: "mdi:text-box-outline", label: TOOLS_CARD_STRINGS.tabs.logs },
    ];
    return html`
      <ha-card>
        <div class="sb-preview">
          <div class="sb-preview-header">
            <div class="sb-preview-logo">${hubIcon("hero", "sb-preview-hub")}</div>
            <div class="sb-preview-sub">
              ${TOOLS_CARD_STRINGS.card.previewDescription}
            </div>
          </div>
          <div class="sb-preview-grid">
            ${features.map(
              (feature) => html`
                <div class="sb-preview-chip">
                  <ha-icon icon=${feature.icon}></ha-icon>
                  <span>${feature.label}</span>
                </div>
              `,
            )}
          </div>
        </div>
      </ha-card>
    `;
  }

  protected render() {
    const heightStyle = this.cardHeightStyle();
    if (this._localeLoading) {
      return html`
        <ha-card>
          <div
            class="locale-loading"
            style=${heightStyle}
            role="status"
            aria-busy="true"
          >
            <span class="locale-loading-indicator" aria-hidden="true"></span>
          </div>
        </ha-card>
      `;
    }
    if (this._preview) return this.renderPreview();
    if (this.adminOnlyBlocked()) return this.renderAdminOnly(heightStyle);
    const hub = selectedHub(this._snapshot);
    const cacheHub = selectedHubCache(this._snapshot);
    const cacheEnabled = persistentCacheEnabled(this._snapshot);
    const hubs = this._snapshot.state?.hubs ?? [];
    const cardGateState = resolveCardGateState(this._snapshot);
    if (cardGateState.kind === "version_mismatch") {
      return this.renderVersionMismatch(heightStyle);
    }
    if (cardGateState.kind === "backend_unavailable") {
      return this.renderBackendUnavailable(heightStyle);
    }
    const selectedHubConnected = cardGateState.kind !== "hub_unavailable";
    const runtimeState = resolveRuntimeState(this._snapshot);
    const runtimeOperationBusy = runtimeState?.kind === "operation_running";
    const hubEntryId = hub?.entry_id ?? null;
    const hubRefreshing = hubRefreshBusy(this._snapshot, hubEntryId);
    const hubExternalLabel = hubExternalCommandLabel(this._snapshot, hubEntryId);
    const sharedHubCommandBusy = Boolean(
      runtimeOperationBusy ||
      hubRefreshing ||
      hubExternalLabel !== null ||
      this._snapshot.pendingActionKey,
    );
    let activeTab = renderSettingsTab({
      loading: this._snapshot.loading,
      error: this._snapshot.loadError,
      hub,
      hass: this._snapshot.hass,
      persistentCacheEnabled: cacheEnabled,
      sidebarPanelMode: sidebarPanelMode(this._snapshot),
      sidebarPanelTitle: sidebarPanelTitle(this._snapshot),
      hubClickAction: hubClickAction(this._snapshot),
      hubCommandBusy: sharedHubCommandBusy,
      pendingSettingKey: this._snapshot.pendingSettingKey,
      pendingActionKey: this._snapshot.pendingActionKey,
      onToggleSetting: (setting, enabled) => this.handleSettingToggle(setting, enabled),
      onSelectHubClickAction: (value) => void this._store.setHubClickAction(value),
      onSelectSidebarPanelMode: (value) => void this._store.setSidebarPanelMode(value),
      onRunAction: (action) => this.handleAction(action),
      onRenameHub: () => this.openHubRename(),
      onRenameSidebarPanel: () => this.openSidebarRename(),
      section: this._snapshot.selectedSettingsSection,
      onSelectSection: (section: SettingsSectionId) => this._store.setSelectedSettingsSection(section),
      listenerPorts: listenerPorts(this._snapshot),
      onChangePorts: () => {
        const ports = listenerPorts(this._snapshot);
        if (ports) this._portsForm.openWith(ports, listenerPortDefaults(this._snapshot));
      },
      broker: hub?.broker_setup_available === true
        ? {
            description: this._brokerForm.renderSettingDescription(),
            connected: this._brokerForm.state?.hub_connected === true,
            loading: this._brokerForm.loading,
            // The setup answers with the link state after it: nothing to reload.
            onOpen: () => this._brokerForm.openFor(hub.entry_id),
          }
        : null,
    });

    if (this._snapshot.selectedTab === "logs") {
      activeTab = renderLogsTab({
        lines: this._snapshot.logsLines,
        loading: this._snapshot.logsLoading,
        error: this._snapshot.logsError,
      });
    } else if (this._snapshot.selectedTab === "wifi_commands") {
      const availability = resolveTabAvailability(this._snapshot, "wifi_commands");
      activeTab = html`
        <sofabaton-wifi-commands-tab
          .loading=${this._snapshot.loading}
          .error=${this._snapshot.loadError}
          .blockedTitle=${availability.kind === "blocked" ? availability.title : null}
          .blockedMessage=${availability.kind === "blocked" ? availability.message : null}
          .hub=${hub}
          .hass=${this._snapshot.hass}
          .changeKey=${`${this._snapshot.state?.config_revision ?? ""}|${loadedCacheVersionKey(this._snapshot, hub?.entry_id)}`}
          .hubCommandBusy=${sharedHubCommandBusy}
          .lastWifiPress=${this._snapshot.lastWifiPress}
          .lastHubEvent=${this._snapshot.lastHubEvent}
          .selectedSection=${this._snapshot.selectedWifiSection}
          .setSelectedSection=${(section: WifiSectionId) => this._store.setSelectedWifiSection(section)}
          .showCompletion=${(notice: { tone: "success" | "error"; label: string }, entryId: string) => this._store.showRuntimeCompletion(notice, entryId)}
          .setHubCommandBusy=${(busy: boolean, label?: string | null, entryId?: string) => this._store.setExternalHubCommandBusy(busy, label ?? null, entryId ?? null)}
          .refreshControlPanelState=${() => this._store.loadState({ silent: true })}
          @editor-dirty-changed=${this._handleEditorDirtyChanged}
        ></sofabaton-wifi-commands-tab>
      `;
    } else if (this._snapshot.selectedTab === "backup") {
      const availability = resolveTabAvailability(this._snapshot, "backup");
      activeTab = html`
        <sofabaton-backup-tab
          .loading=${this._snapshot.loading}
          .error=${this._snapshot.loadError}
          .blockedTitle=${availability.kind === "blocked" ? availability.title : null}
          .blockedMessage=${availability.kind === "blocked" ? availability.message : null}
          .hub=${hub}
          .cacheHub=${cacheHub}
          .hass=${this._snapshot.hass}
          .persistentCacheEnabled=${cacheEnabled}
          .hubCommandBusy=${sharedHubCommandBusy}
          .selectedSection=${this._snapshot.selectedBackupSection}
          .setSelectedSection=${(section: BackupSectionId) => this._store.setSelectedBackupSection(section)}
          .setHubCommandBusy=${(busy: boolean, label?: string | null, entryId?: string) => this._store.setExternalHubCommandBusy(busy, label ?? null, entryId ?? null)}
          .refreshControlPanelState=${() => this._store.loadState({ silent: true })}
          @editor-dirty-changed=${this._handleEditorDirtyChanged}
        ></sofabaton-backup-tab>
      `;
    } else if (this._snapshot.selectedTab === "cache") {
      if (this._editingEntity != null) {
        activeTab = html`
          <sofabaton-activities-tab
            .loading=${this._snapshot.loading}
            .error=${this._snapshot.loadError}
            .hub=${hub}
            .hass=${this._snapshot.hass}
            .kind=${this._editingEntity.kind}
            .entityId=${this._editingEntity.id}
            .selectedHubProxyConnected=${proxyClientConnected(this._snapshot.hass, hub)}
            .mqttAvailable=${Boolean(hub?.mqtt_available)}
            .hubCommandBusy=${sharedHubCommandBusy}
            .setHubCommandBusy=${(busy: boolean, label?: string | null, entryId?: string) => this._store.setExternalHubCommandBusy(busy, label ?? null, entryId ?? null)}
            .cacheVersion=${loadedCacheVersionKey(this._snapshot, hub?.entry_id)}
            .refreshControlPanelState=${() => this._store.loadState({ silent: true })}
            .startRefreshAll=${() => this._store.refreshAllForHub()}
            @editor-dirty-changed=${this._handleEditorDirtyChanged}
            @editor-entity-changed=${(event: Event) => {
              // A delivery switch replaced the device on the hub: the editor
              // now holds the replacement, so key the mount on its id.
              const detail = (event as CustomEvent<{ kind?: "activity" | "device"; id?: number }>).detail;
              if (this._editingEntity && detail && Number.isInteger(detail.id)) {
                this._editingEntity = { kind: detail.kind ?? this._editingEntity.kind, id: Number(detail.id) };
              }
            }}
            @editor-exit=${() => {
              this._editingEntity = null;
              this._editorSyncPending = false;
              this.requestUpdate();
            }}
          ></sofabaton-activities-tab>
        `;
      } else {
        activeTab = renderCacheTab({
          loading: this._snapshot.loading,
          error: this._snapshot.loadError,
          hub: cacheHub,
          persistentCacheEnabled: cacheEnabled,
          refreshBusy: hubRefreshing,
          hubCommandBusy: sharedHubCommandBusy,
          activeRefreshLabel: hubActiveRefreshLabel(this._snapshot, hubEntryId),
          selectedSection: this._snapshot.selectedCacheSection,
          openEntity: this._snapshot.openEntity,
          selectedHubProxyConnected: proxyClientConnected(this._snapshot.hass, hub),
          enablingPersistentCache: this._snapshot.pendingSettingKey === "persistent_cache",
          onEnablePersistentCache: () => this.handleSettingToggle("persistent_cache", true),
          onSelectSection: (sectionId) => {
            // Switching between the Activities / Devices lists abandons any
            // pending re-order / add-activity interaction.
            this.resetActivityListInteractions();
            this._store.selectCacheSection(sectionId);
          },
          onToggleEntity: (key) => this._store.toggleEntity(key),
          clickAction: hubClickAction(this._snapshot),
          onItemClick: (item) => this.handleHubItemClick(item),
          onRefreshEntry: (kind, targetId, key) => void this._store.refreshForHub(kind, targetId, key),
          refreshAllSpinning:
            hubActiveRefreshLabel(this._snapshot, hubEntryId) === REFRESH_ALL_KEY,
          onRefreshAll: () => void this._store.refreshAllForHub(),
          onEditActivity: (activityId) => {
            this._editingEntity = { kind: "activity", id: activityId };
            this.requestUpdate();
          },
          onEditDevice: (deviceId) => {
            this._editingEntity = { kind: "device", id: deviceId };
            this.requestUpdate();
          },
          reorderMode: this._reorderMode,
          reorderKind: this._reorderKind,
          reorderIds: this._reorderIds,
          reorderSyncing: this._reorderSyncing,
          reorderError: this._reorderError,
          onStartReorder: (kind) => this.startReorder(kind),
          onCancelReorder: () => this.cancelReorder(),
          onReorderMove: (oldIndex, newIndex) => this.moveReorderItem(oldIndex, newIndex),
          onSyncReorder: () => void this.syncReorder(),
          addActivityOpen: this._addActivityOpen,
          addActivityBusy: this._addActivityBusy,
          addActivityError: this._addActivityError,
          onOpenAddActivity: () => this.openAddActivity(),
          onCloseAddActivity: () => this.closeAddActivity(),
          onConfirmAddActivity: (name) => void this.confirmAddActivity(name),
          addDeviceOpen: this._addDeviceOpen,
          addDeviceBusy: this._addDeviceBusy,
          addDeviceError: this._addDeviceError,
          addDeviceClasses: creatableDeviceClasses(hubLineFor(this._snapshot.hass, hub)),
          hubVersion: hubLineFor(this._snapshot.hass, hub),
          addDeviceClass: this._addDeviceClass,
          onOpenAddDevice: () => this.openAddDevice(),
          onCloseAddDevice: () => this.closeAddDevice(),
          onSelectAddDeviceClass: (deviceClass) => this.selectAddDeviceClass(deviceClass),
          onConfirmAddDevice: (name, deviceClass) => void this.confirmAddDevice(name, deviceClass),
          irEmitterPaired: hubEntryId ? irEmitterLastRead(hubEntryId)?.paired ?? null : null,
          addAppearance: this._addAppearance,
          onAddAppearanceChange: (next) => {
            this._addAppearance = next;
            this.requestUpdate();
          },
        });
      }
    }

    return html`
      <ha-card>
        ${this.renderHubRenameDialog()}
        ${this.renderSidebarRenameDialog()}
        ${this._brokerForm.render()}
        ${this._portsForm.render()}
        <div class="card-inner" style=${heightStyle}>
          ${this.hostedInPanel()
            ? null
            : html`<div class="card-topbar">
            ${this.renderBrandLabel()}
            ${hubs.length > 1
              ? renderHubPicker({
                  interactive: true,
                  open: this._hubPickerOpen,
                  selectedLabel: hub?.name || hub?.entry_id || "",
                  prefixLabel: TOOLS_CARD_STRINGS.card.hubShort,
                  hubs,
                  selectedEntryId: this._snapshot.selectedHubEntryId,
                  onToggle: () => this.toggleHubPicker(),
                  onSelect: (entryId) => {
                    this._hubPickerOpen = false;
                    // The live editor is hub-specific: left open across a
                    // switch it would keep editing the previous hub's
                    // entity id against the new hub's cache. The Wifi
                    // Commands tab stays mounted across a hub switch and
                    // resets its own state (sending dirty=false itself), so
                    // only the unmounting live editor needs the flag
                    // cleared here.
                    if (entryId !== this._snapshot.selectedHubEntryId) {
                      this._editingEntity = null;
                      if (this._snapshot.selectedTab !== "wifi_commands") {
                        this._editorSyncPending = false;
                      }
                    }
                    this.resetActivityListInteractions();
                    this._store.selectHub(entryId);
                  },
                })
              : null}
          </div>`}
          ${renderTabBar({
            selectedTab: this._snapshot.selectedTab,
            toolsMenuOpen: this._toolsMenuOpen,
            onSelect: (tabId) => this.handleTabSelect(tabId),
            onToggleToolsMenu: () => this.toggleToolsMenu(),
            onCloseToolsMenu: () => this.closeToolsMenu(),
          })}
          ${selectedHubConnected ? html`<div class="card-body">${activeTab}</div>` : this.renderHubUnavailable()}
          ${this.renderBottomDock(hub)}
        </div>
      </ha-card>
    `;
  }
}

class SofabatonControlPanelEditor extends HTMLElement {
  private _config: Record<string, unknown> = {};
  private _localeLoading = false;
  private _localeRequestId = 0;

  set hass(value: HassLike) {
    const language = value?.locale?.language ?? value?.language;
    const languageChanged = setToolsCardLanguage(language);
    const requestId = ++this._localeRequestId;
    const shouldLoad = toolsCardLocaleLoader.needsLoad(language);
    const loadingChanged = shouldLoad !== this._localeLoading;
    this._localeLoading = shouldLoad;

    if (shouldLoad) {
      void toolsCardLocaleLoader.ensure(language).then(() => {
        if (requestId !== this._localeRequestId) return;
        this._localeLoading = false;
        this.render();
      });
    }

    if (languageChanged || loadingChanged) {
      this.render();
    }
  }

  setConfig(config: Record<string, unknown>) {
    this._config = config || {};
    this.render();
  }

  connectedCallback() {
    this.render();
  }

  private render() {
    if (this._localeLoading) {
      this.innerHTML = `<div aria-busy="true" style="min-height:48px"></div>`;
      return;
    }
    const height = Number(this._config.card_height ?? 600);
    const adminOnly = this._config.admin_only === true;
    this.innerHTML = `
      <style>
        .editor-row { display: flex; align-items: center; gap: 12px; padding: 8px 0; }
        .editor-row label { flex: 1; font-size: 14px; color: var(--primary-text-color); }
        .editor-row input[type=number] { width: 90px; padding: 6px 8px; border: 1px solid var(--divider-color); border-radius: 6px; background: var(--card-background-color); color: var(--primary-text-color); }
        .editor-hint { font-size: 12px; color: var(--secondary-text-color); padding-bottom: 4px; }
      </style>
      <div class="editor-row">
        <label for="tools-card-height">${TOOLS_CARD_STRINGS.card.editorHeight}</label>
        <input id="tools-card-height" type="number" min="240" step="10" value="${height}" />
      </div>
      <div class="editor-hint">${TOOLS_CARD_STRINGS.card.editorHeightHint}</div>
      <div class="editor-row">
        <label for="tools-card-admin-only">${TOOLS_CARD_STRINGS.card.editorAdminOnly}</label>
        <input id="tools-card-admin-only" type="checkbox" ${adminOnly ? "checked" : ""} />
      </div>
      <div class="editor-hint">${TOOLS_CARD_STRINGS.card.editorAdminOnlyHint}</div>
    `;
    this.querySelector<HTMLInputElement>("#tools-card-admin-only")?.addEventListener("change", (event) => {
      const config = { ...this._config };
      if ((event.currentTarget as HTMLInputElement).checked) config.admin_only = true;
      else delete config.admin_only;
      this.dispatchEvent(new CustomEvent("config-changed", {
        detail: { config },
        bubbles: true,
        composed: true,
      }));
    });
    this.querySelector<HTMLInputElement>("#tools-card-height")?.addEventListener("change", (event) => {
      const value = Number((event.currentTarget as HTMLInputElement).value || 600);
      this.dispatchEvent(new CustomEvent("config-changed", {
        detail: { config: { ...this._config, card_height: value } },
        bubbles: true,
        composed: true,
      }));
    });
  }
}

if (!customElements.get(TOOLS_TYPE)) customElements.define(TOOLS_TYPE, SofabatonControlPanelCard);
if (!customElements.get(EDITOR_TYPE)) customElements.define(EDITOR_TYPE, SofabatonControlPanelEditor);

// Sofabaton integration platforms that own the control entities below.
const SOFABATON_PLATFORMS = new Set(["sofabaton_x1s", "sofabaton_hub"]);
// translation_key values of the hub-control entities that this card manages.
// Set on the Python side (switch.py / button.py / sensor.py) precisely so the
// card picker can recognise them without an async entity-registry lookup.
const TOOLS_CONTROL_TRANSLATION_KEYS = new Set([
  "proxy",
  "hex_logging",
  "wifi_device",
  "find_remote",
  "resync_remote",
  "ip_commands",
  "client",
  "hub_connected",
]);

interface SuggestionHass {
  entities?: Record<
    string,
    { platform?: string; device_id?: string; translation_key?: string } | undefined
  >;
  devices?: Record<
    string,
    { primary_config_entry?: string | null; config_entries?: string[] } | undefined
  >;
}

window.customCards = window.customCards || [];
if (!window.customCards.some((c) => c.type === TOOLS_TYPE)) {
  window.customCards.push({
    type: TOOLS_TYPE,
    // Getters, so the picker shows the active language rather than the
    // English the module saw at load time (CR-X7-2).
    get name() { return TOOLS_CARD_STRINGS.card.pickerName; },
    get description() { return TOOLS_CARD_STRINGS.card.pickerDescription; },
    // No `preview: true`: the "By card" grid renders the *real* card (squished),
    // not renderPreview() — it only honours `preview` in the by-entity flow.
    // Card picker (HA 2026.6+): recommend this card for the hub-control
    // entities, pre-selecting the hub the entity belongs to.
    getEntitySuggestion: (hass: SuggestionHass, entityId: string) => {
      const entry = hass?.entities?.[entityId];
      if (!entry) return null;
      if (!SOFABATON_PLATFORMS.has(String(entry.platform || ""))) return null;
      if (!TOOLS_CONTROL_TRANSLATION_KEYS.has(String(entry.translation_key || "")))
        return null;
      const config: Record<string, unknown> = { type: `custom:${TOOLS_TYPE}` };
      // Resolve the owning hub (config entry) so the panel opens on the right
      // hub for multi-hub setups.
      const device = entry.device_id ? hass?.devices?.[entry.device_id] : undefined;
      const hubEntryId =
        device?.primary_config_entry || device?.config_entries?.[0] || null;
      if (hubEntryId) config.hub = hubEntryId;
      return { config };
    },
  });
}
