// The Harmony import panel (plan H5): choose a Harmony backup, convert it for
// the selected hub, resolve what network devices need, then hand the bundle to
// the host's restore picker. The host gives it a HarmonyImportBackend (the HA
// card's WebSocket calls or the server panel's routes) and the hub model.

import { LitElement, css, html, nothing, type PropertyValues } from "lit";
import type {
  HarmonyAccount,
  HarmonyConvertResponse,
  HarmonyDeviceReport,
  HarmonyImportBackend,
  HarmonyNeed,
  HarmonyOffer,
} from "../shared/ha-context";
import { TOOLS_CARD_STRINGS } from "../strings";
import { backupTabStyles } from "../tabs/backup-tab-styles";
import {
  answersFromDrafts,
  commandCounts,
  emptyDraft,
  errorCode,
  isIpv4,
  joinList,
  notImportedGroups,
  reasonText,
  summaryCounts,
  type HarmonyDraft,
} from "./harmony-import-state";

/** ``harmony-bundle`` event detail: what the host's restore picker takes over. */
export interface HarmonyBundleDetail {
  bundle: HarmonyConvertResponse["bundle"];
  filename: string;
  account: HarmonyAccount;
}

type Step = "choose" | "working" | "review";

const ACCEPT = ".tar,.tgz,.gz,.json,application/json,application/x-tar,application/gzip";

export class SofabatonHarmonyImport extends LitElement {
  static properties = {
    backend: { attribute: false },
    hubVersion: { attribute: false },
    _step: { state: true },
    _working: { state: true },
    _result: { state: true },
    _drafts: { state: true },
    _busy: { state: true },
    _notes: { state: true },
    _candidates: { state: true },
    _error: { state: true },
    _copied: { state: true },
  };

  backend: HarmonyImportBackend | null = null;
  hubVersion = "";

  private _step: Step = "choose";
  private _working = "";
  private _session: string | null = null;
  private _filename = "";
  private _result: HarmonyConvertResponse | null = null;
  private _drafts: Record<string, HarmonyDraft> = {};
  private _busy: Record<string, boolean> = {};
  private _notes: Record<string, string> = {};
  private _candidates: Record<string, Array<{ ip: string; server: string }>> = {};
  private _error: string | null = null;
  private _copied = false;
  private _converting = false;

  static styles = [
    backupTabStyles,
    css`
      .harmony { display: grid; gap: 12px; align-content: start; }
      .harmony-head { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
      .harmony-title { font-size: 14px; font-weight: 700; color: var(--primary-text-color); }
      .harmony-text { color: var(--secondary-text-color); font-size: 13px; line-height: 1.45; margin: 0; }
      .harmony-chips { display: flex; flex-wrap: wrap; gap: 6px; }
      .harmony-chip {
        font-size: 12px; padding: 2px 10px; border-radius: 999px;
        background: color-mix(in srgb, var(--primary-color) 10%, var(--ha-card-background, var(--card-background-color)));
        color: var(--primary-text-color);
      }
      .harmony-card {
        border: 1px solid var(--divider-color); border-radius: 12px; padding: 10px 12px; display: grid; gap: 8px;
      }
      .harmony-card-title { font-weight: 600; color: var(--primary-text-color); }
      .harmony-row { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
      .harmony-row input[type="text"] {
        min-width: 150px; padding: 6px 8px; border-radius: 8px; border: 1px solid var(--divider-color);
        background: var(--ha-card-background, var(--card-background-color)); color: var(--primary-text-color);
      }
      .harmony-row input.port { min-width: 0; width: 70px; }
      .harmony-device { border-top: 1px solid var(--divider-color); padding-top: 8px; display: grid; gap: 4px; }
      .harmony-device-head { display: flex; justify-content: space-between; gap: 8px; color: var(--primary-text-color); }
      .harmony-status { font-size: 12px; color: var(--secondary-text-color); }
      details summary { cursor: pointer; color: var(--secondary-text-color); font-size: 12px; }
      details ul { margin: 4px 0; padding-inline-start: 18px; color: var(--secondary-text-color); font-size: 12px; }
      .harmony-note { font-size: 12px; color: var(--secondary-text-color); }
      .harmony-note.error { color: var(--error-color); }
      input[type="file"] { display: none; }
    `,
  ];

  protected updated(changed: PropertyValues): void {
    if (changed.has("hubVersion") && changed.get("hubVersion") !== undefined && this._session) {
      void this._convert();
    }
  }

  // -- actions -------------------------------------------------------------

  private _pick() {
    this.renderRoot.querySelector<HTMLInputElement>("#harmony-file")?.click();
  }

  private async _onFile(event: Event) {
    const input = event.currentTarget as HTMLInputElement | null;
    const file = input?.files?.[0];
    if (input) input.value = "";
    if (!file || !this.backend) return;
    if (this._session) void this.backend.forget(this._session).catch(() => undefined);
    this._reset();
    this._step = "working";
    this._working = TOOLS_CARD_STRINGS.harmony.uploading;
    try {
      const uploaded = await this.backend.upload(file);
      this._session = uploaded.session_id;
      this._filename = uploaded.filename;
      await this._convert();
    } catch (error) {
      this._step = "choose";
      this._error = error instanceof Error && error.message ? error.message : TOOLS_CARD_STRINGS.harmony.uploadFailed;
    }
  }

  private _reset() {
    this._session = null;
    this._result = null;
    this._drafts = {};
    this._busy = {};
    this._notes = {};
    this._candidates = {};
    this._error = null;
    this._copied = false;
  }

  private async _convert() {
    if (!this.backend || !this._session) return;
    if (!this._result) {
      this._step = "working";
      this._working = TOOLS_CARD_STRINGS.harmony.converting;
    }
    this._converting = true;
    try {
      const result = await this.backend.convert(this._session, answersFromDrafts(this._drafts));
      const drafts = { ...this._drafts };
      for (const need of result.account.needs) drafts[need.id] ??= emptyDraft(need.ip ?? "");
      for (const offer of result.account.offers) drafts[offer.id] ??= emptyDraft("", String(offer.port));
      this._drafts = drafts;
      this._result = result;
      this._step = "review";
      this._error = null;
    } catch (error) {
      this._error = error instanceof Error && error.message ? error.message : TOOLS_CARD_STRINGS.harmony.uploadFailed;
      if (!this._result) this._step = "choose";
    } finally {
      this._converting = false;
      this.requestUpdate();
    }
  }

  private _setDraft(id: string, patch: Partial<HarmonyDraft>) {
    this._drafts = { ...this._drafts, [id]: { ...(this._drafts[id] ?? emptyDraft()), ...patch } };
  }

  private _note(id: string, text: string) {
    this._notes = { ...this._notes, [id]: text };
  }

  private async _find(id: string) {
    if (!this.backend || !this._session) return;
    const S = TOOLS_CARD_STRINGS.harmony;
    this._busy = { ...this._busy, [id]: true };
    try {
      const found = await this.backend.discover(this._session, id);
      this._candidates = { ...this._candidates, [id]: found.candidates };
      if (found.match) {
        this._setDraft(id, { ip: found.match });
        this._note(id, S.foundAt(found.match));
        await this._convert();
      } else {
        this._note(id, S.notFound);
      }
    } catch (error) {
      this._note(id, error instanceof Error && error.message ? error.message : S.notFound);
    } finally {
      this._busy = { ...this._busy, [id]: false };
    }
  }

  private async _use(id: string) {
    const draft = this._drafts[id];
    if (!draft || !isIpv4(draft.ip)) {
      this._note(id, TOOLS_CARD_STRINGS.harmony.invalidIp);
      return;
    }
    this._note(id, "");
    await this._convert();
  }

  private async _pair(need: HarmonyNeed) {
    if (!this.backend || !this._session) return;
    const S = TOOLS_CARD_STRINGS.harmony;
    const ip = (this._drafts[need.id]?.ip || need.ip || "").trim();
    if (!isIpv4(ip)) {
      this._note(need.id, S.invalidIp);
      return;
    }
    this._busy = { ...this._busy, [need.id]: true };
    try {
      await this.backend.pairHue(this._session, need.id, ip);
      this._note(need.id, S.paired);
      await this._convert();
    } catch (error) {
      const code = errorCode(error);
      this._note(need.id, code === "link_button" ? S.pairLinkButton
        : code === "refused" ? S.pairRefused : S.pairUnreachable);
    } finally {
      this._busy = { ...this._busy, [need.id]: false };
    }
  }

  private async _toggleOffer(offer: HarmonyOffer, enabled: boolean) {
    this._setDraft(offer.id, { enabled });
    if (!enabled || isIpv4(this._drafts[offer.id]?.ip ?? "")) await this._convert();
  }

  private async _copyReport() {
    if (!this._result) return;
    try {
      await navigator.clipboard?.writeText(JSON.stringify(this._result.report, null, 2));
      this._copied = true;
    } catch {
      this._copied = false;
    }
  }

  private _continue() {
    if (!this._result) return;
    const detail: HarmonyBundleDetail = {
      bundle: this._result.bundle,
      filename: this._filename,
      account: this._result.account,
    };
    this.dispatchEvent(new CustomEvent<HarmonyBundleDetail>("harmony-bundle", { detail, bubbles: true, composed: true }));
  }

  private _cancel() {
    if (this.backend && this._session) void this.backend.forget(this._session).catch(() => undefined);
    this._reset();
    this._step = "choose";
    this.dispatchEvent(new CustomEvent("harmony-cancel", { bubbles: true, composed: true }));
  }

  // -- render --------------------------------------------------------------

  render() {
    const S = TOOLS_CARD_STRINGS.harmony;
    return html`
      <div class="harmony">
        <div class="harmony-head">
          <span class="harmony-title">${S.title}</span>
          <span class="beta-badge">${S.beta}</span>
        </div>
        <input id="harmony-file" type="file" accept=${ACCEPT} @change=${this._onFile} />
        ${this._step === "choose" ? this._renderChoose() : nothing}
        ${this._step === "working" ? html`<p class="harmony-text">${this._working}</p>` : nothing}
        ${this._step === "review" && this._result ? this._renderReview(this._result) : nothing}
        ${this._error ? html`<div class="harmony-note error">${this._error}</div>` : nothing}
      </div>
    `;
  }

  private _renderChoose() {
    const S = TOOLS_CARD_STRINGS.harmony;
    return html`
      <p class="harmony-text">${S.intro}</p>
      <p class="harmony-text">${S.accepted}</p>
      <p class="harmony-text">${S.privacy}</p>
      <div class="restore-action-row">
        <button class="primary-btn" ?disabled=${!this.backend} @click=${this._pick}>${S.chooseFile}</button>
        <button class="secondary-btn" @click=${this._cancel}>${S.cancel}</button>
      </div>
    `;
  }

  private _renderReview(result: HarmonyConvertResponse) {
    const S = TOOLS_CARD_STRINGS.harmony;
    const counts = summaryCounts(result.account);
    const deviceCount = Array.isArray(result.bundle.devices) ? result.bundle.devices.length : 0;
    return html`
      <p class="harmony-text">${S.convertedFor(result.hub_version)}</p>
      <div class="harmony-chips">
        <span class="harmony-chip">${S.readyChip(counts.ready)}</span>
        ${counts.needs ? html`<span class="harmony-chip">${S.needsChip(counts.needs)}</span>` : nothing}
        ${counts.offers ? html`<span class="harmony-chip">${S.offersChip(counts.offers)}</span>` : nothing}
        ${counts.skipped ? html`<span class="harmony-chip">${S.skippedChip(counts.skipped)}</span>` : nothing}
      </div>
      ${result.account.needs.map((need) => this._renderNeed(need))}
      ${result.account.offers.map((offer) => this._renderOffer(offer))}
      <div class="harmony-card">
        ${result.account.devices.map((device) => this._renderDevice(device))}
      </div>
      <div class="restore-action-row">
        <button class="primary-btn" ?disabled=${deviceCount === 0 || this._converting} @click=${this._continue}>${S.continueToRestore}</button>
        <button class="secondary-btn" @click=${this._copyReport}>${S.copyReport}</button>
        <button class="secondary-btn" @click=${this._pick}>${S.chooseAnother}</button>
        <button class="secondary-btn" @click=${this._cancel}>${S.cancel}</button>
      </div>
      ${this._copied ? html`<div class="harmony-note">${S.reportCopied}</div>` : nothing}
    `;
  }

  private _renderAddress(id: string, withPort: boolean) {
    const S = TOOLS_CARD_STRINGS.harmony;
    const draft = this._drafts[id] ?? emptyDraft();
    const busy = !!this._busy[id];
    const candidates = this._candidates[id] ?? [];
    return html`
      <div class="harmony-row">
        <button class="secondary-btn" ?disabled=${busy} @click=${() => void this._find(id)}>${busy ? S.finding : S.findOnNetwork}</button>
      </div>
      ${candidates.length ? html`
        <div class="harmony-row">
          <span class="harmony-note">${S.candidates}</span>
          ${candidates.map((candidate) => html`
            <button class="backup-link-btn" title=${candidate.server} @click=${() => this._setDraft(id, { ip: candidate.ip })}>${candidate.ip}</button>
          `)}
        </div>
      ` : nothing}
      <div class="harmony-row">
        <input type="text" aria-label=${S.ipLabel} placeholder=${S.ipLabel} .value=${draft.ip}
          @input=${(event: Event) => this._setDraft(id, { ip: (event.target as HTMLInputElement).value })} />
        ${withPort ? html`
          <input class="port" type="text" aria-label=${S.portLabel} placeholder=${S.portLabel} .value=${draft.port}
            @input=${(event: Event) => this._setDraft(id, { port: (event.target as HTMLInputElement).value })} />
        ` : nothing}
        <button class="secondary-btn" ?disabled=${busy} @click=${() => void this._use(id)}>${S.useAddress}</button>
      </div>
    `;
  }

  private _renderNeed(need: HarmonyNeed) {
    const S = TOOLS_CARD_STRINGS.harmony;
    const note = this._notes[need.id];
    if (need.kind === "hue_key") {
      const draft = this._drafts[need.id] ?? emptyDraft(need.ip ?? "");
      const busy = !!this._busy[need.id];
      return html`
        <div class="harmony-card">
          <div class="harmony-card-title">${need.device}</div>
          <p class="harmony-text">${S.hueSteps}</p>
          <div class="harmony-row">
            <input type="text" aria-label=${S.ipLabel} placeholder=${S.ipLabel} .value=${draft.ip}
              @input=${(event: Event) => this._setDraft(need.id, { ip: (event.target as HTMLInputElement).value })} />
            <button class="primary-btn" ?disabled=${busy} @click=${() => void this._pair(need)}>${busy ? S.pairing : S.pair}</button>
          </div>
          ${note ? html`<div class="harmony-note">${note}</div>` : nothing}
        </div>
      `;
    }
    return html`
      <div class="harmony-card">
        <div class="harmony-card-title">${need.device}</div>
        <p class="harmony-text">${S.needIp}</p>
        ${this._renderAddress(need.id, false)}
        ${note ? html`<div class="harmony-note">${note}</div>` : nothing}
      </div>
    `;
  }

  private _renderOffer(offer: HarmonyOffer) {
    const S = TOOLS_CARD_STRINGS.harmony;
    const draft = this._drafts[offer.id] ?? emptyDraft();
    const note = this._notes[offer.id];
    return html`
      <div class="harmony-card">
        <div class="harmony-card-title">${offer.device}</div>
        <p class="harmony-text">${S.offerCovered(offer.matched, offer.total)}</p>
        <label class="harmony-row">
          <input type="checkbox" .checked=${draft.enabled}
            @change=${(event: Event) => void this._toggleOffer(offer, (event.target as HTMLInputElement).checked)} />
          <span>${S.offerToggle}</span>
        </label>
        ${draft.enabled ? this._renderAddress(offer.id, true) : nothing}
        ${note ? html`<div class="harmony-note">${note}</div>` : nothing}
      </div>
    `;
  }

  private _renderDevice(device: HarmonyDeviceReport) {
    const S = TOOLS_CARD_STRINGS.harmony;
    const status = device.outcome === "imported" ? S.statusReady : device.outcome === "needs" ? S.statusNeeds : S.statusSkipped;
    const counts = commandCounts(device);
    const groups = notImportedGroups(device.commands);
    const inputs = (device.inputs ?? []).filter((input) => input.outcome === "imported");
    const skippedInputs = [...new Set((device.inputs ?? []).filter((input) => input.outcome !== "imported").map((input) => reasonText(input.outcome)))];
    const keys = Object.keys(device.keys ?? {});
    const detail = device.outcome === "imported" && (groups.length || device.power || inputs.length || skippedInputs.length || keys.length);
    return html`
      <div class="harmony-device">
        <div class="harmony-device-head">
          <span>${device.name || device.harmony_name}</span>
          <span class="harmony-status">${device.outcome === "imported" ? S.commandsCount(counts.imported, counts.total) : status}</span>
        </div>
        ${device.outcome === "skipped" ? html`<div class="harmony-note">${reasonText(device.reason)}</div>` : nothing}
        ${detail ? html`
          <details>
            <summary>${S.details}</summary>
            <ul>
              ${groups.map((group) => html`<li>${S.notImported} ${group.reason}: ${joinList(group.names)}</li>`)}
              ${device.power ? html`<li>${S.power} ${device.power.imported ? S.powerImported : S.powerNotImported}</li>` : nothing}
              ${inputs.length ? html`<li>${S.inputs} ${joinList(inputs.map((input) => input.name || input.harmony_name))}</li>` : nothing}
              ${skippedInputs.map((reason) => html`<li>${S.inputs} ${reason}</li>`)}
              ${keys.length ? html`<li>${S.buttons} ${joinList(keys)}</li>` : nothing}
            </ul>
          </details>
        ` : nothing}
      </div>
    `;
  }
}

if (!customElements.get("sofabaton-harmony-import")) {
  customElements.define("sofabaton-harmony-import", SofabatonHarmonyImport);
}
