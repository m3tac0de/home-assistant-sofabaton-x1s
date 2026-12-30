// English (en-GB) translation for the Sofabaton Control Panel card.
//
// Deliberately partial: only copy whose spelling differs from the American
// English reference table is overridden. All other keys fall back to that
// American English base.

import type { ToolsCardTranslation } from "../strings";

export const TOOLS_CARD_STRINGS_EN_GB = {
  common: {
    favoriteFallback: (id: number | string) => `Favourite ${id}`,
  },
  settings: {
    hubClickActionDescription:
      "Choose what happens when you click a command, favourite, macro, or button in the Hub tab lists.",
  },
  cache: {
    favoriteFallback: (commandId: number) => `Favourite ${commandId}`,
    favorites: "Favourites",
  },
  backendState: {
    backupFinalizing: "Finalising backup…",
    cacheFinalizing: "Finalising hub cache…",
  },
  hubClick: {
    kindLabels: {
      favorite: "Favourite",
    },
  },
  activities: {
  },
  backup: {
    changeIconAndColor: "Change icon and colour",
    entityColorName: (colorId: number) => ["Grey", "Red", "Navy", "Purple", "Green", "Salmon", "Cyan", "Slate", "Teal", "Sand", "Sky", "Lavender"][colorId - 1] ?? "Grey",
    roleCustomized: (name: string) => `${name} (customised)`,
    customizeButtonsToggle: "Customise individual buttons",
    bindingsNoneConfigured: "None customised",
    renameFavorite: "Rename favourite",
    buttonCatalog: {
      colour: "Colour",
    },
  },
  harmony: {
    unrecognized: "This file isn’t a recognised Harmony backup.",
  },
  wifiCommands: {
    colorGroup: "Colour",
    favorite: "Set as favourite",
    chipFavorite: "Favourite",
    placedFavorite: "Favourite in these activities",
    placedFavoriteAndButton: (press: string) => `Favourite and ${press} in these activities`,
    removeGoesFavorite: (activities: string) => `its favourite in ${activities}`,
    pickFavoriteActivities: "Pick the activities where this is a favourite.",
    upgradeReasonFavorite: (activity: string) => `a favourite in ${activity}`,
    staysFavorite: (name: string) => `“${name}” stays a favourite.`,
    takeoverAlso: (name: string, activities: string) => `"${name}" also loses this button in ${activities}. It stays a favourite.`,
  },
} satisfies ToolsCardTranslation;

export default TOOLS_CARD_STRINGS_EN_GB;
