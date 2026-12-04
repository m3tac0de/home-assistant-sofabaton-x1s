// A "Beta" badge for a feature that ships in a final release but is still
// being tried out (Apple Home in server 0.3.0), and the link for feedback.

import { css, html, type TemplateResult } from "lit";

export const FEEDBACK_URL = "https://github.com/m3tac0de/home-assistant-sofabaton-x1s/issues";

export const BETA_BADGE_CSS = css`
  .beta-badge { display: inline-block; vertical-align: middle; padding: 1px 6px; border-radius: 9px;
    background: rgba(var(--sbp-accent-rgb), 0.16); color: var(--sbp-accent); font-size: 10px; font-weight: 700;
    letter-spacing: 0.06em; text-transform: uppercase; line-height: 1.5; }
`;

export function betaBadge(): TemplateResult {
  return html`<span class="beta-badge" title="Beta: still being tried out, feedback welcome">Beta</span>`;
}

/** One sentence and a link that ask for reports on a beta feature. */
export function betaFeedback(feature: string): TemplateResult {
  return html`${feature} is in beta. Please
    <a href=${FEEDBACK_URL} target="_blank" rel="noopener">report what works and what does not</a>.`;
}
