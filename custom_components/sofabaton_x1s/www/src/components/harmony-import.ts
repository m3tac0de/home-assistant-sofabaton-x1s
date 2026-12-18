// The Harmony import panel of the HA card (plan H5): the markup and CSS around
// HarmonyImportController, which holds the behaviour. The host gives it a
// HarmonyImportBackend and the hub model; the server panel renders the same
// controller in its own markup (L-A20).

import { LitElement, css, html, nothing, type PropertyValues } from "lit";
import type { HarmonyConvertResponse, HarmonyDeviceReport, HarmonyImportBackend, HarmonyNeed } from "../shared/ha-context";
import { TOOLS_CARD_STRINGS } from "../strings";
import { backupTabStyles } from "../tabs/backup-tab-styles";
import {
  HARMONY_ACCEPT,
  HarmonyImportController,
  commandCounts,
  deviceDetails,
  joinList,
  notImportedGroups,
  reasonText,
  summaryCounts,
  type HarmonyBundleDetail,
} from "./harmony-import-state";

export type { HarmonyBundleDetail } from "./harmony-import-state";

export class SofabatonHarmonyImport extends LitElement {
  static properties = {
    backend: { attribute: false },
    hubVersion: { attribute: false },
  };

  backend: HarmonyImportBackend | null = null;
  hubVersion = "";
  readonly controller = new HarmonyImportController(() => this.requestUpdate());

  static styles = [
    backupTabStyles,
    css`
      /* backupTabStyles sizes the Backup tab's own host to the space left over
         (flex: 1, overflow hidden). The import sits inside the tab's scrolling
         restore body, so it takes its natural height and that body scrolls it. */
      :host { display: block; flex: 0 0 auto; min-height: auto; overflow: visible; }
      .harmony { display: grid; gap: 12px; align-content: start; overflow-wrap: anywhere; }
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

  protected willUpdate(changed: PropertyValues): void {
    if (changed.has("backend")) this.controller.backend = this.backend;
    if (changed.has("hubVersion")) void this.controller.setDestination(this.hubVersion);
  }

  private _pick() {
    this.renderRoot.querySelector<HTMLInputElement>("#harmony-file")?.click();
  }

  private _onFile = (event: Event) => {
    const input = event.currentTarget as HTMLInputElement | null;
    const file = input?.files?.[0];
    if (input) input.value = "";
    void this.controller.chooseFile(file);
  };

  private _continue = () => {
    const detail = this.controller.bundleDetail();
    if (!detail) return;
    this.dispatchEvent(new CustomEvent<HarmonyBundleDetail>("harmony-bundle", { detail, bubbles: true, composed: true }));
  };

  private _cancel = () => {
    this.controller.cancel();
    this.dispatchEvent(new CustomEvent("harmony-cancel", { bubbles: true, composed: true }));
  };

  render() {
    const S = TOOLS_CARD_STRINGS.harmony;
    const c = this.controller;
    return html`
      <div class="harmony">
        <div class="harmony-head">
          <span class="harmony-title">${S.title}</span>
          <span class="beta-badge">${S.beta}</span>
        </div>
        ${c.error ? html`<div class="harmony-note error" role="alert">${c.error}</div>
          ${c.session ? html`<button class="secondary-btn" type="button" @click=${() => void c.convert()}>${TOOLS_CARD_STRINGS.activities.retry}</button>` : nothing}` : nothing}
        <input id="harmony-file" type="file" accept=${HARMONY_ACCEPT} @change=${this._onFile} />
        ${c.step === "choose" ? this._renderChoose() : nothing}
        ${c.step === "working" ? html`<p class="harmony-text">${c.working}</p>` : nothing}
        ${c.step === "review" && c.result ? this._renderReview(c.result) : nothing}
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
    const c = this.controller;
    const counts = summaryCounts(result.account);
    const devices = result.account.devices;
    return html`
      ${c.error ? nothing : html`<p class="harmony-text">${c.converting ? S.converting : S.convertedFor(result.hub_version)}</p>`}
      <div class="harmony-chips">
        <span class="harmony-chip">${S.readyChip(counts.ready)}</span>
        ${counts.needs ? html`<span class="harmony-chip">${S.needsChip(counts.needs)}</span>` : nothing}
        ${counts.skipped ? html`<span class="harmony-chip">${S.skippedChip(counts.skipped)}</span>` : nothing}
      </div>
      ${!devices.length ? html`<p class="harmony-text">${S.empty}</p>`
        : html`<p class="harmony-text">${counts.ready ? S.reviewHelp : counts.needs ? S.setupFirst : S.noneSupported}</p>`}
      ${c.error ? nothing : result.account.needs.map((need) => this._renderNeed(need))}
      <div class="harmony-card">
        ${result.account.devices.map((device) => this._renderDevice(device, result))}
      </div>
      <p class="harmony-note">${S.reportPrivacy}</p>
      <div class="restore-action-row">
        <button class="primary-btn" ?disabled=${!c.canContinue} @click=${this._continue}>${S.continueToRestore}</button>
        <button class="secondary-btn" @click=${() => void c.copyReport()}>${S.copyReport}</button>
        <button class="secondary-btn" @click=${this._pick}>${S.chooseAnother}</button>
        <button class="secondary-btn" @click=${this._cancel}>${S.cancel}</button>
      </div>
      ${c.copyFailed ? html`<div role="alert" class="harmony-note">${S.copyFailed}</div>
        <textarea readonly aria-label=${S.copyReport} .value=${c.reportText} @focus=${(e: Event) => (e.target as HTMLTextAreaElement).select()}></textarea>` : nothing}
      ${c.copied ? html`<div class="harmony-note">${S.reportCopied}</div>` : nothing}
    `;
  }

  private _renderNeed(need: HarmonyNeed) {
    const S = TOOLS_CARD_STRINGS.harmony;
    const c = this.controller;
    const pending = !!c.addresses[need.id]?.trim();
    const note = c.notes[need.id] || (pending && !c.locked ? S.pendingIp : "");
    return html`
      <div class="harmony-card">
        <div class="harmony-card-title">${need.device}</div>
        <p class="harmony-text">${need.ssdp_target ? S.needIp : S.manualIp}</p>
        ${need.ssdp_target ? html`
          <div class="harmony-row">
            <button class="secondary-btn" ?disabled=${c.locked} @click=${() => void c.find(need.id)}>
              ${c.finding === need.id ? S.finding : S.findOnNetwork}
            </button>
          </div>
        ` : nothing}
        <div class="harmony-row">
          <input ?disabled=${c.locked} type="text" aria-label=${S.ipLabel} placeholder=${S.ipLabel} .value=${c.addresses[need.id] ?? ""}
            @input=${(event: Event) => c.setAddress(need.id, (event.target as HTMLInputElement).value)} />
          <button class="secondary-btn" ?disabled=${c.locked} @click=${() => void c.use(need.id)}>${S.useAddress}</button>
          ${pending ? html`<button class="secondary-btn" type="button" ?disabled=${c.locked} @click=${() => c.setAddress(need.id, "")}>${S.clearAddress}</button>` : nothing}
        </div>
        ${note ? html`<div class="harmony-note" role="status">${note}</div>` : nothing}
      </div>
    `;
  }

  private _renderDevice(device: HarmonyDeviceReport, result: HarmonyConvertResponse) {
    const S = TOOLS_CARD_STRINGS.harmony;
    const status = device.outcome === "imported" ? S.statusReady : device.outcome === "needs" ? S.statusNeeds : S.statusSkipped;
    const counts = commandCounts(device);
    const groups = notImportedGroups(device.commands);
    const { keys, inputs, skipped, powerText, address } = deviceDetails(device, result);
    const included = device.outcome === "imported";
    const detail = included && (groups.length || powerText || inputs.length || skipped.length || keys.length);
    return html`
      <div class="harmony-device">
        <div class="harmony-device-head">
          <span>${device.name || device.harmony_name}</span>
          <span class="harmony-status">${status}</span>
        </div>
        ${included ? html`<span class="harmony-note">${S.commandsCount(counts.imported, counts.total)}</span>
          ${!counts.imported ? html`<strong class="harmony-note error">${S.noCommands}</strong>` : nothing}
          ${address ? html`<span class="harmony-note">${address}</span>` : nothing}` : nothing}
        ${device.outcome === "skipped" ? html`<div class="harmony-note">${reasonText(device.reason)}</div>` : nothing}
        ${detail ? html`
          <details>
            <summary>${S.details}</summary>
            <ul>
              ${groups.map((group) => html`<li>${S.notImported} ${joinList(group.names)}<br />${group.reason}</li>`)}
              ${powerText ? html`<li>${S.power} ${powerText}</li>` : nothing}
              ${inputs.length ? html`<li>${S.inputs} ${joinList(inputs)}</li>` : nothing}
              ${skipped.map((line) => html`<li>${line}</li>`)}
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
