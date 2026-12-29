// A configured Home Assistant Action in the words Home Assistant itself uses:
// the Action's own (translated) name and the names of what it acts on.

import { TOOLS_CARD_STRINGS } from "../../strings";
import type { HassLike, HassLocalize } from "../ha-context";

export interface ActionTarget {
  /** The name to show: an entity's friendly name, or the id when Home
   *  Assistant no longer knows it. Empty for a device, area or floor that is
   *  gone: its id says nothing to a person. */
  name: string;
  missing: boolean;
}

export interface ActionDescription {
  /** "light.toggle" */
  service: string;
  name: string;
  icon: string;
  targets: ActionTarget[];
}

const DOMAIN_ICONS: Record<string, string> = {
  automation: "mdi:robot-outline",
  button: "mdi:gesture-tap-button",
  climate: "mdi:thermostat",
  cover: "mdi:window-shutter",
  fan: "mdi:fan",
  homeassistant: "mdi:home-assistant",
  humidifier: "mdi:air-humidifier",
  input_boolean: "mdi:toggle-switch-outline",
  input_button: "mdi:gesture-tap-button",
  input_number: "mdi:ray-vertex",
  input_select: "mdi:format-list-bulleted",
  lawn_mower: "mdi:robot-mower-outline",
  light: "mdi:lightbulb-outline",
  lock: "mdi:lock-outline",
  media_player: "mdi:speaker",
  mqtt: "mdi:access-point-network",
  notify: "mdi:bell-outline",
  number: "mdi:ray-vertex",
  remote: "mdi:remote",
  rest_command: "mdi:swap-horizontal",
  scene: "mdi:palette-outline",
  script: "mdi:script-text-outline",
  select: "mdi:format-list-bulleted",
  siren: "mdi:bullhorn-outline",
  switch: "mdi:toggle-switch-outline",
  tts: "mdi:speaker-message",
  vacuum: "mdi:robot-vacuum",
  valve: "mdi:pipe-valve",
  water_heater: "mdi:water-boiler",
};
const FALLBACK_ICON = "mdi:play-circle-outline";

const isTemplate = (text: string) => text.includes("{{") || text.includes("{%");

function idList(value: unknown): string[] {
  if (Array.isArray(value)) return value.flatMap(idList);
  if (typeof value !== "string") return [];
  // Home Assistant also takes "light.a, light.b"; a template stays whole.
  const parts = isTemplate(value) ? [value] : value.split(",");
  return parts.map((part) => part.trim()).filter((part) => part && part !== "none");
}

const readable = (id: string) => {
  const text = id.replace(/_/g, " ").trim();
  return text.charAt(0).toUpperCase() + text.slice(1);
};

function actionTargets(action: Record<string, unknown>, hass: HassLike | null | undefined): ActionTarget[] {
  const target = (action.target && typeof action.target === "object" ? action.target : {}) as Record<string, unknown>;
  const data = (action.data || action.service_data || {}) as Record<string, unknown>;
  // The target selector's value first; older Actions carry their ids beside it.
  const ids = (key: string) => [...new Set([target[key], action[key], data[key]].flatMap(idList))];
  const named = (id: string, name: string | null | undefined, known: boolean): ActionTarget =>
    name ? { name, missing: false } : isTemplate(id) ? { name: id, missing: false } : { name: "", missing: known };

  const states = hass?.states;
  const entities = ids("entity_id").map((id): ActionTarget => {
    if (isTemplate(id) || id === "all") return { name: id, missing: false };
    const registered = hass?.entities?.[id];
    const name = String(states?.[id]?.attributes?.friendly_name || registered?.name || "").trim();
    return { name: name || id, missing: Boolean(states) && !states?.[id] && !registered };
  });
  const devices = ids("device_id").map((id) => {
    const device = hass?.devices?.[id];
    return named(id, device?.name_by_user || device?.name || (device ? id : ""), Boolean(hass?.devices));
  });
  const areas = ids("area_id").map((id) => named(id, hass?.areas?.[id]?.name, Boolean(hass?.areas)));
  const floors = ids("floor_id").map((id) => named(id, hass?.floors?.[id]?.name, Boolean(hass?.floors)));
  // Home Assistant's frontend keeps no label list on `hass`; a label's id is its name in lower case.
  const labels = ids("label_id").map((id): ActionTarget => ({ name: readable(id), missing: false }));
  return [...entities, ...devices, ...areas, ...floors, ...labels].filter((item) => item.name || item.missing);
}

/** What a stored Action does, or null when none is configured. `localize` is
 *  what `hass.loadBackendTranslation("services")` returned; until it is there
 *  the Action's id reads as words. */
export function describeAction(
  action: unknown,
  hass: HassLike | null | undefined,
  localize?: HassLocalize | null,
): ActionDescription | null {
  if (!action || typeof action !== "object") return null;
  const record = action as Record<string, unknown>;
  const service = String(record.perform_action || record.service || "").trim();
  if (!service) return null;
  const at = service.indexOf(".");
  const domain = at < 0 ? "" : service.slice(0, at);
  const id = service.slice(at + 1);
  const key = `component.${domain}.services.${id}.name`;
  const name = (domain && (localize?.(key) || hass?.localize?.(key)))
    // A script has no translation: it goes by the name its owner gave it.
    || hass?.services?.[domain]?.[id]?.name
    || (domain === "script" ? hass?.states?.[service]?.attributes?.friendly_name : "")
    || readable(id);
  return {
    service,
    name: String(name).trim() || service,
    icon: DOMAIN_ICONS[domain] ?? FALLBACK_ICON,
    targets: actionTargets(record, hass),
  };
}

/** An Action in one line: its name and what it acts on. A target Home
 *  Assistant no longer has comes first, since that is what needs a look. */
export function actionSummary(action: ActionDescription | null): { text: string; missing: boolean } {
  const strings = TOOLS_CARD_STRINGS.wifiCommands;
  if (!action) return { text: strings.sensorOnly, missing: false };
  const shown = action.targets.find((target) => target.missing) ?? action.targets[0];
  if (!shown) return { text: action.name, missing: false };
  const target = shown.missing ? strings.targetNotFound(shown.name) : shown.name;
  const more = action.targets.length - 1;
  return { text: `${action.name} · ${target}${more > 0 ? ` +${more}` : ""}`, missing: shown.missing };
}
