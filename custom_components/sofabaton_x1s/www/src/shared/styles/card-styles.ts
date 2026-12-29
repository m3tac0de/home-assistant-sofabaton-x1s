import { css } from "lit";
import { secondaryTabStyles } from "../../components/secondary-tab";

export const cardStyles = [secondaryTabStyles, css`
  /* The card is a query container, so every responsive rule below (and in
     the tab elements' own stylesheets, which reach this container across
     their shadow boundaries) reacts to how wide the CARD is rather than how
     wide the window is. In a HA dashboard the two rarely agree: a sections
     column or a narrow masonry column can be 320px on a 2560px screen.
     inline-size containment leaves block size content-driven and — unlike
     contain: layout — does not make the host a containing block, so the
     position: fixed dialogs still cover the viewport.
     Named on purpose: if some future host renders these elements outside the
     card, the queries simply never match and the roomy layout is used. */
  :host {
    /* What a full-window dialog leaves free at the top: the notch, or the
       bar of a page around the card (the sidebar panel sets the inset). */
    --sb-dialog-top: max(var(--sb-dialog-inset-top, var(--safe-area-inset-top, env(safe-area-inset-top, 0px))), 8px);
    display: block;
    container-name: sofabaton-card;
    container-type: inline-size;
    /* Theme-resilience tokens (docs/internal/control-panel-theme-contrast-plan.md).
       Captured on the host, re-declared one level down on ha-card: a custom
       property cannot reference itself, so the theme's value is read here and
       the derived value applied below, where every descendant (our rules and
       HA components alike) inherits it.
       - Secondary text is floored toward primary text. Primary text is the
         one colour every theme guarantees to read on its own card; themes
         like Caule alias secondary text to their disabled colour (1.5:1).
       - The card surface always resolves: HA's own palettes never define
         --ha-card-background (real ha-card falls back to
         --card-background-color), so rules with a #fff/transparent fallback
         painted white or see-through patches in HA default dark. */
    --sb-theme-secondary-text: var(--secondary-text-color);
    --sb-card-surface: var(--ha-card-background, var(--card-background-color, #fff));
    /* Accent-tinted TEXT. Accent colours (primary, status tones) never carry
       text on their own: iOS themes ship an orange primary that is 1:1 as
       text. Text that wants the accent uses this mix; the pure accent goes
       on the indicator (underline, border, icon, fill). Sub-components
       inherit it; they spell the fallback for standalone use. */
    --sb-accent-text: color-mix(in srgb, var(--primary-color) 35%, var(--primary-text-color));
    /* Form fields. The theme's own input fill is never trusted alone: Caule
       aliases --input-fill-color to its primary colour (saturated purple or
       green behind grey text) and the glass themes set it transparent. A
       field is the card surface with a 6% tint of the text colour (HA
       default light: #f2f2f2, dark: #282828, i.e. HA's own field fills)
       and a border from the text colour, so text on a field contrasts like
       text on the card, on opaque and glass themes alike. */
    --sb-field-surface: color-mix(in srgb, var(--primary-text-color) 6%, var(--sb-card-surface));
    --sb-field-border: color-mix(in srgb, var(--primary-text-color) 24%, transparent);
    /* Hover / pressed overlays from the text colour, never from HA's
       neutral fills: those are opaque light grey under any theme that runs
       in light mode, the glass themes with white text included. */
    --sb-overlay-hover: color-mix(in srgb, var(--primary-text-color) 10%, transparent);
    --sb-overlay-press: color-mix(in srgb, var(--primary-text-color) 18%, transparent);
    /* Native <select> popups need an OPAQUE row colour and a matching
       color-scheme. tools-card.ts measures the theme's polarity through
       .sb-theme-probe (shared/styles/theme-polarity.ts) and writes
       color-scheme, --sb-scheme-ground and --sb-popup-surface inline on the
       host, which wins over these no-JS fallbacks. */
    --sb-scheme-ground: #fff;
    --sb-popup-surface: var(--sb-field-surface);
    /* Dialog surface. Glass themes put their transparency on
       --ha-card-background and keep the dialog surface readable, so a
       dialog painted with the card surface showed the page through it.
       Mirror HA's own ha-dialog: its surface is
       --ha-dialog-surface-background, then --mdc-theme-surface (HA sets
       it to the opaque --card-background-color), with the theme's
       --ha-dialog-surface-backdrop-filter (blur) when the theme makes
       the dialog surface translucent too. */
    --sb-dialog-surface: var(--ha-dialog-surface-background, var(--mdc-theme-surface, var(--card-background-color, var(--primary-background-color, #fff))));
    --sb-dialog-backdrop-filter: var(--ha-dialog-surface-backdrop-filter, none);
  }
  ha-card {
    --secondary-text-color: color-mix(in srgb, var(--sb-theme-secondary-text) 40%, var(--primary-text-color));
    --ha-card-background: var(--sb-card-surface);
    /* HA's own form components inside the card (ha-textfield, ha-input)
       paint their fill from these; point them at the field surface so every
       field in a dialog looks alike, native or HA. */
    --ha-color-form-background: var(--sb-field-surface);
    --ha-color-form-background-hover: var(--sb-field-surface);
    --input-fill-color: var(--sb-field-surface);
    --mdc-text-field-fill-color: var(--sb-field-surface);
  }
  /* Polarity probe, appended to the shadow root by tools-card.ts: resolves
     the theme's text colour and card surface to concrete rgb values. */
  .sb-theme-probe {
    position: absolute;
    width: 0;
    height: 0;
    overflow: hidden;
    pointer-events: none;
    visibility: hidden;
    color: var(--primary-text-color);
    background-color: var(--sb-card-surface);
  }
  /* Native select popups: Chromium paints option rows from these computed
     values; the row colour has to be opaque or a glass theme gets
     white-on-white options (see theme-polarity.ts). */
  select option,
  select optgroup {
    background-color: var(--sb-popup-surface);
    color: var(--primary-text-color);
  }
  *, *::before, *::after { box-sizing: border-box; }
  /* fill_height (the sidebar panel host): the card is as tall as its
     container; .card-inner gets height:100% inline from the card. */
  :host([fill-height]) { height: 100%; }
  :host([fill-height]) ha-card { height: 100%; }
  /* The card shell's corners (ha-card and the clipping .card-inner) follow
     --tools-card-outer-radius; it defaults to the theme's card radius. A
     host that wants a squared shell (the sidebar panel on a phone, where
     the card is the page) sets only this variable: everything inside the
     card keeps deriving its corners from --ha-card-border-radius, so the
     theme's radius still shows on tabs, blocks, menus and dialogs. */
  ha-card { border-radius: var(--tools-card-outer-radius, var(--ha-card-border-radius, 12px)); }
  .card-inner { height: var(--tools-card-height, 600px); display: flex; flex-direction: column; overflow: hidden; border-radius: var(--tools-card-outer-radius, var(--ha-card-border-radius, 12px)); }
  .card-topbar {
    position: relative;
    flex-shrink: 0;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 4px 12px;
    min-height: 32px;
    border-bottom: 1px solid color-mix(in srgb, var(--divider-color) 82%, transparent);
    background:
      linear-gradient(
        180deg,
        color-mix(in srgb, var(--primary-color) 8%, var(--ha-card-background, var(--card-background-color))),
        color-mix(in srgb, var(--primary-color) 4%, var(--ha-card-background, var(--card-background-color)))
      );
  }
  .card-brand {
    min-width: 0;
    flex: 1 1 auto;
    color: color-mix(in srgb, var(--primary-text-color) 94%, var(--secondary-text-color));
    font-size: 10px;
    font-weight: 400;
    letter-spacing: 0.12em;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .card-title { font-size: 16px; font-weight: 700; }
  .card-body { flex: 1; min-height: 0; display: flex; flex-direction: column; }
  .card-bottom-dock {
    position: relative;
    flex-shrink: 0;
    min-height: 32px;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 4px 12px;
    border-top: 1px solid color-mix(in srgb, var(--divider-color) 82%, transparent);
    background:
      linear-gradient(
        180deg,
        color-mix(in srgb, var(--primary-color) 8%, var(--ha-card-background, var(--card-background-color))),
        color-mix(in srgb, var(--primary-color) 4%, var(--ha-card-background, var(--card-background-color)))
      );
  }
  .card-bottom-dock--success {
    border-top-color: color-mix(in srgb, var(--success-color, #22c55e) 45%, var(--divider-color));
    background:
      linear-gradient(
        180deg,
        color-mix(in srgb, var(--success-color, #22c55e) 11%, var(--ha-card-background, var(--card-background-color))),
        color-mix(in srgb, var(--success-color, #22c55e) 6%, var(--ha-card-background, var(--card-background-color)))
      );
  }
  .card-bottom-dock--error {
    border-top-color: color-mix(in srgb, var(--error-color, #db4437) 45%, var(--divider-color));
    background:
      linear-gradient(
        180deg,
        color-mix(in srgb, var(--error-color, #db4437) 11%, var(--ha-card-background, var(--card-background-color))),
        color-mix(in srgb, var(--error-color, #db4437) 6%, var(--ha-card-background, var(--card-background-color)))
      );
  }
  /* Editor dirty state — an open editor (live activity/device editor, a
     Wifi Commands device editor, or a backup edit draft) holds changes that
     only a sync (or, for a backup draft, a download) will persist.
     Deliberately louder than the success/error tones:
     a warning-tinted band that flares bright once as it appears (same
     720ms motion language as the dock wipe), then settles and holds
     steady — no continuous flashing. */
  .card-bottom-dock--dirty {
    border-top-color: color-mix(in srgb, var(--warning-color, #f59e0b) 60%, var(--divider-color));
    background:
      linear-gradient(
        180deg,
        color-mix(in srgb, var(--warning-color, #f59e0b) 24%, var(--ha-card-background, var(--card-background-color))),
        color-mix(in srgb, var(--warning-color, #f59e0b) 14%, var(--ha-card-background, var(--card-background-color)))
      );
    animation: dockDirtyReveal 720ms cubic-bezier(0.22, 0.61, 0.36, 1) 1;
  }
  @keyframes dockDirtyReveal {
    0% { filter: brightness(1.5) saturate(1.3); }
    100% { filter: brightness(1) saturate(1); }
  }
  @media (prefers-reduced-motion: reduce) {
    .card-bottom-dock--dirty { animation: none; }
  }
  .card-bottom-dock-center {
    min-width: 0;
    flex: 1 1 auto;
    display: flex;
    align-items: center;
    justify-content: center;
    font-size: 11px;
    color: var(--secondary-text-color);
    overflow: hidden;
  }
  .card-bottom-dock-center > span,
  .card-bottom-dock-center > a {
    min-width: 0;
    max-width: 100%;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .card-bottom-dock-status {
    color: var(--secondary-text-color);
  }
  /* The tone mixed into the theme's text colour, like the pills and the dirty
     state: mixed with black it fell below 4.5:1 on HA's own themes (CR-F1-10). */
  .card-bottom-dock--success .card-bottom-dock-status {
    color: color-mix(in srgb, var(--success-color, #22c55e) 35%, var(--primary-text-color));
  }
  .card-bottom-dock--error .card-bottom-dock-status {
    color: color-mix(in srgb, var(--error-color, #db4437) 35%, var(--primary-text-color));
  }
  .card-bottom-dock--dirty .card-bottom-dock-status {
    color: color-mix(in srgb, var(--warning-color, #f59e0b) 64%, var(--primary-text-color));
    font-weight: 600;
  }
  /* The dirty dock's Sync button, beside the banner text. */
  .card-bottom-dock-action {
    flex: 0 0 auto;
    margin-left: 10px;
    border: 1px solid color-mix(in srgb, var(--warning-color, #f59e0b) 60%, var(--divider-color));
    border-radius: 999px;
    padding: 3px 12px;
    background: color-mix(in srgb, var(--warning-color, #f59e0b) 20%, transparent);
    color: var(--primary-text-color);
    font: inherit;
    font-size: 11px;
    font-weight: 700;
    cursor: pointer;
    pointer-events: auto;
  }
  /* A phone-width card has no room for it: Sync stays in the editor's header there. */
  @container sofabaton-card (max-width: 480px) {
    .card-bottom-dock-action { display: none; }
  }
  .card-bottom-dock-action:hover { background: color-mix(in srgb, var(--warning-color, #f59e0b) 34%, transparent); }
  .card-bottom-dock-action:focus-visible { outline: 2px solid var(--primary-color); outline-offset: 1px; }
  .card-bottom-dock-link {
    color: var(--sb-accent-text);
    text-decoration: underline;
    text-decoration-color: var(--primary-color);
    font-weight: 400;
  }
  .card-bottom-dock-link:hover {
    color: var(--primary-text-color);
  }
  .card-bottom-dock-link:hover {
    text-decoration: underline;
  }
  .card-bottom-dock-empty {
    display: block;
    width: 100%;
    min-height: 1px;
  }
  .card-bottom-dock-progress-line {
    position: absolute;
    top: -2px;
    left: 0;
    height: 4px;
    background: linear-gradient(
      90deg,
      color-mix(in srgb, var(--primary-color) 60%, transparent),
      var(--primary-color) 45%,
      color-mix(in srgb, var(--primary-color) 70%, white 30%) 55%,
      var(--primary-color)
    );
    box-shadow:
      0 0 8px color-mix(in srgb, var(--primary-color) 70%, transparent),
      0 0 14px color-mix(in srgb, var(--primary-color) 40%, transparent);
    border-radius: 2px;
    transition: width 180ms ease;
    animation: dockProgressPulse 1.4s ease-in-out infinite;
  }
  .card-bottom-dock-progress-line[data-indeterminate="true"] {
    width: 35% !important;
    animation:
      dockProgressIndeterminate 1.2s ease-in-out infinite,
      dockProgressPulse 1.4s ease-in-out infinite;
  }
  @keyframes dockProgressIndeterminate {
    0% { transform: translateX(-100%); }
    100% { transform: translateX(320%); }
  }
  @keyframes dockProgressPulse {
    0%, 100% { filter: brightness(1); }
    50% { filter: brightness(1.35); }
  }
  /* Wifi command press wipe — a soft primary-tinted band sweeps left
     to right across the bottom dock when the user pushes a Wifi
     Command on their physical remote. No alarm semantics: it borrows
     the dock's existing primary-color language, the motion is one
     pass (no pulse), and pointer-events:none keeps the dock
     interactive while it plays. Keyed on the event timestamp so each
     fresh press cleanly remounts and restarts the sweep. */
  .card-bottom-dock-ir-flash {
    position: absolute;
    inset: 0;
    pointer-events: none;
    border-radius: inherit;
    overflow: hidden;
  }
  .card-bottom-dock-ir-flash::before {
    content: "";
    position: absolute;
    top: 0;
    bottom: 0;
    left: 0;
    width: 38%;
    background: linear-gradient(
      90deg,
      transparent 0%,
      color-mix(in srgb, var(--primary-color) 22%, transparent) 35%,
      color-mix(in srgb, var(--primary-color) 38%, transparent) 50%,
      color-mix(in srgb, var(--primary-color) 22%, transparent) 65%,
      transparent 100%
    );
    box-shadow: 0 0 18px color-mix(in srgb, var(--primary-color) 22%, transparent);
    transform: translateX(-100%);
    animation: dockIrWipe 720ms cubic-bezier(0.22, 0.61, 0.36, 1) 1 forwards;
  }
  @keyframes dockIrWipe {
    0%   { transform: translateX(-100%); opacity: 0; }
    15%  { opacity: 1; }
    85%  { opacity: 1; }
    100% { transform: translateX(280%); opacity: 0; }
  }
  @media (prefers-reduced-motion: reduce) {
    .card-bottom-dock-ir-flash::before {
      animation: none;
      opacity: 0;
    }
  }
  .tab-panel { flex: 1; min-height: 0; display: flex; flex-direction: column; padding: 16px; gap: 14px; }
  .tab-panel.scrollable, .logs-console { overflow-y: auto; }
  .hub-picker { position: relative; display: flex; flex-direction: column; align-items: flex-start; }
  .card-topbar > .hub-picker { flex: 0 0 auto; align-items: flex-end; margin-left: 2px; }
  .hub-picker-btn { display: inline-flex; align-items: center; gap: 6px; max-width: min(100%, 420px); min-height: 24px; border: 1px solid color-mix(in srgb, var(--divider-color) 84%, transparent); border-radius: 999px; padding: 0 10px 0 9px; background: color-mix(in srgb, var(--ha-card-background, var(--card-background-color)) 80%, var(--primary-color) 6%); cursor: pointer; font-family: inherit; color: var(--primary-text-color); flex-shrink: 0; user-select: none; -webkit-user-select: none; transition: border-color 120ms ease, background 120ms ease; }
  .hub-picker-btn:hover { border-color: color-mix(in srgb, var(--primary-color) 55%, var(--divider-color)); }
  .hub-picker-btn--static { cursor: default; }
  .chip-prefix { font-size: 9px; font-weight: 800; letter-spacing: 0.1em; text-transform: uppercase; color: color-mix(in srgb, var(--primary-color) 62%, var(--secondary-text-color)); flex-shrink: 0; }
  .chip-name { font-size: 11px; font-weight: 700; flex: 1; min-width: 0; max-width: 340px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .chip-arrow { --mdc-icon-size: 13px; color: var(--secondary-text-color); flex-shrink: 0; transform: rotate(180deg); }
  .hub-picker-menu { position: absolute; top: calc(100% + 6px); inset-inline-end: 0; z-index: 20; display: flex; flex-direction: column; width: max-content; min-width: 160px; max-width: min(320px, calc(100vw - 24px)); margin: 0; padding: 4px 0; border: 1px solid var(--divider-color); border-radius: var(--ha-card-border-radius, 12px); background: var(--card-background-color, var(--ha-card-background, white)); color: var(--primary-text-color); box-shadow: 0 10px 24px rgba(0, 0, 0, 0.18); overflow: hidden; }
  .hub-option, .tab-menu-item { width: 100%; border: none; background: transparent; text-align: start; font: inherit; color: inherit; cursor: pointer; user-select: none; -webkit-user-select: none; }
  .hub-option { padding: 10px 14px; font-size: 13px; }
  .hub-option:hover, .tab-menu-item:hover { background: color-mix(in srgb, var(--primary-color) 7%, transparent); }
  .hub-option.selected, .tab-menu-item.active { font-weight: 700; color: var(--sb-accent-text); }
  .tabs { flex-shrink: 0; display: flex; align-items: stretch; gap: 2px; padding: 0 16px; border-bottom: 1px solid var(--divider-color); }
  .tabs-scroll { display: flex; gap: 2px; flex: 1 1 auto; min-width: 0; }
  .tab-btn { position: relative; border: none; background: transparent; color: var(--secondary-text-color); font: inherit; font-size: 14px; font-weight: 700; padding: 12px 16px; cursor: pointer; user-select: none; -webkit-user-select: none; }
  .tab-btn-label { white-space: nowrap; }
  .tab-btn--push-right { margin-left: auto; }
  .tab-btn--menu { display: inline-flex; align-items: center; gap: 4px; padding-right: 12px; }
  .tab-btn--menu.is-open { color: var(--primary-color); }
  .tab-btn-menu-icon { --mdc-icon-size: 16px; }
  .tab-btn-menu-caret { --mdc-icon-size: 18px; margin-right: -2px; }
  .tab-btn.active { color: var(--primary-text-color); box-shadow: inset 0 -3px 0 var(--primary-color); }
  .tab-btn.tab-disabled { color: var(--disabled-text-color, var(--secondary-text-color)); opacity: 0.45; cursor: default; }
  .tab-menu { position: relative; display: flex; }
  .tab-menu--push-right { margin-left: auto; }
  .tab-menu-dropdown { position: absolute; top: calc(100% + 1px); inset-inline-end: 0; z-index: 15; display: flex; flex-direction: column; min-width: 150px; padding: 4px 0; border: 1px solid var(--divider-color); border-radius: calc(var(--ha-card-border-radius, 12px) - 2px); background: var(--card-background-color, var(--ha-card-background, white)); box-shadow: 0 10px 24px rgba(0, 0, 0, 0.18); overflow: hidden; }
  .tab-menu-item { padding: 10px 14px; font-size: 13px; }
  .logs-panel { gap: 10px; }
  .logs-console-wrap {
    flex: 1;
    min-height: 0;
    padding: 12px 16px 16px;
    display: flex;
    flex-direction: column;
  }
  .logs-header { display: grid; }
  .logs-header { gap: 4px; }
  .logs-title-row { display: flex; align-items: center; gap: 10px; }
  .logs-title-row .acc-header-icon { color: var(--primary-color); display: inline-flex; flex: 0 0 auto; }
  .logs-title-row .acc-header-icon ha-icon { --mdc-icon-size: 18px; }
  .logs-subtitle, .logs-empty, .cache-state, .entity-count, .refresh-list-label { color: var(--secondary-text-color); }
  .logs-console { flex: 1; min-height: 0; border: 1px solid color-mix(in srgb, #8fb3d9 16%, var(--divider-color)); border-radius: 10px; background: linear-gradient(180deg, color-mix(in srgb, #16202b 92%, black), color-mix(in srgb, #0f151d 96%, black)); box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.03), inset 0 0 0 1px rgba(120, 150, 190, 0.04); font-family: "SF Mono", "Fira Code", Consolas, monospace; padding: 10px 0; user-select: text; -webkit-user-select: text; }
  .logs-empty { padding: 12px 14px; font-size: 12px; }
  .logs-empty.error, .cache-state.error { color: var(--error-color, #db4437); }
  .log-line { padding: 1px 14px; font-size: 11px; line-height: 1.45; color: color-mix(in srgb, var(--primary-text-color) 94%, white); white-space: normal; overflow-wrap: anywhere; user-select: text; -webkit-user-select: text; }
  .log-line-level { font-weight: 700; white-space: nowrap; }
  .log-line-level--debug { color: #8ebcff; }
  .log-line-level--info { color: #72d7a1; }
  .log-line-level--warning { color: #ffcf70; }
  .log-line-level--error, .log-line-level--critical { color: #ff8d8d; }
  .log-line-msg { color: #e7edf6; }
  .setting-title, .entity-name, .cache-state-title { color: var(--primary-text-color); }
  .bottom-dock-status { width: 100%; display: flex; align-items: stretch; justify-content: center; }
  .card-bottom-dock-right {
    position: absolute;
    right: 12px;
    top: 50%;
    transform: translateY(-50%);
    display: inline-flex;
    align-items: center;
    pointer-events: auto;
  }
  .dock-pill-pair {
    display: inline-flex;
    align-items: stretch;
    min-height: 22px;
    border-radius: 999px;
    overflow: hidden;
    border: 1px solid color-mix(in srgb, var(--divider-color) 84%, transparent);
    line-height: 1;
    white-space: nowrap;
    font-size: 10px;
    font-weight: 700;
  }
  .dock-pill-half {
    display: inline-flex;
    align-items: center;
    padding: 0 9px;
  }
  .dock-pill-half + .dock-pill-half {
    border-left: 1px solid color-mix(in srgb, var(--divider-color) 84%, transparent);
  }
  /* Status tones are mixed toward the theme's primary text so the pill text
     follows the theme's polarity (dark green on light themes, light green on
     dark ones) instead of a fixed hex that fails on half the tints. */
  .dock-pill-half--hub-on {
    color: color-mix(in srgb, #2f9f43 35%, var(--primary-text-color));
    background: color-mix(in srgb, #48b851 16%, var(--ha-card-background, var(--card-background-color)));
  }
  .dock-pill-half--hub-off {
    color: color-mix(in srgb, #c13d3d 35%, var(--primary-text-color));
    background: color-mix(in srgb, #db4437 14%, var(--ha-card-background, var(--card-background-color)));
  }
  .dock-pill-half--app-on {
    color: color-mix(in srgb, #2f80d8 35%, var(--primary-text-color));
    background: color-mix(in srgb, #67b7ff 16%, var(--ha-card-background, var(--card-background-color)));
  }
  .dock-pill-half--app-off {
    color: var(--secondary-text-color);
    background: color-mix(in srgb, var(--secondary-background-color, var(--ha-card-background)) 72%, transparent);
  }
  .card-blocked-state {
    flex: 1;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 12px;
    padding: 28px 32px;
    text-align: center;
  }
  .card-blocked-icon {
    display: inline-flex;
    color: color-mix(in srgb, var(--warning-color, var(--primary-color)) 75%, var(--secondary-text-color));
  }
  .card-blocked-icon ha-icon { --mdc-icon-size: 40px; }
  .card-blocked-title {
    color: var(--primary-text-color);
    font-size: 18px;
    font-weight: 800;
    letter-spacing: -0.01em;
  }
  .card-blocked-copy {
    max-width: 360px;
    color: var(--secondary-text-color);
    font-size: 13px;
    line-height: 1.6;
  }
  .settings-list { border: 1px solid color-mix(in srgb, var(--primary-text-color) 14%, var(--divider-color)); border-radius: calc(var(--ha-card-border-radius, 12px) + 4px); overflow: hidden; }
  .setting-tile { min-height: 52px; display: flex; flex-direction: row; align-items: center; gap: 16px; padding: 12px 16px; background: var(--ha-card-background, var(--card-background-color, #fff)); border-top: 1px solid color-mix(in srgb, var(--primary-text-color) 10%, var(--divider-color)); }
  .setting-tile:first-child { border-top: none; }
  .setting-tile.toggle, .setting-tile.action { cursor: pointer; transition: background 120ms ease; }
  .setting-tile.toggle:hover, .setting-tile.action:hover { background: color-mix(in srgb, var(--primary-color) 6%, var(--ha-card-background, var(--card-background-color, #fff))); }
  .setting-tile.toggle:active, .setting-tile.action:active, .setting-tile.pressed { background: color-mix(in srgb, var(--primary-color) 12%, var(--ha-card-background, var(--card-background-color, #fff))); }
  .setting-tile.disabled { opacity: 0.55; cursor: default; }
  .setting-tile[role="button"]:focus-visible { outline: 2px solid var(--primary-color); outline-offset: -2px; }
  .setting-tile-body { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
  .setting-tile-control { flex-shrink: 0; display: flex; align-items: center; }
  .setting-title { font-size: 14px; font-weight: 700; color: var(--primary-text-color); display: flex; align-items: center; gap: 7px; }
  /* A tile whose whole row opens a dialog: its action reads as a button. */
  .setting-action-chip { padding: 6px 12px; border: 1px solid var(--primary-color); border-radius: 8px; background: color-mix(in srgb, var(--primary-color) 14%, transparent); color: var(--primary-text-color); font-size: 13px; font-weight: 700; white-space: nowrap; }
  .setting-description { font-size: 12px; line-height: 1.35; color: var(--secondary-text-color); }
  .setting-icon { color: var(--secondary-text-color); display: inline-flex; }
  .setting-select {
    max-width: 180px; padding: 6px 10px;
    border: 1px solid var(--sb-field-border); border-radius: 8px;
    background: var(--sb-field-surface);
    color: var(--primary-text-color);
    font: inherit; font-size: 12.5px; font-weight: 600;
    cursor: pointer;
  }
  .setting-select:focus { outline: none; border-color: var(--primary-color); }
  .setting-select:disabled { cursor: default; }
  .cache-panel { flex: 1; min-width: 0; min-height: 0; display: flex; flex-direction: column; }
  .cache-panel .secondary-view-shell,
  .cache-panel .secondary-tab-panel { min-width: 0; }
  .acc-title { font-size: 11px; font-weight: 700; letter-spacing: 0.06em; text-transform: uppercase; color: var(--secondary-text-color); }
  .badge, .id-badge { border: 1px solid var(--divider-color); border-radius: 999px; }
  .badge { font-size: 11px; padding: 1px 7px; }
  .flex-spacer { flex: 1; }
  .icon-btn { width: 30px; height: 30px; display: inline-flex; align-items: center; justify-content: center; border: 1px solid var(--divider-color); border-radius: 10px; background: transparent; color: var(--secondary-text-color); cursor: pointer; padding: 0; line-height: 1; transition: color 120ms, border-color 120ms, background 120ms; }
  .icon-btn:hover { color: var(--primary-color); border-color: var(--primary-color); background: rgba(3, 169, 244, 0.05); }
  .icon-btn:disabled { opacity: 0.35; cursor: default; pointer-events: none; }
  .icon-btn.spinning { color: var(--primary-color); border-color: var(--primary-color); opacity: 1 !important; pointer-events: none; }
  .icon-btn.spinning ha-icon { animation: spin 0.7s linear infinite; }
  @keyframes spin { to { transform: rotate(360deg); } }
  .chevron, .entity-chevron { font-size: 9px; color: var(--secondary-text-color); transition: transform 150ms; }
  .entity-block.open .entity-chevron { transform: rotate(180deg); }
  .entity-block { width: 100%; min-width: 0; max-width: 100%; border: 1px solid var(--divider-color); border-radius: var(--ha-card-border-radius, 12px); background: var(--secondary-background-color, var(--ha-card-background)); overflow-x: clip; transition: border-color 120ms ease; }
  .entity-block:hover { border-color: color-mix(in srgb, var(--primary-color) 55%, var(--divider-color)); }
  .entity-summary { width: 100%; min-width: 0; display: flex; align-items: center; gap: 8px; overflow: hidden; padding: 9px 10px 9px 12px; cursor: pointer; user-select: none; border-radius: var(--ha-card-border-radius, 12px); transition: background-color 120ms ease; }
  .entity-summary:hover { background: color-mix(in srgb, var(--primary-color) 5%, var(--secondary-background-color, var(--ha-card-background))); }
  .entity-meta { margin-left: auto; display: inline-flex; align-items: center; gap: 8px; flex: 0 0 auto; }
  /* Clipped sideways only: a device tile's class badge hangs below the tile. */
  .entity-name { font-size: 13px; font-weight: 700; flex: 1 1 0; min-width: 0; display: inline-flex; align-items: center; gap: 8px; overflow-x: clip; }
  .entity-name-icon { display: inline-flex; align-items: center; justify-content: center; color: var(--state-icon-color, var(--secondary-text-color)); flex-shrink: 0; }
  .entity-name-icon ha-icon { --mdc-icon-size: 16px; }
  /* The hub's own icon on its tile (row height unchanged: 30px like the buttons). */
  .entity-name-icon--tile { --entity-tile-size: 30px; --entity-tile-ring: var(--secondary-background-color, var(--ha-card-background)); }
  .entity-name-copy { flex: 1 1 auto; min-width: 0; display: flex; flex-direction: column; justify-content: center; gap: 0; overflow: hidden; }
  .entity-name-label { display: block; min-width: 0; line-height: 1.15; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .entity-body { display: none; }
  .entity-block.open .entity-body { display: block; }
  .entity-block.open > .entity-summary { position: sticky; top: 0; z-index: 2; background: var(--secondary-background-color, var(--ha-card-background)); border-bottom: 1px solid var(--divider-color); border-radius: var(--ha-card-border-radius, 12px) var(--ha-card-border-radius, 12px) 0 0; }
  .id-badge { display: inline-flex; align-items: center; gap: 4px; font-size: 9px; font-weight: 600; font-family: "SF Mono", "Fira Code", Consolas, monospace; background: var(--ha-card-background, var(--card-background-color, var(--primary-background-color))); border-radius: calc(var(--ha-card-border-radius, 12px) * 0.4); padding: 2px 5px; flex-shrink: 0; white-space: nowrap; min-width: 68px; justify-content: space-between; }
  .id-badge span:first-child { color: var(--secondary-text-color); }
  .id-badge span:last-child { color: var(--primary-text-color); text-align: right; }
  .entity-count { display: block; min-width: 0; font-size: 10px; font-weight: 400; line-height: 1.05; color: var(--secondary-text-color); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .cache-panel-header {
    margin-top: 6px;
    margin-bottom: 8px;
    gap: 18px;
  }
  .cache-panel-header .refresh-action { display: inline-flex; align-items: center; gap: 8px; }
  .refresh-list-label--clickable { cursor: pointer; -webkit-user-select: none; user-select: none; }
  .refresh-list-label--clickable:hover { color: var(--primary-text-color); }
  .refresh-list-label--clickable[aria-disabled="true"] { cursor: default; }
  .refresh-list-label--clickable[aria-disabled="true"]:hover { color: var(--secondary-text-color); }
  .cache-panel-body,
  .secondary-tab-panel--connected .cache-panel-body {
    min-width: 0;
    grid-template-columns: minmax(0, 1fr);
    overflow-x: hidden;
    padding-top: 0;
  }
  .entity-chevron { font-size: 8px; color: var(--secondary-text-color); transition: transform 150ms; flex-shrink: 0; }
  /* Activity re-order mode: rows swap the play icon for a drag handle,
     take an alternate background, and become draggable as a whole. */
  .entity-block--reorder {
    background: color-mix(in srgb, var(--primary-color) 9%, var(--secondary-background-color, var(--ha-card-background)));
    border-color: color-mix(in srgb, var(--primary-color) 35%, var(--divider-color));
    cursor: grab;
  }
  .entity-block--reorder:active { cursor: grabbing; }
  .entity-block--reorder .entity-summary { cursor: inherit; }
  .entity-block--reorder .entity-summary:hover { background: transparent; }
  .entity-block--reorder .entity-name-icon { color: var(--primary-color); }
  .cache-reorder-list { min-width: 0; display: grid; grid-template-columns: minmax(0, 1fr); gap: 6px; align-content: start; }
  .cache-reorder-sortable { display: block; min-width: 0; }
  .sortable-ghost.entity-block--reorder { opacity: 0.45; }
  .cache-list-footer { display: flex; flex-direction: column; gap: 8px; padding: 12px 0 4px; }
  .cache-reorder-hint { font-size: 11.5px; color: var(--secondary-text-color); }
  .cache-footer-error { font-size: 12px; color: var(--error-color, #db4437); }
  .cache-footer-actions { display: flex; gap: 8px; flex-wrap: wrap; }
  .cache-footer-btn {
    display: inline-flex; align-items: center; gap: 6px;
    border: 1px solid var(--divider-color);
    border-radius: calc(var(--ha-card-border-radius, 12px) * 0.85);
    background: transparent;
    color: var(--primary-text-color);
    font: inherit; font-size: 12.5px; font-weight: 700;
    padding: 7px 12px; cursor: pointer;
  }
  .cache-footer-btn ha-icon { --mdc-icon-size: 16px; }
  .cache-footer-btn:hover:not([disabled]) { border-color: color-mix(in srgb, var(--primary-color) 55%, var(--divider-color)); }
  .cache-footer-btn[disabled] { opacity: 0.5; cursor: default; }
  .cache-footer-btn--primary { border-color: var(--primary-color); background: color-mix(in srgb, var(--primary-color) 18%, transparent); }
  /* The theme's dialog blur (--sb-dialog-backdrop-filter) sits on a
     pseudo-element, never on the dialog itself: a backdrop-filter makes the
     dialog the containing block of its position: fixed descendants (the
     dropdown lists and their click-away backdrops), which then measure from
     the dialog's corner and are clipped by its overflow — under the glass
     themes the lists sat adrift and the dialog body went blank. isolation
     keeps the pseudo-element under the dialog's own content. Same pattern in
     the tab stylesheets that declare their own .dialog. */
  /* Add Activity dialog. */
  .cache-modal-backdrop { position: fixed; inset: 0; z-index: 9999; display: flex; align-items: center; justify-content: center; padding: max(18px, var(--sb-dialog-top, 8px)) 18px 18px; background: rgba(0, 0, 0, 0.52); }
  .cache-dialog {
    width: min(420px, calc(100vw - 36px));
    display: flex; flex-direction: column; gap: 12px;
    padding: 16px;
    border-radius: calc(var(--ha-card-border-radius, 12px) * 1.33);
    border: 1px solid var(--divider-color);
    background: var(--sb-dialog-surface, var(--ha-dialog-surface-background, var(--mdc-theme-surface, var(--card-background-color, var(--primary-background-color, #fff)))));
    position: relative; isolation: isolate;
    box-shadow: var(--ha-card-box-shadow, 0 8px 28px rgba(0,0,0,0.28));
  }
  .cache-dialog::before { content: ""; position: absolute; inset: 0; z-index: -1; border-radius: inherit; pointer-events: none; -webkit-backdrop-filter: var(--sb-dialog-backdrop-filter, none); backdrop-filter: var(--sb-dialog-backdrop-filter, none); }
  .cache-dialog-title { font-size: 16px; font-weight: 700; color: var(--primary-text-color); }
  .cache-dialog-text { font-size: 13px; line-height: 1.55; color: var(--secondary-text-color); }
  .cache-dialog-input {
    width: 100%; box-sizing: border-box;
    padding: 9px 10px;
    border: 1px solid var(--sb-field-border);
    border-radius: calc(var(--ha-card-border-radius, 12px) * 0.7);
    background: var(--sb-field-surface);
    color: var(--primary-text-color);
    font: inherit; font-size: 13.5px;
  }
  .cache-dialog-input:focus { outline: none; border-color: var(--primary-color); }
  .cache-dialog-field { display: flex; flex-direction: column; gap: 4px; }
  .cache-dialog-label { font-size: 11px; font-weight: 600; letter-spacing: 0.02em; color: var(--secondary-text-color); }
  /* Native <select> in the dialog: same field surface as the text input;
     the popup rows follow the measured theme polarity (see the note on
     color-scheme above). */
  .cache-dialog-select { cursor: pointer; }
  .cache-dialog-select:disabled { cursor: default; opacity: 0.6; }
  .cache-dialog-actions { display: flex; justify-content: flex-end; gap: 8px; }
  .inner-section-label { padding: 5px 12px 4px; font-size: 10px; font-weight: 700; letter-spacing: 0.05em; text-transform: uppercase; color: var(--secondary-text-color); background: var(--primary-background-color, rgba(0,0,0,0.04)); border-top: 1px solid var(--divider-color); margin-top: 2px; }
  .inner-section-label:first-child { border-top: none; margin-top: 0; }
  .inner-row { display: flex; align-items: center; gap: 6px; padding: 5px 8px; }
  .inner-row:hover { background: var(--sb-overlay-hover); }
  .inner-row--clickable { cursor: pointer; }
  .entity-summary[role="button"]:focus-visible, .inner-row--clickable:focus-visible { outline: 2px solid var(--primary-color); outline-offset: -2px; }
  .inner-row--clickable:hover { background: color-mix(in srgb, var(--primary-color) 8%, transparent); }
  .inner-row--clickable:active { background: color-mix(in srgb, var(--primary-color) 15%, transparent); }
  .inner-label { font-size: 12px; font-weight: 500; flex: 1; min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .inner-badges { display: flex; gap: 4px; flex-shrink: 0; }
  .buttons-grid { display: grid; grid-template-columns: 1fr 1fr; column-gap: 6px; }
  .buttons-col { display: flex; flex-direction: column; }
  .inner-empty { padding: 8px 12px; font-size: 11px; color: var(--secondary-text-color); font-style: italic; }
  .cache-state { flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 8px; padding: 24px 16px; text-align: center; font-size: 13px; line-height: 1.6; }
  .cache-state-icon { font-size: 32px; line-height: 1; margin-bottom: 4px; }
  .cache-state-sub { font-size: 12px; line-height: 1.5; max-width: 260px; }
  .cache-enable-state { gap: 14px; max-width: 360px; margin: 0 auto; }
  .cache-enable-state .cache-state-title { font-size: 18px; font-weight: 800; letter-spacing: -0.01em; }
  .cache-enable-state .cache-state-sub { font-size: 13px; color: var(--secondary-text-color); max-width: 320px; }
  .cache-enable-icon { width: 64px; height: 64px; display: grid; place-items: center; border-radius: var(--ha-card-border-radius, 12px); color: var(--primary-color); background: color-mix(in srgb, var(--primary-color) 14%, transparent); margin-bottom: 4px; }
  .cache-enable-icon ha-icon { --mdc-icon-size: 34px; }
  .cache-enable-btn { display: inline-flex; align-items: center; gap: 8px; margin-top: 6px; padding: 12px 22px; border-radius: var(--ha-card-border-radius, 12px); border: 1px solid color-mix(in srgb, var(--primary-color) 60%, var(--divider-color)); background: color-mix(in srgb, var(--primary-color) 22%, var(--ha-card-background, var(--card-background-color))); color: var(--primary-text-color); font: inherit; font-size: 14px; font-weight: 700; cursor: pointer; transition: transform 120ms ease, background 120ms ease, border-color 120ms ease, box-shadow 120ms ease; box-shadow: 0 4px 14px color-mix(in srgb, var(--primary-color) 22%, transparent); }
  .cache-enable-btn:hover:not(:disabled) { transform: translateY(-1px); background: color-mix(in srgb, var(--primary-color) 28%, var(--ha-card-background, var(--card-background-color))); border-color: var(--primary-color); box-shadow: 0 6px 18px color-mix(in srgb, var(--primary-color) 28%, transparent); }
  .cache-enable-btn:active:not(:disabled) { transform: translateY(0); }
  .cache-enable-btn:disabled { opacity: 0.55; cursor: default; transform: none; box-shadow: none; }
  .cache-enable-btn ha-icon { --mdc-icon-size: 20px; color: var(--primary-color); }
  .version-mismatch-state { flex: 1; display: flex; flex-direction: column; justify-content: center; gap: 18px; padding: 24px 32px 40px; }
  .version-mismatch-header { display: flex; align-items: flex-start; gap: 14px; }
  .version-mismatch-icon { flex-shrink: 0; display: inline-flex; padding-top: 3px; color: var(--warning-color, #ff9800); }
  .version-mismatch-icon ha-icon { --mdc-icon-size: 26px; }
  .version-mismatch-title { font-size: 20px; font-weight: 800; line-height: 1.25; color: var(--primary-text-color); }
  .version-mismatch-copy { font-size: 13px; line-height: 1.65; color: var(--secondary-text-color); }
  .version-mismatch-versions { display: grid; grid-template-columns: 1fr 1fr; border: 1px solid color-mix(in srgb, var(--error-color, #db4437) 22%, var(--divider-color)); border-radius: calc(var(--ha-card-border-radius, 12px) + 2px); background: color-mix(in srgb, var(--error-color, #db4437) 4%, var(--card-background-color, var(--ha-card-background))); overflow: hidden; }
  .version-mismatch-row { display: flex; flex-direction: column; gap: 5px; padding: 14px 18px; }
  .version-mismatch-row + .version-mismatch-row { border-left: 1px solid color-mix(in srgb, var(--error-color, #db4437) 18%, var(--divider-color)); }
  .version-mismatch-label { font-size: 10px; font-weight: 800; letter-spacing: 0.09em; text-transform: uppercase; color: var(--secondary-text-color); }
  .version-mismatch-value { font-size: 18px; font-weight: 700; font-family: "SF Mono", "Fira Code", Consolas, monospace; color: var(--primary-text-color); word-break: break-word; }
  .backend-unavailable-state { flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 12px; padding: 24px 32px; text-align: center; }
  .backend-unavailable-icon { color: var(--secondary-text-color); display: inline-flex; }
  .backend-unavailable-icon ha-icon { --mdc-icon-size: 40px; }
  .backend-unavailable-title { font-size: 16px; font-weight: 700; color: var(--primary-text-color); }
  .backend-unavailable-copy { font-size: 13px; line-height: 1.6; color: var(--secondary-text-color); max-width: 320px; }
  /* The Settings subtabs (Hub, Global): the hub card and the lists scroll together. */
  .settings-panel { flex: 1; min-width: 0; min-height: 0; display: flex; flex-direction: column; }
  .settings-body > .hub-compact-card, .settings-body > .settings-list { flex-shrink: 0; }
  .hub-compact-card { display: flex; align-items: center; gap: 14px; padding: 12px 14px; border: 1px solid color-mix(in srgb, var(--primary-text-color) 12%, var(--divider-color)); border-radius: calc(var(--ha-card-border-radius, 12px) + 2px); background: var(--ha-card-background, var(--card-background-color, #fff)); }
  .hub-compact-left { display: flex; align-items: center; gap: 12px; flex: 1; min-width: 0; }
  .hub-compact-icon-wrap { position: relative; flex-shrink: 0; width: 52px; height: 52px; border-radius: 14px; background: white; border: 1.5px solid color-mix(in srgb, var(--primary-text-color) 10%, var(--divider-color)); display: flex; align-items: center; justify-content: center; transition: color 250ms ease, border-color 250ms ease; }
  .hub-compact-icon-wrap--on { color: #48b851; border-color: color-mix(in srgb, #48b851 35%, var(--divider-color)); }
  .hub-compact-icon-wrap--off { color: color-mix(in srgb, var(--secondary-text-color) 45%, transparent); }
  .hub-compact-icon { width: 33px; height: 33px; display: block; }
  .hub-compact-badge { position: absolute; bottom: -5px; right: -5px; width: 18px; height: 18px; border-radius: 50%; border: 2px solid var(--ha-card-background, var(--card-background-color, #fff)); background: var(--ha-card-background, var(--card-background-color, #fff)); display: flex; align-items: center; justify-content: center; transition: color 250ms ease; }
  .hub-compact-badge ha-icon { --mdc-icon-size: 12px; }
  .hub-compact-badge--on { color: #67b7ff; }
  .hub-compact-badge--off { color: color-mix(in srgb, var(--secondary-text-color) 45%, transparent); }
  .hub-compact-text { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 1px; }
  .hub-compact-name-row { display: flex; align-items: center; gap: 6px; min-width: 0; }
  .hub-compact-name { font-size: 15px; font-weight: 800; line-height: 1.2; color: var(--primary-text-color); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .hub-rename-btn { width: 24px; height: 24px; border-radius: 8px; flex-shrink: 0; }
  .hub-rename-btn ha-icon { --mdc-icon-size: 15px; }
  /* The rename pencil inside a setting's sentence, right behind the name
     chip; the negative block margins keep the line as tall as the text. */
  .setting-inline-rename-btn { vertical-align: middle; margin-block: -4px; margin-inline-start: 4px; }
  .hub-compact-meta { font-size: 11.5px; color: var(--secondary-text-color); line-height: 1.4; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .hub-fw-chip { display: inline-flex; align-items: center; gap: 4px; margin-top: 2px; padding: 1px 7px; border-radius: 999px; font-size: 10.5px; font-weight: 700; vertical-align: middle; color: color-mix(in srgb, var(--warning-color, #f59e0b) 30%, var(--primary-text-color)); border: 1px solid color-mix(in srgb, var(--warning-color, #f59e0b) 40%, transparent); background: color-mix(in srgb, var(--warning-color, #f59e0b) 12%, transparent); }
  .hub-fw-chip ha-icon { --mdc-icon-size: 12px; display: inline-flex; }
  .hub-compact-stats { display: flex; align-items: center; gap: 0; flex-shrink: 0; }
  .hub-compact-stat { display: flex; flex-direction: row; align-items: center; gap: 9px; padding: 0 14px; }
  .hub-compact-stat-icon { display: inline-flex; align-items: center; color: var(--secondary-text-color); flex-shrink: 0; }
  .hub-compact-stat-svg { width: 20px; height: 20px; }
  .hub-compact-stat-text { display: flex; flex-direction: column; gap: 1px; }
  .hub-compact-stat-value { font-size: 17px; font-weight: 800; color: var(--primary-text-color); line-height: 1; }
  .hub-compact-stat-label { font-size: 11px; color: var(--secondary-text-color); font-weight: 500; }
  .hub-compact-divider { width: 1px; height: 36px; background: color-mix(in srgb, var(--primary-text-color) 10%, var(--divider-color)); flex-shrink: 0; }
  /* The small modal dialog, as the backup editor draws it
     (backup-tab-styles.ts): hosts that render inside the card's own shadow
     root (the Settings tab's hub rename) get the same rules here. */
  .modal-backdrop { position: fixed; inset: 0; z-index: 9999; display: flex; align-items: center; justify-content: center; padding: max(18px, var(--sb-dialog-top, 8px)) 18px 18px; background: rgba(0, 0, 0, 0.52); }
  .dialog { width: min(760px, calc(100vw - 36px)); max-height: min(82vh, 900px, 100%); display: flex; flex-direction: column; border-radius: calc(var(--ha-card-border-radius, 12px) * 1.33); border: 1px solid var(--divider-color); background: var(--sb-dialog-surface, var(--ha-dialog-surface-background, var(--mdc-theme-surface, var(--card-background-color, var(--primary-background-color, #fff))))); position: relative; isolation: isolate; box-shadow: var(--ha-card-box-shadow, 0 8px 28px rgba(0,0,0,0.28)); overflow: hidden; }
  .dialog::before { content: ""; position: absolute; inset: 0; z-index: -1; border-radius: inherit; pointer-events: none; -webkit-backdrop-filter: var(--sb-dialog-backdrop-filter, none); backdrop-filter: var(--sb-dialog-backdrop-filter, none); }
  .dialog.small { width: min(500px, calc(100vw - 36px)); }
  .dialog-header, .dialog-footer { display: flex; align-items: center; gap: 12px; padding: 14px 16px; }
  .dialog-header { border-bottom: 1px solid var(--divider-color); }
  .dialog-title { font-size: 16px; flex: 1; color: var(--primary-text-color); }
  .dialog-close { width: 30px; height: 30px; display: inline-flex; align-items: center; justify-content: center; padding: 0; border: 1px solid var(--divider-color); border-radius: calc(var(--ha-card-border-radius, 12px) * 0.85); background: var(--ha-card-background, var(--card-background-color)); color: var(--secondary-text-color); cursor: pointer; transition: border-color 120ms ease, background-color 120ms ease, transform 80ms ease, color 120ms ease; }
  .dialog-close:hover { border-color: var(--primary-color); background: color-mix(in srgb, var(--primary-color) 10%, var(--ha-card-background, var(--card-background-color))); color: var(--primary-text-color); }
  .dialog-close:active { transform: translateY(1px); }
  .dialog-close ha-icon { --mdc-icon-size: 16px; }
  .dialog-body {
    padding: 16px;
    display: flex;
    flex-direction: column;
    gap: 12px;
    overflow-y: auto;
    --ha-color-form-background: var(
      --sb-field-surface,
      var(
        --secondary-background-color,
        color-mix(in srgb, var(--ha-card-background, var(--card-background-color)) 92%, black)
      )
    );
    --ha-color-form-background-hover: var(--ha-color-form-background);
  }
  .dialog-body ha-input, .dialog-body ha-textfield { width: 100%; }
  .dialog-field-helper { font-size: 13px; line-height: 1.5; color: var(--secondary-text-color); overflow-wrap: anywhere; }
  .dialog-body ha-input { --ha-input-padding-top: 0; --ha-input-padding-bottom: 0; }
  .dialog-footer { border-top: 1px solid var(--divider-color); justify-content: space-between; flex-wrap: wrap; }
  .dialog-footer-actions { display: flex; gap: 8px; margin-left: auto; }
  .dialog-footer-note { flex: 1 1 140px; min-height: 18px; min-width: 0; font-size: 13px; color: var(--error-color, #db4437); }
  .dialog-btn { border: 1px solid var(--divider-color); border-radius: calc(var(--ha-card-border-radius, 12px) * 0.85); padding: 8px 12px; background: transparent; color: var(--primary-text-color); font: inherit; font-size: 13px; font-weight: 700; cursor: pointer; }
  .dialog-btn:hover:not(:disabled) { border-color: color-mix(in srgb, var(--primary-color) 55%, var(--divider-color)); }
  .dialog-btn-primary { border-color: var(--primary-color); background: color-mix(in srgb, var(--primary-color) 18%, transparent); }
  .dialog-btn:disabled, .dialog-close:disabled { opacity: 0.45; cursor: default; }
  @container sofabaton-card (max-width: 480px) {
    .modal-backdrop { padding: var(--sb-dialog-top, 8px) 0 0; align-items: flex-start; }
    .dialog, .dialog.small { width: min(100vw, 100%); max-height: 100%; border-radius: calc(var(--ha-card-border-radius, 12px) * 1.8) calc(var(--ha-card-border-radius, 12px) * 1.8) 0 0; }
    .dialog-footer { flex-direction: column; align-items: stretch; }
    .dialog-footer-actions { width: 100%; }
    .dialog-footer-actions .dialog-btn { flex: 1 1 0; }
    .dialog-footer-note { min-height: 0; }
  }
  @container sofabaton-card (max-width: 480px) {
    /* Pull the primary tabs together: the longer translated labels
       (Automatisierung, Automatisering, Sauvegarde) need the room more
       than the gutters do. */
    .tabs { padding-inline: 4px; gap: 0; }
    .tabs-scroll { gap: 0; overflow-x: auto; scrollbar-width: none; }
    .tabs-scroll::-webkit-scrollbar { display: none; }
    .tab-btn { padding-inline: 6px; }
    .tab-btn--menu { gap: 2px; padding-inline: 6px; }
    /* The Activities / Devices rows are tight enough on a phone that the
       "DevID:" prefix costs more than it explains — keep the number. */
    .entity-meta .id-badge { min-width: 0; justify-content: center; }
    .entity-meta .id-badge span:first-child { display: none; }
    .hub-compact-stats { display: none; }
    .entity-chevron { display: none; }
    .card-topbar { padding: 4px 8px; gap: 6px; }
    .card-bottom-dock { padding: 5px 8px; }
    .card-bottom-dock-center { font-size: 10px; }
    .hub-picker-btn { max-width: min(100vw - 32px, 320px); }
    .chip-name { max-width: 220px; }
    .card-brand { font-size: 9px; letter-spacing: 0.1em; }
    .cache-panel-header {
      margin-top: 5px;
      margin-bottom: 6px;
    }
  }
`];
