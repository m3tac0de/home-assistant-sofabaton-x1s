// Pure helpers for the Harmony import panel (plan H5): answers from the
// user's drafts, reason labels and summary counts. Kept free of Lit so the
// HA card and the server panel share them and tests can call them directly.

import type {
  HarmonyAccount,
  HarmonyAnswer,
  HarmonyCommandReport,
  HarmonyDeviceReport,
} from "../shared/ha-context";
import { TOOLS_CARD_STRINGS } from "../strings";

/** What the user typed or picked for one need or offer. */
export interface HarmonyDraft {
  ip: string;
  port: string;
  /** Offers only: the user chose network control over IR. */
  enabled: boolean;
}

export function emptyDraft(ip = "", port = ""): HarmonyDraft {
  return { ip, port, enabled: false };
}

export function isIpv4(value: string): boolean {
  const parts = String(value || "").trim().split(".");
  return parts.length === 4 && parts.every((part) => /^\d{1,3}$/.test(part) && Number(part) <= 255);
}

/** Template offers (``http:<harmony id>``) and Hue pairings (``hue:<udn>``) by
 *  their id; every other id is a device's address need. */
export function isOfferId(id: string): boolean {
  return id.startsWith("http:");
}

export function isHueId(id: string): boolean {
  return id.startsWith("hue:");
}

/** The answers to send: a valid address per address need, and per offer the user
 *  switched on (with its port). A Hue bridge's key comes from pairing on the
 *  backend, so its draft is never sent. Kinds come from the id, so an answered
 *  need or offer keeps its answer after it leaves the account's lists. */
export function answersFromDrafts(drafts: Readonly<Record<string, HarmonyDraft>>): Record<string, HarmonyAnswer> {
  const answers: Record<string, HarmonyAnswer> = {};
  for (const [id, draft] of Object.entries(drafts)) {
    if (isHueId(id) || (isOfferId(id) && !draft.enabled) || !isIpv4(draft.ip)) continue;
    const port = Number(draft.port);
    answers[id] = {
      ip: draft.ip.trim(),
      ...(isOfferId(id) && Number.isInteger(port) && port > 0 && port < 65536 ? { port } : {}),
    };
  }
  return answers;
}

/** The user-facing reason a command, input or device was not imported. */
export function reasonText(outcome: string): string {
  const S = TOOLS_CARD_STRINGS.harmony;
  switch (outcome) {
    case "unrenderable:unknown_protocol":
      return S.reasonUnknownProtocol;
    case "drop:bluetooth":
    case "bluetooth_only":
      return S.reasonBluetooth;
    case "drop:rf":
      return S.reasonRadio;
    case "drop:unsupported_transport":
    case "unsupported_transport":
      return S.reasonNotIr;
    case "malformed:keycode":
    case "malformed:raw":
      return S.reasonDamaged;
    case "skip:no_code":
      return S.reasonNoCode;
    case "over_limit":
      return S.reasonOverLimit;
    case "skip:not_in_template":
      return S.reasonNotInTemplate;
    case "skip:needs_state":
      return S.reasonNeedsState;
    case "skip:no_off":
      return S.reasonNoOff;
    case "skip:cycle":
      return S.reasonCycle;
    case "skip:navigated":
      return S.reasonNavigated;
    default:
      return S.reasonOther;
  }
}

/** Commands that were not imported, grouped by their reason, in first-seen order. */
export function notImportedGroups(commands: readonly HarmonyCommandReport[] | undefined): Array<{ reason: string; names: string[] }> {
  const groups = new Map<string, string[]>();
  for (const command of commands ?? []) {
    if (command.outcome === "imported") continue;
    const reason = reasonText(command.outcome);
    groups.set(reason, [...(groups.get(reason) ?? []), command.harmony_name]);
  }
  return [...groups].map(([reason, names]) => ({ reason, names }));
}

/** Imported and total Harmony commands of a device. A command that became two
 *  (a mute and its unmute) is reported twice in a row and counts once. */
export function commandCounts(device: HarmonyDeviceReport): { imported: number; total: number } {
  let imported = 0;
  let total = 0;
  let previous: HarmonyCommandReport | null = null;
  for (const command of device.commands ?? []) {
    const extra = previous !== null && command.outcome === "imported" && previous.outcome === "imported"
      && previous.harmony_name === command.harmony_name;
    if (!extra) {
      total += 1;
      if (command.outcome === "imported") imported += 1;
    }
    previous = command;
  }
  return { imported, total };
}

export function summaryCounts(account: HarmonyAccount): { ready: number; needs: number; offers: number; skipped: number } {
  return {
    ready: account.summary.devices_imported,
    needs: account.summary.devices_needing_answers,
    offers: account.offers.length,
    skipped: account.summary.devices_skipped,
  };
}

/** Hub-side error code of a failed call (Home Assistant's WebSocket errors carry ``code``). */
export function errorCode(error: unknown): string {
  return error && typeof error === "object" && "code" in error ? String((error as { code: unknown }).code) : "";
}

/** Names as one comma-separated line. */
export function joinList(items: readonly string[]): string {
  return items.join(", ");
}
