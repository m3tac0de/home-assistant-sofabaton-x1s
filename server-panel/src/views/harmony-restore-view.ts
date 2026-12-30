// The Harmony parts of the Backup view's restore section (plan H5c), as the card's
// `tabs/harmony-restore-view.ts` has them: which files the picker takes, and a
// Harmony backup's devices as rows of the restore list. The markup and CSS are the
// panel's own; HarmonyImportController and the strings are shared (L-A20).

import { css, html, nothing, type TemplateResult } from "lit";
import { mdiAlertCircleOutline, mdiChevronDown, mdiImport, mdiInformationOutline, mdiLoading, mdiMagnify, mdiMinusCircleOutline, mdiRemote } from "@mdi/js";
import {
  RESTORE_EXTENSIONS,
  deviceDetails,
  deviceSummary,
  commandCounts,
  harmonyRows,
  joinList,
  notImportedGroups,
  reasonText,
  type HarmonyImportController,
  type HarmonyNeedRow,
  type HarmonyReadyRow,
} from "../../../custom_components/sofabaton_x1s/www/src/components/harmony-import-state";
import type { HarmonyConvertResponse } from "../../../custom_components/sofabaton_x1s/www/src/shared/ha-context";
import { TOOLS_CARD_STRINGS } from "../../../custom_components/sofabaton_x1s/www/src/strings";
import { icon } from "./entity-editor-base";

export const HARMONY_RESTORE_CSS = css`
  .selection-sub { color: var(--sbp-muted); font-size: 12px; line-height: 1.45; }
  .status-text { flex: 1 1 auto; min-width: 0; }
  .restore-config-view .restore-files { flex: 0 1 auto; }
  .restore-files .selection-row, .selection-row.is-static { cursor: default; }
  .restore-files .selection-row { align-items: flex-start; }
  .restore-files .selection-label .beta-badge { white-space: nowrap; }
  .restore-row-icon { flex: 0 0 auto; width: 20px; display: inline-flex; justify-content: center; color: var(--sbp-muted); }
  .restore-row-icon .mdi { width: 20px; height: 20px; }
  .restore-files .restore-row-icon { color: var(--sbp-accent); }
  .restore-extensions { color: var(--sbp-muted); font-size: 12px; font-weight: 600; }

  .restore-reading { display: flex; align-items: center; justify-content: center; gap: 12px; min-height: 110px; padding: 18px; font-size: 13px; font-weight: 600; color: var(--sbp-text); }
  .restore-reading .mdi { width: 24px; height: 24px; color: var(--sbp-accent); animation: restore-spin 0.9s linear infinite; }
  @keyframes restore-spin { to { transform: rotate(360deg); } }

  .selection-group-header .group-count { margin-inline-start: 6px; font-weight: 600; }
  .harmony-sub { overflow-wrap: anywhere; }
  .harmony-sub.is-error { color: color-mix(in srgb, var(--sbp-err) 60%, var(--sbp-text)); }

  .harmony-need { cursor: default; }
  .harmony-need.is-open { align-items: flex-start; }
  .harmony-need .restore-row-icon { color: var(--sbp-warn); }
  .harmony-address { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 5px; }
  .harmony-address input.decoded-field-input { flex: 1 1 140px; width: auto; min-width: 0; max-width: 220px; }
  .harmony-need button.secondary-btn, .harmony-report button.secondary-btn { display: inline-flex; align-items: center; justify-content: center; gap: 5px; padding: 7px 10px; font-size: 12px; white-space: nowrap; flex: 0 0 auto; }
  .harmony-need .secondary-btn .mdi { width: 16px; height: 16px; }

  button.harmony-expand { flex: 0 0 auto; width: 32px; height: 32px; margin: -4px -6px -4px 0; display: inline-flex; align-items: center; justify-content: center; border: none; border-radius: var(--bk-radius-sm); background: transparent; color: var(--sbp-muted); cursor: pointer; }
  button.harmony-expand:hover { background: color-mix(in srgb, var(--sbp-accent) 10%, transparent); color: var(--sbp-text); }
  .harmony-expand .mdi { width: 20px; height: 20px; transition: transform 120ms ease; }
  .harmony-expand[aria-expanded="true"] .mdi { transform: rotate(180deg); }
  .harmony-ready.is-added { animation: harmony-added 1.8s ease-out; }
  @keyframes harmony-added { from { background: color-mix(in srgb, var(--sbp-accent) 26%, transparent); } }

  .harmony-facts { display: grid; grid-template-columns: 116px minmax(0, 1fr); gap: 8px 14px; margin: 0; padding: 4px 14px 14px 44px; font-size: 12px; line-height: 1.45; }
  .harmony-facts dt { color: var(--sbp-muted); font-weight: 600; }
  .harmony-facts dd { margin: 0; color: var(--sbp-text); overflow-wrap: anywhere; }
  .harmony-facts .harmony-why { display: block; color: var(--sbp-muted); }
  .harmony-facts dd > div + div { margin-top: 6px; }
  .harmony-facts .harmony-chips { grid-column: 1 / -1; display: flex; flex-wrap: wrap; gap: 4px 6px; margin-top: -4px; }
  .harmony-chip { padding: 1px 8px; border: 1px solid var(--sbp-line); border-radius: 999px; background: var(--sbp-panel); }

  .harmony-report { flex-wrap: wrap; }
  .harmony-report .selection-main { flex: 1 1 220px; }
  .harmony-report textarea { flex: 1 1 100%; box-sizing: border-box; min-height: 8em; white-space: pre-wrap; }
  .restore-note { display: flex; align-items: flex-start; gap: 8px; color: var(--sbp-muted); font-size: 12px; line-height: 1.45; }
  .restore-note .mdi { width: 16px; height: 16px; flex: 0 0 auto; }
  .restore-note.is-blocked { color: var(--sbp-text); }
  .restore-note.is-blocked .mdi { color: var(--sbp-warn); }
  .backup-drawer-sub .beta-badge { margin-inline: 0 6px; }

  @container (max-width: 460px) {
    .harmony-facts { grid-template-columns: minmax(0, 1fr); gap: 2px; padding-inline-start: 44px; }
    .harmony-facts dd { margin-bottom: 8px; }
    .harmony-address input.decoded-field-input { max-width: none; }
  }
  @media (prefers-reduced-motion: reduce) {
    .harmony-ready.is-added { animation: none; }
    .restore-reading .mdi { animation-duration: 3s; }
  }
`;

export interface HarmonyRowsHost {
  locked: boolean;
  checkbox(params: { checked: boolean; disabled: boolean; onChange: (checked: boolean) => void }): unknown;
}

/** What the picker takes, shown while no file is loaded. */
export function renderRestoreFiles(): TemplateResult {
  const S = TOOLS_CARD_STRINGS.harmony;
  return html`
    <div class="selection-card restore-files" id="restore-files">
      <div class="selection-list">
        <div class="selection-group-header">${S.filesTitle}</div>
        <div class="selection-row">
          <span class="restore-row-icon">${icon(mdiRemote)}</span>
          <span class="selection-main">
            <span class="selection-label">${S.sofabatonFile}</span>
            <span class="selection-sub">${S.sofabatonFileHelp}</span>
            <span class="restore-extensions">${RESTORE_EXTENSIONS.sofabaton}</span>
          </span>
        </div>
        <div class="selection-row">
          <span class="restore-row-icon">${icon(mdiImport)}</span>
          <span class="selection-main">
            <span class="selection-label">${S.harmonyFile}<span class="beta-badge">${S.beta}</span></span>
            <span class="selection-sub">${S.harmonyFileHelp}</span>
            <span class="selection-sub">${S.serverPrivacy}</span>
            <span class="restore-extensions">${RESTORE_EXTENSIONS.harmony}</span>
          </span>
        </div>
      </div>
    </div>
  `;
}

/** The short wait while the backup is uploaded and converted. */
export function renderHarmonyReading(message: string): TemplateResult {
  return html`<div class="selection-card restore-reading" role="status">${icon(mdiLoading)}<span>${message}</span></div>`;
}

function renderNeed(c: HarmonyImportController, row: HarmonyNeedRow, host: HarmonyRowsHost): TemplateResult {
  const S = TOOLS_CARD_STRINGS.harmony;
  const { index, need } = row;
  const locked = host.locked || c.locked;
  const typed = !!c.addresses[need.id]?.trim();
  const note = c.notes[need.id] || (typed && !c.locked ? S.pendingIp : "");
  if (!c.addressOpen(row)) {
    return html`
      <div class="selection-row harmony-need" data-need=${need.id}>
        <span class="restore-row-icon">${icon(mdiAlertCircleOutline)}</span>
        <span class="selection-main">
          <span class="selection-label">${need.device}</span>
          <span class="selection-sub">${S.leftOut}</span>
        </span>
        <button class="secondary-btn" type="button" aria-label=${`${S.addAddress}: ${need.device}`} ?disabled=${locked} @click=${() => c.toggleDetails(index)}>${S.addAddress}</button>
      </div>
    `;
  }
  return html`
    <div class="selection-row harmony-need is-open" data-need=${need.id}>
      <span class="restore-row-icon">${icon(mdiAlertCircleOutline)}</span>
      <div class="selection-main">
        <span class="selection-label">${need.device}</span>
        <span class="selection-sub" role="status">${note || (need.ssdp_target ? S.needIp : S.manualIp)}</span>
        <div class="harmony-address">
          <input class="decoded-field-input" type="text" autocomplete="off" spellcheck="false" ?disabled=${locked}
            aria-label=${`${S.ipLabel}: ${need.device}`} placeholder=${S.ipLabel} .value=${c.addresses[need.id] ?? ""}
            @input=${(event: Event) => c.setAddress(need.id, (event.target as HTMLInputElement).value)}
            @keydown=${(event: KeyboardEvent) => { if (event.key === "Enter") void c.use(need.id); }} />
          <button class="secondary-btn" type="button" ?disabled=${locked || !typed} @click=${() => void c.use(need.id)}>${S.useAddress}</button>
          ${need.ssdp_target ? html`
            <button class="secondary-btn" type="button" ?disabled=${locked} @click=${() => void c.find(need.id)}>
              ${icon(mdiMagnify)}${c.finding === need.id ? S.finding : S.findOnNetwork}
            </button>` : nothing}
        </div>
      </div>
    </div>
  `;
}

function renderFacts(c: HarmonyImportController, { index, device }: HarmonyReadyRow, result: HarmonyConvertResponse, host: HarmonyRowsHost): TemplateResult {
  const S = TOOLS_CARD_STRINGS.harmony;
  const groups = notImportedGroups(device.commands);
  const { keys, inputs, skipped, powerText } = deviceDetails(device, result);
  return html`
    <dl class="harmony-facts" id=${`harmony-facts-${index}`}>
      ${device.ip ? html`<dt>${S.ipLabel}</dt><dd>${device.ip}
        ${c.hasAddress(index) ? html`<button class="backup-link-btn" type="button" ?disabled=${host.locked || c.locked} @click=${() => void c.changeAddress(index)}>${S.changeAddress}</button>` : nothing}</dd>` : nothing}
      ${groups.length ? html`<dt>${S.notImported}</dt><dd>${groups.map((group) =>
        html`<div>${joinList(group.names)}<span class="harmony-why">${group.reason}</span></div>`)}</dd>` : nothing}
      ${powerText ? html`<dt>${S.power}</dt><dd>${powerText}</dd>` : nothing}
      ${inputs.length || skipped.length ? html`<dt>${S.inputs}</dt><dd>${joinList(inputs)}${skipped.map((line) => html`<span class="harmony-why">${line}</span>`)}</dd>` : nothing}
      ${keys.length ? html`<dt>${S.buttons}</dt><dd class="harmony-chips">${keys.map((key) => html`<span class="harmony-chip">${key}</span>`)}</dd>` : nothing}
    </dl>
  `;
}

function renderReady(c: HarmonyImportController, row: HarmonyReadyRow, result: HarmonyConvertResponse, host: HarmonyRowsHost, checked: boolean): TemplateResult {
  const S = TOOLS_CARD_STRINGS.harmony;
  const name = row.device.name || row.device.harmony_name;
  const open = c.opened.has(row.index);
  return html`
    <div class="selection-row harmony-ready ${c.added === row.index ? "is-added" : ""}" @click=${() => { if (!host.locked) c.select(row.id, !checked); }}>
      ${host.checkbox({ checked, disabled: host.locked, onChange: (next) => c.select(row.id, next) })}
      <span class="selection-main">
        <span class="selection-label">${name}</span>
        <span class="selection-sub harmony-sub ${commandCounts(row.device).imported ? "" : "is-error"}">${deviceSummary(row.device)}</span>
      </span>
      <button class="harmony-expand" type="button" aria-expanded=${open ? "true" : "false"} aria-controls=${`harmony-facts-${row.index}`} aria-label=${S.detailsFor(name)}
        @click=${(event: Event) => { event.stopPropagation(); c.toggleDetails(row.index); }}>${icon(mdiChevronDown)}</button>
    </div>
    ${open ? renderFacts(c, row, result, host) : nothing}
  `;
}

/** A converted Harmony backup in the restore list: the devices that need an
 *  address, the ones to restore, the ones left out, and the diagnostic report. */
export function renderHarmonyRows(c: HarmonyImportController, result: HarmonyConvertResponse, host: HarmonyRowsHost): TemplateResult {
  const S = TOOLS_CARD_STRINGS.harmony;
  const { needs, ready, skipped } = harmonyRows(result.account);
  const selected = c.selectedIds;
  const header = (title: string, count: number) => html`<div class="selection-group-header">${title}<span class="group-count">(${count})</span></div>`;
  return html`
    ${needs.length && !c.error ? html`${header(S.needsGroup, needs.length)}${needs.map((row) => renderNeed(c, row, host))}` : nothing}
    ${ready.length
      ? html`${header(TOOLS_CARD_STRINGS.backup.devices, ready.length)}${ready.map((row) => renderReady(c, row, result, host, selected.includes(row.id)))}`
      : html`<div class="selection-empty">${!result.account.devices.length ? S.empty : needs.length ? S.setupFirst : S.noneSupported}</div>`}
    ${skipped.length ? html`${header(S.skippedGroup, skipped.length)}${skipped.map(({ device }) => html`
      <div class="selection-row is-static harmony-skipped">
        <span class="restore-row-icon">${icon(mdiMinusCircleOutline)}</span>
        <span class="selection-main">
          <span class="selection-label">${device.name || device.harmony_name}</span>
          <span class="selection-sub">${reasonText(device.reason)}</span>
        </span>
      </div>`)}` : nothing}
    ${result.account.devices.length ? html`
      <div class="selection-row is-static harmony-report">
        <span class="selection-main">
          <span class="selection-label">${S.reportTitle}</span>
          <span class="selection-sub" role="status">${c.copied ? html`<strong>${S.reportCopied}</strong> ` : nothing}${S.reportPrivacy}</span>
        </span>
        <button class="secondary-btn" type="button" @click=${() => void c.copyReport()}>${S.copyReport}</button>
        ${c.copyFailed ? html`<span class="selection-sub" role="alert">${S.copyFailed}</span>
          <textarea class="decoded-field-input" readonly aria-label=${S.copyReport} .value=${c.reportText} @focus=${(e: Event) => (e.target as HTMLTextAreaElement).select()}></textarea>` : nothing}
      </div>` : nothing}
  `;
}

/** Above Start restore, in place of the erase option: what the restore does to
 *  the hub, or the address that holds it up. A failed conversion comes first:
 *  the address rows are not on screen then. */
export function renderHarmonyNote(c: HarmonyImportController): TemplateResult | typeof nothing {
  const S = TOOLS_CARD_STRINGS.harmony;
  if (c.error || !c.result?.account.devices.some((device) => device.outcome !== "skipped")) return nothing;
  const blocked = c.locked ? null : c.unapplied;
  return blocked
    ? html`<div id="restore-from-harmony" class="restore-note is-blocked">${icon(mdiAlertCircleOutline)}<span><strong>${blocked.device}</strong> · ${S.pendingIp}</span></div>`
    : html`<div id="restore-from-harmony" class="restore-note">${icon(mdiInformationOutline)}<span>${S.fromHarmony}</span></div>`;
}
