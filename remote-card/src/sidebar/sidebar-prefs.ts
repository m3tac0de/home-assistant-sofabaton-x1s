// The sidebar remote's display choices (docs/internal/sidebar-options-menu-plan.md):
// which key groups show on the remote, picked in the panel's options menu.
//
// Kept in this browser per hub (keyed by the hub's remote entity, like the dock
// pins), because which keys matter depends on the equipment that hub runs. Only
// the hidden groups are stored, so a group added later starts out shown, and
// with nothing stored the remote shows every key the physical remote has.
// The D-pad / touchpad choice is not here: it is one per browser for every
// hub (sidebar-touchpad.ts).

/** A key group the options menu can hide: A, B and C; DVR and EXIT; the number
 *  pad (the last three are X2 keys); the color row (every model). */
export type ShowKey = "abc" | "dvr_exit" | "numpad" | "colors";

/** In the menu's order, which follows the remote from top to bottom. */
export const SHOW_KEYS: readonly ShowKey[] = ["abc", "dvr_exit", "numpad", "colors"];

export const SHOW_STORAGE_PREFIX = "sofabaton_x1s:sidebar:show:";

function isShowKey(value: unknown): value is ShowKey {
  return typeof value === "string" && (SHOW_KEYS as readonly string[]).includes(value);
}

/** The hidden groups a stored value names, in menu order. Anything unreadable
 *  counts as nothing hidden (storage is the user's to edit or corrupt). */
export function parseHidden(raw: string | null): ShowKey[] {
  if (!raw) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  const hide = (parsed as { hide?: unknown } | null)?.hide;
  if (!Array.isArray(hide)) return [];
  return SHOW_KEYS.filter((key) => hide.some((entry) => isShowKey(entry) && entry === key));
}

/** The stored form, or null when nothing is hidden (the key is removed then). */
export function serializeHidden(hidden: readonly ShowKey[]): string | null {
  const clean = SHOW_KEYS.filter((key) => hidden.includes(key));
  return clean.length ? JSON.stringify({ hide: clean }) : null;
}

/** `hidden` with one group shown or hidden. */
export function withShown(hidden: readonly ShowKey[], key: ShowKey, shown: boolean): ShowKey[] {
  return SHOW_KEYS.filter((k) => (k === key ? !shown : hidden.includes(k)));
}

export function readHidden(entity: string): ShowKey[] {
  if (!entity) return [];
  try {
    return typeof window === "undefined" ? [] : parseHidden(window.localStorage.getItem(`${SHOW_STORAGE_PREFIX}${entity}`));
  } catch {
    return [];
  }
}

export function writeHidden(entity: string, hidden: readonly ShowKey[]): void {
  if (!entity) return;
  try {
    if (typeof window === "undefined") return;
    const key = `${SHOW_STORAGE_PREFIX}${entity}`;
    const value = serializeHidden(hidden);
    if (value) window.localStorage.setItem(key, value);
    else window.localStorage.removeItem(key);
  } catch {
    /* storage unavailable: the choice lasts until the page reloads */
  }
}

/** Whether the wheel has satellites on its orbit (A/B/C, DVR/EXIT, the number
 *  pad toggle; all X2). Decided by the switches, not by what is bound on the
 *  current page, so the wheel's landscape box does not change size between
 *  activities. */
export function orbitShown(isX2: boolean, hidden: readonly ShowKey[]): boolean {
  return isX2 && (["abc", "dvr_exit", "numpad"] as const).some((key) => !hidden.includes(key));
}
