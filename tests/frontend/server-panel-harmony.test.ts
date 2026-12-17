// The server panel's Harmony import backend (plan H5c): routes in, the import
// panel's codes out.
import assert from "node:assert/strict";
import test from "node:test";
import { PanelApi } from "../../server-panel/src/panel-api";
import { harmonyBackend } from "../../server-panel/src/harmony-backend";

function api(responses: Array<{ status: number; body: unknown }>, seen: Array<{ url: string; init: RequestInit }>) {
  return new PanelApi("http://panel.test", async (input, init) => {
    seen.push({ url: String(input), init: init ?? {} });
    const next = responses.shift() ?? { status: 200, body: {} };
    return new Response(JSON.stringify(next.body), { status: next.status, headers: { "Content-Type": "application/json" } });
  });
}

test("the upload sends the file as the raw body with its name in the query", async () => {
  const seen: Array<{ url: string; init: RequestInit }> = [];
  const backend = harmonyBackend(api([{ status: 200, body: { session_id: "s1", filename: "stock.tar.gz", devices: 14 } }], seen), "hub-1");
  const file = new File([new Uint8Array([1, 2, 3])], "stock.tar.gz");
  assert.deepEqual(await backend.upload(file), { session_id: "s1", filename: "stock.tar.gz", devices: 14 });
  assert.match(seen[0].url, /\/harmony\/upload\?filename=stock\.tar\.gz$/);
  assert.equal(seen[0].init.method, "POST");
  assert.equal(seen[0].init.body, file);
  assert.equal((seen[0].init.headers as Record<string, string>)["Content-Type"], "application/octet-stream");
});

test("convert goes to the hub's route with the answers", async () => {
  const seen: Array<{ url: string; init: RequestInit }> = [];
  const backend = harmonyBackend(api([{ status: 200, body: { hub_version: "X2" } }], seen), "hub-1");
  await backend.convert("s1", { "ip:x": { ip: "192.0.2.5" } });
  assert.match(seen[0].url, /\/hubs\/hub-1\/harmony\/convert$/);
  assert.deepEqual(JSON.parse(String(seen[0].init.body)), { session_id: "s1", answers: { "ip:x": { ip: "192.0.2.5" } } });
});

test("problems become the codes the import panel reads", async () => {
  const seen: Array<{ url: string; init: RequestInit }> = [];
  const cases: Array<[string, number, string]> = [
    ["harmony_session_expired", 404, "expired"],
    ["harmony_unrecognized_format", 422, "unrecognized_format"],
    ["hub_model_unknown", 409, "hub_model_unknown"],
    ["anything", 401, "access_denied"],
  ];
  for (const [type, status, code] of cases) {
    const backend = harmonyBackend(api([{ status, body: { type, title: "Nope", detail: "why" } }], seen), "hub-1");
    await assert.rejects(backend.discover("s1", "ip:x"), (error: Error & { code?: string }) => {
      assert.equal(error.code, code);
      assert.match(error.message, /Nope: why/);
      return true;
    });
  }
});
