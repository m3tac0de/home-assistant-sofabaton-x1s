// The Harmony import in the server panel's Backup view (plan H5c): the panel's
// own markup and CSS around the card's HarmonyImportController, which holds the
// behaviour (L-A20: helpers and strings are shared, templates and CSS mirrored).

import { css, html, nothing, type TemplateResult } from "lit";
import type {
  HarmonyConvertResponse,
  HarmonyDeviceReport,
  HarmonyNeed,
  HarmonyOffer,
} from "../../../custom_components/sofabaton_x1s/www/src/shared/ha-context";
import { TOOLS_CARD_STRINGS } from "../../../custom_components/sofabaton_x1s/www/src/strings";
import {
  HARMONY_ACCEPT,
  commandCounts,
  deviceDetails,
  emptyDraft,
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
  .harmony-row input.port { min-width: 0; width: 70px; }
  .harmony-row input[type="checkbox"] { width: auto; }
  .harmony-device { border-top: 1px solid var(--sbp-line); padding-top: 8px; display: grid; gap: 4px; }
  .harmony-device-head { display: flex; justify-content: space-between; gap: 8px; color: var(--sbp-text); }
  .harmony-status { font-size: 12px; color: var(--sbp-muted); }
  .harmony details summary { cursor: pointer; color: var(--sbp-muted); font-size: 12px; }
  .harmony details ul { margin: 4px 0; padding-inline-start: 18px; color: var(--sbp-muted); font-size: 12px; }
  .harmony-note { font-size: 12px; color: var(--sbp-muted); }
  .harmony-note.error { color: var(--sbp-err); }
  #harmony-file { display: none; }
`;

function renderAddress(c: HarmonyImportController, id: string, withPort: boolean): TemplateResult {
  const S = TOOLS_CARD_STRINGS.harmony;
  const draft = c.drafts[id] ?? emptyDraft();
  const busy = !!c.busy[id];
  const candidates = c.candidates[id] ?? [];
  return html`
    <div class="harmony-row">
      <button class="secondary-btn" type="button" ?disabled=${c.locked} @click=${() => void c.find(id)}>${busy ? S.finding : S.findOnNetwork}</button>
    </div>
    ${candidates.length ? html`
      <div class="harmony-row">
        <span class="harmony-note">${S.candidates}</span>
        ${candidates.map((candidate) => html`
          <button class="backup-link-btn" ?disabled=${c.locked} type="button" title=${candidate.server} @click=${() => c.setDraft(id, { ip: candidate.ip })}>${candidate.ip}</button>`)}
      </div>` : nothing}
    <div class="harmony-row">
      <input ?disabled=${c.locked} type="text" aria-label=${S.ipLabel} placeholder=${S.ipLabel} .value=${draft.ip}
        @input=${(event: Event) => c.setDraft(id, { ip: (event.target as HTMLInputElement).value })} />
      ${withPort ? html`<input ?disabled=${c.locked} class="port" type="text" aria-label=${S.portLabel} placeholder=${S.portLabel} .value=${draft.port}
        @input=${(event: Event) => c.setDraft(id, { port: (event.target as HTMLInputElement).value })} />` : nothing}
      <button class="secondary-btn" type="button" ?disabled=${c.locked} @click=${() => void c.use(id)}>${S.useAddress}</button>
      ${c.isPending(id) ? html`<button type="button" class="secondary-btn" ?disabled=${c.locked}
        @click=${() => c.discard(id)}>${S.discard}</button>` : nothing}
    </div>
  `;
}

function renderNeed(c: HarmonyImportController, need: HarmonyNeed): TemplateResult {
  const S = TOOLS_CARD_STRINGS.harmony;
  const note = c.notes[need.id];
  if (need.kind === "hue_key") {
    const draft = c.drafts[need.id] ?? emptyDraft(need.ip ?? "");
    const busy = !!c.busy[need.id];
    return html`
      <div class="harmony-card">
        <div class="harmony-card-title">${need.device}</div>
        <p class="harmony-text">${S.hueSteps}</p>
        <p class="harmony-text">${S.huePrivacy}</p>
        <div class="harmony-row">
          <input ?disabled=${c.locked} type="text" aria-label=${S.ipLabel} placeholder=${S.ipLabel} .value=${draft.ip}
            @input=${(event: Event) => c.setDraft(need.id, { ip: (event.target as HTMLInputElement).value })} />
          <button class="primary-btn" type="button" ?disabled=${c.locked} @click=${() => void c.pair(need)}>${busy ? S.pairing : S.pair}</button>
          ${c.isPending(need.id) ? html`<button type="button" class="secondary-btn" ?disabled=${c.locked}
            @click=${() => c.discard(need.id)}>${S.discard}</button>` : nothing}
        </div>
        ${note ? html`<div class="harmony-note">${note}</div>` : nothing}
      </div>`;
  }
  return html`
    <div class="harmony-card">
      <div class="harmony-card-title">${need.device}</div>
      <p class="harmony-text">${S.needIp}</p>
      ${renderAddress(c, need.id, false)}
      ${note ? html`<div class="harmony-note">${note}</div>` : nothing}
    </div>`;
}

function renderOffer(c: HarmonyImportController, offer: HarmonyOffer, inline = false): TemplateResult {
  const S = TOOLS_CARD_STRINGS.harmony;
  const draft = c.drafts[offer.id] ?? emptyDraft();
  const note = c.notes[offer.id];
  return html`
    <div class="harmony-card">
      ${inline ? nothing : html`<div class="harmony-card-title">${offer.device}</div>`}
      <p class="harmony-text">${S.offerCovered(offer.matched, offer.total)}</p>
      <p class="harmony-note">${offer.family === "yamaha_musiccast" ? S.yamaha : S.denon}</p>
      ${offer.has_ir === false
          ? c.usesHttp(offer.id) ? nothing : html`<p class="harmony-text">${S.httpRequired}</p>`
          : html`
        <label class="harmony-row">
          <input ?disabled=${c.locked} type="checkbox" .checked=${draft.enabled}
            @change=${(event: Event) => void c.toggleOffer(offer, (event.target as HTMLInputElement).checked)} />
          <span>${S.offerToggle}</span>
        </label>`}
      ${offer.has_ir === false || draft.enabled ? renderAddress(c, offer.id, true) : c.isPending(offer.id)
          ? html`<button type="button" class="secondary-btn" ?disabled=${c.locked}
            @click=${() => c.discard(offer.id)}>${S.discard}</button>` : nothing}
      ${note ? html`<div class="harmony-note">${note}</div>` : nothing}
    </div>`;
}

function renderDevice(c: HarmonyImportController, device: HarmonyDeviceReport, result: HarmonyConvertResponse): TemplateResult {
  const S = TOOLS_CARD_STRINGS.harmony;
  const status = device.outcome === "imported" ? S.statusReady : device.outcome === "needs" ? S.statusNeeds : S.statusSkipped;
  const counts = commandCounts(device);
  const groups = notImportedGroups(device.commands);
  const { keys, inputs, skipped, powerText, method } = deviceDetails(device, result);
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
        ${method ? html`<span class="harmony-note">${method}</span>` : nothing}` : nothing}
      ${device.offer ? renderOffer(c, device.offer, true) : nothing}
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
    <p class="harmony-text">${S.convertedFor(result.hub_version)}</p>
    <div class="harmony-chips">
      <span class="harmony-chip">${S.readyChip(counts.ready)}</span>
      ${counts.needs ? html`<span class="harmony-chip">${S.needsChip(counts.needs)}</span>` : nothing}
      ${counts.skipped ? html`<span class="harmony-chip">${S.skippedChip(counts.skipped)}</span>` : nothing}
    </div>
    ${!devices.length ? html`<p class="harmony-text">${S.empty}</p>`
      : html`<p class="harmony-text">${counts.ready ? S.reviewHelp : counts.needs ? S.setupFirst : S.noneSupported}</p>`}
    ${result.account.needs.map((need) => renderNeed(c, need))}
    ${result.account.offers.filter(o => !devices.some(d => d.offer?.id === o.id)).map((offer) => renderOffer(c, offer))}
    <div class="harmony-card">${result.account.devices.map((device) => renderDevice(c, device, result))}</div>
    <p class="harmony-note">${S.reportPrivacy}</p>
    <div class="restore-action-row harmony-row">
      <button class="primary-btn" id="harmony-continue" type="button" ?disabled=${!c.canContinue} @click=${on.continue}>${S.continueToRestore}</button>
      <button class="secondary-btn" type="button" @click=${() => void c.copyReport()}>${S.copyReport}</button>
      <button class="secondary-btn" type="button" @click=${on.pick}>${S.chooseAnother}</button>
      <button class="secondary-btn" type="button" @click=${on.cancel}>${S.cancel}</button>
    </div>
    ${c.hasPending ? html`<div role="status" class="harmony-note">${S.pending}</div>` : nothing}
    ${c.canRetry ? html`<button class="secondary-btn" type="button" ?disabled=${c.locked}
      @click=${() => void c.retry()}>${TOOLS_CARD_STRINGS.activities.retry}</button>` : nothing}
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
      ${c.error ? html`<div class="harmony-note error" role="alert">${c.error}</div>` : nothing}
    </div>
  `;
}
