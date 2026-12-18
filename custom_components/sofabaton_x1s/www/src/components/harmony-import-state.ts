// Pure helpers for the Harmony import panel (plan H5): reason labels, summary
// counts and the controller. Kept free of Lit so the HA card and the server
// panel share them and tests can call them directly.

import type {
  HarmonyAccount,
  HarmonyAnswer,
  HarmonyCommandReport,
  HarmonyConvertResponse,
  HarmonyDeviceReport,
  HarmonyImportBackend,
} from "../shared/ha-context";
import { buttonName } from "../tabs/backup-state";
import { TOOLS_CARD_STRINGS } from "../strings";

export function isIpv4(value: string): boolean {
  const parts = String(value || "").trim().split(".");
  return parts.length === 4 && parts.every((part) => /^(0|[1-9]\d{0,2})$/.test(part) && Number(part) <= 255);
}

/** The answers to send: the applied address per Roku or Sonos need. */
export function answersFrom(applied: Readonly<Record<string, string>>): Record<string, HarmonyAnswer> {
  return Object.fromEntries(Object.entries(applied).map(([id, ip]) => [id, { ip }]));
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
    case "skip:no_rincon_id": return S.reasonSpeakerId;
    case "skip:unknown_action": return S.reasonUnknownAction;
    case "skip:no_code":
      return S.reasonNoCode;
    case "over_limit":
      return S.reasonOverLimit;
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

export function summaryCounts(account: HarmonyAccount): { ready: number; needs: number; skipped: number } {
  return {
    ready: account.summary.devices_imported,
    needs: account.summary.devices_needing_answers,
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

/** The translated message for a failed call's code, or ``fallback``. */
export function errorMessage(error: unknown, fallback: string): string {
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
    case "hub_model_unknown":
    case "not_found": return S.modelUnknown;
    default: return fallback;
  }
}

/** A device row's details: button assignments by physical button, inputs,
 *  skipped inputs, power and the address of a Roku or Sonos. */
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
  const address = device.ip ? S.address(device.ip) : "";
  return { keys, inputs, skipped, powerText, address };
}

/**
 * The Harmony import's behaviour, without a template: the HA card's element and
 * the server panel's view each render it in their own markup (L-A20) and call
 * these actions. ``onChange`` asks the host to re-render.
 *
 * The only thing the user supplies is the address of a Roku or Sonos the backup
 * names: "Find on network" looks it up by the backup's USN, or the user types it
 * and applies it with "Use this address". An address joins the conversion only
 * once applied; until then the device stays out of the restore.
 */
export class HarmonyImportController {
  backend: HarmonyImportBackend | null = null;
  step: HarmonyStep = "choose";
  working = "";
  session: string | null = null;
  filename = "";
  result: HarmonyConvertResponse | null = null;
  /** What the user typed per need id. */
  addresses: Record<string, string> = {};
  notes: Record<string, string> = {};
  /** The need being looked up on the network. */
  finding: string | null = null;
  converting = false;
  error: string | null = null;
  copied = false;
  copyFailed = false;
  /** Addresses sent with the conversion, by need id. */
  private applied: Record<string, string> = {};
  private generation = 0;
  private targetModel = "";

  constructor(private readonly onChange: () => void = () => undefined) {}

  get locked(): boolean { return this.converting || this.finding !== null; }

  // Ordinary restores may upgrade older models. Harmony has to be converted
  // specifically for the selected model, even if an older bundle would fit.
  private matchesDestination(result: HarmonyConvertResponse): boolean {
    const model = result.hub_version.toUpperCase();
    return (!this.targetModel || model === this.targetModel)
      && (!result.bundle.hub?.version || result.bundle.hub.version.toUpperCase() === model);
  }

  get canContinue(): boolean {
    return !!this.result?.bundle.devices.length && !this.locked && !this.error
      && this.matchesDestination(this.result)
      && !this.result.account.needs.some(({ id }) => this.addresses[id]?.trim());
  }

  async setDestination(model: string | null, hubChanged = false) {
    const target = (model ?? "").trim().toUpperCase();
    if (target === this.targetModel && !hubChanged) return;
    this.targetModel = target;
    if (this.session) {
      this.finding = null;
      await this.convert();
    }
  }

  get reportText(): string { return JSON.stringify(this.result?.report, null, 2); }

  private changed() {
    this.onChange();
  }

  reset() {
    this.generation++;
    this.session = null;
    this.result = null;
    this.addresses = {};
    this.notes = {};
    this.finding = null;
    this.converting = false;
    this.error = null;
    this.copied = false;
    this.copyFailed = false;
    this.applied = {};
  }

  /** The session is gone (expired, or the host restarted): start again from the file. */
  private expire() {
    this.reset();
    this.step = "choose";
    this.error = TOOLS_CARD_STRINGS.harmony.expired;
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
      this.error = errorMessage(error, TOOLS_CARD_STRINGS.harmony.uploadFailed);
      this.changed();
    }
  }

  /** Convert for the host's hub, with the applied addresses plus ``ip`` for need
   *  ``id`` when given. A failed conversion keeps the previous result. */
  async convert(id?: string, ip?: string) {
    if (!this.backend || !this.session) return;
    if (!this.result) {
      this.step = "working";
      this.working = TOOLS_CARD_STRINGS.harmony.converting;
    }
    const generation = ++this.generation;
    const applied = id && ip ? { ...this.applied, [id]: ip } : this.applied;
    this.converting = true;
    this.error = null;
    this.changed();
    try {
      const result = await this.backend.convert(this.session, answersFrom(applied));
      if (generation !== this.generation) return;
      if (!this.matchesDestination(result)) throw new Error(TOOLS_CARD_STRINGS.harmony.convertFailed);
      this.result = result;
      this.applied = applied;
      this.step = "review";
    } catch (error) {
      if (generation !== this.generation) return;
      if (errorCode(error) === "expired") {
        this.expire();
      } else if (id && this.result && this.matchesDestination(this.result)) {
        const need = this.result.account.needs.find((item) => item.id === id);
        const S = TOOLS_CARD_STRINGS.harmony;
        this.note(id, need ? S.applyFailed(need.device) : S.convertFailed);
      } else {
        const S = TOOLS_CARD_STRINGS.harmony;
        this.error = this.result && this.targetModel && !this.matchesDestination(this.result)
          ? S.modelFailed(this.targetModel, this.result.hub_version)
          : errorMessage(error, S.convertFailed);
        if (!this.result) this.step = "choose";
      }
    } finally {
      if (generation === this.generation) {
        this.converting = false;
        this.changed();
      }
    }
  }

  setAddress(id: string, value: string) {
    this.addresses = { ...this.addresses, [id]: value };
    this.note(id, "");
    this.changed();
  }

  private note(id: string, text: string) {
    this.notes = { ...this.notes, [id]: text };
  }

  /** Apply the typed address of need ``id``. */
  async use(id: string) {
    const ip = (this.addresses[id] ?? "").trim();
    if (!isIpv4(ip)) {
      this.note(id, TOOLS_CARD_STRINGS.harmony.invalidIp);
      this.changed();
      return;
    }
    this.note(id, "");
    await this.convert(id, ip);
  }

  /** Look up need ``id`` on the network by the backup's USN; a match is applied. */
  async find(id: string) {
    if (!this.backend || !this.session) return;
    const S = TOOLS_CARD_STRINGS.harmony;
    const session = this.session;
    const generation = this.generation;
    this.note(id, "");
    this.finding = id;
    this.changed();
    let match: string | null = null;
    try {
      match = (await this.backend.discover(session, id)).match;
      if (generation !== this.generation) return;
      this.note(id, match ? S.foundAt(match) : S.notFound);
      if (match) this.addresses = { ...this.addresses, [id]: match };
    } catch (error) {
      if (generation !== this.generation) return;
      if (errorCode(error) === "expired") {
        this.expire();
        this.changed();
        return;
      }
      this.note(id, S.discoveryFailed);
    } finally {
      if (generation === this.generation) {
        this.finding = null;
        this.changed();
      }
    }
    if (match) await this.convert(id, match);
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
