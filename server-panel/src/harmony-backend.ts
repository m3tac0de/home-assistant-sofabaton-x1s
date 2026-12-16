// The server panel's HarmonyImportBackend (plan H5c): the Harmony import panel's
// calls as server routes. Problems become errors whose ``code`` is what the
// panel expects from Home Assistant's WebSocket errors (``link_button`` ...).

import type { HarmonyImportBackend } from "../../custom_components/sofabaton_x1s/www/src/shared/ha-context";
import { problemText, type ApiResponse, type PanelApi } from "./panel-api";

/** Server problem types under the codes the import panel reads. */
const CODES: Record<string, string> = {
  hue_link_button: "link_button",
  hue_refused: "refused",
  hue_unreachable: "unreachable",
  harmony_session_expired: "expired",
};

function ok<T>(response: ApiResponse<T>): T {
  if (response.ok && response.body !== null) return response.body;
  const type = String((response.body as { type?: unknown } | null)?.type ?? "");
  const code = [401, 403].includes(response.status) ? "access_denied"
    : response.status === 413 ? "too_large" : CODES[type] ?? type.replace(/^harmony_/, "");
  throw Object.assign(new Error(problemText(response)), { code });
}

export function harmonyBackend(api: PanelApi, hubId: string): HarmonyImportBackend {
  return {
    upload: async (file) => ok(await api.harmonyUpload(file, file.name)),
    convert: async (sessionId, answers) => ok(await api.harmonyConvert(hubId, sessionId, answers)),
    discover: async (sessionId, targetId) => ok(await api.harmonyDiscover(sessionId, targetId)),
    pairHue: async (sessionId, needId, ip) => ok(await api.harmonyPairHue(sessionId, needId, ip)),
    forget: async (sessionId) => {
      await api.harmonyForget(sessionId);
    },
  };
}
