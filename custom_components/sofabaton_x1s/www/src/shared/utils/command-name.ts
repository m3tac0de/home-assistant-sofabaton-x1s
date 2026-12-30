// A name for a command, from what its Action does: "Next Living room scene"
// says more on a remote than the button or press it sits on.

import { TOOLS_CARD_STRINGS } from "../../strings";
import type { ActionDescription } from "./action-description";
import { ENTITY_NAME_MAX } from "../hub-names";

/** Actions that are what they act on: a scene's name says it all. */
const NAMED_BY_TARGET = new Set(["scene.turn_on", "script.turn_on", "automation.trigger", "button.press", "input_button.press"]);

/** What an Action picks from a list says more than that it picks. */
const PICKED_FIELD: Record<string, string> = { select_option: "option", select_source: "source" };

function pickedValue(action: unknown, id: string): string {
  const record = (action && typeof action === "object" ? action : {}) as Record<string, unknown>;
  const data = (record.data || record.service_data || {}) as Record<string, unknown>;
  const value = data[PICKED_FIELD[id] ?? ""];
  return typeof value === "string" && !/\{[{%]/.test(value) ? value : "";
}

function targetPhrase(service: string, id: string, target: string): string {
  const strings = TOOLS_CARD_STRINGS.wifiCommands;
  if (NAMED_BY_TARGET.has(service)) return target;
  switch (id) {
    case "toggle": return strings.nameToggle(target);
    case "turn_on": return strings.nameOn(target);
    case "turn_off": return strings.nameOff(target);
    case "select_next": return strings.nameNext(target);
    case "select_previous": return strings.namePrevious(target);
    case "open_cover":
    case "open_valve": return strings.nameOpen(target);
    case "close_cover":
    case "close_valve": return strings.nameClose(target);
    default: return "";
  }
}

/** Names for a command that runs `action`, the best one first. */
function candidates(action: unknown, description: ActionDescription): string[] {
  const id = description.service.slice(description.service.indexOf(".") + 1);
  const [target] = description.targets;
  const single = description.targets.length === 1 && !target.missing && target.name !== "all" && !/\{[{%]/.test(target.name);
  return [pickedValue(action, id), single ? targetPhrase(description.service, id, target.name) : "", description.name];
}

/** The best name for a command that runs `action`, or "" when there is none:
 *  no Action, or no name that the hub can hold in full (`storable`) and that
 *  no other command has (`taken`). */
export function suggestCommandName(
  action: unknown,
  description: ActionDescription | null,
  options: { storable: (name: string) => string; taken: string[] },
): string {
  if (!description) return "";
  const taken = new Set(options.taken.map((name) => name.trim().toLowerCase()));
  for (const candidate of candidates(action, description)) {
    // Some custom integrations put an emoji in an Action's name.
    const name = candidate.replace(/[\p{Extended_Pictographic}\u200d\ufe0f]/gu, "").replace(/\s+/g, " ").trim();
    if (name && name.length <= ENTITY_NAME_MAX && options.storable(name) === name && !taken.has(name.toLowerCase())) return name;
  }
  return "";
}

/** Two Actions that do the same to the same things, whatever their settings
 *  (a long press that dims in bigger steps). */
export function sameAction(a: ActionDescription | null, b: ActionDescription | null): boolean {
  return Boolean(a && b) && a!.service === b!.service
    && a!.targets.map((target) => target.name).join("|") === b!.targets.map((target) => target.name).join("|");
}
