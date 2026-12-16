// Pure helpers for the Harmony import panel (plan H5): answers from the
// user's drafts, reason labels and summary counts. Kept free of Lit so the
// HA card and the server panel share them and tests can call them directly.

import type {
  HarmonyAccount,
  HarmonyAnswer,
  HarmonyCommandReport,
  HarmonyConvertResponse,
  HarmonyDeviceReport,
  HarmonyImportBackend,
  HarmonyNeed,
  HarmonyOffer,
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

/** What a host's restore picker takes over from the import. */
export interface HarmonyBundleDetail {
  bundle: HarmonyConvertResponse["bundle"];
  filename: string;
  account: HarmonyAccount;
}

export type HarmonyStep = "choose" | "working" | "review";

/** The accepted files for the file picker. */
export const HARMONY_ACCEPT = ".tar,.tgz,.gz,.json,application/json,application/x-tar,application/gzip";

function message(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

/**
 * The Harmony import's behaviour, without a template: the HA card's element and
 * the server panel's view each render it in their own markup (L-A20) and call
 * these actions. ``onChange`` asks the host to re-render.
 */
export class HarmonyImportController {
  backend: HarmonyImportBackend | null = null;
  step: HarmonyStep = "choose";
  working = "";
  session: string | null = null;
  filename = "";
  result: HarmonyConvertResponse | null = null;
  drafts: Record<string, HarmonyDraft> = {};
  busy: Record<string, boolean> = {};
  notes: Record<string, string> = {};
  candidates: Record<string, Array<{ ip: string; server: string }>> = {};
  error: string | null = null;
  copied = false;
  converting = false;

  constructor(private readonly onChange: () => void = () => undefined) {}

  private changed() {
    this.onChange();
  }

  reset() {
    this.session = null;
    this.result = null;
    this.drafts = {};
    this.busy = {};
    this.notes = {};
    this.candidates = {};
    this.error = null;
    this.copied = false;
  }

  async chooseFile(file: File | undefined) {
    if (!file || !this.backend) return;
    if (this.session) void this.backend.forget(this.session).catch(() => undefined);
    this.reset();
    this.step = "working";
    this.working = TOOLS_CARD_STRINGS.harmony.uploading;
    this.changed();
    try {
      const uploaded = await this.backend.upload(file);
      this.session = uploaded.session_id;
      this.filename = uploaded.filename;
      await this.convert();
    } catch (error) {
      this.step = "choose";
      this.error = message(error, TOOLS_CARD_STRINGS.harmony.uploadFailed);
      this.changed();
    }
  }

  async convert() {
    if (!this.backend || !this.session) return;
    if (!this.result) {
      this.step = "working";
      this.working = TOOLS_CARD_STRINGS.harmony.converting;
    }
    this.converting = true;
    this.changed();
    try {
      const result = await this.backend.convert(this.session, answersFromDrafts(this.drafts));
      const drafts = { ...this.drafts };
      for (const need of result.account.needs) drafts[need.id] ??= emptyDraft(need.ip ?? "");
      for (const offer of result.account.offers) drafts[offer.id] ??= emptyDraft("", String(offer.port));
      this.drafts = drafts;
      this.result = result;
      this.step = "review";
      this.error = null;
    } catch (error) {
      this.error = message(error, TOOLS_CARD_STRINGS.harmony.uploadFailed);
      if (!this.result) this.step = "choose";
    } finally {
      this.converting = false;
      this.changed();
    }
  }

  setDraft(id: string, patch: Partial<HarmonyDraft>) {
    this.drafts = { ...this.drafts, [id]: { ...(this.drafts[id] ?? emptyDraft()), ...patch } };
    this.changed();
  }

  private note(id: string, text: string) {
    this.notes = { ...this.notes, [id]: text };
  }

  private setBusy(id: string, value: boolean) {
    this.busy = { ...this.busy, [id]: value };
    this.changed();
  }

  async find(id: string) {
    if (!this.backend || !this.session) return;
    const S = TOOLS_CARD_STRINGS.harmony;
    this.setBusy(id, true);
    try {
      const found = await this.backend.discover(this.session, id);
      this.candidates = { ...this.candidates, [id]: found.candidates };
      if (found.match) {
        this.drafts = { ...this.drafts, [id]: { ...(this.drafts[id] ?? emptyDraft()), ip: found.match } };
        this.note(id, S.foundAt(found.match));
        await this.convert();
      } else {
        this.note(id, S.notFound);
      }
    } catch (error) {
      this.note(id, message(error, S.notFound));
    } finally {
      this.setBusy(id, false);
    }
  }

  async use(id: string) {
    const draft = this.drafts[id];
    if (!draft || !isIpv4(draft.ip)) {
      this.note(id, TOOLS_CARD_STRINGS.harmony.invalidIp);
      this.changed();
      return;
    }
    this.note(id, "");
    await this.convert();
  }

  async pair(need: HarmonyNeed) {
    if (!this.backend || !this.session) return;
    const S = TOOLS_CARD_STRINGS.harmony;
    const ip = (this.drafts[need.id]?.ip || need.ip || "").trim();
    if (!isIpv4(ip)) {
      this.note(need.id, S.invalidIp);
      this.changed();
      return;
    }
    this.setBusy(need.id, true);
    try {
      await this.backend.pairHue(this.session, need.id, ip);
      this.note(need.id, S.paired);
      await this.convert();
    } catch (error) {
      const code = errorCode(error);
      this.note(need.id, code === "link_button" ? S.pairLinkButton : code === "refused" ? S.pairRefused : S.pairUnreachable);
    } finally {
      this.setBusy(need.id, false);
    }
  }

  async toggleOffer(offer: HarmonyOffer, enabled: boolean) {
    this.drafts = { ...this.drafts, [offer.id]: { ...(this.drafts[offer.id] ?? emptyDraft()), enabled } };
    this.changed();
    if (!enabled || isIpv4(this.drafts[offer.id]?.ip ?? "")) await this.convert();
  }

  async copyReport() {
    if (!this.result) return;
    try {
      await navigator.clipboard?.writeText(JSON.stringify(this.result.report, null, 2));
      this.copied = true;
    } catch {
      this.copied = false;
    }
    this.changed();
  }

  /** The hand-over to the restore picker, once converted. */
  bundleDetail(): HarmonyBundleDetail | null {
    if (!this.result) return null;
    return { bundle: this.result.bundle, filename: this.filename, account: this.result.account };
  }

  /** Close the import: the backend forgets the session. */
  cancel() {
    if (this.backend && this.session) void this.backend.forget(this.session).catch(() => undefined);
    this.reset();
    this.step = "choose";
    this.changed();
  }
}
