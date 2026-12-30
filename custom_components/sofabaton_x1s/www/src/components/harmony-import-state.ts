// The Harmony import in the restore section (plan H5): telling a Harmony file from
// a Sofabaton backup, the rows of the restore list and the controller. Kept free
// of Lit so the HA card and the server panel share it and tests can call it directly.

import type {
  HarmonyAccount,
  HarmonyAnswer,
  HarmonyCommandReport,
  HarmonyConvertResponse,
  HarmonyDeviceReport,
  HarmonyImportBackend,
  HarmonyNeed,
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

/** A device's row in the restore list. ``index`` is its place in the backup, which
 *  a new conversion keeps; ``id`` is its id in the bundle, which it may renumber. */
export interface HarmonyReadyRow { index: number; id: number; device: HarmonyDeviceReport }
export interface HarmonyNeedRow { index: number; need: HarmonyNeed }
export interface HarmonySkippedRow { index: number; device: HarmonyDeviceReport }

/** The restore list's three groups, in backup order. */
export function harmonyRows(account: HarmonyAccount): { needs: HarmonyNeedRow[]; ready: HarmonyReadyRow[]; skipped: HarmonySkippedRow[] } {
  const ready: HarmonyReadyRow[] = [];
  const skipped: HarmonySkippedRow[] = [];
  const waiting: number[] = [];
  account.devices.forEach((device, index) => {
    if (device.outcome === "imported") ready.push({ index, id: Number(device.source_device_id ?? 0), device });
    else if (device.outcome === "needs") waiting.push(index);
    else skipped.push({ index, device });
  });
  // The account lists its needs in the same order as the devices they belong to.
  return { needs: account.needs.map((need, i) => ({ index: waiting[i] ?? -1, need })), ready, skipped };
}

/** Hub-side error code of a failed call (Home Assistant's WebSocket errors carry ``code``). */
export function errorCode(error: unknown): string {
  return error && typeof error === "object" && "code" in error ? String((error as { code: unknown }).code) : "";
}

/** Names as one comma-separated line. */
export function joinList(items: readonly string[]): string {
  return items.join(TOOLS_CARD_STRINGS.backup.listSeparator);
}

export type HarmonyStep = "choose" | "working" | "review";

/** The files the restore section's picker takes: Sofabaton and Harmony backups. */
export const RESTORE_ACCEPT = ".json,.tar,.tgz,.gz,application/json,application/x-tar,application/gzip";
/** The same extensions as the file guide shows them. */
export const RESTORE_EXTENSIONS = { sofabaton: ".json", harmony: ".tar · .tar.gz · .json" };

export type PickedBackup = { kind: "harmony" } | { kind: "sofabaton"; document: unknown };

/** Tell a Harmony backup from a Sofabaton one by its content. Throws a
 *  user-facing error for a file that is neither. */
export async function readPickedBackup(file: File): Promise<PickedBackup> {
  const S = TOOLS_CARD_STRINGS;
  const head = new Uint8Array(await file.slice(0, 262).arrayBuffer());
  const gzip = head[0] === 0x1f && head[1] === 0x8b;
  const tar = String.fromCharCode(...head.slice(257, 262)) === "ustar";
  // An archive that lost its header still goes to the reader, which names the problem.
  if (gzip || tar || /\.(tar|tgz|gz)$/i.test(file.name)) return { kind: "harmony" };
  let document: unknown;
  try {
    document = JSON.parse(await file.text());
  } catch {
    throw new Error(S.harmony.unknownFile);
  }
  if (!document || typeof document !== "object" || Array.isArray(document)) throw new Error(S.harmony.unknownFile);
  const fields = document as Record<string, unknown>;
  if ("kind" in fields) return { kind: "sofabaton", document };
  if (String(fields.format ?? "").startsWith("harmony-owner-bundle-v") || "DevicesWithFeatures" in fields) return { kind: "harmony" };
  // harmony-ng's own format, which the reader refuses as well.
  if (Array.isArray(fields.devices)) throw new Error(S.harmony.unsupportedFormat);
  throw new Error(S.harmony.unknownFile);
}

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

/** The line under a device's name: its commands, inputs and address. */
export function deviceSummary(device: HarmonyDeviceReport): string {
  const S = TOOLS_CARD_STRINGS.harmony;
  const counts = commandCounts(device);
  if (!counts.imported) return S.noCommands;
  const inputs = (device.inputs ?? []).filter((input) => input.outcome === "imported").length;
  return [S.commandsSummary(counts.imported, counts.total), inputs ? S.inputsSummary(inputs) : "", device.ip ?? ""]
    .filter(Boolean).join(" · ");
}

/** A device row's details: button assignments by physical button, inputs,
 *  skipped inputs and power. */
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
  return { keys, inputs, skipped, powerText };
}

/**
 * The Harmony import's behaviour, without a template: the HA card's Backup tab and
 * the server panel's view each show it as rows of their restore list, in their own
 * markup (L-A20), and call these actions. ``onChange`` asks the host to re-render.
 *
 * The only thing the user supplies is the address of a Roku or Sonos the backup
 * names: "Find on network" looks it up by the backup's USN, or the user types it
 * and applies it with "Use address". An address joins the conversion only once
 * applied; until then the device stays out of the restore.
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
  /** Rows with their details open, by row index. */
  opened: ReadonlySet<number> = new Set();
  /** The row whose address was applied last, for the host to point out. */
  added: number | null = null;
  /** Unticked rows, by row index: applying an address renumbers the bundle's ids. */
  private unticked: ReadonlySet<number> = new Set();
  /** The need id behind a Roku's or Sonos's row, which it keeps once answered. */
  private needIds: Record<number, string> = {};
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

  /** The conversion fits the hub and no typed address is left unapplied. */
  get canRestore(): boolean {
    return !!this.selectedIds.length && !this.locked && !this.error
      && !!this.result && this.matchesDestination(this.result) && !this.unapplied;
  }

  /** The device whose typed address is not in the conversion, which holds up the restore. */
  get unapplied(): HarmonyNeed | null {
    return this.result?.account.needs.find(({ id }) => this.addresses[id]?.trim()) ?? null;
  }

  /** Whether a waiting device shows its address field: opened, or in use. */
  addressOpen({ index, need }: HarmonyNeedRow): boolean {
    return this.opened.has(index) || !!this.addresses[need.id] || !!this.notes[need.id] || this.finding === need.id;
  }

  /** The ticked devices' ids in the current bundle. */
  get selectedIds(): number[] {
    if (!this.result) return [];
    return harmonyRows(this.result.account).ready.filter((row) => !this.unticked.has(row.index)).map((row) => row.id);
  }

  select(id: number, ticked: boolean) {
    const row = this.result && harmonyRows(this.result.account).ready.find((item) => item.id === id);
    if (!row) return;
    const next = new Set(this.unticked);
    if (ticked) next.delete(row.index);
    else next.add(row.index);
    this.unticked = next;
    this.changed();
  }

  selectAll(ticked: boolean) {
    if (!this.result) return;
    this.unticked = new Set(ticked ? [] : harmonyRows(this.result.account).ready.map((row) => row.index));
    this.changed();
  }

  toggleDetails(index: number) {
    const next = new Set(this.opened);
    if (!next.delete(index)) next.add(index);
    this.opened = next;
    this.changed();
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
    this.filename = "";
    this.opened = new Set();
    this.added = null;
    this.unticked = new Set();
    this.needIds = {};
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

  /** Convert for the host's hub with the applied addresses. */
  convert(): Promise<void> {
    return this.run(this.applied);
  }

  /** Convert with ``applied``, which holds a new address for need ``id`` when given.
   *  A failed conversion keeps the previous result and addresses. */
  private async run(applied: Record<string, string>, id?: string) {
    if (!this.backend || !this.session) return;
    if (!this.result) {
      this.step = "working";
      this.working = TOOLS_CARD_STRINGS.harmony.converting;
    }
    const generation = ++this.generation;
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
      const row = id === undefined ? undefined : Object.keys(this.needIds).find((index) => this.needIds[Number(index)] === id);
      this.added = row === undefined ? null : Number(row);
      if (this.added !== null) this.opened = new Set([...this.opened].filter((index) => index !== this.added));
      for (const { index, need } of harmonyRows(result.account).needs) this.needIds[index] = need.id;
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
    await this.run({ ...this.applied, [id]: ip }, id);
  }

  /** Whether the row's address was supplied here, so it can be changed. */
  hasAddress(index: number): boolean {
    return this.needIds[index] in this.applied;
  }

  /** Take back the address of a row: the device asks for it again, with the old one filled in. */
  async changeAddress(index: number) {
    if (!this.hasAddress(index)) return;
    const id = this.needIds[index];
    const { [id]: _previous, ...rest } = this.applied;
    // "Found at" was about the address that is taken back here.
    this.note(id, "");
    await this.run(rest);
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
    if (match) await this.run({ ...this.applied, [id]: match }, id);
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

  /** Close the import: the backend forgets the session. */
  cancel() {
    if (this.backend && this.session) void this.backend.forget(this.session).catch(() => undefined);
    this.reset();
    this.step = "choose";
    this.changed();
  }
}
