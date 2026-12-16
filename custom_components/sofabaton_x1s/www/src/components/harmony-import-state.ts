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
import { buttonName } from "../tabs/backup-state";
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
  return parts.length === 4 && parts.every((part) => /^(0|[1-9]\d{0,2})$/.test(part) && Number(part) <= 255);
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
    if (isOfferId(id) && !validPort(draft.port)) continue;
    answers[id] = {
      ip: draft.ip.trim(),
      ...(isOfferId(id) ? { port } : {}),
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
    case "skip:no_command": return S.reasonNoInput;
    case "skip:command_missing": return S.reasonMissingInput;
    case "skip:command_not_imported": return S.reasonSkippedInput;
    case "skip:shared_command": return S.reasonSharedInput;
    case "no_importable_commands": return S.reasonNoCommands;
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
  return items.join(TOOLS_CARD_STRINGS.backup.listSeparator);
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

function validPort(value: string): boolean {
  return /^\d{1,5}$/.test(value) && Number(value) > 0 && Number(value) <= 65535;
}

function message(error: unknown, fallback: string): string {
  const S = TOOLS_CARD_STRINGS.harmony;
  switch (errorCode(error)) {
    case "upload_unavailable": return S.uploadUnavailable;
    case "too_large": return S.tooLarge;
    case "unsupported_format": return S.unsupportedFormat;
    case "unrecognized_format": return S.unrecognized;
    case "invalid_json": return S.invalidJson;
    case "corrupt_archive": return S.damagedBackup;
    case "no_device_list": return S.noDeviceList;
    case "expired": return S.expired;
    case "access_denied":
    case "unauthorized": return S.accessDenied;
    case "hub_model_unknown": return S.modelUnknown;
    case "link_button": return S.pairLinkButton;
    case "refused": return S.pairRefused;
    case "unreachable": return S.pairUnreachable;
    case "no_address": return S.invalidIp;
    default: return fallback;
  }
}

/** Resolve physical buttons using the same numeric catalogue as the device editor. */
export function deviceDetails(device: HarmonyDeviceReport, result: HarmonyConvertResponse) {
  const S = TOOLS_CARD_STRINGS.harmony;
  const payload = result.bundle.devices.find((item) => item.device?.device_id === device.source_device_id);
  const keys = (payload?.button_bindings ?? []).map((binding) =>
    S.assignment(buttonName(Number(binding.button_id)), binding.command_name ?? ""));
  const inputs = (device.inputs ?? []).filter((i) => i.outcome === "imported").map((i) => i.name || i.harmony_name);
  const skipped = (device.inputs ?? []).filter((i) => i.outcome !== "imported")
    .map((i) => S.inputSkipped(i.harmony_name, reasonText(i.outcome)));
  const power = device.power;
  const powerText = !power ? "" : power.style === "always_on" ? TOOLS_CARD_STRINGS.backup.powerControlDisabled
    : power.style === "none" ? S.noPower : power.imported ? S.powerImported : S.powerNotImported;
  const method = device.offer && device.ip && device.port ? S.httpApplied(device.ip, device.port)
    : device.offer && device.offer.has_ir !== false ? S.irApplied
    : device.ip ? [device.reason === "wifi_hue" ? S.paired : "", S.address(device.ip)].filter(Boolean).join(" ")
    : "";
  return { keys, inputs, skipped, powerText, method };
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
  copyFailed = false;
  private generation = 0;
  private failedId?: string;
  private expired = false;
  get canRetry(): boolean { return !!this.error && !this.expired; }
  // Only an explicit Apply or a unique discovery match commits an address.
  private applied: Record<string, HarmonyDraft> = {};
  private pending = new Set<string>();

  isPending(id: string): boolean { return this.pending.has(id); }
  get hasPending(): boolean { return !this.expired && this.pending.size > 0; }
  get locked(): boolean { return this.expired || this.converting || Object.values(this.busy).some(Boolean); }
  get canContinue(): boolean {
    return !!this.result?.bundle.devices.length && !this.locked && !this.error && !this.hasPending;
  }

  get reportText(): string { return JSON.stringify(this.result?.report, null, 2); }

  usesHttp(id: string): boolean { return !!this.applied[id]?.enabled; }

  // An answered receiver remains editable. Older servers only list unanswered offers.
  get offers(): HarmonyOffer[] {
    const account = this.result?.account;
    const offers = new Map((account?.offers ?? []).map(o => [o.id, o]));
    for (const d of account?.devices ?? []) if (d.offer) offers.set(d.offer.id, d.offer);
    return [...offers.values()];
  }

  constructor(private readonly onChange: () => void = () => undefined) {}

  private changed() {
    this.onChange();
  }

  reset() {
    this.generation++;
    this.expired = false;
    this.failedId = undefined;
    this.pending.clear();
    this.applied = {};
    this.copyFailed = false;
    this.converting = false;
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
    const generation = this.generation;
    const backend = this.backend;
    try {
      const uploaded = await backend.upload(file);
      if (generation !== this.generation) {
        void backend.forget(uploaded.session_id).catch(() => undefined);
        return;
      }
      this.session = uploaded.session_id;
      this.filename = uploaded.filename;
      await this.convert();
    } catch (error) {
      if (generation !== this.generation) return;
      this.step = "choose";
      this.error = message(error, TOOLS_CARD_STRINGS.harmony.uploadFailed);
      this.changed();
    }
  }

  async convert(changedId?: string) {
    if (!this.backend || !this.session) return;
    if (!this.result) {
      this.step = "working";
      this.working = TOOLS_CARD_STRINGS.harmony.converting;
    }
    const generation = ++this.generation;
    const applied = { ...this.applied };
    if (changedId) applied[changedId] = { ...this.drafts[changedId] };
    this.converting = true;
    this.changed();
    try {
      const result = await this.backend.convert(this.session, answersFromDrafts(applied));
      if (generation !== this.generation) return;
      this.result = result;
      this.applied = applied;
      if (changedId) this.pending.delete(changedId);
      const active = new Set<string>();
      for (const need of result.account.needs) {
        active.add(need.id);
        this.drafts[need.id] ??= emptyDraft(need.ip ?? "");
      }
      for (const offer of this.offers) {
        active.add(offer.id);
        this.drafts[offer.id] ??= { ...emptyDraft("", String(offer.port)), enabled: offer.has_ir === false };
      }
      for (const id of this.pending) if (!active.has(id)) this.pending.delete(id);
      // A model that lacks HTTP support must not inherit hidden receiver choices.
      for (const id of Object.keys(this.drafts)) {
        if (isOfferId(id) && !active.has(id)) {
          delete this.drafts[id];
          delete this.applied[id];
        }
      }
      this.failedId = undefined;
      this.expired = false;
      this.step = "review";
      this.error = null;
    } catch (error) {
      if (generation !== this.generation) return;
      const S = TOOLS_CARD_STRINGS.harmony;
      this.failedId = changedId;
      this.expired = errorCode(error) === "expired";
      this.error = message(error, errorCode(error) === "not_found" ? S.modelUnknown : S.convertFailed);
      if (!this.result) this.step = "choose";
    } finally {
      if (generation === this.generation) {
        this.converting = false;
        this.changed();
      }
    }
  }

  async retry() {
    // Reapply the failed choice, including an explicit switch back to IR.
    const id = this.failedId;
    if (id && !isHueId(id) && (!isOfferId(id) || this.drafts[id]?.enabled)) return this.use(id);
    return this.convert(id);
  }

  discard(id: string) {
    if (!this.expired && this.failedId === id && !isHueId(id)) {
      this.error = null;
      this.failedId = undefined;
    }
    const need = this.result?.account.needs.find(n => n.id === id);
    const offer = this.offers.find(o => o.id === id);
    this.drafts[id] = this.applied[id] ?? { ...emptyDraft(need?.ip, offer ? String(offer.port) : ""), enabled: offer?.has_ir === false };
    this.pending.delete(id);
    this.note(id, "");
    this.changed();
  }

  setDraft(id: string, patch: Partial<HarmonyDraft>) {
    this.pending.add(id);
    this.note(id, "");
    this.drafts = { ...this.drafts, [id]: { ...(this.drafts[id] ?? emptyDraft()), ...patch } };
    this.changed();
  }

  private note(id: string, text: string) {
    this.notes = { ...this.notes, [id]: text };
  }

  private networkError(id: string, error: unknown, fallback: string) {
    this.note(id, "");
    if (errorCode(error) === "expired") {
      this.expired = true;
      this.error = TOOLS_CARD_STRINGS.harmony.expired;
    } else {
      this.note(id, message(error, fallback));
    }
  }

  private setBusy(id: string, value: boolean) {
    this.busy = { ...this.busy, [id]: value };
    this.changed();
  }

  async find(id: string) {
    if (!this.backend || !this.session) return;
    const S = TOOLS_CARD_STRINGS.harmony;
    const session = this.session;
    this.note(id, "");
    this.setBusy(id, true);
    try {
      const found = await this.backend.discover(session, id);
      if (session !== this.session) return;
      this.candidates = { ...this.candidates, [id]: found.candidates };
      if (found.match) {
        this.pending.add(id);
        this.drafts = { ...this.drafts, [id]: { ...(this.drafts[id] ?? emptyDraft()), ip: found.match } };
        this.note(id, S.foundAt(found.match));
        await this.convert(id);
      } else {
        this.note(id, found.candidates.length ? S.pickCandidate : S.notFound);
      }
    } catch (error) {
      if (session === this.session) this.networkError(id, error, S.discoveryFailed);
    } finally {
      if (session === this.session) this.setBusy(id, false);
    }
  }

  async use(id: string) {
    const draft = this.drafts[id];
    if (!draft || !isIpv4(draft.ip)) {
      this.note(id, TOOLS_CARD_STRINGS.harmony.invalidIp);
      this.changed();
      return;
    }
    if (isOfferId(id) && !validPort(draft.port)) {
      this.note(id, TOOLS_CARD_STRINGS.harmony.invalidPort);
      this.changed();
      return;
    }
    this.note(id, "");
    await this.convert(id);
  }

  async pair(need: HarmonyNeed) {
    if (!this.backend || !this.session) return;
    const S = TOOLS_CARD_STRINGS.harmony;
    const ip = (this.drafts[need.id]?.ip ?? need.ip ?? "").trim();
    if (!isIpv4(ip)) {
      this.note(need.id, S.invalidIp);
      this.changed();
      return;
    }
    const session = this.session;
    this.note(need.id, "");
    this.setBusy(need.id, true);
    try {
      await this.backend.pairHue(session, need.id, ip);
      if (session !== this.session) return;
      this.note(need.id, S.paired);
      await this.convert(need.id);
    } catch (error) {
      if (session === this.session) this.networkError(need.id, error, S.pairFailed);
    } finally {
      if (session === this.session) this.setBusy(need.id, false);
    }
  }

  async toggleOffer(offer: HarmonyOffer, enabled: boolean) {
    if (offer.has_ir === false) return;
    this.setDraft(offer.id, { enabled });
    if (!enabled) {
      if (this.applied[offer.id]?.enabled) await this.convert(offer.id);
      else this.discard(offer.id);
    }
  }

  async copyReport() {
    if (!this.result) return;
    const session = this.session;
    this.copied = false;
    this.copyFailed = false;
    try {
      await navigator.clipboard.writeText(this.reportText);
      if (this.session === session) this.copied = true;
    } catch {
      if (this.session === session) this.copyFailed = true;
    }
    this.changed();
  }

  /** The hand-over to the restore picker, once converted. */
  bundleDetail(): HarmonyBundleDetail | null {
    if (!this.result || !this.canContinue) return null;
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
