// The device editor (docs/internal/server-panel-device-editor-plan.md): the
// HA control panel card's live "Edit device" screen recreated on the
// snapshot document, with the card's containers, class names, section
// order, dialogs and wording (state plan decision 12: mirror, do not share
// the templates). The card's pure bundle helpers are imported from the
// card's tree (plan Q3). The working document is the snapshot with this
// device's element edited; dirty is JSON inequality of that element; the
// element lives in the store's draft slot so a reload keeps it; Sync is
// one `PUT /devices/{id}` with `If-Match`, followed as a job while the
// card's progress view stands in for the editor and the dock narrates it.
//
// Phase status: DE1 + DE2 built (frame, guards, rename, power control, IP,
// command rename and delete, button assignments, delete device, Sync with
// the rebase and the stale / failed states); DE3 built (the power-sequence
// step editor sub-view: steps with their attached wait, add / edit / delete,
// and drag-and-drop reordering on pointer events in place of the card's
// ha-sortable, with the arrow keys on the handle); DE4 built (the payload
// dialog in views/payload-dialog.ts: the braces fetch a command's payload
// from the hub and edit it, Add command with the card's per-class seeding,
// Test through POST /play). No learn mode (Marcel, 2026-09-18).

import { html, nothing, type PropertyDeclarations, type TemplateResult } from "lit";
import {
  mdiArrowLeft,
  mdiCheck,
  mdiChevronDown,
  mdiChevronRight,
  mdiClose,
  mdiCodeBraces,
  mdiDragVerticalVariant,
  mdiFormatListBulleted,
  mdiFormatListNumbered,
  mdiGestureTap,
  mdiGestureTapButton,
  mdiGestureTapHold,
  mdiInformationOutline,
  mdiLanConnect,
  mdiLinkVariant,
  mdiLoading,
  mdiPencil,
  mdiPlus,
  mdiPower,
  mdiPowerPlugOutline,
  mdiStarOutline,
  mdiSync,
  mdiTrashCanOutline,
  mdiWifiCog,
} from "@mdi/js";

import type { BackupBundleDevicePayload } from "../../../custom_components/sofabaton_x1s/www/src/shared/ha-context";
import {
  IDLE_BEHAVIOR_ALWAYS_ON,
  IDLE_BEHAVIOR_AUTO_OFF,
  IDLE_BEHAVIOR_DISABLED,
  IDLE_BEHAVIOR_STAY_ON,
  applyBundleDelete,
  backupDeleteHasCascade,
  bundleDeleteImpact,
  bundleDeviceBrand,
  bundleDeviceClass,
  bundleDeviceExtras,
  setBundleDeviceExtras,
  buttonName,
  deviceButtonBindingItems,
  deviceCommandItems,
  deviceIdleBehavior,
  reorderBundleDeviceCommands,
  deviceIpAddress,
  deviceMacroKeepsTrailingWait,
  deviceMacroStepItems,
  addDeviceMacroCommandStep,
  removeDeviceMacroStep,
  reorderDeviceMacroSteps,
  setDeviceMacroStepWait,
  updateDeviceMacroStep,
  addBundleDeviceCommand,
  commandDecodedBlock,
  commandRawPayloadHex,
  updateCommandDecodedFields,
  updateCommandRawPayload,
  defaultDecodedSnapshotForClass,
  nextFreeDeviceCommandId,
  normalizeCommandPayloadHex,
  setCommandRestoreData,
  DECODED_CLASS_FORM_SPECS,
  type BackupCommandDecodedBlock,
  type BackupMacroStepItem,
  isManagedWifiBrand,
  isWifiEventsBrand,
  renameBundleDevice,
  bundleEntityAppearance,
  setBundleEntityAppearance,
  renameBundleDeviceCommand,
  unboundButtonsForDevice,
  updateBundleDeviceIdleBehavior,
  updateBundleDeviceIp,
  upsertDeviceButtonBinding,
  type BackupDeleteTarget,
} from "../../../custom_components/sofabaton_x1s/www/src/tabs/backup-state";
import { problemText, type ApiResponse, type JobView, type PayloadView, type SnapshotEntity } from "../panel-api";
import { OPERATION_PROGRESS_CSS } from "../components/operation-progress";
import { irEmitterLastRead, irEmitterLastReadKnown, irEmitterStyles, loadIrEmitterLastRead, readIrEmitters, renderPanelIrPill } from "../components/ir-emitter-pill";
import { AnchoredListFollower, pillPopoverOptions } from "../../../custom_components/sofabaton_x1s/www/src/shared/utils/overlay-menu";
import { extrasOfRouting, routingFromExtras, sameRouting, type EmitterRouting } from "../../../remote-card/src/ir-emitters/emitter-routing";
import { PANEL_BASE_CSS } from "../panel-styles";
import { EDITOR_CSS } from "./editor-styles";
import { SbPanelEntityEditor, icon, type EntityFrameStrings } from "./entity-editor-base";
import { byteToSeconds, secondsToByte, type EntityElement } from "./entity-editor-state";
import { TOOLS_CARD_STRINGS } from "../../../custom_components/sofabaton_x1s/www/src/strings";
import { appearanceEditorStyles, appearanceLabelsFrom, renderAppearanceEditor, renderDetailEntityTile, type AppearanceDraft, type AppearanceTab } from "../../../remote-card/src/entity-icons/appearance-editor";
import { iconHubLine } from "../../../remote-card/src/entity-icons/entity-icons";
import { entityPickerStyles } from "../../../remote-card/src/entity-icons/entity-picker";
import { entityTile, entityTileStyles } from "../../../remote-card/src/entity-icons/entity-tile";
import { MATTER_ICON_PATH } from "../../../remote-card/src/entity-icons/matter-icon";
import { isHubOwnedDeviceClass } from "../../../custom_components/sofabaton_x1s/www/src/shared/hub-rules";
import { PointerReorder } from "../pointer-reorder";
import type { PayloadSaveDetail } from "./payload-dialog";
import {
  IP_HEAD_DEVICE_CLASSES,
  IPV4_PATTERN,
  isLongRecord,
  sanitizeName,
  wifiEventsSlotCount,
} from "./device-editor-state";

export const DEVICE_EDITOR_TAG = "sb-panel-device-editor";

// -- the card's strings, verbatim ------------------------------------------------------------

// Imported so they stay verbatim (CR-R1-13).
const B = TOOLS_CARD_STRINGS.backup;
const A = TOOLS_CARD_STRINGS.activities;
const C = TOOLS_CARD_STRINGS.common;

const S = {
  crumbDevices: B.crumbDevices,
  hubOwnedTitle: B.hubOwnedTitle,
  hubOwnedIntro: B.hubOwnedIntro,
  hubOwnedBody: B.hubOwnedBody,
  matterCommandsHelp: B.matterCommandsHelp,
  matterButtonNameTaken: B.matterButtonNameTaken,
  renameDevice: B.renameDevice,
  deleteDeviceAria: B.deleteDeviceAria,
  syncToHub: TOOLS_CARD_STRINGS.wifiCommands.actionButtonSyncToHub,
  syncUpToDate: TOOLS_CARD_STRINGS.wifiCommands.actionButtonUpToDate,
  detailPower: B.detailPower,
  detailNetwork: B.detailNetwork,
  detailCommands: B.detailCommands,
  detailButtons: B.detailButtons,
  detailSectionsAria: B.detailSectionsAria,
  powerSetupTitle: B.powerSetupTitle,
  powerSetupDeviceSub: B.powerSetupDeviceSub,
  powerOnLabel: B.powerOnLabel,
  powerOffLabel: B.powerOffLabel,
  macroStepsCount: B.macroStepsCount,
  powerControlTitle: B.powerControlTitle,
  powerControlUnset: B.powerControlUnset,
  powerControlUnsetSub: B.powerControlUnsetSub,
  powerControlDisabled: B.powerControlDisabled,
  powerControlDisabledSub: B.powerControlDisabledSub,
  powerControlAutoOff: B.powerControlAutoOff,
  powerControlAutoOffSub: B.powerControlAutoOffSub,
  powerControlStayOn: B.powerControlStayOn,
  powerControlStayOnSub: B.powerControlStayOnSub,
  powerControlAlwaysOn: B.powerControlAlwaysOn,
  powerControlAlwaysOnSub: B.powerControlAlwaysOnSub,
  powerSequencesDisabledNote: B.powerSequencesDisabledNote,
  networkDescription: B.networkDescription,
  hubNameNotSet: B.hubNameNotSet,
  ipChip: B.ipChip,
  ipv4Description: B.ipv4Description,
  editIpAria: B.editIpAria,
  ipAddress: B.ipAddress,
  commandsBackupHelp: B.commandsBackupHelp,
  unsaved: B.unsaved,
  unsavedTooltip: B.unsavedTooltip,
  deleteCascadeIntro: B.deleteCascadeIntro,
  deleteSimpleBody: B.deleteSimpleBody,
  deleteReplaceNote: B.deleteReplaceNote,
  commandsLiveHelp: B.commandsLiveHelp,
  commandsReorderHint: B.commandsReorderHint,
  reorderHandleAria: B.reorderHandleAria,
  addCommand: B.addCommand,
  noDeviceCommands: B.noDeviceCommands,
  commandChip: B.commandChip,
  newCommandChip: B.newCommandChip,
  commandId: B.commandId,
  renameCommandAria: B.renameCommandAria,
  renameCommand: B.renameCommand,
  editPayloadAria: B.editPayloadAria,
  fetchEditCommandAria: B.fetchEditCommandAria,
  deleteCommandAria: B.deleteCommandAria,
  buttonBindingsTitle: B.buttonBindingsTitle,
  buttonBindingsDeviceSub: B.buttonBindingsDeviceSub,
  buttonBindingsEmpty: B.buttonBindingsEmpty,
  addBinding: B.addBinding,
  buttonChip: B.buttonChip,
  bindingLongPressMeta: B.bindingLongPressMeta,
  editBindingAria: B.editBindingAria,
  deleteBindingAria: B.deleteBindingAria,
  bindingButton: B.bindingButton,
  bindingCommand: B.bindingCommand,
  bindingEnableLongPress: B.bindingEnableLongPress,
  bindingShortPress: B.bindingShortPress,
  bindingLongPress: B.bindingLongPress,
  bindingIncomplete: B.bindingIncomplete,
  bindingNoButtons: B.bindingNoButtons,
  bindingNoCommands: B.bindingNoCommands,
  bindingAdd: B.bindingAdd,
  bindingSave: B.bindingSave,
  bindingCancel: B.bindingCancel,
  bindingDialogAddTitle: B.bindingDialogAddTitle,
  bindingDialogEditTitle: B.bindingDialogEditTitle,
  deleteBindingTitle: B.deleteBindingTitle,
  deleteDeviceTitle: B.deleteDeviceTitle,
  deleteCommandTitle: B.deleteCommandTitle,
  deleteCascadeIntroLive: B.deleteCascadeIntroLive,
  deleteSimpleBodyLive: B.deleteSimpleBodyLive,
  deleteImmediateNote: B.deleteImmediateNote,
  deleteSyncNote: B.deleteSyncNote,
  deleteImpactActivities: B.deleteImpactActivities,
  deleteImpactFavorites: B.deleteImpactFavorites,
  deleteImpactMacroSteps: B.deleteImpactMacroSteps,
  deleteImpactPowerSteps: B.deleteImpactPowerSteps,
  deleteImpactBindings: B.deleteImpactBindings,
  deleteCancel: B.deleteCancel,
  deleteConfirm: B.deleteConfirm,
  thisItem: B.thisItem,
  name: B.name,
  enterName: B.enterName,
  ipv4Required: B.ipv4Required,
  cancel: C.cancel,
  save: C.save,
  // The live host's screens.
  loading: A.capturingFromCache("device"),
  refreshEntity: "Refresh device",
  missingTitle: "Device not found",
  missingBody: "This device is not in the hub's snapshot.",
  firmwareUnsupportedTitle: A.firmwareUnsupportedTitle,
  firmwareUnsupportedBody: A.firmwareUnsupportedBody,
  needsRefreshTitle: A.needsRefreshTitle,
  needsRefreshBody: A.needsRefreshBody("device"),
  back: A.back,
  syncFailedTitle: A.syncFailedTitle,
  syncStaleTitle: A.syncStaleTitle("device"),
  syncStaleBody: A.syncStaleBody("device"),
  syncRetry: A.syncRetry,
  syncReload: A.syncReload,
  syncKeepEditing: A.syncKeepEditing,
  exitUnsyncedTitle: A.exitUnsyncedTitle,
  exitUnsyncedBody: A.exitUnsyncedBody("device"),
  exitSyncNow: A.exitSyncNow,
  exitWithoutSync: A.exitWithoutSync,
  // The step editor (the card's macro step editor, device scope).
  steps: B.steps,
  macroStepsSortableHelp: B.macroStepsSortableHelp,
  noMacroSteps: B.noMacroSteps,
  addStep: B.addStep,
  stepDialogAddTitle: B.stepDialogAddTitle,
  stepDialogEditTitle: B.stepDialogEditTitle,
  stepCommand: B.stepCommand,
  stepHoldSeconds: B.stepHoldSeconds,
  holdLabel: B.holdLabel,
  stepAdd: B.stepAdd,
  stepSave: B.stepSave,
  stepCancel: B.stepCancel,
  stepNoCommands: B.stepNoCommands,
  stepWaitAria: B.stepWaitAria,
  stepWaitLabel: B.stepWaitLabel,
  stepWaitUnit: B.stepWaitUnit,
  deleteStepAria: B.deleteStepAria,
  editStepAria: B.editStepAria,
  dragStepAria: "Drag to reorder (arrow keys move the step)",
  stepChipCommand: "command",
  // The panel's own lines (plan decisions 11 and 12).
  managedWifiWarning: "This device is managed by Home Assistant's Wifi Commands. Changes made here are written to the hub, and that configuration will disagree with the hub after a sync.",
  callbackDeviceNote: "This is the server's callback device (its Wifi Events). Button assignments can be edited here; renaming it or its events lands with the next phase.",
  serverWifiDeviceNote: "This Wifi Device is edited in the Wifi Commands tab. Button assignments can be edited here; its commands are the Wifi Commands tab's slots.",
  noPayloadReturned: B.noPayloadReturned,
  noFreeCommandSlot: B.noFreeCommandSlot,
};

type SectionId = "power" | "network" | "commands" | "bindings";

type RenameTarget =
  | { kind: "device" }
  | { kind: "command"; commandId: number }
  | { kind: "device_ip" };

interface BindingDialogState {
  editButtonId: number | null;
  buttonId: number | null;
  commandId: number | null;
  longPress: boolean;
  longPressCommandId: number | null;
  error: string;
}

export class SbPanelDeviceEditor extends SbPanelEntityEditor {
  static properties: PropertyDeclarations = {
    deviceId: { attribute: false },
    _activeSection: { state: true },
    _powerMenuOpen: { state: true },
    _rename: { state: true },
    _deleteConfirm: { state: true },
    _binding: { state: true },
    _stepEditor: { state: true },
    _stepDialog: { state: true },
    _payloadDialog: { state: true },
    _payloadFetching: { state: true },
    _addCommandPreparing: { state: true },
    _irOpen: { state: true },
    _irChecking: { state: true },
    _irError: { state: true },
  };

  static styles = [
    PANEL_BASE_CSS,
    entityTileStyles,
    entityPickerStyles,
    appearanceEditorStyles,
    EDITOR_CSS,
    OPERATION_PROGRESS_CSS,
    irEmitterStyles,
  ];

  deviceId: number | null = null;

  protected readonly entityKind = "device" as const;
  protected get entityId(): number | null {
    return this.deviceId;
  }

  private _activeSection: SectionId = "power";
  private _powerMenuOpen = false;
  /** The rename dialog; on the entity itself it also carries the icon / color draft (dialog B). */
  private _rename: {
    target: RenameTarget;
    draft: string;
    error: string;
    appearance?: AppearanceDraft;
    pickerOpen?: boolean;
    tab?: AppearanceTab;
  } | null = null;
  private _deleteConfirm: { target: BackupDeleteTarget; label: string } | null = null;
  private _binding: BindingDialogState | null = null;
  /** The open power sequence (the card's macro editor sub-view, device scope). */
  private _stepEditor: { buttonId: number; name: string } | null = null;
  private _stepDialog: { editIndex: number | null; commandId: number | null; hold: string; error: string } | null = null;
  /** A step drag in flight: the row picked up, the slot it hovers, the pointer's travel and the row's height. */
  private _sorter = new PointerReorder(
    () => Array.from(this.renderRoot.querySelectorAll<HTMLElement>("[data-step-index]")),
    () => this.requestUpdate(),
    (from, to) => this._moveStep(from, to - from),
    () => this._stickyOffset(),
  );
  private get _drag() { return this._sorter.state; }
  /** A command drag in flight (command sort): the same pointer reorder on the commands list. */
  private _commandSorter = new PointerReorder(
    () => Array.from(this.renderRoot.querySelectorAll<HTMLElement>("[data-command-index]")),
    () => this.requestUpdate(),
    (from, to) => this._moveCommand(from, to - from),
    () => this._stickyOffset(),
  );
  /** The payload dialog's inputs (the card's add / edit modes), or null when closed. */
  private _payloadDialog: { mode: "add" | "edit"; commandId: number; snapshot: BackupCommandDecodedBlock | null; rawHex: string; fetchedHex: string } | null = null;
  private _payloadFetching: number | null = null;
  private _addCommandPreparing = false;
  /** The IR pill's dropdown: open, where, the read running, a refused read's line. */
  private _irOpen = false;
  private _irStyle = "";
  /** Keeps the open IR dropdown on its pill when the page moves underneath. */
  private readonly _irAnchor = new AnchoredListFollower(
    pillPopoverOptions,
    (style) => { this._irStyle = style; this.requestUpdate(); },
    () => this.renderRoot.querySelector<HTMLElement>("#editor-ir-pill"),
  );
  private _irChecking = false;
  private _irError: string | null = null;
  private _irEscapeBound = false;
  private _sectionScrollPending = false;
  private _sectionScrollTimer: number | null = null;
  private readonly _onWindowScroll = () => {
    if (this._sectionScrollPending) this._settleSectionScroll();
    else this._trackSection();
  };
  private readonly _onManualScroll = () => {
    if (!this._sectionScrollPending) return;
    this._clearSectionScroll();
    window.scrollTo({ top: window.scrollY, behavior: "instant" });
    this._trackSection();
  };
  private readonly _onScrollKey = (event: KeyboardEvent) => {
    const target = event.composedPath()[0];
    if (target instanceof HTMLElement && (target.matches("input, textarea, select") || target.isContentEditable ||
      (event.key === " " && target.matches("button, a[href]")))) return;
    if (["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End", " "].includes(event.key)) this._onManualScroll();
  };

  // -- lifecycle ---------------------------------------------------------------------------------

  connectedCallback(): void {
    super.connectedCallback();
    window.addEventListener("scroll", this._onWindowScroll, { passive: true });
    window.addEventListener("wheel", this._onManualScroll, { passive: true });
    window.addEventListener("touchstart", this._onManualScroll, { passive: true });
    window.addEventListener("keydown", this._onScrollKey);
  }

  disconnectedCallback(): void {
    super.disconnectedCallback();
    this._sorter.cancel();
    this._commandSorter.cancel();
    window.removeEventListener("scroll", this._onWindowScroll);
    window.removeEventListener("wheel", this._onManualScroll);
    window.removeEventListener("touchstart", this._onManualScroll);
    window.removeEventListener("keydown", this._onScrollKey);
    this._clearSectionScroll();
    this._irOpen = false;
    this._irListen(false);
    this._irAnchor.stop();
  }

  protected _resetView(): void {
    this._clearSectionScroll();
    this._powerMenuOpen = false;
    this._rename = null;
    this._deleteConfirm = null;
    this._binding = null;
    this._stepEditor = null;
    this._stepDialog = null;
    this._sorter.cancel();
    this._commandSorter.cancel();
    this._payloadDialog = null;
    this._payloadFetching = null;
    this._addCommandPreparing = false;
    this._activeSection = "power";
    this._irOpen = false;
    this._irListen(false);
    this._irAnchor.stop();
    this._irChecking = false;
    this._irError = null;
  }

  // -- the working copy --------------------------------------------------------------------------

  private get _workingElement(): BackupBundleDevicePayload | null {
    return this._workingEntity as BackupBundleDevicePayload | null;
  }

  protected get frameStrings(): EntityFrameStrings {
    return S;
  }

  protected _startSync(hubId: string, deviceId: number, element: EntityElement): Promise<ApiResponse<JobView>> {
    return this.api.editDevice(hubId, deviceId, element as unknown as SnapshotEntity, this._snapshot!.snapshot_id);
  }

  protected _startDelete(hubId: string, deviceId: number): Promise<ApiResponse<JobView>> {
    return this.api.removeDevice(hubId, deviceId);
  }

  protected _renderEditing(): TemplateResult {
    return this._stepEditor ? this._renderStepEditor(this._stepEditor) : this._renderEditor();
  }

  // -- the payload dialog (the card's add / edit payload, live mode) ------------------------------

  private get _deviceClass(): string {
    return this.deviceId != null ? bundleDeviceClass(this._working, this.deviceId) ?? "" : "";
  }

  /** The card's `_decodedSnapshotFromFetch`: the server's decoded block becomes the form's pristine block. */
  private _snapshotFromPayload(payload: PayloadView): BackupCommandDecodedBlock | null {
    const decoded = payload.decoded;
    if (!decoded) return null;
    const className = String(decoded.class ?? "").trim().toLowerCase();
    if (!(className in DECODED_CLASS_FORM_SPECS)) return null;
    return { className: className as BackupCommandDecodedBlock["className"], fields: { ...decoded.fields }, trailerHex: String(decoded.trailer_hex ?? ""), edited: false };
  }

  /** Offline: the braces open the payload the file carries (a structured block, else its raw bytes). */
  private _commandHasEditablePayload(commandId: number): boolean {
    const deviceId = this.deviceId;
    if (deviceId == null) return false;
    return Boolean(commandDecodedBlock(this._working, deviceId, commandId) || commandRawPayloadHex(this._working, deviceId, commandId));
  }

  private _openOfflinePayload(commandId: number): void {
    const deviceId = this.deviceId;
    if (deviceId == null) return;
    const snapshot = commandDecodedBlock(this._working, deviceId, commandId);
    const rawHex = snapshot ? "" : commandRawPayloadHex(this._working, deviceId, commandId) ?? "";
    if (!snapshot && !rawHex) return;
    this._payloadDialog = { mode: "edit", commandId, snapshot, rawHex, fetchedHex: "" };
  }

  /** The braces: fetch the command's payload from the hub, then open the dialog on it. */
  private async _fetchAndEditPayload(commandId: number): Promise<void> {
    if (this._offline) {
      this._openOfflinePayload(commandId);
      return;
    }
    const hubId = this._hub?.hub_id;
    const deviceId = this.deviceId;
    if (!hubId || deviceId == null || this._payloadFetching != null) return;
    this._payloadFetching = commandId;
    try {
      const response = await this.api.commandPayload(hubId, deviceId, commandId);
      if (!response.ok || !response.body) {
        this._dockError(response.status === 404 && (response.body as { type?: string } | null)?.type === "payload_not_found" ? S.noPayloadReturned : problemText(response));
        return;
      }
      const payload = response.body;
      const hex = String(payload.hex ?? "").trim();
      if (!hex) {
        this._dockError(S.noPayloadReturned);
        return;
      }
      const snapshot = this._snapshotFromPayload(payload);
      this._payloadDialog = { mode: "edit", commandId, snapshot, rawHex: snapshot ? "" : normalizeCommandPayloadHex(hex) ?? hex, fetchedHex: hex };
    } catch (err) {
      this._dockError(err instanceof Error ? err.message : String(err));
    } finally {
      this._payloadFetching = null;
    }
  }

  /** Add command: the card's per-class seeding (an empty hex form or descriptor on IR, the first command as a template on a wifi class, neutral defaults on an empty one, raw hex otherwise). */
  private async _openAddCommand(): Promise<void> {
    const hubId = this._hub?.hub_id;
    const deviceId = this.deviceId;
    if (!hubId || deviceId == null || !this._working || this._addCommandPreparing) return;
    const deviceClass = this._deviceClass.toLowerCase();
    const open = (snapshot: BackupCommandDecodedBlock | null) => {
      this._payloadDialog = { mode: "add", commandId: 0, snapshot, rawHex: "", fetchedHex: "" };
    };
    if (deviceClass === "ir") {
      const x2 = String(this._hubVersion ?? "").toUpperCase().includes("X2");
      open(x2 ? { className: "ir", fields: { descriptor: "" }, trailerHex: "", edited: false } : null);
      return;
    }
    const existing = deviceCommandItems(this._working, deviceId);
    if (!existing.length) {
      open(defaultDecodedSnapshotForClass(deviceClass, { deviceId, commandId: nextFreeDeviceCommandId(this._working, deviceId) }));
      return;
    }
    if (deviceClass in DECODED_CLASS_FORM_SPECS) {
      this._addCommandPreparing = true;
      try {
        const response = await this.api.commandPayload(hubId, deviceId, existing[0].commandId);
        if (!response.ok || !response.body) {
          this._dockError(problemText(response));
          return;
        }
        open(this._snapshotFromPayload(response.body));
      } catch (err) {
        this._dockError(err instanceof Error ? err.message : String(err));
      } finally {
        this._addCommandPreparing = false;
      }
      return;
    }
    open(null);
  }

  private _closePayloadDialog = (): void => {
    this._payloadDialog = null;
  };

  /** Save from the dialog: an edit marks the row (`edited`), an add appends a row at the next free id (`new`). */
  private _applyPayloadSave(event: CustomEvent<PayloadSaveDetail>): void {
    const dialog = this._payloadDialog;
    const deviceId = this.deviceId;
    if (!dialog || deviceId == null || !this._working) return;
    const { name, restoreData } = event.detail;
    if (this._offline && dialog.mode === "edit") {
      // The card's backup-mode save: merge the changed fields into the file's block, or replace its raw bytes.
      const { changedFields, rawHex, replaceFields } = event.detail;
      if (changedFields && commandDecodedBlock(this._working, deviceId, dialog.commandId)) {
        const trailerHex = String((restoreData.decoded as { trailer_hex?: unknown } | undefined)?.trailer_hex ?? "");
        this._commit(updateCommandDecodedFields(this._working, deviceId, dialog.commandId, changedFields, replaceFields ? { trailerHex } : undefined));
      } else if (rawHex) {
        this._commit(updateCommandRawPayload(this._working, deviceId, dialog.commandId, rawHex));
      } else {
        // Hex bytes morphed into a descriptor: the row gains the structured block next to what it had.
        const row = (this._workingElement?.commands ?? []).find((entry) => Number(entry?.command_id) === dialog.commandId);
        const existing = ((row as { restore_data?: unknown } | undefined)?.restore_data ?? {}) as Record<string, unknown>;
        this._commit(setCommandRestoreData(this._working, deviceId, dialog.commandId, { ...existing, decoded: restoreData.decoded }));
      }
      this._payloadDialog = null;
      return;
    }
    if (dialog.mode === "edit") {
      this._commit(setCommandRestoreData(this._working, deviceId, dialog.commandId, restoreData));
      this._payloadDialog = null;
      return;
    }
    let data = restoreData;
    const newId = nextFreeDeviceCommandId(this._working, deviceId);
    if (newId == null) {
      this._dockError(S.noFreeCommandSlot);
      this._payloadDialog = null;
      return;
    }
    const decoded = data.decoded as { class?: string; fields?: Record<string, unknown> } | undefined;
    if (decoded?.class === "wifi_mqtt" && decoded.fields) {
      data = { ...data, decoded: { ...decoded, fields: { ...decoded.fields, device_id: deviceId & 0xff, command_id: newId & 0xff } } };
    }
    this._commit(addBundleDeviceCommand(this._working, deviceId, newId, name, data));
    this._payloadDialog = null;
  }

  // -- the IR pill (X2 IR devices; IR emitter pill plan, IR5) ------------------------------------

  /** The device's routing bytes on the hub (the snapshot) and in the working copy; null when either has none. */
  private _irRouting(): { baseline: EmitterRouting; routing: EmitterRouting; baselineExtras: { a: number; b: number; c: number } } | null {
    const deviceId = this.deviceId;
    if (this._offline || deviceId == null || !this._working || !this._baseline) return null;
    if (!String(this._hubVersion ?? "").toUpperCase().includes("X2")) return null;
    if (this._deviceClass.toLowerCase() !== "ir") return null;
    const baselineExtras = bundleDeviceExtras(this._baseline, deviceId);
    const baseline = routingFromExtras(baselineExtras);
    const routing = routingFromExtras(bundleDeviceExtras(this._working, deviceId));
    return baselineExtras && baseline && routing ? { baseline, routing, baselineExtras } : null;
  }

  /** A pick (or Undo) lands in the working copy; back at the hub's bytes it takes the hub's own block, so the element compares equal. */
  private _setIrRouting(next: EmitterRouting): void {
    const ir = this._irRouting();
    const deviceId = this.deviceId;
    if (!ir || deviceId == null || !this._working) return;
    const extras = sameRouting(next, ir.baseline) ? ir.baselineExtras : extrasOfRouting(next);
    this._commit(setBundleDeviceExtras(this._working, deviceId, extras));
  }

  private _toggleIr = (trigger: HTMLElement): void => {
    if (this._irOpen) {
      this._closeIr();
      return;
    }
    this._irStyle = this._irAnchor.start(trigger);
    this._irOpen = true;
    this._irListen(true);
    void this._readIr();
  };

  private _closeIr = (): void => {
    this._irListen(false);
    this._irAnchor.stop();
    if (!this._irOpen) return;
    this._irOpen = false;
    void this.updateComplete.then(() => this.renderRoot.querySelector<HTMLElement>("#editor-ir-pill")?.focus());
  };

  /** Escape closes the dropdown wherever focus went; the document is only touched while it is open. */
  private _irListen(on: boolean): void {
    if (on === this._irEscapeBound) return;
    this._irEscapeBound = on;
    if (on) document.addEventListener("keydown", this._onIrKeydown);
    else document.removeEventListener("keydown", this._onIrKeydown);
  }

  private _onIrKeydown = (event: KeyboardEvent): void => {
    if (event.key !== "Escape" || !this._irOpen) return;
    event.preventDefault();
    this._closeIr();
  };

  /** Read the paired remotes and repeaters from the hub (the dropdown opened, or Check again); the rows show the last read meanwhile. */
  private async _readIr(): Promise<void> {
    const hubId = this._hub?.hub_id;
    if (!hubId || this._irChecking) return;
    if (this._hubBusy) {
      this._irError = TOOLS_CARD_STRINGS.irEmitters.readBusy;
      return;
    }
    const key = `${hubId}:${this.deviceId ?? ""}`;
    this._irChecking = true;
    this._irError = null;
    try {
      const { error } = await readIrEmitters(this.api, hubId);
      if (key === `${this._hub?.hub_id ?? ""}:${this.deviceId ?? ""}`) this._irError = error;
    } finally {
      this._irChecking = false;
    }
  }

  private _renderIrPill(): TemplateResult | typeof nothing {
    const ir = this._irRouting();
    const hubId = this._hub?.hub_id ?? "";
    if (!ir || !hubId) return nothing;
    if (!irEmitterLastReadKnown(hubId)) {
      queueMicrotask(() => { void loadIrEmitterLastRead(this.api, hubId).then(() => this.requestUpdate()); });
    }
    return renderPanelIrPill({
      idPrefix: "editor",
      routing: ir.routing,
      baseline: ir.baseline,
      paired: irEmitterLastRead(hubId)?.paired ?? null,
      open: this._irOpen,
      menuStyle: this._irStyle,
      checking: this._irChecking,
      error: this._irError,
      onToggle: this._toggleIr,
      onClose: this._closeIr,
      onChange: (next) => this._setIrRouting(next),
      onUndo: () => this._setIrRouting(ir.baseline),
      onRetry: () => { void this._readIr(); },
    });
  }

  // -- the step editor sub-view (the card's macro editor, device scope) -------------------------

  private _openStepEditor(buttonId: number, name: string): void {
    this._clearSectionScroll();
    this._stepEditor = { buttonId, name };
    this._stepDialog = null;
    window.scrollTo({ top: 0 });
  }

  private _closeStepEditor = (): void => {
    this._stepEditor = null;
    this._stepDialog = null;
  };

  private _stepItems(): BackupMacroStepItem[] {
    const editor = this._stepEditor;
    if (!editor || !this._working || this.deviceId == null) return [];
    return deviceMacroStepItems(this._working, this.deviceId, editor.buttonId);
  }

  private _openAddStep = (): void => {
    if (!this._working || this.deviceId == null) return;
    const commands = deviceCommandItems(this._working, this.deviceId);
    this._stepDialog = { editIndex: null, commandId: commands[0]?.commandId ?? null, hold: "0", error: "" };
  };

  private _openEditStep(item: BackupMacroStepItem): void {
    this._stepDialog = { editIndex: item.index, commandId: item.commandId, hold: byteToSeconds(item.hold), error: "" };
  }

  private _closeStepDialog = (): void => {
    this._stepDialog = null;
  };

  private _applyStep = (): void => {
    const dialog = this._stepDialog;
    const editor = this._stepEditor;
    const deviceId = this.deviceId;
    if (!dialog || !editor || deviceId == null || !this._working) return;
    const commandId = Number(dialog.commandId);
    if (!commandId) {
      this._stepDialog = { ...dialog, error: S.stepNoCommands };
      return;
    }
    const hold = secondsToByte(dialog.hold);
    const next = dialog.editIndex === null
      ? addDeviceMacroCommandStep(this._working, deviceId, editor.buttonId, commandId, hold)
      : updateDeviceMacroStep(this._working, deviceId, editor.buttonId, dialog.editIndex, { commandId, hold });
    this._commit(next);
    this._stepDialog = null;
  };

  private _removeStep(index: number): void {
    const editor = this._stepEditor;
    if (!editor || this.deviceId == null || !this._working) return;
    this._commit(removeDeviceMacroStep(this._working, this.deviceId, editor.buttonId, index));
  }

  /** The arrow keys on the drag handle move a step one place (the pointer drags it). */
  private _moveStep(index: number, delta: number): void {
    const editor = this._stepEditor;
    if (!editor || this.deviceId == null || !this._working) return;
    const items = this._stepItems();
    const target = index + delta;
    if (target < 0 || target >= items.length) return;
    const order = items.map((_, i) => i);
    const [moved] = order.splice(index, 1);
    order.splice(target, 0, moved);
    this._commit(reorderDeviceMacroSteps(this._working, this.deviceId, editor.buttonId, order));
  }

  /** Move a command in the order the remote lists them (command sort); Sync writes it. */
  private _moveCommand(index: number, delta: number): void {
    const deviceId = this.deviceId;
    if (deviceId == null || !this._working) return;
    const ids = deviceCommandItems(this._working, deviceId).map((item) => item.commandId);
    const target = index + delta;
    if (index < 0 || target < 0 || index >= ids.length || target >= ids.length) return;
    const [moved] = ids.splice(index, 1);
    ids.splice(target, 0, moved);
    this._commit(reorderBundleDeviceCommands(this._working, deviceId, ids));
  }

  // -- drag and drop on pointer events (the card uses ha-sortable) ------------------------------

  private _dragStart(event: PointerEvent, index: number): void { this._sorter.start(event, index); }
  private _dragMove(event: PointerEvent): void { this._sorter.move(event); }
  private _dragEnd(event: PointerEvent): void { this._sorter.end(event); }
  private _dragCancel(event: PointerEvent): void { this._sorter.cancel(event); }
  private _dragTransform(index: number): string { return this._sorter.transform(index); }

  private _setStepWait(item: BackupMacroStepItem, event: Event): void {
    const editor = this._stepEditor;
    if (!editor || this.deviceId == null || !this._working) return;
    const input = event.target as HTMLInputElement;
    const wait = secondsToByte(input.value);
    // Reflect the snapped 0.5 s value at once: a re-render alone cannot fix a value that rounds to the current byte.
    input.value = byteToSeconds(wait);
    this._commit(setDeviceMacroStepWait(this._working, this.deviceId, editor.buttonId, item.index, wait));
  }

  // -- section nav -------------------------------------------------------------------------------------

  private _sectionItems(): Array<{ id: SectionId; icon: string; label: string }> {
    const deviceClass = this.deviceId != null ? bundleDeviceClass(this._working, this.deviceId) ?? "" : "";
    const hasNetwork = IP_HEAD_DEVICE_CLASSES.has(deviceClass);
    if (this._hubOwned) {
      // The hub's own Matter device: its button names and assignments only.
      return [
        { id: "commands", icon: mdiFormatListBulleted, label: S.detailCommands },
        { id: "bindings", icon: mdiGestureTapButton, label: S.detailButtons },
      ];
    }
    return [
      { id: "power", icon: mdiPowerPlugOutline, label: S.detailPower },
      ...(hasNetwork ? [{ id: "network" as const, icon: mdiLanConnect, label: S.detailNetwork }] : []),
      { id: "commands", icon: mdiFormatListBulleted, label: S.detailCommands },
      { id: "bindings", icon: mdiGestureTapButton, label: S.detailButtons },
    ];
  }

  private _scrollToSection(id: SectionId): void {
    const section = this.renderRoot.querySelector<HTMLElement>(`[data-edit-section="${id}"]`);
    if (!section) return;
    const top = window.scrollY + section.getBoundingClientRect().top - this._stickyOffset() - 8;
    this._activeSection = id;
    this._sectionScrollPending = true;
    this._settleSectionScroll();
    window.scrollTo({ top: Math.max(0, top), behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth" });
  }

  /** Hold the clicked section through intermediate scroll positions. Release
   * after scrolling settles, also when the target was already in view. */
  private _settleSectionScroll(): void {
    if (this._sectionScrollTimer !== null) window.clearTimeout(this._sectionScrollTimer);
    this._sectionScrollTimer = window.setTimeout(() => this._clearSectionScroll(), 160);
  }

  private _clearSectionScroll(): void {
    if (this._sectionScrollTimer !== null) window.clearTimeout(this._sectionScrollTimer);
    this._sectionScrollTimer = null;
    this._sectionScrollPending = false;
  }

  private _trackSection(): void {
    if (this._stage !== "editing") return;
    const sections = Array.from(this.renderRoot.querySelectorAll<HTMLElement>("[data-edit-section]"));
    if (!sections.length) return;
    const atBottom = window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 2;
    if (atBottom) {
      const last = sections[sections.length - 1].dataset.editSection as SectionId;
      if (last !== this._activeSection) this._activeSection = last;
      return;
    }
    const marker = this._stickyOffset() + 24;
    let active = sections[0].dataset.editSection as SectionId;
    for (const section of sections) {
      if (section.getBoundingClientRect().top <= marker) active = section.dataset.editSection as SectionId;
    }
    if (active !== this._activeSection) this._activeSection = active;
  }

  // -- classification -----------------------------------------------------------------------------------

  private get _brand(): string {
    return this.deviceId != null ? bundleDeviceBrand(this._working, this.deviceId) : "";
  }

  /** The hub's own device (the X2's Matter device): read-only here, as in the card. */
  private get _hubOwned(): boolean {
    return isHubOwnedDeviceClass(this._deviceClass);
  }

  /** A Wifi Commands device deployed by Home Assistant: editable with a warning (plan decision 11). */
  private get _managedByHa(): boolean {
    if (this._offline) return false;
    return isManagedWifiBrand(this._brand) && !isWifiEventsBrand(this._brand);
  }

  /** A keyed server Wifi Device (brand `c0-<key>`, callbacks.py): its commands are the Wifi
   *  Commands tab's slots, and editing them here would make its next Sync decline (CR-F5b-5). */
  private get _isServerWifiDevice(): boolean {
    return !this._offline && this._brand.startsWith("c0-") && !this._isDefaultCallbackDevice;
  }

  private get _isDefaultCallbackDevice(): boolean {
    return this._callbackDeviceId != null && this.deviceId === this._callbackDeviceId;
  }

  /** The server's callback devices (the default one and every keyed Wifi Device): their
   *  spec-owned parts are not edited here (plan decision 12). */
  private get _isCallbackDevice(): boolean {
    return this._isDefaultCallbackDevice || this._isServerWifiDevice;
  }

  /** The card's Wifi Events pairing applies to both the HA events device and the server's callback device. */
  private get _pairedRecords(): boolean {
    return isWifiEventsBrand(this._brand) || this._isCallbackDevice;
  }

  private get _title(): string {
    return String(this._workingElement?.device?.name ?? "").trim();
  }

  // -- rename dialog --------------------------------------------------------------------------------------

  /** `pickerOpen`: the header tile opens the dialog with the icon picker showing. */
  private _openRename(target: RenameTarget): void {
    const deviceId = this.deviceId;
    if (deviceId == null || !this._working) return;
    let draft = "";
    if (target.kind === "device") draft = this._title;
    else if (target.kind === "device_ip") draft = deviceIpAddress(this._working, deviceId) || "";
    else draft = deviceCommandItems(this._working, deviceId).find((c) => c.commandId === target.commandId)?.label ?? "";
    this._rename = target.kind === "device"
      ? { target, draft, error: "", appearance: bundleEntityAppearance(this._working, "device", deviceId), pickerOpen: false, tab: "icon" }
      : { target, draft, error: "" };
  }

  /** The way into the edit dialog: the device's hub icon with a pencil badge, or a plain pencil without one. */
  private _renderHeaderEdit(): TemplateResult | typeof nothing {
    const deviceId = this.deviceId;
    if (deviceId == null || !this._working) return nothing;
    const label = iconHubLine(this._hubVersion) != null ? B.editDevice : S.renameDevice;
    const appearance = bundleEntityAppearance(this._working, "device", deviceId);
    const tile = entityTile(this._hubVersion, appearance.icon, appearance.colorId);
    const open = () => this._openRename({ kind: "device" });
    if (tile) return renderDetailEntityTile(tile, { id: "editor-rename", label, onClick: open });
    return html`<button class="icon-btn" id="editor-rename" type="button" aria-label=${label} title=${label} @click=${open}>${icon(mdiPencil)}</button>`;
  }

  private _closeRename = (): void => {
    this._rename = null;
  };

  private _renameInput = (event: Event): void => {
    if (!this._rename) return;
    const input = event.currentTarget as HTMLInputElement;
    if (this._rename.target.kind === "device_ip") {
      this._rename = { ...this._rename, draft: input.value, error: "" };
    } else {
      const value = sanitizeName(this._hubVersion, input.value);
      input.value = value;
      this._rename = { ...this._rename, draft: value, error: "" };
    }
  };

  private _applyRename = (): void => {
    const dialog = this._rename;
    const deviceId = this.deviceId;
    if (!dialog || deviceId == null || !this._working) return;
    if (dialog.target.kind === "device_ip") {
      const draft = dialog.draft.trim();
      if (draft && !IPV4_PATTERN.test(draft)) {
        this._rename = { ...dialog, error: S.ipv4Required };
        return;
      }
      this._commit(updateBundleDeviceIp(this._working, deviceId, draft));
      this._rename = null;
      return;
    }
    const next = sanitizeName(this._hubVersion, dialog.draft);
    if (!next) {
      this._rename = { ...dialog, error: S.enterName };
      return;
    }
    if (dialog.target.kind === "device") {
      // Only what the user picked: an untouched draft keeps the record's own
      // bytes, a never-picked color 0 included.
      const base = bundleEntityAppearance(this._working, "device", deviceId);
      const picked = dialog.appearance ?? base;
      this._commit(setBundleEntityAppearance(renameBundleDevice(this._working, deviceId, next), "device", deviceId, {
        icon: picked.icon != null && picked.icon !== base.icon ? picked.icon : null,
        colorId: picked.colorId != null && picked.colorId !== base.colorId ? picked.colorId : null,
      }));
    }
    else {
      const commandId = dialog.target.commandId;
      // The hub's own Matter buttons never share a name (as in the app).
      if (this._hubOwned && deviceCommandItems(this._working, deviceId).some((item) => item.commandId !== commandId && item.label.trim() === next.trim())) {
        this._rename = { ...dialog, error: S.matterButtonNameTaken };
        return;
      }
      this._commit(renameBundleDeviceCommand(this._working, deviceId, commandId, next));
    }
    this._rename = null;
  };

  // -- delete confirm ---------------------------------------------------------------------------------------

  private _deleteFromRename = (): void => {
    const deviceId = this.deviceId;
    if (deviceId == null) return;
    this._closeRename();
    this._openDeleteConfirm({ kind: "device", deviceId }, this._title);
  };

  private _openDeleteConfirm(target: BackupDeleteTarget, label: string): void {
    this._deleteConfirm = { target, label };
  }

  private _closeDeleteConfirm = (): void => {
    this._deleteConfirm = null;
  };

  private _confirmDelete = (): void => {
    const dialog = this._deleteConfirm;
    const deviceId = this.deviceId;
    if (!dialog || deviceId == null || !this._working) return;
    const target = dialog.target;
    if (target.kind === "device") {
      this._deleteConfirm = null;
      void this._deleteEntity();
      return;
    }
    // Live row deletes mirror the hub's cascade but never rewrite activity membership (the card's rule);
    // an offline edit keeps the full reconcile.
    const deleteOptions = { reconcileMembership: this._offline };
    let next = applyBundleDelete(this._working, target, deleteOptions);
    if (target.kind === "command" && this._pairedRecords && !this._offline) {
      // The count as the editor opened it: the working copy loses two records per paired delete.
      const slots = wifiEventsSlotCount(this._baselineEntity as BackupBundleDevicePayload | null);
      if (slots > 0 && Number(target.commandId) <= slots) {
        next = applyBundleDelete(next, { kind: "command", deviceId, commandId: Number(target.commandId) + slots }, deleteOptions);
      }
    }
    this._commit(next);
    this._deleteConfirm = null;
  };

  private _deleteTitle(target: BackupDeleteTarget, label: string): string {
    const name = label || S.thisItem;
    switch (target.kind) {
      case "device":
        return S.deleteDeviceTitle(name);
      case "command":
        return S.deleteCommandTitle(name);
      case "device_binding":
        return S.deleteBindingTitle(name);
      default:
        return name;
    }
  }

  // -- power control ------------------------------------------------------------------------------------------

  private _powerOptions(): Array<{ mode: number; label: string; sub: string }> {
    return [
      { mode: IDLE_BEHAVIOR_DISABLED, label: S.powerControlDisabled, sub: S.powerControlDisabledSub },
      { mode: IDLE_BEHAVIOR_AUTO_OFF, label: S.powerControlAutoOff, sub: S.powerControlAutoOffSub },
      { mode: IDLE_BEHAVIOR_STAY_ON, label: S.powerControlStayOn, sub: S.powerControlStayOnSub },
      { mode: IDLE_BEHAVIOR_ALWAYS_ON, label: S.powerControlAlwaysOn, sub: S.powerControlAlwaysOnSub },
    ];
  }

  private _selectPower(mode: number): void {
    this._powerMenuOpen = false;
    const deviceId = this.deviceId;
    if (deviceId == null || !this._working) return;
    if (deviceIdleBehavior(this._working, deviceId) === mode) return;
    this._commit(updateBundleDeviceIdleBehavior(this._working, deviceId, mode));
  }

  // -- binding dialog -----------------------------------------------------------------------------------------

  private _openAddBinding(): void {
    const deviceId = this.deviceId;
    if (deviceId == null || !this._working) return;
    const unbound = unboundButtonsForDevice(this._working, deviceId);
    if (!unbound.length) return;
    const commands = deviceCommandItems(this._working, deviceId);
    this._binding = { editButtonId: null, buttonId: unbound[0].code, commandId: commands[0]?.commandId ?? null, longPress: false, longPressCommandId: commands[0]?.commandId ?? null, error: "" };
  }

  private _openEditBinding(buttonId: number): void {
    const deviceId = this.deviceId;
    if (deviceId == null || !this._working) return;
    const item = deviceButtonBindingItems(this._working, deviceId).find((entry) => entry.buttonId === Number(buttonId));
    if (!item) return;
    this._binding = { editButtonId: item.buttonId, buttonId: item.buttonId, commandId: item.commandId, longPress: Boolean(item.longPress), longPressCommandId: item.longPress?.commandId ?? null, error: "" };
  }

  private _closeBinding = (): void => {
    this._binding = null;
  };

  private _applyBinding = (): void => {
    const dialog = this._binding;
    const deviceId = this.deviceId;
    if (!dialog || deviceId == null || !this._working) return;
    const buttonId = Number(dialog.buttonId);
    const commandId = Number(dialog.commandId);
    if (!buttonId || !commandId) {
      this._binding = { ...dialog, error: S.bindingIncomplete };
      return;
    }
    const longPressCommandId = dialog.longPress && dialog.longPressCommandId ? Number(dialog.longPressCommandId) : null;
    this._commit(upsertDeviceButtonBinding(this._working, deviceId, { buttonId, commandId, longPressCommandId }));
    this._binding = null;
  };

  // -- render --------------------------------------------------------------------------------------------------

  private _renderStepEditor(editor: { buttonId: number; name: string }): TemplateResult {
    const items = this._stepItems();
    return html`
      <div class="tab-panel tab-panel--detail">
        <div class="detail-view ${this._drag ? "is-sorting" : ""}" id="step-editor">
          <div class="sticky-header">
            <div class="detail-title-row">
              <div class="detail-title-main">
                <button class="back-btn" id="step-back" type="button" aria-label=${S.back} @click=${this._closeStepEditor}>${icon(mdiArrowLeft)}</button>
                <div class="detail-title-stack">
                  <div class="detail-crumbs">
                    <button class="detail-crumb" type="button" @click=${this._requestClose}>${S.crumbDevices}</button>
                    <span class="detail-crumb-sep" aria-hidden="true">›</span>
                    <button class="detail-crumb" type="button" @click=${this._closeStepEditor}>${this._title}</button>
                    <span class="detail-crumb-sep" aria-hidden="true">›</span>
                  </div>
                  <div class="detail-title" id="step-title">${editor.name}</div>
                </div>
              </div>
            </div>
          </div>
          <div class="detail-scroll">
            <div class="quick-access-section">
              <div class="quick-access-head">
                <div class="quick-access-head-main"><div class="quick-access-title">${S.steps}</div><div class="quick-access-sub">${S.macroStepsSortableHelp}</div></div>
                <div class="quick-access-head-actions"><button class="quick-access-add-btn" id="step-add" type="button" @click=${this._openAddStep}>${icon(mdiPlus)}<span>${S.addStep}</span></button></div>
              </div>
              ${items.length
                ? html`<div class="quick-access-list"><div class="quick-access-sortable-container">${items.map((item, position) => this._renderStepRow(item, position, items.length))}</div></div>`
                : html`<div class="quick-access-empty">${S.noMacroSteps}</div>`}
            </div>
          </div>
        </div>
        ${this._renderStepDialog()}
        ${this._renderExitConfirmDialog()}
      </div>
    `;
  }

  private _renderStepRow(item: BackupMacroStepItem, position: number, count: number): TemplateResult {
    const meta = item.kind === "command" && item.hold > 0 ? S.holdLabel(byteToSeconds(item.hold)) : "";
    // The last step's wait is dead time and stays hidden, except in a power-on/off sequence:
    // there it is the device's boot (or shutdown) delay before the activity carries on.
    const editor = this._stepEditor;
    const showWait = position < count - 1 || (editor != null && deviceMacroKeepsTrailingWait(editor.buttonId));
    const drag = this._drag;
    const dragging = drag?.from === position;
    const transform = this._dragTransform(position);
    return html`
      <div class="quick-access-sortable-item ${dragging ? "is-dragging" : drag ? "is-shifting" : ""}" data-step-index=${item.index} style=${transform ? `transform: ${transform}` : ""}>
        <div class="quick-access-row quick-access-row--step">
          <button class="quick-access-drag step-handle" type="button" aria-label=${S.dragStepAria} title=${S.dragStepAria}
            @mousedown=${(event: MouseEvent) => event.preventDefault()}
            @pointerdown=${(event: PointerEvent) => this._dragStart(event, position)}
            @pointermove=${(event: PointerEvent) => this._dragMove(event)}
            @pointerup=${(event: PointerEvent) => this._dragEnd(event)}
            @pointercancel=${(event: PointerEvent) => this._dragCancel(event)}
            @keydown=${(event: KeyboardEvent) => { if (event.key === "ArrowUp") { event.preventDefault(); this._moveStep(item.index, -1); } else if (event.key === "ArrowDown") { event.preventDefault(); this._moveStep(item.index, 1); } }}
          >${icon(mdiDragVerticalVariant)}</button>
          <div class="quick-access-main">
            <div class="quick-access-label-row"><div class="quick-access-label">${item.label}</div><div class="quick-access-chip">${S.stepChipCommand}</div></div>
            ${meta ? html`<div class="quick-access-meta">${meta}</div>` : nothing}
          </div>
          <div class="quick-access-actions">
            <button class="icon-btn step-edit" type="button" aria-label=${S.editStepAria} title=${S.editStepAria} @click=${() => this._openEditStep(item)}>${icon(mdiPencil)}</button>
            <button class="icon-btn icon-btn--danger step-delete" type="button" aria-label=${S.deleteStepAria} title=${S.deleteStepAria} @click=${() => this._removeStep(item.index)}>${icon(mdiTrashCanOutline)}</button>
          </div>
        </div>
        ${!showWait
          ? nothing
          : html`<label class="step-wait" title=${S.stepWaitAria}>
              <span class="step-wait-caption">${S.stepWaitLabel}</span>
              <span class="step-wait-field">
                <input class="step-wait-input" type="number" min="0" max="120" step="0.5" aria-label=${S.stepWaitAria} .value=${byteToSeconds(item.wait)} @change=${(event: Event) => this._setStepWait(item, event)} />
                <span class="step-wait-unit">${S.stepWaitUnit}</span>
              </span>
            </label>`}
      </div>
    `;
  }

  private _renderStepDialog(): TemplateResult | typeof nothing {
    const dialog = this._stepDialog;
    const deviceId = this.deviceId;
    if (!dialog || deviceId == null || !this._working) return nothing;
    const commands = deviceCommandItems(this._working, deviceId);
    const isEdit = dialog.editIndex !== null;
    const canSave = dialog.commandId != null;
    return html`
      <div class="modal-backdrop" @click=${this._closeStepDialog}>
        <div class="dialog small" id="step-dialog" @click=${(event: Event) => event.stopPropagation()}>
          <div class="dialog-header"><div class="dialog-title">${isEdit ? S.stepDialogEditTitle : S.stepDialogAddTitle}</div><button class="dialog-close" type="button" aria-label=${S.stepCancel} @click=${this._closeStepDialog}>${icon(mdiClose)}</button></div>
          <div class="dialog-body">
            <div class="decoded-field">
              <label class="decoded-field-label" for="sb-step-command">${S.stepCommand}</label>
              ${commands.length === 0
                ? html`<div class="quick-access-empty">${S.stepNoCommands}</div>`
                : html`<select id="sb-step-command" class="decoded-field-input" @change=${(event: Event) => { const raw = (event.currentTarget as HTMLSelectElement).value; this._stepDialog = { ...dialog, commandId: raw === "" ? null : Number(raw), error: "" }; }}>
                    ${commands.map((command) => html`<option value=${command.commandId} ?selected=${command.commandId === dialog.commandId}>${command.label}</option>`)}
                  </select>`}
            </div>
            <div class="decoded-field">
              <label class="decoded-field-label" for="sb-step-hold">${S.stepHoldSeconds}</label>
              <input id="sb-step-hold" class="decoded-field-input" type="number" min="0" max="120" step="0.5" .value=${dialog.hold}
                @input=${(event: Event) => { this._stepDialog = { ...dialog, hold: (event.currentTarget as HTMLInputElement).value }; }}
                @change=${(event: Event) => { this._stepDialog = { ...dialog, hold: byteToSeconds(secondsToByte((event.currentTarget as HTMLInputElement).value)) }; }} />
            </div>
          </div>
          <div class="dialog-footer">
            <div class="dialog-footer-note">${dialog.error}</div>
            <div class="dialog-footer-actions">
              <button class="dialog-btn" type="button" @click=${this._closeStepDialog}>${S.stepCancel}</button>
              <button class="dialog-btn dialog-btn-primary" id="step-save" type="button" ?disabled=${!canSave} @click=${this._applyStep}>${isEdit ? S.stepSave : S.stepAdd}</button>
            </div>
          </div>
        </div>
      </div>
    `;
  }

  private _renderEditor(): TemplateResult {
    const deviceId = this.deviceId!;
    const hubOwned = this._hubOwned;
    const sections = this._sectionItems();
    const dirty = this._dirty;
    const callback = this._isCallbackDevice;
    const irPill = this._renderIrPill();
    return html`
      <div class="tab-panel tab-panel--detail">
        <div class="detail-view" id="device-editor">
          <div class="sticky-header">
            <div class="detail-title-row">
              <div class="detail-title-main">
                <button class="back-btn" id="editor-back" type="button" aria-label=${S.back} @click=${this._requestClose}>${icon(mdiArrowLeft)}</button>
                ${callback || hubOwned ? nothing : this._renderHeaderEdit()}
                <div class="detail-title-stack">
                  <div class="detail-title" id="editor-title">${this._title}</div>
                  <div class="detail-title-meta">
                    ${irPill !== nothing
                      ? irPill
                      : html`<div class="detail-crumbs"><button class="detail-crumb" type="button" @click=${this._requestClose}>${S.crumbDevices}</button></div>`}
                    ${this._offline && dirty ? html`<span class="edit-unsaved-chip" id="editor-unsaved" title=${S.unsavedTooltip}>${S.unsaved}</span>` : nothing}
                  </div>
                </div>
              </div>
              ${this._offline
                ? nothing
                : html`<div class="detail-title-actions"><button class="detail-sync-btn ${dirty ? "sync-btn-primary" : "detail-sync-btn--state-ok"}" id="editor-sync" type="button" title=${dirty ? S.syncToHub : S.syncUpToDate} aria-label=${dirty ? S.syncToHub : S.syncUpToDate} ?disabled=${!dirty || this._hubBusy} @click=${() => void this._sync()}><span class="detail-sync-icon">${icon(dirty ? mdiSync : mdiCheck)}</span><span class="detail-sync-label">${dirty ? S.syncToHub : S.syncUpToDate}</span></button></div>`}
            </div>
            ${sections.length > 1
              ? html`<div class="detail-section-nav" role="tablist" aria-label=${S.detailSectionsAria}>
                  ${sections.map((item) => html`<button class="detail-section-nav-btn ${item.id === this._activeSection ? "active" : ""}" type="button" role="tab" data-section=${item.id} aria-selected=${String(item.id === this._activeSection)} @click=${() => this._scrollToSection(item.id)}>${icon(item.icon)}<span class="detail-section-nav-label">${item.label}</span></button>`)}
                </div>`
              : nothing}
          </div>
          <div class="detail-scroll">
            ${this._renderEditorBanners()}
            ${this._managedByHa ? html`<div class="notice-banner" id="editor-managed-warning">${icon(mdiWifiCog)}<span>${S.managedWifiWarning}</span></div>` : nothing}
            ${callback ? html`<div class="notice-banner notice-banner--info" id="editor-callback-note">${icon(mdiInformationOutline)}<span>${this._isServerWifiDevice ? S.serverWifiDeviceNote : S.callbackDeviceNote}</span></div>` : nothing}
            ${hubOwned
              ? html`<div class="notice-banner notice-banner--info" id="editor-hub-owned-note">${icon(MATTER_ICON_PATH)}<span><strong>${S.hubOwnedTitle}</strong> ${S.hubOwnedIntro} ${S.hubOwnedBody}</span></div>
                ${this._renderCommandsSection(deviceId)}
                ${this._renderBindingsSection(deviceId)}`
              : html`
                ${this._renderPowerSection(deviceId)}
                ${this._renderNetworkSection(deviceId)}
                ${this._renderCommandsSection(deviceId)}
                ${this._renderBindingsSection(deviceId)}
              `}
          </div>
        </div>
        ${this._renderRenameDialog()}
        ${this._renderDeleteConfirmDialog()}
        ${this._renderBindingDialog()}
        ${this._renderExitConfirmDialog()}
        ${this._payloadDialog
          ? html`<sb-payload-dialog .api=${this.api} .hubId=${this._hub?.hub_id ?? ""} .offline=${this._offline} .hubVersion=${this._hubVersion} .deviceClass=${this._deviceClass} .mode=${this._payloadDialog.mode} .snapshot=${this._payloadDialog.snapshot} .rawHex=${this._payloadDialog.rawHex} .fetchedHex=${this._payloadDialog.fetchedHex} @sb-payload-close=${this._closePayloadDialog} @sb-payload-save=${(event: CustomEvent<PayloadSaveDetail>) => this._applyPayloadSave(event)}></sb-payload-dialog>`
          : nothing}
      </div>
    `;
  }

  private _renderPowerSection(deviceId: number): TemplateResult {
    const mode = deviceIdleBehavior(this._working, deviceId);
    const disabled = mode === IDLE_BEHAVIOR_DISABLED;
    const options = this._powerOptions();
    const selected = options.find((opt) => opt.mode === mode) ?? null;
    const open = this._powerMenuOpen;
    const row = (buttonId: number, label: string) => {
      const count = deviceMacroStepItems(this._working!, deviceId, buttonId).length;
      return html`<div class="quick-access-sortable-item">
        <button class="edit-selection-row" type="button" data-sequence=${buttonId} aria-disabled=${disabled ? "true" : "false"} tabindex=${disabled ? "-1" : "0"} @click=${() => { if (!disabled) this._openStepEditor(buttonId, label); }}>
          <span class="selection-main"><span class="selection-label">${label}</span><span class="selection-sub">${S.macroStepsCount(count)}</span></span>
          <span class="selection-chevron">${icon(mdiChevronRight)}</span>
        </button>
      </div>`;
    };
    return html`
      <div class="quick-access-section" data-edit-section="power">
        <div class="quick-access-head"><div class="quick-access-head-main"><div class="quick-access-title">${S.powerSetupTitle}</div><div class="quick-access-sub">${S.powerSetupDeviceSub}</div></div></div>
        ${this._isCallbackDevice
          ? nothing
          : html`<div class="power-control" id="power-control" data-open=${open ? "true" : "false"}>
              <button class="power-control-trigger" type="button" aria-haspopup="listbox" aria-expanded=${String(open)} @click=${() => { this._powerMenuOpen = !open; }}>
                <span class="selection-main"><span class="selection-label">${selected ? selected.label : S.powerControlUnset}</span><span class="selection-sub">${selected ? selected.sub : S.powerControlUnsetSub}</span></span>
                <span class="selection-chevron">${icon(mdiChevronDown)}</span>
              </button>
              ${open
                ? html`<button class="power-control-backdrop" type="button" tabindex="-1" aria-hidden="true" @click=${() => { this._powerMenuOpen = false; }}></button>
                    <div class="power-control-menu" role="listbox" aria-label=${S.powerControlTitle}>
                      ${options.map((opt) => html`<button class="power-control-option" type="button" role="option" data-mode=${opt.mode} aria-selected=${String(opt.mode === mode)} aria-checked=${String(opt.mode === mode)} @click=${() => this._selectPower(opt.mode)}>
                        <span class="selection-main"><span class="selection-label">${opt.label}</span><span class="selection-sub">${opt.sub}</span></span>
                        <span class="selection-chevron">${opt.mode === mode ? icon(mdiCheck) : nothing}</span>
                      </button>`)}
                    </div>`
                : nothing}
            </div>`}
        <div class="quick-access-list">
          ${disabled ? html`<div class="power-sequences-note">${S.powerSequencesDisabledNote}</div>` : nothing}
          <div class="quick-access-sortable-container power-sequences" data-disabled=${disabled ? "true" : "false"}>
            ${row(198, S.powerOnLabel)}
            ${row(199, S.powerOffLabel)}
          </div>
        </div>
      </div>
    `;
  }

  private _renderNetworkSection(deviceId: number): TemplateResult | typeof nothing {
    const deviceClass = bundleDeviceClass(this._working, deviceId) ?? "";
    if (!IP_HEAD_DEVICE_CLASSES.has(deviceClass)) return nothing;
    const ip = deviceIpAddress(this._working, deviceId);
    return html`
      <div class="quick-access-section" data-edit-section="network">
        <div class="quick-access-head"><div class="quick-access-head-main"><div class="quick-access-title">${S.detailNetwork}</div><div class="quick-access-sub">${S.networkDescription}</div></div></div>
        <div class="quick-access-list"><div class="quick-access-sortable-container"><div class="quick-access-sortable-item">
          <div class="quick-access-row">
            <div class="quick-access-main">
              <div class="quick-access-label-row"><div class="quick-access-label" id="editor-ip">${ip || S.hubNameNotSet}</div><div class="quick-access-chip">${S.ipChip}</div></div>
              <div class="quick-access-meta">${S.ipv4Description}</div>
            </div>
            <div class="quick-access-actions">
              <button class="icon-btn" id="editor-edit-ip" type="button" aria-label=${S.editIpAria} title=${S.editIpAria} @click=${() => this._openRename({ kind: "device_ip" })}>${icon(mdiPencil)}</button>
            </div>
          </div>
        </div></div></div>
      </div>
    `;
  }

  private _renderCommandsSection(deviceId: number): TemplateResult {
    const items = deviceCommandItems(this._working, deviceId);
    const element = this._workingElement;
    const callback = this._isCallbackDevice;
    // The hub's own Matter buttons: a name is all a user may change.
    const nameOnly = this._hubOwned;
    // Command sort: any device with two or more commands, except the hub's
    // own Matter device and a server-managed callback device.
    const canReorder = !callback && !nameOnly && items.length > 1;
    const drag = this._commandSorter.state;
    const pendingAdd = (commandId: number) => Boolean((element?.commands ?? []).find((row) => Number(row?.command_id) === commandId)?.restore_data?.new);
    return html`
      <div class="quick-access-section" data-edit-section="commands">
        <div class="quick-access-head">
          <div class="quick-access-head-main"><div class="quick-access-title">${S.detailCommands}</div><div class="quick-access-sub">${nameOnly ? S.matterCommandsHelp : this._offline ? S.commandsBackupHelp : S.commandsLiveHelp} ${canReorder ? S.commandsReorderHint : nothing}</div></div>
          ${callback || this._offline || nameOnly
            ? nothing
            : html`<div class="quick-access-head-actions"><button class="quick-access-add-btn" id="editor-add-command" type="button" ?disabled=${this._addCommandPreparing} @click=${() => void this._openAddCommand()}>${icon(this._addCommandPreparing ? mdiLoading : mdiPlus, this._addCommandPreparing ? "sb-spin" : "")}<span>${S.addCommand}</span></button></div>`}
        </div>
        ${items.length
          ? html`<div class="quick-access-list"><div class="quick-access-sortable-container">
              ${items.map((item, position) => html`<div class="quick-access-sortable-item ${drag?.from === position ? "is-dragging" : drag ? "is-shifting" : ""}" data-kind="command" data-command-id=${item.commandId} data-command-index=${position} style=${this._commandSorter.transform(position) ? `transform: ${this._commandSorter.transform(position)}` : ""}>
                <div class="quick-access-row ${canReorder ? "quick-access-row--step" : ""}">
                  ${canReorder
                    ? html`<button class="quick-access-drag command-handle" type="button" aria-label=${S.reorderHandleAria(item.label)} title=${S.reorderHandleAria(item.label)}
                        @mousedown=${(event: MouseEvent) => event.preventDefault()}
                        @pointerdown=${(event: PointerEvent) => this._commandSorter.start(event, position)}
                        @pointermove=${(event: PointerEvent) => this._commandSorter.move(event)}
                        @pointerup=${(event: PointerEvent) => this._commandSorter.end(event)}
                        @pointercancel=${(event: PointerEvent) => this._commandSorter.cancel(event)}
                        @keydown=${(event: KeyboardEvent) => this._commandHandleKey(event, position, items.length)}
                      >${icon(mdiDragVerticalVariant)}</button>`
                    : nothing}
                  <div class="quick-access-main">
                    <div class="quick-access-label-row"><div class="quick-access-label">${item.label}</div><div class="quick-access-chip">${pendingAdd(item.commandId) ? S.newCommandChip : S.commandChip}</div></div>
                    <div class="quick-access-meta">${S.commandId} ${item.commandId}</div>
                  </div>
                  <div class="quick-access-actions">
                    ${callback
                      ? nothing
                      : html`<button class="icon-btn command-rename" type="button" aria-label=${S.renameCommandAria} title=${S.renameCommandAria} @click=${() => this._openRename({ kind: "command", commandId: item.commandId })}>${icon(mdiPencil)}</button>
                          ${nameOnly || pendingAdd(item.commandId) || (this._offline && !this._commandHasEditablePayload(item.commandId))
                            ? nothing
                            : html`<button class="icon-btn command-payload ${this._payloadFetching === item.commandId ? "is-fetching" : ""}" type="button" aria-label=${S.editPayloadAria} title=${S.fetchEditCommandAria} ?disabled=${this._payloadFetching != null} @click=${() => void this._fetchAndEditPayload(item.commandId)}>${icon(this._payloadFetching === item.commandId ? mdiLoading : mdiCodeBraces, this._payloadFetching === item.commandId ? "sb-spin" : "")}</button>`}
                          ${nameOnly || isLongRecord(this._pairedRecords ? (this._baselineEntity as BackupBundleDevicePayload | null) : null, item.commandId)
                            ? nothing
                            : html`<button class="icon-btn icon-btn--danger command-delete" type="button" aria-label=${S.deleteCommandAria} title=${S.deleteCommandAria} @click=${() => this._openDeleteConfirm({ kind: "command", deviceId, commandId: item.commandId }, item.label)}>${icon(mdiTrashCanOutline)}</button>`}`}
                  </div>
                </div>
              </div>`)}
            </div></div>`
          : html`<div class="quick-access-empty">${S.noDeviceCommands}</div>`}
      </div>
    `;
  }

  /** The arrow keys on a command's handle move it; focus follows the row. */
  private _commandHandleKey(event: KeyboardEvent, position: number, count: number): void {
    const delta = event.key === "ArrowUp" ? -1 : event.key === "ArrowDown" ? 1 : 0;
    if (!delta) return;
    event.preventDefault();
    const target = position + delta;
    if (target < 0 || target >= count) return;
    this._moveCommand(position, delta);
    void this.updateComplete.then(() => {
      this.renderRoot.querySelectorAll<HTMLElement>("[data-command-index] .command-handle")[target]?.focus();
    });
  }

  private _renderBindingsSection(deviceId: number): TemplateResult {
    const items = deviceButtonBindingItems(this._working, deviceId);
    const unbound = unboundButtonsForDevice(this._working, deviceId);
    return html`
      <div class="quick-access-section" data-edit-section="bindings">
        <div class="quick-access-head">
          <div class="quick-access-head-main"><div class="quick-access-title">${S.buttonBindingsTitle}</div><div class="quick-access-sub">${S.buttonBindingsDeviceSub}</div></div>
          <button class="quick-access-add-btn" id="editor-add-binding" type="button" ?disabled=${unbound.length === 0} @click=${() => this._openAddBinding()}>${icon(mdiPlus)}<span>${S.addBinding}</span></button>
        </div>
        ${items.length
          ? html`<div class="quick-access-list"><div class="quick-access-sortable-container">
              ${items.map((item) => html`<div class="quick-access-sortable-item" data-kind="binding" data-button-id=${item.buttonId}>
                <div class="quick-access-row">
                  <div class="quick-access-main">
                    <div class="quick-access-label-row"><div class="quick-access-label">${item.buttonName}</div><div class="quick-access-chip">${S.buttonChip}</div></div>
                    <div class="quick-access-meta">${item.shortPressLabel}</div>
                    ${item.longPress ? html`<div class="quick-access-meta">${S.bindingLongPressMeta(item.longPress.label)}</div>` : nothing}
                  </div>
                  <div class="quick-access-actions">
                    <button class="icon-btn binding-edit" type="button" aria-label=${S.editBindingAria} title=${S.editBindingAria} @click=${() => this._openEditBinding(item.buttonId)}>${icon(mdiPencil)}</button>
                    <button class="icon-btn icon-btn--danger binding-delete" type="button" aria-label=${S.deleteBindingAria} title=${S.deleteBindingAria} @click=${() => this._openDeleteConfirm({ kind: "device_binding", deviceId, buttonId: item.buttonId }, item.buttonName)}>${icon(mdiTrashCanOutline)}</button>
                  </div>
                </div>
              </div>`)}
            </div></div>`
          : html`<div class="quick-access-empty">${S.buttonBindingsEmpty}</div>`}
      </div>
    `;
  }

  // -- dialogs --------------------------------------------------------------------------------------------------

  private _renderRenameDialog(): TemplateResult | typeof nothing {
    const dialog = this._rename;
    if (!dialog) return nothing;
    const isIp = dialog.target.kind === "device_ip";
    const appearance = dialog.target.kind === "device" && dialog.appearance && iconHubLine(this._hubVersion) != null ? dialog.appearance : null;
    const title = appearance ? B.editDevice : dialog.target.kind === "device" ? S.renameDevice : isIp ? S.editIpAria : S.renameCommand;
    const nameField = html`<label class="decoded-field">
              <span class="decoded-field-label">${isIp ? S.ipAddress : S.name}</span>
              <input class="decoded-field-input" id="rename-input" type="text" maxlength=${isIp ? 15 : 30} .value=${dialog.draft} @input=${this._renameInput} @keydown=${(event: KeyboardEvent) => { if (event.key === "Enter") { event.preventDefault(); this._applyRename(); } }} />
            </label>`;
    return html`
      <div class="modal-backdrop" @click=${this._closeRename}>
        <div class="dialog small" id="rename-dialog" @click=${(event: Event) => event.stopPropagation()}>
          <div class="dialog-header"><div class="dialog-title">${title}</div><button class="dialog-close" type="button" aria-label=${S.cancel} @click=${this._closeRename}>${icon(mdiClose)}</button></div>
          <div class="dialog-body">
            ${appearance
              ? renderAppearanceEditor({
                  hubVersion: this._hubVersion,
                  draft: appearance,
                  open: dialog.pickerOpen ?? false,
                  tab: dialog.tab ?? "icon",
                  nameField,
                  labels: appearanceLabelsFrom(B),
                  onToggle: () => { if (this._rename) this._rename = { ...this._rename, pickerOpen: !this._rename.pickerOpen }; },
                  onTab: (tab) => { if (this._rename) this._rename = { ...this._rename, tab }; },
                  onPick: (draft) => { if (this._rename) this._rename = { ...this._rename, appearance: draft }; },
                })
              : nameField}
          </div>
          <div class="dialog-footer">
            ${dialog.target.kind === "device"
              ? html`<button class="dialog-btn dialog-btn-danger dialog-footer-delete" id="editor-delete" type="button" aria-label=${S.deleteDeviceAria} title=${S.deleteDeviceAria} ?disabled=${this._deleting || this._hubBusy} @click=${this._deleteFromRename}>${S.deleteConfirm}</button>`
              : nothing}
            <div class="dialog-footer-note" id="rename-error">${dialog.error}</div>
            <div class="dialog-footer-actions">
              <button class="dialog-btn" type="button" @click=${this._closeRename}>${S.cancel}</button>
              <button class="dialog-btn dialog-btn-primary" id="rename-save" type="button" @click=${this._applyRename}>${S.save}</button>
            </div>
          </div>
        </div>
      </div>
    `;
  }

  private _renderDeleteConfirmDialog(): TemplateResult | typeof nothing {
    const dialog = this._deleteConfirm;
    if (!dialog || !this._working) return nothing;
    const impact = bundleDeleteImpact(this._working, dialog.target);
    const hasCascade = backupDeleteHasCascade(impact);
    const immediate = dialog.target.kind === "device";
    const intro = this._offline ? (hasCascade ? S.deleteCascadeIntro : S.deleteSimpleBody) : hasCascade ? S.deleteCascadeIntroLive : S.deleteSimpleBodyLive;
    const note = this._offline ? S.deleteReplaceNote : immediate ? S.deleteImmediateNote : S.deleteSyncNote;
    return html`
      <div class="modal-backdrop" @click=${this._closeDeleteConfirm}>
        <div class="dialog small" id="delete-dialog" @click=${(event: Event) => event.stopPropagation()}>
          <div class="dialog-header"><div class="dialog-title">${this._deleteTitle(dialog.target, dialog.label)}</div><button class="dialog-close" type="button" aria-label=${S.deleteCancel} @click=${this._closeDeleteConfirm}>${icon(mdiClose)}</button></div>
          <div class="dialog-body">
            <div class="backup-drawer-sub">${intro}</div>
            ${hasCascade
              ? html`<ul class="delete-impact-list" id="delete-impact">
                  ${impact.activities > 0 ? html`<li>${icon(mdiLinkVariant)}<span>${S.deleteImpactActivities(impact.activities)}</span></li>` : nothing}
                  ${impact.favorites > 0 ? html`<li>${icon(mdiStarOutline)}<span>${S.deleteImpactFavorites(impact.favorites)}</span></li>` : nothing}
                  ${impact.macroSteps > 0 ? html`<li>${icon(mdiFormatListNumbered)}<span>${S.deleteImpactMacroSteps(impact.macroSteps)}</span></li>` : nothing}
                  ${impact.powerSteps > 0 ? html`<li>${icon(mdiPower)}<span>${S.deleteImpactPowerSteps(impact.powerSteps)}</span></li>` : nothing}
                  ${impact.bindings > 0 ? html`<li>${icon(mdiGestureTapButton)}<span>${S.deleteImpactBindings(impact.bindings)}</span></li>` : nothing}
                </ul>`
              : nothing}
            <div class="delete-replace-note">${icon(mdiInformationOutline)}<span>${note}</span></div>
          </div>
          <div class="dialog-footer">
            <div class="dialog-footer-note"></div>
            <div class="dialog-footer-actions">
              <button class="dialog-btn" type="button" @click=${this._closeDeleteConfirm}>${S.deleteCancel}</button>
              <button class="dialog-btn dialog-btn-danger" id="delete-confirm" type="button" @click=${this._confirmDelete}>${S.deleteConfirm}</button>
            </div>
          </div>
        </div>
      </div>
    `;
  }

  private _renderBindingDialog(): TemplateResult | typeof nothing {
    const dialog = this._binding;
    const deviceId = this.deviceId;
    if (!dialog || deviceId == null || !this._working) return nothing;
    const isEdit = dialog.editButtonId != null;
    const unbound = unboundButtonsForDevice(this._working, deviceId);
    const commands = deviceCommandItems(this._working, deviceId);
    const canSave = dialog.buttonId != null && dialog.commandId != null;
    const title = isEdit ? S.bindingDialogEditTitle(buttonName(Number(dialog.buttonId))) : S.bindingDialogAddTitle;
    const select = (id: string, label: string, value: number | null, options: Array<{ value: number; label: string }>, empty: string, onChange: (value: number) => void) => html`
      <div class="decoded-field">
        <label class="decoded-field-label" for=${id}>${label}</label>
        ${options.length === 0
          ? html`<div class="quick-access-empty">${empty}</div>`
          : html`<select id=${id} class="decoded-field-input" @change=${(event: Event) => onChange(Number((event.currentTarget as HTMLSelectElement).value))}>
              ${options.map((option) => html`<option value=${option.value} ?selected=${option.value === value}>${option.label}</option>`)}
            </select>`}
      </div>`;
    return html`
      <div class="modal-backdrop" @click=${this._closeBinding}>
        <div class="dialog small" id="binding-dialog" @click=${(event: Event) => event.stopPropagation()}>
          <div class="dialog-header ${isEdit ? "" : "dialog-header--extra"}">
            <div class="dialog-title">${title}</div>
            ${isEdit
              ? nothing
              : html`<div class="dialog-header-extra">
                  <select id="sb-binding-button" class="decoded-field-input dialog-header-select" aria-label=${S.bindingButton} @change=${(event: Event) => { this._binding = { ...dialog, buttonId: Number((event.currentTarget as HTMLSelectElement).value), error: "" }; }}>
                    ${unbound.map((entry) => html`<option value=${entry.code} ?selected=${entry.code === dialog.buttonId}>${entry.name}</option>`)}
                  </select>
                </div>`}
            <button class="dialog-close" type="button" aria-label=${S.bindingCancel} @click=${this._closeBinding}>${icon(mdiClose)}</button>
          </div>
          <div class="dialog-body">
            <section class="press-card" data-press="short" role="group" aria-labelledby="sb-binding-short-press-label">
              <div class="press-card-head">${icon(mdiGestureTap)}<span class="press-card-title" id="sb-binding-short-press-label">${S.bindingShortPress}</span></div>
              ${select("sb-binding-command", S.bindingCommand, dialog.commandId, commands.map((c) => ({ value: c.commandId, label: c.label })), S.bindingNoCommands, (value) => { this._binding = { ...dialog, commandId: value, error: "" }; })}
            </section>
            <section class="press-card" data-press="long" role="group" aria-labelledby="sb-binding-long-press-label">
              <label class="press-card-head">
                ${icon(mdiGestureTapHold)}<span class="press-card-title" id="sb-binding-long-press-label">${S.bindingLongPress}</span>
                <input class="sb-switch" id="sb-binding-long-press" type="checkbox" aria-label=${S.bindingEnableLongPress} .checked=${dialog.longPress} @change=${(event: Event) => { this._binding = { ...dialog, longPress: (event.currentTarget as HTMLInputElement).checked }; }} />
              </label>
              ${dialog.longPress
                ? select("sb-binding-lp-command", S.bindingCommand, dialog.longPressCommandId, commands.map((c) => ({ value: c.commandId, label: c.label })), S.bindingNoCommands, (value) => { this._binding = { ...dialog, longPressCommandId: value }; })
                : nothing}
            </section>
          </div>
          <div class="dialog-footer">
            <div class="dialog-footer-note">${dialog.error}</div>
            <div class="dialog-footer-actions">
              <button class="dialog-btn" type="button" @click=${this._closeBinding}>${S.bindingCancel}</button>
              <button class="dialog-btn dialog-btn-primary" id="binding-save" type="button" ?disabled=${!canSave} @click=${this._applyBinding}>${isEdit ? S.bindingSave : S.bindingAdd}</button>
            </div>
          </div>
        </div>
      </div>
    `;
  }
}

export function defineDeviceEditor(): void {
  if (!customElements.get(DEVICE_EDITOR_TAG)) customElements.define(DEVICE_EDITOR_TAG, SbPanelDeviceEditor);
}
