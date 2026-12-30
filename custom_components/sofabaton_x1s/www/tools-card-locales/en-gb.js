// custom_components/sofabaton_x1s/www/src/control-panel-translations/en-gb.ts
var TOOLS_CARD_STRINGS_EN_GB = {
  common: {
    favoriteFallback: (id) => `Favourite ${id}`
  },
  settings: {
    hubClickActionDescription: "Choose what happens when you click a command, favourite, macro, or button in the Hub tab lists."
  },
  cache: {
    favoriteFallback: (commandId) => `Favourite ${commandId}`,
    favorites: "Favourites"
  },
  backendState: {
    backupFinalizing: "Finalising backup\u2026",
    cacheFinalizing: "Finalising hub cache\u2026"
  },
  hubClick: {
    kindLabels: {
      favorite: "Favourite"
    }
  },
  activities: {},
  backup: {
    changeIconAndColor: "Change icon and colour",
    entityColorName: (colorId) => ["Grey", "Red", "Navy", "Purple", "Green", "Salmon", "Cyan", "Slate", "Teal", "Sand", "Sky", "Lavender"][colorId - 1] ?? "Grey",
    roleCustomized: (name) => `${name} (customised)`,
    customizeButtonsToggle: "Customise individual buttons",
    bindingsNoneConfigured: "None customised",
    renameFavorite: "Rename favourite",
    buttonCatalog: {
      colour: "Colour"
    }
  },
  harmony: {
    unrecognized: "This file isn\u2019t a recognised Harmony backup."
  },
  wifiCommands: {
    colorGroup: "Colour",
    favorite: "Set as favourite",
    chipFavorite: "Favourite",
    placedFavorite: "Favourite in these activities",
    placedFavoriteAndButton: (press) => `Favourite and ${press} in these activities`,
    removeGoesFavorite: (activities) => `its favourite in ${activities}`,
    pickFavoriteActivities: "Pick the activities where this is a favourite.",
    upgradeReasonFavorite: (activity) => `a favourite in ${activity}`,
    staysFavorite: (name) => `\u201C${name}\u201D stays a favourite.`,
    takeoverAlso: (name, activities) => `"${name}" also loses this button in ${activities}. It stays a favourite.`
  }
};
var en_gb_default = TOOLS_CARD_STRINGS_EN_GB;
export {
  TOOLS_CARD_STRINGS_EN_GB,
  en_gb_default as default
};
