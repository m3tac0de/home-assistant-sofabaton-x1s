import type { TabId } from "./shared/ha-context";

// Localizable user-facing strings for the Sofabaton Control Panel card.
//
// English is the complete reference table. Translation tables are deep-partial
// overlays: missing values fall back to English, including regional locales
// (for example, "nl-BE" falls back to "nl").
//
// Deliberately keep protocol identifiers, Home Assistant service names,
// documentation URLs (shared/doc-links.ts), hub-provided labels, and log
// contents out of this table.
export const TOOLS_CARD_STRINGS_EN = {
  common: {
    cancel: "Cancel",
    save: "Save",
    complete: "Complete",
    loading: "Loading…",
    noHubsFound: "No hubs found.",
    homeAssistantUnavailable: "Home Assistant is not available",
    homeAssistantContextUnavailable: "Home Assistant context is unavailable",
    unknownError: "Unknown error",
    unknownErrorWithLogs: "Unknown error (check Home Assistant logs)",
    commandFallback: (id: number | string) => `Command ${id}`,
    buttonFallback: (id: number | string) => `Button ${id}`,
    deviceFallback: (id: number | string) => `Device ${id}`,
    activityFallback: (id: number | string) => `Activity ${id}`,
    macroFallback: (id: number | string) => `Macro ${id}`,
    favoriteFallback: (id: number | string) => `Favorite ${id}`,
    inputFallback: (id: number | string) => `Input ${id}`,
    noInput: "no input",
    backAria: "Back",
    closeAria: "Close",
  },
  card: {
    connectivityAria: "Connectivity",
    toolsMenuAria: "Settings and logs",
    hubShort: "HUB",
    appShort: "APP",
    brand: (version: string) => `SOFABATON CONTROL PANEL - v${version}`,
    wifiDeviceFallback: "Wifi device",
    wifiCommandFallback: "Wifi command",
    irLongPress: (device: string, command: string) => `${device} • ${command} (long press)`,
    irPress: (device: string, command: string) => `${device} • ${command}`,
    irHold: (device: string, command: string) => `${device} • ${command} (held)`,
    previewDescription: "Tools, cache, backups, logs & automations for your hub",
    editorHeight: "Card height",
    editorHeightHint: "Controls how much of the activity/device lists is visible. Default: 600 px.",
    editorAdminOnly: "Only Home Assistant admins can use this card",
    editorAdminOnlyHint: "Other users see a notice instead of the control panel. This hides the card; it does not restrict the integration's actions.",
    pickerName: "Sofabaton Control Panel",
    pickerDescription:
      "A control panel for Sofabaton hub tools, cache, logs, settings, and Wifi Commands.",
  },
  tabs: {
    cache: "Hub",
    wifiCommands: "Automation",
    backup: "Backup",
    settings: "Settings",
    logs: "Logs",
  },
  tabDocs: {
    wifi_commands: "Automation documentation",
    backup: "Backup documentation",
  } satisfies Partial<Record<TabId, string>>,
  dock: {
    unsyncedChanges: "Unsynced changes — sync to the hub to apply them",
    unsavedBackupChanges: "Unsaved changes — download the edited backup",
    syncNow: "Sync",
  },
  backend: {
    unavailableTitle: "Backend not available",
    unavailableCopy: "Waiting for the Sofabaton X integration to finish starting…",
    versionMismatchTitle: "Refresh required to update the Sofabaton Control Panel card",
    versionMismatchCopy:
      "This dashboard is still using an older cached version of the Sofabaton Control Panel card than the one now running in Home Assistant. Refresh or reopen the dashboard/browser before using the control panel again so the updated card can load.",
    backendExpects: "Backend expects",
    cardLoaded: "Card loaded",
    unknownVersion: "unknown",
    refreshingCache: "Refreshing cache…",
    hubCommandInProgress: "Hub command in progress…",
  },
  sidebarPanel: {
    // The sidebar entry's name until someone renames it. A product name:
    // the same in every language.
    title: "Sofabaton X",
  },
  adminOnly: {
    title: "Admins only",
    copy: "This control panel is limited to Home Assistant administrators.",
  },
  hubUnavailable: {
    title: "Hub unavailable",
    copy: "This hub is not connected, so the control panel is unavailable until the hub reconnects.",
  },
  availability: {
    operationRunning: "Operation running",
    working: "Working…",
    appConnectedOnlyLogs: "Only Logs is available while the Sofabaton app is connected.",
    hubCommandInProgress: "Hub command in progress…",
    refreshingCache: "Refreshing cache…",
    unavailable: "Unavailable",
    refreshDashboard: "Refresh the dashboard to load the updated Sofabaton Control Panel card.",
    automationUnavailable: "Automation unavailable",
    backupUnavailable: "Backup unavailable",
    automationBlockedByProxy:
      "Automation cannot be used while the Sofabaton app is connected to the hub through the proxy.",
    backupBlockedByProxy:
      "Backup cannot be used while the Sofabaton app is connected to the hub through the proxy.",
    blockedByFirmware: (installed: string | number, required: string | number) =>
      `This hub is running firmware version ${installed}. Version ${required} is the minimum supported version for Control Panel features that change the hub configuration. Update the hub using the Sofabaton app. This feature becomes available automatically after the hub reports the updated firmware version.`,
  },
  buttonNames: {
    0x97: "C",
    0x98: "B",
    0x99: "A",
    0x9a: "Exit",
    0x9b: "DVR",
    0x9c: "Play",
    0x9d: "Guide",
    0x9e: "Enter (E)",
    0x9f: "0",
    0xa0: "Dash (-)",
    0xa1: "9",
    0xa2: "8",
    0xa3: "7",
    0xa4: "6",
    0xa5: "5",
    0xa6: "4",
    0xa7: "3",
    0xa8: "2",
    0xa9: "1",
    0xae: "Up",
    0xaf: "Left",
    0xb0: "OK",
    0xb1: "Right",
    0xb2: "Down",
    0xb3: "Back",
    0xb4: "Home",
    0xb5: "Menu",
    0xb6: "Vol +",
    0xb7: "Ch +",
    0xb8: "Mute",
    0xb9: "Vol -",
    0xba: "Ch -",
    0xbb: "Rew",
    0xbc: "Pause",
    0xbd: "Fwd",
    0xbe: "Red",
    0xbf: "Green",
    0xc0: "Yellow",
    0xc1: "Blue",
    0xc6: "Power on",
    0xc7: "Power off",
  } as Record<number, string>,
  errors: {
    backupProgressNoSocket: "Backup progress is unavailable without a websocket connection",
    irLearnNoSocket: "Learning is unavailable without a websocket connection",
    logsNoSocket: "Live logs are unavailable without a websocket connection",
    wifiPressNoSocket: "Wifi press events are unavailable without a websocket connection",
    hubEventsNoSocket: "Hub events are unavailable without a websocket connection",
    hubStateNoSocket: "Live hub state is unavailable without a websocket connection",
    anotherOperation: "Another hub operation is already running.",
    hubNameInvalid: "The hub cannot store this name.",
    hubRenameFailed: "The hub did not accept the new name.",
    noHubSelected: "No hub selected.",
    noHubSelectedLong: "No hub is selected.",
    cacheRefreshFailed: "Cache refresh failed.",
    syncFailed: "Sync failed.",
    activityIdMissing: "The hub did not return the new activity id.",
    deviceIdMissing: "The hub did not return the new device id.",
    deviceCreateFailed: "The device could not be created on the hub.",
    activityCreateFailed: "The activity could not be created on the hub.",
    activityNameInvalid: "Enter an activity name between 1 and 30 characters.",
    reorderFailed: "The hub did not confirm the new order.",
    hubNotReady: "The hub is not ready. Close the Sofabaton app or wait for the running operation, then try again.",
    hubNoResponse: "The hub did not respond. Try again.",
    hubRequestFailed: "The hub could not complete this request.",
    payloadInvalid: "The hub cannot use this payload.",
    wifiEventsFull: "Wifi Events are at their limit of 100.",
    wifiEventsFullUpgrade: "Wifi Events are at their limit of 25. Upgrading Wifi Events, under Automation and Events, raises it to 100.",
    wifiEventPendingDelete: "A deleted Wifi Event is still being removed from the hub. Sync the hub, then try again.",
    wifiEventNameTaken: "A Wifi Event with this name already exists.",
    wifiEventNameInvalid: "Enter a Wifi Event name the hub can store.",
    wifiEventFailed: "The Wifi Event could not be saved.",
    deviceNameInvalid: "Enter a device name between 1 and 30 characters.",
    deviceTypeUnsupported: "This device type cannot be created on this hub.",
    selectedHubUnavailable: "The selected hub is no longer available.",
  },
  settings: {
    loading: "Loading…",
    noHubsFound: "No hubs found.",
    unknownHubName: "Unknown",
    // The Settings tab's subtabs: the selected hub's settings, and the
    // ones shared by every hub.
    sectionHub: "This Hub",
    sectionGlobal: "All Hubs",
    activities: "Activities",
    devices: "Devices",
    persistentCacheTitle: "Persistent Cache",
    persistentCacheDescription: "Store activity and device data locally for faster access.",
    hubClickActionTitle: "Hub Tab Clicks",
    hubClickActionDescription:
      "Choose what happens when you click a command, favorite, macro, or button in the Hub tab lists.",
    hubClickActionOptionNone: "Do nothing",
    hubClickActionOptionSend: "Send the command",
    hubClickActionOptionCopy: "Copy the command",
    sidebarPanelTitle: "Sidebar Panel",
    // The name is the panel's sidebar name (renameable while it is shown).
    sidebarPanelDescription: (name: string) =>
      `Choose who can open ${name} and whether it appears in the Home Assistant sidebar.`,
    sidebarPanelModeHelp: {
      all: "Everyone sees the sidebar entry and can open the remote. Only administrators can open the Control Panel here.",
      admin: "Only administrators can see the sidebar entry or open this panel through a link.",
      links: "The sidebar entry is hidden for everyone. All users can open the remote through a link. Only administrators can open the Control Panel here.",
      off: "The sidebar entry is removed and links to this panel stop working.",
    },
    sidebarPanelOptionOff: "Off",
    sidebarPanelOptionAll: "All users",
    sidebarPanelOptionAdmin: "Admins only",
    sidebarPanelOptionLinks: "Links only",
    renameSidebarPanel: "Rename sidebar panel",
    sidebarPanelNameLabel: "Name in the sidebar",
    sidebarPanelNameHelper: "The same for everyone who sees the panel, up to 30 characters. Leave it empty to use Sofabaton X.",
    renameHub: "Rename hub",
    hubNameLabel: "Hub name",
    hubNameHelper: "Use 1–30 characters: A–Z, a–z, 0–9, spaces or basic punctuation except backslash (\\). Other characters are removed.",
    renamingHub: "Renaming the hub…",
    hexLoggingTitle: "Hex Logging",
    hexLoggingDescription: "Log raw hex traffic between hub, integration, and app.",
    proxyTitle: "Proxy",
    proxyDescription: "Let the official Sofabaton app share the hub connection with HA simultaneously.",
    wifiDeviceTitle: "Wifi Device",
    wifiDeviceDescription: "Enable the HTTP listener that captures remote button presses and routes them to HA actions.",
    findRemoteTitle: "Find Remote",
    findRemoteDescription: "Make the remote beep so you can locate it.",
    syncRemoteTitle: "Sync Remote",
    syncRemoteDescription: "Push the latest configuration to the physical remote.",
    // The listener ports every hub shares (All Hubs subtab, and its dialog).
    portsTitle: "Network Ports",
    portsDescription: (hub: number, app: number, wifi: number) =>
      `Hubs connect on TCP ${hub}, the Sofabaton app finds Home Assistant on UDP ${app}, and HTTP-delivered Wifi Commands arrive on TCP ${wifi}.`,
    portsChange: "Change",
    portsDialogTitle: "Network ports",
    portsIntro: "These ports are shared by all your hubs. Saving reconnects every hub whose port changes.",
    portsDocsLink: "What each port is for",
    portsHubLabel: "Hub TCP listener port",
    portsHubHelper: (defaultPort: number) =>
      `Your hubs connect to Home Assistant on this port. The default is ${defaultPort}.`,
    portsAppLabel: "App UDP listener port",
    portsAppHelper: (defaultPort: number) =>
      `The Sofabaton app finds Home Assistant on this port. The iOS app only looks on ${defaultPort}.`,
    portsWifiLabel: "Wifi command HTTP listener port",
    portsWifiHelper: (defaultPort: number) =>
      `This HTTP listener receives HTTP-delivered Wifi Commands and Wifi Events. MQTT delivery does not use it. X1 requires port ${defaultPort}: changing it stops X1 HTTP Wifi Commands from working. After changing the port, sync existing HTTP Wifi Devices again.`,
    portsInvalid: "Enter a port number from 1 to 65535.",
    portsSamePort: "The hub port and the Wifi Commands port need to differ.",
    portsInUse: (port: number, free: number | null) => free != null
      ? `Port ${port} is already in use on the Home Assistant host. Port ${free} is free.`
      : `Port ${port} is already in use on the Home Assistant host. Enter another port.`,
    portsSave: "Save",
    portsSaving: "Saving…",
    portsSavingNote: "Saving network ports…",
    portsSaved: "Network ports saved.",
    portsFailed: "The ports could not be saved.",
    portsBusy: "A hub is busy with a backup, restore, sync, or another change. Wait for it to finish and try again.",
  },
  cache: {
    loading: "Loading…",
    noHubsFound: "No hubs found.",
    persistentCacheOffTitle: "Persistent cache is off",
    persistentCacheOffCopy:
      "Turn it on to browse cached activities and devices, and to unlock Backup workflows that depend on it.",
    enablingPersistentCache: "Enabling…",
    enablePersistentCache: "Enable persistent cache",
    activityFallback: (id: number) => `Activity ${id}`,
    deviceFallback: (id: number) => `Device ${id}`,
    favoriteFallback: (commandId: number) => `Favorite ${commandId}`,
    macroFallback: (commandId: number) => `Macro ${commandId}`,
    activityCounts: (favorites: number, macros: number, buttons: number) =>
      `${favorites} ${favorites === 1 ? "fav" : "favs"} / ${macros} ${macros === 1 ? "macro" : "macros"} / ${buttons} ${buttons === 1 ? "button" : "buttons"}`,
    deviceCommandCount: (count: number) =>
      `${count} ${count === 1 ? "cmd" : "cmds"}`,
    favorites: "Favorites",
    macros: "Macros",
    buttons: "Buttons",
    noCachedData: "No cached data yet.",
    noCachedCommands: "No cached commands.",
    refresh: "Refresh",
    activities: "Activities",
    devices: "Devices",
    refreshAll: "Refresh all",
    refreshAllAria: "Refresh the whole hub cache",
    refreshEntryAria: (name: string) => `Refresh ${name}`,
    editActivity: "Edit activity",
    editDevice: "Edit device",
    changeOrder: "Change order",
    addActivity: "Add activity",
    addDevice: "Add device",
    reorderSync: "Sync to Hub",
    reorderCancel: "Cancel",
    reorderHint: "Drag activities into the desired order, then sync to the hub.",
    reorderDevicesHint: "Drag devices into the desired order, then sync to the hub.",
    reorderSyncing: "Writing the new order to the hub…",
    addActivityTitle: "Add activity",
    addActivityBody: "Name the new activity. It is created on the hub and opened in the editor.",
    addActivityPlaceholder: "Activity name",
    addActivityCancel: "Cancel",
    addActivityConfirm: "Create",
    addActivityCreating: "Creating…",
    reorderingActivities: "Reordering activities…",
    reorderingDevices: "Reordering devices…",
    creatingActivity: "Creating activity…",
    addDeviceTitle: "Add device",
    addDeviceBody: "Choose a name and device type. The device is created on the hub without commands, then opened in the editor so you can add them.",
    addDevicePlaceholder: "Device name",
    addDeviceClass: "Device type",
    addDeviceCancel: "Cancel",
    addDeviceConfirm: "Create",
    addDeviceCreating: "Creating…",
    addDeviceWifiHint: "For commands handled by Home Assistant, use the Wifi Commands tab instead.",
    creatingDevice: "Creating device…",
    deviceClassLabels: {
      ir: "Infrared",
      wifi_roku: "Roku",
      wifi_hue: "Hue",
      wifi_sonos: "Sonos",
      wifi_ip: "Generic HTTP",
      wifi_mqtt: "MQTT",
      rf_433mhz: "RF 433 MHz",
      rf_315mhz: "RF 315 MHz",
      // A brand name: the locales inherit it.
      matter: "Matter",
    } as Record<string, string>,
  },
  // Hub-tab row clicks ("send the command" / "copy the command" modes).
  hubClick: {
    notificationTitle: "🛠️ Automation Assist",
    contextActivity: "Activity",
    contextDevice: "Device",
    kindLabels: {
      favorite: "Favorite",
      macro: "Macro",
      button: "Button",
      command: "Command",
    } as Record<"favorite" | "macro" | "button" | "command", string>,
    lovelaceHeading: "Lovelace button code",
    lovelaceHint: "Copy this to your dashboard YAML:",
    actionHeading: "Service call (automation)",
    actionHint: "Use this in your scripts or automations:",
    noRemoteEntity: "The hub's remote entity is unavailable.",
    copied: (label: string) => `Copied "${label}" to notifications.`,
    sendTooltip: "Click to send this command to the hub",
    copyTooltip: "Click to copy this command to a notification",
  },
  logs: {
    loading: "Loading log stream…",
    empty: "No log lines captured for this hub yet.",
    liveConsole: "Live Console",
  },
  cacheRefresh: {
    label: "Refresh all",
    running: "Refreshing…",
    starting: "Starting hub cache refresh…",
    working: "Reading your hub's configuration…",
    done: "Hub cache refreshed.",
  },
  progress: {
    homeAssistant: "Home Assistant",
    sofabatonHub: "Sofabaton Hub",
    working: "Working…",
    backupTitle: "Creating backup",
    restoreTitle: "Restoring backup",
  },
  backendState: {
    // Progress/status labels for a running operation — never button
    // imperatives. Translations must use a progressive/status form.
    operationBackup: "Creating backup",
    operationRestore: "Restoring backup",
    operationCacheRefresh: "Refreshing hub cache",
    operationEntitySync: "Syncing with hub",
    operationWifiDeploy: "Syncing Wifi Commands",
    operationHubWrite: "Working on the hub",
    working: "Working…",
    step: (current: number, total: number) => `Step ${current} of ${total}`,
    backupPreparing: "Preparing backup…",
    backupDevice: (id: number) => `Backing up device ${id}…`,
    backupActivity: (id: number) => `Backing up activity ${id}…`,
    backupFinalizing: "Finalizing backup…",
    restoreValidating: "Validating backup…",
    restoreErasing: "Erasing the destination hub…",
    restoreDevice: (id: number) => `Restoring device ${id}…`,
    restoreActivity: (id: number) => `Restoring activity ${id}…`,
    restoreHub: "Restoring hub settings…",
    restoreCache: "Refreshing the restored hub cache…",
    cachePreparing: "Preparing hub cache refresh…",
    cacheDevice: (id: number) => `Refreshing device ${id}…`,
    cacheActivity: (id: number) => `Refreshing activity ${id}…`,
    cacheFinalizing: "Finalizing hub cache…",
    entityChecking: "Checking for changes on the hub…",
    entityWriting: "Applying changes to the hub…",
    entitySettling: "Waiting for the hub to finish processing the changes…",
    entityRefreshing: "Refreshing the cached hub state…",
    entityComplete: "Synced to hub.",
    // Live-sync engine write steps, keyed by the `step_kind` the engine
    // reports (proxy_activity_sync). Kinds that target a specific device
    // take its id; null when the engine did not name one.
    entityStepActivityRename: "Updating the activity…",
    entityStepBindingDelete: "Clearing a button assignment…",
    entityStepBindingWrite: "Writing button assignments…",
    entityStepCommandAdd: (id: number | null) => (id == null ? "Adding a command…" : `Adding a command on device ${id}…`),
    entityStepCommandDelete: (id: number | null) => (id == null ? "Removing a command…" : `Removing a command on device ${id}…`),
    entityStepCommandSortRewrite: (id: number | null) => (id == null ? "Updating the command order…" : `Updating the command order on device ${id}…`),
    entityStepCommandPayload: (id: number | null) => (id == null ? "Updating a command…" : `Updating a command on device ${id}…`),
    entityStepCommandRename: (id: number | null) => (id == null ? "Renaming a command…" : `Renaming a command on device ${id}…`),
    entityStepDeviceIp: "Updating the IP address…",
    entityStepDeviceRename: "Updating the device…",
    entityStepFavoriteAdd: "Adding a shortcut…",
    entityStepFavoriteDelete: "Removing a shortcut…",
    entityStepFavoriteOrder: "Reordering shortcuts…",
    entityStepIdleBehavior: "Updating automatic power control…",
    entityStepInputsWrite: (id: number | null) => (id == null ? "Updating inputs…" : `Updating inputs on device ${id}…`),
    entityStepMacroDelete: "Removing a macro…",
    entityStepMacroPowerOn: "Updating the start sequence…",
    entityStepMacroPowerOff: "Updating the end sequence…",
    entityStepMacroCustom: "Updating a macro…",
    entityStepMemberReplay: "Adding a device to the activity…",
    entityStepRemoteSync: "Syncing the remote…",
    wifiSyncing: "Syncing Wifi Commands…",
    // Deploy pipeline stages, keyed by the `phase` the hub reports.
    wifiStarting: "Starting the sync…",
    wifiReadingDevice: "Reading the deployed Wifi Device…",
    wifiEnablingDevice: "Enabling the Wifi Device…",
    wifiDisablingDevice: "Disabling the Wifi Device…",
    wifiValidatingActivities: "Checking activities against the hub…",
    wifiCreatingDevice: "Creating the Wifi Device on the hub…",
    wifiDeletingDevice: "Removing the previous Wifi Device…",
    wifiAddingToActivities: "Adding the Wifi Device to activities…",
    wifiMovingReferences: "Moving activity references to the new Wifi Device…",
    wifiApplyingFavorites: "Applying activity shortcuts…",
    wifiApplyingBindings: "Applying activity button assignments…",
    wifiRefreshingMaps: "Refreshing activity buttons and shortcuts…",
    wifiResyncingRemote: "Resyncing the physical remote…",
    wifiCheckingBroker: "Checking the MQTT broker link…",
    wifiTestingDelivery: "Testing that button presses reach Home Assistant…",
    wifiUpdatedInPlace: "Wifi Device updated.",
    wifiAlreadyCurrent: "Wifi Device already up to date.",
    wifiDeviceRemoved: "Wifi Device removed — no commands configured.",
    wifiComplete: "Wifi Commands synced.",
    // In-place deploy write steps, keyed by the `step_kind` the pipeline
    // reports. The command steps carry the user's own command label.
    wifiStepCommandAdd: (name: string | null) => (name == null ? "Adding a command…" : `Adding command “${name}”…`),
    wifiStepCommandPayload: (name: string | null) => (name == null ? "Updating a command…" : `Updating command “${name}”…`),
    wifiStepCommandRename: (name: string | null) => (name == null ? "Renaming a command…" : `Renaming command to “${name}”…`),
    wifiStepCommandDelete: (name: string | null) => (name == null ? "Removing a command…" : `Removing command “${name}”…`),
    wifiStepPowerConfig: "Updating automatic power control…",
    wifiStepInputConfig: "Updating input configuration…",
    wifiStepInputSelect: "Updating input selection…",
    wifiStepActivityJoin: "Adding the device to an activity…",
    wifiStepActivityLeave: "Removing the device from an activity…",
    wifiStepHeadCommit: "Saving the device…",
    wifiStepCommandSortRewrite: "Updating the command order…",
    wifiStepBindingWrite: "Assigning a button…",
  },
  activities: {
    loading: "Loading activities…",
    selectHub: "Select a hub to edit its activities.",
    activityFallback: (id: number) => `Activity ${id}`,
    // Guard panels (§4.1), rendered inside the editor view.
    appConnectedTitle: "The Sofabaton app is connected",
    appConnectedBody: "Close the Sofabaton app to edit the hub configuration.",
    firmwareUnsupportedTitle: "Hub firmware update required",
    firmwareUnsupportedBody: (installed: string | number, required: string | number) =>
      `This hub is running firmware version ${installed}. Version ${required} or newer is required to edit the hub configuration safely. Editing is disabled to protect your configuration. Update the hub using the Sofabaton app. Editing becomes available automatically after the hub reports the updated firmware version.`,
    operationRunningTitle: "Another operation is running",
    operationRunningBody: "Wait for the current backup, restore, or sync to finish, then try again.",
    captureFailedTitle: "Couldn't read the hub",
    retry: "Retry",
    back: "Back",
    // Cache-sourced capture (blob-free structural bundle).
    capturingFromCache: (kind: "activity" | "device") => `Loading ${kind} from the hub cache…`,
    needsRefreshTitle: "Refresh the hub cache to edit",
    needsRefreshBody: (kind: "activity" | "device") =>
      `This ${kind} isn't in the local hub cache yet. Refresh the hub cache to load it into the editor. This may take a few minutes, depending on the size of your hub configuration.`,
    // Immediate entity delete (executed on the hub right away).
    deletingTitle: (kind: "activity" | "device") => `Deleting ${kind}`,
    deletingMessage: (kind: "activity" | "device") => `Removing this ${kind} from the hub…`,
    // Sync flow (§4.5).
    syncingTitle: "Syncing to your hub",
    syncingMessage: "Writing your changes to the hub…",
    wifiEventsPhaseMessage: "Deploying Wifi Events to the hub first… this can take a minute the first time.",
    syncSuccess: "Synced to hub.",
    syncFailedTitle: "Sync didn't finish",
    syncFailedStep: (step: string) => `The hub stopped at: ${step}`,
    syncStaleTitle: (kind: "activity" | "device") => `This ${kind} changed on the hub`,
    syncStaleBody: (kind: "activity" | "device") =>
      `The ${kind} was edited on the hub since you loaded it, so your changes can't be safely applied. Reload the hub's current version to continue — your unsaved edits will be discarded.`,
    syncRetry: "Retry sync",
    syncReload: "Reload from hub",
    syncKeepEditing: "Keep editing",
    // The cache moved under an open editor and an edit of the user's was
    // also changed elsewhere: the user's version was kept.
    changedElsewhere: (kind: "activity" | "device") =>
      `This ${kind} was also changed elsewhere. Where you both changed something, your edit is kept.`,
    exitUnsyncedTitle: "Unsynced changes",
    exitUnsyncedBody: (kind: "activity" | "device") =>
      `This ${kind} has changes that have not been synced to the hub. Sync them now, or leave without syncing and discard the local edit.`,
    exitSyncNow: "Sync now",
    exitWithoutSync: "Leave without syncing",
    // Dismiss label reused by the sync-success / delete-error banners.
    discardConfirmCancel: "Keep editing",
  },
  backup: {
    sectionMake: "Make",
    sectionEdit: "Edit",
    sectionRestore: "Restore",
    loading: "Loading backup tools…",
    selectHub: "Select a hub to manage backups.",
    creatingSubtitle: "The hub is creating your backup.",
    readySubtitle: "Your backup is ready.",
    chooseSubtitle: "Choose what to include in this backup.",
    enablePersistentCache: "Enable persistent cache to choose backup contents from the card.",
    completedTitle: "Backup completed",
    expired: "Backup expired. Start a new backup to download again.",
    downloaded: "Downloaded",
    downloadAgain: "Download again",
    downloadBackup: "Download backup",
    complete: "Complete",
    restoreCompletedTitle: "Restore completed",
    restoreCompletedSubtitle: "The selected activities and devices were restored to the hub.",
    restoreCompletedSuccessfully: "Restore completed successfully.",
    backupCompletedSuccessfully: "Backup completed successfully.",
    wifiDeviceDeployedSuccessfully: "Wifi Device deployed successfully.",
    restoreRunningSubtitle: "The hub is restoring your backup.",
    restoreFinishedSubtitle: "Your restore has completed.",
    restoreChooseSubtitle:
      "Load a backup file, then choose exactly what to restore. Activities automatically pull in the devices they depend on.",
    itemsToRestore: "Items to restore",
    eraseExisting: "Erase existing devices and activities",
    startRestore: "Start restore",
    startingBackup: "Starting backup…",
    startingRestore: "Starting restore…",
    backupFailed: "Backup failed.",
    restoreFailed: "Restore failed.",
    failedPrepareDownload: "Failed to prepare edited backup for download.",
    enterName: "Enter a name to continue.",
    renameDialogTitle: "Rename hub",
    linked: "linked",
    hubNameRestoreOnlyAria: "Hub name is only applied at restore time when the user opts to wipe the hub.",
    entireHub: "Entire hub",
    selectedDevices: "Selected devices",
    devicesToInclude: "Devices to include",
    selectedCount: (count: number) => `${count} selected`,
    backupResultSummary: (activities: number, devices: number) =>
      `${activities} ${activities === 1 ? "activity" : "activities"} and ${devices} ${devices === 1 ? "device" : "devices"} backed up`,
    incompleteTitle: "Backup incomplete",
    missingCommands: (count: number) => count === 1
      ? "The hub didn’t return the data needed to restore this command. Its name may still appear in the backup."
      : `The hub didn’t return the data needed to restore these ${count} commands. Their names may still appear in the backup.`,
    missingCommandsRetry: "Create a new backup before erasing any devices.",
    listSeparator: ", ",
    commandLine: (device: string, names: string[]) =>
      (device ? `${device}: ` : "") + names.join(", "),
    linkedDevices: (count: number) =>
      `${count} linked ${count === 1 ? "device" : "devices"}`,
    deselectAll: "Deselect all",
    selectAll: "Select all",
    noDevicesAvailable: "No devices available.",
    working: "Working",
    startBackup: "Start backup",
    editLoadPrompt: "Load a backup file, then choose an activity or device to edit.",
    chooseBackupFile: "Choose backup file",
    reorderHint: " Drag the handle on any row to reorder activities and devices.",
    macroStepsSortableHelp:
      "Drag to reorder. Each step plays a command; set the following wait below the step.",
    macroStepsHelp:
      "Each step plays a command; set the following wait below the step.",
    hubName: "Hub name",
    hubNameNotSet: "(not set)",
    renameHub: "Rename hub",
    activities: "Activities",
    noActivitiesInFile: "This backup file has no activities.",
    devices: "Devices",
    noDevicesInFile: "This backup file has no devices.",
    downloadEditedBackup: "Download edited backup",
    deleteActivityTitle: (name: string) => `Delete activity "${name}"?`,
    deleteDeviceTitle: (name: string) => `Delete device "${name}"?`,
    deleteCommandTitle: (name: string) => `Delete command "${name}"?`,
    deleteFavoriteTitle: (name: string) => `Delete shortcut "${name}"?`,
    deleteMacroTitle: (name: string) => `Delete macro "${name}"?`,
    deleteCascadeIntro: "Removing this also clears its references elsewhere in the backup:",
    deleteSimpleBody: "This removes it from the loaded backup.",
    deleteImpactActivities: (count: number) =>
      `${count} ${count === 1 ? "activity references" : "activities reference"} it`,
    deleteImpactFavorites: (count: number) =>
      `${count} shortcut${count === 1 ? "" : "s"} will be removed`,
    deleteImpactMacroSteps: (count: number) =>
      `${count} sequence step${count === 1 ? "" : "s"} will be removed`,
    deleteImpactPowerSteps: (count: number) =>
      `${count} power sequence step${count === 1 ? "" : "s"} will be cleared`,
    deleteImpactMembers: (count: number) =>
      `${count} ${count === 1 ? "device no longer powers" : "devices no longer power"} on and off with this activity`,
    deleteReplaceNote:
      'Deletions are applied to the hub only when "Erase existing devices and activities" is enabled during restore.',
    // Live-edit variants: deletions here act on the hub, not a backup file.
    deleteCascadeIntroLive: "Deleting this also removes its references on the hub:",
    deleteSimpleBodyLive: "This removes it.",
    deleteImmediateNote: "This is applied to the hub immediately.",
    deleteSyncNote: "This change is written to the hub on the next Sync.",
    deleteCancel: "Cancel",
    deleteConfirm: "Delete",
    deleteActivityAria: "Delete activity",
    deleteDeviceAria: "Delete device",
    deleteCommandAria: "Delete command",
    addFavoriteDevice: "Device",
    addFavoriteCommand: "Command",
    addFavoriteAdd: "Add",
    addFavoriteCancel: "Cancel",
    addFavoriteNoDevices: "This backup has no devices with commands to add.",
    addFavoriteNoCommands: "This device has no commands to add.",
    addShortcutNoCommandsLeft: "Every command is already a shortcut.",
    buttonBindingsTitle: "Button assignments",
    buttonBindingsActivitySub: "Assign remote buttons to a device's command within this activity.",
    buttonBindingsDeviceSub: "Assign remote buttons to this device's own commands.",
    buttonBindingsEmpty: "No button assignments configured.",
    addBinding: "Add assignment",
    bindingButton: "Button",
    bindingTargetDevice: "Device",
    bindingCommand: "Command",
    bindingEnableLongPress: "Enable long-press assignment",
    bindingShortPress: "Short press",
    bindingLongPress: "Long press",
    bindingIncomplete: "Choose a button and target first.",
    bindingNoButtons: "Every button on this hub model is already assigned.",
    bindingNoCommands: "This device has no commands to assign.",
    bindingNoDevices: "This backup has no devices with commands to assign.",
    bindingAdd: "Add",
    bindingSave: "Save",
    bindingCancel: "Cancel",
    bindingDialogAddTitle: "Add button assignment",
    bindingDialogEditTitle: (name: string) => `Edit ${name} assignment`,
    bindingLongPressMeta: (label: string) => `Long press · ${label}`,
    deleteBindingTitle: (name: string) => `Delete ${name} assignment?`,
    deleteBindingAria: "Delete assignment",
    deleteImpactBindings: (count: number) =>
      `${count} button assignment${count === 1 ? "" : "s"} will be cleared`,
    // These headings name the hub's switching *behaviour*, not the electrical
    // supply. Translating the bare noun "Power" led every catalogue to the
    // wattage word (Voeding / Stromversorgung / Alimentación / Alimentation),
    // which reads as a PSU spec — or, in nl/es/fr, as nutrition. Keep the
    // English explicit so the behaviour is what gets translated.
    powerSetupTitle: "Power control",
    powerSetupDeviceSub:
      "How the hub switches this device on and off during activities, and the commands it sends to do it.",
    powerSetupActivitySub: "The startup and shutdown sequence this activity runs.",
    powerOnLabel: "Power-on sequence",
    powerOffLabel: "Power-off sequence",
    // Activity membership (power-only members). The sequences are the
    // management surface: Add device sits beside Add step in the sequence
    // editor, deleting a power-ref row removes the device, and the power
    // section shows a one-line roster summary.
    memberSummary: (names: string) => `Devices: ${names}`,
    memberSummaryEmpty: 'No devices yet. Open a sequence and use "Add device".',
    addMemberButton: "Add device",
    addMemberTitle: "Add device to this activity",
    addMemberHelper:
      "The device is added to both power sequences. Assign buttons or shortcuts later, or leave them empty.",
    addMemberConfirm: "Add",
    addMemberNoneLeft: "All devices are already part of this activity.",
    removeMemberAria: "Remove device from this activity",
    // Automatic-power dropdown (device only). One hub byte encodes the whole
    // "Power On/Off Setup" + "Idle Behavior" story, so it is one selector here.
    powerControlTitle: "Automatic power control",
    powerControlUnset: "Not captured",
    powerControlUnsetSub:
      "This backup predates power-control capture. Pick an option to set it, or restore as-is to keep the legacy value.",
    powerControlDisabled: "Don't control power",
    powerControlDisabledSub: "The hub never switches this device on or off. The sequences below are ignored.",
    powerControlAutoOff: "Turn off when idle",
    powerControlAutoOffSub: "Recommended. Powers the device off when no activity needs it.",
    powerControlStayOn: "Stay on between activities",
    powerControlStayOnSub: "Skips the wait to power back on; still turns off with the remote's Off button.",
    powerControlAlwaysOn: "Always stay on",
    powerControlAlwaysOnSub: "The hub powers it on but never switches it off automatically.",
    powerSequencesDisabledNote:
      "Power control is off, so these sequences aren't used. Switch it on above to edit them.",
    inputStepTitle: "Set input",
    inputStepCommand: "Input command",
    inputStepNone: "— no input —",
    inputStepGroupInputs: "Inputs",
    inputStepGroupOthers: "Other commands",
    macroStepsCount: (count: number) => `${count} step${count === 1 ? "" : "s"}`,
    noMacroSteps: "No steps yet.",
    addStep: "Add step",
    stepDialogAddTitle: "Add step",
    stepDialogEditTitle: "Edit step",
    stepDevice: "Device",
    stepCommand: "Command",
    stepHoldSeconds: "Hold (seconds, 0 = short press)",
    holdLabel: (seconds: string) => `Hold ${seconds}s`,
    stepAdd: "Add",
    stepSave: "Save",
    stepCancel: "Cancel",
    stepNoCommands: "This device has no commands.",
    stepWaitAria: "Wait after this step (seconds)",
    stepWaitLabel: "Delay",
    stepWaitUnit: "s",
    renameMacroAria: "Rename macro",
    deleteStepAria: "Delete step",
    editStepAria: "Edit step",
    newMacroName: "Macro",
    shortcutChipCommand: "command",
    shortcutChipAction: "macro",
    shortcutRenameAria: (kind: "macro" | "favorite") =>
      kind === "macro" ? "Rename macro" : "Rename shortcut",
    shortcutDeleteAria: (kind: "macro" | "favorite") =>
      kind === "macro" ? "Delete macro" : "Delete shortcut",
    editStepsAria: "Edit steps",
    crumbActivities: "Activities",
    crumbDevices: "Devices",
    // Activity-detail copy.
    activityRemoveDeviceTitle: (name: string) => `Remove ${name} from this activity?`,
    activityRunningTitle: "Buttons on the remote",
    activityRunningSub: "Which device each remote button controls in this activity.",
    activityShortcutsTitle: "Shortcuts on the remote screen",
    activityShortcutsSubSortable: "Commands and macros shown on the remote's screen. Drag the handle to reorder.",
    activityShortcutsSubStatic: "Commands and macros shown on the remote's screen. Use the move buttons to reorder.",
    activityShortcutsEmpty: "No shortcuts yet. Add a command or a macro.",
    // Role-based button assignment (Phase B).
    roleVolume: "Volume buttons control",
    roleNavigation: "Navigation and OK control",
    rolePlayback: "Playback buttons control",
    roleChannels: "Channel buttons control",
    roleNumpad: "Number pad control",
    roleNotUsed: "Not used",
    roleCustom: "Custom",
    roleCustomized: (name: string) => `${name} (customized)`,
    roleMappedNote: (bound: number, total: number) =>
      `${bound} of ${total} ${total === 1 ? "button" : "buttons"} mapped`,
    roleOptionNoMapping: (name: string) => `${name} — no button mapping`,
    roleMenuAria: (roleLabel: string) => `Choose a device for: ${roleLabel}`,
    roleConfirmTitle: "Replace custom button setup?",
    roleConfirmBody:
      "This group has button assignments that don't come from a single device's standard mapping. Assigning it here replaces them.",
    roleConfirmReplace: "Replace",
    roleConfirmCancel: "Cancel",
    customizeButtonsToggle: "Customize individual buttons",
    bindingsViewTitle: "Individual buttons",
    bindingsConfiguredCount: (count: number) => `${count} configured`,
    bindingsNoneConfigured: "None customized",
    // Unified "add to shortcuts" flow.
    addShortcutButton: "Add",
    copyShortcutsButton: "Copy",
    copyShortcutsHeading: "Copy shortcuts from",
    copyShortcutsCount: (count: number) => `${count} new`,
    copyShortcutsNone: "Nothing new",
    addShortcutTitle: "Add to shortcuts",
    addShortcutKindLabel: "Type",
    shortcutKindCommand: "Device command",
    shortcutKindAction: "Macro",
    shortcutKindWifiEvent: "Wifi Event",
    macroTargetLabel: "Macro",
    macroTargetCreateNew: "Create new macro",
    macroTargetOwnGroup: "In this activity",
    macroTargetCopyGroup: "Copy from another activity",
    macroTargetCopyNote: (steps: number, activity: string) =>
      `Will be copied unchanged from ${activity}, with ${steps === 1 ? "1 step" : `${steps} steps`}.`,
    bindingOneNewNote: "Only one new macro or Wifi Event can be created across this button’s short-press and long-press assignments. Choose an existing macro or Wifi Event here.",
    macroTargetNoExisting: "No macros yet. Create one below.",
    wifiEventTargetLabel: "Wifi Event",
    wifiEventTargetCreateNew: "Create new Wifi Event…",
    wifiEventNameLabel: "Event name",
    wifiEventNameHelper: "The event is staged now and deployed to the hub when you press Sync; attach an action to it in Automation → Events.",
    wifiEventDeploying: "Staging the Wifi Event…",
    wifiEventNoneYet: "No Wifi Events yet. Create one below.",
    wifiEventCreateFailed: "Creating the Wifi Event failed — it stays staged and will retry on the next create.",
    wifiEventNameRequired: "Enter a name for the new Wifi Event.",
    addShortcutActionName: "Name",
    addShortcutActionHelper: "You'll pick the steps next.",
    addShortcutCommandHelper: "The shortcut shows up under the command's name.",
    unsaved: "Unsaved",
    unsavedTooltip: "You have unsaved changes. Download the backup to save them.",
    renameKind: (kind: "activity" | "device") => `Rename ${kind}`,
    hubOwnedTitle: "Managed by the hub",
    hubOwnedIntro: "This is the hub's own Matter device, with a command for each Matter button.",
    hubOwnedBody:
      "The hub creates and manages this device. You can rename its Matter buttons and assign them to remote buttons. You cannot rename or delete the device, change its other settings, or use it in activities. Restoring a backup keeps the Matter device already on the hub; its backed-up names and button assignments are not restored.",
    matterCommandsHelp:
      "Use the pencil to rename a Matter button. Enter a non-empty name that is not used by another Matter button.",
    matterButtonNameTaken: "Another Matter button already has this name.",
    managedWifiTitle: "Managed by Wifi Commands",
    managedWifiIntro: "This device was deployed from the Wifi Commands tab.",
    managedWifiBody:
      "Its commands, power, and button assignments are configured there — editing them here would be overwritten on the next sync.",
    managedWifiRename:
      "You can still rename it here; the new name stays in sync with your Wifi Commands configuration.",
    detailPower: "On/Off",
    detailNetwork: "Network",
    detailCommands: "Commands",
    detailButtons: "Buttons",
    detailSectionsAria: "Detail sections",
    editBindingAria: "Edit assignment",
    editIpAria: "Edit IP address",
    networkDescription:
      "The device's IP address lives in the device record. The hub uses it to address the device at replay time (Host header for Hue / Sonos, base URL for Roku).",
    ipv4Description: "IPv4 dotted-decimal address",
    addCommand: "Add command",
    addCommandTitle: "Add command",
    editPayloadTitle: "Edit payload",
    commandsLiveHelp:
      "Use the pencil to rename a command and the braces to fetch its payload from the hub and edit it. The bin removes a command with the next Sync.",
    commandsReorderHint:
      "Drag a command by its handle to change the order your remote lists them in.",
    commandsBackupHelp:
      "Use the pencil to rename a command (names update everywhere it is referenced) and the braces to edit its payload.",
    newCommandChip: "new command",
    commandChip: "command",
    requiredStepChip: "required",
    buttonChip: "button",
    ipChip: "ip",
    thisItem: "this item",
    noDeviceCommands: "This device does not currently have any commands.",
    renameCommandAria: "Rename command",
    commandId: "Command ID",
    editPayloadAria: "Edit payload",
    fetchEditCommandAria: "Fetch and edit this command's payload",
    moveUpAria: "Move up",
    moveDownAria: "Move down",
    reorderHandleAria: (label: string) => `Reorder ${label} (arrow keys)`,
    deviceClass: "Device class",
    name: "Name",
    nameHelper: "Shown on the remote and in every command picker.",
    verifyPayloadLive:
      "Verify a changed payload before saving: Test plays the current bytes on the hub without saving. Save folds the payload into the device's next Sync.",
    verifyPayloadBackup:
      "Verify a changed payload before trusting it: Test plays the bytes on the hub without saving. Save here only once the payload does what you expect.",
    test: "Test",
    payloadDocsLink: "Payload documentation",
    sendingToHub: "Sending to the hub…",
    sentToHub: "Sent to the hub for one-shot playback.",
    testFailed: "Test failed.",
    rawPayload: "Raw payload",
    rawPayloadDescription:
      "No structured editor exists for this device class; the bytes below are replayed to the hub verbatim on restore.",
    payloadHex: "Payload (hex bytes)",
    payloadHexHelper: "Byte pairs like \"0a 4f 22\"; whitespace and 0x prefixes are tolerated.",
    prontoHexTab: "Pronto Hex",
    sofabatonHexTab: "Sofabaton Hex",
    descriptorTab: "Descriptor",
    prontoHexHelper:
      "Paste a learned-format Pronto Hex code such as \"0000 006D 0022 0000 00AB …\", or a supported Unfolded Circle HEX code such as \"3;0x4B36D32C;32;0\". The editor converts it to Sofabaton bytes automatically.",
    prontoUnavailable:
      "This payload does not parse as raw IR timings, so it cannot be shown as Pronto Hex.",
    invalidProntoHex: "This is not a valid learned-format Pronto Hex code.",
    descriptorX2Only: "Descriptive IR payloads are supported on X2 hubs only.",
    // Unfolded Circle HEX import (converted on the backend through infrared-protocols).
    ucHexConverting: "Converting the Unfolded Circle HEX code…",
    ucHexInvalid: "This is not a valid Unfolded Circle HEX code.",
    ucHexUnknownProtocol: "an unknown protocol",
    ucHexUnsupported: (protocol: string) =>
      `This Unfolded Circle HEX code uses ${protocol}, which is not supported. Export the command from Unfolded Circle in Pronto Hex format, then paste it here.`,
    ucHexUnrepresentable:
      "This Unfolded Circle HEX code does not match its IR protocol's format rules and cannot be converted. Export the command from Unfolded Circle in Pronto Hex format, then paste it here.",
    ucHexUnavailable:
      "Unfolded Circle HEX conversion is unavailable because the required infrared-protocols library cannot be loaded in this Home Assistant installation.",
    ucHexNoHost:
      "This editor cannot convert Unfolded Circle HEX codes because conversion requires a connection to Home Assistant.",
    ucHexFailed: "The Unfolded Circle HEX code could not be converted.",
    // Payload-editor learn mode (IR9).
    learn: "Learn",
    learnAria: "Learn a payload from another remote or from Home Assistant",
    learnBack: "Back",
    learnTryAgain: "Try again",
    learnFromHub: "From another remote",
    learnFromHubDescription:
      "The hub's receiver listens for one button press from the IR remote whose command you want to learn.",
    learnFromHa: "From Home Assistant",
    learnFromHaDescription:
      "Anything another integration sends through the hub's infrared emitter lands here, ready to save.",
    learnHaChecking: "Checking which integrations use the hub's emitter…",
    learnHubArming: "Arming the hub's receiver…",
    learnHubListening: "Point that remote at the hub and press the button once.",
    learnHubCountdown: (left: string) => `Listening… ${left}`,
    learnHubLearned: (timings: number, khz: string) =>
      `Learned from the source remote: ${timings} timing values at ${khz} kHz. Test it, then Save.`,
    learnHubLearnedRaw: "Learned from the source remote. Test it, then Save.",
    learnHubTimedOut: "No signal arrived before the hub's learning window closed.",
    learnHubInterrupted: (by: string) =>
      `Other hub traffic ended the learning window (${by}).`,
    learnHubCancelled: "Learning cancelled.",
    learnHubRefused: "The hub did not enter learning mode. Is the Sofabaton app connected, or a sync running?",
    learnHubFailed: "Learning failed.",
    learnHubNoPayload: "The hub captured a signal but its payload could not be read.",
    learnRfAria: "Learn this RF code from the source remote",
    learnRfListening: (mhz: number) =>
      `Hold the RF remote near the hub and press the button once (${mhz} MHz).`,
    learnRfLearned: (mhz: number) =>
      `Learned a ${mhz} MHz RF code from the source remote. Test it, then Save.`,
    learnRfFailed: "The hub could not read that RF signal. Try again with the remote closer to the hub.",
    learnRfRefused: "The hub did not enter RF learning mode. Is the Sofabaton app connected, or a sync running?",
    learnRfUnsupported: "This hub cannot learn or send RF codes.",
    learnHaHelper:
      "Send a command from Home Assistant through the hub's emitter; it appears below the moment the hub plays it. You can leave this page and come back.",
    learnHaConsumers: "Integrations using this hub's emitter",
    learnHaEmpty: "Nothing captured yet.",
    learnHaNew: "new",
    learnHaUse: "Use",
    learnHaSentCount: (count: number) => `×${count}`,
    learnHaCaptured: (label: string) => `Captured from Home Assistant: ${label}. Test it, then Save.`,
    learnHaUnavailable: "Could not load recently emitted IR commands.",
    learnJustNow: "just now",
    learnSecondsAgo: (seconds: number) => `${seconds} s ago`,
    learnMinutesAgo: (minutes: number) => `${minutes} min ago`,
    learnHoursAgo: (hours: number) => `${hours} h ago`,
    rename: "Rename",
    renameActivity: "Rename activity",
    renameDevice: "Rename device",
    // The name, icon and color dialog (the hub's own icons; colors on an X2).
    editActivity: "Edit activity",
    editDevice: "Edit device",
    changeIconAndColor: "Change icon and color",
    changeIcon: "Change icon",
    appearanceIcon: "Icon",
    appearanceServices: "Services",
    entityIconNames: {
      "Monitor": "Monitor",
      "Picture": "Picture",
      "Music": "Music",
      "Film reel": "Film reel",
      "TV": "TV",
      "Gamepad": "Gamepad",
      "Game controller": "Game controller",
      "Router": "Router",
      "Wifi router": "Wifi router",
      "Projector": "Projector",
      "Receiver": "Receiver",
      "Pendant lamp": "Pendant lamp",
      "Media player": "Media player",
      "Curved TV": "Curved TV",
      "Download": "Download",
      "Satellite dish": "Satellite dish",
      "Disc": "Disc",
      "Set-top box": "Set-top box",
      "Cassette deck": "Cassette deck",
      "Projector, front": "Projector, front",
      "Smart speaker": "Smart speaker",
      "Air conditioner": "Air conditioner",
      "Desk fan": "Desk fan",
      "Ceiling fan": "Ceiling fan",
      "Table lamp": "Table lamp",
      "Power outlet": "Power outlet",
      "Wall switch": "Wall switch",
      "Presentation screen": "Presentation screen",
      "Party": "Party",
      "Sleep": "Sleep",
      "HD TV": "HD TV",
      "TV on a stand": "TV on a stand",
      "3D glasses": "3D glasses",
      "TV with menu": "TV with menu",
      "Clapperboard": "Clapperboard",
      "Handheld console": "Handheld console",
      "Retro console": "Retro console",
      "Home": "Home",
      "Computer": "Computer",
      "Speaker": "Speaker",
      "Speakers": "Speakers",
      "Bulb": "Bulb",
      "AV receiver": "AV receiver",
      "Disc player": "Disc player",
    },
    entityColorName: (colorId: number) =>
      ["Gray", "Red", "Navy", "Purple", "Green", "Salmon", "Cyan", "Slate", "Teal", "Sand", "Sky", "Lavender"][colorId - 1] ?? "Gray",
    renameMacro: "Rename macro",
    renameFavorite: "Rename favorite",
    renameCommand: "Rename command",
    ipAddress: "IP address",
    noPayloadReturned: "The hub returned no payload for this command.",
    newCommandNameRequired: "Enter a name for the new command.",
    descriptiveIrRequired:
      "Enter a descriptive IR payload starting with P: (e.g. P:Sony12 R:40000 D:1 F:18).",
    payloadHexRequired:
      "Enter the payload as hex bytes (an even number of hex digits; spaces are fine).",
    noFreeCommandSlot: "This device has no free command slot left.",
    nothingToTest: "Nothing to test yet.",
    ipv4Required:
      "Enter a dotted-decimal IPv4 address (e.g. 192.168.1.42), or clear the field to remove the IP.",
    steps: "Steps",
    buttonCatalog: {
      up: "Up",
      down: "Down",
      left: "Left",
      right: "Right",
      ok: "OK",
      home: "Home",
      back: "Back",
      menu: "Menu",
      volumeUp: "Volume up",
      volumeDown: "Volume down",
      mute: "Mute",
      channelUp: "Channel up",
      channelDown: "Channel down",
      rewind: "Rewind",
      pause: "Pause",
      forward: "Fast forward",
      red: "Red",
      green: "Green",
      yellow: "Yellow",
      blue: "Blue",
      exit: "EXIT",
      dvr: "DVR",
      play: "Play",
      guide: "Guide",
      num0: "0",
      num1: "1",
      num2: "2",
      num3: "3",
      num4: "4",
      num5: "5",
      num6: "6",
      num7: "7",
      num8: "8",
      num9: "9",
      numDash: "Dash (-)",
      numEnter: "Enter (E)",
      navigation: "Navigation",
      volumeChannel: "Volume & channel",
      transport: "Playback",
      colour: "Color",
      extra: "Extra",
      numpad: "Number pad",
      unknown: (code: string) => `Button 0x${code}`,
    },
    powerOn: "Power on",
    powerOff: "Power off",
    powerStepLabel: (verb: string, device: string) => `${verb} · ${device}`,
    inputStepLabel: (device: string, input: string) => `Input · ${device}: ${input}`,
    macroTargetLabelText: (name: string) => `Macro · ${name}`,
  },
  hub: {
    firmwareVersion: (version: string | number) => `FW: v${version}`,
    productVersion: (version: string) => `Sofabaton ${version}`,
    firmwareUpdateRequired: "Firmware update required",
    firmwareUpdateRecommended: "Firmware update recommended",
    firmwareUpdateTooltip: (
      recommended: string | number,
      required: string | number,
      unsupported: boolean,
    ) => {
      const update = "Update the hub using the Sofabaton app.";
      if (unsupported) {
        const recommendation = String(recommended) === String(required)
          ? ""
          : ` Firmware version ${recommended} or newer is recommended because it contains fixes for known issues.`;
        return `Firmware version ${required} or newer is required for Control Panel configuration changes.${recommendation} ${update}`;
      }
      return `Firmware version ${recommended} or newer is recommended because it contains fixes for known issues. Your installed firmware remains supported for Control Panel configuration changes. ${update}`;
    },
  },
  decodedPayload: {
    httpTitle: "HTTP request",
    httpSubtitle: "Configure the HTTP request sent by the hub. Set its destination using the Host and Port fields.",
    hostIpv4: "Host (IPv4)",
    port: "Port",
    httpMethod: "HTTP method",
    path: "Path",
    extraHeaders: "Extra headers",
    extraHeadersHelper: "One header per line. Host and Content-Length are added automatically.",
    contentType: "Content type",
    body: "Body",
    protocol: "Protocol",
    host: "Host",
    hostOrNameExample: "An IPv4 address or a host name, e.g. 192.168.2.77 or ha.example.com",
    hostRequired: "Enter the host.",
    hostInvalid: "Enter only the host here. The port and the path have their own fields.",
    hostNeedsIpv4: "Enter an IPv4 address, e.g. 192.168.2.77. Host names and https need an X2 hub.",
    portInvalid: "The port must be a whole number from 1 to 65535.",
    urlMethodUnsupported:
      "Use GET, POST or PUT. Commands with https or a host name, and commands made in the Sofabaton app, support only these.",
    headerLineInvalid: "Each header line needs a name and a colon, e.g. X-Api-Key: 123.",
    rokuTitle: "Roku ECP request",
    ecpPath: "ECP URL path",
    ecpPathExample: "e.g. /launch/12 or /keypress/Home",
    hueTitle: "Hue REST request",
    sonosTitle: "Sonos UPnP request",
    bodyBlockSubtitle: "Body block is injected verbatim between Host headers and the network write.",
    urlPath: "URL path",
    bodyBlock: "Body block (raw wire string)",
    bodyBlockHelper:
      "Single literal string sent to the device. Newlines are shown as \\n. You own the Content-Length value — it must match the body byte count.",
    mqttTitle: "MQTT identifiers",
    mqttSubtitle:
      "Both bytes are ignored by the hub: at press time it publishes its own device and key IDs to the broker. There is nothing to configure.",
    mqttDeviceId: "Device ID (ignored by the hub)",
    mqttCommandId: "Command ID (ignored by the hub)",
    irTitle: "Descriptive IR payload",
    irSubtitle:
      "Edits replay through the hub's descriptive-IR writer. Only descriptive-protocol payloads (P:… D:… F:…) are decodable; raw learned-IR payloads are not editable here.",
    descriptor: "Descriptor",
    descriptorExample: "e.g. P:Sony12 R:40000 D:1 F:18 MUL:2",
    invalidObject: "Backup file must contain a JSON object.",
    invalidBundle: "Backup file is not a Sofabaton hub bundle.",
    invalidSchema: (expected: number, actual: unknown) =>
      `Backup file schema_version must be ${expected} (got ${String(actual)}).`,
    structuralBundle:
      "This file is a structural cache bundle (no command payloads); it cannot be edited or restored. Export a full backup instead.",
    missingArrays: "Backup file is missing devices or activities arrays.",
    missingSourceModel:
      "Backup file is missing its source hub model, so compatibility cannot be verified.",
    unknownDestinationModel:
      "The destination hub model is unknown, so restore compatibility cannot be verified.",
    incompatibleModels: (source: string, destination: string) =>
      `This backup was created on a Sofabaton ${source} hub and cannot be restored onto a Sofabaton ${destination} hub.`,
  },
  wifiCommands: {
    deployingTitle: "Deploying Wifi Commands",
    sectionSubtitle:
      "Use Wifi Commands to run Home Assistant Actions from buttons on your physical remote. Choose a Wifi Device to edit its commands, or add a new one.",
    addDeviceButton: "Add",
    addDevice: "Add Wifi Device",
    deleteDeviceAria: "Delete Wifi Device",
    emptyDevices: "No Wifi Devices configured yet. Add one to create your first command.",
    maximumDevices: "Maximum number of devices reached",
    configuredSlots: (count: number) => `${count} slot${count === 1 ? "" : "s"}`,
    unableSaveAction: "Unable to save Action",
    hubEventActionsLoadFailed: "The event actions could not be loaded, so they cannot be changed right now.",
    hubEventResetFailed: "The action was not cleared. Try again.",
    commandsLoadFailed: "This device's commands could not be loaded, so they cannot be changed right now.",
    commandsSaveFailed: "The change was not saved. Try again.",
    retryLoad: "Try again",
    hubCommandInProgress: "Hub command in progress…",
    idle: "Idle",
    unableLoadSyncStatus: "Unable to load sync status",
    noTargetEntity: "No target entity",
    commandNameLeadingSpace: "Command name must start with a non-space character.",
    navigationGroup: "Navigation",
    transportGroup: "Volume & Channel",
    mediaGroup: "Playback",
    abcGroup: "ABC",
    colorGroup: "Color",
    inputCommand: "Input command",
    inputFor: (activity: string) => `Input for ${activity}`,
    inActivities: (count: number) => `in ${count} ${count === 1 ? "activity" : "activities"}`,
    unconfiguredCommand: "Unconfigured command",
    powerBothCommand: "Power ON and OFF command",
    powerOnCommand: "Power ON command",
    powerOffCommand: "Power OFF command",
    replacesOnButton: (slot: string) => `Replaces "${slot}" on this button`,
    replacesFromDevice: (slot: string, device: string) =>
      `Replaces "${slot}" from ${device}`,
    replacesOnButtonIn: (slot: string, activities: string[]) =>
      `Replaces "${slot}" on this button in ${activities.join(", ")}`,
    replacesFromDeviceIn: (slot: string, device: string, activities: string[]) =>
      `Replaces "${slot}" from ${device} in ${activities.join(", ")}`,
    none: "None",
    commandSlotDescription:
      "Create a Command in this slot. Give it a name and decide which activities to apply it to. The name will appear on your remote's display, in the mobile app, and as the Wifi Command's sensor status.",
    syncingDeviceFallback: "Syncing Wifi Device…",
    syncingDeviceNamed: (deviceName: string) => `Syncing ${deviceName}…`,
    // Status line while the sync spins up — not the Sync button label.
    startSync: "Starting sync",
    syncMessageFailed: "Last sync failed.",
    // Why a sync stopped, shown in the dock (one per backend failure code).
    syncFailedAnotherSync: "Another Wifi Commands sync is already running.",
    syncFailedHubBusy: "The hub is busy with another operation. Try again when it finishes.",
    syncFailedPortInUse: "The Wifi Device could not be enabled: its port is in use.",
    syncFailedActivitiesChanged: "Activities on the hub changed. Re-select this Wifi Device's activities, save, and sync again.",
    syncFailedHubNoAnswer: "The hub did not answer. Sync again.",
    syncFailedDeviceAmbiguous: "More than one Wifi Device on the hub matches this one.",
    syncFailedPowerCommand: "The power on or off command is not one of this device's commands.",
    syncFailedDelete: "The hub did not delete the previous Wifi Device.",
    syncFailedCreate: "The hub did not create the Wifi Device.",
    syncFailedReadback: "The hub did not store the commands as sent; the previous Wifi Device was kept.",
    syncFailedAttach: "The Wifi Device could not be added to every activity.",
    syncFailedRetarget: "The activity references could not be moved to the new Wifi Device; the previous one was kept.",
    syncFailedWritesRefused: "The hub refused some changes. Sync again to repair the Wifi Device.",
    syncFailedRejected: "The hub refused a change. Sync again.",
    syncFailedRedeployNeeded: "Sync this Wifi Device first, then test it.",
    syncFailedMqttNotConnected: "Home Assistant's MQTT integration is not connected to a broker.",
    syncFailedHubMqttNotConnected: "The hub is not connected to an MQTT broker.",
    syncFailedGeneric: "The sync stopped. Sync again.",
    syncFailedNotFound: "This Wifi Device no longer exists. Reload the card.",
    syncFailedRemoteSyncing: "The hub is updating its remote. Wait until the remote is done, then sync again.",
    syncFailedUpgradeChanged: "This Wifi Device changed since the preview. Open the upgrade again.",
    syncFailedAlreadyUpgraded: "This Wifi Device is already upgraded.",
    commandCount: (count: number) => `${count} command${count === 1 ? "" : "s"}`,
    upgradeAction: "Upgrade",
    upgradeNotice: "This device uses the 10-slot layout. Upgrade to add up to 50 commands and assign separate commands to short and long presses. You can review the changes and cancel in the next step.",
    upgradeNoticeButton: "Upgrade this device…",
    upgradeCommandsAfter: "Commands after the upgrade",
    upgradeShowUnused: (count: number, onHub: boolean) => `Show ${count} unused ${count === 1 ? "entry" : "entries"}${onHub ? " on the hub" : ""}`,
    upgradeHideUnused: "Hide the unused entries",
    upgradeUnusedNote: "The next step checks on the hub which of these are still used outside Wifi Commands, for example in a macro. The upgrade keeps those and removes the rest.",
    firesSensor: "Updates the Wifi Commands sensor",
    chipFavorite: "Favorite",
    chipShortPress: (button: string) => `${button} short press`,
    chipLongPress: (button: string) => `${button} long press`,
    chipInActivity: (name: string) => `in ${name}`,
    chipInActivities: (count: number) => `in ${count} activities`,
    upgradeDialogTitle: (name: string) => `Upgrade ${name}`,
    upgradeEventsTitle: "Upgrade Wifi Events",
    upgradeDialogIntro: "The upgrade moves this device to the new layout. Check what changes before you continue.",
    upgradeEventsIntro: "The upgrade gives each Wifi Event its own record and raises the limit from 25 to 100 events. Check what changes before you continue.",
    upgradeReading: "Reading the hub…",
    upgradeRemovedTitle: (count: number) => `Removed from the hub (${count})`,
    upgradeRemovedNote: "Entries you haven't set up.",
    upgradeRemovedNoteEvents: "Placeholders for events you haven't created, and records of the older layout.",
    upgradeRemovedNone: "No entries are removed from the hub.",
    upgradeLeftOutTitle: (count: number) => `Left out (${count})`,
    upgradeLeftOutNote: "Entries you haven't set up. They aren't on the hub.",
    upgradeRemovedMore: (count: number) => `and ${count} more`,
    upgradeKeptTitle: (count: number) => `Kept (${count})`,
    upgradeKeptBecause: (reasons: string) => `Kept because something set up outside Wifi Commands points at it: ${reasons}.`,
    upgradeReasonFavorite: (activity: string) => `a favorite in ${activity}`,
    upgradeReasonButton: (button: string, activity: string) => `the ${button} button in ${activity}`,
    upgradeReasonLongPress: (button: string, activity: string) => `a long press of ${button} in ${activity}`,
    upgradeReasonMacro: (activity: string) => `a macro step in ${activity}`,
    upgradeReasonInput: (activity: string) => `the input for ${activity}`,
    upgradeReasonDevicePage: (button: string) => `${button} on the device's own page`,
    upgradeSensorTitle: "Wifi Commands sensor",
    upgradeSensorLongPress: "An enabled long press keeps press_type long. Check automations that match received_command or the sensor state. Both now use the long-press command’s own name.",
    upgradeBefore: (press = "long") => `Before · press_type ${press}`,
    upgradeAfter: (press = "long") => `After · press_type ${press}`,
    upgradeDeletesDevice: (device: string) => `No commands will remain. Upgrading will remove “${device}” from the hub and delete any activity that has no other devices. Home Assistant will keep the empty Wifi Device.`,
    upgradeSensorRegular: "A retained entry with long press disabled becomes a regular command. Check automations that match press_type, received_command or the sensor state.",
    upgradeSensorHold: "Over HTTP, a short press still reports press_type short. If you hold the button, repeats now report press_type hold.",
    upgradeLongPressTitle: (count: number) => `New commands for a long press (${count})`,
    upgradeLongPressNote: "A long press gets a command of its own. Its name shows on your remote and in the app, and you can change it here.",
    // Names made from an Action, for the command a long press becomes: at most
    // 30 characters with the target, so keep them short.
    nameToggle: (target: string) => `Toggle ${target}`,
    nameOn: (target: string) => `${target} on`,
    nameOff: (target: string) => `${target} off`,
    nameNext: (target: string) => `Next ${target}`,
    namePrevious: (target: string) => `Previous ${target}`,
    nameOpen: (target: string) => `Open ${target}`,
    nameClose: (target: string) => `Close ${target}`,
    upgradeBusy: "Upgrading the Wifi Device",
    upgradeDone: "Wifi Device upgraded",
    upgradeSyncStopped: (reason: string) => `The device is upgraded, but its sync stopped: ${reason}`,
    commandsHeading: "Commands",
    addCommand: "Add command",
    commandsOfCapacity: (count: number, capacity: number) => `${count} of ${capacity}`,
    reorderCommands: "Reorder",
    reorderModeHint: "Drag, or use the arrows",
    searchCommands: "Search commands",
    clearSearch: "Clear search",
    filterAria: "Show",
    filterAll: "All",
    filterUnplaced: "Not placed",
    sensorOnly: "Sensor only",
    targetNotFound: (name: string) => (name ? `${name} not found` : "target not found"),
    noCommandMatches: (query: string) => `No command matches “${query}”.`,
    noCommandsHere: "No commands here.",
    showAllCommands: "Show all commands",
    moveToTop: "Move to top",
    moveToBottom: "Move to bottom",
    movedToTop: (name: string) => `${name} moved to the top`,
    movedToBottom: (name: string) => `${name} moved to the bottom`,
    commandRemoved: (name: string) => `${name} removed`,
    commandActionTitle: (name: string) => `Action for ${name}`,
    newCommandActionTitle: "Action for this command",
    done: "Done",
    commandLimitReached: "A Wifi Device holds up to 50 commands.",
    emptyCommandsText: "A command is a name your remote can send. Pressing it updates the Wifi Commands sensor and can run an Action.",
    emptyCommandsButton: "Add the first command",
    removeCommandTitle: (name: string) => `Remove ${name}?`,
    removeCommandIntro: "These go with it:",
    removeGoesFavorite: (activities: string) => `its favorite in ${activities}`,
    removeGoesButton: (press: string, activities: string) => `${press} in ${activities}`,
    removeGoesPowerOn: "turning the device on",
    removeGoesPowerOff: "turning the device off",
    removeCommandHubNote: "The next Sync removes it from the hub, unless something set up outside Wifi Commands still uses it.",
    removeCommandNotOnHub: "It isn't on the hub yet.",
    removeLastCommandNote: (device: string) => `This is the last command. If the device is still empty at the next Sync, the hub will delete “${device}” and any activity that has no other devices. Home Assistant keeps the empty Wifi Device.`,
    removeCommandAction: "Remove",
    addCommandTitle: "New command",
    editCommandTitle: "Edit command",
    commandNameLabel: "Name",
    commandNameHint: "Shown on your remote and in the app. The Wifi Commands sensor reports it as received_command.",
    commandNameRequired: "Give the command a name.",
    keptRecordsTitle: "Kept on the hub",
    keptRecordsIntro: "These entries are no longer commands, but something set up outside Wifi Commands points at them, so the last sync left them on the hub.",
    keptRecordsItem: (name: string, reasons: string) => `${name}: ${reasons}`,
    keptRecordsDismiss: "Dismiss",
    onRemoteTitle: "On the remote",
    buttonField: "Button",
    noButton: "No button",
    pickButton: "Pick a button on the remote",
    pressWasFree: "This press was free.",
    buttonPickerTitle: "Button on the remote",
    buttonPickerHint: "Tap a button to see what it does now.",
    buttonPickerDot: (activities: string, several: boolean) => several
      ? `Each press is in use in at least one of these activities: ${activities}`
      : `Both presses in use in ${activities}`,
    buttonPickerUnknown: "Home Assistant has no copy of the buttons in at least one of these activities, so a press can be in use without showing here.",
    buttonKeyFull: (button: string) => `${button}, no free press`,
    useButton: "Use this button",
    pressNow: (what: string) => `Now: ${what}`,
    pressReplaces: (what: string) => `Replaces ${what}`,
    pressFree: "Free",
    buttonUseMacro: "a macro",
    buttonUseOnDevice: (command: string, device: string) => `${command} on ${device}`,
    buttonUseIn: (what: string, activities: string) => `${what} in ${activities}`,
    placedFavorite: "Favorite in these activities",
    placedButton: (press: string) => `${press} in these activities`,
    placedFavoriteAndButton: (press: string) => `Favorite and ${press} in these activities`,
    pressLegLabel: "Press",
    noActionHint: "No Action. A press updates the Wifi Commands sensor, so automations can react to it.",
    addAction: "Add an Action",
    removeAction: "Remove the Action",
    longPressNote: "A long press sends this command once, however long the button is held. The Wifi Commands sensor reports it with press_type long.",
    longPressDevicePageNote: "On an X2 remote, a long press works in the chosen activities. The remote's device page doesn't use long presses.",
    longPressNeedsActivity: "On X2, select an activity for this long press or choose “No button”. The device page only supports short presses.",
    pickFavoriteActivities: "Pick the activities where this is a favorite.",
    buttonDevicePageOnly: "With no activities picked, the button works on this device's page on the remote.",
    replacesOnPress: (name: string, button: string, long: boolean, activities: string) =>
      `Replaces "${name}" on ${button} ${long ? "long" : "short"} press in ${activities}`,
    takeoverAlso: (name: string, activities: string) => `"${name}" also loses this button in ${activities}. It stays a favorite.`,
    takeoverBoth: (name: string, device: string, button: string, activities: string) => `“${name}” on ${device} will lose both presses of ${button} in ${activities}. Upgrade ${device} first to keep the other press.`,
    takeoverUpgrade: (name: string, device: string, button: string, activities: string) => `Upgrade ${device} first to protect the long-press Action for “${name}”. In the 10-slot layout, changing ${button} would remove both presses in ${activities} and clear that Action.`,
    staysFavorite: (name: string) => `“${name}” stays a favorite.`,
    buttonChanged: "The button assignment changed. Review the current assignments before saving again.",
    shortPressContext: (button: string, activities: string, name: string) => `A short press of ${button} in ${activities} runs "${name}".`,
    eventsUpgradeNotice: "Wifi Events can go up to 100 after a one-time upgrade, which also removes the placeholder records from the hub. The next step shows what changes, and you can cancel there.",
    eventsUpgradeButton: "Upgrade Wifi Events…",
    eventsCapacity: (count: number) => `Up to ${count} Wifi Events.`,
    upgradeEventsBusy: "Upgrading Wifi Events",
    upgradeEventsDone: "Wifi Events upgraded",
    upgradeEventsSyncStopped: (reason: string) => `Wifi Events are upgraded, but their sync stopped: ${reason}`,
    syncShortRunning: "Syncing",
    syncShortFailed: "Sync failed",
    syncShortNeeded: "Sync needed",
    deviceDeleting: "Deleting…",
    deviceSynced: "Synced",
    actionButtonUnavailable: "Unavailable",
    actionButtonSyncing: "Syncing…",
    actionButtonBusy: "Busy",
    actionButtonSyncToHub: "Sync to Hub",
    actionButtonUpToDate: "Up to date",
    createDeviceBusy: "Creating Wifi Device…",
    deviceName: "Device name",
    createDeviceNameRequired: "Device name is required.",
    createDeviceFailed: "Unable to create Wifi Device",
    deleteDeviceBusy: "Deleting Wifi Device…",
    deleteDeviceFailed: "Unable to delete Wifi Device",
    createModalCancel: "Cancel",
    createModalCreate: "Create",
    transportLabel: "Delivery method",
    transportMqttHint:
      "Faster delivery through your MQTT broker; the Sofabaton HTTP listener on port 8060 is not needed. The hub must be able to reach its configured broker.",
    transportHttpHint: "The hub calls Home Assistant directly over your network.",
    // The standalone server panel's create flow (no switch there yet).
    transportLockedNote: "The delivery method cannot be changed after the device is synced to the hub.",
    transportChangeNote: "You can change the delivery method later in the device's editor on the Hub tab.",
    transportPillDeployedTitle: "Current delivery method",
    transportPillPreviewTitle: "Selected delivery method",
    transportSwitching: (transport: string) => `Switching delivery to ${transport}…`,
    deleteModalTitle: "Delete Wifi Device?",
    deleteModalBody: (deviceName: string, onHub: boolean) => onHub
      ? `Delete "${deviceName}" from the hub and remove its saved configuration from Home Assistant?`
      : `Remove "${deviceName}" and its saved configuration from Home Assistant? It isn't on the hub.`,
    deleteModalDelete: "Delete",
    clearSlotTitle: "Clear command slot?",
    clearSlotSubtitle: "Resets configuration.",
    clearSlotNo: "No",
    clearSlotYes: "Yes",
    makeCommand: "Make Command",
    noActionConfigured: "No Action configured",
    commandSlotTitle: (slotIndex: number) => `Command Slot ${slotIndex + 1}`,
    commandSlotActionTitle: (slotIndex: number) => `Command Slot ${slotIndex + 1} Action`,
    commandDisplayName: "Command Display Name",
    advanced: "Advanced",
    activityInput: "Perform this command when an activity starts",
    activityInputHint: "The command is set as the activity's input on the hub, so it runs during the activity's startup sequence.",
    activityInputReplaces: (slotName: string, activityName: string) => `Replaces "${slotName}" when ${activityName} starts`,
    noActivitiesForHub: "No activities available for this hub.",
    activityInputLabel: "Activity that performs this command",
    devicePowerOnLabel: "When the hub turns this device ON",
    devicePowerOffLabel: "When the hub turns this device OFF",
    devicePowerNothing: "Nothing",
    devicePowerHint: "Runs as part of this device's power sequence in your activities. Synced to the hub.",
    devicePowerPerform: (commandName: string) => `perform ${commandName}`,
    hubEventsTitle: "Hub Events",
    hubEventsSubtitle: "Perform a Home Assistant Action when the hub changes state. These run in Home Assistant only and are never synced to the hub.",
    hubEventPowerOff: "When the hub is switched OFF",
    hubEventRedundantOff: "When OFF is pressed while the hub is already OFF",
    hubEventActivityStart: "When any activity starts",
    hubEventActivityStops: "and when one stops",
    hubEventActivityStopModalTitle: "When any activity stops",
    hubEventDoNothing: "do nothing",
    hubEventPerform: (service: string) => `perform ${service}`,
    hubEventClearTitle: "Reset to do nothing",
    hubEventModalNote: "Choose the Action to perform when this happens. Clear the Action to do nothing.",
    wifiCommandsTabLabel: "Wifi Commands",
    eventsTabLabel: "Events",
    wifiEventsTitle: "Wifi Events",
    wifiEventsSubtitle:
      "Events created from the activity editor. Pressing one on the remote fires its Home Assistant Action here (these also update the Wifi Commands sensor).",
    wifiEventsEmpty: "No Wifi Events yet. Create them from the activity editor's Add dialogs (shortcuts, buttons, and macro steps).",
    // Shared by the WIFI EVENTS and ACTIVITY EVENTS sections: the header
    // count pill and the expander link that reveals unconfigured rows.
    eventsConfiguredPill: (configured: number, total: number) => `${configured} of ${total} configured`,
    eventsShowUnconfigured: (count: number) => `Show ${count} unconfigured…`,
    wifiEventRowPress: (name: string) => `When ${name} is pressed`,
    wifiEventModalTitle: (name: string) => `When ${name} is pressed`,
    wifiEventNeedsSyncBadge: "needs sync",
    wifiEventsRecordNeedsSyncNotice: "The Wifi Events device has changes waiting for a sync. Open Hub → Devices → Wifi Events → Edit and press Sync.",
    // Orphaned-config notice, split around the clickable phrase so locales
    // can place it anywhere in the sentence.
    wifiEventsStaleNoticePrefix:
      "These events are no longer on the hub. Adding one to an activity will redeploy them all, or you can ",
    wifiEventsStaleNoticeLink: "remove this configuration from Home Assistant",
    wifiEventsStaleNoticeSuffix: ".",
    wifiEventsStaleConfirmText: "Remove all Wifi Events and their Actions from Home Assistant?",
    wifiEventsStaleConfirmRemove: "Remove",
    wifiEventsStaleRemoveFailed: "Removing the Wifi Events configuration failed.",
    activityEventsTitle: "Activity Events",
    activityEventsSubtitle:
      "Perform a Home Assistant Action when a specific activity starts or stops. Switching between activities stops the old one and starts the new one.",
    activityEventStarts: (name: string) => `When ${name} starts`,
    activityEventStops: "and when it stops",
    activityEventStartModalTitle: (name: string) => `When ${name} starts`,
    activityEventStopModalTitle: (name: string) => `When ${name} stops`,
    activityEventFallbackName: (id: string) => `Activity ${id}`,
    noActivitiesForEvents: "No activities on this hub yet.",
    matterEventsTitle: "Matter Buttons",
    matterEventsSubtitle:
      "Perform a Home Assistant Action when Home Assistant's Matter integration receives an event from one of this hub's Matter buttons. Each event also updates the Wifi Commands sensor.",
    // Home Assistant's press types for a Matter button, in the order shown.
    matterPressLabels: {
      multi_press_1: "pressed",
      multi_press_2: "pressed twice",
      long_press: "held",
      long_release: "released after a long press",
    } as Record<string, string>,
    matterEventRow: (name: string, events: string) => `${name}: ${events}.`,
    matterEventPress: (press: string, action: string) => `${press}, ${action}`,
    matterEventSeparator: "; ",
    matterEventModalTitle: (name: string, press: string) => `${name}, ${press}`,
    matterDevicePickTitle: "Which Matter device belongs to this hub?",
    matterDevicePickPlaceholder: "Choose…",
    favorite: "Set as favorite",
    physicalButtonAssignment: "Physical button assignment",
    enableLongPress: "Enable long press",
    applyToActivities: "Apply to these activities",
    actionModalNote:
      "Run an Action whenever the command is performed. Configuring an Action is optional; you can create your own automations that trigger from the Wifi Commands sensor.",
    shortPress: "Short press",
    longPress: "Long press",
    selectLongPressAction: "Select long-press action",
    selectTriggeredAction: "Select triggered action",
    action: "Action",
    save: "Save",
    keyLabels: {
      up: "Up",
      down: "Down",
      left: "Left",
      right: "Right",
      ok: "OK",
      back: "Back",
      home: "Home",
      menu: "Menu",
      volup: "Vol +",
      voldn: "Vol -",
      mute: "Mute",
      chup: "Ch +",
      chdn: "Ch -",
      guide: "Guide",
      dvr: "DVR",
      play: "Play",
      exit: "EXIT",
      rew: "Rewind",
      pause: "Pause",
      fwd: "Fast forward",
      red: "Red",
      green: "Green",
      yellow: "Yellow",
      blue: "Blue",
      a: "A",
      b: "B",
      c: "C",
    } as Record<string, string>,
  },
  // How Wifi Command presses reach Home Assistant: the deploy's test press
  // and an X2's MQTT broker.
  wifiDelivery: {
    title: "How button presses reach Home Assistant",
    pathListener: (target: string) => `The hub calls this integration's HTTP listener at ${target}.`,
    pathMqtt: (broker: string) => broker
      ? `The hub publishes to its MQTT broker; Home Assistant listens on ${broker}.`
      : "The hub publishes to its MQTT broker.",
    allowListener: (hubIp: string, port: string) =>
      `Allow TCP from the hub (${hubIp}) to port ${port} on the Home Assistant host; with Docker, publish port ${port}.`,
    allowMqtt: (broker: string) => broker
      ? `The hub must reach the same broker Home Assistant uses (${broker}), and the broker must let it publish.`
      : "The hub must reach the same broker Home Assistant uses, and the broker must let it publish.",
    notDelivered: "The test command did not reach Home Assistant.",
    notSent: "Could not send the test command. Try again.",
    delivered: (seconds: string) => `Test command received (${seconds} s).`,
    testAgain: "Test again",
    testing: "Testing…",
    testFailed: "The test could not run. Try again.",
    networkingGuide: "Networking guide",
    syncedNotDeliveredDock: "Synced, but the test command did not reach Home Assistant.",
    // The delivery pill (Hub editor and Wifi Commands device view) and its dropdown.
    pillLabel: (method: string) => `Delivery method: ${method}`,
    pillAttention: "Button presses need attention.",
    test: "Test",
    notTested: "Not tested yet.",
    notTestedHint: "Test sends one command from the hub and waits for it here.",
    pressReceived: "A button press arrived.",
    notOnHub: "Not on the hub yet.",
    notOnHubHint: "The first Sync puts it there and sends a test command.",
    needsSync: "Sync this device before button presses can reach Home Assistant.",
    brokerHaFix: "Button presses can't arrive until it is. Check the MQTT integration in Home Assistant.",
    onHubTag: "on the hub",
    afterSyncTag: "after Sync",
    switchPending: (next: string, current: string) =>
      `Switches to ${next} on the next Sync. Until then, button presses keep using ${current}.`,
    undo: "Undo",
    mqttNeedsIntegration: "MQTT needs Home Assistant's MQTT integration.",
    firstSyncMethod: "The first Sync uses this method.",
    // The create dialog's MQTT option, checked before anything is written.
    mqttChecking: "Checking the broker link…",
    mqttHaNotConnected: "Home Assistant's MQTT integration isn't connected to a broker, so MQTT can't be used yet.",
    mqttHubNotConnected: "The hub isn't connected to an MQTT broker. Set it up now?",
    setUpNow: "Set it up",
    useHttpInstead: "Use HTTP",
    // The hub's broker (Settings tab line and the setup dialog).
    brokerTitle: "MQTT broker",
    brokerLoading: "Checking the hub's broker connection…",
    brokerConnected: "The hub is connected to an MQTT broker.",
    brokerNotConnected: "The hub is not connected to an MQTT broker.",
    brokerUnknown: "The hub did not report its broker connection.",
    brokerHa: (broker: string) => `Home Assistant's broker: ${broker}.`,
    brokerHaNotConnected: "Home Assistant's MQTT integration is not connected to a broker.",
    brokerSetUp: "Set up",
    brokerChange: "Change",
    brokerDialogTitle: "Connect the hub to an MQTT broker",
    brokerIntro: "The hub publishes button presses to this broker. Enter the broker's IPv4 address, reachable from the hub's network.",
    brokerHostLabel: "Broker address",
    brokerPortLabel: "Port",
    brokerTlsWarning: "Home Assistant's broker uses TLS on this port; the hub may not support it.",
    brokerUseHaLogin: (username: string) => username ? `Use Home Assistant's MQTT credentials (${username})` : "Use Home Assistant's MQTT credentials",
    brokerUseSeparateLogin: "Use separate credentials",
    brokerUsernameLabel: "Username",
    brokerPasswordLabel: "Password",
    brokerLoginNote: "The hub stores these credentials. This integration sends them to the hub without saving an additional copy.",
    brokerReplaceWarning:
      "This replaces any MQTT broker settings saved on the hub, which the Sofabaton app or another MQTT integration may rely on. The current settings cannot be read or restored here.",
    brokerConnect: "Connect",
    brokerConnecting: "Connecting. The hub tries for up to 15 seconds…",
    brokerConnectedResult: "The hub is connected to the broker.",
    brokerFailed: "The hub could not connect. Check the address, port and credentials, and that the hub's network can reach the broker.",
    brokerNoAnswer: "The hub did not respond. Try again.",
    brokerHostRequired: "Enter a valid IPv4 address for the broker.",
    brokerTryAgain: "Try again",
    syncedNotTestedDock: "Synced, but delivery could not be tested.",
    brokerPortInvalid: "Enter a port number from 1 to 65535.",
    brokerUsernameTooLong: "The username is too long for the hub. Use a shorter username or separate credentials.",
    brokerPasswordTooLong: "The password is too long for the hub. Use a shorter password or separate credentials.",
    brokerCredentialsTooLong: "The username and password together are too long for the hub. Use shorter credentials.",
    brokerDone: "Done",
  },
  // The IR pill of an X2 IR device (the Hub editor's device header, the
  // device list rows; the server panel takes the same table) and its
  // dropdown: which emitters send the device's IR.
  irEmitters: {
    pill: "IR",
    pillLabel: "IR emitters",
    pillAttention: "An emitter needs attention.",
    pillPending: "Changes on the next Sync.",
    rowAttention: "An emitter of this device needs attention.",
    title: "Where this device's IR comes from",
    intro: "Pick the emitters that send this device's commands.",
    scope: "This applies to commands sent to this device. Test plays and the Home Assistant Infrared entity always fire from the hub.",
    checking: "Checking the paired remotes and repeaters…",
    readBusy: "The hub is busy, so the paired remotes and repeaters weren't checked.",
    readUnavailable: "The Sofabaton app is connected to the hub, so the paired remotes and repeaters weren't checked.",
    readNoAnswer: "The hub didn't list its paired remotes and repeaters.",
    readFailed: "The paired remotes and repeaters couldn't be checked.",
    readKept: "The rows show the last check.",
    checkAgain: "Check again",
    sendFrom: "Send IR from",
    hub: "Hub",
    hubSub: "Built-in emitter and IR ports 1 and 2",
    hubChoices: "Hub emitters",
    all: "All",
    builtin: "Built-in",
    port1: "Port 1",
    port2: "Port 2",
    port: "Port",
    hubCustom: (mix: "builtin_port1" | "builtin_port2" | "ports") =>
      mix === "ports" ? "Now: IR ports 1 and 2"
        : mix === "builtin_port1" ? "Now: built-in emitter and IR port 1"
          : "Now: built-in emitter and IR port 2",
    hubCustomNote: "Kept as it is until you pick one of the choices.",
    repeaterNumber: (number: number) => `Repeater ${number}`,
    remoteNumber: (number: number) => `Remote ${number}`,
    repeaterChoices: (name: string) => `${name} emitters`,
    online: "online",
    offline: "offline",
    notPaired: "no longer paired",
    remoteOnNote: "The hub passes this device's commands to the remote, which sends them from its own emitter.",
    repeaterOffline: (name: string) => `${name} is offline`,
    repeaterOfflineHint: "Commands sent through it don't reach the device until it's back. Check its power and its distance to the hub.",
    notPairedTitle: (name: string) => `${name} is no longer paired`,
    notPairedHint: "Commands routed to it cannot reach the device. Select another emitter before deselecting this one, or pair it again in the Sofabaton app.",
    remoteOnly: (count: number) => count === 1
      ? "Commands sent to this device fire from the remote only."
      : "Commands sent to this device fire from the remotes only.",
    repeaterOnly: (count: number) => count === 1
      ? "Commands sent to this device fire from the repeater only."
      : "Commands sent to this device fire from the repeaters only.",
    noHub: "Commands sent to this device fire from the picked remotes and repeaters only.",
    noHubHint: "The hub's own emitters stay quiet for it.",
    duplicateHint: "Pick only the emitters you need. Two emitters that both reach the device send each command twice.",
    lastOneHint: "At least one emitter stays picked.",
    undo: "Undo",
  },
  harmony: {
    beta: "Beta",
    filesTitle: "Files you can use",
    sofabatonFile: "Sofabaton backup",
    sofabatonFileHelp: "Activities and devices from a backup you made here.",
    harmonyFile: "Logitech Harmony Hub backup",
    harmonyFileHelp: "Devices with their commands, power sequences and inputs. Activities aren’t imported. Use a harmony-ng stock backup, a Melodious owner bundle or a Harmony DeviceList.json file.",
    privacy: "Home Assistant reads the file, then deletes the uploaded copy. It ignores the Wifi passwords and account keys in it.",
    uploading: "Reading the backup…",
    converting: "Converting for this hub…",
    uploadUnavailable: "Uploading files is not available here.",
    uploadFailed: "The backup could not be read.",
    needIp: "“Find on network” applies a matching address automatically. Or enter the device’s IPv4 address and select “Use address”.",
    manualIp: "Enter the device’s IPv4 address and select “Use address”.",
    pendingIp: "Choose “Use address”, or empty the field to leave this device out.",
    applyFailed: (device: string) => `Couldn’t use this address. Try again, or empty the field to leave ${device} out.`,
    modelFailed: (target: string, previous: string) => `Couldn’t convert this backup for your ${target} hub. You’re still viewing the ${previous} conversion. Retry before continuing.`,
    reasonSpeakerId: "The backup lacks the Sonos speaker identifier needed for this input. Entering an IP address alone won’t restore it.",
    reasonUnknownAction: "Harmony import doesn’t support this network command.",
    findOnNetwork: "Find on network",
    finding: "Looking…",
    foundAt: (ip: string) => `Found at ${ip}.`,
    notFound: "Couldn’t find this device on the network. Enter the device’s IPv4 address and select “Use address”.",
    ipLabel: "IP address",
    useAddress: "Use address",
    invalidIp: "Enter an IPv4 address such as 192.168.1.20.",
    notImported: "Commands not imported",
    power: "Power control",
    powerImported: "Imported",
    powerNotImported: "A required command couldn’t be imported",
    inputs: "Inputs",
    buttons: "Button assignments",
    reasonUnknownProtocol: "Unknown IR format. After restoring, use Learn in the device editor to add these IR commands.",
    reasonBluetooth: "Harmony import skips Bluetooth commands.",
    reasonRadio: "Harmony import skips RF commands.",
    reasonNotIr: "Harmony import doesn’t support this control method.",
    reasonDamaged: "Damaged code in the backup.",
    reasonNoCode: "No code in the backup.",
    reasonOverLimit: "Harmony import supports up to 196 commands per device.",
    reasonNeedsState: "This command requires the speaker’s current state.",
    reasonNoOff: "Network control doesn’t support the Off command for this speaker.",
    reasonCycle: "inputs are selected by cycling through them; set up input selection after restoring",
    reasonNavigated: "selection requires menu navigation; set it up after restoring",
    reasonOther: "This item isn’t supported by Harmony import.",
    copyReport: "Copy diagnostic report",
    reportCopied: "Report copied.",
    fromHarmony: "Restoring only adds devices to the hub. One you imported before is added again.",
    serverPrivacy: "The Sofabaton server reads the file, then deletes the uploaded copy. It ignores the Wifi passwords and account keys in it.",
    empty: "No devices found in this backup. Choose another file.",
    noneSupported: "None of these devices can be imported. Choose another file.",
    setupFirst: "Set up at least one device to continue.",
    noCommands: "No commands will be restored for this device.",
    noPower: "No power commands in the backup",
    inputSkipped: (name: string, reason: string) => `Input skipped: ${name} (${reason})`,
    reasonNoInput: "no command assigned",
    reasonMissingInput: "command missing from backup",
    reasonSkippedInput: "command wasn’t imported",
    reasonSharedInput: "multiple inputs use the same command",
    reasonNoCommands: "No supported commands found.",
    reportPrivacy: "The report includes device makes, models, types and protocol names. It omits your device and command names, command codes and network addresses. Review it before sharing.",
    copyFailed: "Couldn’t copy the report. Select and copy the text below.",
    tooLarge: "The backup exceeds the upload or extraction limit.",
    unsupportedFormat: "Choose a stock hub backup from harmony-ng. Its own JSON format isn’t supported.",
    unrecognized: "This file isn’t a recognized Harmony backup.",
    damagedBackup: "The archive is damaged.",
    invalidJson: "The backup’s JSON data is invalid or incomplete.",
    noDeviceList: "No readable DeviceList.json found in the backup.",
    expired: "This import has expired. Choose the backup file again.",
    modelUnknown: "Wait for the hub to report its model, then try again.",
    convertFailed: "Couldn’t convert the backup for this hub. Try again.",
    discoveryFailed: "Network search failed. Try again or enter the device’s IPv4 address and select “Use address”.",
    accessDenied: "Access denied. Sign in with permission to perform this action.",
    assignment: (button: string, command: string) => `${button} → ${command}`,
    unknownFile: "This file isn’t a Sofabaton or Harmony backup.",
    listSubtitle: (model: string) => `Converted from Harmony for your ${model} hub, without activities.`,
    needsGroup: "Needs an IP address",
    skippedGroup: "Not imported",
    leftOut: "Not included yet.",
    addAddress: "Add address",
    commandsSummary: (imported: number, total: number) =>
      `${imported === total ? "" : `${imported} of `}${total} ${total === 1 ? "command" : "commands"}`,
    inputsSummary: (count: number) => `${count} ${count === 1 ? "input" : "inputs"}`,
    detailsFor: (device: string) => `Details of ${device}`,
    changeAddress: "Change",
    reportTitle: "Something missing?",
  },
} as const;

export type ToolsCardStrings = typeof TOOLS_CARD_STRINGS_EN;

type DeepPartial<T> = {
  [K in keyof T]?: T[K] extends (...args: infer Args) => any
    ? (...args: Args) => string
    : T[K] extends string
      ? string
      : T[K] extends number
        ? number
        : T[K] extends boolean
          ? boolean
    : T[K] extends object
      ? DeepPartial<T[K]>
      : T[K];
};

type DeepTranslation<T> = {
  [K in keyof T]-?: T[K] extends (...args: infer Args) => any
    ? (...args: Args) => string
    : T[K] extends string
      ? string
      : T[K] extends number
        ? number
        : T[K] extends boolean
          ? boolean
          : T[K] extends object
            ? DeepTranslation<T[K]>
            : T[K];
};

export type ToolsCardTranslation = DeepPartial<ToolsCardStrings>;
export type CompleteToolsCardTranslation = DeepTranslation<ToolsCardStrings>;

const TRANSLATIONS: Record<string, ToolsCardTranslation> = {};
let currentLanguage = "en";
let currentStrings: ToolsCardStrings = TOOLS_CARD_STRINGS_EN;

function normalizeToolsCardLanguage(language: unknown): string {
  return String(language || "en").trim().toLowerCase().replaceAll("_", "-");
}

function isPlainObject(value: unknown): value is Record<string, any> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function deepMerge<T>(base: T, overlay: DeepPartial<T> | undefined): T {
  if (!isPlainObject(overlay)) return base;
  const out: any = { ...base };
  for (const [key, value] of Object.entries(overlay)) {
    if (value === undefined) continue;
    if (isPlainObject(value) && isPlainObject((base as any)?.[key])) {
      out[key] = deepMerge((base as any)[key], value);
    } else {
      out[key] = value;
    }
  }
  return out;
}

/** HA language codes served by another catalogue (one table for the loader
 *  and the active-language lookup; CR-F1-13). */
export const TOOLS_CARD_LOCALE_ALIASES: Readonly<Record<string, string>> = {
  "zh": "zh-hans",
  "zh-cn": "zh-hans",
  "zh-sg": "zh-hans",
};

function resolveTranslation(language: string): ToolsCardTranslation | null {
  const raw = String(language || "").toLowerCase().replaceAll("_", "-");
  const lang = TOOLS_CARD_LOCALE_ALIASES[raw] ?? raw;
  if (!lang) return null;
  if (TRANSLATIONS[lang]) return TRANSLATIONS[lang];
  const base = lang.split(/[-_]/)[0];
  return base && TRANSLATIONS[base] ? TRANSLATIONS[base] : null;
}

/** Register or replace a control-panel translation table. */
export function registerToolsCardTranslation(
  language: string,
  translation: ToolsCardTranslation,
) {
  const lang = String(language || "").trim().toLowerCase().replaceAll("_", "-");
  if (!lang) return;
  TRANSLATIONS[lang] = translation;
  // Activate it when the current language resolves to it, aliases included.
  const active = resolveTranslation(currentLanguage);
  if (active === translation) {
    currentStrings = deepMerge(TOOLS_CARD_STRINGS_EN, active);
  }
}

/**
 * Select the Home Assistant language. Returns true when the active language
 * changed so the host card can request a render.
 */
export function setToolsCardLanguage(language: unknown): boolean {
  const lang = normalizeToolsCardLanguage(language);
  if (lang === currentLanguage) return false;
  currentLanguage = lang;
  const translation = resolveTranslation(lang);
  currentStrings = translation
    ? deepMerge(TOOLS_CARD_STRINGS_EN, translation)
    : TOOLS_CARD_STRINGS_EN;
  return true;
}

/** The currently selected locale code, normalized to lowercase. */
export function toolsCardLanguage(): string {
  return currentLanguage;
}

/** True when a translation overlay is registered for this exact or base locale. */
export function hasToolsCardTranslation(language: unknown): boolean {
  return Boolean(resolveTranslation(normalizeToolsCardLanguage(language)));
}

function valueAtPath(path: PropertyKey[]): any {
  let value: any = currentStrings;
  for (const key of path) value = value?.[key as any];
  return value;
}

const proxyCache = new Map<string, any>();

function liveStringsProxy(path: PropertyKey[]): any {
  const cacheKey = path.map(String).join(".");
  const cached = proxyCache.get(cacheKey);
  if (cached) return cached;

  const proxy = new Proxy(() => undefined, {
    get(_target, property) {
      const value = valueAtPath([...path, property]);
      if (typeof value === "function" || isPlainObject(value)) {
        return liveStringsProxy([...path, property]);
      }
      return value;
    },
    apply(_target, _thisArg, args) {
      const value = valueAtPath(path);
      return typeof value === "function" ? value(...args) : undefined;
    },
    ownKeys() {
      const value = valueAtPath(path);
      return isPlainObject(value) ? Reflect.ownKeys(value) : [];
    },
    getOwnPropertyDescriptor(_target, property) {
      const value = valueAtPath(path);
      if (!isPlainObject(value) || !(property in value)) return undefined;
      return { configurable: true, enumerable: true };
    },
  });
  proxyCache.set(cacheKey, proxy);
  return proxy;
}

/**
 * Backwards-compatible live view of the active table. Nested references remain
 * live, so `const S = TOOLS_CARD_STRINGS.backup` also follows locale changes.
 */
export const TOOLS_CARD_STRINGS: ToolsCardStrings = liveStringsProxy([]);

/** Explicit accessor for new code and tests. */
export function toolsStr(): ToolsCardStrings {
  return TOOLS_CARD_STRINGS;
}
