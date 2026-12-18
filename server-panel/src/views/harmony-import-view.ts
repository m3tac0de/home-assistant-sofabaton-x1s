// The Harmony import in the server panel's Backup view (plan H5c): the panel's
// own markup and CSS around the card's HarmonyImportController, which holds the
// behaviour (L-A20: helpers and strings are shared, templates and CSS mirrored).

import { css, html, nothing, type TemplateResult } from "lit";
import type {
  HarmonyConvertResponse,
  HarmonyDeviceReport,
  HarmonyNeed,
} from "../../../custom_components/sofabaton_x1s/www/src/shared/ha-context";
import { TOOLS_CARD_STRINGS } from "../../../custom_components/sofabaton_x1s/www/src/strings";
import {
  HARMONY_ACCEPT,
  commandCounts,
  deviceDetails,
  joinList,
  notImportedGroups,
  reasonText,
  summaryCounts,
  type HarmonyImportController,
} from "../../../custom_components/sofabaton_x1s/www/src/components/harmony-import-state";

export interface HarmonyViewHandlers {
  /** Open the file picker (the view owns the `#harmony-file` input). */
  pick(): void;
  onFile(event: Event): void;
  continue(): void;
  cancel(): void;
}

export const HARMONY_IMPORT_CSS = css`
  .harmony { display: grid; gap: 12px; align-content: start; }
  .harmony-head { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
  .harmony-title { font-size: 14px; font-weight: 700; color: var(--sbp-text); }
  .harmony-text { color: var(--sbp-muted); font-size: 13px; line-height: 1.45; margin: 0; }
  .harmony-chips { display: flex; flex-wrap: wrap; gap: 6px; }
  .harmony-chip { font-size: 12px; padding: 2px 10px; border-radius: 999px; color: var(--sbp-text);
    background: color-mix(in srgb, var(--sbp-accent) 10%, var(--sbp-panel)); }
  .harmony-card { border: 1px solid var(--sbp-line); border-radius: var(--sbp-radius); padding: 10px 12px; display: grid; gap: 8px; }
  .harmony-card-title { font-weight: 600; color: var(--sbp-text); }
  .harmony-row { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
  .harmony-row input[type="text"] { width: auto; min-width: 150px; }
  .harmony-device { border-top: 1px solid var(--sbp-line); padding-top: 8px; display: grid; gap: 4px; }
  .harmony-device-head { display: flex; justify-content: space-between; gap: 8px; color: var(--sbp-text); }
  .harmony-status { font-size: 12px; color: var(--sbp-muted); }
  .harmony details summary { cursor: pointer; color: var(--sbp-muted); font-size: 12px; }
  .harmony details ul { margin: 4px 0; padding-inline-start: 18px; color: var(--sbp-muted); font-size: 12px; }
  .harmony-note { font-size: 12px; color: var(--sbp-muted); }
  .harmony-note.error { color: var(--sbp-err); }
  #harmony-file { display: none; }
`;

function renderNeed(c: HarmonyImportController, need: HarmonyNeed): TemplateResult {
  const S = TOOLS_CARD_STRINGS.harmony;
  const pending = !!c.addresses[need.id]?.trim();
  const note = c.notes[need.id] || (pending && !c.locked ? S.pendingIp : "");
  return html`
    <div class="harmony-card">
      <div class="harmony-card-title">${need.device}</div>
      <p class="harmony-text">${need.ssdp_target ? S.needIp : S.manualIp}</p>
      ${need.ssdp_target ? html`
        <div class="harmony-row">
          <button class="secondary-btn" type="button" ?disabled=${c.locked} @click=${() => void c.find(need.id)}>
            ${c.finding === need.id ? S.finding : S.findOnNetwork}
          </button>
        </div>` : nothing}
      <div class="harmony-row">
        <input ?disabled=${c.locked} type="text" aria-label=${S.ipLabel} placeholder=${S.ipLabel} .value=${c.addresses[need.id] ?? ""}
          @input=${(event: Event) => c.setAddress(need.id, (event.target as HTMLInputElement).value)} />
        <button class="secondary-btn" type="button" ?disabled=${c.locked} @click=${() => void c.use(need.id)}>${S.useAddress}</button>
        ${pending ? html`<button class="secondary-btn" type="button" ?disabled=${c.locked} @click=${() => c.setAddress(need.id, "")}>${S.clearAddress}</button>` : nothing}
      </div>
      ${note ? html`<div class="harmony-note" role="status">${note}</div>` : nothing}
    </div>`;
}

function renderDevice(device: HarmonyDeviceReport, result: HarmonyConvertResponse): TemplateResult {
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
        </details>` : nothing}
    </div>`;
}

function renderReview(c: HarmonyImportController, result: HarmonyConvertResponse, on: HarmonyViewHandlers): TemplateResult {
  const S = TOOLS_CARD_STRINGS.harmony;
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
    ${c.error ? nothing : result.account.needs.map((need) => renderNeed(c, need))}
    <div class="harmony-card">${result.account.devices.map((device) => renderDevice(device, result))}</div>
    <p class="harmony-note">${S.reportPrivacy}</p>
    <div class="restore-action-row harmony-row">
      <button class="primary-btn" id="harmony-continue" type="button" ?disabled=${!c.canContinue} @click=${on.continue}>${S.continueToRestore}</button>
      <button class="secondary-btn" type="button" @click=${() => void c.copyReport()}>${S.copyReport}</button>
      <button class="secondary-btn" type="button" @click=${on.pick}>${S.chooseAnother}</button>
      <button class="secondary-btn" type="button" @click=${on.cancel}>${S.cancel}</button>
    </div>
    ${c.copyFailed ? html`<div role="alert" class="harmony-note">${S.copyFailed}</div>
      <textarea readonly aria-label=${S.copyReport} .value=${c.reportText} @focus=${(e: Event) => (e.target as HTMLTextAreaElement).select()}></textarea>` : nothing}
    ${c.copied ? html`<div class="harmony-note">${S.reportCopied}</div>` : nothing}
  `;
}

/** The import, rendered inside the Backup view's restore section. */
export function renderHarmonyImport(c: HarmonyImportController, on: HarmonyViewHandlers): TemplateResult {
  const S = TOOLS_CARD_STRINGS.harmony;
  return html`
    <div class="harmony" id="harmony-import">
      <div class="harmony-head">
        <span class="harmony-title">${S.title}</span>
        <span class="beta-badge">${S.beta}</span>
      </div>
      ${c.error ? html`<div class="harmony-note error" role="alert">${c.error}</div>
        ${c.session ? html`<button class="secondary-btn" type="button" @click=${() => void c.convert()}>${TOOLS_CARD_STRINGS.activities.retry}</button>` : nothing}` : nothing}
      <input id="harmony-file" type="file" accept=${HARMONY_ACCEPT} @change=${on.onFile} />
      ${c.step === "choose" ? html`
        <p class="harmony-text">${S.intro}</p>
        <p class="harmony-text">${S.accepted}</p>
        <p class="harmony-text">${S.serverPrivacy}</p>
        <div class="restore-action-row">
          <button class="primary-btn" type="button" ?disabled=${!c.backend} @click=${on.pick}>${S.chooseFile}</button>
          <button class="secondary-btn" type="button" @click=${on.cancel}>${S.cancel}</button>
        </div>` : nothing}
      ${c.step === "working" ? html`<p class="harmony-text">${c.working}</p>` : nothing}
      ${c.step === "review" && c.result ? renderReview(c, c.result, on) : nothing}
    </div>
  `;
}
