// The "Sofabaton X" sidebar panel (docs/internal/sidebar-remote-plan.md).
//
// Home Assistant registers this element as a custom panel (sidebar_panel.py)
// and sets `hass`, `narrow`, `route` and `panel` on it. The panel is HA
// chrome: a menu button, the title, admin-only tabs that swap the sidebar
// remote for the Control Panel card, the hub picker as an HA-style menu, and
// on the remote tab a three-dot menu with this browser's display choices
// (docs/internal/sidebar-options-menu-plan.md). The panel owns the selected
// hub and hands it to whichever view is mounted. The Control Panel's bundle
// (tools-card.js) is imported by URL only when an admin opens it, so other
// users never download it.

import { LitElement, css, html, nothing, svg, type TemplateResult } from "lit";
import { classMap } from "lit/directives/class-map.js";
import type { HassLike } from "../backend/hass-types";
import { remoteCardDirection, remoteCardLanguage, setRemoteCardLanguage, str } from "../remote-card-strings";
import type { SidebarRuntimeState } from "./sidebar-busy";
import { SHOW_KEYS, type ShowKey } from "./sidebar-prefs";
import { SIDEBAR_REMOTE_TAG, type SofabatonSidebarRemote } from "./sidebar-remote-element";

// The hub silhouette the Control Panel's Settings tab shows (hubIcon("hero") in
// the tools-card bundle; copied, not imported: the panel may not pull the card's
// templates across the bundle boundary). Wide (421:173), so it is sized by the
// .hubicon rule, not by the ha-icon box.
const HUB_ICON = svg`<svg class="hubicon" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 421.04 173.01" aria-hidden="true" fill="currentColor">
  <path d="M87.39,45.33c0,21.03,50.51,44.46,123,44.46s123-23.43,123-44.46S282.87.87,210.39.87s-123,23.43-123,44.46Z"></path>
  <path d="M25.79,116h367c11.44,0,18.11-2.01,23.05-6.95,6.19-6.19,6.93-17.18,1.79-26.73l-28.97-54.94C375.65,4.75,344.58,0,320.79,0h-22.52c2.26.78,4.48,1.59,6.62,2.43,27.41,10.85,42.5,26.08,42.5,42.9s-15.09,32.05-42.5,42.9c-25.35,10.04-58.92,15.56-94.5,15.56s-69.15-5.53-94.5-15.56c-27.41-10.85-42.5-26.08-42.5-42.9S88.48,13.28,115.89,2.43c2.14-.85,4.36-1.65,6.62-2.43h-19.72c-23.82,0-54.95,4.77-67.92,27.47L1.18,85.93c-2.61,7.76-.85,15.91,4.88,22.46,5.4,6.3,13.71,7.61,19.73,7.61Z"></path>
  <path d="M25.79,130c-7.42,0-14.04-1.44-19.67-4.22,5.85,12.19,14.63,22.79,26.26,31.66,9.25,7.11,24.67,15.57,45.76,15.57h264c14.9,0,28.65-4.5,42.02-13.76,12.95-9.01,22.84-19.89,29.61-32.48-6.92,2.72-14.25,3.23-20.98,3.23H25.79Z"></path>
</svg>`;

export const SIDEBAR_PANEL_TAG = "sofabaton-x-panel";
const CONTROL_PANEL_TAG = "sofabaton-control-panel";
const CONTROL_PANEL_BUNDLE = "tools-card.js";
const HUB_STORAGE_KEY = "sofabaton_x1s:sidebar:hub";
const POLL_MS = 4000;

export interface SidebarHub {
  entry_id: string;
  name?: string;
  version?: string;
  hub_connected?: boolean;
  proxy_client_connected?: boolean;
  runtime_state?: SidebarRuntimeState;
}

interface ControlPanelElement extends HTMLElement {
  hass: HassLike;
  setConfig(config: Record<string, unknown>): void;
}

/** The remote entity of a hub: the `remote.*` state carrying its entry id. */
export function entityForHub(hass: HassLike | null, entryId: string | null): string | null {
  if (!hass || !entryId) return null;
  for (const [id, state] of Object.entries(hass.states ?? {})) {
    if (!id.startsWith("remote.")) continue;
    if (String(state?.attributes?.entry_id ?? "") === entryId) return id;
  }
  return null;
}

/** HA only adds `from` to history entries since 2026.9. Before that its
 *  goBack() stepped back whenever there was history, so do the same there,
 *  except on the root entry: nothing is behind it, whatever the length. */
export function backStepsBack(state: unknown, historyLength: number, haVersion: string | undefined): boolean {
  if ((state as { from?: string } | null)?.from !== undefined) return true;
  const [year, month] = String(haVersion ?? "").split(".").map(Number);
  if (!Number.isFinite(year) || !Number.isFinite(month)) return false;
  const tagsFrom = year > 2026 || (year === 2026 && month >= 9);
  return !tagsFrom && !(state as { root?: boolean } | null)?.root && historyLength > 1;
}

/** The hub to show: the remembered one if it still exists, else the first. */
/** The panel's URL path (sidebar_panel.py registers it). */
export const PANEL_URL_PATH = "/sofabaton-x";
const VIEW_PATHS: Record<"remote" | "panel", string> = { remote: "/virtual-remote", panel: "/control-panel" };

/** A hub link's last segment: a remote entity id (HA object ids are lowercase). */
const HUB_SEGMENT = /^remote\.[a-z0-9_]+$/;

export interface PanelRoute {
  /** The tab the path names, or null for the plain panel path. */
  view: "remote" | "panel" | null;
  /** The remote entity a hub link names (`/virtual-remote/remote.living_room`), else null. */
  hub: string | null;
}

/** A route path read as a tab and, optionally, the hub after it. A segment
 *  that is no remote entity id still opens the tab, with the usual hub. */
export function parsePanelPath(path: string): PanelRoute {
  const clean = String(path ?? "").replace(/\/+$/, "");
  for (const [view, sub] of Object.entries(VIEW_PATHS) as Array<["remote" | "panel", string]>) {
    if (clean === sub) return { view, hub: null };
    if (!clean.startsWith(`${sub}/`)) continue;
    const rest = clean.slice(sub.length + 1);
    if (rest.includes("/")) return { view: null, hub: null };
    let segment = rest;
    try {
      segment = decodeURIComponent(rest);
    } catch {
      /* keep it as written */
    }
    segment = segment.trim().toLowerCase();
    return { view, hub: HUB_SEGMENT.test(segment) ? segment : null };
  }
  return { view: null, hub: null };
}

/** The tab a route path names, or null for the plain panel path. */
export function viewForPath(path: string): "remote" | "panel" | null {
  return parsePanelPath(path).view;
}

/** A tab's path, with the hub link's remote entity after it when there is one. */
export function pathForView(view: "remote" | "panel", hub: string | null = null): string {
  return hub ? `${VIEW_PATHS[view]}/${hub}` : VIEW_PATHS[view];
}

export function pickHub(hubs: SidebarHub[], remembered: string | null): string | null {
  if (!hubs.length) return null;
  if (remembered && hubs.some((hub) => hub.entry_id === remembered)) return remembered;
  return hubs[0].entry_id;
}

export class SofabatonXPanel extends LitElement {
  static styles = css`
    :host {
      display: flex;
      flex-direction: column;
      /* the containing block of the menu scrim, so it covers this panel and not HA's sidebar */
      position: relative;
      box-sizing: border-box;
      height: 100vh;
      height: 100dvh;
      /* The device's safe areas (status bar, notch, home indicator). The panel is
         registered with handle_safe_area, so HA adds no padding around it and each
         inset is applied here, once. HA's variables come first: its Android app sets
         those. At the sides, HA's content variables leave out the inset its own docked
         sidebar already covers. */
      --sbx-inset-top: var(--safe-area-inset-top, env(safe-area-inset-top, 0px));
      --sbx-inset-bottom: var(--safe-area-inset-bottom, env(safe-area-inset-bottom, 0px));
      --sbx-inset-left: var(--safe-area-content-inset-left, var(--safe-area-inset-left, env(safe-area-inset-left, 0px)));
      --sbx-inset-right: var(--safe-area-content-inset-right, var(--safe-area-inset-right, env(safe-area-inset-right, 0px)));
      /* The dashboard ground (hui-view): the theme's background image when it has one. */
      background: var(--lovelace-background, var(--primary-background-color));
      color: var(--primary-text-color);
      font-family: var(--ha-font-family-body, Roboto, "Segoe UI", system-ui, sans-serif);
    }
    *, *::before, *::after { box-sizing: border-box; }
    /* The header is tokenized like hui-root's: the theme's header colour (which
       may be translucent), its backdrop filter, its border on the toolbar, and
       tabs that follow HA's tab group (14px medium, 2px indicator in the
       selection-bar colour, inactive tabs at 80%). */
    .header {
      position: relative;
      flex: 0 0 auto;
      /* Above the content, as hui-root's header is: a theme's backdrop filter
         makes the header its own stacking layer, and without this the remote,
         painted later, would sit on top of the open hub menu. */
      z-index: 4;
      background-color: var(--app-header-background-color, var(--primary-color));
      color: var(--app-header-text-color, white);
      backdrop-filter: var(--app-header-backdrop-filter, none);
      padding: var(--sbx-inset-top) var(--sbx-inset-right) 0 var(--sbx-inset-left);
    }
    .toolbar {
      /* the containing block of the menus, so they open inside the side insets */
      position: relative;
      display: flex;
      align-items: center;
      height: var(--header-height, 56px);
      padding: 0 12px;
      border-bottom: var(--app-header-border-bottom, none);
      font-size: var(--ha-font-size-xl, 20px);
      font-weight: var(--ha-font-weight-normal, 400);
    }
    :host([narrow]) .toolbar { padding: 0 4px; }
    .tabs {
      /* Basis 0, never auto: the strip's share of the row must not depend on what
         it currently shows (labels or icons), or the fit test below feeds back
         into itself. It gets whatever the buttons and the hub chip leave over. */
      flex: 1 1 0; min-width: 0; align-self: stretch; display: flex; align-items: stretch; position: relative; overflow: hidden;
      margin-inline-start: 4px;
      --tab-indicator: var(--ha-tab-indicator-color, var(--app-header-selection-bar-color, var(--app-header-text-color, white)));
      --tab-active: var(--ha-tab-active-text-color, var(--app-header-text-color, white));
    }
    .tab, .title {
      display: inline-flex; align-items: center; gap: 8px; padding: 0 16px; white-space: nowrap; flex: 0 0 auto; position: relative;
    }
    .tab { font-size: var(--ha-font-size-m, 14px); font-weight: var(--ha-font-weight-medium, 500); opacity: 0.8; transition: opacity 0.15s; }
    .tab:hover { opacity: 1; }
    .tab.active { opacity: 1; color: var(--tab-active); }
    .tab.active::after { content: ""; position: absolute; left: 0; right: 0; bottom: 0; height: 2px; background: var(--tab-indicator); }
    .tab:disabled { opacity: 0.5; cursor: default; }
    .tab ha-icon, .title ha-icon { --mdc-icon-size: 24px; flex: 0 0 auto; }
    /* the hub silhouette: as tall a box as the mdi icons, a little wider for its aspect */
    .tab .hubicon { width: 28px; height: 24px; flex: 0 0 auto; display: block; }
    /* One tab only (not an admin): a plain icon + label in the page-title style, nothing selected. */
    .title { padding: 0 8px; min-width: 0; }
    .title .label { overflow: hidden; text-overflow: ellipsis; }
    :host(:not([narrow])) .title { margin-inline-start: var(--ha-space-4, 16px); }
    /* The labels drop as soon as they stop fitting; the probe is the labelled strip, measured off-screen.
       Both compact rules hit the strip's own children only (child combinator): the probe's tabs keep
       their labelled padding, so the yardstick is the same width in both modes. Letting the probe
       shrink in compact mode made the labels flicker in the 16px band between the two widths. */
    .tabs.compact > .tab .label, .tabs.compact > .title .label { display: none; }
    .tabs.compact > .tab { padding: 0 12px; }
    .probe { position: absolute; left: 0; top: 0; visibility: hidden; pointer-events: none; display: inline-flex; white-space: nowrap; }
    button {
      font: inherit; color: inherit; background: none; border: 0; padding: 0; margin: 0; cursor: pointer;
      -webkit-tap-highlight-color: transparent; user-select: none;
    }
    button:focus-visible { outline: 2px solid color-mix(in srgb, currentColor 55%, transparent); outline-offset: -2px; }
    /* the subview's back arrow sits where the menu button sits (ha-icon-button metrics) */
    .back { width: 48px; height: 48px; border-radius: 50%; display: grid; place-items: center; flex: 0 0 auto; }
    .back ha-icon { --mdc-icon-size: 24px; }
    :host([dir="rtl"]) .back ha-icon { transform: scaleX(-1); }
    .back:hover { background: color-mix(in srgb, currentColor 10%, transparent); }
    /* The chip gives way (its name ellipsizes) before the compact tabs would be clipped:
       on a narrow phone the three-dot button leaves little room beside a long hub name. */
    .tabs.compact { min-width: min-content; }
    .hub {
      display: flex; align-items: center; gap: 6px; height: 34px; padding-block: 0; padding-inline: 12px 8px; border-radius: 17px; flex: 0 1 auto; min-width: 0;
      font-size: 13px; letter-spacing: 0.04em; text-transform: uppercase; max-width: 45vw;
      background: color-mix(in srgb, currentColor 12%, transparent);
    }
    /* the options menu's button: ha-icon-button metrics, at the end like HA's dashboard menu */
    .more { width: 48px; height: 48px; border-radius: 50%; display: grid; place-items: center; flex: 0 0 auto; margin-inline-start: 4px; }
    .more ha-icon { --mdc-icon-size: 24px; }
    .more:hover, .more[aria-expanded="true"] { background: color-mix(in srgb, currentColor 12%, transparent); }
    .more:active { background: color-mix(in srgb, currentColor 22%, transparent); }
    .hub .name { min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .hub ha-icon { --mdc-icon-size: 18px; opacity: 0.7; flex: 0 0 auto; }
    .dot { width: 8px; height: 8px; border-radius: 50%; flex: 0 0 auto; background: #7f9a72; transition: background 0.15s, box-shadow 0.15s; }
    .dot.down { background: #c0504d; }
    .dot.tx { background: var(--primary-color); box-shadow: 0 0 0 4px color-mix(in srgb, var(--primary-color) 28%, transparent); }
    .dot.err { background: #c0504d; box-shadow: 0 0 0 4px rgba(192, 80, 77, 0.28); }
    .dot.busy { background: var(--primary-color); animation: pulse 1.2s ease-in-out infinite; }
    @keyframes pulse { 0%, 100% { box-shadow: 0 0 0 0 color-mix(in srgb, var(--primary-color) 35%, transparent); } 50% { box-shadow: 0 0 0 5px transparent; } }
    .menu {
      position: absolute; inset-inline-end: 8px; top: calc(100% - 4px); z-index: 8; min-width: 232px; padding: 6px 0; border-radius: 12px;
      background: var(--card-background-color, var(--primary-background-color)); color: var(--primary-text-color);
      box-shadow: 0 6px 24px rgba(0, 0, 0, 0.22), 0 1px 3px rgba(0, 0, 0, 0.12); font-size: 14px;
    }
    .mi { display: grid; grid-template-columns: 24px 1fr auto; align-items: center; gap: 14px; height: 48px; padding: 0 16px; width: 100%; text-align: start; }
    .mi ha-icon { --mdc-icon-size: 22px; opacity: 0.7; }
    .mi small { font-size: 11px; letter-spacing: 0.06em; color: var(--secondary-text-color); margin-inline-start: 6px; unicode-bidi: isolate; }
    .mi.current { color: var(--primary-color); background: color-mix(in srgb, var(--primary-color) 10%, transparent); }
    .mi.current ha-icon { opacity: 1; }
    .mi:hover { background: color-mix(in srgb, var(--primary-text-color) 6%, transparent); }
    /* The options menu: the hub menu's rows, a small heading per group, a check on the
       picked face and a switch per key group. Each group shows a likeness of its keys. */
    .menu.options { min-width: 264px; }
    .menu.options .mi { grid-template-columns: 28px 1fr auto; }
    .ms { padding: 10px 16px 4px; font-size: 12px; font-weight: var(--ha-font-weight-medium, 500); letter-spacing: 0.02em; color: var(--secondary-text-color); }
    .sep { height: 1px; margin: 6px 0; background: var(--divider-color, color-mix(in srgb, var(--primary-text-color) 12%, transparent)); }
    .mi .check { color: var(--primary-color); opacity: 1; }
    .glyph { display: grid; place-items: center; width: 28px; height: 24px; opacity: 0.8; }
    .glyph ha-icon { --mdc-icon-size: 22px; }
    .glyph.txt { height: 18px; border-radius: 9px; font-size: 9px; font-weight: 600; letter-spacing: 0.04em; background: color-mix(in srgb, var(--primary-text-color) 10%, transparent); }
    .glyph.colors { grid-template-columns: repeat(2, 8px); gap: 3px; place-content: center; opacity: 1; }
    .glyph.colors span { width: 8px; height: 8px; border-radius: 50%; }
    /* the color row's own tones (sidebar-remote-styles.ts .colors) */
    .glyph.colors .red { background: #c0504d; }
    .glyph.colors .green { background: #5f8f64; }
    .glyph.colors .yellow { background: #c9a23f; }
    .glyph.colors .blue { background: #5a86b1; }
    .sw { position: relative; width: 34px; height: 20px; border-radius: 10px; flex: 0 0 auto; background: color-mix(in srgb, var(--primary-text-color) 28%, transparent); transition: background 0.15s; }
    .sw::after { content: ""; position: absolute; top: 3px; inset-inline-start: 3px; width: 14px; height: 14px; border-radius: 50%; background: var(--card-background-color, #fff); transition: inset-inline-start 0.15s; }
    .sw.on { background: var(--primary-color); }
    .sw.on::after { inset-inline-start: 17px; background: var(--text-primary-color, #fff); }
    @media (prefers-reduced-motion: reduce) { .sw, .sw::after { transition: none; } }
    /* Under an open header menu, over the content: a tap beside the menu only closes it.
       Without it, that tap would also press whatever lies under it (a touchpad tap is OK,
       sent to the TV). The header stays above it, so its tabs and buttons work as usual. */
    .menu-scrim { position: absolute; inset: 0; z-index: 3; -webkit-tap-highlight-color: transparent; }
    /* its own stacking layer, so nothing in the remote rises above the scrim or the header */
    .link-missing { flex: 0 0 auto; padding: 8px calc(16px + var(--sbx-inset-right)) 8px calc(16px + var(--sbx-inset-left)); overflow-wrap: anywhere; background: var(--secondary-background-color); }
    .content { flex: 1 1 auto; min-height: 0; display: flex; flex-direction: column; position: relative; z-index: 0; padding: 0 var(--sbx-inset-right) 0 var(--sbx-inset-left); }
    sofabaton-sidebar-remote { flex: 1 1 auto; min-height: 0; }
    .page { height: 100%; max-width: 1040px; margin: 0 auto; padding: 16px; padding-bottom: calc(16px + var(--sbx-inset-bottom)); width: 100%; }
    /* The card's dialogs cover the window but stay below this panel's bar. */
    sofabaton-control-panel { display: block; height: 100%; --sb-dialog-inset-top: calc(var(--header-height, 56px) + var(--sbx-inset-top) + 8px); }
    :host([narrow]) .page { padding: 0; padding-bottom: var(--sbx-inset-bottom); }
    :host([narrow]) sofabaton-control-panel { --tools-card-outer-radius: 0; --ha-card-border-width: 0; }
    .empty { margin: auto; padding: 24px; color: var(--secondary-text-color); text-align: center; }
  `;

  private _hass: HassLike | null = null;
  private _narrow = false;
  private _hubs: SidebarHub[] = [];
  private _selected: string | null = null;
  private _view: "remote" | "panel" = "remote";
  /** Opened on a tab's own path: back arrow instead of the menu button. */
  private _subview = false;
  /** Opened on the Control Panel's path before `hass` named the user: the
   *  admin check, and the tab, wait for it. */
  private _routeWantsPanel = false;
  /** The remote entity a hub link names, as the URL has it (null on a plain path). */
  private _routeHub: string | null = null;
  /** The link's hub is not found yet: it waits for the hub list. */
  private _routeHubPending = false;
  private _linkMissing = false;
  /** The hub on screen came from a hub link: shown for this visit, never remembered. */
  private _hubFromLink = false;
  /** Tab labels hidden because the labelled strip does not fit beside the hub picker. */
  private _compact = false;
  private _tabsObserver: ResizeObserver | null = null;
  private _menuOpen = false;
  /** The options menu (three dots, remote tab only); never open with the hub menu. */
  private _optionsOpen = false;
  private _controlPanel: ControlPanelElement | null = null;
  private _controlPanelLoading = false;
  private _controlPanelFailed = false;
  private _pollTimer: ReturnType<typeof setTimeout> | null = null;
  private _polling = false;
  private _hassSeen = false;
  private _errUntil = 0;
  private _onVisibility: (() => void) | null = null;
  private _onOutside: ((ev: Event) => void) | null = null;

  set hass(value: HassLike) {
    this._hass = value;
    const language = value?.locale?.language ?? value?.language;
    if (setRemoteCardLanguage(language)) this.requestUpdate();
    this.lang = remoteCardLanguage();
    this.dir = remoteCardDirection();
    if (this._controlPanel) this._controlPanel.hass = value;
    if (this._routeWantsPanel && value?.user) {
      this._routeWantsPanel = false;
      void this._setView("panel", false);
    }
    // The first `hass` is what makes the hub poll possible (connectedCallback
    // usually runs before HA sets it).
    if (!this._hassSeen) {
      this._hassSeen = true;
      void this._poll();
    }
    this.requestUpdate();
  }

  get hass(): HassLike | null {
    return this._hass;
  }

  set narrow(value: boolean) {
    const next = Boolean(value);
    if (next === this._narrow) return;
    this._narrow = next;
    this.toggleAttribute("narrow", next);
    this.requestUpdate();
  }

  get narrow(): boolean {
    return this._narrow;
  }

  /** HA's route for the panel: `/sofabaton-x` opens as before; the sub-paths
   *  `/virtual-remote` and `/control-panel` open that tab as a subview, with a
   *  back arrow in place of the menu button (like hass-subpage), so a
   *  dashboard can link straight to one tab and the user can come back.
   *  A remote entity after either (`/virtual-remote/remote.living_room`)
   *  opens that hub for this visit; this browser's remembered hub stays. */
  set route(value: unknown) {
    const path = String((value as { path?: unknown } | null)?.path ?? "");
    const { view, hub } = parsePanelPath(path);
    this._subview = view != null;
    // The Control Panel is admin-only, on its path as on its tab; whether
    // this user is one is known once `hass` names the user.
    this._routeWantsPanel = view === "panel" && !this._hass?.user;
    if (view != null && view !== this._view && !this._routeWantsPanel) void this._setView(view, false);
    if (hub !== this._routeHub) {
      this._routeHub = hub;
      this._routeHubPending = hub != null;
      this._linkMissing = false;
      if (hub == null && this._hubFromLink) {
        // On a plain path again: the remembered hub, as if no link had been followed.
        this._hubFromLink = false;
        const stored = this._readStoredHub();
        this._selectHub(this._hubs.length ? pickHub(this._hubs, stored) : stored, false);
      }
      this._applyRouteHub();
    }
    this.requestUpdate();
  }

  set panel(_value: unknown) {}

  get selectedHub(): string | null {
    return this._selected;
  }

  get view(): "remote" | "panel" {
    return this._view;
  }

  private get isAdmin(): boolean {
    return this._hass?.user?.is_admin === true;
  }

  connectedCallback(): void {
    super.connectedCallback();
    this._selected = this._readStoredHub();
    // Back in the page on a hub link: find the link's hub again.
    this._hubFromLink = false;
    this._routeHubPending = this._routeHub != null;
    this._linkMissing = false;
    this._onVisibility = () => {
      if (document.visibilityState === "visible") void this._poll();
    };
    document.addEventListener("visibilitychange", this._onVisibility);
    this._onOutside = (ev: Event) => {
      if (!this._menuOpen && !this._optionsOpen) return;
      // The open menu and the button that opened it keep it open; any other press closes it.
      // The scrim over the content closes it on its own click (see render), so the whole
      // tap lands on the scrim and nothing under it.
      const menu = this.renderRoot.querySelector(".menu");
      const opener = this.renderRoot.querySelector(this._menuOpen ? ".hub" : ".more");
      const scrim = this.renderRoot.querySelector(".menu-scrim");
      const path = ev.composedPath();
      if ((menu && path.includes(menu)) || (opener && path.includes(opener)) || (scrim && path.includes(scrim))) return;
      this._menuOpen = false;
      this._optionsOpen = false;
      this.requestUpdate();
    };
    document.addEventListener("pointerdown", this._onOutside, { capture: true });
    this.addEventListener("keydown", this._onKeydown);
    this.addEventListener("sidebar-remote-failed", this._onRemoteFailed);
    void this._poll();
  }

  disconnectedCallback(): void {
    super.disconnectedCallback();
    if (this._pollTimer) clearTimeout(this._pollTimer);
    this._pollTimer = null;
    if (this._onVisibility) document.removeEventListener("visibilitychange", this._onVisibility);
    if (this._onOutside) document.removeEventListener("pointerdown", this._onOutside, { capture: true });
    this.removeEventListener("keydown", this._onKeydown);
    this.removeEventListener("sidebar-remote-failed", this._onRemoteFailed);
    this._tabsObserver?.disconnect();
    this._tabsObserver = null;
  }

  private readonly _closeMenus = (): void => {
    this._menuOpen = false;
    this._optionsOpen = false;
    this.requestUpdate();
  };

  /** Escape closes an open header menu and hands focus back to its button. */
  private readonly _onKeydown = (ev: KeyboardEvent): void => {
    if (ev.key !== "Escape" || (!this._menuOpen && !this._optionsOpen)) return;
    const opener = this.renderRoot.querySelector(this._menuOpen ? ".hub" : ".more") as HTMLElement | null;
    this._menuOpen = false;
    this._optionsOpen = false;
    ev.preventDefault();
    ev.stopPropagation();
    this.requestUpdate();
    opener?.focus();
  };

  private readonly _onRemoteFailed = (): void => {
    this._errUntil = Date.now() + 900;
    this.requestUpdate();
    setTimeout(() => this.requestUpdate(), 950);
  };

  // ---------- hubs ----------

  private _readStoredHub(): string | null {
    try {
      return window.localStorage.getItem(HUB_STORAGE_KEY);
    } catch {
      return null;
    }
  }

  private _storeHub(entryId: string | null): void {
    try {
      if (entryId) window.localStorage.setItem(HUB_STORAGE_KEY, entryId);
      else window.localStorage.removeItem(HUB_STORAGE_KEY);
    } catch {
      /* private mode */
    }
  }

  /** Poll the light hub list while the panel is visible. */
  private async _poll(): Promise<void> {
    if (this._pollTimer) clearTimeout(this._pollTimer);
    this._pollTimer = null;
    if (!this.isConnected) return;
    if (!this._polling && this._hass?.callWS) {
      this._polling = true;
      try {
        const result = await this._hass.callWS<{ hubs?: SidebarHub[] }>({ type: "sofabaton_x1s/sidebar/state" });
        this._applyHubs(Array.isArray(result?.hubs) ? result.hubs : []);
      } catch {
        /* keep the last list; the entity availability still drives the dot */
      } finally {
        this._polling = false;
      }
    }
    if (document.visibilityState === "visible") {
      this._pollTimer = setTimeout(() => void this._poll(), POLL_MS);
    }
  }

  private _applyHubs(hubs: SidebarHub[]): void {
    this._hubs = hubs;
    if (!this._applyRouteHub()) {
      const next = pickHub(hubs, this._selected);
      if (next !== this._selected) this._selectHub(next, false);
    }
    this.requestUpdate();
  }

  /** Show the hub a hub link names, once the hub list is in: its remote
   *  entity carries the hub's entry id. Shown for this visit only, never
   *  remembered. An entity that names no hub leaves the usual pick.
   *  Returns whether the link's hub was applied. */
  private _applyRouteHub(): boolean {
    if (!this._routeHubPending || !this._routeHub || !this._hass?.states || !this._hubs.length) return false;
    this._routeHubPending = false;
    const entryId = String(this._hass.states[this._routeHub]?.attributes?.entry_id ?? "");
    this._linkMissing = !entryId || !this._hubs.some((hub) => hub.entry_id === entryId);
    this._hubFromLink = !this._linkMissing;
    const selected = this._linkMissing ? pickHub(this._hubs, this._readStoredHub()) : entryId;
    this._selectHub(selected, false);
    return true;
  }

  /** Select a hub by config-entry id (the menu's action; harnesses and audits use it too).
   *  Remembered in this browser, as always. On a hub link the address follows,
   *  so a reload or a share shows the hub picked. */
  selectHub(entryId: string): void {
    if (!this._hubs.some((hub) => hub.entry_id === entryId)) return;
    this._hubFromLink = false;
    this._linkMissing = false;
    this._selectHub(entryId);
    if (this._routeHub) this._replacePath(this._view, entityForHub(this._hass, entryId));
  }

  private _selectHub(entryId: string | null, remember = true): void {
    this._selected = entryId;
    this._menuOpen = false;
    this._optionsOpen = false;
    if (remember) this._storeHub(entryId);
    if (this._controlPanel && entryId) {
      this._controlPanel.setConfig({ fill_height: true, host: "panel", hub: entryId });
    }
    this.requestUpdate();
  }

  private _selectedHub(): SidebarHub | null {
    return this._hubs.find((hub) => hub.entry_id === this._selected) ?? null;
  }

  // ---------- views ----------

  /** `fromUser`: a tab click. In a subview that also moves the URL to the tab's
   *  path (replace, not push), so a reload or a share lands on the same tab. */
  private async _setView(view: "remote" | "panel", fromUser = true): Promise<void> {
    // Admins only: a non-admin on the Control Panel's path gets the remote,
    // and the panel's bundle is never fetched for them.
    if (view === "panel" && !this.isAdmin) return;
    this._optionsOpen = false;
    if (fromUser && this._subview) this._replacePath(view);
    if (view === "remote") {
      if (this._view !== "remote") {
        this._view = "remote";
        this.requestUpdate();
      }
      return;
    }
    if (this._view === "panel") return;
    if (!this._controlPanel) {
      this._controlPanelLoading = true;
      this._controlPanelFailed = false;
      this.requestUpdate();
      try {
        if (!customElements.get(CONTROL_PANEL_TAG)) {
          const own = new URL(import.meta.url);
          const url = new URL(CONTROL_PANEL_BUNDLE, own);
          url.search = own.search;
          await import(/* @vite-ignore */ url.href);
        }
        const card = document.createElement(CONTROL_PANEL_TAG) as ControlPanelElement;
        card.setConfig({ fill_height: true, host: "panel", hub: this._selected ?? undefined });
        if (this._hass) card.hass = this._hass;
        this._controlPanel = card;
      } catch {
        this._controlPanelFailed = true;
      } finally {
        this._controlPanelLoading = false;
      }
    }
    if (this._controlPanel) this._view = "panel";
    this.requestUpdate();
  }

  /* Navigation mirrors HA's own helpers (src/common/navigate.ts): HA pushes a
     history entry with `{ from: <previous path> }` and marks the app's first
     entry `{ root: true }`; its goBack() steps back only when `from` is set
     (2026.9+, see backStepsBack) and otherwise replaces the entry with the
     default dashboard. The companion apps (Android's back button, iOS) ride
     on that same history, so the panel keeps to the same state shape and the
     same `location-changed` event instead of inventing its own. */

  /** `hub`: the remote entity a hub link names; a tab switch keeps the current one. */
  private _replacePath(view: "remote" | "panel", hub: string | null = this._routeHub): void {
    // Set first: HA hands the new path back through `route`, and that must
    // read as the same link, not a new one. A new hub here is the one just
    // picked, so there is nothing left to find.
    if (hub !== this._routeHub) {
      this._routeHub = hub;
      this._routeHubPending = false;
    }
    const path = `${PANEL_URL_PATH}${pathForView(view, hub)}`;
    if (typeof window === "undefined" || window.location.pathname === path) return;
    const current = (window.history.state ?? {}) as { root?: boolean; from?: string };
    const data = current.root ? { root: true } : undefined;
    const state = current.from === undefined ? (data ?? null) : { ...data, from: current.from };
    try {
      window.history.replaceState(state, "", path);
    } catch {
      return;
    }
    window.dispatchEvent(new CustomEvent("location-changed", { detail: { replace: true } }));
  }

  /** The subview's back arrow, as HA's goBack(): one step back when HA
   *  navigated here (see backStepsBack), else the default dashboard
   *  replaces this entry (a fresh tab, a deep link from outside). */
  private _back(): void {
    if (typeof window === "undefined") return;
    const current = (window.history.state ?? {}) as { root?: boolean; from?: string };
    if (backStepsBack(current, window.history.length, this._hass?.config?.version)) {
      window.history.back();
      return;
    }
    try {
      window.history.replaceState(current.root ? { root: true } : null, "", "/");
    } catch {
      return;
    }
    window.dispatchEvent(new CustomEvent("location-changed", { detail: { replace: true } }));
  }

  // ---------- header measurement ----------

  protected updated(): void {
    // Only until the observer is attached: from then on real size changes of
    // the strip or the probe (labels, language) drive it. A re-measure from
    // every update could re-render without end if it ever disagreed with
    // the layout it produced.
    if (!this._tabsObserver) this._measureTabs();
  }

  /** Labels show when the labelled strip (the hidden probe) fits the space the tabs get. */
  private _measureTabs(): void {
    const strip = this.renderRoot.querySelector(".tabs") as HTMLElement | null;
    const probe = this.renderRoot.querySelector(".probe") as HTMLElement | null;
    if (!strip || !probe) return;
    if (!this._tabsObserver && typeof ResizeObserver !== "undefined") {
      this._tabsObserver = new ResizeObserver(() => this._measureTabs());
      this._tabsObserver.observe(strip);
      this._tabsObserver.observe(probe);
    }
    const compact = probe.offsetWidth > strip.clientWidth;
    if (compact !== this._compact) {
      this._compact = compact;
      this.requestUpdate();
    }
  }

  // ---------- render ----------

  protected render(): TemplateResult {
    const s = str();
    const hub = this._selectedHub();
    const entityId = entityForHub(this._hass, this._selected);
    const entityState = entityId ? this._hass?.states?.[entityId]?.state : undefined;
    const reachable = hub ? hub.hub_connected !== false && entityState !== "unavailable" : false;
    const runtime = hub?.runtime_state ?? null;
    const remote = this.renderRoot.querySelector(SIDEBAR_REMOTE_TAG) as SofabatonSidebarRemote | null;
    const inFlight = Boolean(remote?.store.isLoadingActive()) && runtime?.kind !== "operation_running";
    // The remote is on screen (not the Control Panel): only then is the options menu offered.
    const remoteShown = hub != null && !(this._view === "panel" && this._controlPanel);
    const dotClass = {
      dot: true,
      down: !reachable,
      busy: runtime?.kind === "operation_running" || Boolean(remote?.store.activityLoadingActive()),
      tx: inFlight,
      err: Date.now() < this._errUntil,
    };
    const tabs = this.isAdmin
      ? html`<div class=${classMap({ tabs: true, compact: this._compact })} role="tablist">
          ${this._renderTab("remote", html`<ha-icon .icon=${"mdi:remote-tv"}></ha-icon>`, s.sidebar.title)}
          ${this._renderTab("panel", HUB_ICON, s.sidebar.controlPanel)}
          <div class="probe" aria-hidden="true">
            <span class="tab"><ha-icon .icon=${"mdi:remote-tv"}></ha-icon><span>${s.sidebar.title}</span></span>
            <span class="tab">${HUB_ICON}<span>${s.sidebar.controlPanel}</span></span>
          </div>
        </div>`
      : html`<div class=${classMap({ tabs: true, single: true, compact: this._compact })}>
          <div class="title"><ha-icon .icon=${"mdi:remote-tv"}></ha-icon><span class="label">${s.sidebar.title}</span></div>
          <div class="probe" aria-hidden="true"><span class="title"><ha-icon .icon=${"mdi:remote-tv"}></ha-icon><span>${s.sidebar.title}</span></span></div>
        </div>`;
    return html`
      ${this._menuOpen || this._optionsOpen
        ? html`<div class="menu-scrim" @click=${this._closeMenus} @contextmenu=${(ev: Event) => ev.preventDefault()}></div>`
        : nothing}
      <div class="header">
        <div class="toolbar">
          ${this._subview
            ? html`<button class="back" type="button" aria-label=${s.sidebar.back} title=${s.sidebar.back} @click=${this._back}>
                <ha-icon .icon=${"mdi:arrow-left"}></ha-icon>
              </button>`
            : html`<ha-menu-button .hass=${this._hass} .narrow=${this._narrow}></ha-menu-button>`}
          ${tabs}
          ${this._hubs.length > 1
            ? html`<button class="hub" type="button" aria-haspopup="menu" aria-expanded=${this._menuOpen ? "true" : "false"} aria-label=${s.sidebar.hubMenu} @click=${() => { this._menuOpen = !this._menuOpen; this._optionsOpen = false; this.requestUpdate(); }}>
                <span class=${classMap(dotClass)}></span>
                <span class="name">${hub?.name || hub?.entry_id || ""}</span>
                <ha-icon .icon=${"mdi:menu-down"}></ha-icon>
              </button>`
            : nothing}
          ${remoteShown
            ? html`<button class="more" type="button" aria-haspopup="menu" aria-expanded=${this._optionsOpen ? "true" : "false"} aria-label=${s.sidebar.options} title=${s.sidebar.options} @click=${() => { this._optionsOpen = !this._optionsOpen; this._menuOpen = false; this.requestUpdate(); }}>
                <ha-icon .icon=${"mdi:dots-vertical"}></ha-icon>
              </button>`
            : nothing}
          ${this._menuOpen ? this._renderMenu() : this._optionsOpen && remoteShown ? this._renderOptions(remote) : nothing}
        </div>
      </div>
      ${this._linkMissing && hub
        ? html`<div class="link-missing" role="status">${s.sidebar.linkMissing(hub.name || hub.entry_id)}</div>`
        : nothing}
      <div class="content">
        ${this._view === "panel" && this._controlPanel
          ? html`<div class="page">${this._controlPanel}</div>`
          : hub
            ? html`<sofabaton-sidebar-remote .hass=${this._hass} .entityId=${entityId ?? ""} .hubConnected=${hub.hub_connected !== false} .runtime=${runtime} ?narrow=${this._narrow}></sofabaton-sidebar-remote>`
            : html`<div class="empty">${s.sidebar.noHubs}</div>`}
        ${this._controlPanelFailed ? html`<div class="empty">${s.sidebar.controlPanelLoadFailed}</div>` : nothing}
      </div>
    `;
  }

  private _renderTab(view: "remote" | "panel", icon: TemplateResult, label: string): TemplateResult {
    const active = this._view === view;
    return html`<button
      class=${classMap({ tab: true, [view]: true, active })}
      type="button"
      role="tab"
      aria-selected=${active ? "true" : "false"}
      title=${label}
      aria-label=${label}
      ?disabled=${view === "panel" && this._controlPanelLoading}
      @click=${() => this._setView(view)}
    >${icon}<span class="label">${label}</span></button>`;
  }

  /** The options menu (docs/internal/sidebar-options-menu-plan.md): this browser's
   *  D-pad / touchpad choice (touch devices only) and the key groups to show on
   *  this hub (the X2 groups on an X2 only). A pick changes the remote behind it
   *  and the menu stays open. */
  private _renderOptions(remote: SofabatonSidebarRemote | null): TemplateResult | typeof nothing {
    if (!remote) return nothing;
    const s = str();
    const o = remote.options;
    const icon = (name: string) => html`<ha-icon .icon=${name}></ha-icon>`;
    const face = (touch: boolean, glyph: string, label: string) => {
      const current = o.touchFace === touch;
      return html`<button class=${classMap({ mi: true, current })} role="menuitemradio" aria-checked=${current ? "true" : "false"} type="button" data-face=${touch ? "touch" : "wheel"} @click=${() => { remote.setTouchFace(touch); this.requestUpdate(); }}>
        <span class="glyph" aria-hidden="true">${icon(glyph)}</span><span>${label}</span>${current ? html`<ha-icon class="check" .icon=${"mdi:check"}></ha-icon>` : html`<span></span>`}
      </button>`;
    };
    const label: Record<ShowKey, string> = {
      abc: s.sidebar.abcButtons, dvr_exit: s.sidebar.dvrExitButtons, numpad: s.sidebar.numberPad, colors: s.sidebar.colorButtons,
    };
    // A likeness of the keys each switch shows or hides.
    const glyph: Record<ShowKey, TemplateResult> = {
      abc: html`<span class="glyph txt" aria-hidden="true">ABC</span>`,
      dvr_exit: html`<span class="glyph txt" aria-hidden="true">DVR</span>`,
      numpad: html`<span class="glyph" aria-hidden="true">${icon("mdi:dialpad")}</span>`,
      colors: html`<span class="glyph colors" aria-hidden="true"><span class="red"></span><span class="green"></span><span class="yellow"></span><span class="blue"></span></span>`,
    };
    const rows = SHOW_KEYS.filter((key) => key === "colors" || o.isX2);
    return html`<div class="menu options" role="menu" aria-label=${s.sidebar.options}>
      ${o.touchCapable
        ? html`<div class="ms" aria-hidden="true">${s.sidebar.navigation}</div>
          <div role="group" aria-label=${s.sidebar.navigation}>
            ${face(false, "mdi:gamepad-circle-outline", s.sidebar.directionPad)}
            ${face(true, "mdi:gesture-swipe", s.sidebar.touchpad)}
          </div>
          <div class="sep" role="separator"></div>`
        : nothing}
      <div class="ms" aria-hidden="true">${s.sidebar.showOnRemote}</div>
      <div role="group" aria-label=${s.sidebar.showOnRemote}>
        ${rows.map((key) => {
          const on = !o.hidden.includes(key);
          return html`<button class="mi" role="menuitemcheckbox" aria-checked=${on ? "true" : "false"} type="button" data-show=${key} @click=${() => { remote.setShown(key, !on); this.requestUpdate(); }}>
            ${glyph[key]}<span>${label[key]}</span><span class=${classMap({ sw: true, on })} aria-hidden="true"></span>
          </button>`;
        })}
      </div>
    </div>`;
  }

  private _renderMenu(): TemplateResult {
    const s = str();
    return html`<div class="menu" role="menu">
      ${this._hubs.map((hub) => {
        const entityId = entityForHub(this._hass, hub.entry_id);
        const reachable = hub.hub_connected !== false && this._hass?.states?.[entityId ?? ""]?.state !== "unavailable";
        return html`<button class=${classMap({ mi: true, current: hub.entry_id === this._selected })} role="menuitemradio" aria-checked=${hub.entry_id === this._selected ? "true" : "false"} type="button" @click=${() => this.selectHub(hub.entry_id)}>
          <ha-icon .icon=${"mdi:remote"}></ha-icon>
          <span>${hub.name || hub.entry_id}${hub.version ? html`<small>${hub.version}</small>` : nothing}</span>
          <span class=${classMap({ dot: true, down: !reachable })} title=${reachable ? s.sidebar.hubReachable : s.sidebar.hubUnreachable}></span>
        </button>`;
      })}
    </div>`;
  }
}
