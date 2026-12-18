// Localizable user-facing strings for the Sofabaton Virtual Remote card.
//
// English is the complete reference table. Translations are deep-partial
// overlays: any key a language does not provide falls back to English, so
// partial translations are safe to ship.
//
// To contribute a language, add an entry to TRANSLATIONS keyed by the
// two-letter Home Assistant language code (e.g. "de", "nl", "fr") that
// mirrors the shape of REMOTE_CARD_STRINGS_EN.
//
// Deliberately NOT translated (do not add keys for these):
// - printed key legends (EXIT, DVR, A/B/C); key-name entries retain them
// - hub-supplied names (activities, devices, commands, favorites, macros)
// - generated YAML keys and MQTT discovery payloads/identifiers
// - documentation URLs
// - stored config values (e.g. default wifi command names)

export const REMOTE_CARD_STRINGS_EN = {
  card: {
    selectEntityError: "Select a Sofabaton remote entity",
    remoteUnavailable:
      "Remote is unavailable (possibly because the Sofabaton app is connected).",
    noActivitiesWarning: "No activities found in remote attributes.",
    noMacros: "No macros available",
    noFavorites: "No favorites available",
    noCommands: "No commands available",
    macrosTab: "Macros",
    favoritesTab: "Favorites",
    commandsTab: "Commands",
    powerButton: "Toggle power",
    activitySelectLabel: "Activity",
    deviceSelectLabel: "Device",
    selectDevice: "Select device",
    allDevicesLayout: "Default device layout",
    filterCommands: "Filter commands",
    switchToDeviceMode: "Switch to device mode",
    switchToActivityMode: "Switch to activity mode",
    deviceKeymapMissing:
      "This device's commands are not cached yet. Refresh this device in the Hub tab of the Sofabaton Control Panel, then reload the dashboard.",
    deviceKeymapMissingServer:
      "This device is not in the hub's catalog. Refresh the hub in the Sofabaton control panel, then reload this page.",
    deviceKeymapError: "Could not load this device's commands.",
    serverReadFailed: "Could not load hub data from the server. Check the connection and try again.",
    controlRefused: "The command could not be completed. Try again.",
    poweredOff: "Powered Off",
    defaultLayout: "Default activity layout",
    activityFallback: (id: number | string) => `Activity ${id}`,
    deviceFallback: (id: number | string) => `Device ${id}`,
    pickerName: "Sofabaton Virtual Remote",
    pickerDescription:
      "A configurable remote for the Sofabaton X1, X1S and X2 integration.",
  },
  // The sidebar remote (docs/internal/sidebar-remote-plan.md): the panel
  // chrome and the sheet titles. Key names reuse `keys`, drawer names and
  // the powered-off label reuse `card`.
  sidebar: {
    title: "Virtual Remote",
    controlPanel: "Control Panel",
    hubMenu: "Choose a hub",
    back: "Back",
    hubReachable: "Reachable",
    linkMissing: (name: string) => `The linked hub couldn’t be found. Showing ${name}.`,
    hubUnreachable: "Unreachable",
    noHubs: "No Sofabaton hub is set up yet.",
    hubUnavailable: "Hub unavailable",
    remoteUnavailable: "The remote for this hub is unavailable.",
    controlPanelLoadFailed: "Could not load the Control Panel. Reload the page to try again.",
    activities: "Activities",
    devices: "Devices",
    allOff: "All off",
    off: "Off",
    modeToggle: "Switch between activities and devices",
    numberPad: "Number pad",
    touchpad: "Touchpad",
    touchpadKeyboard: "Use the arrow keys to move and Enter for OK",
    touchpadHelp: "Touchpad: swipe to move, tap for OK",
    options: "Remote options",
    navigation: "Navigation",
    directionPad: "Direction pad",
    showOnRemote: "Show on the remote",
    abcButtons: "A, B and C buttons",
    dvrExitButtons: "DVR and EXIT buttons",
    colorButtons: "Color buttons",
    pullHandle: "Open favorites and macros",
    pullHandleCommands: "Open commands",
    close: "Close",
    pinToDock: (name: string) => `Pin ${name} to the dock`,
    pinnedToDock: (name: string) => `${name}, pinned to the dock`,
    dockShortcut: "Dock shortcut",
    dockSwap: "Swap sides",
    dockOnLeft: "On the left",
    dockOnRight: "On the right",
    unpin: "Unpin",
    dockFull: "The dock is full",
    dockIcon: "Icon",
    starting: "Starting",
    poweringOff: "Powering off",
    working: "Working",
    appConnected: "The Sofabaton app is connected",
    operations: {
      backup_restore: "Restoring backup",
      cache_refresh: "Refreshing hub cache",
      entity_sync: "Syncing with hub",
      backup_export: "Creating backup",
      wifi_deploy: "Syncing Wifi Commands",
    } as Record<string, string>,
  },
  assist: {
    label: "Key capture",
    waiting: "Waiting for keypress",
    exitEditMode: "Exit Edit mode to begin",
    captured: (label: string) => `Captured: ${label}`,
    notCaptured: "Not captured.",
    working: "Working…",
    triggersReady: "Triggers ready for use",
    createTriggers: "Create MQTT Discovery triggers",
    startCapturing: "Start capturing commands",
    deviceDetectedTitle: "Sofabaton MQTT device detected.",
    close: "Close",
    alsoActivityTriggers: "Also create triggers for Activity changes.",
    seeDocs: "See documentation for this feature.",
    dontShowAgain: "Don't show this again for this device during this session.",
    detectedDevice: (name: string) => `Detected MQTT device: ${name}.`,
    lastCommand: (name: string) => `Last command: ${name}.`,
    existingTriggers: "Existing MQTT automation triggers were found.",
    noMqttCommands: "No MQTT commands discovered yet",
    deviceFallback: (id: number | string) => `Device ${id}`,
    unknownDevice: "Unknown device",
    commandFallback: (id: number | string) => `Command ${id}`,
    createdTriggers: (count: number, deviceLabel: string) =>
      `Created ${count} MQTT Discovery triggers for ${deviceLabel}`,
    createdActivityTriggers: (count: number) =>
      `Created ${count} activity triggers for X2 → Activities`,
    plusActivityTriggers: (count: number) =>
      ` plus ${count} activity triggers`,
    allTriggersExist: (deviceLabel: string) =>
      `All MQTT Discovery triggers already exist for ${deviceLabel}`,
    buttonFallback: "Button",
    activityFallbackLabel: "Activity",
    unknown: "Unknown",
    automationAssistName: "Automation Assist",
    notification: {
      title: "🛠️ Automation Assist",
      eventButton: (label: string) => `Button: ${label}`,
      eventCommand: (label: string) => `Command: ${label}`,
      eventActivity: (label: string) => `Activity Change: ${label}`,
      eventOther: (label: string) => `Event: ${label}`,
      header: (activityName: string, eventLabel: string) =>
        `**Activity: ${activityName} | ${eventLabel}**`,
      headerDevice: (deviceName: string, eventLabel: string) =>
        `**Device: ${deviceName} | ${eventLabel}**`,
      lovelaceHeading: "📋 **Lovelace button code**",
      lovelaceCopy: "*Copy this to your dashboard YAML:*",
      serviceHeading: "⚙️ **Service call (automation)**",
      serviceCopy: "*Use this in your scripts or automations:*",
    },
  },
  editor: {
    fieldLabels: {
      entity: "Select a Sofabaton remote entity",
      theme: "Apply a theme to the card",
      use_background_override: "Customize background color",
      background_override: "Select background color",
      max_width: "Maximum card width (px)",
      key_style: "Button style",
    } as Record<string, string>,
    generalOptionsTitle: "General options",
    keyCapture: "Key capture",
    keyCaptureDescription:
      "Send button presses to the hub: capture them to generate ready-to-use YAML for dashboard buttons and automations.",
    keyCaptureLearnMore: "Learn more about Key capture",
    keyCaptureDocsAria: "Key capture documentation",
    stylingOptions: "Styling options",
    keyStyleFlat: "Flat (matches the card background)",
    keyStyleTinted: "Tinted (buttons stand out from the background)",
    keyStyleElevated: "Elevated (tinted with a shadow)",
    keyStyleGlossy: "Glossy (shiny, curved buttons)",
    tintedPanels: "Tinted panels",
    tintedPanelsDescription:
      "Show a tinted background behind each group of buttons.",
    layoutOptions: "Layout options",
    layoutSelectLabel: "Layout",
    defaultLayoutOption: "Default activity layout",
    allDevicesOption: "Default device layout",
    commands: "Commands",
    power: "Power button",
    modeToggle: "Mode switch",
    deviceModeDescription:
      "Control one device configured on the hub, using that device's button assignments and complete command list.",
    longPress: "Enable hold-to-repeat",
    longPressDescription:
      "Hold a selected button to send its command repeatedly, as on the physical remote.",
    longPressButtons: "Buttons",
    enableDeviceMode: "Enable device mode",
    initialView: "Initial view",
    initialViewHelper: "What the card shows when it loads",
    openOnCurrentActivity: "Current activity",
    macrosFavoritesAsRows: "Macros/Favorites as rows",
    commandsAsRows: "Commands as rows",
    favoriteDeviceNames: "Show device names",
    rowOptions: (groupLabel: string) => `${groupLabel} options`,
    visibleRows: "Visible rows",
    moveGroupUp: (groupLabel: string) => `Move ${groupLabel} up`,
    moveGroupDown: (groupLabel: string) => `Move ${groupLabel} down`,
    fewerVisibleRows: "Fewer visible rows",
    moreVisibleRows: "More visible rows",
    reorderGroupHandle: (groupLabel: string) => `Reorder ${groupLabel} (arrow keys)`,
    macros: "Macros",
    favorites: "Favorites",
    volume: "Volume",
    channel: "Channel",
    mediaControls: "Playback",
    dvr: "DVR",
    numpad: "Number pad",
    touchpad: "Touchpad",
    resetDefaultLayout: "Reset layout",
    shortcutSlotLeft: "Left shortcut",
    shortcutSlotMiddle: "Middle shortcut",
    shortcutSlotRight: "Right shortcut",
    shortcutIcon: "Icon",
    shortcutCommand: "Command",
    shortcutReset: "Reset",
    shortcutCommandMissing: (id: number | string) => `Command ${id} (missing)`,
    shortcutsCommandsLoading: "Loading commands…",
    shortcutsCommandsUnavailable:
      "This device's commands are not cached yet. Refresh this device in the Hub tab of the Sofabaton Control Panel, then reload the dashboard.",
    shortcutsCommandsError:
      "Could not load this device's commands. Reload the dashboard and try again.",
    noteDefaultLayout: "Used for activities without their own layout",
    noteDeviceDefaultLayout: "Used for devices without their own layout",
    noteCustomActivityLayout: "Using custom activity layout",
    noteCustomDeviceLayout: "Using custom device layout",
    noteUsingActivityDefault: "Using default activity layout",
    noteUsingDeviceDefault: "Using default device layout",
  },
  groups: {
    activity: "Activity/device",
    macro_favorites: "Macros/Favorites",
    macros_row: "Macros row",
    favorites_row: "Favorites row",
    dpad: "Direction pad",
    nav: "Back/Home/Menu",
    mid: "Volume/Channel",
    media: "Playback",
    colors: "Color buttons",
    abc: "A/B/C",
    shortcuts: "Shortcuts",
  } as Record<string, string>,
  keys: {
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
    // X2 on-screen keypad; digits and dash stay untranslated like A/B/C.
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
    numdash: "-",
    numenter: "Enter",
  } as Record<string, string>,
};

export type RemoteCardStrings = typeof REMOTE_CARD_STRINGS_EN;

type DeepPartial<T> = {
  [K in keyof T]?: T[K] extends (...args: any[]) => any
    ? T[K]
    : T[K] extends object
      ? DeepPartial<T[K]>
      : T[K];
};

export type RemoteCardTranslation = DeepPartial<RemoteCardStrings>;

// Community translations register here, keyed by HA language code.
// Regional variants fall back to the base language ("de-CH" -> "de").
const TRANSLATIONS: Record<string, RemoteCardTranslation> = {};

/**
 * Register (or replace) a translation table for a language code. Translation
 * modules call this at import time; if the language is currently active the
 * merged table is refreshed immediately.
 */
export function registerRemoteCardTranslation(
  language: string,
  translation: RemoteCardTranslation,
) {
  const lang = String(language || "").toLowerCase();
  if (!lang) return;
  TRANSLATIONS[lang] = translation;
  if (currentLanguage === lang || currentLanguage.split(/[-_]/)[0] === lang) {
    const active = resolveTranslation(currentLanguage);
    currentStrings = active
      ? deepMerge(REMOTE_CARD_STRINGS_EN, active)
      : REMOTE_CARD_STRINGS_EN;
  }
}

function isPlainObject(value: unknown): value is Record<string, any> {
  return (
    typeof value === "object" && value !== null && !Array.isArray(value)
  );
}

function deepMerge<T>(base: T, overlay: DeepPartial<T> | undefined): T {
  if (!isPlainObject(overlay)) return base;
  const out: any = Array.isArray(base) ? [...(base as any)] : { ...base };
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

/**
 * Browser and HA language codes served by another catalogue. Browsers
 * report Simplified Chinese as zh-CN (or zh-SG, or bare zh), while the
 * catalogue is zh-hans; the web remote and the embed read navigator.language
 * (CR-X7-3). The tools card keeps the same table (TOOLS_CARD_LOCALE_ALIASES);
 * a test holds the two equal. zh-TW / zh-Hant stay on English.
 */
export const REMOTE_CARD_LOCALE_ALIASES: Readonly<Record<string, string>> = {
  "zh": "zh-hans",
  "zh-cn": "zh-hans",
  "zh-sg": "zh-hans",
};

function resolveTranslation(language: string): RemoteCardTranslation | null {
  const raw = String(language || "").toLowerCase().replaceAll("_", "-");
  const lang = REMOTE_CARD_LOCALE_ALIASES[raw] ?? (raw.startsWith("zh-hans-") ? "zh-hans" : raw);
  if (!lang) return null;
  if (TRANSLATIONS[lang]) return TRANSLATIONS[lang];
  const base = lang.split(/[-_]/)[0];
  if (base && TRANSLATIONS[base]) return TRANSLATIONS[base];
  return null;
}

let currentLanguage = "en";
let currentStrings: RemoteCardStrings = REMOTE_CARD_STRINGS_EN;

/**
 * Switch the active language. Called from the card's `set hass()` with
 * `hass.locale.language`. Unknown languages fall back to English.
 */
export function setRemoteCardLanguage(language: unknown) {
  const lang = String(language || "en").toLowerCase();
  if (lang === currentLanguage) return false;
  currentLanguage = lang;
  const translation = resolveTranslation(lang);
  currentStrings = translation
    ? deepMerge(REMOTE_CARD_STRINGS_EN, translation)
    : REMOTE_CARD_STRINGS_EN;
  return true;
}

/** Normalized Home Assistant language currently used by the card. */
export function remoteCardLanguage(): string {
  return currentLanguage;
}

/** Writing direction for the active language, including future RTL overlays. */
export function remoteCardDirection(): "ltr" | "rtl" {
  const base = currentLanguage.split(/[-_]/)[0];
  return ["ar", "fa", "he", "ps", "ur"].includes(base) ? "rtl" : "ltr";
}

/** The active string table (English merged with the active translation). */
export function str(): RemoteCardStrings {
  return currentStrings;
}

/**
 * True when `label` is the localized (or English) powered-off label.
 * State values coming from the hub/HA stay English, so callers must also
 * keep checking their protocol-level constants.
 */
export function isLocalizedPoweredOffLabel(label: unknown) {
  const s = String(label || "").trim().toLowerCase();
  if (!s) return false;
  if (s === REMOTE_CARD_STRINGS_EN.card.poweredOff.toLowerCase()) return true;
  return s === currentStrings.card.poweredOff.toLowerCase();
}

// Translation modules live in ./remote-card-translations/ and register
// themselves on import. They are imported via remote-card-translations/index.ts
// from the bundle entry (remote-card.ts) — NOT from this file, which would be
// a circular import. See docs/translations.md.
