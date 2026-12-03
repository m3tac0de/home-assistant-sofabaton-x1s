// Hub settings > Apple Home (docs/internal/server-homekit-plan.md, H3):
// the API client's homekit calls, the state and pairing lines, the QR
// matrix, and the view's flow (setup code while unpaired, the sign-in
// hint, the reset that asks first) over a fake fetch.

import assert from "node:assert/strict";
import test from "node:test";
import { nothing } from "lit";

import { PanelApi, type HomeKitView } from "../../server-panel/src/panel-api";
import { SUBTAB_LABELS, TOOL_SUBTABS } from "../../server-panel/src/panel-route";
import { HOMEKIT_VIEW_TAG, defineHomeKitView, homekitStateText, pairingText, qrModules } from "../../server-panel/src/views/homekit-view";

const HUB = "e26a44861b45";

function view(over: Partial<HomeKitView> = {}): HomeKitView {
  return {
    hub_id: HUB, enabled: true, running: true, waiting: false, paired: false, controllers: 0,
    name: "X1S HUB test", inputs: 3, port: 21064, last_error: null, next_retry_at: null, ...over,
  };
}

function fakeFetch(answer: (url: string, init?: RequestInit) => { status: number; body?: unknown }) {
  const calls: { url: string; init?: RequestInit }[] = [];
  const fetchImpl = async (url: string, init?: RequestInit): Promise<Response> => {
    calls.push({ url, init });
    const a = answer(url, init);
    return new Response(a.body === undefined ? null : JSON.stringify(a.body), { status: a.status, headers: { "content-type": "application/json" } });
  };
  return { calls, fetchImpl };
}

function templateText(template: unknown): string {
  if (template === nothing || template == null) return "";
  if (typeof template === "string" || typeof template === "number") return String(template);
  if (Array.isArray(template)) return template.map(templateText).join("");
  if (typeof template === "object") {
    const value = template as { strings?: unknown[]; values?: unknown[] };
    if (value.strings) return value.strings.map((part, i) => String(part) + templateText(value.values?.[i])).join("");
    if (Array.isArray(value.values)) return value.values.map(templateText).join("");
  }
  return "";
}

function element(fetchImpl: (url: string, init?: RequestInit) => Promise<Response>) {
  defineHomeKitView();
  const Ctor = customElements.get(HOMEKIT_VIEW_TAG) as unknown as { new (): HTMLElement };
  const el = new Ctor() as any;
  el.api = new PanelApi("http://host", fetchImpl);
  el.ctx = { hub: { hub_id: HUB, enabled: true, config: { name: null, host: "192.168.2.151" }, hub_name: "X1S HUB test" } };
  el._hubId = HUB;
  return el;
}

// -- route and API ----------------------------------------------------------------

test("Apple Home is a Hub settings subtab", () => {
  assert.deepEqual([...TOOL_SUBTABS.setup], ["hubs", "homekit"]);
  assert.equal(SUBTAB_LABELS.homekit, "Apple Home");
});

test("the homekit calls: read, switch, setup code, reset", async () => {
  const { calls, fetchImpl } = fakeFetch(() => ({ status: 200, body: view() }));
  const api = new PanelApi("http://host", fetchImpl);
  await api.homekit(HUB);
  await api.setHomeKit(HUB, true);
  await api.homekitSetup(HUB);
  await api.resetHomeKit(HUB);
  assert.deepEqual(calls.map((c) => [c.init?.method ?? "GET", c.url]), [
    ["GET", `http://host/api/v1/hubs/${HUB}/homekit`],
    ["PUT", `http://host/api/v1/hubs/${HUB}/homekit`],
    ["GET", `http://host/api/v1/hubs/${HUB}/homekit/setup`],
    ["POST", `http://host/api/v1/hubs/${HUB}/homekit/reset`],
  ]);
  assert.equal(calls[1].init?.body, JSON.stringify({ enabled: true }));
});

// -- the lines ----------------------------------------------------------------------

test("the state line names what runs, waits, or failed", () => {
  assert.deepEqual(homekitStateText(view({ enabled: false })), { text: "Off", tone: "off" });
  assert.deepEqual(homekitStateText(view()), { text: "In Apple Home on port 21064 (3 activities)", tone: "ok" });
  assert.equal(homekitStateText(view({ inputs: 1 })).text, "In Apple Home on port 21064 (1 activity)");
  assert.deepEqual(homekitStateText(view({ running: false, waiting: true })),
    { text: "Starts once the hub has shown its activities", tone: "warn" });
  const failed = homekitStateText(view({ running: false, last_error: "address in use", next_retry_at: "2026-12-01T14:00:00+00:00" }));
  assert.equal(failed.tone, "err");
  assert.match(failed.text, /^Could not start: address in use; next try at /);
});

test("the pairing line counts the controllers", () => {
  assert.equal(pairingText(view()), "Not paired yet");
  assert.equal(pairingText(view({ paired: true, controllers: 1 })), "Paired with Apple Home");
  assert.equal(pairingText(view({ paired: true, controllers: 2 })), "Paired with Apple Home (2 controllers)");
});

test("the QR code is a version 1 symbol for an X-HM payload, finder patterns in place", () => {
  const modules = qrModules("X-HM://00UPMEYQ7ABCD");
  assert.equal(modules.length, 21);
  assert.ok(modules.every((row) => row.length === 21));
  // The three finder patterns' outer rings.
  for (const [r, c] of [[0, 0], [0, 14], [14, 0]]) {
    for (let i = 0; i < 7; i++) {
      assert.ok(modules[r][c + i] && modules[r + 6][c + i] && modules[r + i][c] && modules[r + i][c + 6], `finder at ${r},${c}`);
    }
  }
});

// -- the view ----------------------------------------------------------------------

test("an unpaired TV shows its setup code and QR code", async () => {
  const { calls, fetchImpl } = fakeFetch((url) => url.endsWith("/setup")
    ? { status: 200, body: { hub_id: HUB, setup_code: "123-45-679", setup_uri: "X-HM://00UPMEYQ7ABCD", paired: false } }
    : { status: 200, body: view() });
  const el = element(fetchImpl);
  try {
    await el._load();
    assert.ok(calls.some((c) => c.url.endsWith("/homekit/setup")));
    const text = templateText(el._renderBody());
    assert.match(text, /123-45-679/);
    assert.match(text, /Add Anyway/);
    assert.match(text, /Stop showing in Apple Home/);
    assert.doesNotMatch(text, /Forget pairings/);
  } finally {
    el._stopPolling();
  }
});

test("a claimed server that refuses the setup code asks the user to sign in", async () => {
  const { fetchImpl } = fakeFetch((url) => url.endsWith("/setup")
    ? { status: 401, body: { type: "token_required", title: "A token is needed", status: 401 } }
    : { status: 200, body: view() });
  const el = element(fetchImpl);
  try {
    await el._load();
    assert.match(templateText(el._renderBody()), /Sign in to see the setup code/);
  } finally {
    el._stopPolling();
  }
});

test("a paired TV hides the code and resets only after asking", async () => {
  const { calls, fetchImpl } = fakeFetch((url, init) => {
    if (url.endsWith("/reset")) return { status: 200, body: view() };
    if (url.endsWith("/setup")) return { status: 200, body: { hub_id: HUB, setup_code: "123-45-679", setup_uri: "X-HM://00UPMEYQ7ABCD", paired: false } };
    return { status: 200, body: view({ paired: true, controllers: 1 }) };
  });
  const el = element(fetchImpl);
  try {
    await el._load();
    assert.ok(!calls.some((c) => c.url.endsWith("/setup")));
    let text = templateText(el._renderBody());
    assert.match(text, /Paired with Apple Home/);
    assert.doesNotMatch(text, /123-45-679/);
    await el._reset();                                  // first click: the question
    assert.ok(!calls.some((c) => c.url.endsWith("/reset")));
    text = templateText(el._renderBody());
    assert.match(text, /Forget every Apple Home pairing of this hub\?/);
    await el._reset();                                  // the confirm
    assert.ok(calls.some((c) => c.url.endsWith("/reset") && c.init?.method === "POST"));
    assert.equal(el._view.paired, false);
    assert.equal(el._setup.setup_code, "123-45-679");    // the code is back for the new pairing
  } finally {
    el._stopPolling();
  }
});

test("the switch turns the TV on and fetches the code", async () => {
  const { calls, fetchImpl } = fakeFetch((url, init) => {
    if (url.endsWith("/setup")) return { status: 200, body: { hub_id: HUB, setup_code: "123-45-679", setup_uri: "X-HM://00UPMEYQ7ABCD", paired: false } };
    if (init?.method === "PUT") return { status: 200, body: view() };
    return { status: 200, body: view({ enabled: false, running: false }) };
  });
  const el = element(fetchImpl);
  try {
    await el._load();
    assert.match(templateText(el._renderBody()), /Show in Apple Home/);
    await el._setEnabled(true);
    assert.ok(calls.some((c) => c.init?.method === "PUT" && c.init?.body === JSON.stringify({ enabled: true })));
    assert.equal(el._setup.setup_code, "123-45-679");
  } finally {
    el._stopPolling();
  }
});

test("a server without HomeKit says how to add it", () => {
  const el = element(fakeFetch(() => ({ status: 200, body: view() })).fetchImpl);
  el.available = false;
  const text = templateText(el._renderBody());
  assert.match(text, /does not have/);
  assert.match(text, /sofabaton-x-server\[homekit\]/);
  assert.doesNotMatch(text, /is in beta/);
});

test("the page marks Apple Home as beta, with a link for reports", async () => {
  const el = element(fakeFetch((url) => url.endsWith("/setup")
    ? { status: 200, body: { hub_id: HUB, setup_code: "123-45-679", setup_uri: "X-HM://00UPMEYQ7ABCD", paired: false } }
    : { status: 200, body: view() }).fetchImpl);
  try {
    // Before the first read and after it.
    assert.match(templateText(el._renderBody()), /Beta.*Apple Home is in beta/s);
    await el._load();
    const text = templateText(el._renderBody());
    assert.match(text, /class="beta-badge"/);
    assert.match(text, /Apple Home is in beta/);
    assert.match(text, /home-assistant-sofabaton-x1s\/issues/);
  } finally {
    el._stopPolling();
  }
});
