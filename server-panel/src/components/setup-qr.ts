// A HomeKit setup QR code (`X-HM://...`) as an inline SVG, black on a white
// tile so it scans in either theme. Used by Hub settings > Apple Home (a
// hub's TV) and the Wifi Commands page (the Apple Home buttons' bridge).

import { html, svg, css, type TemplateResult } from "lit";
import qrcode from "qrcode-generator";

/** The QR code's dark modules for an `X-HM://` payload (alphanumeric mode, error correction M). */
export function qrModules(payload: string): boolean[][] {
  const code = qrcode(0, "M");
  // X-HM payloads are upper-case letters, digits, ':' and '/': QR's alphanumeric set.
  code.addData(payload, /^[0-9A-Z $%*+\-./:]*$/.test(payload) ? "Alphanumeric" : "Byte");
  code.make();
  const size = code.getModuleCount();
  return Array.from({ length: size }, (_row, r) => Array.from({ length: size }, (_col, c) => code.isDark(r, c)));
}

export const SETUP_QR_CSS = css`
  .qr { width: 168px; height: 168px; padding: 10px; border-radius: 10px; background: #fff; flex: none; box-sizing: content-box; }
  .qr svg { display: block; width: 100%; height: 100%; }
`;

/** The tile (`.qr`, see SETUP_QR_CSS) with the code drawn in it. */
export function renderSetupQr(payload: string): TemplateResult {
  let modules: boolean[][];
  try {
    modules = qrModules(payload);
  } catch {
    return html`<div class="qr" aria-label="Setup QR code unavailable"></div>`;
  }
  const size = modules.length;
  const quiet = 2;
  const cells: string[] = [];
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (modules[r][c]) cells.push(`M${c + quiet} ${r + quiet}h1v1h-1z`);
    }
  }
  const box = size + quiet * 2;
  return html`<div class="qr"><svg viewBox="0 0 ${box} ${box}" shape-rendering="crispEdges" role="img" aria-label=${payload}>
    ${svg`<path d=${cells.join("")} fill="#000"></path>`}
  </svg></div>`;
}
