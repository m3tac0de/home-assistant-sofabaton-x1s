/**
 * The live entity editor session (docs/internal/live-activity-editor-plan.md,
 * extended to devices).
 *
 * Opened from the Hub tab's Activities or Devices list (wrench button) with
 * `kind` + `entityId` set: it captures that entity's bundle from the
 * structural cache, then hosts the extracted <sofabaton-edit-detail-view>
 * in mode="live". `bundle-change` updates an in-memory `working` clone;
 * changes stay alive while this edit view is active and are written to the
 * hub only through the sync flow (`activity/sync` or `device/sync`).
 * Leaving the editor dispatches `editor-exit` so the host card returns to
 * the Hub tab.
 */
import { LitElement, css, html, nothing } from "lit";
import { operationProgressStyles, renderOperationProgress } from "../components/operation-progress";
import type {
  BackupBundlePayload,
  BackupProgressEvent,
  ControlPanelHubState,
  HassLike,
  IrPayloadForeignFormat,
  RfBand,
  WifiEvent,
} from "../shared/ha-context";
import { ControlPanelApi } from "../shared/api/control-panel-api";
import { formatError } from "../shared/utils/control-panel-selectors";
import { localizeBackendProgress, localizeWifiSyncFailure } from "../shared/utils/backend-state-localization";
import { TOOLS_CARD_STRINGS } from "../strings";
import {
  bundleDeviceBrand,
  bundleDeviceClass,
  bundleDeviceExtras,
  graftDeviceIntoBundle,
  isWifiEventsBrand,
  managedWifiDeviceKey,
  replayDeviceEntryEdits,
  reconcileActivityPowerMacros,
  removeBundleDevice,
  retireWifiEventLongRecords,
  rewriteWifiEventPlaceholderRefs,
} from "./backup-state";
import type { DeliveryHost, IrEmitterHost, IrLearnHost, WifiEventsHost } from "./edit-detail-view";
import "./edit-detail-view";
import "../components/refresh-cache-button";
import { rebaseBundle } from "./bundle-rebase";

// "list" is the idle stage: no capture running yet (waiting on guards) or the
// session is winding down after an exit.
type ActivitiesStage = "list" | "capturing" | "editing" | "syncing" | "sync_failed" | "needs_refresh" | "deleting";

const S = TOOLS_CARD_STRINGS.activities;
/** After the hub's work ends, its last rows land a moment later (the card
 *  reloads the hub's rows at the end): an editor held during the work
 *  waits this long for them, then follows once. */
const FOLLOW_SETTLE_MS = 600;
/** The reserved Wifi Events record's store key (command_config.py). */
const WIFI_EVENTS_DEVICE_KEY = "haevents";

class SofabatonActivitiesTab extends LitElement {
  static properties = {
    hass: { attribute: false },
    hub: { attribute: false },
    refreshControlPanelState: { attribute: false },
    startRefreshAll: { attribute: false },
    kind: { type: String },
    entityId: { type: Number },
    loading: { type: Boolean },
    error: { type: String },
    blockedTitle: { type: String },
    blockedMessage: { type: String },
    selectedHubProxyConnected: { type: Boolean },
    mqttAvailable: { type: Boolean },
    hubCommandBusy: { type: Boolean },
    setHubCommandBusy: { attribute: false },
    cacheVersion: { type: String },
    _stage: { state: true },
    _changedElsewhere: { state: true },
    _entityId: { state: true },
    _baseline: { state: true },
    _working: { state: true },
    _captureError: { state: true },
    _dirty: { state: true },
    _eventsRecordNeedsSync: { state: true },
    _deleteError: { state: true },
    _exitConfirmOpen: { state: true },
    _syncProgress: { state: true },
    _syncMessage: { state: true },
    _pendingTransport: { state: true },
    _syncError: { state: true },
    _syncFailedAt: { state: true },
  };

  static styles = [operationProgressStyles, css`
    :host {
      display: flex;
      flex: 1;
      min-height: 0;
      flex-direction: column;
    }
    .tab-panel { flex: 1; min-height: 0; display: flex; flex-direction: column; padding: 16px; gap: 14px; overflow: hidden; }
    .tab-panel--flush { padding: 0; }
    .state { flex: 1; display: flex; align-items: center; justify-content: center; color: var(--secondary-text-color); }
    .state.error { color: var(--error-color, #db4437); }
    .guard-state {
      flex: 1;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: 10px;
      padding: 24px 16px;
      text-align: center;
      color: var(--secondary-text-color);
      line-height: 1.6;
    }
    .guard-icon { color: var(--secondary-text-color); }
    .guard-icon ha-icon { --mdc-icon-size: 40px; }
    .guard-title { color: var(--primary-text-color); font-size: 16px; font-weight: 700; }
    .guard-sub { max-width: 360px; font-size: 13px; }
    .capture-error {
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 12px;
      padding: 24px 16px;
      text-align: center;
      color: var(--secondary-text-color);
      line-height: 1.55;
    }
    .capture-error-title { color: var(--primary-text-color); font-size: 16px; font-weight: 700; }
    .action-row { display: flex; gap: 8px; flex-wrap: wrap; justify-content: center; }
    .btn {
      border: 1px solid var(--divider-color);
      border-radius: calc(var(--ha-card-border-radius, 12px) * 0.85);
      background: transparent;
      color: var(--primary-text-color);
      font: inherit;
      font-weight: 700;
      padding: 8px 14px;
      cursor: pointer;
    }
    .btn:hover { border-color: color-mix(in srgb, var(--primary-color) 55%, var(--divider-color)); }
    .btn-primary { border-color: var(--primary-color); background: color-mix(in srgb, var(--primary-color) 18%, transparent); }
    .editing-shell { flex: 1; min-height: 0; display: flex; flex-direction: column; }
    .editing-shell sofabaton-edit-detail-view { flex: 1; min-height: 0; display: flex; }
    .notice-banner {
      display: flex;
      align-items: center;
      gap: 12px;
      padding: 8px 14px;
      border-bottom: 1px solid var(--divider-color);
      background: color-mix(in srgb, var(--primary-color) 8%, var(--ha-card-background, var(--card-background-color)));
      color: var(--primary-text-color);
      font-size: 13px;
    }
    .notice-banner-text { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .notice-banner-btn {
      flex: 0 0 auto;
      border: 1px solid var(--divider-color);
      border-radius: 999px;
      background: transparent;
      color: var(--sb-accent-text, var(--primary-color));
      font: inherit;
      font-weight: 700;
      padding: 4px 12px;
      cursor: pointer;
    }
    .notice-banner-btn:hover { border-color: var(--primary-color); }
    .delete-error-banner { background: color-mix(in srgb, var(--error-color, #db4437) 12%, var(--ha-card-background, var(--card-background-color))); }
    .delete-error-banner .notice-banner-text { display: inline-flex; align-items: center; gap: 6px; color: var(--error-color, #db4437); }
    .delete-error-banner ha-icon { --mdc-icon-size: 18px; }
    .changed-elsewhere-banner .notice-banner-text { display: inline-flex; align-items: center; gap: 6px; white-space: normal; }
    .changed-elsewhere-banner ha-icon { --mdc-icon-size: 18px; flex: 0 0 auto; }
    .btn-danger { border-color: color-mix(in srgb, var(--error-color, #db4437) 55%, var(--divider-color)); color: var(--error-color, #db4437); }
    .btn-danger:hover { border-color: var(--error-color, #db4437); background: color-mix(in srgb, var(--error-color, #db4437) 12%, transparent); }
    /* Exit-confirm and delete dialogs (§4.4). */
    .modal-backdrop { position: fixed; inset: 0; z-index: 9999; display: flex; align-items: center; justify-content: center; padding: max(18px, var(--sb-dialog-top, 8px)) 18px 18px; background: rgba(0, 0, 0, 0.52); }
    .dialog {
      width: min(640px, calc(100vw - 36px));
      max-height: min(82vh, 820px, 100%);
      display: flex;
      flex-direction: column;
      border-radius: calc(var(--ha-card-border-radius, 12px) * 1.33);
      border: 1px solid var(--divider-color);
      background: var(--sb-dialog-surface, var(--ha-dialog-surface-background, var(--mdc-theme-surface, var(--card-background-color, var(--primary-background-color, #fff)))));
      position: relative; isolation: isolate;
      box-shadow: var(--ha-card-box-shadow, 0 8px 28px rgba(0,0,0,0.28));
      overflow: hidden;
    }
    .dialog::before { content: ""; position: absolute; inset: 0; z-index: -1; border-radius: inherit; pointer-events: none; -webkit-backdrop-filter: var(--sb-dialog-backdrop-filter, none); backdrop-filter: var(--sb-dialog-backdrop-filter, none); }
    .dialog--small { width: min(460px, calc(100vw - 36px)); }
    .dialog-header, .dialog-footer { display: flex; align-items: center; gap: 12px; padding: 14px 16px; }
    .dialog-header { border-bottom: 1px solid var(--divider-color); }
    .dialog-title { font-size: 16px; font-weight: 700; flex: 1; color: var(--primary-text-color); }
    .dialog-close {
      width: 34px; height: 34px; display: inline-flex; align-items: center; justify-content: center;
      border: 1px solid var(--divider-color); border-radius: calc(var(--ha-card-border-radius, 12px) * 0.7);
      background: var(--ha-card-background, var(--card-background-color)); color: var(--secondary-text-color); cursor: pointer;
    }
    .dialog-close:hover { border-color: var(--primary-color); color: var(--primary-text-color); }
    .dialog-body { padding: 16px; display: flex; flex-direction: column; gap: 14px; overflow-y: auto; }
    .dialog-text { font-size: 14px; line-height: 1.55; color: var(--primary-text-color); }
    .dialog-footer { border-top: 1px solid var(--divider-color); justify-content: space-between; }
    .dialog-footer-actions { display: flex; gap: 8px; }
    /* Viewport, not container: these dialogs are position: fixed over the
       whole window, so a narrow card on a wide screen should still get the
       centered floating dialog rather than the full-bleed phone sheet. */
    @media (max-width: 640px) {
      .modal-backdrop { padding: var(--sb-dialog-top, 8px) 0 0; align-items: flex-start; }
      .dialog, .dialog--small { width: 100%; max-height: 100%; border-radius: 0; }
    }
  `];

  hass: HassLike | null = null;
  hub: ControlPanelHubState | null = null;
  refreshControlPanelState?: (() => Promise<unknown> | void) | null;
  /**
   * Store-routed whole-hub cache refresh (refreshAllForHub). Forwarded to the
   * embedded refresh buttons so the bottom dock shows progress/completion and
   * hub state reloads when the refresh finishes.
   */
  startRefreshAll?: (() => Promise<string | null>) | null;
  /** What is being edited; the host sets both before mounting. */
  kind: "activity" | "device" = "activity";
  entityId: number | null = null;
  loading = false;
  error: string | null = null;
  blockedTitle: string | null = null;
  blockedMessage: string | null = null;
  selectedHubProxyConnected = false;
  /** MQTT delivery can be offered for this hub (control-panel state). */
  mqttAvailable = false;
  /** Another hub operation runs (the card's shared lock). */
  hubCommandBusy = false;
  /** Hold the shared lock and its dock line (the delivery Test). */
  setHubCommandBusy: ((busy: boolean, label?: string | null, entryId?: string) => void) | null = null;
  /** The version of the hub's cache rows the card holds
   *  (loadedCacheVersionKey): when it moves, an open editor follows. */
  cacheVersion = "";

  private _stage: ActivitiesStage = "list";
  private _entityId: number | null = null;
  private _baseline: BackupBundlePayload | null = null;
  private _working: BackupBundlePayload | null = null;
  private _captureError: string | null = null;
  private _dirty = false;
  /** Device editor on the Wifi Events device whose record waits for a
   *  sync (e.g. a deploy from before the single-record model): Sync is
   *  offered even without edits and runs the events deploy first
   *  (docs/internal/wifi-events-single-record-plan.md §3.4). */
  private _eventsRecordNeedsSync = false;
  private _deleteError: string | null = null;
  private _exitConfirmOpen = false;
  private _syncProgress: BackupProgressEvent | null = null;
  /** A ready-localized busy line that replaces the entity-sync progress
   *  (the delivery switch runs a Wifi deploy, not an entity sync). */
  private _syncMessage: string | null = null;
  /** The device editor's delivery pick, applied by the next Sync (a
   *  replace of the device on the hub; wifi-events-transport-plan). */
  private _pendingTransport: "mqtt" | "http" | null = null;
  private _syncError: string | null = null;
  private _syncFailedAt: string | null = null;
  /** The cacheVersion the baseline was captured at. */
  private _capturedVersion = "";
  private _rebasing = false;
  /** Work on the hub held this editor back; it follows once it settles. */
  private _heldForWork = false;
  private _settleTimer: ReturnType<typeof setTimeout> | null = null;
  /** An edit of the user's was also changed elsewhere; theirs was kept. */
  private _changedElsewhere = false;

  private _progressUnsub: (() => void) | null = null;
  private _exitAfterSync = false;
  // Which requested activityId we already auto-opened, so returning to the
  // idle stage (close) doesn't immediately re-capture the same activity.
  private _autoOpenedEntityId: number | null = null;
  // entry_id of the hub the current stage belongs to. The `hub` prop
  // is a fresh object on every control_panel/state refresh, so we key reset
  // decisions on the entry_id — not object identity — to avoid tearing down
  // an in-flight capture/edit whenever state refreshes.
  private _hubEntryId: string | null = null;
  // Last dirty value announced to the host via `editor-dirty-changed`, so
  // the event only fires on transitions.
  private _dirtyDockNotified = false;

  disconnectedCallback(): void {
    super.disconnectedCallback();
    this._teardownProgressSubscription();
    this._clearSettle();
  }

  protected updated(changed: Map<string, unknown>) {
    if (changed.has("hub")) {
      const nextEntryId = this.hub?.entry_id ?? null;
      // Only a *real* hub switch (entry_id change) resets the tab. The `hub`
      // prop object changes on every state refresh — including the one our
      // own capture triggers — so keying off object identity here would yank
      // the user out of an in-flight capture/edit and back to the list.
      if (this._hubEntryId !== null && nextEntryId !== this._hubEntryId) {
        this._teardownProgressSubscription();
        this._resetToList();
      }
      this._hubEntryId = nextEntryId;
    }
    this._maybeAutoOpen();
    if (changed.has("cacheVersion") || changed.has("_stage") || changed.has("hub")) this._maybeFollowCache();
    this._notifyDirtyDock();
  }

  // ── Following the cache ─────────────────────────────────────────────
  // The editor's baseline is the cache as captured. When the cache moves
  // (another tab, a refresh, a write elsewhere) the editor follows it: a
  // clean editor re-captures, a dirty one keeps the user's edits on top of
  // the new capture (bundle-rebase.ts). Never mid sync, delete or capture:
  // those end in their own re-capture. Nor while the hub works for someone
  // else: the cache passes through partial states then (a command re-read
  // clears the table before it refills), so the editor follows once, when
  // the work has ended (the card reloads the hub's rows at that moment).

  private _maybeFollowCache() {
    if (this._stage !== "editing" || this._rebasing) return;
    if (this.hub?.runtime_state?.kind === "operation_running") {
      this._heldForWork = true;
      this._clearSettle();
      return;
    }
    if (this._heldForWork) {
      // Restarted by every version that lands within the window.
      this._clearSettle();
      this._settleTimer = setTimeout(() => {
        this._settleTimer = null;
        this._heldForWork = false;
        this._maybeFollowCache();
      }, FOLLOW_SETTLE_MS);
      return;
    }
    const version = String(this.cacheVersion || "");
    if (!version || version === this._capturedVersion) return;
    void this._followCache(version);
  }

  private _clearSettle() {
    if (this._settleTimer) clearTimeout(this._settleTimer);
    this._settleTimer = null;
  }

  private async _followCache(version: string) {
    if (!this.hub || this._entityId == null) return;
    const entityId = this._entityId;
    this._rebasing = true;
    try {
      const res = await this.api().getStructuralBundle(this.hub.entry_id);
      const fresh = res?.bundle ?? null;
      // The editor moved on meanwhile (sync, close, another entity).
      if (this._stage !== "editing" || this._entityId !== entityId) return;
      this._capturedVersion = version;
      if (!fresh) return;
      if (!this._bundleHasEntity(fresh, entityId)) {
        // Deleted elsewhere: nothing left to edit.
        if (this._hasUnsynced()) this._stage = "needs_refresh";
        else this._resetToList();
        return;
      }
      await this._rebaseOnto(fresh);
    } catch {
      /* keep editing what we have; the next change tries again */
    } finally {
      this._rebasing = false;
      // A newer version may have come in while this one was fetched.
      this._maybeFollowCache();
    }
  }

  private _bundleHasEntity(bundle: BackupBundlePayload, entityId: number): boolean {
    const entries = (this.kind === "device" ? bundle.devices : bundle.activities) ?? [];
    return entries.some((candidate) => Number(candidate.device?.device_id) === entityId);
  }

  /** Make `fresh` the baseline and carry the user's edits over to it. */
  private async _rebaseOnto(fresh: BackupBundlePayload) {
    if (!this._baseline || !this._working) return;
    const eventsGrafted = this._eventsGrafted();
    if (!this._dirty) {
      this._baseline = fresh;
      this._working = structuredClone(fresh);
    } else {
      const { bundle, overlap } = rebaseBundle(this._baseline, this._working, fresh);
      this._baseline = fresh;
      this._working = bundle;
      if (overlap) this._changedElsewhere = true;
    }
    // The staged Wifi Events block is the editor's own, not the cache's.
    if (eventsGrafted) await this._graftWifiEventsDevice({ forceRefresh: true });
    this._recomputeDirty();
  }

  /** A sync that failed may still have landed part of its writes (the
   *  backend reads the entity back into the cache before it reports the
   *  failure). Rebase onto that, keeping the user's edits on top: a retry
   *  then writes only what is still missing and passes its stale check,
   *  and later edits see what landed. */
  private async _rebaseAfterFailure() {
    if (!this.hub || this._entityId == null) return;
    const entityId = this._entityId;
    const version = String(this.cacheVersion || "");
    try {
      const res = await this.api().getStructuralBundle(this.hub.entry_id);
      const fresh = res?.bundle ?? null;
      if (!fresh || this._stage !== "sync_failed" || this._entityId !== entityId) return;
      if (!this._bundleHasEntity(fresh, entityId)) return;
      await this._rebaseOnto(fresh);
      this._capturedVersion = version;
    } catch {
      /* the failure screen still offers Reload from hub */
    }
  }

  // Tell the host card whether this editor holds changes that only a sync
  // will persist, so its bottom dock can show the dirty banner. "editing"
  // and "sync_failed" are the stages where unsynced changes sit idle;
  // during "syncing" the dock already narrates the running operation.
  private _dockSyncNotified = false;

  /** The host dock's Sync button: the same sync the editor's header starts. */
  syncFromDock() {
    if (this._stage === "editing") void this._requestSync();
  }

  private _notifyDirtyDock() {
    const dirty = this._hasUnsynced() && (this._stage === "editing" || this._stage === "sync_failed");
    // The dock's Sync button is the header's: offered while the editor itself is on screen.
    const canSync = dirty && this._stage === "editing";
    if (dirty === this._dirtyDockNotified && canSync === this._dockSyncNotified) return;
    this._dirtyDockNotified = dirty;
    this._dockSyncNotified = canSync;
    this.dispatchEvent(new CustomEvent("editor-dirty-changed", {
      detail: { dirty, canSync },
      bubbles: true,
      composed: true,
    }));
  }

  // Direct-open: capture the requested entity as soon as the guards clear.
  // Runs once per requested id — a close (back to the idle stage) must not
  // re-capture; the host tears the element down on `editor-exit`.
  private _maybeAutoOpen() {
    const requested = this.entityId == null ? null : Number(this.entityId);
    if (requested == null || !Number.isFinite(requested)) return;
    if (this._stage !== "list" || this._autoOpenedEntityId === requested) return;
    if (this._openBlocked()) return;
    this._autoOpenedEntityId = requested;
    void this._startCapture(requested);
  }

  private _openBlocked() {
    return !!this.hub?.firmware_unsupported
      || this.selectedHubProxyConnected
      || this._isProgressRunning(this.hub?.active_backup_operation ?? null);
  }

  private api() {
    if (!this.hass) throw new Error(TOOLS_CARD_STRINGS.common.homeAssistantUnavailable);
    return new ControlPanelApi(this.hass);
  }

  // ── Live command-payload editing (host-provided I/O) ────────────────
  // The detail view is hass-free, so it delegates the on-demand blob fetch
  // and the Test playback to these callbacks. The fetch is per-command (not
  // part of the structural cache), so payloads only leave the hub when the
  // user actually opens the payload editor.
  private _fetchCommandPayload = async (deviceId: number, commandId: number) => {
    if (!this.hub) return null;
    const response = await this.api().fetchBlob(this.hub.entry_id, deviceId, commandId);
    const commands = response.commands ?? [];
    const command = commands.find((c) => Number(c.command_id) === Number(commandId)) ?? commands[0];
    const dataHex = String(command?.command_blob ?? "").trim();
    if (!command || !dataHex) return null;
    return { dataHex, decoded: command.decoded ?? null, libraryType: command.library_type ?? null };
  };

  // The delivery pill of a managed Wifi device: it reads and tests through
  // Home Assistant itself; the editor stays hass-free.
  private _deliveryHost: DeliveryHost = {
    hass: () => this.hass ?? null,
    hubEntryId: () => String(this.hub?.entry_id ?? ""),
    canSwitch: () => this.hub?.broker_setup_available === true,
    locked: () => Boolean(this.hubCommandBusy),
    setBusy: (busy, label) => this.setHubCommandBusy?.(busy, label, String(this.hub?.entry_id ?? "") || undefined),
  };

  // The IR pill of an X2 IR device: it reads the paired remotes and
  // repeaters through Home Assistant itself; the routing the hub has is the
  // captured baseline's (the pending state and Undo).
  private _irEmitterHost: IrEmitterHost = {
    hass: () => this.hass ?? null,
    hubEntryId: () => String(this.hub?.entry_id ?? ""),
    baselineExtras: (deviceId) => bundleDeviceExtras(this._baseline, deviceId),
    locked: () => Boolean(this.hubCommandBusy),
    setBusy: (busy, label) => this.setHubCommandBusy?.(busy, label, String(this.hub?.entry_id ?? "") || undefined),
  };

  private _testCommandPayload = async (hex: string, band: RfBand | null = null) => {
    if (!this.hub) throw new Error(TOOLS_CARD_STRINGS.errors.noHubSelectedLong);
    await this.api().playIrBlob(this.hub.entry_id, hex, band);
  };

  // Foreign IR codes (Unfolded Circle HEX) are rendered on the backend;
  // the view only detects the shape and shows the result.
  private _convertForeignPayload = (text: string, format: IrPayloadForeignFormat) =>
    this.api().convertIrPayload(text, format);

  // ── Payload-editor learn mode (IR9) ─────────────────────────────────
  // Hub learn = one WS subscription per attempt (unsubscribe cancels the
  // hub window); the HA inbox = a subscription onto the emitter intercept
  // ring; consumer discovery = a one-shot lookup that gates the HA option.
  private _irLearnFacade: IrLearnHost = {
    learnFromHub: async (onEvent, timeoutS, band) => {
      if (!this.hub) throw new Error(TOOLS_CARD_STRINGS.errors.noHubSelectedLong);
      return this.api().subscribeIrLearn(this.hub.entry_id, timeoutS, onEvent, band ?? null);
    },
    subscribeEmissions: async (onEvent) => {
      if (!this.hub) throw new Error(TOOLS_CARD_STRINGS.errors.noHubSelectedLong);
      return this.api().subscribeIrEmissions(
        this.hub.entry_id,
        (event) => onEvent(Array.isArray(event?.emissions) ? event.emissions : []),
      );
    },
    consumers: async () => {
      if (!this.hub) throw new Error(TOOLS_CARD_STRINGS.errors.noHubSelectedLong);
      return this.api().getIrEmitterConsumers(this.hub.entry_id);
    },
  };

  // ── Capture flow (§4.2) — sourced from the blob-free structural cache ──
  // Read the structural hub_bundle the backend assembles on demand from the
  // canonical persistent cache (per-entity refreshes and syncs update it in
  // place; payloads carry a per-entity `fetched_at`). If it's missing —
  // meaning no structural refresh has ever run — prompt the user to refresh.
  // While editing, this bundle *is* the truth — the editor never
  // second-guesses whether the hub has since changed. That reconciliation
  // happens once, authoritatively, at sync time (the backend stale
  // pre-flight).

  // ── Wifi Events facade for the Add dialogs (plan §4) ────────────────
  // The detail view is hass-free; this host owns the WS calls AND the
  // bundle grafting (both `_baseline` and `_working` must gain the
  // deployed events-device block: the sync validator's baseline
  // grandfathering depends on it).

  /** The hub the Wifi Events calls address: its config entry, never the
   *  remote entity (a disabled remote entity must not hide the events). */
  private _wifiEventsHubId(): string {
    return String(this.hub?.entry_id || "").trim();
  }

  /** A stable positive device id for the not-yet-deployed events device
   *  (W7). It must be POSITIVE — the bundle-edit helpers reject id 0 /
   *  negatives as "no device", which would silently drop a first-ever
   *  event's ref — and must not collide with a real device, so it is the
   *  lowest free id in the source-device range (1..0x63). Cached for the
   *  session; the Sync flow rewrites it to the hub-assigned id in phase 1. */
  private _wifiEventsPlaceholderId: number | null = null;
  private _placeholderDeviceId(): number {
    if (this._wifiEventsPlaceholderId != null) return this._wifiEventsPlaceholderId;
    const used = new Set<number>();
    for (const bundle of [this._baseline, this._working]) {
      for (const entry of bundle?.devices ?? []) used.add(Number(entry?.device?.device_id ?? -1));
    }
    let id = 1;
    while (id < 0x64 && used.has(id)) id += 1;
    this._wifiEventsPlaceholderId = id;
    return id;
  }

  /** Fill each event's `device_id` with the real deployed id, or the
   *  session placeholder when the device isn't deployed yet — so every
   *  ref the Add dialogs insert addresses a positive device id. */
  private _withEventDeviceIds(events: WifiEvent[], deviceId: number | null): WifiEvent[] {
    const id = deviceId ?? this._placeholderDeviceId();
    return events.map((event) => ({ ...event, device_id: event.device_id ?? id }));
  }

  /** Synthetic device block for the events device (real id when deployed,
   *  else the placeholder) carrying every STAGED event's record, so refs
   *  resolve for display and the scope guard stays
   *  balanced (grafted into BOTH bundles). The Sync flow retires it for
   *  the real deployed block after phase 1. */
  private _syntheticEventsBlock(events: WifiEvent[], deviceId: number) {
    return {
      device: {
        device_id: deviceId,
        name: "Wifi Events",
        brand: "m3-haevents-staged0000000",
        device_class: "wifi_ip",
      },
      commands: events.map((event) => ({ command_id: event.command_id, name: event.name })),
    } as never;
  }

  /** Graft the events device into BOTH bundles from the STAGED event list
   *  (W7). The list is the source of truth: with full deferral, a
   *  just-created event is not on the hub yet, so the deployed structural
   *  block would lack its command records — building the block from the
   *  events list instead keeps new events' favorites/bindings/steps
   *  resolvable in the UI immediately, before any sync. The synthetic
   *  block carries every configured event's record; the real deployed
   *  block replaces it on the post-sync rebase (and, for the
   *  first-ever event, in the Sync flow's placeholder swap). */
  private async _graftWifiEventsDevice(options: { forceRefresh?: boolean } = {}): Promise<BackupBundlePayload | null> {
    if (!this.hub) return this._working;
    if (this._eventsGrafted() && !options.forceRefresh) return this._working;
    const entityId = this._wifiEventsHubId();
    const state = entityId ? await this.api().listWifiEvents(entityId) : { events: [] };
    const blockId = state.device_id ?? this._placeholderDeviceId();
    const entry = this._syntheticEventsBlock(state.events ?? [], blockId);
    this._baseline = graftDeviceIntoBundle(this._baseline, entry as never);
    this._working = graftDeviceIntoBundle(this._working, entry as never);
    return this._working;
  }

  /** The working bundle carries the staged events block (or the deployed
   *  events device). */
  private _eventsGrafted(): boolean {
    return (this._working?.devices ?? []).some(
      (entry) => isWifiEventsBrand(String(entry?.device?.brand ?? ""))
        || Number(entry?.device?.device_id ?? -1) === this._wifiEventsPlaceholderId,
    );
  }

  private _wifiEventsFacade: WifiEventsHost = {
    list: async (): Promise<WifiEvent[]> => {
      const entityId = this._wifiEventsHubId();
      if (!entityId) return [];
      const res = await this.api().listWifiEvents(entityId);
      return this._withEventDeviceIds(res.events ?? [], res.device_id ?? null);
    },
    create: async (name: string) => {
      // W7 full deferral: a pure store allocation — instant, no deploy.
      // The Sync press runs the events-record deploy as phase 1.
      const entityId = this._wifiEventsHubId();
      if (!entityId) throw new Error(TOOLS_CARD_STRINGS.backup.wifiEventCreateFailed);
      const res = await this.api().createWifiEvent(entityId, name);
      const filled = this._withEventDeviceIds(res?.events ?? [], res?.device_id ?? null);
      const full = filled.find((item) => item.slot_index === res?.event?.slot_index)
        ?? this._withEventDeviceIds([res?.event as unknown as WifiEvent], res?.device_id ?? null)[0];
      const bundle = await this._graftWifiEventsDevice({ forceRefresh: true });
      return { event: full, bundle };
    },
    ensureGrafted: async () => this._graftWifiEventsDevice(),
  };

  /** W7 phase 1 of the Sync press: deploy the events record when it is
   *  out-of-step, then resolve placeholder refs to the real device id and
   *  swap the synthetic block for the deployed one in both bundles.
   *  Returns false (with `_syncProgress` set) when phase 1 fails. */
  private async _syncWifiEventsPhase(): Promise<boolean> {
    const entityId = this._wifiEventsHubId();
    if (!entityId || this._entityId == null || !this.hub) return true;
    const placeholderId = this._wifiEventsPlaceholderId;
    const referencesEvents = (bundle: BackupBundlePayload | null): boolean => {
      const eventDeviceIds = new Set<number>();
      if (placeholderId != null) eventDeviceIds.add(placeholderId);
      for (const entry of bundle?.devices ?? []) {
        if (isWifiEventsBrand(String(entry?.device?.brand ?? ""))) {
          eventDeviceIds.add(Number(entry?.device?.device_id ?? -1));
        }
      }
      const activity = (bundle?.activities ?? []).find(
        (candidate) => Number(candidate?.device?.device_id ?? -1) === Number(this._entityId),
      );
      if (!activity) return false;
      const refs = [
        ...(activity.favorite_slots ?? []).map((slot) => slot?.device_id),
        ...(activity.button_bindings ?? []).flatMap((binding) => [
          binding?.device_id, binding?.long_press_device_id,
        ]),
        ...(activity.macros ?? []).flatMap((macro) =>
          (macro?.steps ?? []).map((step) => step?.device_id)),
      ];
      return refs.some((value) => value != null && eventDeviceIds.has(Number(value)));
    };
    if (!referencesEvents(this._working)) return true;
    // The deployed events device the bundles were captured with (not the
    // placeholder of a first-ever event).
    const capturedEventsId = (this._baseline?.devices ?? [])
      .map((entry) => entry?.device)
      .filter((device) => isWifiEventsBrand(String(device?.brand ?? "")))
      .map((device) => Number(device?.device_id ?? -1))
      .find((id) => id > 0 && id !== placeholderId) ?? null;

    let state = await this.api().listWifiEvents(entityId);
    const hasPlaceholder = placeholderId != null && (this._working?.devices ?? []).some(
      (entry) => Number(entry?.device?.device_id ?? -1) === placeholderId,
    );
    const deployed = state.record_needs_sync || (hasPlaceholder && state.device_id == null);
    if (deployed) {
      this._syncProgress = { message: S.wifiEventsPhaseMessage } as BackupProgressEvent;
      try {
        state = await this.api().syncWifiEvents(entityId);
      } catch (error) {
        this._syncError = formatError(error);
        this._syncFailedAt = null;
        this._syncProgress = null;
        this._stage = "sync_failed";
        return false;
      }
    }
    const realId = state.device_id;
    // A replace deploy recreated the device under a new id (no deploy
    // snapshot to update in place, e.g. after a backup restore; a transport
    // switch) and moved every reference onto it, in every activity, in
    // place. Follow it in both bundles first: the baseline must match the
    // hub again, or this activity's stale preflight refuses the sync and the
    // user's new shortcut is never written (Marcel's X1, 2026-10-14).
    if (deployed && realId != null && capturedEventsId != null && realId !== capturedEventsId) {
      await this._followWifiEventsDeviceReplace(capturedEventsId, realId);
    }
    // The deploy may have retired the long records of the old layout and
    // moved every reference to one onto its event, in every activity.
    // Follow it in both bundles, or this activity's stale preflight and
    // diff would still hold the deleted records.
    if (deployed && realId != null) this._retireWifiEventLongRecords(realId, state.slot_count);
    if (hasPlaceholder && placeholderId != null && realId != null) {
      const res = await this.api().getStructuralBundle(this.hub.entry_id);
      const entry = (res?.bundle?.devices ?? []).find(
        (candidate) => Number(candidate?.device?.device_id ?? -1) === realId,
      );
      const activityId = Number(this._entityId);
      for (const key of ["_baseline", "_working"] as const) {
        let bundle = this[key];
        bundle = removeBundleDevice(bundle, placeholderId);
        if (entry) bundle = graftDeviceIntoBundle(bundle, entry);
        if (key === "_working") {
          bundle = rewriteWifiEventPlaceholderRefs(bundle, activityId, realId, placeholderId);
          bundle = bundle ? reconcileActivityPowerMacros(bundle, activityId) : bundle;
        }
        this[key] = bundle;
      }
      // The placeholder is retired; a later event in the same session (now
      // that the device is deployed) uses the real id.
      this._wifiEventsPlaceholderId = null;
    }
    return true;
  }

  /** Follow a replace deploy of the Wifi Events device (old id -> new id)
   *  in the baseline and the working bundle: the device block is swapped for
   *  the deployed one and every activity's references move to the new id,
   *  as the hub-side retarget did. The user's own edits stay as they are. */
  private async _followWifiEventsDeviceReplace(oldId: number, newId: number) {
    const res = await this.api().getStructuralBundle(this.hub!.entry_id);
    const entry = (res?.bundle?.devices ?? []).find(
      (candidate) => Number(candidate?.device?.device_id ?? -1) === newId,
    );
    for (const key of ["_baseline", "_working"] as const) {
      let bundle = removeBundleDevice(this[key], oldId);
      if (entry) bundle = graftDeviceIntoBundle(bundle, entry);
      for (const activity of bundle?.activities ?? []) {
        bundle = rewriteWifiEventPlaceholderRefs(bundle, Number(activity?.device?.device_id ?? -1), newId, oldId);
      }
      this[key] = bundle;
    }
    this._recomputeDirty();
  }

  /** Apply the hub-side long-record retirement to the baseline and the
   *  working bundle alike: the user's own edits (the diff) stay as they are. */
  private _retireWifiEventLongRecords(deviceId: number, slotCount: number | undefined) {
    if (!(Number(slotCount) > 0)) return;
    this._baseline = retireWifiEventLongRecords(this._baseline, deviceId, Number(slotCount));
    this._working = retireWifiEventLongRecords(this._working, deviceId, Number(slotCount));
    this._recomputeDirty();
  }

  /** True when the captured device is the Wifi Events device. */
  private _isWifiEventsDevice(bundle: BackupBundlePayload | null, entityId: number): boolean {
    const entry = (bundle?.devices ?? []).find(
      (candidate) => Number(candidate?.device?.device_id ?? -1) === Number(entityId),
    );
    return isWifiEventsBrand(String(entry?.device?.brand ?? ""));
  }

  /** Device editor on the Wifi Events device: run the events deploy the
   *  record waits for, then follow it in both bundles. Returns false (with
   *  the failure staged) when the deploy fails. */
  private async _syncWifiEventsDevice(): Promise<boolean> {
    const hubId = this._wifiEventsHubId();
    if (!hubId || this._entityId == null) return true;
    this._syncProgress = { message: S.wifiEventsPhaseMessage } as BackupProgressEvent;
    let state;
    try {
      state = await this.api().syncWifiEvents(hubId);
    } catch (error) {
      this._syncError = formatError(error);
      this._syncFailedAt = null;
      this._syncProgress = null;
      this._stage = "sync_failed";
      return false;
    }
    this._eventsRecordNeedsSync = Boolean(state.record_needs_sync);
    if (state.device_id !== this._entityId) {
      // A replace deploy recreated the device under a new id: this editor's
      // entity is gone.
      this._syncProgress = null;
      this._stage = "needs_refresh";
      return false;
    }
    this._retireWifiEventLongRecords(this._entityId, state.slot_count);
    return true;
  }

  private _startCapture = async (entityId: number) => {
    if (!this.hub || !this.hass) return;
    this._entityId = entityId;
    this._wifiEventsPlaceholderId = null;
    this._captureError = null;
    this._changedElsewhere = false;
    this._stage = "capturing";
    try {
      this._capturedVersion = String(this.cacheVersion || "");
      const res = await this.api().getStructuralBundle(this.hub.entry_id);
      const bundle = res?.bundle ?? null;
      const entries = (this.kind === "device" ? bundle?.devices : bundle?.activities) ?? [];
      const hasEntity = !!bundle && entries.some(
        (candidate) => Number(candidate.device?.device_id) === entityId,
      );
      if (!bundle || !hasEntity) {
        this._stage = "needs_refresh";
        return;
      }
      this._baseline = bundle;
      this._working = structuredClone(bundle);
      this._dirty = false;
      this._eventsRecordNeedsSync = false;
      this._pendingTransport = null;
      if (this.kind === "device" && this._isWifiEventsDevice(bundle, entityId)) {
        try {
          const state = await this.api().listWifiEvents(this.hub.entry_id);
          this._eventsRecordNeedsSync = Boolean(state.record_needs_sync);
        } catch {
          /* the editor works without it; Sync then needs an edit */
        }
      }
      this._stage = "editing";
    } catch (error) {
      this._captureError = formatError(error);
    }
  };

  private _teardownProgressSubscription() {
    const unsub = this._progressUnsub;
    this._progressUnsub = null;
    if (unsub) {
      try { unsub(); } catch { /* ignore */ }
    }
  }

  private _isProgressRunning(progress: BackupProgressEvent | null) {
    return !!progress && ["pending", "running"].includes(String(progress.status || ""));
  }

  // ── Editing (§4.3) ───────────────────────────────────────────────────

  private _handleBundleChange = (event: CustomEvent<{ bundle: BackupBundlePayload }>) => {
    // Store the edited bundle and recompute dirty against the captured
    // baseline.
    this._working = event.detail.bundle;
    this._recomputeDirty();
  };

  private _recomputeDirty() {
    this._dirty = !!this._baseline
      && !!this._working
      && JSON.stringify(this._working) !== JSON.stringify(this._baseline);
  }

  // ── Sync / Delete (§4.4) ────────────────────────────────────────────

  // Start the real sync engine (§4.5): diff baseline vs working on the
  // backend and issue targeted in-place writes, streaming progress.
  private _requestSync = async () => {
    if (!this._hasUnsynced()) return;
    if (this._entityId == null || !this.hub || !this._baseline || !this._working) return;
    this._exitConfirmOpen = false;
    this._syncError = null;
    this._syncFailedAt = null;
    this._syncProgress = null;
    this._changedElsewhere = false;
    this._stage = "syncing";
    try {
      // W7 phase 1: deploy the Wifi Events record (and resolve placeholder
      // refs) BEFORE the entity sync, so every referenced record exists on
      // the hub when the activity writes land. A rejection here lands in
      // sync_failed like any other (CR-F2-3).
      if (this.kind === "activity" && !(await this._syncWifiEventsPhase())) {
        this._exitAfterSync = false;
        return;
      }
      // Phase 0 (device editor): the pending delivery switch replaces the
      // device on the hub and re-keys the editor on the replacement; the
      // user's other edits then sync against it below.
      if (this.kind === "device" && this._pendingTransport) {
        if (!(await this._switchTransportPhase())) {
          this._exitAfterSync = false;
          return;
        }
        if (!this._dirty) {
          await this._onSyncSuccess(null);
          return;
        }
      }
      if (this.kind === "device" && this._eventsRecordNeedsSync) {
        if (!(await this._syncWifiEventsDevice())) {
          this._exitAfterSync = false;
          return;
        }
        if (!this._dirty) {
          // Nothing of the user's own to write: the events deploy was all.
          await this._onSyncSuccess(null);
          return;
        }
      }
      const start = this.kind === "device"
        ? await this.api().startDeviceSync(this.hub.entry_id, this._entityId, this._baseline, this._working)
        : await this.api().startActivitySync(this.hub.entry_id, this._entityId, this._baseline, this._working);
      await this.refreshControlPanelState?.();
      await this._subscribeSync(start.operation_id);
    } catch (error) {
      this._syncError = formatError(error);
      this._syncFailedAt = null;
      this._syncProgress = null;
      this._exitAfterSync = false;
      this._stage = "sync_failed";
      void this._rebaseAfterFailure();
    }
  };

  /** Changes that only a sync will persist: the user's edits, the events
   *  record waiting for a deploy, the pending delivery switch. */
  private _hasUnsynced(): boolean {
    return this._dirty || this._eventsRecordNeedsSync || this._pendingTransport != null;
  }

  /** The editor's delivery select (edit-detail-view `transport-change`):
   *  a pending edit, applied by the next Sync. Picking the deployed method
   *  again clears it. */
  private _handleTransportChange = (event: Event) => {
    if (this._entityId == null || !this._working) return;
    const next = (event as CustomEvent<{ transport?: string }>).detail?.transport === "mqtt" ? "mqtt" : "http";
    const current = bundleDeviceClass(this._working, this._entityId) === "wifi_mqtt" ? "mqtt" : "http";
    this._pendingTransport = next === current ? null : next;
    this._notifyDirtyDock();
  };

  /** Sync phase 0 for a pending delivery switch
   *  (docs/internal/wifi-events-transport-plan.md): record the wish, run the
   *  deploy that replaces the device on the hub (favorites, bindings and
   *  macro steps move along; the Wifi Events deploy also lands the staged
   *  events), then re-key the editor on the replacement and carry the user's
   *  other edits over to it. The line under the busy screen follows the
   *  deploy's own progress feed. Returns false with the failure staged. */
  private async _switchTransportPhase(): Promise<boolean> {
    const transport = this._pendingTransport;
    if (!transport || this._entityId == null || !this.hub || !this.hass || !this._working) return true;
    const oldId = this._entityId;
    const brand = bundleDeviceBrand(this._working, oldId);
    const isEvents = isWifiEventsBrand(brand);
    const deviceKey = isEvents ? WIFI_EVENTS_DEVICE_KEY : managedWifiDeviceKey(brand);
    if (!deviceKey) return true;
    const hubId = this.hub.entry_id;
    this._syncMessage = TOOLS_CARD_STRINGS.wifiCommands.transportSwitching(transport === "mqtt" ? "MQTT" : "HTTP");
    const poll = setInterval(() => {
      void (async () => {
        try {
          const progress = await this.api().getWifiCommandSyncProgress(hubId, deviceKey);
          if (this._stage !== "syncing" || !progress?.phase) return;
          this._syncMessage = localizeBackendProgress(progress, "wifi_deploy");
        } catch {
          /* keep the last line */
        }
      })();
    }, 1000);
    let newId: number | null = null;
    let recordNeedsSync = false;
    let wishStored = false;
    try {
      await this.api().setWifiTransport(hubId, deviceKey, transport);
      wishStored = true;
      if (isEvents) {
        const state = await this.api().syncWifiEvents(hubId);
        recordNeedsSync = Boolean(state.record_needs_sync);
        newId = typeof state.device_id === "number" ? state.device_id : null;
      } else {
        const result = await this.api().syncWifiCommandConfig(hubId, deviceKey);
        const id = Number(result?.wifi_device_id);
        newId = Number.isInteger(id) && id >= 0 ? id : null;
      }
    } catch (error) {
      clearInterval(poll);
      // The wish was stored for this Sync only. Left in the store, the next
      // unrelated sync (a Wifi Commands Sync, an activity Sync's events
      // deploy) would switch the device even after the user discards here.
      // The editor keeps the pick; a retry stores it again.
      if (wishStored) await this._withdrawTransportWish(hubId, deviceKey, isEvents);
      this._syncMessage = null;
      this._syncError = localizeWifiSyncFailure(error);
      this._syncFailedAt = null;
      this._syncProgress = null;
      this._stage = "sync_failed";
      return false;
    }
    clearInterval(poll);
    this._syncMessage = null;
    // The device is replaced on the hub: the pick is spent either way.
    this._pendingTransport = null;
    if (isEvents) this._eventsRecordNeedsSync = recordNeedsSync;
    try { await this.refreshControlPanelState?.(); } catch { /* ignore */ }
    let fresh: BackupBundlePayload | null = null;
    try {
      const res = await this.api().getStructuralBundle(hubId);
      fresh = res?.bundle ?? null;
    } catch {
      fresh = null;
    }
    const freshEntry = newId == null ? null : (fresh?.devices ?? []).find(
      (candidate) => Number(candidate?.device?.device_id ?? -1) === newId,
    );
    if (newId == null || !fresh || !freshEntry) {
      this._syncProgress = null;
      this._stage = "needs_refresh";
      return false;
    }
    const baselineEntry = (this._baseline?.devices ?? []).find(
      (candidate) => Number(candidate?.device?.device_id ?? -1) === oldId,
    );
    const workingEntry = (this._working?.devices ?? []).find(
      (candidate) => Number(candidate?.device?.device_id ?? -1) === oldId,
    );
    const working = structuredClone(fresh);
    working.devices = (working.devices ?? []).map((entry) =>
      Number(entry?.device?.device_id ?? -1) === newId
        ? replayDeviceEntryEdits(entry, baselineEntry, workingEntry, oldId, newId)
        : entry);
    this._baseline = fresh;
    this._working = working;
    this._entityId = newId;
    this._recomputeDirty();
    // The host keys the editor on the entity id; follow the replacement so
    // a later re-mount opens the right device.
    this._autoOpenedEntityId = newId;
    this.dispatchEvent(new CustomEvent("editor-entity-changed", {
      detail: { kind: this.kind, id: newId },
      bubbles: true,
      composed: true,
    }));
    return true;
  }

  /** Set the stored delivery wish back to what the hub has now, so no switch
   *  is pending in the store. Read first: a deploy that failed after the
   *  replacement took over has already moved the deployed transport.
   *  Best effort; a failure leaves the wish, which the Wifi Commands tab
   *  shows as pending. */
  private async _withdrawTransportWish(hubId: string, deviceKey: string, isEvents: boolean): Promise<void> {
    try {
      const deployed = isEvents
        ? (await this.api().listWifiEvents(hubId)).deployed_transport
        : (await this.api().getWifiCommandConfig(hubId, deviceKey)).deployed_transport;
      await this.api().setWifiTransport(hubId, deviceKey, String(deployed ?? "").toLowerCase() === "mqtt" ? "mqtt" : "http");
    } catch {
      /* keep the failure on screen; the wish stays visible as pending */
    }
  }

  private async _subscribeSync(operationId: string) {
    this._teardownProgressSubscription();
    const unsub = await this.api().subscribeBackupProgress(operationId, async (payload) => {
      if (payload.status === "success") {
        this._teardownProgressSubscription();
        await this._onSyncSuccess(operationId);
        return;
      }
      if (payload.status === "failed") {
        this._teardownProgressSubscription();
        this._syncError = String(payload.error || payload.message || TOOLS_CARD_STRINGS.errors.syncFailed);
        this._syncFailedAt = String(payload.failed_at || "");
        this._syncProgress = null;
        this._exitAfterSync = false;
        this._stage = "sync_failed";
        void this._rebaseAfterFailure();
        return;
      }
      this._syncProgress = payload;
    });
    this._progressUnsub = unsub;
  }

  private async _onSyncSuccess(operationId: string | null) {
    this._syncProgress = null;
    const exitAfterSync = this._exitAfterSync;
    this._exitAfterSync = false;
    if (operationId != null) {
      try { await this.api().clearBackupResult(operationId); } catch { /* ignore */ }
    }
    try { await this.refreshControlPanelState?.(); } catch { /* ignore */ }
    if (exitAfterSync) {
      this._resetToList();
      return;
    }
    // Rebase the editor on the backend's post-sync capture rather than
    // promoting the local working copy: the hub canonicalizes bytes the
    // editor doesn't model (e.g. the per-device duration byte on power-ref
    // macro rows), and the sync operation's closing refresh has already
    // folded that truth into the structural bundle. Promoting local state
    // would fail the next sync's stale preflight against the hub.
    let rebased: BackupBundlePayload | null = null;
    this._capturedVersion = String(this.cacheVersion || "");
    try {
      const res = this.hub ? await this.api().getStructuralBundle(this.hub.entry_id) : null;
      const bundle = res?.bundle ?? null;
      const entries = (this.kind === "device" ? bundle?.devices : bundle?.activities) ?? [];
      const hasEntity = !!bundle && entries.some(
        (candidate) => Number(candidate.device?.device_id) === this._entityId,
      );
      if (bundle && hasEntity) rebased = bundle;
    } catch {
      /* fall back to local promotion below */
    }
    if (rebased) {
      this._baseline = rebased;
      this._working = structuredClone(rebased);
    } else if (this._working) {
      this._baseline = structuredClone(this._working);
    }
    this._recomputeDirty();
    this._stage = "editing";
  }

  private _retrySync = () => {
    if (!this._hasUnsynced()) {
      // Everything landed after all (the rebase onto the hub found nothing
      // left to write).
      this._stage = "editing";
      this._syncError = null;
      this._syncFailedAt = null;
      return;
    }
    void this._requestSync();
  };

  // ── Immediate delete (entity delete executes on the hub right away) ──
  // The detail view gates the delete behind its are-you-sure dialog and then
  // emits `delete-request`; we run the targeted hub delete and, on success,
  // leave the editor (the entity no longer exists to edit).
  private _handleDeleteRequest = async (event: CustomEvent<{ kind: "activity" | "device"; entityId: number }>) => {
    if (!this.hub || !this.hass) return;
    if (this._stage === "deleting" || this._stage === "syncing") return;
    const entityId = Number(event.detail?.entityId);
    if (!Number.isFinite(entityId)) return;
    this._deleteError = null;
    this._stage = "deleting";
    try {
      if (event.detail.kind === "device") {
        await this.api().deleteDevice(this.hub.entry_id, entityId);
      } else {
        await this.api().deleteActivity(this.hub.entry_id, entityId);
      }
      await this.refreshControlPanelState?.();
      this._resetToList();
    } catch (error) {
      this._deleteError = formatError(error);
      this._stage = "editing";
    }
  };

  private _closeEditor = () => {
    if (this._dirty || this._pendingTransport != null) {
      this._exitConfirmOpen = true;
      return;
    }
    this._resetToList();
  };

  private _closeExitConfirm = () => {
    this._exitConfirmOpen = false;
  };

  private _leaveWithoutSync = () => {
    this._exitAfterSync = false;
    this._resetToList();
  };

  private _syncAndLeave = () => {
    this._exitAfterSync = true;
    void this._requestSync();
  };

  private _reloadFromHub = () => {
    if (this._entityId == null) return;
    void this._startCapture(this._entityId);
  };

  private _resetToList() {
    const wasActive = this._stage !== "list" || this._entityId != null;
    this._stage = "list";
    this._entityId = null;
    this._baseline = null;
    this._working = null;
    this._captureError = null;
    this._dirty = false;
    this._eventsRecordNeedsSync = false;
    this._pendingTransport = null;
    this._deleteError = null;
    this._exitConfirmOpen = false;
    this._syncProgress = null;
    this._syncError = null;
    this._syncFailedAt = null;
    this._exitAfterSync = false;
    this._changedElsewhere = false;
    this._capturedVersion = "";
    this._heldForWork = false;
    this._clearSettle();
    if (wasActive) {
      this.dispatchEvent(new CustomEvent("editor-exit", { bubbles: true, composed: true }));
    }
  }

  // ── Render ─────────────────────────────────────────────────────────

  protected render() {
    if (this.loading) {
      return html`<div class="tab-panel"><div class="state">${S.loading}</div></div>`;
    }
    if (this.error) {
      return html`<div class="tab-panel"><div class="state error">${this.error}</div></div>`;
    }
    if (!this.hub || !this.hass) {
      return html`<div class="tab-panel"><div class="state">${S.selectHub}</div></div>`;
    }
    if (this.blockedTitle && this.blockedMessage) {
      return this._renderGuard("mdi:lan-disconnect", this.blockedTitle, this.blockedMessage);
    }

    if (this._stage === "needs_refresh") {
      return this._renderNeedsRefresh();
    }
    if (this._stage === "syncing") {
      return this._renderSyncing();
    }
    if (this._stage === "deleting") {
      return this._renderDeleting();
    }
    if (this._stage === "sync_failed") {
      return this._renderSyncFailed();
    }
    if (this._stage === "editing" && this._baseline && this._working && this._entityId != null) {
      return this._renderEditing();
    }
    if (this._stage === "capturing") {
      return this._renderCapturing();
    }
    return this._renderIdle();
  }

  private _renderGuard(icon: string, title: string, sub: string) {
    return html`
      <div class="tab-panel">
        <div class="guard-state">
          <div class="guard-icon"><ha-icon icon=${icon}></ha-icon></div>
          <div class="guard-title">${title}</div>
          <div class="guard-sub">${sub}</div>
        </div>
      </div>
    `;
  }

  // Idle stage: capture hasn't started yet (guards active) or the session is
  // closing. Guard panels (§4.1) render full-panel, in priority order;
  // otherwise _maybeAutoOpen is about to kick off the capture.
  private _renderIdle() {
    if (this.hub?.firmware_unsupported) {
      // Firmware guard outranks the transient ones: it persists until the
      // user updates the hub from the Sofabaton app.
      return this._renderGuard(
        "mdi:chip",
        S.firmwareUnsupportedTitle,
        S.firmwareUnsupportedBody(
          this.hub?.firmware_version ?? "?",
          this.hub?.firmware_min_supported ?? "?",
        ),
      );
    }
    if (this.selectedHubProxyConnected) {
      return this._renderGuard("mdi:cellphone-link", S.appConnectedTitle, S.appConnectedBody);
    }
    if (this._isProgressRunning(this.hub?.active_backup_operation ?? null)) {
      return this._renderGuard("mdi:progress-clock", S.operationRunningTitle, S.operationRunningBody);
    }
    return html`
      <div class="tab-panel">
        <div class="guard-state">
          <div class="guard-icon"><ha-icon icon="mdi:database-arrow-down-outline"></ha-icon></div>
          <div class="guard-sub">${S.capturingFromCache(this.kind)}</div>
        </div>
      </div>
    `;
  }

  private _renderCapturing() {
    if (this._captureError) {
      return html`
        <div class="tab-panel">
          <div class="capture-error">
            <div class="guard-icon"><ha-icon icon="mdi:alert-circle-outline"></ha-icon></div>
            <div class="capture-error-title">${S.captureFailedTitle}</div>
            <div class="guard-sub">${this._captureError}</div>
            <div class="action-row">
              <button class="btn btn-primary" @click=${this._reloadFromHub}>${S.retry}</button>
              <button class="btn" @click=${() => this._resetToList()}>${S.back}</button>
            </div>
          </div>
        </div>
      `;
    }
    return html`
      <div class="tab-panel">
        <div class="guard-state">
          <div class="guard-icon"><ha-icon icon="mdi:database-arrow-down-outline"></ha-icon></div>
          <div class="guard-sub">${S.capturingFromCache(this.kind)}</div>
        </div>
      </div>
    `;
  }

  private _renderNeedsRefresh() {
    const S = TOOLS_CARD_STRINGS.activities;
    return html`
      <div class="tab-panel">
        <div class="capture-error">
          <div class="guard-icon"><ha-icon icon="mdi:database-refresh-outline"></ha-icon></div>
          <div class="capture-error-title">${S.needsRefreshTitle}</div>
          <div class="guard-sub">${S.needsRefreshBody(this.kind)}</div>
          <div class="action-row">
            <sofabaton-refresh-cache-button
              .entryId=${this.hub?.entry_id ?? ""}
              .runRefresh=${this.startRefreshAll ?? null}
              @refreshed=${() => { if (this._entityId != null) void this._startCapture(this._entityId); }}
            ></sofabaton-refresh-cache-button>
            <button class="btn" @click=${() => this._resetToList()}>${S.back}</button>
          </div>
        </div>
      </div>
    `;
  }

  private _renderEditing() {
    return html`
      <div class="editing-shell">
        ${this._deleteError ? this._renderDeleteErrorBanner() : nothing}
        ${this._changedElsewhere
          ? html`<div class="notice-banner changed-elsewhere-banner"><span class="notice-banner-text"><ha-icon icon="mdi:information-outline"></ha-icon> ${S.changedElsewhere(this.kind)}</span></div>`
          : nothing}
        <sofabaton-edit-detail-view
          .bundle=${this._working}
          .kind=${this.kind}
          .entityId=${this._entityId}
          .dirty=${this._hasUnsynced()}
          mode="live"
          .fetchCommandPayload=${this._fetchCommandPayload}
          .testCommandPayload=${this._testCommandPayload}
          .convertForeignPayload=${this._convertForeignPayload}
          .irLearn=${this._irLearnFacade}
          .wifiEvents=${this._wifiEventsFacade}
          .mqttAvailable=${Boolean(this.mqttAvailable)}
          .pendingTransport=${this._pendingTransport}
          .delivery=${this._deliveryHost}
          .irEmitters=${this._irEmitterHost}
          @bundle-change=${this._handleBundleChange}
          @sync-request=${this._requestSync}
          @transport-change=${this._handleTransportChange}
          @delete-request=${this._handleDeleteRequest}
          @close=${this._closeEditor}
        ></sofabaton-edit-detail-view>
        ${this._exitConfirmOpen ? this._renderExitConfirmDialog() : nothing}
      </div>
    `;
  }

  private _renderSyncing() {
    const S = TOOLS_CARD_STRINGS.activities;
    const progress = this._syncProgress;
    const message = this._syncMessage ?? localizeBackendProgress(progress, "entity_sync");
    return html`
      <div class="tab-panel">
        ${renderOperationProgress({ mode: "restore", title: S.syncingTitle, message })}
      </div>
    `;
  }

  private _renderDeleting() {
    const S = TOOLS_CARD_STRINGS.activities;
    return html`
      <div class="tab-panel">
        ${renderOperationProgress({ mode: "restore", title: S.deletingTitle(this.kind), message: S.deletingMessage(this.kind) })}
      </div>
    `;
  }

  private _renderDeleteErrorBanner() {
    return html`
      <div class="notice-banner delete-error-banner">
        <span class="notice-banner-text"><ha-icon icon="mdi:alert-circle-outline"></ha-icon> ${this._deleteError}</span>
        <button class="notice-banner-btn" @click=${() => { this._deleteError = null; }}>${TOOLS_CARD_STRINGS.activities.discardConfirmCancel}</button>
      </div>
    `;
  }

  private _renderSyncFailed() {
    const S = TOOLS_CARD_STRINGS.activities;
    const isStale = this._syncFailedAt === "stale_check";
    // "Reload from hub" must fetch genuinely fresh state — refresh the whole
    // structural cache, then re-open the activity. Re-reading the existing
    // (possibly stale) cache would just re-fail. Reloading discards edits.
    return html`
      <div class="tab-panel">
        <div class="capture-error">
          <div class="guard-icon"><ha-icon icon=${isStale ? "mdi:sync-alert" : "mdi:alert-circle-outline"}></ha-icon></div>
          <div class="capture-error-title">${isStale ? S.syncStaleTitle(this.kind) : S.syncFailedTitle}</div>
          <div class="guard-sub">
            ${isStale ? S.syncStaleBody(this.kind) : (this._syncError || S.syncFailedStep(String(this._syncFailedAt || "")))}
          </div>
          <div class="action-row">
            ${isStale
              ? nothing
              : html`<button class="btn btn-primary" @click=${this._retrySync}>${S.syncRetry}</button>`}
            <sofabaton-refresh-cache-button
              .entryId=${this.hub?.entry_id ?? ""}
              .runRefresh=${this.startRefreshAll ?? null}
              .label=${S.syncReload}
              @refreshed=${() => { if (this._entityId != null) void this._startCapture(this._entityId); }}
            ></sofabaton-refresh-cache-button>
            <button class="btn" @click=${() => { this._stage = "editing"; this._syncError = null; this._syncFailedAt = null; }}>${S.syncKeepEditing}</button>
          </div>
        </div>
      </div>
    `;
  }

  private _renderExitConfirmDialog() {
    const S = TOOLS_CARD_STRINGS.activities;
    return html`
      <div class="modal-backdrop" @click=${this._closeExitConfirm}>
        <div class="dialog dialog--small" @click=${(event: Event) => event.stopPropagation()}>
          <div class="dialog-header">
            <div class="dialog-title">${S.exitUnsyncedTitle}</div>
            <button class="dialog-close" aria-label=${TOOLS_CARD_STRINGS.common.closeAria} @click=${this._closeExitConfirm}><ha-icon icon="mdi:close"></ha-icon></button>
          </div>
          <div class="dialog-body"><div class="dialog-text">${S.exitUnsyncedBody(this.kind)}</div></div>
          <div class="dialog-footer">
            <button class="btn btn-danger" @click=${this._leaveWithoutSync}>${S.exitWithoutSync}</button>
            <div class="dialog-footer-actions">
              <button class="btn" @click=${this._closeExitConfirm}>${S.discardConfirmCancel}</button>
              <button class="btn btn-primary" @click=${this._syncAndLeave}>${S.exitSyncNow}</button>
            </div>
          </div>
        </div>
      </div>
    `;
  }
}

if (!customElements.get("sofabaton-activities-tab")) {
  customElements.define("sofabaton-activities-tab", SofabatonActivitiesTab);
}
