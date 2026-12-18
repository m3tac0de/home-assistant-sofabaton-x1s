// Lit config editor for the Sofabaton Virtual Remote card. Layout/config
// mutations delegate to the pure helpers in remote-card-editor-layout.ts; the
// sections render via editor-sections/*.

import { LitElement, html, nothing, unsafeCSS, type TemplateResult } from "lit";
import {
  SHORTCUT_SLOTS,
  channelGroupEnabled,
  deviceModeEnabledInConfig,
  deviceShortcutsFromConfig,
  dvrGroupEnabled,
  favoritesButtonEnabled,
  isDeviceLayoutKey,
  macrosButtonEnabled,
  mediaGroupEnabled,
  openDeviceFromConfig,
  parseDeviceLayoutKey,
  volumeGroupEnabled,
  type ShortcutSlot,
} from "./remote-card-layout";
import {
  editorGroupVisible,
  resetEditorLayout,
  applyLayoutConfigPatch,
  applyShortcutSlotPatch,
  channelTogglePatch,
  commandsEnabled,
  commandsTogglePatch,
  powerEnabled,
  powerTogglePatch,
  deviceToggleEnabledForEditor,
  deviceTogglePatch,
  dvrTogglePatch,
  numpadEnabledForEditor,
  numpadTogglePatch,
  touchpadEnabledForEditor,
  touchpadTogglePatch,
  editorActivitiesFromState,
  editorDevicesFromState,
  favoritesTogglePatch,
  groupEnabledPatch,
  groupLabel,
  groupOrderListForEditor,
  isGroupEnabled,
  layoutConfigForSelection,
  layoutSelectionNote,
  macroTogglePatch,
  favoriteDeviceNamesForEditor,
  favoriteDeviceNamesPatch,
  MF_MENU_KEYS,
  mfAsRowsForEditor,
  mfAsRowsPatch,
  mfRowVisibleRowsForEditor,
  mfRowVisibleRowsPatch,
  moveVisibleGroup,
  volumeTogglePatch,
} from "./remote-card-editor-layout";
import { hubVersionFor, isX2Hub } from "./remote-card-compat";
import {
  remoteCardDirection,
  remoteCardLanguage,
  setRemoteCardLanguage,
  str,
} from "./remote-card-strings";
import { REMOTE_CARD_EDITOR_CSS } from "./remote-card-styles";
import {
  readPreviewActivity,
  writePreviewActivity,
} from "./remote-card-shared";
import type {
  DeviceKeymapResponse,
  HassLike,
  RemoteCardConfig,
} from "./remote-card-types";
import { renderGeneralOptionsSection } from "./editor-sections/general-options";
import {
  renderShortcutsRowPanel,
  renderShortcutsSlotStrip,
} from "./editor-sections/shortcuts";
import {
  longPressBlock,
  longPressEnabledPatch,
  longPressGroupsPatch,
  longPressSelectedGroups,
  longPressSettings,
} from "./remote-card-long-press";
import {
  computeEditorFieldLabel,
  renderStylingOptionsSection,
} from "./editor-sections/styling-options";
import { renderGroupOrderSection } from "./editor-sections/group-order";

// Card-level settings whose absence means exactly this value (see
// normalizeRemoteCardConfig); the editor never stores them at their default.
const CARD_SETTING_DEFAULTS: Record<string, unknown> = {
  theme: "",
  max_width: 360,
  shrink: 0,
  show_automation_assist: false,
  background_override: null,
  key_style: "flat",
  tinted_panels: false,
};

const ENTITY_FORM_SCHEMA = [
  {
    name: "entity",
    selector: {
      entity: {
        filter: [
          { domain: "remote", integration: "sofabaton_x1s" },
          { domain: "remote", integration: "sofabaton_hub" },
        ],
      },
    },
    required: true,
  },
];

// Sentinel select value for "no open_device configured" — the initial-view
// select always has a concrete selection, and device ids are numeric so the
// sentinel can never collide.
const OPEN_WITH_CURRENT = "current";

export class SofabatonRemoteCardEditor extends LitElement {
  static styles = unsafeCSS(REMOTE_CARD_EDITOR_CSS);

  private _hass: HassLike | null = null;
  private _config: RemoteCardConfig = { entity: "" };
  private _configInitialized = false;
  private _previewActivity: string | null = null;
  private _layoutSelection = "default";
  private _generalExpanded = false;
  private _stylingExpanded = false;
  private _layoutExpanded = false;
  private _editorIntegrationDomain: string | null = null;
  private _editorIntegrationEntityId: string | null = null;
  private _editorIntegrationDetectingFor: string | null = null;
  private _sortableDefinePending = false;

  // Shortcuts slot editor state (shortcuts-row-plan.md §4.2/§4.3). The open
  // slot's draft lives here, NOT in config: a slot is written only once both
  // icon and command are valid, so config never holds a half-configured slot.
  private _shortcutOpenSlot: ShortcutSlot | null = null;
  private _shortcutDraftIcon = "";
  private _shortcutDraftCommand: number | null = null;
  /** Editor-lifetime keymap cache, keyed by device id. */
  private _editorKeymaps: Record<
    string,
    {
      status: "loading" | "ready" | "cache_miss" | "error";
      commands: Array<{ command_id: number; name: string }>;
    }
  > = {};

  // ---------- shortcuts (device selections only) ----------

  /**
   * Fetch one device's commands for the shortcut command select — the same
   * cache-first WS the card uses; the editor never invalidates it.
   */
  private _ensureEditorKeymap(deviceId: number): void {
    const key = String(deviceId);
    if (this._editorKeymaps[key]) return;
    const entityId = String(this._config?.entity || "");
    const remoteState = entityId ? this._hass?.states?.[entityId] : null;
    const entryId = String(
      (remoteState?.attributes as Record<string, unknown> | undefined)?.entry_id ?? "",
    );
    if (!entryId || !this._hass?.callWS) return;
    this._editorKeymaps[key] = { status: "loading", commands: [] };
    void this._hass
      .callWS<DeviceKeymapResponse>({
        type: "sofabaton_x1s/device/keymap",
        entry_id: entryId,
        device_id: deviceId,
      })
      .then((response) => {
        const keymap = response?.keymap;
        if (!keymap) {
          this._editorKeymaps[key] = { status: "cache_miss", commands: [] };
          return;
        }
        const commands = (Array.isArray(keymap.commands) ? keymap.commands : [])
          .map((command) => ({
            command_id: Number(command?.command_id),
            name: String(command?.name ?? ""),
          }))
          .filter((command) => Number.isFinite(command.command_id) && command.name)
          .sort((a, b) => a.name.localeCompare(b.name));
        this._editorKeymaps[key] = { status: "ready", commands };
      })
      .catch(() => {
        this._editorKeymaps[key] = { status: "error", commands: [] };
      })
      .then(() => this.requestUpdate());
  }

  /** Group-order row whose "..." options panel is folded out, if any. */
  private _rowMenuKey: string | null = null;

  private _toggleRowMenu(key: string): void {
    this._rowMenuKey = this._rowMenuKey === key ? null : key;
    this.requestUpdate();
  }

  /**
   * "As rows" swaps the combined macro_favorites row for the macros_row /
   * favorites_row pair (and back); an open "..." panel follows the
   * favorites onto the row that replaces its own.
   */
  private _setMfAsRows(enabled: boolean): void {
    if (this._rowMenuKey && MF_MENU_KEYS.has(this._rowMenuKey)) {
      this._rowMenuKey = enabled ? "favorites_row" : "macro_favorites";
    }
    this._updateLayoutConfig(mfAsRowsPatch(enabled));
  }

  private _clearShortcutPanel(): void {
    this._shortcutOpenSlot = null;
    this._shortcutDraftIcon = "";
    this._shortcutDraftCommand = null;
  }

  private _toggleShortcutSlot(slot: ShortcutSlot): void {
    if (this._shortcutOpenSlot === slot) {
      this._clearShortcutPanel();
    } else {
      this._shortcutOpenSlot = slot;
      const deviceId = parseDeviceLayoutKey(this._layoutSelectionKey());
      const stored = deviceShortcutsFromConfig(this._config, deviceId)[slot];
      this._shortcutDraftIcon = stored?.icon ?? "";
      this._shortcutDraftCommand = stored?.command_id ?? null;
    }
    this.requestUpdate();
  }

  /**
   * Draft edit: config is written (and the preview updates) the moment both
   * fields are valid; an incomplete draft leaves the stored slot untouched.
   */
  private _onShortcutDraftChanged(icon: string, commandId: number | null): void {
    this._shortcutDraftIcon = icon;
    this._shortcutDraftCommand = commandId;
    const deviceId = parseDeviceLayoutKey(this._layoutSelectionKey());
    const slot = this._shortcutOpenSlot;
    if (deviceId != null && slot && icon.trim() && commandId != null) {
      const { nextConfig } = applyShortcutSlotPatch(this._config, deviceId, slot, {
        icon: icon.trim(),
        command_id: commandId,
      });
      if (JSON.stringify(nextConfig) !== JSON.stringify(this._config)) {
        this._config = nextConfig as RemoteCardConfig;
        this._fireChanged();
      }
    }
    this.requestUpdate();
  }

  private _resetShortcutSlot(slot: ShortcutSlot): void {
    const deviceId = parseDeviceLayoutKey(this._layoutSelectionKey());
    if (deviceId == null) return;
    const { nextConfig } = applyShortcutSlotPatch(this._config, deviceId, slot, null);
    this._config = nextConfig as RemoteCardConfig;
    this._shortcutDraftIcon = "";
    this._shortcutDraftCommand = null;
    this._fireChanged();
    this.requestUpdate();
  }

  // ---------- integration detection (x1s vs hub) ----------

  private async _ensureEditorIntegration(): Promise<void> {
    if (!this._hass?.callWS || !this._config?.entity) return;

    const entityId = String(this._config.entity);
    if (
      this._editorIntegrationEntityId === entityId &&
      this._editorIntegrationDomain
    )
      return;
    if (this._editorIntegrationDetectingFor === entityId) return;

    this._editorIntegrationDetectingFor = entityId;
    try {
      const entry = await this._hass.callWS<{ platform?: string }>({
        type: "config/entity_registry/get",
        entity_id: entityId,
      });
      this._editorIntegrationDomain = String(entry?.platform || "");
      this._editorIntegrationEntityId = entityId;
    } catch (e) {
      this._editorIntegrationDomain = null;
      this._editorIntegrationEntityId = entityId;
    } finally {
      this._editorIntegrationDetectingFor = null;
    }
    this.requestUpdate();
  }

  private _isHubIntegrationForEditor(): boolean {
    return String(this._editorIntegrationDomain || "") === "sofabaton_hub";
  }

  /**
   * Positive x1s check for every device-mode affordance: an unknown or
   * undetected integration gets NO device UI (leakage prevention), not just
   * the official hub integration.
   */
  private _isX1sIntegrationForEditor(): boolean {
    return String(this._editorIntegrationDomain || "") === "sofabaton_x1s";
  }

  private _deviceModeEnabled(): boolean {
    return deviceModeEnabledInConfig(this._config);
  }

  /** Write back the device_mode block, dropping it entirely when empty. */
  private _withDeviceModeBlock(
    mutate: (block: Record<string, unknown>) => void,
  ): RemoteCardConfig {
    const next = { ...this._config };
    const block: Record<string, unknown> = { ...(next.device_mode || {}) };
    mutate(block);
    if (Object.keys(block).length) {
      next.device_mode = block;
    } else {
      delete next.device_mode;
    }
    return next;
  }

  private _setDeviceModeEnabled(enabled: boolean): void {
    this._config = this._withDeviceModeBlock((block) => {
      if (enabled) {
        // Absent = enabled (the default): keep saved configs clean.
        delete block.enabled;
      } else {
        block.enabled = false;
        delete block.open_device;
      }
    });
    if (!enabled && isDeviceLayoutKey(this._layoutSelection)) {
      this._layoutSelection = "default";
      this._setPreviewActivityForSelection("default");
    }
    this._fireChanged();
    this.requestUpdate();
  }

  private _setOpenDevice(value: string): void {
    if (value !== "" && !Number.isFinite(Number(value))) return;
    const next = this._withDeviceModeBlock((block) => {
      if (value === "") {
        delete block.open_device;
      } else {
        block.open_device = Number(value);
      }
    });
    if (JSON.stringify(next) === JSON.stringify(this._config)) return;
    this._config = next;
    this._fireChanged();
    this.requestUpdate();
  }

  /** Initial-view select (General Options): the sentinel clears open_device. */
  private _onInitialViewChanged(raw: unknown): void {
    this._setOpenDevice(
      raw == null || raw === "" || raw === OPEN_WITH_CURRENT ? "" : String(raw),
    );
  }

  // ---------- long press ----------

  /** Write back the hold_repeat block, dropping it entirely when disabled. */
  private _setLongPressEnabled(enabled: boolean): void {
    if (enabled === longPressSettings(this._config).enabled) return;
    const next = { ...this._config };
    const block = longPressEnabledPatch(enabled);
    if (block) {
      next.hold_repeat = block;
    } else {
      delete next.hold_repeat;
    }
    this._config = next;
    this._fireChanged();
    this.requestUpdate();
  }

  private _setLongPressGroups(selected: string[]): void {
    const next = {
      ...this._config,
      hold_repeat: longPressGroupsPatch(longPressBlock(this._config), selected),
    };
    if (JSON.stringify(next) === JSON.stringify(this._config)) return;
    this._config = next;
    this._fireChanged();
    this.requestUpdate();
  }

  private _isEditorX2(): boolean {
    return isX2Hub(
      hubVersionFor(this._hass, this._config?.entity),
      this._isHubIntegrationForEditor(),
    );
  }

  // ---------- HA wiring ----------

  set hass(hass: HassLike) {
    this._hass = hass;
    const language =
      (hass as { locale?: { language?: string }; language?: string })?.locale
        ?.language ??
      (hass as { language?: string })?.language;
    setRemoteCardLanguage(language);
    this.lang = remoteCardLanguage();
    this.dir = remoteCardDirection();

    const entityId = String(this._config?.entity || "").trim();
    if (entityId) {
      if (
        this._editorIntegrationEntityId !== entityId &&
        this._editorIntegrationDetectingFor !== entityId
      ) {
        void this._ensureEditorIntegration();
      }
    }
    this.requestUpdate();
  }

  get hass(): HassLike | null {
    return this._hass;
  }

  setConfig(config: RemoteCardConfig): void {
    const incomingConfig: RemoteCardConfig = { ...(config || {}) };
    const isInitialEditorConfig = !this._configInitialized;
    this._configInitialized = true;

    if ("preview_activity" in incomingConfig) {
      delete incomingConfig.preview_activity;
    }

    if (Object.prototype.hasOwnProperty.call(config, "preview_activity")) {
      this._previewActivity = String(config?.preview_activity ?? "");
      writePreviewActivity(config?.entity, this._previewActivity);
    } else if (this._previewActivity == null) {
      const cached = readPreviewActivity(config?.entity);
      this._previewActivity = cached ?? "";
    }

    if (isInitialEditorConfig) {
      this._layoutSelection = "default";
      this._previewActivity = "";
      writePreviewActivity(config?.entity, "");
      window.dispatchEvent(
        new CustomEvent("sofabaton-preview-activity", {
          detail: { entity: config?.entity, previewActivity: "" },
        }),
      );
    }

    const nextEntity = String(incomingConfig?.entity || "");
    if (nextEntity !== String(this._editorIntegrationEntityId || "")) {
      this._editorIntegrationEntityId = null;
      this._editorIntegrationDomain = null;
      this._editorIntegrationDetectingFor = null;
      this._editorKeymaps = {};
      this._clearShortcutPanel();
    }

    if ("commands" in incomingConfig) delete incomingConfig.commands;

    const configUnchanged =
      !isInitialEditorConfig &&
      JSON.stringify(this._config || {}) === JSON.stringify(incomingConfig);

    this._config = incomingConfig;

    if (configUnchanged) return;

    if (!isInitialEditorConfig) {
      this._syncLayoutSelectionWithPreview();
    }
    this.requestUpdate();
  }

  // ---------- config mutation plumbing ----------

  private _fireChanged(): void {
    // Strip the helper toggle + transient fields before saving to HASS YAML.
    const finalConfig = { ...this._config };
    delete finalConfig.use_background_override;
    delete finalConfig.preview_activity;
    delete finalConfig.commands;

    this.dispatchEvent(
      new CustomEvent("config-changed", {
        detail: { config: finalConfig },
        bubbles: true,
        composed: true,
      }),
    );
  }

  /** Merge handler shared by the entity form and the styling form. */
  private _mergeFormValue(value: Record<string, unknown>): void {
    const newValue: RemoteCardConfig = { ...this._config, ...value };
    const entityChanged = newValue.entity !== this._config.entity;

    // 1. If the toggle is off, wipe the color data.
    if (newValue.use_background_override === false) {
      delete newValue.background_override;
    }

    // 2. Card-level hygiene: ha-form echoes its whole data object back, so
    // drop settings that merely restate their defaults (absent = default).
    for (const [key, defaultValue] of Object.entries(CARD_SETTING_DEFAULTS)) {
      if (newValue[key] === defaultValue) delete newValue[key];
    }

    // 3. STABILITY CHECK: only fire if something actually changed.
    if (JSON.stringify(this._config) === JSON.stringify(newValue)) return;

    if (entityChanged) {
      const prevConfig = this._config;
      this._config = { ...prevConfig, entity: newValue.entity };
      this._layoutSelection = "default";
      this._setPreviewActivityForSelection("default");
      this._config = prevConfig;
      if (prevConfig?.entity) {
        writePreviewActivity(prevConfig.entity, "");
        window.dispatchEvent(
          new CustomEvent("sofabaton-preview-activity", {
            detail: { entity: prevConfig.entity, previewActivity: "" },
          }),
        );
      }
    }

    this._config = newValue;
    this._fireChanged();
    this.requestUpdate();
  }

  private _updateLayoutConfig(patch: Record<string, unknown>): void {
    const selection = this._layoutSelectionKey();
    const { nextConfig } = applyLayoutConfigPatch(this._config, selection, patch);
    this._config = nextConfig as RemoteCardConfig;
    this._fireChanged();
    this.requestUpdate();
  }

  private _setAutomationAssistEnabled(enabled: boolean): void {
    const next = { ...this._config };
    if (enabled) {
      next.show_automation_assist = true;
    } else {
      // Absent = disabled (the default).
      delete next.show_automation_assist;
    }
    this._config = next;
    this._fireChanged();
    this.requestUpdate();
  }

  // ---------- layout selection / preview ----------

  private _layoutSelectionKey(): string {
    return this._layoutSelection ?? "default";
  }

  private _syncLayoutSelectionWithPreview(): void {
    const preview = this._previewActivity;
    if (preview == null || preview === "" || preview === "powered_off") {
      this._layoutSelection = "default";
      return;
    }
    this._layoutSelection = String(preview);
  }

  private _setPreviewActivityForSelection(selection: string): void {
    const nextPreview = selection === "default" ? "" : String(selection);
    if (this._previewActivity === nextPreview) return;
    this._previewActivity = nextPreview;
    writePreviewActivity(this._config?.entity, nextPreview);
    window.dispatchEvent(
      new CustomEvent("sofabaton-preview-activity", {
        detail: { entity: this._config?.entity, previewActivity: nextPreview },
      }),
    );
  }

  private _onSelectLayout(selection: string): void {
    if (selection === this._layoutSelectionKey()) return;
    this._layoutSelection = selection;
    this._clearShortcutPanel();
    this._rowMenuKey = null;
    this._setPreviewActivityForSelection(selection);
    this.requestUpdate();
  }

  // ---------- group order ----------

  private _isEditorGroupVisible(key: string, isEditorX2: boolean): boolean {
    return editorGroupVisible(this._config, this._layoutSelectionKey(), key, isEditorX2);
  }

  private _moveGroupByVisibleIndex(fromVisible: number, toVisible: number): void {
    const isEditorX2 = this._isEditorX2();
    const next = moveVisibleGroup(
      groupOrderListForEditor(this._config, this._layoutSelectionKey()),
      (key: string) => this._isEditorGroupVisible(key, isEditorX2),
      fromVisible,
      toVisible,
    );
    if (next) this._updateLayoutConfig({ group_order: next });
  }

  private _moveGroupByKey(groupKey: string, delta: number): void {
    const isEditorX2 = this._isEditorX2();
    const order = groupOrderListForEditor(this._config, this._layoutSelectionKey());
    const visibleOrder = order.filter((key: string) =>
      this._isEditorGroupVisible(key, isEditorX2),
    );

    const fromVisible = visibleOrder.indexOf(String(groupKey));
    if (fromVisible < 0) return;

    const toVisible = fromVisible + Number(delta);
    if (toVisible < 0 || toVisible >= visibleOrder.length) return;

    const toKey = visibleOrder[toVisible];
    const from = order.indexOf(String(groupKey));
    const to = order.indexOf(toKey);
    if (from < 0 || to < 0) return;

    const next = order.slice();
    const tmp = next[from];
    next[from] = next[to];
    next[to] = tmp;

    this._updateLayoutConfig({ group_order: next });
  }

  private _resetGroupOrder(): void {
    this._config = resetEditorLayout(this._config, this._layoutSelectionKey()) as RemoteCardConfig;
    this._fireChanged();
    this.requestUpdate();
  }

  // ---------- render ----------

  render() {
    if (!this._hass) return nothing;

    const selection = this._layoutSelectionKey();
    const entityId = this._config?.entity;
    const remoteState = entityId && this._hass ? this._hass?.states?.[entityId] : null;
    const activities = remoteState ? editorActivitiesFromState(remoteState) : [];
    // Devices join the same selector (device-mode-plan.md §5.2): x1s
    // integration only, and only while the backend publishes the `devices`
    // attribute (persistent cache enabled).
    // Gating: positive x1s check, the devices attribute present (persistent
    // cache on), and the device_mode.enabled master switch (absent = on).
    const deviceCapable =
      Boolean(remoteState) &&
      this._isX1sIntegrationForEditor() &&
      editorDevicesFromState(remoteState).length > 0;
    const deviceModeEnabled = this._deviceModeEnabled();
    const devices =
      deviceCapable && deviceModeEnabled ? editorDevicesFromState(remoteState) : [];

    // "Initial view" (General Options drawer): current activity (default) or
    // a specific device; only offered while device mode is on.
    const openDevice = openDeviceFromConfig(this._config);
    const initialViewOptions = [
      { value: OPEN_WITH_CURRENT, label: str().editor.openOnCurrentActivity },
      ...devices.map((device: { id: unknown; name: string }) => ({
        value: String(device.id),
        label: device.name,
      })),
    ];
    const longPress = longPressSettings(this._config);
    // The two "Default ... layout" entries are styled as section heads; the
    // sections themselves separate activities from devices, so device names
    // carry no prefix.
    const selectionOptions = [
      {
        value: "default",
        label: str().editor.defaultLayoutOption,
        kind: "default" as const,
      },
      ...activities.map((activity: { id: unknown; name: string }) => ({
        value: String(activity.id),
        label: activity.name,
      })),
      ...(devices.length
        ? [
            {
              value: "device:default",
              label: str().editor.allDevicesOption,
              kind: "default" as const,
            },
            ...devices.map((device: { id: unknown; name: string }) => ({
              value: `device:${device.id}`,
              label: device.name,
            })),
          ]
        : []),
    ];
    if (!selectionOptions.some((option) => option.value === selection)) {
      // The options come from the entity's attributes, which HA drops while
      // the entity is unavailable (for example while the Sofabaton app is
      // connected). Keep the selection and list it as it is: silently
      // falling back to Default here would leave the preview on the old
      // target and send every later edit to layouts.default (CR-F4b-2).
      const deviceId = parseDeviceLayoutKey(selection);
      selectionOptions.push({
        value: selection,
        label: selection === "device:default"
          ? str().editor.allDevicesOption
          : deviceId != null ? str().card.deviceFallback(deviceId) : str().card.activityFallback(selection),
      });
    }

    const isEditorX2 = this._isEditorX2();
    const layoutCfg = layoutConfigForSelection(this._config, this._layoutSelectionKey());
    const order = groupOrderListForEditor(this._config, this._layoutSelectionKey());
    const visibleOrder = order.filter((key: string) =>
      this._isEditorGroupVisible(key, isEditorX2),
    );

    // Drag-and-drop reorder via HA's <ha-sortable> (same mechanism as the
    // Control Panel card). HA loads the element lazily, so fall back to the
    // up/down buttons until it is defined and re-render once it arrives.
    const sortableReady = Boolean(customElements.get("ha-sortable"));
    if (!sortableReady && !this._sortableDefinePending) {
      this._sortableDefinePending = true;
      void customElements.whenDefined("ha-sortable").then(() => {
        this._sortableDefinePending = false;
        this.requestUpdate();
      });
    }

    // Shortcuts slot editing rides on the group's own order row: the strip
    // fills the row's second cell, the open slot's panel drops out inside
    // the row. Concrete device selections only ("device:<id>", never
    // "device:default" — slot config is strictly per-device, no
    // inheritance). The keymap fetch feeds the command select.
    const shortcutDeviceId = parseDeviceLayoutKey(this._layoutSelectionKey());
    let shortcutsStrip: TemplateResult | typeof nothing = nothing;
    let shortcutsPanel: TemplateResult | typeof nothing = nothing;
    if (
      shortcutDeviceId != null &&
      devices.some((device: { id: unknown }) => Number(device.id) === shortcutDeviceId)
    ) {
      this._ensureEditorKeymap(shortcutDeviceId);
      const keymap = this._editorKeymaps[String(shortcutDeviceId)];
      const stored = deviceShortcutsFromConfig(this._config, shortcutDeviceId);
      shortcutsStrip = renderShortcutsSlotStrip({
        slots: SHORTCUT_SLOTS.map((slot) => ({
          slot,
          icon: stored[slot]?.icon ?? null,
        })),
        openSlot: this._shortcutOpenSlot,
        onToggleSlot: (slot) => this._toggleShortcutSlot(slot),
      });
      if (this._shortcutOpenSlot) {
        shortcutsPanel = renderShortcutsRowPanel({
          hass: this._hass,
          openSlot: this._shortcutOpenSlot,
          draftIcon: this._shortcutDraftIcon,
          draftCommandId: this._shortcutDraftCommand,
          commandsStatus: keymap?.status ?? "loading",
          commands: keymap?.commands ?? [],
          onDraftChanged: (icon, commandId) =>
            this._onShortcutDraftChanged(icon, commandId),
          onReset: (slot) => this._resetShortcutSlot(slot),
        });
      }
    }

    // Scope the form data to its schema: ha-form echoes the whole data
    // object back on value-changed, so anything extra here would get merged
    // into the stored config.
    const entityFormData = {
      entity: this._config.entity || "",
    };

    return html`
      <div style="padding: 12px 0;">
        <ha-form
          .hass=${this._hass}
          .schema=${ENTITY_FORM_SCHEMA}
          .data=${entityFormData}
          .computeLabel=${computeEditorFieldLabel}
          @value-changed=${(ev: CustomEvent<{ value: Record<string, unknown> }>) => {
            ev.stopPropagation();
            this._mergeFormValue(ev.detail.value);
          }}
        ></ha-form>
      </div>
      <div class="sb-general-wrap" style="padding: 0 0 12px 0;">
        ${renderGeneralOptionsSection({
          hass: this._hass,
          expanded: this._generalExpanded,
          onToggleExpanded: () => {
            this._generalExpanded = !this._generalExpanded;
            this.requestUpdate();
          },
          automationAssistEnabled: !!this._config.show_automation_assist,
          onSetAutomationAssist: (enabled) => this._setAutomationAssistEnabled(enabled),
          deviceMode: deviceCapable
            ? {
                enabled: deviceModeEnabled,
                openDevice: openDevice != null ? String(openDevice) : OPEN_WITH_CURRENT,
                options: initialViewOptions,
                onSetEnabled: (enabled) => this._setDeviceModeEnabled(enabled),
                onSetOpenDevice: (value) => this._onInitialViewChanged(value),
              }
            : null,
          longPress: {
            enabled: longPress.enabled,
            selected: longPressSelectedGroups(this._config),
            onSetEnabled: (enabled) => this._setLongPressEnabled(enabled),
            onSetSelected: (selected) => this._setLongPressGroups(selected),
          },
        })}
      </div>
      <div class="sb-styling-wrap" style="padding: 0 0 12px 0;">
        ${renderStylingOptionsSection({
          hass: this._hass,
          config: this._config,
          expanded: this._stylingExpanded,
          onToggleExpanded: () => {
            this._stylingExpanded = !this._stylingExpanded;
            this.requestUpdate();
          },
          onValueChanged: (value) => this._mergeFormValue(value),
        })}
      </div>
      <div class="sb-layout-wrap" style="padding: 0 0 12px 0;">
        ${renderGroupOrderSection({
          hass: this._hass,
          expanded: this._layoutExpanded,
          selection: this._layoutSelectionKey(),
          selectionOptions,
          selectionNote: layoutSelectionNote(this._config, this._layoutSelectionKey()),
          visibleOrder,
          isEditorX2,
          asRows: mfAsRowsForEditor(this._config, this._layoutSelectionKey()),
          visibleRows: mfRowVisibleRowsForEditor(this._config, this._layoutSelectionKey()),
          sortableReady,
          macroEnabled: macrosButtonEnabled(layoutCfg),
          favoritesEnabled: favoritesButtonEnabled(layoutCfg),
          volumeEnabled: volumeGroupEnabled(layoutCfg),
          channelEnabled: channelGroupEnabled(layoutCfg),
          mediaEnabled: mediaGroupEnabled(layoutCfg),
          dvrEnabled: dvrGroupEnabled(layoutCfg),
          // Positive integration check: an undetected entity gets no switch.
          showNumpadSwitch:
            isEditorX2 &&
            (this._isX1sIntegrationForEditor() || this._isHubIntegrationForEditor()),
          numpadEnabled: numpadEnabledForEditor(this._config, this._layoutSelectionKey()),
          touchpadEnabled: touchpadEnabledForEditor(this._config, this._layoutSelectionKey()),
          isDeviceSelection: isDeviceLayoutKey(this._layoutSelectionKey()),
          shortcutsStrip,
          shortcutsPanel,
          commandsEnabled: commandsEnabled(this._config, this._layoutSelectionKey()),
          powerEnabled: powerEnabled(this._config, this._layoutSelectionKey()),
          showDeviceModeSwitch: devices.length > 0,
          deviceModeEnabled: deviceToggleEnabledForEditor(
            this._config,
            this._layoutSelectionKey(),
          ),
          isGroupEnabled: (key) =>
            isGroupEnabled(this._config, this._layoutSelectionKey(), key),
          groupLabel: (key) => groupLabel(key),
          onToggleExpanded: () => {
            this._layoutExpanded = !this._layoutExpanded;
            this.requestUpdate();
          },
          onSelectLayout: (value) => this._onSelectLayout(value),
          onSetMacro: (v) => this._updateLayoutConfig(macroTogglePatch(v)),
          onSetFavorites: (v) => this._updateLayoutConfig(favoritesTogglePatch(v)),
          onSetCommands: (v) => this._updateLayoutConfig(commandsTogglePatch(v)),
          onSetPower: (v) => this._updateLayoutConfig(powerTogglePatch(v)),
          onSetDeviceMode: (v) => this._updateLayoutConfig(deviceTogglePatch(v)),
          onSetVolume: (v) => this._updateLayoutConfig(volumeTogglePatch(v)),
          onSetChannel: (v) => this._updateLayoutConfig(channelTogglePatch(v)),
          onSetMedia: (v) => {
            const patch = groupEnabledPatch("media", v);
            if (patch) this._updateLayoutConfig(patch);
          },
          onSetDvr: (v) => this._updateLayoutConfig(dvrTogglePatch(v)),
          onSetNumpad: (v) => this._updateLayoutConfig(numpadTogglePatch(v)),
          onSetTouchpad: (v) => this._updateLayoutConfig(touchpadTogglePatch(v)),
          onSetGroupEnabled: (key, v) => {
            const patch = groupEnabledPatch(key, v);
            if (patch) this._updateLayoutConfig(patch);
          },
          rowMenuKey: this._rowMenuKey,
          onToggleRowMenu: (key) => this._toggleRowMenu(key),
          // Names resolve from the `devices` attribute: our integration with
          // the persistent cache on, like every other device-aware feature.
          favoriteDeviceNamesAvailable: deviceCapable,
          favoriteDeviceNames: favoriteDeviceNamesForEditor(
            this._config,
            this._layoutSelectionKey(),
          ),
          onSetFavoriteDeviceNames: (v) =>
            this._updateLayoutConfig(favoriteDeviceNamesPatch(v)),
          onSetMfAsRows: (v) => this._setMfAsRows(v),
          onSetMfRowVisibleRows: (v) =>
            this._updateLayoutConfig(mfRowVisibleRowsPatch(v)),
          onMoveGroupByKey: (key, delta) => this._moveGroupByKey(key, delta),
          onMoveGroupByVisibleIndex: (from, to) =>
            this._moveGroupByVisibleIndex(from, to),
          onResetGroupOrder: () => this._resetGroupOrder(),
        })}
      </div>
    `;
  }
}
