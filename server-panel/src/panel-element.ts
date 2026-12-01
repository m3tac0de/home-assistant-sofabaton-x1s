// The control panel's shell (docs/internal/server-panel-state-plan.md,
// decisions 3, 9, 10, 11, 14): one narrow-first column with a sticky top
// dock (brand, hub picker, cog menu, tabs and subtabs), the mounted view
// (under a scrim while the hub is unavailable; a busy hub is the views' to
// show, as on the HA card), and the bottom dock fixed at the viewport's bottom. It renders the store's snapshot
// and coordinates the hub picker's transient forms and actions. The store owns
// the hub list, the selection, the route and the resync points; the
// shell mirrors the route into the URL hash and forwards the views'
// events (sb-message, sb-hubs-changed, sb-navigate).
// The views render under Lit's cache(): a tab's element survives switching
// away, so coming back paints its last content at once instead of a
// placeholder and a re-read. Each view's own change tracking (the hub's
// last_job, which the store patches from the stream the moment a job ends)
// decides on re-attach whether to read again.
// It also owns access (docs/internal/sofabaton-x-server-auth-plan.md,
// section 8): it asks GET /auth before anything else, shows the sign-in
// wall to a signed-out browser of a claimed server (the store is not
// connected until then), the setup banner and dialog on an unclaimed one,
// and the sign-in overlay when a session ends mid-work (a 401 from any
// call, or the stream's `auth` server event), over the mounted view.

import { LitElement, html, css, nothing, type TemplateResult } from "lit";
import { cache } from "lit/directives/cache.js";

import { renderBottomDock, type DockLink } from "./components/bottom-dock";
import { HUB_PICKER_CSS, renderHubPicker, type HubAction } from "./components/hub-picker";
import { renderTabBar } from "./components/tab-bar";
import { PanelApi, problemText, serverBaseFromPanelUrl, type AuthStatus, type HubCreate, type HubView, type Problem } from "./panel-api";
import { actionOutcome, hubDisplayName } from "./panel-state";
import { hubContextFor, type HubContext } from "./panel-context";
import { hashFor, hubRoute, parseRoute, routeScope, toolRoute, type HubTab, type Route, type ToolPage } from "./panel-route";
import { connectivityFor, dockModel, hasDirtyDraft, selectedHub, selectedRuntime } from "./panel-selectors";
import { PanelStore, type PanelSnapshot } from "./panel-store";
import { PanelStream, type StreamMessage } from "./panel-stream";
import { PANEL_BASE_CSS } from "./panel-styles";
import type { SbPanelEntityEditor } from "./views/entity-editor-base";
import type { SbPanelRemote } from "./views/remote-view";
import type { SbPanelWifiDevices } from "./views/wifi-devices-view";

export const PANEL_TAG = "sofabaton-server-panel";

const README = "https://github.com/m3tac0de/home-assistant-sofabaton-x1s/blob/main/sofabaton-x-server/README.md";
const DOC_LINKS: Record<HubTab, DockLink> = {
  hub: { href: `${README}#control-panel`, label: "Control panel docs" },
  backup: { href: `${README}#ir-payloads-backup-restore`, label: "Backup and restore docs" },
  remote: { href: `${README}#web-remote`, label: "Web remote docs" },
  wifi: { href: `${README}#wifi-commands`, label: "Wifi Commands docs" },
};

const BANNER_DISMISSED_KEY = "sbp.accessBannerDismissed";

function storageOrNull(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export class SofabatonServerPanel extends LitElement {
  static properties = {
    _snapshot: { state: true },
    _pickerOpen: { state: true },
    _cogOpen: { state: true },
    _backupDirty: { state: true },
    _wifiDirty: { state: true },
    _wifiCanSync: { state: true },
    _layoutDirty: { state: true },
    _dockConfirm: { state: true },
    _dockDetails: { state: true },
    _leaveAsk: { state: true },
    _pickerManual: { state: true },
    _pickerActionsHubId: { state: true },
    _pickerConfirmRemove: { state: true },
    _pickerBusy: { state: true },
    _pickerAdding: { state: true },
    _pickerScanning: { state: true },
    _pickerError: { state: true },
    _auth: { state: true },
    _authPhase: { state: true },
    _authDialog: { state: true },
    _bannerDismissed: { state: true },
  };

  static styles = [
    PANEL_BASE_CSS,
    css`
      :host { display: block; min-height: 100%; background: var(--sbp-bg); container-type: inline-size; }
      /* The column sits on a tinted well, as the remote card does in the Remote view: the well is the page's height (the
         host's is the viewport's), so it stays under the column however far the page scrolls; a soft accent glow at the top.
         The frame ring and lift come on wide viewports, where the well shows (below). */
      .well { --well-ring: color-mix(in srgb, var(--sbp-line) 80%, transparent); min-height: 100dvh; background: radial-gradient(1100px 480px at 50% 0, rgba(var(--sbp-accent-rgb), 0.09), transparent 70%), color-mix(in srgb, var(--sbp-text) 5%, var(--sbp-bg)); }
      .page {
        --dock-surface: linear-gradient(180deg, color-mix(in srgb, var(--sbp-accent) 8%, var(--sbp-panel)), color-mix(in srgb, var(--sbp-accent) 4%, var(--sbp-panel)));
        --page-gutter: 16px;
        /* The space above the subtab row and under the view: the same on both sides, so the panel sits evenly between the docks. */
        --view-gap: 10px;
        max-width: 1040px; min-height: 100dvh; margin: 0 auto;
        padding: 0 var(--page-gutter) calc(var(--bottom-dock-height, 56px) + var(--view-gap));
        background: var(--sbp-bg);
      }
      button:focus-visible, a:focus-visible { outline: 2px solid var(--sbp-accent); outline-offset: -3px; }

      /* -- top dock -------------------------------------------------------- */
      /* The dock's lower band, where the subtab row sits, shares the page's background with the area under it; only the two tab rows carry the panel colour. */
      .top-dock { position: sticky; top: 0; z-index: 40; margin: 0 calc(-1 * var(--page-gutter)); padding: env(safe-area-inset-top, 0px) var(--page-gutter) 0; background: var(--sbp-bg); }
      .top-row { position: relative; display: flex; align-items: center; gap: 12px; min-height: 48px; margin: 0 calc(-1 * var(--page-gutter)); padding: 6px var(--page-gutter); background: var(--dock-surface); border-bottom: 1px solid var(--sbp-line); }
      .brand { display: flex; align-items: center; gap: 8px; flex: 0 0 auto; }
      .brand b { font-size: 12px; font-weight: 700; letter-spacing: 0.08em; white-space: nowrap; }
      .brand-caption { color: var(--sbp-muted); font-size: 11px; white-space: nowrap; }
      .picker-slot { flex: 1 1 auto; min-width: 0; display: flex; justify-content: flex-end; }
      .stream { display: inline-flex; align-items: center; gap: 6px; color: var(--sbp-muted); font-size: 11px; }

      .hub-picker { position: relative; max-width: 100%; }
      .hub-picker-btn { display: flex; align-items: center; gap: 6px; max-width: min(100%, 360px); min-height: 36px; border: 1px solid var(--sbp-line); border-radius: 999px; padding: 0 12px 0 10px; background: var(--sbp-panel); color: var(--sbp-text); user-select: none; }
      button.hub-picker-btn { cursor: pointer; }
      button.hub-picker-btn:hover, button.hub-picker-btn.is-open { border-color: var(--sbp-accent); }
      .chip-prefix { flex: 0 0 auto; font-size: 10px; font-weight: 700; letter-spacing: 0.08em; text-transform: uppercase; color: var(--sbp-muted); }
      .chip-name { font-size: 12px; font-weight: 600; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .chip-arrow { flex: 0 0 auto; width: 16px; height: 16px; color: var(--sbp-muted); }

      .menu { position: absolute; top: calc(100% + 4px); right: 0; z-index: 40; display: flex; flex-direction: column; min-width: 220px; max-width: calc(100vw - 48px); max-height: calc(100dvh - 160px); overflow-y: auto; overscroll-behavior: contain; padding: 4px 0; background: var(--sbp-panel); border: 1px solid var(--sbp-line); border-radius: var(--sbp-radius); box-shadow: 0 10px 24px rgba(0, 0, 0, 0.18); }
      .menu-item { display: flex; align-items: center; gap: 10px; width: 100%; min-height: 44px; padding: 8px 14px; border: 0; border-radius: 0; background: transparent; text-align: left; white-space: normal; }
      .menu-item:hover { background: var(--sbp-panel-2); border-color: transparent; }
      .menu-item.selected { background: rgba(var(--sbp-accent-rgb), 0.12); }
      .menu-main { display: flex; flex: 1; flex-direction: column; min-width: 0; gap: 3px; }
      .menu-title { font-size: 13px; font-weight: 600; overflow-wrap: anywhere; }
      .menu-sub { font-size: 11px; color: var(--sbp-muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .menu-sep { border-top: 1px solid var(--sbp-line); margin: 4px 0; }
      .badge { display: inline-block; min-width: 18px; padding: 0 5px; border-radius: 9px; background: var(--sbp-panel-2); color: var(--sbp-muted); font-size: 11px; text-align: center; font-weight: 500; }

      .tabs { display: flex; align-items: stretch; gap: 2px; min-width: 0; margin: 0 calc(-1 * var(--page-gutter)); padding: 0 var(--page-gutter); border-bottom: 1px solid var(--sbp-line); background: var(--sbp-panel); }
      .tabs-scroll { display: flex; gap: 2px; flex: 1 1 auto; min-width: 0; overflow-x: auto; scrollbar-width: none; }
      .tabs-scroll::-webkit-scrollbar { display: none; }
      .tab-btn { position: relative; flex: 0 0 auto; border: 0; border-radius: 0; background: transparent; color: var(--sbp-muted); font-size: 14px; font-weight: 700; padding: 12px 16px; user-select: none; }
      .tab-btn:hover { color: var(--sbp-text); border-color: transparent; }
      .tab-btn.active { color: var(--sbp-text); box-shadow: inset 0 -3px 0 var(--sbp-accent); }
      .tab-menu { position: relative; flex: 0 0 auto; margin-left: auto; display: flex; }
      .tab-btn--menu { display: inline-flex; align-items: center; justify-content: center; gap: 4px; padding: 8px 12px 8px 10px; min-width: 44px; }
      .tab-btn--menu.is-open { color: var(--sbp-accent); }
      .cog-icon { width: 20px; height: 20px; }
      .cog-wrap { position: relative; display: inline-flex; }
      .leave-backdrop { position: fixed; inset: 0; z-index: 50; display: flex; align-items: center; justify-content: center; padding: 16px; background: rgba(0, 0, 0, 0.45); }
      .leave-dialog { width: min(420px, 100%); display: grid; gap: 10px; padding: 16px; border: 1px solid var(--sbp-line); border-radius: 14px; background: var(--sbp-panel); color: var(--sbp-text); box-shadow: 0 18px 40px rgba(0, 0, 0, 0.3); }
      .leave-title { font-weight: 700; }
      .leave-actions { display: flex; justify-content: flex-end; gap: 8px; }
      .update-dot { position: absolute; top: -2px; right: -3px; width: 8px; height: 8px; border-radius: 50%; background: var(--sbp-accent); box-shadow: 0 0 0 2px var(--sbp-panel); }
      .badge-update { background: rgba(var(--sbp-accent-rgb), 0.16); color: var(--sbp-accent); }
      .page { --connected-inline: 16px; --connected-radius: 21px; }
      /* The block space the shell adds around a view's content between the docks: the stage's padding, the view's
         bottom border, and the page's padding over the bottom dock. A view that fits itself between the docks (the
         Backup tab) subtracts it; keep it in step with those rules. */
      .page { --view-chrome-block: calc(12px + 16px + 1px + var(--view-gap)); }
      .subtabs { display: flex; align-items: stretch; min-height: 36px; overflow-x: auto; scrollbar-width: none; margin: var(--view-gap) var(--connected-inline) 0; border: 1px solid color-mix(in srgb, var(--sbp-line) 84%, transparent); border-radius: var(--connected-radius) var(--connected-radius) 0 0; overflow: hidden; background: linear-gradient(180deg, color-mix(in srgb, var(--sbp-panel) 96%, transparent), color-mix(in srgb, var(--sbp-panel-2) 68%, transparent)); box-shadow: 0 1px 0 rgba(255, 255, 255, 0.5); }
      .subtabs::-webkit-scrollbar { display: none; }
      .subtab-btn { flex: 1 1 0; min-width: 0; min-height: 36px; padding: 0 16px; border: 0; border-right: 1px solid color-mix(in srgb, var(--sbp-line) 86%, transparent); border-radius: 0; background: transparent; color: color-mix(in srgb, var(--sbp-muted) 88%, var(--sbp-text) 12%); font-size: 12px; letter-spacing: 0.05em; text-transform: uppercase; font-weight: 700; display: inline-flex; align-items: center; justify-content: center; gap: 6px; white-space: nowrap; }
      .subtab-label { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
      .subtab-icon { width: 18px; height: 18px; flex: 0 0 auto; }
      .subtab-count { flex: 0 0 auto; padding: 0 5px; border: 1px solid var(--sbp-line); border-radius: 999px; font-size: 9px; font-weight: 700; line-height: 1.2; background: color-mix(in srgb, var(--sbp-panel) 92%, transparent); }
      .subtab-btn:last-child { border-right: 0; }
      .subtab-btn:hover { color: var(--sbp-text); background: rgba(var(--sbp-accent-rgb), 0.05); }
      .subtab-btn.active { color: var(--sbp-text); background: transparent; box-shadow: inset 0 -3px 0 var(--sbp-accent); }

      /* -- the view and its scrim ------------------------------------------- */
      /* The view reaches down to the bottom dock's gap even when its content is short, as the card does in HA. */
      .view { position: relative; margin: 0 var(--connected-inline); min-height: max(40vh, calc(100dvh - var(--top-dock-height, 0px) - var(--bottom-dock-height, 0px) - var(--view-gap))); border: 1px solid color-mix(in srgb, var(--sbp-line) 84%, transparent); border-top: 0; border-radius: 0 0 var(--connected-radius) var(--connected-radius); background: radial-gradient(circle at top center, rgba(var(--sbp-accent-rgb), 0.05), transparent 48%), var(--sbp-panel); box-shadow: 0 8px 24px rgba(0, 0, 0, 0.03); }
      .stage { min-width: 0; padding: 12px 16px 16px; }
      /* No filter here: it would make the stage the containing block of the views' fixed dialogs and clip them. */
      /* An unavailable hub: the card's inline block in place of the view (never an overlay). */
      .blocked-state { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 8px; min-height: 220px; padding: 24px 16px; text-align: center; color: var(--sbp-muted); line-height: 1.6; }
      .blocked-state-title { color: var(--sbp-text); font-size: 16px; font-weight: 700; }
      .blocked-state-sub { max-width: 340px; font-size: 13px; }

      /* -- bottom dock -------------------------------------------------------- */
      /* The dock is the column's width, centred like it, not the viewport's. */
      .dock { position: fixed; left: 0; right: 0; bottom: 0; margin-inline: auto; max-width: 1040px; z-index: 30; background: var(--dock-surface); border-top: 1px solid var(--sbp-line); padding-bottom: env(safe-area-inset-bottom, 0px); box-shadow: 0 -3px 8px rgba(0, 0, 0, 0.03); overflow: hidden; }
      /* One row, always: the text takes what the actions and the pill leave and is cut with an ellipsis (its title
         carries the whole of it); nothing wraps and the dock keeps its height whatever it says. */
      .dock-inner { min-height: 48px; padding: 6px var(--page-gutter); display: flex; flex-wrap: nowrap; align-items: center; gap: 16px; }
      .dock-center { flex: 1 1 auto; min-width: 0; display: flex; justify-content: center; align-items: center; font-size: 12px; line-height: 1.5; }
      .dock-status, .dock-link { display: block; min-width: 0; max-width: 100%; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
      .dock-status.is-dismissable { cursor: pointer; border-radius: 4px; }
      .dock-status.is-dismissable:hover { text-decoration: underline; text-decoration-color: color-mix(in srgb, currentColor 50%, transparent); text-underline-offset: 2px; }
      .dock-status.is-dismissable:focus-visible { outline: 2px solid var(--sbp-accent); outline-offset: 2px; }
      .dock-details-dialog { width: min(480px, calc(100vw - 32px)); max-height: calc(100dvh - 32px); box-sizing: border-box; padding: 20px; border: 1px solid var(--sbp-line); border-radius: 14px; background: var(--sbp-panel); color: var(--sbp-text); overflow: auto; }
      .dock-details-dialog::backdrop { background: rgba(0, 0, 0, 0.45); }
      .dock-details-dialog pre { font: inherit; white-space: pre-wrap; overflow-wrap: anywhere; color: var(--sbp-muted); }
      .dock-link { font-size: 12px; color: var(--sbp-muted); text-decoration: none; }
      .dock-link:hover { color: var(--sbp-accent); }
      .dock-actions { display: flex; align-items: center; gap: 6px; }
      .dock-action { flex: 0 0 auto; min-height: 36px; }
      .dock--success, .dock--message { --dock-surface: color-mix(in srgb, var(--sbp-ok) 8%, var(--sbp-panel)); border-top-color: color-mix(in srgb, var(--sbp-ok) 40%, var(--sbp-line)); }
      .dock--error { --dock-surface: color-mix(in srgb, var(--sbp-err) 8%, var(--sbp-panel)); border-top-color: color-mix(in srgb, var(--sbp-err) 40%, var(--sbp-line)); }
      .dock--warn, .dock--dirty { --dock-surface: color-mix(in srgb, var(--sbp-warn) 8%, var(--sbp-panel)); border-top-color: color-mix(in srgb, var(--sbp-warn) 40%, var(--sbp-line)); }
      .dock--running .dock-status { color: var(--sbp-accent); font-weight: 600; }
      .dock--success .dock-status, .dock--message .dock-status { color: var(--sbp-ok); }
      .dock--error .dock-status { color: var(--sbp-err); }
      .dock--warn .dock-status { color: var(--sbp-text); }
      .dock--dirty .dock-status { color: var(--sbp-text); font-weight: 600; }
      .dock--neutral .dock-status, .dock--gate .dock-status, .dock--info .dock-status { color: var(--sbp-muted); }
      .dock-right { flex: 0 0 auto; display: flex; align-items: center; gap: 12px; }
      .dock-pill-pair { display: inline-flex; flex: 0 0 auto; border: 1px solid var(--sbp-line); border-radius: 999px; overflow: hidden; font-size: 10px; font-weight: 700; letter-spacing: 0.06em; text-transform: uppercase; background: var(--sbp-panel); }
      .dock-pill-half { padding: 4px 9px; color: var(--sbp-muted); }
      .dock-pill-half.on { background: rgba(var(--rgb-success-color, 67, 160, 71), 0.16); color: var(--sbp-ok); }
      .dock-pill-half + .dock-pill-half { border-left: 1px solid var(--sbp-line); }
      .dock-inner { position: relative; }
      .dock-progress { position: absolute; top: -1px; left: 0; height: 3px; border-radius: 2px; background: linear-gradient(90deg, rgba(var(--sbp-accent-rgb), 0.6), var(--sbp-accent) 45%, rgba(var(--sbp-accent-rgb), 0.75) 55%, var(--sbp-accent)); box-shadow: 0 0 8px rgba(var(--sbp-accent-rgb), 0.7); transition: width 180ms ease; animation: dockProgressPulse 1.4s ease-in-out infinite; }
      .dock-progress[data-indeterminate="true"] { width: 35% !important; animation: dockProgressIndeterminate 1.2s ease-in-out infinite, dockProgressPulse 1.4s ease-in-out infinite; }
      @keyframes dockProgressIndeterminate { 0% { transform: translateX(-100%); } 100% { transform: translateX(320%); } }
      @keyframes dockProgressPulse { 0%, 100% { filter: brightness(1); } 50% { filter: brightness(1.35); } }
      /* A press on the physical remote: one soft accent band sweeps the dock left to right, as in the HA card. */
      .dock-flash { position: absolute; inset: 0; pointer-events: none; overflow: hidden; }
      .dock-flash::before { content: ""; position: absolute; top: 0; bottom: 0; left: 0; width: 38%; background: linear-gradient(90deg, transparent 0%, rgba(var(--sbp-accent-rgb), 0.22) 35%, rgba(var(--sbp-accent-rgb), 0.38) 50%, rgba(var(--sbp-accent-rgb), 0.22) 65%, transparent 100%); transform: translateX(-100%); animation: dockPressWipe 720ms cubic-bezier(0.22, 0.61, 0.36, 1) 1 forwards; }
      @keyframes dockPressWipe { 0% { transform: translateX(-100%); opacity: 0; } 15% { opacity: 1; } 85% { opacity: 1; } 100% { transform: translateX(280%); opacity: 0; } }
      .stream.lost { color: var(--sbp-warn); }

      /* -- access ----------------------------------------------------------- */
      .access-banner { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; margin: 12px 16px 0; padding: 8px 12px; border: 1px solid color-mix(in srgb, var(--sbp-warn) 50%, var(--sbp-line)); border-radius: 12px; background: color-mix(in srgb, var(--sbp-warn) 9%, var(--sbp-panel)); font-size: 12px; line-height: 1.45; }
      .access-banner span { flex: 1 1 240px; min-width: 0; }
      .access-banner button { min-height: 32px; }
      .booting { min-height: 100dvh; display: flex; align-items: center; justify-content: center; color: var(--sbp-muted); font-size: 13px; }
      @media (prefers-reduced-motion: reduce) {
        .dock-progress, .dock-progress[data-indeterminate="true"] { animation: none; }
        .dock-flash::before { animation: none; opacity: 0; }
      }

      /* -- wide ---------------------------------------------------------------- */
      /* Past the column's width the well shows on both sides: the column and the fixed dock get the same 1px ring, so the
         docks read as the ends of one framed surface, and the column a lift off the well. The ring sits outside the
         1040px box on both, so they stay flush. */
      @container (min-width: 1041px) {
        .page { box-shadow: 0 0 0 1px var(--well-ring), 0 24px 80px -24px rgba(0, 0, 0, 0.28), 0 0 48px rgba(0, 0, 0, 0.05); }
        .dock { box-shadow: 0 0 0 1px var(--well-ring), 0 -3px 8px rgba(0, 0, 0, 0.03); }
      }

      /* -- narrow ------------------------------------------------------------- */
      @container (max-width: 600px) {
        /* A phone's dock has no room for it: Sync stays in the editor's header there. */
        #dock-sync { display: none; }
        .brand-caption { display: none; }
        .page { --page-gutter: 12px; --view-gap: 7px; }
        .top-row { gap: 8px; }
        .brand b { font-size: 10px; letter-spacing: 0.06em; }
        .hub-picker-btn { min-height: 40px; padding-inline: 9px; }
        .tab-btn { padding-inline: 6px; }
        .tabs-scroll { gap: 0; }
        .page { --connected-inline: 12px; }
        .subtabs { min-height: 34px; }
        /* Narrow: the label gets every pixel, as on the card; the icon is decorative. */
        .subtab-icon { display: none; }
        .subtab-btn { min-height: 34px; padding-inline: 8px; gap: 4px; letter-spacing: 0.04em; }
        .subtab-count { padding: 1px 5px; }
        .stage { padding: 12px 12px 12px; }
        .dock-inner { min-height: 52px; gap: 8px; }
        .dock-right { gap: 8px; }
        .dock-action { min-height: 40px; }
        .view { padding-top: 12px; }
        .page { --view-chrome-block: calc(12px + 12px + 12px + 1px + var(--view-gap)); }
      }
    `,
    HUB_PICKER_CSS,
  ];

  readonly api: PanelApi;
  readonly stream: PanelStream;
  readonly store: PanelStore;
  private _snapshot: PanelSnapshot;
  private _pickerOpen = false;
  private _cogOpen = false;
  /** The Backup tab's Edit section holds edits only a download keeps (its sb-backup-dirty). */
  private _backupDirty = false;
  /** The dock Discard waiting for its inline Yes/Keep (CR-R1-2). */
  private _dockConfirm: "apply" | "draft" | null = null;
  /** A move that waits on the panel's own leave dialog (CR-R1-2). */
  private _leaveAsk: { hubId?: string | null; route?: Route; kept?: boolean } | null = null;
  private _dockDetails: { label: string; detail: string } | null = null;
  /** The Wifi Devices view holds unsynced edits (its sb-view-dirty); leaving it asks first. */
  private _wifiDirty = false;
  /** The Wifi Device on screen can sync right now (the dock's Sync button). */
  private _wifiCanSync = false;
  /** The Remote > Layout document differs from the saved one (its sb-view-dirty, CR-F5a-4). */
  private _layoutDirty = false;
  private _pickerManual = false;
  private _pickerActionsHubId: string | null = null;
  private _pickerConfirmRemove: string | null = null;
  private _pickerBusy = new Set<string>();
  private _pickerAdding = false;
  private _pickerScanning = false;
  private _pickerError: string | null = null;
  /** GET /auth's answer; null while unknown (an older server, or not asked yet). */
  private _auth: AuthStatus | null = null;
  /** `checking` until GET /auth answers, `wall` for a signed-out browser of a claimed server, then `ready`. */
  private _authPhase: "checking" | "wall" | "ready" = "checking";
  /** The setup dialog (unclaimed) or the sign-in overlay (a session that ended mid-work). */
  private _authDialog: "setup" | "signin" | null = null;
  private _bannerDismissed = false;
  /** The account's name while signed in, to fill the sign-in form once signed out. */
  private _lastUsername = "";
  private _offAuthStream: (() => void) | null = null;
  private _unsubscribe: (() => void) | null = null;
  private _dockObserver: ResizeObserver | null = null;
  private readonly _onHashChange = () => {
    const parsed = parseRoute(location.hash);
    if (!parsed) {
      this._syncHash();
      return;
    }
    // Browser Back/Forward, the phone's back gesture or an edited URL: the
    // same leave guard as an in-panel move. If the user stays (or is asked),
    // put the address back to where the panel still is; a confirmed leave
    // navigates from the guard's callback.
    if (!this._confirmLeave({ route: parsed })) {
      history.replaceState(null, "", hashFor(this._snapshot.route));
      return;
    }
    this.store.navigate(parsed, { replace: true });
  };
  private readonly _onDocumentClick = (event: Event) => {
    if (!this._pickerOpen && !this._cogOpen) return;
    const path = event.composedPath();
    const inside = (id: string) => {
      const el = this.renderRoot.querySelector(`#${id}`);
      return Boolean(el && path.includes(el));
    };
    if (this._pickerOpen && !inside("hub-picker")) this._pickerOpen = false;
    if (this._cogOpen && !inside("cog")) this._cogOpen = false;
  };
  private readonly _onKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Escape") {
      if (this._pickerOpen) this.renderRoot.querySelector<HTMLButtonElement>("#hub-picker-btn")?.focus();
      this._pickerOpen = false;
      this._cogOpen = false;
    }
  };

  constructor() {
    super();
    this.api = new PanelApi(serverBaseFromPanelUrl(location.href));
    this.stream = new PanelStream({ apiRoot: this.api.apiRoot });
    this.store = new PanelStore({ api: this.api, stream: this.stream, storage: storageOrNull(), initialRoute: parseRoute(location.hash) });
    this._snapshot = this.store.snapshot;
    this.api.onSignedOut = () => void this._refreshAuth();
    try {
      this._bannerDismissed = storageOrNull()?.getItem(BANNER_DISMISSED_KEY) === "1";
    } catch {
      this._bannerDismissed = false;
    }
  }

  connectedCallback(): void {
    super.connectedCallback();
    this._unsubscribe = this.store.subscribe((snapshot) => {
      this._snapshot = snapshot;
      this._applyTheme();
      this._syncHash();
    });
    this._applyTheme();
    this._syncHash();
    window.addEventListener("hashchange", this._onHashChange);
    document.addEventListener("click", this._onDocumentClick);
    document.addEventListener("keydown", this._onKeyDown);
    this._offAuthStream = this.stream.onMessage((message) => this._onAuthStreamMessage(message));
    void this._bootAuth();
    void this.updateComplete.then(() => this._observeDocks());
  }

  /** The docks exist only once the panel renders (not under the sign-in wall). */
  private _observeDocks(): void {
    if (!this.isConnected) return;
    this._dockObserver?.disconnect();
    this._dockObserver = new ResizeObserver((entries) => {
      // Notices can wrap, actions can take a second row, and safe-area
      // padding varies by device. Reserve the actual height, not a guess.
      // The top dock's height is what a view's sticky headers (the Hub
      // tab's open drawer) pin under, since the page scrolls under it.
      for (const entry of entries) {
        const height = entry.borderBoxSize[0]?.blockSize ?? entry.target.getBoundingClientRect().height;
        this.style.setProperty(entry.target.id === "top-dock" ? "--top-dock-height" : "--bottom-dock-height", `${height}px`);
      }
    });
    for (const id of ["#bottom-dock", "#top-dock"]) {
      const dock = this.renderRoot.querySelector(id);
      if (dock) this._dockObserver.observe(dock);
    }
  }

  disconnectedCallback(): void {
    super.disconnectedCallback();
    window.removeEventListener("hashchange", this._onHashChange);
    document.removeEventListener("click", this._onDocumentClick);
    document.removeEventListener("keydown", this._onKeyDown);
    this._unsubscribe?.();
    this._unsubscribe = null;
    this._offAuthStream?.();
    this._offAuthStream = null;
    this._dockObserver?.disconnect();
    this._dockObserver = null;
    this.store.disconnect();
  }

  // -- access ---------------------------------------------------------------------

  private async _fetchAuth(): Promise<AuthStatus | null> {
    try {
      const response = await this.api.authStatus();
      if (response.body?.username) this._lastUsername = response.body.username;
      return response.ok && response.body ? response.body : null;
    } catch {
      return null;
    }
  }

  /** Before anything else: a signed-out browser of a claimed server gets only the sign-in. */
  private async _bootAuth(): Promise<void> {
    const auth = await this._fetchAuth();
    if (!this.isConnected) return;
    this._auth = auth;
    if (auth?.claimed && !auth.signed_in) {
      this._authPhase = "wall";
      return;
    }
    this._enterPanel();
  }

  private _enterPanel(): void {
    this._authPhase = "ready";
    this.store.connect();
    void this.updateComplete.then(() => this._observeDocks());
  }

  /** A 401, the stream's `auth` event, or the Access view: ask again, and show the sign-in if this browser lost its session. */
  private async _refreshAuth(): Promise<void> {
    const auth = await this._fetchAuth();
    if (!auth) return;
    this._auth = auth;
    if (auth.claimed && !auth.signed_in) {
      if (this._authPhase === "ready") this._authDialog = "signin";
    } else if (this._authDialog === "signin") {
      this._authDialog = null;
    }
  }

  private _onAuthStreamMessage(message: StreamMessage): void {
    if (message.data.type === "server_event" && message.data.kind === "auth") void this._refreshAuth();
  }

  private _onAuthChanged(event: CustomEvent<AuthStatus>): void {
    this._auth = event.detail;
    if (event.detail.username) this._lastUsername = event.detail.username;
    this._authDialog = null;
    if (this._authPhase !== "ready") this._enterPanel();
    else void this.store.refreshAll();
  }

  private async _signOut(): Promise<void> {
    this._cogOpen = false;
    try {
      await this.api.signOut();
    } catch {
      // the cookie is the server's to drop; the wall below asks again either way
    }
    this.store.disconnect();
    this._auth = this._auth ? { ...this._auth, signed_in: false, username: null, via: null } : null;
    this._authDialog = null;
    this._authPhase = "wall";
  }

  private _dismissBanner(): void {
    this._bannerDismissed = true;
    try {
      storageOrNull()?.setItem(BANNER_DISMISSED_KEY, "1");
    } catch {
      // private mode: the banner comes back next time, nothing else
    }
  }

  private _renderAccessBanner(): TemplateResult | typeof nothing {
    const auth = this._auth;
    if (!auth || auth.claimed || this._bannerDismissed) return nothing;
    return html`<div class="access-banner" id="access-banner" role="note">
      <span><b>Access is not set up.</b> Anyone on your network can change this server's hubs and settings.</span>
      <button class="small primary" id="access-banner-setup" type="button" @click=${() => { this._authDialog = "setup"; }}>Set up access</button>
      <button class="small" id="access-banner-dismiss" type="button" @click=${this._dismissBanner}>Not now</button>
    </div>`;
  }

  private _renderAuthDialog(): TemplateResult | typeof nothing {
    if (!this._authDialog) return nothing;
    return html`<sb-panel-auth .api=${this.api} mode=${this._authDialog} variant="dialog" .username=${this._auth?.username || this._lastUsername}
      @sb-auth-changed=${this._onAuthChanged} @sb-auth-cancel=${() => { this._authDialog = null; }}></sb-panel-auth>`;
  }

  // -- state --------------------------------------------------------------------

  get selectedHub(): HubView | null {
    return selectedHub(this._snapshot);
  }

  get route(): Route {
    return this._snapshot.route;
  }

  private _syncHash(): void {
    const want = hashFor(this._snapshot.route);
    if (location.hash === want) return;
    if (this._snapshot.routeReplace) history.replaceState(null, "", want);
    else location.hash = want;
  }

  private _applyTheme(): void {
    // The palette pins light or dark with data-theme on <html>; "auto" removes it.
    const theme = this._snapshot.theme;
    if (theme === "auto") delete document.documentElement.dataset.theme;
    else if (document.documentElement.dataset.theme !== theme) document.documentElement.dataset.theme = theme;
  }

  /** Leaving the draft's screen or its hub with unsaved work asks first (decision 8); nothing is lost either way.
   *  An open editor asks with the card's own "Unsynced changes" dialog and finishes the move itself (device editor plan, decision 3). */
  private _confirmLeave(target: { hubId?: string | null; route?: Route }): boolean {
    if (this._wifiDirty && this._snapshot.route.kind === "hub" && this._snapshot.route.tab === "wifi") {
      // The draft lives in the view: the view asks (the card's dialog) and finishes the move itself.
      const current = this._snapshot.route;
      const staying = target.route?.kind === "hub" && target.route.tab === "wifi" && target.route.item === current.item && target.hubId === undefined;
      const view = this.renderRoot.querySelector<SbPanelWifiDevices>("sb-panel-wifi-devices");
      if (!staying && view && view.hasUnsyncedChanges()) {
        view.askToLeave(() => {
          this._wifiDirty = false;
          if (target.route) this.store.navigate(target.route);
          else if (target.hubId !== undefined) this.store.selectHub(target.hubId);
        });
        return false;
      }
    }
    if (this._layoutDirty && this._snapshot.route.kind === "hub" && this._snapshot.route.tab === "remote") {
      // The unsaved layout lives in the view, not in the draft slot: a hub
      // switch or another tab would drop it (CR-F5a-4).
      const staying = target.route?.kind === "hub" && target.route.tab === "remote" && target.hubId === undefined;
      const view = this.renderRoot.querySelector<SbPanelRemote>("sb-panel-remote");
      if (!staying && view && view.hasUnsyncedChanges()) {
        this._leaveAsk = { ...target, kept: false };
        return false;
      }
    }
    const runtime = selectedRuntime(this._snapshot);
    if (!runtime || !hasDirtyDraft(runtime)) return true;
    const scope = runtime.draft!.scope;
    const current = this._snapshot.route;
    const currentScope = current.kind === "hub" ? routeScope(current) : null;
    if (currentScope !== scope) return true;                       // not on the draft's screen: nothing to interrupt
    const leavingHub = target.hubId !== undefined && target.hubId !== runtime.hub.hub_id;
    const targetScope = target.route ? routeScope(target.route) : null;
    const leavingScope = targetScope !== null && targetScope !== scope;
    if (!leavingHub && !leavingScope) return true;
    const editor = this.renderRoot.querySelector<SbPanelEntityEditor>("sb-panel-device-editor, sb-panel-activity-editor");
    if (editor && editor.hasUnsyncedChanges()) {
      editor.askToLeave(() => {
        if (target.route) this.store.navigate(target.route);
        else if (target.hubId !== undefined) this.store.selectHub(target.hubId);
      });
      return false;
    }
    // A draft with no editor to ask (for example one waiting for a refresh):
    // the panel asks with its own dialog, never a native confirm(), which
    // answers "cancel" wherever dialogs are suppressed (CR-R1-2, L-S5).
    this._leaveAsk = target;
    return false;
  }

  private async _showDockDetails(label: string, detail: string): Promise<void> {
    this._dockDetails = { label, detail };
    await this.updateComplete;
    this.renderRoot.querySelector<HTMLDialogElement>("#dock-details-dialog")?.showModal();
  }

  private _renderDockDetails(): TemplateResult | typeof nothing {
    if (!this._dockDetails) return nothing;
    return html`<dialog class="dock-details-dialog" id="dock-details-dialog" aria-labelledby="dock-details-title"
      @close=${() => { this._dockDetails = null; }}>
      <h2 id="dock-details-title">${this._dockDetails.label}</h2>
      <pre>${this._dockDetails.detail}</pre>
      <form method="dialog"><button class="small" autofocus>Close</button></form>
    </dialog>`;
  }

  private _renderLeaveDialog(): TemplateResult | typeof nothing {
    const target = this._leaveAsk;
    if (!target) return nothing;
    const stay = () => {
      this._leaveAsk = null;
    };
    const leave = () => {
      this._leaveAsk = null;
      if (target.kept === false) this._layoutDirty = false;
      if (target.route) this.store.navigate(target.route);
      else if (target.hubId !== undefined) this.store.selectHub(target.hubId);
    };
    return html`
      <div class="leave-backdrop" @click=${stay}>
        <div class="leave-dialog" id="leave-dialog" role="alertdialog" aria-modal="true" aria-labelledby="leave-title"
          @click=${(event: Event) => event.stopPropagation()}
          @keydown=${(event: KeyboardEvent) => { if (event.key === "Escape") stay(); }}>
          <div class="leave-title" id="leave-title">You have unsaved changes here</div>
          <div class="hint">${target.kept === false ? "Leaving discards your layout changes." : "They are kept for when you come back."}</div>
          <div class="leave-actions">
            <button class="small" id="leave-stay" type="button" @click=${stay}>Stay</button>
            <button class="small primary" id="leave-go" type="button" @click=${leave}>Leave anyway</button>
          </div>
        </div>
      </div>`;
  }

  private _go(route: Route): void {
    this._pickerOpen = false;
    this._cogOpen = false;
    if (!this._confirmLeave({ route })) return;
    this.store.navigate(route);
  }

  private _goTab(tab: HubTab): void {
    const current = this._snapshot.route;
    const sub = current.kind === "hub" && current.tab === tab ? current.sub : undefined;
    this._go(hubRoute(null, tab, sub));
  }

  private _goSub(sub: string): void {
    const current = this._snapshot.route;
    this._go(current.kind === "hub" ? hubRoute(null, current.tab, sub) : toolRoute(current.page, sub));
  }

  private _goPage(page: ToolPage): void {
    this._go(toolRoute(page));
  }

  // -- hub picker ---------------------------------------------------------------------

  private _togglePicker(): void {
    this._pickerOpen = !this._pickerOpen;
    this._cogOpen = false;
    if (this._pickerOpen) {
      this._pickerManual = false;
      this._pickerActionsHubId = null;
      this._pickerConfirmRemove = null;
      this._pickerError = null;
      void this.store.refreshSeen();
      void this._scanPicker();
    }
  }

  private _pickerMessage(text: string, ok = true): void {
    this._pickerError = ok ? null : text;
    this.store.say(text, ok);
  }

  private async _scanPicker(): Promise<void> {
    if (this._pickerScanning) return;
    this._pickerScanning = true;
    this._pickerError = null;
    try {
      const response = await this.api.scan(5);
      if (!response.ok) this._pickerMessage(problemText(response), false);
      await this.store.refreshSeen();
    } catch (err) {
      this._pickerMessage(`Could not scan for hubs: ${String(err)}`, false);
    } finally {
      this._pickerScanning = false;
    }
  }

  private async _pickerAct(hub: HubView, action: HubAction): Promise<void> {
    const id = hub.hub_id;
    if (this._pickerBusy.has(id)) return;
    // Removal asks inline first (never a native confirm(): suppressed
    // dialogs answer "cancel" silently); the confirm button calls back here.
    if (action === "remove" && this._pickerConfirmRemove !== id) {
      this._pickerConfirmRemove = id;
      return;
    }
    this._pickerBusy = new Set(this._pickerBusy).add(id);
    this._pickerError = null;
    try {
      const response = action === "remove" ? await this.api.removeHub(id) : action === "enable" ? await this.api.enableHub(id) : await this.api.disableHub(id);
      this._pickerMessage(`${hubDisplayName(hub)}: ${response.ok ? actionOutcome(action, hub) : problemText(response)}`, response.ok);
      await this.store.refreshAll();
      if (response.ok && action === "remove") {
        this._pickerActionsHubId = null;
        await this.updateComplete;
        this.renderRoot.querySelector<HTMLButtonElement>("#hub-picker-btn")?.focus();
      }
    } catch (err) {
      this._pickerMessage(String(err), false);
      await this.store.refreshAll();
    } finally {
      const busy = new Set(this._pickerBusy);
      busy.delete(id);
      this._pickerBusy = busy;
      if (action === "remove") this._pickerConfirmRemove = null;
    }
  }

  private async _pickerAdd(body: HubCreate): Promise<void> {
    if (this._pickerAdding) return;
    const selectionBefore = this._snapshot.selectedHubId;
    const routeBefore = hashFor(this._snapshot.route);
    this._pickerAdding = true;
    this._pickerError = null;
    try {
      const response = await this.api.addHub(body);
      let hubId: string | null = null;
      if (response.status === 201 && response.body) {
        hubId = response.body.hub_id;
        this._pickerMessage(`added ${hubId}${response.body.enabled ? "" : " (disabled)"}`);
      } else if (response.status === 503 && (response.body as unknown as Problem | null)?.type === "hub_start_failed") {
        const problem = response.body as unknown as Problem;
        hubId = problem.hub_id || body.host;
        this._pickerMessage(`${hubId} is registered but its proxy did not start: ${problem.detail ?? ""}. Fix the cause and press Retry start.`, false);
        this._pickerActionsHubId = hubId;
      } else {
        this._pickerMessage(problemText(response), false);
      }
      await this.store.refreshAll();
      if (hubId) {
        const registrationId = hubId;
        // Initial sync may have re-keyed an address registration before the list returned.
        hubId = this._snapshot.hubs.find((r) => r.hub.hub_id === hubId || r.hub.config.host === body.host)?.hub.hub_id ?? hubId;
        this._pickerManual = false;
        if (this._pickerActionsHubId === registrationId) this._pickerActionsHubId = hubId;
        // Respect both unsaved work and navigation made while registration was pending.
        if ((!selectionBefore || this._snapshot.selectedHubId === selectionBefore) && hashFor(this._snapshot.route) === routeBefore) {
          if (this._confirmLeave({ hubId })) this.store.selectHub(hubId);
          else this._pickerOpen = false;
        }
        await this.updateComplete;
        const target = Array.from(this.renderRoot.querySelectorAll<HTMLButtonElement>(".hub-option")).find((el) => el.dataset.hub === hubId);
        target?.focus();
      }
    } catch (err) {
      this._pickerMessage(String(err), false);
      await this.store.refreshAll();
    } finally {
      this._pickerAdding = false;
    }
  }

  private _pickerSubmit(event: Event): void {
    event.preventDefault();
    const form = event.currentTarget as HTMLFormElement;
    const values = new FormData(form);
    const host = String(values.get("host") ?? "").trim();
    if (!host) return;
    const name = String(values.get("name") ?? "").trim();
    void this._pickerAdd({ host, ...(name ? { name } : {}), enabled: !values.has("disabled") });
  }

  private async _showManual(show: boolean): Promise<void> {
    this._pickerManual = show;
    this._pickerError = null;
    await this.updateComplete;
    this.renderRoot.querySelector<HTMLElement>(show ? "#add-host" : "#hub-picker-manual")?.focus();
  }

  private async _pickerKeyDown(event: KeyboardEvent): Promise<void> {
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key) || event.target instanceof HTMLInputElement) return;
    event.preventDefault();
    if (!this._pickerOpen) this._togglePicker();
    await this.updateComplete;
    const buttons = Array.from(this.renderRoot.querySelectorAll<HTMLButtonElement>("#hub-picker-menu button:not(:disabled)"));
    if (!buttons.length) return;
    const current = buttons.indexOf((this.renderRoot as ShadowRoot).activeElement as HTMLButtonElement);
    const index = event.key === "Home" ? 0 : event.key === "End" || (current < 0 && event.key === "ArrowUp") ? buttons.length - 1 :
      (current + (event.key === "ArrowDown" ? 1 : -1) + buttons.length) % buttons.length;
    buttons[index].focus();
  }

  // -- events from the views -----------------------------------------------------------

  private _onMessage(event: CustomEvent<{ text: string; ok: boolean }>): void {
    this.store.say(event.detail.text, event.detail.ok);
  }

  private _onHubsChanged(): void {
    void this.store.refreshAll();
  }

  private _onNavigate(event: CustomEvent<{ tab?: HubTab; sub?: string; page?: ToolPage; entity?: number; item?: string }>): void {
    const d = event.detail;
    if (d.page) this._go(toolRoute(d.page, d.sub));
    else if (d.tab) this._go(hubRoute(null, d.tab, d.sub, d.entity, d.item));
  }

  // -- render ---------------------------------------------------------------------------

  private _renderView(ctx: HubContext): TemplateResult {
    const s = this._snapshot;
    const route = s.route;
    if (route.kind === "tool") {
      switch (route.page) {
        case "server":
          if (route.sub === "mqtt") {
            return html`<sb-panel-mqtt .api=${this.api} .auth=${this._auth} .stream=${this.stream} .reachable=${s.server.reachable}
              @sb-auth-setup=${() => { this._authDialog = "setup"; }}></sb-panel-mqtt>`;
          }
          if (route.sub === "access") {
            return html`<sb-panel-access .api=${this.api} .auth=${this._auth} .reachable=${s.server.reachable}
              @sb-auth-setup=${() => { this._authDialog = "setup"; }} @sb-auth-changed=${this._onAuthChanged} @sb-auth-refresh=${() => void this._refreshAuth()}></sb-panel-access>`;
          }
          return html`<sb-panel-server .api=${this.api} .info=${s.server.info} .error=${s.server.error} .reachable=${s.server.reachable} .streamOn=${s.stream.connected} .hubCount=${s.hubs.length}></sb-panel-server>`;
        case "debug":
          return route.sub === "events"
            ? html`<sb-panel-events .stream=${this.stream}></sb-panel-events>`
            : html`<sb-panel-api .api=${this.api} .ctx=${ctx} .operations=${s.operations} @sb-request-sent=${() => void this.store.refreshAll()}></sb-panel-api>`;
        default:
          if (route.sub === "homekit") {
            const features = s.server.info?.features;
            return html`<sb-panel-homekit .api=${this.api} .ctx=${ctx} .available=${!features || features.includes("homekit")}></sb-panel-homekit>`;
          }
          return html`<sb-panel-hubs .api=${this.api} .ctx=${ctx} .hubs=${s.hubs.map((r) => r.hub)} @sb-open-picker=${() => { if (!this._pickerOpen) this._togglePicker(); }}></sb-panel-hubs>`;
      }
    }
    switch (route.tab) {
      case "backup":
        return html`<sb-panel-backup .ctx=${ctx} .store=${this.store} .section=${route.sub} @sb-backup-dirty=${(event: CustomEvent<{ dirty: boolean }>) => { this._backupDirty = Boolean(event.detail?.dirty); }}></sb-panel-backup>`;
      case "wifi":
        return html`<sb-panel-wifi-devices .api=${this.api} .ctx=${ctx} .stream=${this.stream} .deviceKey=${route.item ?? null} @sb-view-dirty=${(event: CustomEvent<{ dirty: boolean; canSync?: boolean }>) => { this._wifiDirty = Boolean(event.detail?.dirty); this._wifiCanSync = Boolean(event.detail?.canSync); }}></sb-panel-wifi-devices>`;
      case "remote":
        return html`<sb-panel-remote .api=${this.api} .ctx=${ctx} .section=${route.sub} @sb-view-dirty=${(event: CustomEvent<{ dirty: boolean }>) => { this._layoutDirty = Boolean(event.detail?.dirty); }}></sb-panel-remote>`;
      default:
        if (route.entity !== undefined && route.sub === "devices") {
          return html`<sb-panel-device-editor .api=${this.api} .ctx=${ctx} .store=${this.store} .deviceId=${route.entity}></sb-panel-device-editor>`;
        }
        if (route.entity !== undefined && route.sub === "activities") {
          return html`<sb-panel-activity-editor .api=${this.api} .ctx=${ctx} .store=${this.store} .activityId=${route.entity}></sb-panel-activity-editor>`;
        }
        return html`<sb-panel-catalog .api=${this.api} .ctx=${ctx} .kind=${route.sub === "activities" ? "activity" : "device"}></sb-panel-catalog>`;
    }
  }

  protected willUpdate(): void {
    // A pending Discard belongs to the banner that asked; once the dock
    // shows something else (another hub, the apply resumed) it is dropped.
    if (!this._dockConfirm) return;
    const runtime = selectedRuntime(this._snapshot);
    const kind = dockModel(this._snapshot, runtime, { unsavedBackup: this._backupDirty, unsyncedWifi: false }).kind;
    const matches = this._dockConfirm === "apply" ? kind === "apply_stopped" : kind === "dirty";
    if (!matches) this._dockConfirm = null;
  }

  render(): TemplateResult {
    if (this._authPhase === "checking") return html`<div class="booting" id="auth-checking">Connecting…</div>`;
    if (this._authPhase === "wall") {
      return html`<sb-panel-auth .api=${this.api} mode="signin" variant="wall" .username=${this._auth?.username || this._lastUsername} @sb-auth-changed=${this._onAuthChanged}></sb-panel-auth>`;
    }
    const s = this._snapshot;
    const ctx = hubContextFor(s, this.api);
    const runtime = selectedRuntime(s);
    const route = s.route;
    const viewId = route.kind === "tool" ? `${route.page}-${route.sub}` : route.tab;
    // An unavailable hub shows the card's inline block in place of the view (its DOM is kept for when the
    // hub is back). A busy hub does not (the HA card's way): the views lock their own controls, the view
    // that started the job shows it, and the dock narrates it.
    const unavailable = ctx.interaction.kind === "blocked" && ctx.interaction.reason !== "job" && ctx.interaction.reason !== "local";
    const blocked = route.kind === "hub" && ctx.hub !== null && unavailable && ctx.interaction.kind === "blocked" ? ctx.interaction : null;
    const streamOn = s.stream.connected;
    // The stream down while REST answers: a hint, nothing blocked (decision 13).
    const streamLost = !streamOn && s.server.reachable && s.listLoaded;
    const dock = dockModel(s, runtime, {
      unsavedBackup: this._backupDirty,
      unsyncedWifi: this._wifiDirty && route.kind === "hub" && route.tab === "wifi",
      unsavedLayout: this._layoutDirty && route.kind === "hub" && route.tab === "remote",
    });
    // The dock's Sync button: only while the screen that owns the unsynced changes is the one shown.
    const dockSync = dock.kind === "dirty" && route.kind === "hub" && route.entity !== undefined && dock.scope.endsWith(`/${route.entity}`)
      ? () => this.renderRoot.querySelector<SbPanelEntityEditor>("sb-panel-device-editor, sb-panel-activity-editor")?.syncFromDock()
      : dock.kind === "unsynced_view" && this._wifiDirty && this._wifiCanSync && route.kind === "hub" && route.tab === "wifi"
        ? () => this.renderRoot.querySelector<SbPanelWifiDevices>("sb-panel-wifi-devices")?.syncFromDock()
        : undefined;
    return html`
      <div class="well"><div class="page">
        <header class="top-dock" id="top-dock">
          <div class="top-row">
            <div class="brand"><span class="stream ${streamLost ? "lost" : ""}" id="stream-state" role="img" aria-label=${streamOn ? "Event stream live" : streamLost ? "Live updates paused, reconnecting" : "Event stream off, reconnecting"} title=${streamOn ? "Event stream live" : streamLost ? "Live updates paused, reconnecting" : "Event stream off, reconnecting"}><span class="dot ${streamOn ? "ok" : streamLost ? "warn" : "off"}" id="ws-dot"></span></span><b>Sofabaton X</b><span class="brand-caption">control panel</span></div>
            <div class="picker-slot">
              ${renderHubPicker({
                hubs: s.hubs,
                seen: s.seen,
                selectedHubId: s.selectedHubId,
                reachable: s.server.reachable,
                open: this._pickerOpen,
                manual: this._pickerManual,
                actionsHubId: this._pickerActionsHubId,
                confirmRemoveHubId: this._pickerConfirmRemove,
                busy: this._pickerBusy,
                adding: this._pickerAdding,
                scanning: this._pickerScanning,
                error: this._pickerError,
                onToggle: () => this._togglePicker(),
                onSelect: (hubId) => {
                  // A tool page (setup, the API console) is per hub too: stay on it.
                  this._pickerOpen = false;
                  if (!this._confirmLeave({ hubId })) return;
                  this.store.selectHub(hubId);
                },
                onActions: (hubId) => {
                  this._pickerActionsHubId = this._pickerActionsHubId === hubId ? null : hubId;
                  this._pickerConfirmRemove = null;
                },
                onAction: (hub, action) => void this._pickerAct(hub, action),
                onConfirmRemove: (hubId) => { this._pickerConfirmRemove = hubId; },
                onAdd: (seen) => void this._pickerAdd({ ...seen.config, enabled: true }),
                onManual: (show) => void this._showManual(show),
                onSubmit: (event) => this._pickerSubmit(event),
                onScan: () => void this._scanPicker(),
                onKeyDown: (event) => void this._pickerKeyDown(event),
              })}
            </div>
          </div>
          ${renderTabBar({
            route,
            cogOpen: this._cogOpen,
            theme: s.theme,
            eventCount: s.stream.messageCount,
            updateAvailable: s.server.info?.update?.status === "update_available",
            subCounts: route.kind === "hub" && route.tab === "hub" && ctx.hub?.status
              ? { activities: ctx.hub.status.activities_cached, devices: ctx.hub.status.devices_cached }
              : undefined,
            onTab: (tab) => this._goTab(tab),
            onSub: (sub) => this._goSub(sub),
            onToggleCog: () => {
              this._cogOpen = !this._cogOpen;
              this._pickerOpen = false;
            },
            onPage: (page) => this._goPage(page),
            onTheme: () => this.store.cycleTheme(),
            account: this._auth?.claimed && this._auth.signed_in ? { username: this._auth.username ?? "" } : null,
            onSignOut: () => void this._signOut(),
          })}
        </header>
        <main class="view" id="view-${viewId}" @sb-message=${this._onMessage} @sb-hubs-changed=${this._onHubsChanged} @sb-navigate=${this._onNavigate}>
          ${this._renderAccessBanner()}
          <div class="stage" id="stage-wrap">${cache(blocked
            ? html`<div class="blocked-state" id="blocked-state" role="status"><div class="blocked-state-title">Hub unavailable</div><div class="blocked-state-sub">${blocked.label}</div></div>`
            : this._renderView(ctx))}</div>
        </main>
        ${renderBottomDock({
          model: dock,
          onSync: dockSync,
          message: s.message,
          onShowDetails: (label, detail) => void this._showDockDetails(label, detail),
          connectivity: connectivityFor(runtime, s.server.reachable),
          hasHub: ctx.hub !== null,
          press: runtime?.lastPress ?? null,
          docLink: route.kind === "hub" ? DOC_LINKS[route.tab] : null,
          onDismiss: () => {
            if (s.selectedHubId) this.store.dismissNotice(s.selectedHubId);
          },
          onResume: (applyId) => {
            if (s.selectedHubId) void this.store.resumeApply(s.selectedHubId, applyId);
          },
          onDiscard: () => {
            this._dockConfirm = "apply";
          },
          onDiscardDraft: () => {
            this._dockConfirm = "draft";
          },
          confirming: this._dockConfirm,
          onConfirmDiscard: () => {
            const kind = this._dockConfirm;
            this._dockConfirm = null;
            if (!s.selectedHubId) return;
            const model = dockModel(s, runtime, { unsavedBackup: this._backupDirty, unsyncedWifi: false });
            if (kind === "apply" && model.kind === "apply_stopped") void this.store.discardApply(s.selectedHubId, model.applyId);
            if (kind === "draft") this.store.discardDraft(s.selectedHubId);
          },
          onCancelDiscard: () => {
            this._dockConfirm = null;
          },
        })}
        ${this._renderAuthDialog()}
        ${this._renderLeaveDialog()}
        ${this._renderDockDetails()}
      </div></div>
    `;
  }
}

export function definePanel(): void {
  if (!customElements.get(PANEL_TAG)) customElements.define(PANEL_TAG, SofabatonServerPanel);
}
