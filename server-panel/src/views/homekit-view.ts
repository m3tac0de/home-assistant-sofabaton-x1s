// Hub settings > Apple Home: the selected hub as a TV in Apple Home
// (docs/internal/server-homekit-plan.md, H3; the server's homekit.py).
// The switch, what runs for it, and the pairing: the setup code and its QR
// code while no controller is paired, the controller count and a reset once
// one is. The setup code route is write class, so a claimed server answers a
// signed-in panel only; the view says so instead of failing quietly.

import { LitElement, html, svg, css, nothing, type PropertyValues, type TemplateResult } from "lit";
import qrcode from "qrcode-generator";

import { problemText, type HomeKitSetup, type HomeKitView, type PanelApi } from "../panel-api";
import type { HubContext } from "../panel-context";
import { formatWhen, hubDisplayName } from "../panel-state";
import { PANEL_BASE_CSS } from "../panel-styles";

export const HOMEKIT_VIEW_TAG = "sb-panel-homekit";

/** How often the view re-reads the state while it waits for a pairing. */
export const PAIRING_POLL_MS = 4000;

export type Tone = "ok" | "warn" | "err" | "off";

/** One line for what runs for the switch, and its tone. */
export function homekitStateText(view: HomeKitView): { text: string; tone: Tone } {
  if (!view.enabled) return { text: "Off", tone: "off" };
  if (view.running) {
    const inputs = `${view.inputs} ${view.inputs === 1 ? "activity" : "activities"}`;
    return { text: `In Apple Home on port ${view.port ?? "?"} (${inputs})`, tone: "ok" };
  }
  if (view.last_error) {
    const retry = view.next_retry_at ? `; next try at ${formatWhen(view.next_retry_at)}` : "";
    return { text: `Could not start: ${view.last_error}${retry}`, tone: "err" };
  }
  if (view.waiting) return { text: "Starts once the hub has shown its activities", tone: "warn" };
  return { text: "Starting…", tone: "warn" };
}

/** The pairing line. */
export function pairingText(view: HomeKitView): string {
  if (!view.paired) return "Not paired yet";
  return view.controllers === 1 ? "Paired with Apple Home" : `Paired with Apple Home (${view.controllers} controllers)`;
}

/** The QR code's dark modules for an `X-HM://` payload (alphanumeric mode, error correction M). */
export function qrModules(payload: string): boolean[][] {
  const code = qrcode(0, "M");
  // X-HM payloads are upper-case letters, digits, ':' and '/': QR's alphanumeric set.
  code.addData(payload, /^[0-9A-Z $%*+\-./:]*$/.test(payload) ? "Alphanumeric" : "Byte");
  code.make();
  const size = code.getModuleCount();
  return Array.from({ length: size }, (_row, r) => Array.from({ length: size }, (_col, c) => code.isDark(r, c)));
}

export class SbPanelHomeKit extends LitElement {
  static properties = {
    api: { attribute: false },
    ctx: { attribute: false },
    available: { attribute: false },
    _view: { state: true },
    _setup: { state: true },
    _setupError: { state: true },
    _busy: { state: true },
    _confirmReset: { state: true },
    _error: { state: true },
  };

  static styles = [
    PANEL_BASE_CSS,
    css`
      :host { display: block; }
      .intro { margin: 0 0 12px; font-size: 13px; line-height: 1.55; max-width: 720px; }
      .facts { display: grid; grid-template-columns: repeat(auto-fill, minmax(200px, 1fr)); gap: 10px 18px; margin: 6px 0 14px; padding: 0; }
      .facts dt { color: var(--sbp-muted); font-size: 11px; text-transform: uppercase; letter-spacing: 0.05em; margin-bottom: 2px; }
      .facts dd { margin: 0; font-size: 13px; overflow-wrap: anywhere; }
      .pairing { display: flex; flex-wrap: wrap; gap: 18px; align-items: flex-start; margin: 4px 0 14px; }
      .qr { width: 168px; height: 168px; padding: 10px; border-radius: 10px; background: #fff; flex: none; }
      .qr svg { display: block; width: 100%; height: 100%; }
      .steps { margin: 0; padding-left: 18px; font-size: 13px; line-height: 1.6; max-width: 460px; }
      .code { font-size: 26px; font-weight: 650; letter-spacing: 0.08em; margin: 2px 0 8px; }
      .confirm { flex: 1 0 100%; margin: 0 0 4px; font-size: 13px; line-height: 1.5; }
      .note { color: var(--sbp-muted); font-size: 12px; line-height: 1.5; margin: 10px 0 0; max-width: 720px; }
    `,
  ];

  api!: PanelApi;
  ctx: HubContext | null = null;
  /** The server offers HomeKit (`homekit` in `GET /server` features). */
  available = true;
  private _view: HomeKitView | null = null;
  private _setup: HomeKitSetup | null = null;
  private _setupError = "";
  private _busy = false;
  private _confirmReset = false;
  private _error = "";
  private _hubId = "";
  private _seq = 0;
  private _timer: ReturnType<typeof setTimeout> | null = null;

  disconnectedCallback(): void {
    super.disconnectedCallback();
    this._stopPolling();
  }

  protected willUpdate(changed: PropertyValues): void {
    const hubId = this.ctx?.hub?.hub_id ?? "";
    if (hubId !== this._hubId || changed.has("api")) {
      this._hubId = hubId;
      this._view = null;
      this._setup = null;
      this._setupError = "";
      this._confirmReset = false;
      this._error = "";
      this._stopPolling();
      if (hubId && this.api && this.available) void this._load();
    }
  }

  // -- reads -----------------------------------------------------------------

  private async _load(): Promise<void> {
    const hubId = this._hubId;
    const seq = ++this._seq;
    try {
      const response = await this.api.homekit(hubId);
      if (seq !== this._seq || hubId !== this._hubId) return;
      if (!response.ok) {
        this._error = problemText(response);
        return;
      }
      this._error = "";
      this._view = response.body;
      if (this._view && this._view.enabled && !this._view.paired && !this._setup && !this._setupError) await this._loadSetup();
    } catch (err) {
      if (seq === this._seq) this._error = String(err);
    } finally {
      if (seq === this._seq) this._schedulePoll();
    }
  }

  private async _loadSetup(): Promise<void> {
    const hubId = this._hubId;
    const response = await this.api.homekitSetup(hubId);
    if (hubId !== this._hubId) return;
    if (response.ok && response.body) {
      this._setup = response.body;
      this._setupError = "";
    } else if (response.status === 401 || response.status === 403) {
      this._setupError = "Sign in to see the setup code.";
    } else {
      this._setupError = problemText(response);
    }
  }

  /** While the TV waits for a pairing (or for its hub), re-read so the page moves on by itself. */
  private _schedulePoll(): void {
    this._stopPolling();
    const view = this._view;
    if (!view || !view.enabled || (view.running && view.paired)) return;
    this._timer = setTimeout(() => { this._timer = null; void this._load(); }, PAIRING_POLL_MS);
  }

  private _stopPolling(): void {
    if (this._timer !== null) {
      clearTimeout(this._timer);
      this._timer = null;
    }
  }

  // -- actions ---------------------------------------------------------------

  private _message(text: string, ok = true): void {
    this.dispatchEvent(new CustomEvent("sb-message", { detail: { text, ok }, bubbles: true, composed: true }));
  }

  private async _setEnabled(enabled: boolean): Promise<void> {
    const hubId = this._hubId;
    if (!hubId || this._busy) return;
    this._busy = true;
    try {
      const response = await this.api.setHomeKit(hubId, enabled);
      if (response.ok && response.body) {
        this._view = response.body;
        this._message(`${hubId}: ${enabled ? "shown in Apple Home" : "no longer shown in Apple Home (pairings kept)"}`);
        if (enabled && !response.body.paired && !this._setup) await this._loadSetup();
      } else this._message(`${hubId}: ${problemText(response)}`, false);
    } catch (err) {
      this._message(String(err), false);
    } finally {
      this._busy = false;
      this._schedulePoll();
    }
  }

  private async _reset(): Promise<void> {
    const hubId = this._hubId;
    if (!hubId || this._busy) return;
    if (!this._confirmReset) {
      this._confirmReset = true;
      return;
    }
    this._busy = true;
    try {
      const response = await this.api.resetHomeKit(hubId);
      if (response.ok && response.body) {
        this._view = response.body;
        this._setup = null;
        this._setupError = "";
        this._message(`${hubId}: Apple Home pairings forgotten`);
        if (response.body.enabled) await this._loadSetup();
      } else this._message(`${hubId}: ${problemText(response)}`, false);
    } catch (err) {
      this._message(String(err), false);
    } finally {
      this._busy = false;
      this._confirmReset = false;
      this._schedulePoll();
    }
  }

  // -- render ----------------------------------------------------------------

  render(): TemplateResult {
    return html`<div class="panel" id="homekit">${this._renderBody()}</div>`;
  }

  private _renderBody(): TemplateResult {
    const hub = this.ctx?.hub ?? null;
    if (!hub) return html`<div class="hint">No hub selected. Pick one in the hub picker.</div>`;
    if (!this.available) {
      return html`<div class="hint" id="homekit-unavailable">This server was installed without HomeKit support (the HAP-python package), so Apple Home is not available.</div>`;
    }
    const view = this._view;
    const intro = html`<p class="intro">Show <b>${hubDisplayName(hub)}</b> in Apple Home as a TV. Its activities become the TV's inputs, the power button starts the last activity used or powers the activity off, and the iPhone's Control Center Remote and volume buttons control the activity that is running. What the physical remote starts shows in Apple Home too.</p>`;
    if (!view) {
      return html`${intro}${this._error ? html`<div class="hint tone-err" id="homekit-error">${this._error}</div>` : html`<div class="hint">Loading…</div>`}`;
    }
    const { text, tone } = homekitStateText(view);
    const facts: [string, TemplateResult | string][] = [
      ["state", html`<span class="tone-${tone}" id="homekit-state">${text}</span>`],
      ["pairing", html`<span id="homekit-pairing">${pairingText(view)}</span>`],
      ["name in Apple Home", view.name ?? hubDisplayName(hub)],
    ];
    return html`
      ${intro}
      <dl class="facts">${facts.map(([k, v]) => html`<div><dt>${k}</dt><dd>${v}</dd></div>`)}</dl>
      ${view.enabled && !view.paired ? this._renderPairing() : nothing}
      <div class="actions" id="homekit-actions">
        ${this._confirmReset ? html`
          <p class="confirm" id="homekit-reset-question">Forget every Apple Home pairing of this hub? The TV gets a new identity: Apple Home shows the old one as not responding, so remove it there and add the TV again with the same setup code.</p>
          <button class="danger" id="homekit-reset-confirm" ?disabled=${this._busy} @click=${() => this._reset()}>${this._busy ? "Resetting…" : "Forget pairings"}</button>
          <button ?disabled=${this._busy} @click=${() => { this._confirmReset = false; }}>Cancel</button>
        ` : html`
          <button class=${view.enabled ? "" : "primary"} id="homekit-toggle" ?disabled=${this._busy}
            @click=${() => this._setEnabled(!view.enabled)}>${view.enabled ? "Stop showing in Apple Home" : "Show in Apple Home"}</button>
          ${view.paired ? html`<button class="danger" id="homekit-reset" ?disabled=${this._busy} @click=${() => this._reset()}>Forget pairings…</button>` : nothing}
        `}
      </div>
      <p class="note">Apple devices connect to this server on TCP port ${view.port || "21064 or the next free one"}; allow it through the firewall of the machine the server runs on. Apple Home calls the TV an "Uncertified Accessory"; that is expected, choose Add Anyway. Automations and control away from home need an Apple TV or HomePod as a home hub.</p>
    `;
  }

  private _renderPairing(): TemplateResult {
    const setup = this._setup;
    if (!setup) {
      return this._setupError
        ? html`<div class="hint" id="homekit-setup-error">${this._setupError}</div>`
        : html`<div class="hint">Loading the setup code…</div>`;
    }
    return html`
      <div class="pairing" id="homekit-pairing-card">
        <div class="qr" aria-label="Setup QR code">${this._renderQr(setup.setup_uri)}</div>
        <div>
          <div class="code mono" id="homekit-setup-code">${setup.setup_code}</div>
          <ol class="steps">
            <li>Open the Home app on an iPhone or iPad on the same network.</li>
            <li>Tap <b>+</b>, then <b>Add Accessory</b>, and scan this QR code. If the code cannot be scanned, choose <b>More options</b> and type the 8 digits.</li>
            <li>When Apple Home warns about an uncertified accessory, choose <b>Add Anyway</b>.</li>
          </ol>
        </div>
      </div>
    `;
  }

  private _renderQr(payload: string): TemplateResult {
    let modules: boolean[][];
    try {
      modules = qrModules(payload);
    } catch {
      return html`<span class="hint">QR code unavailable</span>`;
    }
    const size = modules.length;
    const quiet = 2;
    const cells = [];
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        if (modules[r][c]) cells.push(`M${c + quiet} ${r + quiet}h1v1h-1z`);
      }
    }
    const box = size + quiet * 2;
    return html`<svg viewBox="0 0 ${box} ${box}" shape-rendering="crispEdges" role="img" aria-label=${payload}>
      ${svg`<path d=${cells.join("")} fill="#000"></path>`}
    </svg>`;
  }
}

export function defineHomeKitView(): void {
  if (!customElements.get(HOMEKIT_VIEW_TAG)) customElements.define(HOMEKIT_VIEW_TAG, SbPanelHomeKit);
}
