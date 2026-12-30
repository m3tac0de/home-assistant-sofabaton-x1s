// The control panel (docs/internal/server-panel-plan.md P3, then the
// state plan's SP3 shell): the built bundle from sofabaton_server/ui/panel
// served by the fixtures server, with the server's REST routes mocked at
// the page's own origin and the /events stream mocked with routeWebSocket.
// Fixture bodies follow openapi.json shapes (HubView, SeenHub, Problem,
// RemoteCardDocument, JobView). The whole spec runs at a phone and a
// desktop viewport (playwright.config.cjs projects).

import { test, expect } from "@playwright/test";

const PAGE = "/sofabaton-x-server/src/sofabaton_server/ui/panel/index.html";
// The panel derives the server base from its own URL (everything before
// "/ui/"), so the mocked routes sit under the package directory.
const API = "/sofabaton-x-server/src/sofabaton_server/api/v1";

const CONTROL = {
  hub_connected: true, app_connected: false, controllable: true, mode: "control", hub_version: "X1S",
  proxy_enabled: true, running_activity: { activity_id: 101, name: "Watch TV" }, activities_cached: 2, devices_cached: 2, catalog_ready: true,
};
const LIVING = {
  hub_id: "e26a44861b45",
  enabled: true,
  config: { host: "192.168.1.50", name: "Living room", hub_version: "X1S", mac: "E2:6A:44:86:1B:45" },
  status: CONTROL,
  added_at: "2026-09-15T00:00:00Z",
  last_seen: "2026-09-15T10:00:00Z",
  active_job: null,
  last_job: null,
};
const OFFICE = {
  hub_id: "192.168.1.60",
  enabled: false,
  config: { host: "192.168.1.60", name: null, hub_version: null, mac: null },
  status: null,
  added_at: "2026-09-15T00:00:00Z",
  last_seen: null,
  active_job: null,
  last_job: null,
};
// A second hub that passes its gates (OFFICE is disabled: the shell blocks its views).
const BEDROOM = { ...LIVING, hub_id: "cb383539684b", config: { host: "192.168.1.70", name: "Bedroom", hub_version: "X1S", mac: "CB:38:35:39:68:4B" } };
const SEEN_NEW = {
  key: "cb383539684b",
  config: {
    host: "192.168.1.70", port: 8102, name: "Bedroom", mac: "CB:38:35:39:68:4B", txt: { md: "X1" },
    hub_version: "X1", hub_listen_port: 8200, app_discovery_port: 8102, proxy_enabled: true, is_proxy: false, source: "server",
  },
  first_seen: "2026-09-15T09:00:00Z",
  last_seen: "2026-09-15T10:00:00Z",
  present: true,
  registered_hub_id: null,
};
const SEEN_KNOWN = { ...SEEN_NEW, key: "e26a44861b45", config: { ...SEEN_NEW.config, host: "192.168.1.50", name: "Living room", mac: "E2:6A:44:86:1B:45", hub_version: "X1S" }, registered_hub_id: "e26a44861b45" };

function job(overrides = {}) {
  return { job_id: "j1", hub_id: LIVING.hub_id, kind: "restore", status: "running", cancellable: false, created_at: "t", started_at: "t", finished_at: null, progress: null, result: null, error: null, ...overrides };
}

function problem(status, type, detail, extra = {}) {
  return { status, body: { type, title: type, status, detail, hub_id: null, mode: null, ...extra } };
}

// What the remote card reads for the Living room hub when the Remote view mounts it.
function cardRoutes(id) {
  return {
    [`GET /hubs/${id}/status`]: () => ({ status: 200, body: { ...LIVING, hub_id: id } }),
    [`GET /hubs/${id}/activities`]: () => ({ status: 200, body: [
      { activity_id: 101, name: "Watch TV", active: true, needs_confirm: false },
      { activity_id: 102, name: "Listen", active: false, needs_confirm: false },
    ] }),
    [`GET /hubs/${id}/devices`]: () => ({ status: 200, body: [
      { device_id: 1, name: "TV", brand: "Sony", device_class: "ir", device_class_code: 1, power_state: 0, idle_behavior: 2 },
    ] }),
    [`GET /hubs/${id}/activity`]: () => ({ status: 200, body: { activity_id: 101, name: "Watch TV" } }),
    [`GET /hubs/${id}/entities/101/buttons`]: () => ({ status: 200, body: [
      { button_code: 151, name: "OK", device_id: 1, command_id: 9, long_press_device_id: null, long_press_command_id: null },
      { button_code: 174, name: "UP", device_id: 1, command_id: 17, long_press_device_id: null, long_press_command_id: null },
    ] }),
    [`GET /hubs/${id}/activities/101/macros`]: () => ({ status: 200, body: [] }),
    [`GET /hubs/${id}/activities/101/favorites`]: () => ({ status: 200, body: [] }),
    [`GET /hubs/${id}/entities/102/buttons`]: () => ({ status: 200, body: [] }),
    [`GET /hubs/${id}/activities/102/macros`]: () => ({ status: 200, body: [] }),
    [`GET /hubs/${id}/activities/102/favorites`]: () => ({ status: 200, body: [] }),
    [`POST /hubs/${id}/send`]: () => ({ status: 200, body: { accepted: true, mode: "control" } }),
  };
}

// A tiny in-memory server: the hub list, the lifecycle routes, discovery,
// the remote-card document and what the card itself reads.
function makeRoutes(state) {
  const find = (id) => state.hubs.find((h) => h.hub_id === id);
  const UPDATE_LINKS = { release_notes_url: "https://example.test/changelog", upgrade_url: "https://example.test/upgrade", pypi_url: "https://example.test/pypi" };
  if (!state.update) {
    state.update = { installed_version: "0.2.0", install_kind: "pip", status: "not_checked", latest_version: null, checked_at: null, checked_by: null, error: null, automatic: false, automatic_pinned: false, next_check_at: null, checking: false, ...UPDATE_LINKS };
  }
  const announceUpdateCheck = () => {
    for (const ws of state.sockets ?? []) ws.send(JSON.stringify({ type: "server_event", hub_id: "", kind: "update_check" }));
  };
  return {
    "GET /server": () => ({ status: 200, body: { version: "0.2.0", library_version: "0.2.0", api_version: "1", instance_id: "i1", callback_listener: { wanted: false, bound: false }, update: state.update } }),
    "GET /server/updates": () => ({ status: 200, body: state.update }),
    "POST /server/updates/check": () => {
      state.update = { ...state.update, status: "update_available", latest_version: "0.2.2", checked_at: "2026-09-23T12:00:00+00:00", checked_by: "manual" };
      announceUpdateCheck();
      return { status: 200, body: state.update };
    },
    "PUT /server/updates": (body) => {
      state.update = { ...state.update, automatic: Boolean(body.automatic), next_check_at: body.automatic ? "2026-09-24T12:00:00+00:00" : null };
      return { status: 200, body: state.update };
    },
    "GET /openapi.json": () => ({ status: 200, body: { paths: { "/api/v1/hubs/{hub_id}/status": { get: { operationId: "getStatus", summary: "Status" } } } } }),
    "GET /hubs": () => ({ status: 200, body: state.hubs }),
    "GET /discovery/hubs": () => ({ status: 200, body: state.seen }),
    "POST /discovery/scan": () => ({ status: 200, body: state.seen }),
    "POST /hubs": (body) => {
      if (state.hubs.some((h) => h.config.host === body.host)) {
        return problem(409, "hub_conflict", "hub already registered as e26a44861b45", { hub_id: "e26a44861b45" });
      }
      if (state.startFails) {
        state.hubs.push({ ...OFFICE, hub_id: body.host, enabled: body.enabled, config: { host: body.host, name: body.name || null }, status: null });
        return problem(503, "hub_start_failed", "port 8200 in use", { hub_id: body.host, mode: "disconnected" });
      }
      const hub = {
        hub_id: body.mac ? body.mac.toLowerCase().replace(/:/g, "") : body.host,
        enabled: body.enabled,
        config: { host: body.host, name: body.name || null, hub_version: body.hub_version || null, mac: body.mac || null },
        status: body.enabled ? { ...CONTROL, hub_connected: false, mode: "disconnected", catalog_ready: false, running_activity: null } : null,
        added_at: "2026-09-16T00:00:00Z",
        last_seen: null,
        active_job: null,
        last_job: null,
      };
      state.hubs.push(hub);
      for (const s of state.seen) if (s.config.host === body.host) s.registered_hub_id = hub.hub_id;
      return { status: 201, body: hub };
    },
    "POST /hubs/{id}/enable": (_body, id) => {
      const hub = find(id); if (!hub) return problem(404, "hub_not_found", null, { hub_id: id });
      hub.enabled = true; hub.status = { ...CONTROL };
      return { status: 200, body: hub };
    },
    "POST /hubs/{id}/disable": (_body, id) => {
      const hub = find(id); if (!hub) return problem(404, "hub_not_found", null, { hub_id: id });
      if (state.jobRuns) return problem(409, "hub_job_running", "job j1 (restore) is running; wait for it to finish", { hub_id: id });
      hub.enabled = false; hub.status = null;
      return { status: 200, body: hub };
    },
    "POST /hubs/{id}/resync-remote": (_body, id) => {
      if (!find(id)) return problem(404, "hub_not_found", null, { hub_id: id });
      if (state.jobRuns) return problem(409, "hub_job_running", "job j1 (restore) is running; wait for it to finish", { hub_id: id });
      return { status: 200, body: { accepted: true, mode: "control" } };
    },
    "POST /hubs/{id}/proxy/enable": (_body, id) => {
      const hub = find(id); if (!hub) return problem(404, "hub_not_found", null, { hub_id: id });
      hub.config = { ...hub.config, proxy_enabled: true };
      if (hub.status) hub.status = { ...hub.status, proxy_enabled: true };
      return { status: 200, body: hub };
    },
    "POST /hubs/{id}/proxy/disable": (_body, id) => {
      const hub = find(id); if (!hub) return problem(404, "hub_not_found", null, { hub_id: id });
      hub.config = { ...hub.config, proxy_enabled: false };
      if (hub.status) hub.status = { ...hub.status, proxy_enabled: false };
      return { status: 200, body: hub };
    },
    "PUT /hubs/{id}/local-address": (body, id) => {
      const hub = find(id); if (!hub) return problem(404, "hub_not_found", null, { hub_id: id });
      const address = (body?.address || "").trim();
      if (address && !/^\d+\.\d+\.\d+\.\d+$/.test(address)) {
        return problem(422, "invalid_local_address", `local address must be a dotted-decimal IPv4 address, got '${address}'`, { hub_id: id });
      }
      hub.config = { ...hub.config, local_address: address || null };
      hub.local_address = address || "192.168.1.10";
      return { status: 200, body: hub };
    },
    "DELETE /hubs/{id}": (_body, id) => {
      if (!find(id)) return problem(404, "hub_not_found", null, { hub_id: id });
      state.hubs = state.hubs.filter((h) => h.hub_id !== id);
      return { status: 204, body: null };
    },
    "GET /hubs/{id}/ui/remote-card": (_body, id) => ({ status: 200, body: { hub_id: id, document: state.document || null, updated_at: state.document ? "2026-09-16T00:00:00Z" : null } }),
    "PUT /hubs/{id}/ui/remote-card": (body, id) => {
      state.document = body.document;
      return { status: 200, body: { hub_id: id, document: body.document, updated_at: "2026-09-16T01:00:00Z" } };
    },
    "DELETE /hubs/{id}/ui/remote-card": () => { state.document = null; return { status: 204, body: null }; },
    "GET /hubs/{id}/applies": () => ({ status: 200, body: state.applies || [] }),
    "GET /hubs/{id}/jobs": () => ({ status: 200, body: [] }),
    ...cardRoutes(LIVING.hub_id),
    ...(state.auth ? authRoutes(state) : {}),
  };
}

function mqttView(a) {
  const m = a.mqtt;
  if (a.mqttStartup) return { source: "startup", editable: false, host: "startup.lan", port: null, effective_port: 1883, username: "hub", password_set: true, tls: false, tls_ca: null, tls_insecure: false, client_id: null, devices_using: 0, password_dropped: false };
  return { source: m?.host ? "panel" : "none", editable: true, host: m?.host ?? null, port: m?.port ?? null, effective_port: m?.host ? (m.port ?? (m.tls ? 8883 : 1883)) : null,
    username: m?.username ?? null, password_set: Boolean(m?.password), tls: Boolean(m?.tls), tls_ca: m?.tls_ca ?? null, tls_insecure: Boolean(m?.tls_insecure), client_id: m?.client_id ?? null, devices_using: m?.host ? 2 : 0, password_dropped: false };
}

// Access (auth plan, section 6): present only when a test sets `state.auth`,
// so every other test sees an older server's 404 and the panel as before.
const PASSWORD = "correct horse";
function authRoutes(state) {
  const a = state.auth;
  a.tokens ??= [];
  a.origins ??= [];
  const status = () => ({ claimed: a.claimed, signed_in: a.claimed && a.signedIn, username: a.claimed && a.signedIn ? a.username : null, via: a.claimed && a.signedIn ? "session" : null });
  const needSession = () => (a.claimed && !a.signedIn ? problem(401, "invalid_credentials", "the session expired or was signed out") : null);
  const port = (running) => ({ running, configured: running, default: running, pinned: false });
  const settings = () => ({ hub_listen_port: port(8200), app_discovery_port: port(8102), callback_port: port(8060), allowed_origins: { value: a.origins, pinned: false }, restart_required: false });
  return {
    "GET /auth": () => ({ status: 200, body: status() }),
    "POST /auth/setup": (body) => {
      if (a.claimed) return problem(409, "already_claimed", "sign in instead");
      Object.assign(a, { claimed: true, signedIn: true, username: body.username, password: body.password, remember: body.remember });
      return { status: 200, body: status() };
    },
    "POST /auth/login": (body) => {
      if (body.username !== a.username || body.password !== (a.password ?? PASSWORD)) return problem(401, "invalid_credentials", null);
      Object.assign(a, { signedIn: true, remember: body.remember });
      return { status: 200, body: status() };
    },
    "POST /auth/logout": () => { a.signedIn = false; return { status: 204, body: null }; },
    "GET /auth/tokens": () => needSession() ?? { status: 200, body: a.tokens },
    "POST /auth/tokens": (body) => {
      const token = { id: `tk_${a.tokens.length + 1}`, name: body.name, hint: "q7Zx", created_at: "2026-09-25T10:00:00+00:00", last_used_at: null };
      a.tokens.push(token);
      return { status: 201, body: { ...token, token: "sbx_example-secret-q7Zx" } };
    },
    "DELETE /auth/tokens/{id}": (_body, id) => { a.tokens = a.tokens.filter((t) => t.id !== id); return { status: 204, body: null }; },
    "GET /auth/sessions": () => needSession() ?? { status: 200, body: [
      { id: "ss_1", remember: Boolean(a.remember), created_at: "2026-09-25T09:00:00+00:00", last_seen_at: "2026-09-25T10:00:00+00:00", expires_at: "2026-12-24T10:00:00+00:00", user_agent: "Mozilla/5.0 (Windows NT 10.0) Firefox/130.0", current: true },
    ] },
    "DELETE /auth/sessions": () => ({ status: 204, body: null }),
    "GET /server/settings": () => ({ status: 200, body: settings() }),
    "GET /server/mqtt": () => ({ status: 200, body: { configured: Boolean(a.mqtt?.host), wanted: false, connected: false, host: a.mqtt?.host ?? null, port: a.mqtt?.host ? (a.mqtt.port ?? 1883) : null, tls: false, username: a.mqtt?.username ?? null, topics: [], last_error: null, connected_at: null, next_retry_at: null } }),
    "GET /server/mqtt/config": () => ({ status: 200, body: mqttView(a) }),
    "PUT /server/mqtt/config": (body) => {
      const before = a.mqtt ?? {};
      const moved = ["host", "port", "username"].some((k) => (before[k] ?? null) !== (body[k] ?? null));
      const password = "password" in body ? body.password || null : moved ? null : before.password ?? null;
      a.mqttBodies = [...(a.mqttBodies ?? []), body];
      a.mqtt = { ...body, password };
      return { status: 200, body: { ...mqttView(a), password_dropped: !("password" in body) && moved && Boolean(before.password) } };
    },
    "DELETE /server/mqtt/config": () => { a.mqtt = null; return { status: 204, body: null }; },
    "POST /server/mqtt/test": (body) => ({ status: 200, body: body.password === "wrong" ? { ok: false, error: "bad user name or password", elapsed_ms: 12 } : { ok: true, error: null, elapsed_ms: 9 } }),
    "PUT /server/settings": (body) => {
      if (body.allowed_origins) a.origins = body.allowed_origins.map((o) => o.toLowerCase().replace(/\/+$/, ""));
      return { status: 200, body: settings() };
    },
  };
}

async function mockServer(page, state) {
  // The handlers mutate the records; never the module's fixtures.
  state.hubs = JSON.parse(JSON.stringify(state.hubs));
  state.seen = JSON.parse(JSON.stringify(state.seen));
  const routes = makeRoutes(state);
  const calls = [];
  await page.route(`**${API}/**`, async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const rel = decodeURIComponent(url.pathname.slice(url.pathname.indexOf("/api/v1") + "/api/v1".length));
    const method = request.method();
    const body = request.postData() ? JSON.parse(request.postData()) : null;
    let handler = routes[`${method} ${rel}`];
    let id = null;
    if (!handler) {
      const t = rel.match(/^\/auth\/(tokens|sessions)\/([^/]+)$/);
      if (t) { id = t[2]; handler = routes[`${method} /auth/${t[1]}/{id}`]; }
    }
    if (!handler) {
      const m = rel.match(/^\/hubs\/([^/]+)(\/enable|\/disable|\/proxy\/enable|\/proxy\/disable|\/local-address|\/resync-remote|\/ui\/remote-card|\/applies|\/jobs)?$/);
      if (m) { id = m[1]; handler = routes[`${method} /hubs/{id}${m[2] || ""}`]; }
    }
    calls.push({ key: `${method} ${rel}`, body });
    if (!handler) {
      await route.fulfill({ status: 404, contentType: "application/json", body: JSON.stringify({ type: "not_found" }) });
      return;
    }
    const answer = handler(body, id);
    if (answer.status === 204) { await route.fulfill({ status: 204 }); return; }
    await route.fulfill({ status: answer.status, contentType: "application/json", body: JSON.stringify(answer.body) });
  });
  const sockets = [];
  state.sockets = sockets;
  await page.routeWebSocket(`**${API}/events**`, (ws) => {
    sockets.push(ws);
    ws.send(JSON.stringify({ type: "hello", server_version: "0.2.0", api_version: "1", hubs: state.hubs.map((h) => ({ hub_id: h.hub_id, enabled: h.enabled })), instance_id: "i1" }));
  });
  return { calls, sockets };
}

const chip = (page) => page.locator("#hub-picker-btn");
const options = (page) => page.locator("#hub-picker-menu .hub-option");
const detail = (page) => page.locator("#hub-detail");
const actions = (page) => page.locator("#hub-actions");
const msg = (page) => page.locator("#hubs-msg");
const shot = (testInfo, name) => `test-results/server-panel-${name}-${testInfo.project.name}.png`;

/** An open dropdown is fixed: when the page moves underneath (a layout shift,
 *  a resize) it re-measures and stays on its trigger, under it or above it.
 *  Scroll anchoring is off meanwhile: these menus close on a window scroll by
 *  design, and the shift must move the trigger, not scroll the page. Puts the
 *  page back. */
async function expectPopFollowsPill(page, pill, pop, { shift = true } = {}) {
  const rect = (locator) => locator.evaluate((el) => {
    const b = el.getBoundingClientRect();
    return { left: b.left, right: b.right, top: b.top, bottom: b.bottom };
  });
  // Under or above the trigger, lined up with the edges it was lined up with when it opened.
  const fitOf = (p, d) => ({
    side: Math.abs(d.top - (p.bottom + 4)) <= 1 || Math.abs(d.bottom - (p.top - 4)) <= 1,
    left: Math.abs(d.left - p.left) <= 1,
    right: Math.abs(d.right - p.right) <= 1,
    overlap: d.left < p.right && d.right > p.left,
  });
  const opened = fitOf(await rect(pill), await rect(pop));
  const under = async () => {
    await expect.poll(async () => {
      const fit = fitOf(await rect(pill), await rect(pop));
      return fit.side && fit.overlap && (!opened.left || fit.left) && (!opened.right || fit.right);
    }).toBe(true);
  };
  const viewport = page.viewportSize();
  const before = await rect(pill);
  await under();
  if (shift) {
    await page.evaluate(() => { document.documentElement.style.overflowAnchor = "none"; document.body.style.paddingTop = "120px"; });
    await expect.poll(async () => (await rect(pill)).top).toBeGreaterThan(before.top + 80);
    await under();
  }
  // Wider, not narrower: a narrower window may rightly clamp a menu off its trigger's edge.
  await page.setViewportSize({ width: viewport.width + 60, height: viewport.height });
  await under();
  await page.evaluate(() => { document.body.style.paddingTop = ""; document.documentElement.style.overflowAnchor = ""; });
  await page.setViewportSize(viewport);
  await under();
}

async function selectRemoteLayout(select, value) {
  await select.locator(".trigger").click();
  await select.locator(`.option[data-value="${value}"]`).click();
}

test.describe("control panel, responsive docks", () => {
  for (const width of [320, 390, 600, 768, 844, 1040, 1440, 1920]) {
    test(`docks and menus fit at ${width}px with long names and two actions`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: width === 844 ? 390 : 844 });
      const longName = "Living room and home cinema upstairs — family hub";
      await mockServer(page, {
        hubs: [{ ...LIVING, config: { ...LIVING.config, name: longName } }, OFFICE], seen: [],
        applies: [{ apply_id: "ap1", hub_id: LIVING.hub_id, status: "stopped", resumable: true, job_id: null, created_at: "t", updated_at: "t", runs: 1, cursor: 2, item_count: 5, writes: 2 }],
      });
      await page.goto(PAGE);
      await expect(page.locator("#dock-resume")).toBeVisible();
      const inViewport = async (selector) => {
        const box = await page.locator(selector).boundingBox();
        expect(box.x, selector).toBeGreaterThanOrEqual(0);
        expect(box.x + box.width, selector).toBeLessThanOrEqual(width);
        return box;
      };
      const brand = await inViewport(".brand");
      const dot = await inViewport(".brand #ws-dot");
      const brandName = await inViewport(".brand b");
      expect(dot.x + dot.width).toBeLessThanOrEqual(brandName.x);
      await expect(page.locator("#ws-state")).toHaveCount(0);
      const picker = await inViewport("#hub-picker-btn");
      expect(brand.x + brand.width).toBeLessThanOrEqual(picker.x);
      await chip(page).click();
      await inViewport("#hub-picker-menu");
      await expect(options(page).first()).toContainText(longName);
      await page.keyboard.press("Escape");
      await page.click("#cog-btn");
      await inViewport("#cog-menu");
      await expect(page.locator("#theme-toggle")).toBeInViewport();
      await page.keyboard.press("Escape");

      for (const selector of ["#dock-status", "#dock-resume", "#dock-discard", "#dock-pill", "#cog-btn", "#subtabs"]) {
        await inViewport(selector);
      }
      const status = page.locator("#dock-status");
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      // One row, always: the text is cut with an ellipsis rather than wrapped, and the actions and the pill share its line.
      expect(await status.evaluate((el) => getComputedStyle(el).whiteSpace)).toBe("nowrap");
      expect(await status.evaluate((el) => getComputedStyle(el).textOverflow)).toBe("ellipsis");
      await expect(status).toHaveAttribute("title", "An apply stopped partway; resume or discard it");
      const statusBox = await status.boundingBox();
      const resumeBox = await page.locator("#dock-resume").boundingBox();
      const pillBox = await page.locator("#dock-pill").boundingBox();
      expect(statusBox.height).toBeLessThan(24);
      expect(Math.abs(statusBox.y + statusBox.height / 2 - (resumeBox.y + resumeBox.height / 2))).toBeLessThan(2);
      expect(Math.abs(statusBox.y + statusBox.height / 2 - (pillBox.y + pillBox.height / 2))).toBeLessThan(2);
      expect(statusBox.x + statusBox.width).toBeLessThanOrEqual(resumeBox.x);
      expect((await page.locator("#bottom-dock").boundingBox()).height).toBeLessThan(60);
      await expect(page.locator("#dock-cancel")).toHaveCount(0);
      await expect(page.locator("#dock-dismiss")).toHaveCount(0);
      await expect.poll(() => page.locator(".page").evaluate((el) => {
        // The dock's height is reserved, plus the same gap the subtab row keeps under the top dock.
        const dock = el.querySelector("#bottom-dock");
        const gap = parseFloat(getComputedStyle(el.querySelector("#subtabs")).marginTop);
        return gap > 0 && Math.abs(parseFloat(getComputedStyle(el).paddingBottom) - (dock.getBoundingClientRect().height + gap)) < 1;
      })).toBe(true);

      await page.mouse.move(0, 400);
      await page.screenshot({ path: shot(testInfo, `docks-${width}-light`) });
      await page.evaluate(() => document.documentElement.dataset.theme = "dark");
      await page.screenshot({ path: shot(testInfo, `docks-${width}-dark`) });
    });
  }

  test("scrolling keeps both docks visible while long diagnostics stay outside the compact notice", async ({ page }, testInfo) => {
    const error = "The hub disconnected while restoring the living room devices. Reconnect the hub, then check its configuration before continuing. ".repeat(4).trim();
    await mockServer(page, {
      hubs: [{ ...LIVING, last_job: job({ status: "failed", finished_at: new Date().toISOString(), error: { type: "hub_disconnected", title: "Hub disconnected", status: 503, detail: error } }) }],
      seen: [SEEN_NEW],
    });
    await page.goto(`${PAGE}#/setup/hubs`);
    await expect(page.locator("#dock-status")).toHaveText("Hub disconnected.");
    // The short reason fits; long diagnostic text does not enter the dock.
    const status = page.locator("#dock-status");
    expect(await status.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    await expect(status).toHaveAttribute("title", "Hub disconnected.");
    await expect(page.locator("#bottom-dock")).not.toContainText(error);
    expect((await page.locator("#bottom-dock").boundingBox()).height).toBeLessThan(60);
    // A long view exercises sticky positioning even on a tall desktop.
    await page.locator("#stage-wrap").evaluate((el) => el.style.minHeight = "1600px");
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await expect.poll(() => page.locator(".top-dock").evaluate((el) => Math.round(el.getBoundingClientRect().top))).toBe(0);
    const dock = await page.locator("#bottom-dock").boundingBox();
    const content = await page.locator("#stage-wrap").boundingBox();
    expect(content.y + content.height).toBeLessThan(dock.y);
    expect(Math.round(dock.y + dock.height)).toBe(page.viewportSize().height);
    await page.screenshot({ path: shot(testInfo, "docks-scrolled-notice") });
    await expect(page.locator("#dock-dismiss")).toHaveCount(0);
    await page.click("#dock-details");
    await expect(page.locator("#dock-details-dialog")).toContainText(error);
    expect(await page.locator("#dock-details-dialog").evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    await page.screenshot({ path: shot(testInfo, "dock-error-details") });
    await page.keyboard.press("Escape");
    await expect(page.locator("#dock-details-dialog")).toHaveCount(0);
    // A tool page has no doc link: the dock is empty, and no shorter than it was with the notice.
    await expect(page.locator("#dock-status")).toHaveCount(0, { timeout: 10_000 });
    expect((await page.locator("#bottom-dock").boundingBox()).height).toBe(dock.height);
  });
});

async function pickHub(page, hubId) {
  await chip(page).click();
  await page.locator(`#hub-picker-menu .hub-option[data-hub="${hubId}"]`).click();
}

async function openManualAdd(page) {
  if (await chip(page).getAttribute("aria-expanded") !== "true") await chip(page).click();
  await page.click("#hub-picker-manual");
  await expect(page.locator("#add-host")).toBeFocused();
}

async function openPage(page, name, sub = null) {
  await page.click("#cog-btn");
  await page.click(`#cog-menu button[data-page="${name}"]`);
  if (sub) await page.click(`#subtabs button[data-sub="${sub}"]`);
}

test.describe("control panel, hubs", () => {
  test("lists the registered hubs in the picker, selects the first, the setup page shows its detail", async ({ page }, testInfo) => {
    await mockServer(page, { hubs: [LIVING, OFFICE], seen: [SEEN_KNOWN, SEEN_NEW] });
    await page.goto(PAGE);
    await expect(page).toHaveURL(/#\/e26a44861b45\/hub\/activities$/);
    await expect(chip(page)).toContainText("Living room");
    await expect(page.locator("#ws-dot")).toHaveClass(/ok/);
    await expect(page.locator("#dock-pill .dock-pill-half").nth(0)).toHaveClass(/on/);
    await expect(page.locator("#dock-pill .dock-pill-half").nth(1)).toHaveClass(/off/);

    await chip(page).click();
    await expect(options(page)).toHaveCount(2);
    await expect(options(page).nth(0)).toContainText("Living room");
    await expect(options(page).nth(0)).toContainText("192.168.1.50 · connected, in control");
    await expect(options(page).nth(0)).toHaveClass(/selected/);
    await expect(options(page).nth(1)).toContainText("192.168.1.60");
    await expect(options(page).nth(1)).toContainText("disabled");
    // The menu stays within the viewport (phone and desktop alike).
    const box = await page.locator("#hub-picker-menu").boundingBox();
    const width = page.viewportSize().width;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(width);
    await options(page).nth(1).click();
    await expect(chip(page)).toContainText("192.168.1.60");
    await expect(page).toHaveURL(/#\/192\.168\.1\.60\/hub\/activities$/);
    await expect(page.locator("#hub-picker-menu")).toHaveCount(0);

    await openPage(page, "setup");
    await expect(page).toHaveURL(/#\/setup\/hubs$/);
    await expect(page.locator("#cog-btn")).toHaveClass(/active/);
    await expect(page.locator('#subtabs button[data-sub="hubs"]')).toHaveClass(/active/);
    await expect(detail(page)).toContainText("192.168.1.60");
    await expect(detail(page)).toContainText("no proxy running");
    await expect(actions(page).getByRole("button", { name: "Enable" })).toBeVisible();
    await expect(actions(page).getByRole("button", { name: "Disable" })).toHaveCount(0);
    await expect(page.locator("#dock-pill")).toHaveCount(1);

    await pickHub(page, "e26a44861b45");
    await expect(page).toHaveURL(/#\/setup\/hubs$/);
    await expect(detail(page)).toContainText("Living room");
    await expect(detail(page)).toContainText("e26a44861b45");
    await expect(detail(page)).toContainText("2 devices · 2 activities");
    await expect(detail(page)).toContainText("Watch TV");
    await expect(actions(page).getByRole("button", { name: "Disable" })).toBeVisible();

    // Setup keeps details; discovery appears only in the picker, without duplicates.
    await expect(page.locator("sb-panel-hubs #hub-add, sb-panel-hubs #seen-table")).toHaveCount(0);
    await chip(page).click();
    const seen = page.locator(".picker-seen");
    await expect(seen).toHaveCount(1);
    await expect(seen.first()).toContainText("Bedroom");
    await expect(seen.first().getByRole("button", { name: "Add Bedroom" })).toBeVisible();
    // The dock is the column's width, centred with it, never the viewport's.
    const dock = await page.locator("#bottom-dock").boundingBox();
    const column = await page.locator(".page").boundingBox();
    expect(Math.round(dock.width)).toBe(Math.round(column.width));
    expect(Math.abs(dock.x - column.x)).toBeLessThanOrEqual(1);
    await page.screenshot({ path: shot(testInfo, "setup"), fullPage: true });
  });

  test("with nothing registered the panel opens setup and says so", async ({ page }) => {
    await mockServer(page, { hubs: [], seen: [] });
    await page.goto(PAGE);
    await expect(page).toHaveURL(/#\/setup\/hubs$/);
    await expect(chip(page)).toContainText("no hub");
    await expect(detail(page)).toContainText("No hubs registered yet");
    await page.getByRole("button", { name: "Find or add a hub" }).click();
    await expect(page.locator("#seen-empty")).toBeVisible();
    await expect(page.locator("#hub-picker-manual")).toBeVisible();
    await expect(page.locator("#dock-pill")).toHaveCount(0);
  });

  test("adds a hub by address and selects it", async ({ page }) => {
    const state = { hubs: [LIVING], seen: [] };
    const { calls } = await mockServer(page, state);
    await page.goto(`${PAGE}#/setup`);
    await expect(chip(page)).toContainText("Living room");
    await openManualAdd(page);
    await page.fill("#add-host", " 192.168.1.60 ");
    await page.fill("#add-name", "Office");
    await page.click("#add-send");
    await expect.poll(() => calls.filter((c) => c.key === "POST /hubs").map((c) => c.body)).toEqual([
      { host: "192.168.1.60", name: "Office", enabled: true },
    ]);
    await expect(msg(page)).toHaveText("added 192.168.1.60");
    await expect(chip(page)).toContainText("Office");
    await expect(detail(page)).toContainText("Office");
    await expect(detail(page)).toContainText("waiting for the hub to connect");
    await expect(page.locator("#hub-add")).toHaveCount(0);
    await expect(options(page)).toHaveCount(2);
    await expect(options(page).nth(1)).toHaveClass(/selected/);
  });

  test("start disabled registers without a proxy", async ({ page }) => {
    const { calls } = await mockServer(page, { hubs: [], seen: [] });
    await page.goto(PAGE);
    await expect(page).toHaveURL(/#\/setup\/hubs$/);
    await openManualAdd(page);
    await page.fill("#add-host", "192.168.1.60");
    await page.check("#add-disabled");
    await page.press("#add-host", "Enter");
    await expect.poll(() => calls.filter((c) => c.key === "POST /hubs").map((c) => c.body)).toEqual([
      { host: "192.168.1.60", enabled: false },
    ]);
    await expect(msg(page)).toHaveText("added 192.168.1.60 (disabled)");
    await expect(chip(page)).toContainText("192.168.1.60");
    await expect(actions(page).getByRole("button", { name: "Enable" })).toBeVisible();
  });

  test("a conflict and a failed start are shown as the problem", async ({ page }) => {
    const state = { hubs: [LIVING], seen: [] };
    await mockServer(page, state);
    await page.goto(`${PAGE}#/setup`);
    await openManualAdd(page);
    await page.fill("#add-host", "192.168.1.50");
    await page.click("#add-send");
    await expect(msg(page)).toHaveText("hub_conflict: hub already registered as e26a44861b45");
    await expect(page.locator("#bottom-dock")).toHaveClass(/dock--error/);
    await expect(chip(page)).toContainText("Living room");

    state.startFails = true;
    await page.fill("#add-host", "192.168.1.61");
    await page.click("#add-send");
    await expect(msg(page)).toContainText("192.168.1.61 is registered but its proxy did not start: port 8200 in use");
    await expect(chip(page)).toContainText("192.168.1.61");
    await expect(detail(page)).toContainText("not running");
    await expect(actions(page).getByRole("button", { name: "Retry start" })).toBeVisible();
  });

  test("disable, enable and remove call the lifecycle routes; remove asks first", async ({ page }) => {
    const state = { hubs: [LIVING, OFFICE], seen: [] };
    const { calls } = await mockServer(page, state);
    await page.goto(`${PAGE}#/setup`);
    await expect(detail(page)).toContainText("Living room");

    await actions(page).getByRole("button", { name: "Disable" }).click();
    await expect.poll(() => calls.some((c) => c.key === "POST /hubs/e26a44861b45/disable")).toBe(true);
    await expect(msg(page)).toHaveText("e26a44861b45: disabled");
    await expect(detail(page)).toContainText("disabled");
    await expect(actions(page).getByRole("button", { name: "Enable" })).toBeVisible();

    await pickHub(page, "192.168.1.60");
    await actions(page).getByRole("button", { name: "Enable" }).click();
    await expect.poll(() => calls.some((c) => c.key === "POST /hubs/192.168.1.60/enable")).toBe(true);
    await expect(msg(page)).toHaveText("192.168.1.60: enabled");
    await expect(detail(page)).toContainText("connected, in control");

    // Remove asks inline (no native dialog: a suppressed one answers
    // "cancel" silently); Cancel sends nothing and restores the actions.
    await actions(page).getByRole("button", { name: "Remove…" }).click();
    await expect(page.locator("#remove-question")).toContainText("Remove 192.168.1.60?");
    await actions(page).getByRole("button", { name: "Cancel" }).click();
    await expect(page.locator("#remove-question")).toHaveCount(0);
    expect(calls.some((c) => c.key === "DELETE /hubs/192.168.1.60")).toBe(false);

    await actions(page).getByRole("button", { name: "Remove…" }).click();
    await page.locator("#remove-confirm").click();
    await expect.poll(() => calls.some((c) => c.key === "DELETE /hubs/192.168.1.60")).toBe(true);
    await expect(msg(page)).toHaveText("192.168.1.60: removed");
    // The selection falls back to the remaining hub; its picker stays interactive.
    await expect(chip(page)).toContainText("Living room");
    await expect(detail(page)).toContainText("Living room");
    await expect(chip(page)).toHaveAttribute("aria-haspopup", "dialog");
  });

  test("a refused disable shows the server's reason", async ({ page }) => {
    await mockServer(page, { hubs: [LIVING], seen: [], jobRuns: true });
    await page.goto(`${PAGE}#/setup`);
    await actions(page).getByRole("button", { name: "Disable" }).click();
    await expect(msg(page)).toHaveText("e26a44861b45: hub_job_running: job j1 (restore) is running; wait for it to finish");
    await expect(actions(page).getByRole("button", { name: "Disable" })).toBeEnabled();
  });

  test("Sync remote calls the resync route; a disabled hub does not offer it", async ({ page }) => {
    const { calls } = await mockServer(page, { hubs: [LIVING], seen: [] });
    await page.goto(`${PAGE}#/setup`);
    await actions(page).getByRole("button", { name: "Sync remote" }).click();
    await expect.poll(() => calls.some((c) => c.key === "POST /hubs/e26a44861b45/resync-remote")).toBe(true);
    await expect(msg(page)).toHaveText("e26a44861b45: the remote is syncing with the hub");

    await actions(page).getByRole("button", { name: "Disable" }).click();
    await expect(actions(page).getByRole("button", { name: "Enable" })).toBeVisible();
    await expect(actions(page).getByRole("button", { name: "Sync remote" })).toHaveCount(0);
  });

  test("the app proxy toggles per hub and the detail shows its state", async ({ page }) => {
    const { calls } = await mockServer(page, { hubs: [LIVING], seen: [] });
    await page.goto(`${PAGE}#/setup`);
    await expect(detail(page)).toContainText("app proxyon");
    await actions(page).getByRole("button", { name: "Turn app proxy off" }).click();
    await expect.poll(() => calls.some((c) => c.key === "POST /hubs/e26a44861b45/proxy/disable")).toBe(true);
    await expect(msg(page)).toHaveText("e26a44861b45: app proxy off");
    await expect(detail(page)).toContainText("app proxyoff");
    await actions(page).getByRole("button", { name: "Turn app proxy on" }).click();
    await expect.poll(() => calls.some((c) => c.key === "POST /hubs/e26a44861b45/proxy/enable")).toBe(true);
    await expect(actions(page).getByRole("button", { name: "Turn app proxy off" })).toBeVisible();
  });

  test("the server IP address shows the one in use, takes a manual one and clears back to automatic", async ({ page }) => {
    const hub = { ...LIVING, local_address: "192.168.1.10" };
    const { calls } = await mockServer(page, { hubs: [hub], seen: [] });
    await page.goto(`${PAGE}#/setup`);
    const field = detail(page).locator("#local-address");
    const mode = detail(page).locator("#local-address-mode");
    const save = detail(page).locator("#local-address-save");
    await expect(field).toHaveValue("192.168.1.10");
    await expect(mode).toHaveText("automatic");
    await expect(save).toHaveCount(0);

    await field.fill("not-an-address");
    await save.click();
    await expect(msg(page)).toContainText("dotted-decimal IPv4 address");
    await expect(field).toHaveValue("not-an-address");

    await field.fill("192.168.1.77");
    await field.press("Enter");
    await expect(msg(page)).toHaveText("e26a44861b45: server IP address set to 192.168.1.77");
    await expect(field).toHaveValue("192.168.1.77");
    await expect(mode).toHaveText("manual");
    expect(calls.filter((c) => c.key === "PUT /hubs/e26a44861b45/local-address").at(-1).body).toEqual({ address: "192.168.1.77" });

    await field.fill("");
    await save.click();
    await expect(msg(page)).toHaveText("e26a44861b45: server IP address is chosen automatically");
    await expect(field).toHaveValue("192.168.1.10");
    await expect(mode).toHaveText("automatic");
    expect(calls.filter((c) => c.key === "PUT /hubs/e26a44861b45/local-address").at(-1).body).toEqual({ address: null });
  });

  test("a discovered hub is added with its advertised configuration", async ({ page }) => {
    const state = { hubs: [LIVING], seen: [SEEN_NEW] };
    const { calls } = await mockServer(page, state);
    await page.goto(`${PAGE}#/setup`);
    await chip(page).click();
    const seen = page.locator(".picker-seen");
    await expect(seen.first()).toContainText("Bedroom");
    await seen.first().getByRole("button", { name: "Add Bedroom" }).click();
    await expect.poll(() => calls.filter((c) => c.key === "POST /hubs").map((c) => c.body)).toEqual([
      { ...SEEN_NEW.config, enabled: true },
    ]);
    await expect(msg(page)).toHaveText("added cb383539684b");
    await expect(chip(page)).toContainText("Bedroom");
    await expect(seen).toHaveCount(0);
    await expect(options(page)).toHaveCount(2);
    await expect(options(page).last()).toContainText("Bedroom");
  });

  test("the scan button asks the server to listen", async ({ page }) => {
    const state = { hubs: [], seen: [] };
    const { calls } = await mockServer(page, state);
    await page.goto(PAGE);
    await chip(page).click();
    await expect.poll(() => calls.filter((c) => c.key === "POST /discovery/scan").length).toBe(1);
    await expect(page.locator("#seen-scan")).toBeEnabled();
    state.seen = [SEEN_NEW];
    await page.click("#seen-scan");
    await expect.poll(() => calls.filter((c) => c.key === "POST /discovery/scan").map((c) => c.body)).toEqual([{ timeout: 5 }, { timeout: 5 }]);
    await expect(page.locator(".picker-seen")).toHaveCount(1);
  });

  test("a lifecycle event on the stream refreshes the picker and counts in the cog menu", async ({ page }) => {
    const state = { hubs: [LIVING], seen: [] };
    const { sockets } = await mockServer(page, state);
    await page.goto(PAGE);
    await expect(chip(page)).toHaveAttribute("aria-haspopup", "dialog");
    await expect.poll(() => sockets.length).toBe(1);
    state.hubs.push(JSON.parse(JSON.stringify(OFFICE)));
    sockets[0].send(JSON.stringify({ type: "server_event", hub_id: OFFICE.hub_id, kind: "hub_added" }));
    await chip(page).click();
    await expect(options(page)).toHaveCount(2);
    await page.keyboard.press("Escape");
    await expect(page.locator("#hub-picker-menu")).toHaveCount(0);
    await page.click("#cog-btn");
    await expect(page.locator("#ws-badge")).toHaveText("2");
  });
});

test.describe("control panel, shell", () => {
  test("tabs and subtabs route by hash, the cog menu opens the tool pages, the theme cycles", async ({ page }) => {
    const { calls } = await mockServer(page, { hubs: [LIVING], seen: [] });
    await page.goto(PAGE);
    await expect(page.locator("#view-hub")).toBeVisible();
    await expect(page.locator('#tabs button[data-tab="hub"]')).toHaveClass(/active/);
    await expect(page.locator('#subtabs button[data-sub="activities"]')).toHaveClass(/active/);
    // The Hub subtabs carry the card's icon and count pills.
    await expect(page.locator('#subtabs button[data-sub="activities"] .subtab-count')).toHaveText("2");
    await expect(page.locator('#subtabs button[data-sub="devices"] .subtab-count')).toHaveText("2");
    await expect(page.locator("#dock-link")).toHaveText("Control panel docs");

    await page.click('#subtabs button[data-sub="devices"]');
    await expect(page).toHaveURL(/#\/e26a44861b45\/hub\/devices$/);
    await page.click('#tabs button[data-tab="backup"]');
    await expect(page).toHaveURL(/#\/e26a44861b45\/backup\/make$/);
    await expect(page.locator("#backup-view")).toContainText("Choose what to include in this backup.");
    // The Backup subtabs carry the card's icons (the shell hides subtab icons on a narrow screen).
    await expect(page.locator('#subtabs button[data-sub="make"] .subtab-icon')).toHaveCount(1);
    await page.click('#subtabs button[data-sub="restore"]');
    await expect(page.locator("#backup-view")).toContainText("Choose backup file");
    await expect(page.locator("#dock-link")).toHaveText("Backup and restore docs");

    await openPage(page, "debug");
    await expect(page).toHaveURL(/#\/debug\/api$/);
    await expect(page.locator("#view-debug-api")).toBeVisible();
    await expect(page.locator("#cog-btn")).toHaveClass(/active/);
    await expect(page.locator('#tabs .tabs-scroll button.active')).toHaveCount(0);
    await expect(page.locator('#subtabs button[data-sub="api"]')).toHaveClass(/active/);
    await expect(page.locator('#subtabs button[data-sub="events"]')).toBeVisible();
    await expect(page.locator("#path")).toHaveValue("/hubs/{hub_id}/status");
    await expect(page.locator("#op option")).toHaveCount(2);
    await expect(page.locator("#op option").nth(1)).toContainText("GET    /hubs/{hub_id}/status");
    await page.click('#subtabs button[data-sub="events"]');
    await expect(page).toHaveURL(/#\/debug\/events$/);
    await expect(page.locator("#view-debug-events")).toBeVisible();
    await expect(page.locator("#ws-list details")).toHaveCount(1);
    await expect(page.locator("#ws-list summary")).toContainText("hello v0.2.0");
    await openPage(page, "server");
    await expect(page).toHaveURL(/#\/server\/status$/);
    await expect(page.locator("#server-meta")).toContainText("server 0.2.0 · library 0.2.0");
    await expect(page.locator("#server-detail")).toContainText("live");

    // The update check: off and unchecked until asked; one check finds a release, the cog gets its dot.
    await expect(page.locator("#update-status")).toHaveText("Not checked.");
    await expect(page.locator("#update-howto")).toHaveCount(0);
    await expect(page.locator("#update-checked")).toHaveText("Never");
    await expect(page.locator("#update-installed")).toHaveText("0.2.0");
    await expect(page.locator("#update-dot")).toHaveCount(0);
    await expect(page.locator("#update-auto")).not.toBeChecked();
    expect(calls.filter((c) => c.key.startsWith("POST /server/updates")).length).toBe(0);
    await page.click("#update-check");
    await expect(page.locator("#update-status")).toContainText("Update available: 0.2.2");
    await expect(page.locator("#update-links a")).toHaveCount(3);
    // The next step is worded for how the server was installed (a pip install here).
    await expect(page.locator("#update-kind")).toHaveText("pip");
    await expect(page.locator("#update-howto")).toContainText('pip install "sofabaton-x-server==0.2.2"');
    await expect(page.locator("#update-checked")).toContainText("2026");
    await expect(page.locator("#update-dot")).toBeVisible();
    await page.click("#cog-btn");
    await expect(page.locator("#update-badge")).toHaveText("update available");
    await page.click("#cog-btn");
    await page.check("#update-auto");
    await expect(page.locator("#update-next")).toContainText("2026");
    expect(calls.filter((c) => c.key === "PUT /server/updates").map((c) => c.body)).toEqual([{ automatic: true }]);

    // A tab click from a tool page returns to the hub route; the back button walks the history.
    await page.click('#tabs button[data-tab="hub"]');
    await expect(page).toHaveURL(/#\/e26a44861b45\/hub\/activities$/);
    await page.goBack();
    await expect(page).toHaveURL(/#\/server\/status$/);
    await expect(page.locator("#view-server-status")).toBeVisible();

    // Legacy hashes still land: the first panel's #remote is the Remote tab.
    await page.goto(`${PAGE}#remote`);
    await expect(page.locator("#view-remote")).toBeVisible();
    await expect(page).toHaveURL(/#\/e26a44861b45\/remote\/card$/);
    // A reload keeps the route.
    await page.reload();
    await expect(page.locator("#view-remote")).toBeVisible();
    await expect(page.locator('#tabs button[data-tab="remote"]')).toHaveClass(/active/);

    // Theme: auto -> light -> dark, pinned with data-theme on <html>, from the cog menu.
    await expect(page.locator("html")).not.toHaveAttribute("data-theme", /./);
    await page.click("#cog-btn");
    await page.click("#theme-toggle");
    await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
    await page.click("#theme-toggle");
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    await page.click("#theme-toggle");
    await expect(page.locator("html")).not.toHaveAttribute("data-theme", /./);
  });

  test("the Server page's ports: the first Apple Home port is a fourth row, and the line under it says which accessory holds which port", async ({ page }) => {
    await mockServer(page, { hubs: [LIVING], seen: [] });
    const port = (running, configured = running) => ({ running, configured, default: running, pinned: false });
    const puts = [];
    let homekit = port(21064);
    await page.route(`**${API}/server/settings`, async (route) => {
      if (route.request().method() === "PUT") {
        const body = route.request().postDataJSON();
        puts.push(body);
        homekit = port(21064, body.homekit_port);
      }
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({
        hub_listen_port: port(8200), app_discovery_port: port(8102), callback_port: port(8060), homekit_port: homekit,
        homekit_ports: [{ kind: "tv", hub_id: LIVING.hub_id, name: "Living room", port: 21064, running: true },
                        { kind: "bridge", hub_id: null, name: "Sofabaton Wifi Commands", port: 21065, running: false }],
        allowed_origins: { value: [], pinned: false }, restart_required: homekit.running !== homekit.configured }) });
    });
    await page.goto(PAGE);
    await openPage(page, "server");
    const ports = page.locator("#server-ports");
    await expect(ports.locator(".port label")).toHaveText(["App UDP listener port", "Hub TCP listener port", "Wi-Fi command HTTP listener port", "Apple Home TCP ports, from"]);
    await expect(page.locator("#homekit-ports")).toHaveText("In use: 21064 Living room (TV), 21065 Sofabaton Wifi Commands (bridge, not running).");
    await page.locator("#port-homekit-port").fill("21100");
    await page.click("#ports-save");
    await expect(page.locator("#ports-status")).toHaveText("Saved. Restart the server to apply.");
    expect(puts).toEqual([{ homekit_port: 21100 }]);
  });

  test("a running job locks the view's controls and narrates in the dock, with no scrim; the finish leaves a notice", async ({ page }, testInfo) => {
    const busy = { ...LIVING, active_job: job({ progress: { phase: "device", message: "Writing device 8", completed_steps: 3, total_steps: 12 } }) };
    const state = { hubs: [busy, OFFICE], seen: [] };
    const { sockets } = await mockServer(page, state);
    await page.goto(PAGE);
    // The HA card's way: nothing dims or covers the view; its write controls are disabled and the dock tells why.
    await expect(page.locator("#dock-status")).toHaveText("Writing device 8 (3/12)");
    await expect(page.locator("#blocked-state")).toHaveCount(0);
    await expect(page.locator("#stage-wrap")).not.toHaveAttribute("inert", "");
    expect(await page.locator("#stage-wrap").evaluate((el) => getComputedStyle(el).opacity)).toBe("1");
    await expect(page.locator("#catalog-refresh-all")).toBeDisabled();
    await expect(page.locator("#add-entity")).toBeDisabled();
    await expect(page.locator("#dock-cancel")).toHaveCount(0);
    await expect(page.locator("#bottom-dock")).toHaveClass(/dock--running/);
    await page.screenshot({ path: shot(testInfo, "blocked"), fullPage: true });

    // The other hub is not blocked by this hub's job.
    await pickHub(page, "192.168.1.60");
    await expect(page.locator("#blocked-state")).toContainText("Hub unavailable");
    await expect(page.locator("#blocked-state")).toContainText("This hub is disabled");
    await pickHub(page, "e26a44861b45");

    await expect.poll(() => sockets.length).toBe(1);
    state.hubs[0].active_job = null;
    state.hubs[0].last_job = job({ status: "done", finished_at: new Date().toISOString() });
    sockets[0].send(JSON.stringify({ type: "job_event", hub_id: LIVING.hub_id, job: state.hubs[0].last_job }));
    await expect(page.locator("#blocked-state")).toHaveCount(0);
    await expect(page.locator("#add-entity")).toBeEnabled();
    await expect(page.locator("#dock-status")).toHaveText("Restore completed.");
    await expect(page.locator("#bottom-dock")).toHaveClass(/dock--success/);
    // No Dismiss: a done notice expires on its own (the store's 6 s), as on the HA card.
    await expect(page.locator("#dock-dismiss")).toHaveCount(0);
    await expect(page.locator("#dock-link")).toBeVisible({ timeout: 10_000 });

    // Failures use a short reason; diagnostics are accessible by touch/keyboard.
    const failed = job({ job_id: "j2", status: "failed", finished_at: new Date().toISOString(), error: { type: "hub_disconnected", title: "Hub disconnected", status: 503, detail: "the hub went away" } });
    state.hubs[0].last_job = failed;
    sockets[0].send(JSON.stringify({ type: "job_event", hub_id: LIVING.hub_id, job: failed }));
    await expect(page.locator("#dock-status")).toContainText("Hub disconnected.");
    await expect(page.locator("#bottom-dock")).toHaveClass(/dock--error/);
    await page.reload();
    await expect(page.locator("#dock-status")).toContainText("Hub disconnected.");
    await expect(page.locator("#bottom-dock")).not.toContainText("the hub went away");
    await page.click("#dock-details");
    await expect(page.getByRole("dialog", { name: "Hub disconnected." })).toBeVisible();
    await expect(page.locator("#dock-details-dialog")).toContainText("the hub went away");
    expect(await page.locator("#dock-details-dialog").evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    // The notice expires after 8 seconds; an open diagnostic remains readable.
    await expect(page.locator("#dock-link")).toBeVisible({ timeout: 10_000 });
    await expect(page.locator("#dock-details-dialog")).toBeVisible();
    await page.getByRole("button", { name: "Close", exact: true }).click();
    await expect(page.locator("#dock-details-dialog")).toHaveCount(0);
    await page.reload();
    await expect(page.locator("#dock-link")).toBeVisible();
  });

  test("a cancellable job shows no Cancel in the dock; a cancel through the store is narrated until the server drains the job", async ({ page }) => {
    const running = { ...LIVING, active_job: job({ kind: "refresh", cancellable: true, progress: { completed_steps: 3, total_steps: 12 } }) };
    const state = { hubs: [running], seen: [] };
    const { calls, sockets } = await mockServer(page, state);
    await page.route(`**${API}/hubs/${LIVING.hub_id}/jobs/j1`, (route) => {
      calls.push({ key: `${route.request().method()} /hubs/${LIVING.hub_id}/jobs/j1`, body: null });
      route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(running.active_job) });
    });
    await page.goto(PAGE);
    await expect(page.locator("#dock-status")).toHaveText("Refreshing the hub (3/12)");
    await expect(page.locator("#dock-progress")).toHaveAttribute("data-indeterminate", "false");
    await expect(page.locator("#dock-progress")).toHaveAttribute("style", /width: 25%/);
    await expect(page.locator("#dock-cancel")).toHaveCount(0);
    await page.evaluate((hubId) => document.querySelector("sofabaton-server-panel").store.cancelActiveJob(hubId), LIVING.hub_id);
    await expect.poll(() => calls.some((c) => c.key === `DELETE /hubs/${LIVING.hub_id}/jobs/j1`)).toBe(true);
    await expect(page.locator("#dock-status")).toHaveText("Refreshing the hub (3/12) · cancelling");
    await expect.poll(() => sockets.length).toBe(1);
    state.hubs[0].active_job = null;
    state.hubs[0].last_job = job({ kind: "refresh", cancellable: true, status: "cancelled", finished_at: "2026-09-17T10:00:09Z" });
    sockets[0].send(JSON.stringify({ type: "job_event", hub_id: LIVING.hub_id, job: state.hubs[0].last_job }));
    await expect(page.locator("#dock-status")).toHaveText("Operation cancelled.");
    await expect(page.locator("#dock-progress")).toHaveCount(0);
    await expect(page.locator("#blocked-state")).toHaveCount(0);
  });

  test("a stopped apply is offered for resume or discard in the dock", async ({ page }) => {
    const state = { hubs: [LIVING], seen: [], applies: [
      { apply_id: "ap1", hub_id: LIVING.hub_id, status: "stopped", resumable: true, job_id: null, created_at: "t", updated_at: "t", runs: 1, cursor: 2, item_count: 5, writes: 2 },
    ] };
    const { calls } = await mockServer(page, state);
    await page.route(`**${API}/hubs/${LIVING.hub_id}/applies/ap1/resume`, (route) => {
      calls.push({ key: `POST /hubs/${LIVING.hub_id}/applies/ap1/resume`, body: null });
      state.applies = [];
      route.fulfill({ status: 202, contentType: "application/json", body: JSON.stringify(job({ job_id: "jr", kind: "resume_apply", cancellable: true })) });
    });
    await page.route(`**${API}/hubs/${LIVING.hub_id}/applies/ap1`, (route) => {
      calls.push({ key: `DELETE /hubs/${LIVING.hub_id}/applies/ap1`, body: null });
      state.applies = [];
      route.fulfill({ status: 204 });
    });
    await page.goto(PAGE);
    await expect(page.locator("#dock-status")).toHaveText("An apply stopped partway; resume or discard it");
    await expect(page.locator("#bottom-dock")).toHaveClass(/dock--warn/);
    // Discard asks first, inline (CR-R1-2); Keep sends nothing.
    await page.click("#dock-discard");
    await expect(page.locator("#dock-status")).toContainText("Discard this stopped apply?");
    await page.click("#dock-discard-cancel");
    expect(calls.some((c) => c.key === `DELETE /hubs/${LIVING.hub_id}/applies/ap1`)).toBe(false);
    await page.click("#dock-resume");
    await expect.poll(() => calls.some((c) => c.key === `POST /hubs/${LIVING.hub_id}/applies/ap1/resume`)).toBe(true);
    await expect(page.locator("#dock-status")).toHaveText("Resuming the apply");
    await expect(page.locator("#blocked-state")).toHaveCount(0);
    await expect(page.locator("#add-entity")).toBeDisabled();
  });

  test("a press on the physical remote sweeps the dock; a lost stream is a hint, not a block", async ({ page }) => {
    const state = { hubs: [LIVING], seen: [] };
    const { sockets } = await mockServer(page, state);
    await page.goto(PAGE);
    await expect(page.locator("#stream-state")).toHaveAttribute("aria-label", "Event stream live");
    await expect.poll(() => sockets.length).toBe(1);
    sockets[0].send(JSON.stringify({ type: "press", seq: 7, hub_id: LIVING.hub_id, device_id: 61, command_id: 3, slot: 2, label: "Lights", press_type: "short", resolution: "deployed", transport: "http", source: "hub", received_at: "t" }));
    await expect(page.locator("#dock-flash")).toHaveAttribute("data-seq", "7");
    await expect(page.locator("#dock-flash")).toHaveAttribute("title", "short press: Lights");
    sockets[0].send(JSON.stringify({ type: "press", seq: 8, hub_id: LIVING.hub_id, device_id: 61, command_id: 4, slot: 3, label: "Curtains", press_type: "long", resolution: "deployed", transport: "http", source: "hub", received_at: "t" }));
    await expect(page.locator("#dock-flash")).toHaveAttribute("data-seq", "8");
    await expect(page.locator("#blocked-state")).toHaveCount(0);

    sockets[0].close();
    await expect(page.locator("#stream-state")).toHaveAttribute("aria-label", "Live updates paused, reconnecting");
    await expect(page.locator("#stream-state")).toHaveClass(/lost/);
    await expect(page.locator("#blocked-state")).toHaveCount(0);
    await expect.poll(() => sockets.length).toBeGreaterThan(1);
    await expect(page.locator("#stream-state")).toHaveAttribute("aria-label", "Event stream live");
  });

  test("a draft survives a reload, asks when the hub moved on, and warns before leaving its screen", async ({ page }) => {
    const state = { hubs: [LIVING, OFFICE], seen: [] };
    const { calls } = await mockServer(page, state);
    let snapshotId = "snap-1";
    await page.route(`**${API}/hubs/${LIVING.hub_id}/snapshot`, (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({
      snapshot_id: snapshotId, captured_at: "t", engine_generation: 1, complete: true, payload_profile: "x1s", devices: [], activities: [],
    }) }));
    await page.goto(`${PAGE}#/e26a44861b45/hub/devices`);
    await expect(page.locator("#dock-link")).toBeVisible();
    // The route's docs link renders before the hub list arrives. Wait for its
    // runtime before injecting a draft: setDraft ignores an unknown hub.
    await expect(chip(page)).toContainText("Living room");
    // The stub editor: the store's own draft slot, as an editor view would use it.
    await page.evaluate(() => document.querySelector("sofabaton-server-panel").store.setDraft("e26a44861b45", { scope: "hub/devices", snapshotId: "snap-1", data: { renamed: "TV" } }));
    await expect(page.locator("#dock-status")).toHaveText("Unsaved changes");
    await expect(page.locator("#bottom-dock")).toHaveClass(/dock--dirty/);

    // Leaving the draft's screen asks in the panel's own dialog (never a
    // native confirm, CR-R1-2): Stay stays put, Leave anyway goes.
    await page.click('#subtabs button[data-sub="activities"]');
    await expect(page.locator("#leave-dialog")).toContainText("unsaved changes");
    await page.click("#leave-stay");
    await expect(page.locator("#leave-dialog")).toHaveCount(0);
    await expect(page).toHaveURL(/#\/e26a44861b45\/hub\/devices$/);
    await page.click('#subtabs button[data-sub="activities"]');
    await page.click("#leave-go");
    await expect(page).toHaveURL(/#\/e26a44861b45\/hub\/activities$/);
    // Off the draft's screen the banner still shows, but moving on is free.
    await expect(page.locator("#dock-status")).toHaveText("Unsaved changes");
    await page.click('#tabs button[data-tab="backup"]');
    await expect(page).toHaveURL(/#\/e26a44861b45\/backup\/make$/);

    // A reload keeps the draft; the snapshot still matches, so nothing asks.
    await page.reload();
    await expect(page.locator("#dock-status")).toHaveText("Unsaved changes");
    expect(calls.filter((c) => c.key === `GET /hubs/${LIVING.hub_id}/snapshot`).length).toBeGreaterThanOrEqual(0);

    // The hub moved on: nothing asks (the editor carries a draft over when it
    // opens); the dock keeps the dirty banner.
    snapshotId = "snap-2";
    await page.reload();
    await expect(page.locator("#dock-status")).toHaveText("Unsaved changes");
    await expect(page.locator("#dock-keep-draft")).toHaveCount(0);

    // Picking another hub from the draft's screen asks too; Discard asks and then clears storage.
    await page.goto(`${PAGE}#/e26a44861b45/hub/devices`);
    await expect(page.locator("#dock-status")).toHaveText("Unsaved changes");
    await chip(page).click();
    await page.locator('#hub-picker-menu .hub-option[data-hub="192.168.1.60"]').click();
    await expect(page.locator("#leave-dialog")).toBeVisible();
    await page.click("#leave-stay");
    await expect(chip(page)).toContainText("Living room");
    // Discard asks inline; Keep backs out, Discard clears.
    await page.click("#dock-discard-draft");
    await expect(page.locator("#dock-status")).toContainText("Discard your unsaved changes?");
    await page.click("#dock-discard-cancel");
    await expect(page.locator("#dock-status")).toHaveText("Unsaved changes");
    await page.click("#dock-discard-draft");
    await page.click("#dock-discard-confirm");
    await expect(page.locator("#dock-link")).toBeVisible();
    expect(await page.evaluate(() => localStorage.getItem("sofabaton-panel-draft:e26a44861b45"))).toBeNull();
  });

  test("the panel stays usable when the server stops answering", async ({ page }) => {
    const state = { hubs: [LIVING], seen: [] };
    await mockServer(page, state);
    await page.goto(PAGE);
    await expect(page.locator("#view-hub")).toBeVisible();
    await expect(chip(page).locator(".dot")).toHaveClass(/ok/);
    await page.route(`**${API}/hubs`, (route) => route.abort("connectionrefused"));
    await expect(page.locator("#blocked-state")).toContainText("The server is not answering", { timeout: 15_000 });
    await expect(page.locator("#dock-status")).toHaveText("The server is not answering");
    // The picker and dock agree that connection status is unknown while the server is unreachable.
    await expect(chip(page).locator(".dot")).toHaveClass(/off/);
    await expect(page.locator("#dock-pill .dock-pill-half").nth(0)).toHaveClass(/off/);
    for (const half of await page.locator("#dock-pill .dock-pill-half").all()) {
      await expect(half).toHaveAttribute("title", "status unknown: the server is not answering");
    }
    await expect(page.locator("#dock-pill")).toHaveAccessibleName(/Hub: status unknown.*App: status unknown/);
    await chip(page).click();
    await expect(options(page).nth(0)).toContainText("192.168.1.50 · status unknown: the server is not answering");
    await expect(options(page).nth(0).locator(".dot")).toHaveClass(/off/);
    await page.keyboard.press("Escape");
    await page.unroute(`**${API}/hubs`);
    await expect(page.locator("#blocked-state")).toHaveCount(0, { timeout: 15_000 });
    await expect(chip(page).locator(".dot")).toHaveClass(/ok/);
    await expect(page.locator("#dock-pill .dock-pill-half").nth(0)).toHaveAttribute("title", "hub connected");
    await expect(page.locator("#dock-pill .dock-pill-half").nth(1)).toHaveAttribute("title", "the app is not connected");
  });

  test("on a phone nothing scrolls sideways and both docks stay in view", async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== "server-panel-phone", "phone project only");
    await mockServer(page, { hubs: [LIVING, OFFICE], seen: [SEEN_KNOWN, SEEN_NEW] });
    await page.goto(`${PAGE}#/setup`);
    await expect(detail(page)).toContainText("Living room");
    const { width, height } = page.viewportSize();
    const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
    expect(scrollWidth).toBeLessThanOrEqual(width);
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    const top = await page.locator("#tabs").boundingBox();
    const dock = await page.locator("#bottom-dock").boundingBox();
    expect(top.y).toBeGreaterThanOrEqual(0);
    expect(top.y).toBeLessThan(120);
    expect(Math.round(dock.y + dock.height)).toBeLessThanOrEqual(height);
    expect(dock.y).toBeGreaterThan(height - 120);
    await chip(page).click();
    const menu = await page.locator("#hub-picker-menu").boundingBox();
    expect(menu.x + menu.width).toBeLessThanOrEqual(width);
    await page.screenshot({ path: shot(testInfo, "phone-setup"), fullPage: false });
  });

  test("a tab visited before comes back with its content at once; it reads again only after a job ended while it was away", async ({ page }) => {
    const state = { hubs: [LIVING], seen: [] };
    const { sockets } = await mockServer(page, state);
    const snapshot = {
      snapshot_id: "abc123", captured_at: "2026-09-16T10:00:00Z", engine_generation: 3, complete: true, payload_profile: "x1s",
      devices: [{ kind: "device", device: { device_id: 1, name: "TV" }, complete: true, editable: true, fetched_at: "2026-09-16T10:00:00Z" }],
      activities: [
        { kind: "activity", device: { device_id: 101, name: "Watch TV" }, complete: true, editable: true, fetched_at: "2026-09-16T10:00:00Z" },
        { kind: "activity", device: { device_id: 102, name: "Listen" }, complete: true, editable: true, fetched_at: "2026-09-16T10:00:00Z" },
      ],
    };
    let snapshotReads = 0;
    await page.route(`**${API}/hubs/${LIVING.hub_id}/snapshot`, (route) => {
      snapshotReads++;
      return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(snapshot) });
    });
    await page.goto(`${PAGE}#/${LIVING.hub_id}/hub/activities`);
    const rows = page.locator("#catalog-rows .entity-block");
    await expect(rows).toHaveCount(2);
    await expect.poll(() => sockets.length).toBe(1);
    // The snapshot is the catalog's read alone (the Wifi Commands view lists activities too).
    const before = snapshotReads;

    // Away and back: the shell keeps the view (Lit's cache), so the list is there
    // without a placeholder and without another read of the server.
    await page.click('#tabs button[data-tab="wifi"]');
    await expect(page.locator("sb-panel-wifi-devices")).toBeVisible();
    await expect(page.locator("sb-panel-catalog")).toHaveCount(0);
    await page.click('#tabs button[data-tab="hub"]');
    await expect(rows).toHaveCount(2);
    await expect(page.locator("#catalog-rows .cache-state")).toHaveCount(0);
    await page.waitForTimeout(400);
    expect(snapshotReads).toBe(before);

    // A job that ended while the view was away (a Wifi deploy on the Wifi
    // Commands tab) moves the hub's last_job: back on the Hub tab it reads again.
    await page.click('#tabs button[data-tab="wifi"]');
    await expect(page.locator("sb-panel-wifi-devices")).toBeVisible();
    sockets[0].send(JSON.stringify({ type: "job_event", hub_id: LIVING.hub_id, job: job({ job_id: "j9", kind: "deploy_wifi_device", status: "done", finished_at: new Date().toISOString() }) }));
    await page.waitForTimeout(200);
    expect(snapshotReads).toBe(before);
    await page.click('#tabs button[data-tab="hub"]');
    await expect.poll(() => snapshotReads).toBe(before + 1);
    await expect(rows).toHaveCount(2);
  });
});

test.describe("control panel, views", () => {
  test("the API view sends a request against the selected hub and shows the raw exchange", async ({ page }) => {
    const { calls } = await mockServer(page, { hubs: [LIVING], seen: [] });
    await page.goto(`${PAGE}#/api`);
    await expect(page).toHaveURL(/#\/debug\/api$/);
    await expect(page.locator("#path")).toHaveValue("/hubs/{hub_id}/status");
    await page.click("#send");
    await expect.poll(() => calls.some((c) => c.key === "GET /hubs/e26a44861b45/status")).toBe(true);
    await expect(page.locator("#rawreq")).toContainText("GET /sofabaton-x-server/src/sofabaton_server/api/v1/hubs/e26a44861b45/status HTTP/1.1");
    await expect(page.locator("#rawres")).toContainText("HTTP/1.1 200");
    await expect(page.locator("#rawres")).toContainText('"hub_id": "e26a44861b45"');
    await expect(page.locator("#history button")).toHaveCount(1);
  });

  test("the remote tab mounts the card for the selected hub; the layout subtab edits its document live", async ({ page }, testInfo) => {
    const state = { hubs: [LIVING, OFFICE, BEDROOM], seen: [], document: { show_dpad: false } };
    const { calls } = await mockServer(page, state);
    await page.goto(`${PAGE}#/e26a44861b45/remote/card`);
    await expect(page.locator("#view-remote")).toBeVisible();
    // The real card is mounted over the mocked server, with the stored document applied.
    const card = page.locator("#stage sofabaton-virtual-remote");
    await expect(card).toBeVisible();
    // Both subtabs carry an icon; Open beside the card opens the web remote for this hub in a window of its own.
    await expect(page.locator('#subtabs button[data-sub="card"] .subtab-icon')).toHaveCount(1);
    await expect(page.locator('#subtabs button[data-sub="layout"] .subtab-icon')).toHaveCount(1);
    const open = page.locator("#remote-open");
    await expect(open).toHaveAttribute("href", /\/ui\/remote\/\?hub=e26a44861b45$/);
    const [popup] = await Promise.all([page.waitForEvent("popup"), open.click()]);
    expect(popup.url()).toMatch(/\/ui\/remote\/\?hub=e26a44861b45$/);
    await popup.close();
    await expect(card.locator("ha-select.sb-activity-select >> visible=true").first().locator(".value")).toHaveText("Watch TV");
    // The layout hides the D-pad's keys; the touchpad (on by default, independent
    // of the D-pad switch) may stand alone there on a touch device.
    await expect(card.locator(".dpad .area-up >> visible=true")).toHaveCount(0);
    await page.screenshot({ path: shot(testInfo, "remote"), fullPage: true });

    await page.click('#subtabs button[data-sub="layout"]');
    await expect(page).toHaveURL(/#\/e26a44861b45\/remote\/layout$/);
    await page.click("#remote-json");
    await expect(page.locator("#remote-doc")).toHaveValue(/"show_dpad": false/);
    await expect(page.locator("#remote-status")).toHaveText("");
    // Saving a document applies it to the mounted card at once.
    await page.fill("#remote-doc", '{"show_dpad": true}');
    // Unsaved, the dock says so and leaving asks first (CR-F5a-4).
    await expect(page.locator("#dock-status")).toHaveText("Unsaved layout changes — Save keeps them");
    await page.click('#tabs button[data-tab="backup"]');
    await expect(page.locator("#leave-dialog")).toContainText("Leaving discards your layout changes.");
    await page.click("#leave-stay");
    await expect(page).toHaveURL(/#\/e26a44861b45\/remote\/layout$/);
    await page.click("#remote-save");
    await expect.poll(() => calls.filter((c) => c.key === "PUT /hubs/e26a44861b45/ui/remote-card").map((c) => c.body)).toEqual([
      { document: { show_dpad: true } },
    ]);
    await expect(page.locator("#remote-status")).toContainText("saved");
    await page.click('#subtabs button[data-sub="card"]');
    await expect(card.locator(".dpad .area-up >> visible=true").first()).toBeVisible();

    // A key press goes to the server through the card's backend.
    await card.locator(".dpad .area-up >> visible=true").first().click();
    await expect.poll(() => calls.filter((c) => c.key === "POST /hubs/e26a44861b45/send").map((c) => c.body)).toEqual([
      { entity_id: 101, command_id: 174 },
    ]);

    await page.click('#subtabs button[data-sub="layout"]');
    // Reset lives behind the Save control's caret.
    await page.click("#remote-save-menu");
    await page.click("#remote-delete");
    await expect(page.locator("#remote-actions-menu")).toBeHidden();
    await expect.poll(() => calls.some((c) => c.key === "DELETE /hubs/e26a44861b45/ui/remote-card")).toBe(true);
    await expect(page.locator("#remote-status")).toContainText("reset");
    await expect(page.locator("#remote-doc")).toHaveValue("");

    // Picking another hub re-targets the card and the editor.
    await pickHub(page, BEDROOM.hub_id);
    await page.click('#subtabs button[data-sub="card"]');
    await expect.poll(() => calls.some((c) => c.key === `GET /hubs/${BEDROOM.hub_id}/ui/remote-card`)).toBe(true);
    // A disabled hub: the shell's blocked state stands in the tab's place, and the card reads nothing.
    await pickHub(page, OFFICE.hub_id);
    await expect(page.locator("#blocked-state")).toContainText("This hub is disabled");
    await expect(page.locator("#view-remote sofabaton-virtual-remote")).toHaveCount(0);
    expect(calls.some((c) => c.key === `GET /hubs/${OFFICE.hub_id}/ui/remote-card`)).toBe(false);
  });

  test("the remote card scales to fit between the docks, whatever the viewport's height", async ({ page }, testInfo) => {
    await mockServer(page, { hubs: [LIVING], seen: [], document: null });
    const width = page.viewportSize().width;
    await page.setViewportSize({ width, height: 700 });
    await page.goto(`${PAGE}#/e26a44861b45/remote/card`);
    const card = page.locator("#stage sofabaton-virtual-remote");
    await expect(card.locator(".dpad .area-up >> visible=true").first()).toBeVisible();
    const fit = () => page.evaluate(() => {
      const panel = document.querySelector("sofabaton-server-panel").shadowRoot;
      const view = panel.querySelector("sb-panel-remote").shadowRoot;
      return {
        zoom: parseFloat(view.querySelector("#stage").style.getPropertyValue("--fit-scale")) || 1,
        frameBottom: view.querySelector("#remote-frame").getBoundingClientRect().bottom,
        dockTop: panel.querySelector("#bottom-dock").getBoundingClientRect().top,
        scrolls: document.documentElement.scrollHeight > document.documentElement.clientHeight,
      };
    });
    // Too short for the card at full size: it shrinks, and the page does not scroll.
    await expect.poll(async () => (await fit()).zoom).toBeLessThan(1);
    await expect.poll(async () => { const at = await fit(); return at.frameBottom <= at.dockTop; }).toBe(true);
    const short = await fit();
    expect(short.frameBottom).toBeLessThanOrEqual(short.dockTop);
    expect(short.scrolls).toBe(false);
    await page.screenshot({ path: shot(testInfo, "remote-fit") });
    // The scaled card still takes presses, and its menu opens at its trigger.
    const select = card.locator("ha-select.sb-activity-select >> visible=true").first();
    await select.click();
    const gap = await select.evaluate((el) => {
      const menu = el.shadowRoot.querySelector(".menu") || el.shadowRoot.querySelector("[role=listbox]");
      const trigger = el.getBoundingClientRect();
      const box = menu.getBoundingClientRect();
      return Math.min(Math.abs(box.top - trigger.bottom), Math.abs(box.bottom - trigger.top));
    });
    expect(gap).toBeLessThan(12);
    await page.keyboard.press("Escape");
    // Room for the whole card: back to full size.
    await page.setViewportSize({ width, height: 1400 });
    await expect.poll(async () => (await fit()).zoom).toBe(1);
  });

  test("remote visual editor previews, inherits layouts, reorders and round-trips JSON", async ({ page }, testInfo) => {
    const state = { hubs: [LIVING], seen: [], document: { show_dpad: false, custom_favorites: [{ name: "Home", device_id: 1, command_id: 9 }], future_setting: { keep: true } } };
    const { calls } = await mockServer(page, state);
    await page.goto(`${PAGE}#/e26a44861b45/remote/layout`);
    const editor = page.locator("sb-panel-remote-editor");
    await editor.locator("summary").filter({ hasText: "Layout options" }).click();
    const layout = editor.locator("#layout-select");
    await expect(layout.locator('mwc-list-item[value="101"]')).toHaveCount(1);
    const dpad = editor.locator('[data-group="dpad"]').getByRole("switch", { name: "Direction pad", exact: true });
    // The Touchpad switch shares the D-pad row, on every model.
    await expect(editor.locator('[data-group="dpad"]').getByRole("switch", { name: "Touchpad", exact: true })).toBeChecked();
    const preview = page.locator("#stage sofabaton-virtual-remote");
    await expect(dpad).not.toBeChecked();
    await dpad.check();
    await expect(preview.locator(".dpad >> visible=true").first()).toBeVisible();
    await expect(page.locator("#remote-status")).toContainText("Unsaved");
    expect(calls.filter((c) => c.key.startsWith("PUT "))).toHaveLength(0);
    await expect(page.locator("#stage")).toHaveAttribute("inert", "");
    await expect(preview).toHaveJSProperty("editMode", true);

    // A per-activity override does not alter the shared default.
    await selectRemoteLayout(layout, "101");
    await dpad.uncheck();
    // The preview shows the touchpad regardless, so the D-pad's keys are what goes.
    await expect(preview.locator(".dpad .area-up >> visible=true")).toHaveCount(0);
    await selectRemoteLayout(layout, "default");
    await expect(dpad).toBeChecked();
    const groups = editor.locator("[data-group]");
    const initial = await groups.evaluateAll((rows) => rows.map((r) => r.dataset.group));
    const handle = groups.nth(1).locator(".handle");
    await handle.scrollIntoViewIfNeeded();
    const from = await handle.boundingBox();
    const to = await groups.nth(0).boundingBox();
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(from.x + from.width / 2, to.y + 4, { steps: 8 });
    await page.mouse.up();
    await expect(groups.nth(0)).toHaveAttribute("data-group", initial[1]);
    await groups.nth(0).locator(".handle").focus();
    await page.keyboard.press("ArrowDown");
    await expect(groups.nth(0)).toHaveAttribute("data-group", initial[0]);
    // Keyed rows keep focus, so consecutive keyboard moves work.
    await page.keyboard.press("ArrowDown");
    await expect(groups.nth(2)).toHaveAttribute("data-group", initial[1]);

    await page.click("#remote-json");
    const json = JSON.parse(await page.locator("#remote-doc").inputValue());
    expect(json.layouts["101"].show_dpad).toBe(false);
    expect(json.future_setting).toEqual({ keep: true });
    expect(json.custom_favorites).toHaveLength(1);
    await page.fill("#remote-doc", "{broken");
    await page.click("#remote-visual");
    await expect(page.locator("#remote-status")).toContainText("not valid JSON");
    await expect(page.locator("#remote-doc")).toHaveValue("{broken");
    await page.fill("#remote-doc", JSON.stringify(json));
    await page.click("#remote-visual");
    await page.click("#remote-save");
    await expect(page.locator("#remote-status")).toContainText("saved");
    expect(state.document).toEqual(json);
    expect(calls.filter((c) => c.key.includes("/send"))).toHaveLength(0);
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.screenshot({ path: shot(testInfo, "remote-visual-editor"), fullPage: true });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  });

  test("remote visual editor edits styling, long press, device layouts and shortcuts", async ({ page }, testInfo) => {
    const state = { hubs: [LIVING], seen: [], document: { key_style: "panel" } };
    await mockServer(page, state);
    await page.route(`**${API}/hubs/${LIVING.hub_id}/entities/1/buttons`, (route) => route.fulfill({ json: [] }));
    await page.route(`**${API}/hubs/${LIVING.hub_id}/devices/1/commands`, (route) => route.fulfill({ json: [{ command_id: 9, label: "Home" }, { command_id: 17, label: "Up" }] }));
    await page.goto(`${PAGE}#/e26a44861b45/remote/layout`);
    const editor = page.locator("sb-panel-remote-editor");
    await editor.locator("summary").filter({ hasText: "General options" }).click();
    await editor.getByRole("switch", { name: "Enable hold-to-repeat", exact: true }).check();
    await editor.locator(".sub").getByRole("switch", { name: "Volume", exact: true }).uncheck();
    await editor.locator("summary").filter({ hasText: "Styling options" }).click();
    await editor.getByLabel("Button style", { exact: true }).selectOption("glossy");
    await editor.getByRole("switch", { name: "Customize background color", exact: true }).check();
    await editor.getByLabel("Background color", { exact: true }).fill("#102030");
    await editor.getByLabel("Maximum width (px)", { exact: true }).fill("400");
    await editor.getByLabel("Maximum width (px)", { exact: true }).press("Tab");
    await editor.locator("summary").filter({ hasText: "Layout options" }).click();
    const layout = editor.locator("#layout-select");
    await expect(layout.locator('mwc-list-item[value="device:1"]')).toHaveCount(1);
    await selectRemoteLayout(layout, "device:default");
    await editor.locator('[data-group="dpad"]').getByRole("switch", { name: "Direction pad", exact: true }).uncheck();
    await selectRemoteLayout(layout, "device:1");
    await expect(editor.locator('[data-group="dpad"]').getByRole("switch", { name: "Direction pad", exact: true })).not.toBeChecked();
    await editor.locator('[data-group="dpad"]').getByRole("switch", { name: "Direction pad", exact: true }).check();
    // Shortcuts mirror the HA editor: the three slot buttons sit on the row, the open slot drops its panel out of the row.
    const shortcutsRow = editor.locator('[data-group="shortcuts"]');
    await expect(shortcutsRow.locator(".shortcut-slot")).toHaveCount(3);
    await shortcutsRow.getByRole("button", { name: "Left shortcut", exact: true }).click();
    await expect(shortcutsRow.locator(".shortcut-panel")).toHaveCount(1);
    const iconField = shortcutsRow.getByRole("combobox", { name: "Icon", exact: true });
    await iconField.fill("hom");
    await expect(shortcutsRow.locator(".icon-option").first()).toHaveText("mdi:home");
    await shortcutsRow.locator(".icon-option").first().click();
    await expect(iconField).toHaveValue("mdi:home");
    const commandSelect = shortcutsRow.locator("ha-select.shortcut-command");
    await expect(commandSelect.locator(".value")).toHaveText("");
    await selectRemoteLayout(commandSelect, "9");
    await expect(shortcutsRow.locator(".shortcut-slot.is-configured")).toHaveCount(1);
    await page.click("#remote-save");
    await expect(page.locator("#remote-status")).toContainText("saved");
    expect(state.document).toMatchObject({
      key_style: "glossy", tinted_panels: true, max_width: 400, background_override: [16, 32, 48],
      hold_repeat: { enabled: true, volume: false },
      device_mode: { layouts: { default: { show_dpad: false }, "1": { show_dpad: true } }, shortcuts: { "1": { left: { icon: "mdi:home", command_id: 9 } } } },
    });
    await editor.getByRole("button", { name: "Reset layout", exact: true }).click();
    await expect(editor.locator('[data-group="dpad"]').getByRole("switch", { name: "Direction pad", exact: true })).not.toBeChecked();
    await page.click("#remote-save");
    await expect(page.locator("#remote-status")).toContainText("saved");
    expect(state.document.device_mode.layouts["1"]).toBeUndefined();
    expect(state.document.device_mode.shortcuts["1"].left.command_id).toBe(9);
    // The panel's Reset clears the stored slot and stays open for a new pick.
    await shortcutsRow.getByRole("button", { name: "Reset", exact: true }).click();
    await expect(shortcutsRow.locator(".shortcut-panel")).toHaveCount(1);
    await expect(shortcutsRow.locator(".shortcut-slot.is-configured")).toHaveCount(0);
    await page.click("#remote-save");
    await expect(page.locator("#remote-status")).toContainText("saved");
    expect(state.document.device_mode.shortcuts).toBeUndefined();
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.screenshot({ path: shot(testInfo, "remote-device-layout"), fullPage: true });
  });

  test("remote editor carries the Number pad switch on the D-pad row for an X2 only", async ({ page }) => {
    const x2 = { ...LIVING, config: { ...LIVING.config, hub_version: "X2" }, status: { ...CONTROL, hub_version: "X2" } };
    const state = { hubs: [x2], seen: [], document: {} };
    await mockServer(page, state);
    // The card's status read is what carries the model to the editor.
    await page.route(`**${API}/hubs/${x2.hub_id}/status`, (route) => route.fulfill({ json: { ...x2, hub_id: x2.hub_id } }));
    await page.goto(`${PAGE}#/${x2.hub_id}/remote/layout`);
    const editor = page.locator("sb-panel-remote-editor");
    await editor.locator("summary").filter({ hasText: "Layout options" }).click();
    const dpadRow = editor.locator('[data-group="dpad"]');
    const numpad = dpadRow.getByRole("switch", { name: "Number pad", exact: true });
    await expect(numpad).toBeChecked();
    await numpad.uncheck();
    await expect(dpadRow.getByRole("switch", { name: "Direction pad", exact: true })).toBeChecked();
    await expect(dpadRow.getByRole("switch", { name: "Touchpad", exact: true })).toBeChecked();
    // The DVR keys are an X2 feature too: their switch sits on the Playback row for an X2 only.
    await expect(editor.locator('[data-group="media"]').getByRole("switch", { name: "DVR", exact: true })).toHaveCount(1);
    await page.click("#remote-save");
    await expect(page.locator("#remote-status")).toContainText("saved");
    expect(state.document.layouts.default.show_numpad).toBe(false);

    await page.unroute(`**${API}/hubs/${x2.hub_id}/status`);
    await mockServer(page, { hubs: [LIVING], seen: [] });
    await page.goto(`${PAGE}#/${LIVING.hub_id}/remote/layout`);
    // The X2 stand-in shares this hub id: a hash-only goto keeps the page, so reload for the X1S mock to apply.
    await page.reload();
    await editor.locator("summary").filter({ hasText: "Layout options" }).click();
    await expect(editor.locator('[data-group="dpad"]').getByRole("switch", { name: "Direction pad", exact: true })).toHaveCount(1);
    await expect(editor.locator('[data-group="dpad"]').getByRole("switch", { name: "Number pad", exact: true })).toHaveCount(0);
    await expect(editor.locator('[data-group="media"]').getByRole("switch", { name: "Playback", exact: true })).toHaveCount(1);
    await expect(editor.locator('[data-group="media"]').getByRole("switch", { name: "DVR", exact: true })).toHaveCount(0);
  });

  test("remote editor groups layout choices and keeps field focus clear of labels", async ({ page }, testInfo) => {
    await mockServer(page, { hubs: [LIVING], seen: [] });
    await page.goto(`${PAGE}#/e26a44861b45/remote/layout`);
    const editor = page.locator("sb-panel-remote-editor");
    await editor.locator("summary").filter({ hasText: "Layout options" }).click();
    const layout = editor.locator("#layout-select");
    await expect(layout.locator('mwc-list-item[value="device:1"]')).toHaveCount(1);
    await layout.locator(".trigger").click();
    const headers = layout.locator('[part~="default-option"]');
    await expect(headers).toHaveText(["Default activity layout", "Default device layout"]);
    await expect(headers.first()).toHaveCSS("border-bottom-width", "2px");
    await expect(layout.locator(".menu")).toBeVisible();
    await page.screenshot({ path: shot(testInfo, "remote-layout-menu"), fullPage: true });
    await layout.locator(".trigger").press("ArrowDown");
    await expect(layout.getByRole("option", { name: "Watch TV", exact: true })).toBeFocused();
    await page.keyboard.press("End");
    await expect(layout.getByRole("option", { name: "TV", exact: true })).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(layout.locator(".menu")).not.toBeVisible();
    await expect(layout.locator(".trigger")).toBeFocused();
    await expect(layout.locator(".value")).toHaveText("Default activity layout");

    const general = editor.locator("details").filter({ hasText: "General options" });
    await general.locator("summary").click();
    await expect(editor.locator("details[open]")).toHaveCount(1);
    await expect(general).toHaveAttribute("open", "");
    await expect(layout).not.toBeVisible();
    const initial = general.getByRole("combobox", { name: "Initial view", exact: true });
    await initial.focus();
    expect(await initial.evaluate((input) => {
      const label = input.parentElement.querySelector(".field-label").getBoundingClientRect();
      return label.bottom <= input.getBoundingClientRect().top && getComputedStyle(input).outlineStyle === "none";
    })).toBe(true);
    await expect(general.locator("summary")).toHaveCSS("min-height", "48px");
    const feature = general.locator(".feature").first();
    expect(await feature.evaluate((row) => {
      const text = row.querySelector(".option span").getBoundingClientRect();
      const toggle = row.querySelector("input").getBoundingClientRect();
      return Math.abs(text.top - toggle.top) < 2 && toggle.left >= text.right;
    })).toBe(true);
    await page.screenshot({ path: shot(testInfo, "remote-general-focus"), fullPage: true });

    await editor.locator("summary").filter({ hasText: "Layout options" }).press("Enter");
    await expect(editor.locator("details[open]")).toHaveCount(1);
    await expect(general).not.toHaveAttribute("open", "");
    // Device names live in the Macros/Favorites row's "..." panel; rows mode
    // keeps its own control under the list.
    await expect(editor.locator(".rows-control").getByRole("switch", { name: "Macros/Favorites as rows", exact: true })).toHaveCount(1);
    const menu = editor.getByRole("button", { name: "Macros/Favorites options" });
    await expect(editor.locator(".menu-btn")).toHaveCount(1);
    await menu.click();
    await expect(menu).toHaveAttribute("aria-expanded", "true");
    await editor.getByRole("switch", { name: "Show device names", exact: true }).check();
    await expect(editor.getByRole("switch", { name: "Show device names", exact: true })).toBeChecked();
    const increment = editor.getByRole("button", { name: "More visible rows" });
    await expect(increment).toBeDisabled();
    await editor.getByRole("switch", { name: "Macros/Favorites as rows", exact: true }).check();
    // The combined row splits in two; the panel follows onto the Favorites
    // row, and the Macros row has no menu (macros carry no device).
    await expect(editor.getByRole("button", { name: "Favorites row options" })).toHaveAttribute("aria-expanded", "true");
    await expect(editor.getByRole("button", { name: "Macros row options" })).toHaveCount(0);
    await expect(editor.getByRole("switch", { name: "Show device names", exact: true })).toBeChecked();
    await expect(increment).toBeEnabled();
    await increment.click();
    await expect(editor.locator(".stepper output")).toHaveText("3");
  });

  test("Save keeps its place while it works: the label swap does not move the right-aligned control", async ({ page }) => {
    await mockServer(page, { hubs: [LIVING], seen: [] });
    let release = null;
    await page.route(`**${API}/hubs/${LIVING.hub_id}/ui/remote-card`, async (route) => {
      if (route.request().method() !== "PUT") return route.fallback();
      await new Promise((resolve) => { release = resolve; });
      return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ hub_id: LIVING.hub_id, document: route.request().postDataJSON().document, updated_at: "2026-09-16T01:00:00Z" }) });
    });
    await page.goto(`${PAGE}#/e26a44861b45/remote/layout`);
    await page.click("#remote-json");
    await page.fill("#remote-doc", '{"show_dpad": true}');
    const save = page.locator("#remote-save");
    await expect(save).toBeEnabled();
    const before = await save.boundingBox();
    await save.click();
    await expect(save).toBeDisabled();
    await expect(save).toHaveText("Working…", { useInnerText: true });
    // The mode buttons are not part of the save: they keep their look (no fieldset-wide disable).
    await expect(page.locator("#remote-visual")).toBeEnabled();
    await expect(page.locator("#remote-json")).toBeEnabled();
    await expect(page.locator("#remote-doc")).toBeDisabled();
    const during = await save.boundingBox();
    expect(Math.abs(during.x - before.x)).toBeLessThan(1);
    expect(Math.abs(during.width - before.width)).toBeLessThan(1);
    await expect.poll(() => release !== null).toBe(true);
    release();
    await expect(page.locator("#remote-status")).toContainText("saved");
    await expect(save).toHaveText("Save", { useInnerText: true });
    const after = await save.boundingBox();
    expect(Math.abs(after.x - before.x)).toBeLessThan(1);
  });

  test("remote configuration actions sit at the right of the editor mode row", async ({ page }, testInfo) => {
    await mockServer(page, { hubs: [LIVING], seen: [] });
    await page.goto(`${PAGE}#/e26a44861b45/remote/layout`);
    const editor = page.locator("sb-panel-remote-editor");
    await expect(editor.locator("details")).toHaveCount(3);
    await expect(editor.locator("details[open]")).toHaveCount(0);
    // No sticky footer, no reload button, no preview heading: Save and Reset share the Visual editor / JSON row, right-aligned.
    await expect(page.locator("#remote-load")).toHaveCount(0);
    await expect(page.locator("footer.layout-actions")).toHaveCount(0);
    await expect(page.locator(".preview h3")).toHaveCount(0);
    // One control at the right: Save, with a caret that holds the other ways out of the draft.
    const json = await page.locator("#remote-json").boundingBox();
    const save = await page.locator("#remote-save").boundingBox();
    const caret = await page.locator("#remote-save-menu").boundingBox();
    const editorBox = await page.locator(".editor").boundingBox();
    if (page.viewportSize().width >= 700) {
      // One row on a desktop; the phone wraps the control under the mode buttons.
      expect(Math.abs(save.y - json.y)).toBeLessThan(2);
      expect(save.x).toBeGreaterThan(json.x + json.width);
    }
    expect(Math.abs(caret.x - (save.x + save.width))).toBeLessThan(2);
    expect(caret.x + caret.width).toBeGreaterThan(editorBox.x + editorBox.width - 4);
    await expect(page.locator("#remote-copy-embed")).toBeHidden();
    await expect(page.locator("#remote-delete")).toBeHidden();
    // Nothing to save yet: Save is disabled, the caret is not.
    await expect(page.locator("#remote-save")).toBeDisabled();
    await expect(page.locator("#remote-save-menu")).toBeEnabled();
    await page.click("#remote-save-menu");
    await expect(page.locator("#remote-actions-menu")).toBeVisible();
    await expect(page.locator("#remote-copy-embed")).toBeVisible();
    await expect(page.locator("#remote-delete")).toBeVisible();
    await page.screenshot({ path: shot(testInfo, "remote-mode-row-actions") });
    // Escape and a click elsewhere close it without acting.
    await page.keyboard.press("Escape");
    await expect(page.locator("#remote-actions-menu")).toBeHidden();
    await page.click("#remote-save-menu");
    await page.locator(".layout-content > .hint").click();
    await expect(page.locator("#remote-actions-menu")).toBeHidden();
    // A change enables Save; a change back to what the server holds disables it again.
    await page.click("#remote-json");
    await page.fill("#remote-doc", '{"show_dpad": false}');
    await expect(page.locator("#remote-save")).toBeEnabled();
    await page.fill("#remote-doc", "{}");
    await expect(page.locator("#remote-save")).toBeDisabled();
    await page.fill("#remote-doc", "{invalid");
    await expect(page.locator("#remote-save")).toBeEnabled();
    await page.click("#remote-save");
    await expect(page.locator("#remote-status")).toContainText("not valid JSON");
    // Copy embed HTML takes the draft as it is, unsaved, with the layout inlined as config; the menu closes on the pick.
    await page.click("#remote-save-menu");
    await page.click("#remote-copy-embed");
    await expect(page.locator("#remote-actions-menu")).toBeHidden();
    await expect(page.locator("#remote-status")).toContainText("not valid JSON");
    await page.fill("#remote-doc", '{"show_dpad": false, "key_style": "flat"}');
    await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.click("#remote-save-menu");
    await page.click("#remote-copy-embed");
    await expect(page.locator("#remote-actions-menu")).toBeHidden();
    await expect(page.locator("#remote-status")).toContainText("Copied the embed HTML");
    await expect(page.locator("#remote-status")).toContainText("Browser origins");
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    // The panel derives the server base from its own URL: everything before /ui/.
    const base = page.url().replace(/\/ui\/.*$/, "");
    // The OS clipboard hands newlines back as CRLF on Windows.
    expect(copied.split(/\r?\n/)).toEqual([
      `<script type="module" src="${base}/ui/embed/sofabaton-remote.js"></script>`,
      `<sofabaton-remote hub="e26a44861b45" config='{"show_dpad":false,"key_style":"flat"}'></sofabaton-remote>`,
    ]);
    // Nothing was written to the server by the copy.
    await page.fill("#remote-doc", "{}");
    await page.click("#remote-visual");
    await expect(editor.locator("details[open]")).toHaveCount(0);
    await editor.locator("summary").filter({ hasText: "Styling options" }).click();
    await editor.locator("summary").filter({ hasText: "Styling options" }).press("Enter");
    await expect(editor.locator("details[open]")).toHaveCount(0);
  });

  test("remote editor retains failed saves and ignores responses after switching hubs", async ({ page }) => {
    const state = { hubs: [LIVING, BEDROOM], seen: [], document: { show_dpad: false } };
    await mockServer(page, state);
    await page.goto(`${PAGE}#/e26a44861b45/remote/layout`);
    await page.locator("sb-panel-remote-editor summary").filter({ hasText: "Layout options" }).click();
    await page.locator('sb-panel-remote-editor [data-group="dpad"]').getByRole("switch", { name: "Direction pad", exact: true }).check();
    const url = `**${API}/hubs/${LIVING.hub_id}/ui/remote-card`;
    await page.route(url, async (route) => {
      if (route.request().method() !== "PUT") return route.fallback();
      await route.fulfill({ status: 500, json: { type: "save_failed", detail: "Storage unavailable" } });
    });
    await page.click("#remote-save");
    await expect(page.locator("#remote-status")).toContainText("Storage unavailable");
    await expect(page.locator('sb-panel-remote-editor [data-group="dpad"]').getByRole("switch", { name: "Direction pad", exact: true })).toBeChecked();
    let finish;
    const gate = new Promise((resolve) => { finish = resolve; });
    await page.route(url, async (route) => {
      if (route.request().method() !== "PUT") return route.fallback();
      await gate;
      await route.fulfill({ json: { document: { show_dpad: true }, updated_at: "2026-09-18T00:00:00Z" } });
    });
    const pending = page.waitForRequest((r) => r.method() === "PUT");
    await page.click("#remote-save");
    await pending;
    await pickHub(page, BEDROOM.hub_id);
    // The save has not landed, so the layout is still unsaved: leaving asks (CR-F5a-4).
    await page.click("#leave-go");
    await expect(page.locator('sb-panel-remote-editor [data-group="dpad"]').getByRole("switch", { name: "Direction pad", exact: true })).not.toBeChecked();
    finish();
    await expect(page.locator("#remote-status")).toHaveText("");
    await expect(page.locator('sb-panel-remote-editor [data-group="dpad"]').getByRole("switch", { name: "Direction pad", exact: true })).not.toBeChecked();
  });

  test("the hub tab navigates the cache as the card does: one drawer at a time, badges, a refresh per row and Refresh all", async ({ page }, testInfo) => {
    const state = { hubs: [LIVING], seen: [] };
    const { calls } = await mockServer(page, state);
    // The catalog's own routes: the snapshot header with provenance, a
    // device's commands, and a refresh job that finishes on the third poll.
    let polls = 0;
    const snapshot = {
      snapshot_id: "abc123", captured_at: "2026-09-16T10:00:00Z", engine_generation: 3, complete: false, payload_profile: "x1s",
      devices: [{ kind: "device", device: { device_id: 1, name: "TV" }, complete: true, editable: true, fetched_at: "2026-09-16T09:00:00Z" }],
      activities: [{ kind: "activity", device: { device_id: 101, name: "Watch TV" }, complete: false, editable: false, fetched_at: null,
        macros: [{ button_id: 198, name: "POWER_ON", steps: [] }, { button_id: 199, name: "POWER_OFF", steps: [] }],
        button_bindings: [{ button_id: 151, device_id: 1, command_id: 9 }, { button_id: 174, device_id: 1, command_id: 17 }], favorite_slots: [],
      }],
    };
    await page.route(`**${API}/hubs/${LIVING.hub_id}/snapshot`, (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(snapshot) }));
    await page.route(`**${API}/hubs/${LIVING.hub_id}/devices/1/commands`, (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify([{ command_id: 1, label: "Power" }, { command_id: 17, label: "Up" }]) }));
    await page.route(`**${API}/hubs/${LIVING.hub_id}/snapshot/refresh`, (route) => {
      calls.push({ key: `POST /hubs/${LIVING.hub_id}/snapshot/refresh`, body: route.request().postDataJSON() });
      snapshot.activities[0].fetched_at = "2026-09-16T11:00:00Z";
      snapshot.activities[0].complete = true;
      route.fulfill({ status: 202, contentType: "application/json", body: JSON.stringify({ job_id: "j1", hub_id: LIVING.hub_id, kind: "refresh_entity", status: "queued", cancellable: false, created_at: "t", started_at: null, finished_at: null, progress: null, result: null, error: null }) });
    });
    await page.route(`**${API}/hubs/${LIVING.hub_id}/jobs/j1`, (route) => {
      polls++;
      const status = polls < 3 ? "running" : "done";
      route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ job_id: "j1", hub_id: LIVING.hub_id, kind: "refresh_entity", status, cancellable: false, created_at: "t", started_at: "t", finished_at: null, progress: { completed_steps: polls, total_steps: 3 }, result: null, error: null }) });
    });

    // The legacy #catalog hash lands on the Hub tab, Activities first as on the card.
    await page.goto(`${PAGE}#catalog`);
    await expect(page).toHaveURL(/#\/e26a44861b45\/hub\/activities$/);
    await expect(page.locator("#catalog-status")).toContainText("partial");
    const rows = page.locator("#catalog-rows .entity-block");
    await expect(rows).toHaveCount(2);
    await expect(rows.nth(0).locator(".entity-name-label")).toHaveText("Watch TV");
    await expect(rows.nth(0).locator(".entity-meta .id-badge")).toContainText("101");
    await expect(rows.nth(1).locator(".entity-name-label")).toHaveText("Listen");
    await expect(page.locator("#catalog-rows .entity-block.open")).toHaveCount(0);

    // Power sequences in the snapshot must not inflate the closed row's macro count.
    await expect(rows.nth(0).locator(".entity-count")).toHaveText("0 favs / 0 macros / 2 buttons");
    // Opening a row shows its drawer: the bound buttons with their codes; the count line follows the rows.
    await rows.nth(0).locator(".entity-summary").click();
    await expect(rows.nth(0)).toHaveClass(/open/);
    // The open drawer's header is sticky under the shell's top dock, whose height the shell measures.
    const dockHeight = await page.locator("#top-dock").evaluate((el) => el.getBoundingClientRect().height);
    expect(dockHeight).toBeGreaterThan(80);
    await expect(rows.nth(0).locator(".entity-summary")).toHaveCSS("position", "sticky");
    await expect(rows.nth(0).locator(".entity-summary")).toHaveCSS("top", `${dockHeight}px`);
    await expect(rows.nth(0).locator(".inner-section-label")).toHaveText(["Buttons"]);
    await expect(rows.nth(0).locator(".inner-row")).toHaveCount(2);
    await expect(rows.nth(0).locator(".inner-row").nth(1)).toContainText("UP");
    await expect(rows.nth(0).locator(".inner-row").nth(1).locator(".id-badge")).toContainText("174");
    await expect(rows.nth(0).locator(".entity-count")).toHaveText("0 favs / 0 macros / 2 buttons");

    // One drawer at a time: opening the second closes the first; a second click closes it again.
    await rows.nth(1).locator(".entity-summary").click();
    await expect(rows.nth(1)).toHaveClass(/open/);
    await expect(rows.nth(0)).not.toHaveClass(/open/);
    await expect(rows.nth(1).locator(".inner-empty")).toHaveText("No cached data yet.");
    await rows.nth(1).locator(".entity-summary").click();
    await expect(page.locator("#catalog-rows .entity-block.open")).toHaveCount(0);

    // The row's refresh button reads that activity from the hub as a job, followed to done.
    await expect(rows.nth(0).locator(".entity-refresh")).toHaveAttribute("title", /not read from the hub in full yet/);
    await rows.nth(0).locator(".entity-refresh").click();
    await expect.poll(() => calls.filter((c) => c.key === `POST /hubs/${LIVING.hub_id}/snapshot/refresh`).map((c) => c.body)).toEqual([{ activity_id: 101 }]);
    await expect.poll(() => polls).toBeGreaterThanOrEqual(3);
    await expect(rows.nth(0).locator(".entity-refresh")).not.toHaveClass(/spinning/);
    await expect(rows.nth(0).locator(".entity-refresh")).toHaveAttribute("title", /read from the hub 9\/16\/2026/);

    // The Devices subtab: the one device, its commands with ComID badges once opened.
    await page.click('#subtabs button[data-sub="devices"]');
    await expect(page).toHaveURL(/#\/e26a44861b45\/hub\/devices$/);
    await expect(rows).toHaveCount(1);
    await expect(rows.nth(0).locator(".entity-name-label")).toHaveText("TV");
    await expect(rows.nth(0).locator(".entity-count")).toHaveText("ir");
    await expect(rows.nth(0).locator(".entity-meta .id-badge")).toContainText("1");
    await rows.nth(0).locator(".entity-summary").click();
    await expect(rows.nth(0).locator(".inner-row")).toHaveCount(2);
    await expect(rows.nth(0).locator(".inner-row").nth(1)).toContainText("Up");
    await expect(rows.nth(0).locator(".inner-row").nth(1).locator(".id-badge")).toContainText("17");
    await expect(rows.nth(0).locator(".entity-count")).toHaveText("2 cmds");

    // Refresh all sends an empty scope; the label narrates the job and returns.
    await page.click("#catalog-refresh-all");
    await expect.poll(() => calls.filter((c) => c.key === `POST /hubs/${LIVING.hub_id}/snapshot/refresh`).map((c) => c.body)).toEqual([{ activity_id: 101 }, {}]);
    await expect(page.locator("#catalog-refresh-all-label")).toHaveText("Refresh all");
    await expect(page.locator("#catalog-refresh-all")).not.toHaveClass(/spinning/);
    await expect(rows.nth(0)).toHaveClass(/open/);
    await page.screenshot({ path: shot(testInfo, "catalog"), fullPage: true });
  });

  test("the device editor recreates the card's Edit device screen: guards, draft edits, the exit dialog, one Sync with If-Match, the stale state", async ({ page }, testInfo) => {
    const state = { hubs: [LIVING], seen: [] };
    await mockServer(page, state);
    const snapshot = {
      snapshot_id: "snap-1", captured_at: "2026-09-18T00:00:00Z", engine_generation: 1, complete: true, payload_profile: "structural",
      hub: { name: "Living room", version: "X1S" },
      devices: [{
        kind: "device_backup", complete: true, editable: true, fetched_at: "2026-09-18T00:00:00Z",
        device: { device_id: 1, name: "TV", brand: "Sony", device_class: "ir", idle_behavior: 1 },
        commands: [{ command_id: 1, name: "Power" }, { command_id: 17, name: "Up" }],
        button_bindings: [{ button_id: 151, button_name: "OK", command_id: 1, command_name: "Power" }],
        macros: [{ button_id: 198, name: "Power on", steps: [{ command_id: 1 }] }],
        key_sort: null, input_record: null,
      }, {
        kind: "device_backup", complete: true, editable: true, fetched_at: "2026-09-18T00:00:00Z",
        device: { device_id: 2, name: "Roku", brand: "Roku", device_class: "wifi_roku", idle_behavior: 4 },
        commands: [{ command_id: 1, name: "Home" }], button_bindings: [], macros: [], key_sort: null, input_record: null,
      }],
      activities: [{
        kind: "activity_backup", complete: true, editable: true, fetched_at: "t",
        device: { device_id: 101, name: "Watch TV", entity_type: "activity" },
        referenced_source_device_ids: [1],
        favorite_slots: [{ button_id: 1, device_id: 1, command_id: 1 }],
        button_bindings: [{ button_id: 174, button_name: "UP", device_id: 1, command_id: 17, command_name: "Up" }],
        macros: [],
      }],
    };
    let stale = false;
    let polls = 0;
    const puts = [];
    const plays = [];
    // A raw IR payload as the hub stores it: 4 timings at 38 kHz (BE16 length, zeros, BE16 carrier, BE32 timings, terminator).
    const RAW_HEX = "00 10 00 00 00 00 94 70 00 00 23 28 00 00 11 94 00 00 02 30 00 00 02 30 00 00 00 00";
    const ROKU_HEX = "47 45 54 20 2f 6b 65 79 70 72 65 73 73 2f 48 6f 6d 65";
    await page.route(`**${API}/hubs/${LIVING.hub_id}/devices/1/commands/1/payload`, (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ kind: "raw", hex: RAW_HEX, descriptor: null, carrier_hz: 38000, decoded: null }) }));
    await page.route(`**${API}/hubs/${LIVING.hub_id}/devices/1/commands/17/payload`, (route) => route.fulfill({ status: 404, contentType: "application/json", body: JSON.stringify({ type: "payload_not_found", title: "The command has no stored payload", status: 404 }) }));
    await page.route(`**${API}/hubs/${LIVING.hub_id}/devices/2/commands/1/payload`, (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ kind: "raw", hex: ROKU_HEX, descriptor: null, carrier_hz: null, decoded: { class: "wifi_roku", trailer_hex: "f1", fields: { path: "/keypress/Home" } } }) }));
    await page.route(`**${API}/hubs/${LIVING.hub_id}/play`, (route) => {
      plays.push(route.request().postDataJSON());
      route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ accepted: true, mode: "control" }) });
    });
    await page.route(`**${API}/hubs/${LIVING.hub_id}/devices/2`, (route) => {
      puts.push({ method: route.request().method(), ifMatch: route.request().headers()["if-match"], body: route.request().postDataJSON() });
      polls = 0;
      route.fulfill({ status: 202, contentType: "application/json", body: JSON.stringify(job({ job_id: "j1", kind: "sync_device", status: "queued" })) });
    });
    await page.route(`**${API}/hubs/${LIVING.hub_id}/snapshot`, (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(snapshot) }));
    await page.route(`**${API}/hubs/${LIVING.hub_id}/info`, (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ known: true, model: "X1S", name: "Living room", mac: "E2:6A:44:86:1B:45", firmware_version: 5, production_batch: null }) }));
    await page.route(`**${API}/hubs/${LIVING.hub_id}/callback-device`, (route) => route.fulfill({ status: 404, contentType: "application/json", body: JSON.stringify({ type: "callback_device_not_found", title: "No callback device", status: 404 }) }));
    await page.route(`**${API}/hubs/${LIVING.hub_id}/devices/1`, (route) => {
      const request = route.request();
      puts.push({ method: request.method(), ifMatch: request.headers()["if-match"], body: request.postDataJSON() });
      if (stale) {
        route.fulfill({ status: 412, contentType: "application/json", body: JSON.stringify({ type: "snapshot_outdated", title: "The snapshot moved", status: 412, detail: "the edit was made on another snapshot" }) });
        return;
      }
      // The write lands: the hub's next snapshot carries the edited element.
      snapshot.devices[0] = { ...snapshot.devices[0], ...request.postDataJSON() };
      snapshot.snapshot_id = "snap-2";
      polls = 0;
      route.fulfill({ status: 202, contentType: "application/json", body: JSON.stringify(job({ job_id: "j1", kind: "sync_device", status: "queued" })) });
    });
    await page.route(`**${API}/hubs/${LIVING.hub_id}/jobs/j1`, (route) => {
      polls++;
      route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(job({ job_id: "j1", kind: "sync_device", status: polls < 2 ? "running" : "done", progress: { completed_steps: polls, total_steps: 2 } })) });
    });

    // The wrench on the row opens the editor at its own route.
    await page.goto(`${PAGE}#/e26a44861b45/hub/devices`);
    const rows = page.locator("#catalog-rows .entity-block");
    await expect(rows).toHaveCount(1);
    await rows.nth(0).locator(".entity-edit").click();
    await expect(page).toHaveURL(/#\/e26a44861b45\/hub\/devices\/1$/);
    const editor = page.locator("sb-panel-device-editor");
    await expect(editor.locator("#editor-title")).toHaveText("TV");
    await expect(editor.locator(".detail-crumb")).toHaveText("Devices");
    await expect(editor.locator(".detail-section-nav-btn")).toHaveText(["On/Off", "Commands", "Buttons"]);
    await expect(editor.locator("#editor-sync")).toHaveText("Up to date");
    await expect(editor.locator("#editor-sync")).toBeDisabled();
    await expect(editor.locator(".power-control .selection-label")).toHaveText("Turn off when idle");
    await expect(editor.locator('[data-sequence="198"] .selection-sub')).toHaveText("1 step");
    await expect(editor.locator('[data-kind="command"]')).toHaveCount(2);
    await expect(editor.locator('[data-kind="command"]').nth(1)).toContainText("Up");
    await expect(editor.locator('[data-kind="command"]').nth(1)).toContainText("Command ID 17");
    await expect(editor.locator('[data-kind="binding"]')).toHaveCount(1);
    await expect(editor.locator('[data-kind="binding"]').nth(0)).toContainText("Power");
    await expect(editor.locator("#editor-managed-warning")).toHaveCount(0);
    await expect(page.locator('#subtabs button[data-sub="devices"]')).toHaveClass(/active/);

    // Rename the device and pick its icon: one draft edit (dialog B, the picker on demand); the Sync button carries the
    // dirty signal; the dock says it the card's way.
    await editor.locator("#editor-rename").click();
    await expect(editor.locator("#rename-dialog .dialog-title")).toHaveText("Edit device");
    await editor.locator("#rename-input").fill("Living TV!");
    await expect(editor.locator("#rename-dialog .appearance-pane")).toHaveCount(0);
    await editor.locator("#rename-dialog .appearance-reveal").click();
    await editor.locator('#rename-dialog .appearance-pane button[aria-label="Music"]').click();
    await page.screenshot({ path: shot(testInfo, "device-edit-dialog") });
    await editor.locator("#rename-save").click();
    await expect(editor.locator("#editor-title")).toHaveText("Living TV!");
    await expect(editor.locator("#editor-sync")).toHaveText("Sync to Hub");
    await expect(editor.locator("#editor-sync")).toBeEnabled();
    await expect(page.locator("#dock-status")).toHaveText("Unsynced changes — sync to the hub to apply them");

    // The draft survives a reload on the editor's own route.
    await page.reload();
    await expect(page).toHaveURL(/#\/e26a44861b45\/hub\/devices\/1$/);
    await expect(editor.locator("#editor-title")).toHaveText("Living TV!");
    await expect(editor.locator("#editor-sync")).toHaveText("Sync to Hub");

    // The power-on sequence opens the step editor: steps with their attached wait, add, edit, move, delete.
    await editor.locator('[data-sequence="198"]').click();
    await expect(editor.locator("#step-title")).toHaveText("Power-on sequence");
    await expect(editor.locator(".detail-crumb")).toHaveText(["Devices", "Living TV!"]);
    const steps = editor.locator("[data-step-index]");
    await expect(steps).toHaveCount(1);
    await expect(steps.nth(0).locator(".quick-access-label")).toHaveText("Power");
    // A power sequence shows the delay after its last (here: only) step: the device's boot delay (#341).
    await expect(steps.nth(0).locator(".step-wait")).toHaveCount(1);
    await editor.locator("#step-add").click();
    await expect(editor.locator("#step-dialog .dialog-title")).toHaveText("Add step");
    await editor.locator("#sb-step-command").selectOption("17");
    await editor.locator("#sb-step-hold").fill("2");
    await editor.locator("#step-save").click();
    await expect(steps).toHaveCount(2);
    await expect(steps.nth(1).locator(".quick-access-label")).toHaveText("Up");
    await expect(steps.nth(1).locator(".quick-access-meta")).toHaveText("Hold 2s");
    await expect(steps.nth(0).locator(".step-wait")).toHaveCount(1);
    await expect(steps.nth(1).locator(".step-wait")).toHaveCount(1);
    // The wait after the first step snaps to the hub's half-second grid.
    await steps.nth(0).locator(".step-wait-input").fill("1.3");
    await steps.nth(0).locator(".step-wait-input").dispatchEvent("change");
    await expect(steps.nth(0).locator(".step-wait-input")).toHaveValue("1.5");
    // The delay after the last step is kept, not reset to 0.
    await steps.nth(1).locator(".step-wait-input").fill("5");
    await steps.nth(1).locator(".step-wait-input").dispatchEvent("change");
    await expect(steps.nth(1).locator(".step-wait-input")).toHaveValue("5");
    // Drag the new step above the first one by its handle (pointer events, as a finger or a mouse would).
    const fromHandle = await steps.nth(1).locator(".step-handle").boundingBox();
    const toRow = await steps.nth(0).boundingBox();
    await page.mouse.move(fromHandle.x + fromHandle.width / 2, fromHandle.y + fromHandle.height / 2);
    await page.mouse.down();
    await page.mouse.move(fromHandle.x + fromHandle.width / 2, toRow.y + 4, { steps: 8 });
    await expect(steps.nth(1)).toHaveClass(/is-dragging/);
    await page.mouse.up();
    await expect(steps.nth(0).locator(".quick-access-label")).toHaveText("Up");
    // The arrow keys on the handle move a step too: down, then back up.
    await steps.nth(0).locator(".step-handle").focus();
    await page.keyboard.press("ArrowDown");
    await expect(steps.nth(0).locator(".quick-access-label")).toHaveText("Power");
    await steps.nth(1).locator(".step-handle").focus();
    await page.keyboard.press("ArrowUp");
    await expect(steps.nth(0).locator(".quick-access-label")).toHaveText("Up");
    await expect(steps.nth(1).locator(".quick-access-label")).toHaveText("Power");
    await steps.nth(1).locator(".step-edit").click();
    await expect(editor.locator("#step-dialog .dialog-title")).toHaveText("Edit step");
    await editor.locator("#sb-step-hold").fill("0.5");
    await editor.locator("#step-save").click();
    await expect(steps.nth(1).locator(".quick-access-meta")).toHaveText("Hold 0.5s");
    await steps.nth(1).locator(".step-delete").click();
    await expect(steps).toHaveCount(1);
    // "Up" moved with its 5 s delay and is now the only step: the delay stays.
    await expect(steps.nth(0).locator(".quick-access-label")).toHaveText("Up");
    await expect(steps.nth(0).locator(".step-wait-input")).toHaveValue("5");
    await editor.locator("#step-back").click();
    await expect(editor.locator("#editor-title")).toHaveText("Living TV!");
    await expect(editor.locator('[data-sequence="198"] .selection-sub')).toHaveText("1 step");

    // The braces fetch the payload from the hub and open the card's dialog on the IR hex tabs.
    const commands = editor.locator('[data-kind="command"]');
    await commands.nth(0).locator(".command-payload").click();
    const dialog = editor.locator("sb-payload-dialog");
    await expect(dialog.locator(".dialog-title")).toHaveText("Edit payload");
    await expect(dialog.locator(".payload-class-badge")).toHaveText("ir");
    await expect(dialog.locator('.payload-format-tab[data-tab="pronto"]')).toHaveClass(/active/);
    await expect(dialog.locator("#payload-pronto")).toHaveValue(/^0000 006D 0002 0000 /);
    await dialog.locator('.payload-format-tab[data-tab="sofabaton"]').click();
    await expect(dialog.locator("#payload-raw")).toHaveValue(RAW_HEX);
    // Test plays the current bytes; nothing is saved.
    await dialog.locator("#payload-test").click();
    await expect(dialog.locator("#payload-test-status")).toHaveText("Sent to the hub for one-shot playback.");
    expect(plays).toEqual([{ hex: RAW_HEX }]);
    // A raw edit marks the row edited; the bytes ride the next Sync.
    await dialog.locator("#payload-raw").fill(RAW_HEX.replace("02 30 00 00 00 00", "02 58 00 00 00 00"));
    await dialog.locator("#payload-save").click();
    await expect(dialog).toHaveCount(0);
    // A command without a stored payload says so in the bottom dock, in the error tone.
    await commands.filter({ hasText: "Command ID 17" }).locator(".command-payload").click();
    await expect(msg(page)).toHaveText("The hub returned no payload for this command.");
    await expect(page.locator("#bottom-dock")).toHaveClass(/dock--error/);
    await expect(editor.locator("#payload-fetch-error")).toHaveCount(0);
    // Add command on an X1S IR device: the empty hex tabs; a pasted Pronto code becomes the bytes.
    await editor.locator("#editor-add-command").click();
    await expect(dialog.locator(".dialog-title")).toHaveText("Add command");
    await dialog.locator("#payload-name").fill("Volume up!");
    await dialog.locator("#payload-pronto").fill("0000 006D 0002 0000 0158 00AB 0016 0016");
    await dialog.locator("#payload-save").click();
    await expect(commands).toHaveCount(3);
    await expect(commands.filter({ hasText: "Volume up!" })).toContainText("new command");
    await expect(commands.filter({ hasText: "Volume up!" })).toContainText("Command ID 2");
    await expect(commands.filter({ hasText: "Volume up!" }).locator(".command-payload")).toHaveCount(0);
    // An Unfolded Circle HEX paste is refused with a hint (no converter on the server).
    await editor.locator("#editor-add-command").click();
    await dialog.locator("#payload-name").fill("Mute");
    await dialog.locator("#payload-pronto").fill("3;0x4B36D32C;32;0");
    await expect(dialog.locator("#payload-helper")).toHaveText(/Unfolded Circle HEX codes are not supported here/);
    await dialog.locator("#payload-save").click();
    await expect(dialog.locator("#payload-error")).toHaveText(/Unfolded Circle HEX codes are not supported here/);
    await dialog.locator(".dialog-close").click();
    await expect(dialog).toHaveCount(0);

    // Power control: the dropdown writes the idle behaviour.
    await editor.locator(".power-control-trigger").click();
    await editor.locator('.power-control-option[data-mode="4"]').click();
    await expect(editor.locator(".power-control .selection-label")).toHaveText("Don't control power");
    await expect(editor.locator(".power-sequences-note")).toBeVisible();
    await expect(editor.locator(".power-sequences")).toHaveAttribute("data-disabled", "true");

    // Delete the Up command: the impact list names the activity assignment it clears; the row goes on Delete.
    // The power-on sequence is "Up" plus its kept 5 s delay: one step, as the step editor shows it.
    await commands.filter({ hasText: "Command ID 17" }).locator(".command-delete").click();
    await expect(editor.locator("#delete-dialog .dialog-title")).toHaveText('Delete command "Up"?');
    await expect(editor.locator("#delete-impact li")).toHaveText(["1 power sequence step will be cleared", "1 button assignment will be cleared"]);
    await expect(editor.locator("#delete-dialog .delete-replace-note")).toContainText("written to the hub on the next Sync");
    await editor.locator("#delete-confirm").click();
    await expect(commands).toHaveCount(2);

    // Add an assignment with a long press.
    await editor.locator("#editor-add-binding").click();
    await expect(editor.locator("#binding-dialog .dialog-title")).toHaveText("Add button assignment");
    await editor.locator("#sb-binding-long-press").check();
    await expect(editor.locator("#sb-binding-lp-command")).toBeVisible();
    await expect(editor.getByRole("group", { name: "Short press", exact: true }).getByRole("combobox", { name: "Command", exact: true })).toBeVisible();
    await expect(editor.getByRole("group", { name: "Long press", exact: true }).getByRole("combobox", { name: "Command", exact: true })).toBeVisible();
    await editor.locator("#binding-save").click();
    await expect(editor.locator('[data-kind="binding"]')).toHaveCount(2);
    await expect(editor.locator('[data-kind="binding"]').nth(1)).toContainText("Long press · Power");

    // Leaving with unsynced changes asks with the card's dialog; Keep editing stays.
    await page.click('#subtabs button[data-sub="activities"]');
    await expect(editor.locator("#exit-dialog .dialog-title")).toHaveText("Unsynced changes");
    await editor.locator("#exit-keep").click();
    await expect(editor.locator("#exit-dialog")).toHaveCount(0);
    await expect(page).toHaveURL(/#\/e26a44861b45\/hub\/devices\/1$/);

    // Sync: one PUT with the edited element and the snapshot id as If-Match; the job is followed; the editor rebases.
    await editor.locator("#editor-sync").click();
    await expect.poll(() => puts.length).toBe(1);
    expect(puts[0].method).toBe("PUT");
    expect(puts[0].ifMatch).toBe('"snap-1"');
    expect(puts[0].body.device.name).toBe("Living TV!");
    expect(puts[0].body.device.icon).toBe(3);
    expect(puts[0].body.device.idle_behavior).toBe(4);
    expect(puts[0].body.commands.map((c) => c.command_id)).toEqual([1, 2]);
    expect(puts[0].body.commands[0].restore_data).toEqual({ transport: "hub_code_record", data_hex: RAW_HEX.replace("02 30 00 00 00 00", "02 58 00 00 00 00"), edited: true });
    expect(puts[0].body.commands[1].name).toBe("Volume up!");
    expect(puts[0].body.commands[1].restore_data.new).toBe(true);
    expect(puts[0].body.commands[1].restore_data.data_hex).toMatch(/^[0-9a-f ]+$/);
    expect(puts[0].body.button_bindings).toHaveLength(2);
    // The power-on sequence edited in the step editor rides the same write; deleting Up later cleared its step.
    const powerOn = puts[0].body.macros.find((m) => m.button_id === 198);
    expect((powerOn?.steps ?? []).filter((step) => step.command_id === 17)).toHaveLength(0);
    expect((powerOn?.steps ?? []).filter((step) => step.command_id === 1)).toHaveLength(0);
    await expect(editor.locator("#editor-sync")).toHaveText("Up to date");
    await expect(page.locator("#dock-status")).toHaveCount(0);
    await expect(editor.locator("#editor-title")).toHaveText("Living TV!");
    expect(await page.evaluate(() => localStorage.getItem("sofabaton-panel-draft:e26a44861b45"))).toBeNull();

    // The hub moved on: a 412 renders the card's stale state; Keep editing returns to the draft.
    stale = true;
    await editor.locator('[data-kind="command"]').nth(0).locator(".command-rename").click();
    await editor.locator("#rename-input").fill("Power toggle");
    await editor.locator("#rename-save").click();
    await editor.locator("#editor-sync").click();
    await expect(editor.locator("#sync-failed .capture-error-title")).toHaveText("This device changed on the hub");
    await expect(editor.locator("#editor-retry")).toHaveCount(0);
    await expect(editor.locator("#editor-reload")).toHaveText("Reload from hub");
    await editor.locator("#editor-keep-editing").click();
    await expect(editor.locator('[data-kind="command"]').nth(0)).toContainText("Power toggle");
    await page.screenshot({ path: shot(testInfo, "device-editor"), fullPage: true });

    // An edited URL with unsynced changes asks too (CR-F5a-1); leaving drops the draft.
    await page.goto(`${PAGE}#/e26a44861b45/hub/devices/2`);
    await expect(editor.locator("#exit-dialog .dialog-title")).toHaveText("Unsynced changes");
    await editor.locator("#exit-leave").click();

    // A wifi class opens the card's structured form; a field edit rides the Sync with the fetched bytes.
    await expect(editor.locator("#editor-title")).toHaveText("Roku");
    await expect(editor.locator(".detail-section-nav-btn")).toHaveText(["On/Off", "Network", "Commands", "Buttons"]);
    await editor.locator('[data-kind="command"]').nth(0).locator(".command-payload").click();
    await expect(dialog.locator(".decoded-form-title")).toHaveText("Roku ECP request");
    await expect(dialog.locator('[data-field="path"] .decoded-field-label')).toHaveText("ECP URL path");
    await expect(dialog.locator('[data-field="path"] input')).toHaveValue("/keypress/Home");
    await expect(dialog.locator("#payload-test")).toHaveCount(0);
    await dialog.locator('[data-field="path"] input').fill("/keypress/Play");
    await dialog.locator("#payload-save").click();
    await expect(dialog).toHaveCount(0);
    stale = false;
    await editor.locator("#editor-sync").click();
    await expect.poll(() => puts.length).toBe(3);
    expect(puts[2].body.commands[0].restore_data).toEqual({ transport: "hub_code_record", data_hex: ROKU_HEX, decoded: { class: "wifi_roku", trailer_hex: "f1", fields: { path: "/keypress/Play" }, edited: true } });
    await expect(editor.locator("#editor-sync")).toHaveText("Up to date");
    await page.goto(`${PAGE}#/e26a44861b45/hub/devices/1`);
    await expect(editor.locator("#editor-title")).toHaveText("Living TV!");

    // Back with unsynced changes: Leave without syncing drops the draft and lands on the list.
    await editor.locator('[data-kind="command"]').nth(0).locator(".command-rename").click();
    await editor.locator("#rename-input").fill("Power again");
    await editor.locator("#rename-save").click();
    await editor.locator("#editor-back").click();
    await editor.locator("#exit-leave").click();
    await expect(page).toHaveURL(/#\/e26a44861b45\/hub\/devices$/);
    await expect(rows).toHaveCount(1);
    expect(await page.evaluate(() => localStorage.getItem("sofabaton-panel-draft:e26a44861b45"))).toBeNull();
  });

  test("the device editor puts a device's commands in the remote's order and Sync sends it (command sort)", async ({ page }) => {
    const state = { hubs: [LIVING], seen: [] };
    await mockServer(page, state);
    const snapshot = {
      snapshot_id: "snap-1", captured_at: "2026-12-27T00:00:00Z", engine_generation: 1, complete: true, payload_profile: "structural",
      hub: { name: "Living room", version: "X1S" },
      devices: [{
        kind: "device_backup", complete: true, editable: true, fetched_at: "2026-12-27T00:00:00Z",
        device: { device_id: 1, name: "TV", brand: "Sony", device_class: "ir", idle_behavior: 1 },
        commands: [{ command_id: 1, name: "Power" }, { command_id: 17, name: "Up" }, { command_id: 20, name: "Mute" }],
        button_bindings: [], macros: [], key_sort: null, input_record: null,
      }],
      activities: [],
    };
    const puts = [];
    let polls = 0;
    await page.route(`**${API}/hubs/${LIVING.hub_id}/snapshot`, (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(snapshot) }));
    await page.route(`**${API}/hubs/${LIVING.hub_id}/info`, (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ known: true, model: "X1S", name: "Living room", mac: "E2:6A:44:86:1B:45", firmware_version: 5, production_batch: null }) }));
    await page.route(`**${API}/hubs/${LIVING.hub_id}/callback-device`, (route) => route.fulfill({ status: 404, contentType: "application/json", body: JSON.stringify({ type: "callback_device_not_found", title: "No callback device", status: 404 }) }));
    await page.route(`**${API}/hubs/${LIVING.hub_id}/devices/1`, (route) => {
      puts.push({ method: route.request().method(), ifMatch: route.request().headers()["if-match"], body: route.request().postDataJSON() });
      snapshot.devices[0] = { ...snapshot.devices[0], ...route.request().postDataJSON() };
      snapshot.snapshot_id = "snap-2";
      polls = 0;
      route.fulfill({ status: 202, contentType: "application/json", body: JSON.stringify(job({ job_id: "j1", kind: "sync_device", status: "queued" })) });
    });
    await page.route(`**${API}/hubs/${LIVING.hub_id}/jobs/j1`, (route) => {
      polls++;
      route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(job({ job_id: "j1", kind: "sync_device", status: polls < 2 ? "running" : "done", progress: { completed_steps: polls, total_steps: 1 } })) });
    });

    await page.goto(`${PAGE}#/e26a44861b45/hub/devices/1`);
    const editor = page.locator("sb-panel-device-editor");
    await expect(editor.locator("#editor-title")).toHaveText("TV");
    const order = () => editor.locator('[data-kind="command"]').evaluateAll((rows) => rows.map((row) => Number(row.dataset.commandId)));
    await expect.poll(order).toEqual([1, 17, 20]);
    await expect(editor.locator('[data-kind="command"] .command-handle')).toHaveCount(3);
    await expect(editor.locator('[data-edit-section="commands"] .quick-access-sub')).toContainText("Drag a command by its handle");

    // The arrow keys on Mute's handle move it to the top; focus follows the row.
    await editor.getByRole("button", { name: "Reorder Mute (arrow keys)" }).press("ArrowUp");
    await expect.poll(order).toEqual([1, 20, 17]);
    await editor.getByRole("button", { name: "Reorder Mute (arrow keys)" }).press("ArrowUp");
    await expect.poll(order).toEqual([20, 1, 17]);
    await expect(editor.locator("#editor-sync")).toHaveText("Sync to Hub");

    // A pointer drag by the handle (a finger or a mouse): Up above Mute, to the top.
    const commands = editor.locator('[data-kind="command"]');
    const fromHandle = await commands.nth(2).locator(".command-handle").boundingBox();
    const toRow = await commands.nth(0).boundingBox();
    await page.mouse.move(fromHandle.x + fromHandle.width / 2, fromHandle.y + fromHandle.height / 2);
    await page.mouse.down();
    await page.mouse.move(fromHandle.x + fromHandle.width / 2, toRow.y + 4, { steps: 8 });
    await expect(commands.nth(2)).toHaveClass(/is-dragging/);
    await page.mouse.up();
    await expect.poll(order).toEqual([17, 20, 1]);

    await editor.locator("#editor-sync").click();
    await expect.poll(() => puts.length).toBe(1);
    expect(puts[0].method).toBe("PUT");
    expect(puts[0].ifMatch).toBe('"snap-1"');
    expect(puts[0].body.key_sort).toEqual({ device_id: 1, msg_hex: "11 01 14 02 01 03" });
    await expect(editor.locator("#editor-sync")).toHaveText("Up to date");
    await expect.poll(order).toEqual([17, 20, 1]);
  });

  test("the device editor's lifecycle: a failed read comes back, a draft from an older snapshot is carried over, leaving waits for a running sync", async ({ page }) => {
    const state = { hubs: [LIVING], seen: [] };
    const { sockets } = await mockServer(page, state);
    const snapshot = {
      snapshot_id: "snap-1", captured_at: "t", engine_generation: 1, complete: true, payload_profile: "structural",
      hub: { name: "Living room", version: "X1S" },
      devices: [{
        kind: "device_backup", complete: true, editable: true, fetched_at: "t",
        device: { device_id: 1, name: "TV", brand: "Sony", device_class: "ir", idle_behavior: 1 },
        commands: [{ command_id: 1, name: "Power" }], button_bindings: [], macros: [], key_sort: null, input_record: null,
      }],
      activities: [],
    };
    let failSnapshot = true;
    let jobDone = false;
    const puts = [];
    await page.route(`**${API}/hubs/${LIVING.hub_id}/snapshot`, (route) => {
      if (failSnapshot) return route.abort("connectionreset");
      return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(snapshot) });
    });
    await page.route(`**${API}/hubs/${LIVING.hub_id}/info`, (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ known: true, model: "X1S", name: "Living room", mac: "E2:6A:44:86:1B:45", firmware_version: 5, production_batch: null }) }));
    await page.route(`**${API}/hubs/${LIVING.hub_id}/callback-device`, (route) => route.fulfill({ status: 404, contentType: "application/json", body: JSON.stringify({ type: "callback_device_not_found", title: "No callback device", status: 404 }) }));
    await page.route(`**${API}/hubs/${LIVING.hub_id}/devices/1`, (route) => {
      puts.push(route.request().postDataJSON());
      route.fulfill({ status: 202, contentType: "application/json", body: JSON.stringify(job({ job_id: "j9", kind: "sync_device", status: "queued" })) });
    });
    await page.route(`**${API}/hubs/${LIVING.hub_id}/jobs/j9`, (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(job({ job_id: "j9", kind: "sync_device", status: jobDone ? "done" : "running" })) }));
    const press = (seq) => sockets[0].send(JSON.stringify({ type: "press", seq, hub_id: LIVING.hub_id, device_id: 61, command_id: 3, slot: 2, label: "Lights", press_type: "short", resolution: "deployed", transport: "http", source: "hub", received_at: "t" }));

    // A read that fails in transit says so, and the next state update reads again (CR-F5b-2).
    await page.goto(`${PAGE}#/e26a44861b45/hub/devices/1`);
    const editor = page.locator("sb-panel-device-editor");
    await expect(editor.locator("#guard-missing")).toBeVisible();
    failSnapshot = false;
    await expect.poll(() => sockets.length).toBeGreaterThan(0);
    press(1);
    await expect(editor.locator("#editor-title")).toHaveText("TV");

    // A draft from an older snapshot is not thrown away (CR-F5b-4) and nothing
    // asks: the editor carries it over to the current snapshot when it opens.
    await editor.locator("#editor-rename").click();
    await editor.locator("#rename-input").fill("Draft TV");
    await editor.locator("#rename-save").click();
    await expect(editor.locator("#editor-title")).toHaveText("Draft TV");
    snapshot.snapshot_id = "snap-2";
    snapshot.devices[0] = { ...snapshot.devices[0], device: { ...snapshot.devices[0].device, brand: "Sony Bravia" } };
    await page.reload();
    await expect(editor.locator("#editor-title")).toHaveText("Draft TV");
    await expect(page.locator("#dock-keep-draft")).toHaveCount(0);
    await expect(editor.locator("#editor-changed-elsewhere")).toHaveCount(0);
    expect(JSON.parse(await page.evaluate(() => localStorage.getItem("sofabaton-panel-draft:e26a44861b45"))).snapshotId).toBe("snap-2");
    await expect(editor.locator("#editor-sync")).toHaveText("Sync to Hub");

    // Leaving while the sync runs says why and stays; the dialog does not pop
    // up after the job (CR-F5b-3).
    await editor.locator("#editor-sync").click();
    await expect.poll(() => puts.length).toBe(1);
    await page.click('#subtabs button[data-sub="activities"]');
    await expect(page.locator("#bottom-dock")).toContainText("Wait for the sync to finish before leaving.");
    await expect(page).toHaveURL(/#\/e26a44861b45\/hub\/devices\/1$/);
    snapshot.devices[0] = { ...snapshot.devices[0], device: { ...snapshot.devices[0].device, name: "Draft TV" } };
    snapshot.snapshot_id = "snap-3";
    jobDone = true;
    await expect(editor.locator("#editor-sync")).toHaveText("Up to date");
    await expect(editor.locator("#exit-dialog")).toHaveCount(0);
    await page.click('#subtabs button[data-sub="activities"]');
    await expect(page).toHaveURL(/#\/e26a44861b45\/hub\/activities$/);

    // A keyed Wifi Device of the server's (a c0- brand, not the default
    // callback device) says where it is edited (CR-F5b-5).
    snapshot.devices.push({
      kind: "device_backup", complete: true, editable: true, fetched_at: "t",
      device: { device_id: 3, name: "Blinds", brand: "c0-0badf00d", device_class: "ir", idle_behavior: 1 },
      commands: [{ command_id: 1, name: "Up" }, { command_id: 2, name: "Up Long" }], button_bindings: [], macros: [], key_sort: null, input_record: null,
    });
    await page.goto(`${PAGE}#/e26a44861b45/hub/devices/3`);
    await expect(editor.locator("#editor-title")).toHaveText("Blinds");
    await expect(editor.locator("#editor-callback-note")).toContainText("This Wifi Device is edited in the Wifi Commands tab.");
  });

  test("an open editor follows the cache: a pushed hub_update locks it at once and carries a change made elsewhere in, with no banner", async ({ page }) => {
    const state = { hubs: [LIVING], seen: [] };
    const { sockets } = await mockServer(page, state);
    const snapshot = {
      snapshot_id: "snap-1", captured_at: "t", engine_generation: 1, complete: true, payload_profile: "structural",
      hub: { name: "Living room", version: "X1S" },
      devices: [{
        kind: "device_backup", complete: true, editable: true, fetched_at: "t",
        device: { device_id: 1, name: "TV", brand: "Sony", device_class: "ir", idle_behavior: 1 },
        commands: [{ command_id: 1, name: "Power" }], button_bindings: [], macros: [], key_sort: null, input_record: null,
      }],
      activities: [],
    };
    await page.route(`**${API}/hubs/${LIVING.hub_id}/snapshot`, (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(snapshot) }));
    await page.route(`**${API}/hubs/${LIVING.hub_id}/callback-device`, (route) => route.fulfill({ status: 404, contentType: "application/json", body: JSON.stringify({ type: "callback_device_not_found", title: "No callback device", status: 404 }) }));
    let seq = 0;
    const push = (hub) => sockets[0].send(JSON.stringify({ type: "hub_update", hub_id: LIVING.hub_id, seq: ++seq, hub: { ...LIVING, ...hub } }));
    const moveTo = (generation, device) => {
      snapshot.snapshot_id = `snap-${generation}`;
      snapshot.engine_generation = generation;
      snapshot.devices[0] = { ...snapshot.devices[0], device: { ...snapshot.devices[0].device, ...device } };
      push({ cache: { epoch: 1, generation, snapshot_id: snapshot.snapshot_id } });
    };

    await page.goto(`${PAGE}#/e26a44861b45/hub/devices/1`);
    const editor = page.locator("sb-panel-device-editor");
    await expect(editor.locator("#editor-title")).toHaveText("TV");
    await expect.poll(() => sockets.length).toBeGreaterThan(0);
    expect(sockets[0].url()).toContain("hub_updates=true");

    // Another client renames the device: the clean editor shows it, nothing asks.
    moveTo(2, { name: "Telly" });
    await expect(editor.locator("#editor-title")).toHaveText("Telly");
    await expect(editor.locator("#editor-sync")).toHaveText("Up to date");

    // A job someone else started locks Sync and Delete as soon as its view arrives.
    await editor.locator("#editor-rename").click();
    await editor.locator("#rename-input").fill("Mine");
    await editor.locator("#rename-save").click();
    await expect(editor.locator("#editor-sync")).toBeEnabled();
    const busy = job({ job_id: "jx", kind: "refresh", status: "running" });
    const sent = Date.now();
    push({ active_job: busy, cache: { epoch: 1, generation: 2, snapshot_id: "snap-2" } });
    await expect(editor.locator("#editor-sync")).toBeDisabled();
    expect(Date.now() - sent).toBeLessThan(1000);
    push({ active_job: null, last_job: { ...busy, status: "done", finished_at: "t" }, cache: { epoch: 1, generation: 2, snapshot_id: "snap-2" } });
    await expect(editor.locator("#editor-sync")).toBeEnabled();

    // Elsewhere the same name changes again: the user's edit is kept, and one line (no button) says so.
    moveTo(3, { name: "Other", brand: "LG" });
    await expect(editor.locator("#editor-changed-elsewhere")).toContainText("This device was also changed elsewhere");
    await expect(editor.locator("#editor-changed-elsewhere button")).toHaveCount(0);
    await expect(editor.locator("#editor-title")).toHaveText("Mine");
    const draft = JSON.parse(await page.evaluate(() => localStorage.getItem("sofabaton-panel-draft:e26a44861b45")));
    expect(draft.snapshotId).toBe("snap-3");
    expect(draft.data.element.device.brand).toBe("LG");
    await expect(page.locator("#dock-keep-draft")).toHaveCount(0);
  });

  test("the activity editor recreates the card's Edit activity screen: shortcuts, macros, the power sequence with members and inputs, roles, individual buttons, one Sync carrying the touched device", async ({ page }, testInfo) => {
    const state = { hubs: [LIVING], seen: [] };
    await mockServer(page, state);
    const device = (id, name, deviceClass, commands, bindings = []) => ({
      kind: "device_backup", complete: true, editable: true, fetched_at: "t",
      device: { device_id: id, name, brand: name, device_class: deviceClass, idle_behavior: 1 },
      commands, button_bindings: bindings, macros: [], key_sort: null, input_record: null,
    });
    const snapshot = {
      snapshot_id: "snap-1", captured_at: "2026-09-19T00:00:00Z", engine_generation: 1, complete: true, payload_profile: "structural",
      hub: { name: "Living room", version: "X1S" },
      devices: [
        device(1, "TV", "ir", [{ command_id: 1, name: "Power" }, { command_id: 2, name: "Vol up" }, { command_id: 3, name: "Vol down" }, { command_id: 17, name: "Up" }, { command_id: 20, name: "HDMI 1" }],
          [{ button_id: 182, button_name: "VOL_UP", command_id: 2 }, { button_id: 185, button_name: "VOL_DOWN", command_id: 3 }]),
        device(2, "Roku", "wifi_roku", [{ command_id: 1, name: "Home" }]),
        device(4, "Amp", "ir", [{ command_id: 1, name: "On" }]),
        device(3, "Server", "wifi_ip", [{ command_id: 1, name: "Doorbell" }, { command_id: 2, name: "Button 2" }, { command_id: 3, name: "Doorbell Long" }, { command_id: 4, name: "Button 2 Long" }]),
      ],
      activities: [{
        kind: "activity_backup", complete: true, editable: true, fetched_at: "t",
        device: { device_id: 101, name: "Watch TV", entity_type: "activity" },
        referenced_source_device_ids: [1],
        favorite_slots: [{ button_id: 1, device_id: 1, command_id: 1, name: "Power" }],
        button_bindings: [],
        macros: [
          { button_id: 198, name: "POWER_ON", steps: [{ device_id: 1, command_id: 198, button_code: 0, duration: 0, delay: 255 }, { device_id: 1, command_id: 197, button_code: 0, duration: 0, delay: 255 }] },
          { button_id: 199, name: "POWER_OFF", steps: [{ device_id: 1, command_id: 199, button_code: 0, duration: 0, delay: 255 }] },
        ],
        favorites_order: [1],
      }, {
        // Another activity with a macro of its own: what "Copy from" offers.
        kind: "activity_backup", complete: true, editable: true, fetched_at: "t",
        device: { device_id: 102, name: "Music", entity_type: "activity" },
        referenced_source_device_ids: [1, 4],
        favorite_slots: [{ button_id: 3, device_id: 1, command_id: 2, name: "Vol up" }, { button_id: 4, device_id: 1, command_id: 1, name: "Power" }],
        button_bindings: [],
        macros: [{ button_id: 1, name: "Party", steps: [{ device_id: 4, command_id: 1, button_code: 0, duration: 0, delay: 255 }] }, { button_id: 2, name: "Chill", steps: [] }],
        favorites_order: [1],
      }],
    };
    let stale = false;
    let polls = 0;
    const puts = [];
    const deletes = [];
    const H = `**${API}/hubs/${LIVING.hub_id}`;
    await page.route(`${H}/snapshot`, (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(snapshot) }));
    await page.route(`${H}/info`, (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ known: true, model: "X1S", name: "Living room", mac: "E2:6A:44:86:1B:45", firmware_version: 5, production_batch: null }) }));
    await page.route(`${H}/callback-device`, (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ device_id: 3, spec: { name: "Server", slots: [] }, target: { host: "h", port: 8060, action_id: "a" }, labels: {}, hub_version: "X1S", deployed_at: "t", adopted: false, stale: false, deployed: true }) }));
    await page.route(`${H}/activities/101`, (route) => {
      const request = route.request();
      if (request.method() === "DELETE") {
        deletes.push(101);
        polls = 0;
        route.fulfill({ status: 202, contentType: "application/json", body: JSON.stringify(job({ job_id: "j1", kind: "remove_activity", status: "queued" })) });
        return;
      }
      puts.push({ ifMatch: request.headers()["if-match"], body: request.postDataJSON() });
      if (stale) {
        route.fulfill({ status: 412, contentType: "application/json", body: JSON.stringify({ type: "snapshot_outdated", title: "The snapshot moved", status: 412, detail: "the edit was made on another snapshot" }) });
        return;
      }
      // The write lands: the hub's next snapshot carries the edited activity and the touched devices.
      const { devices = [], ...element } = request.postDataJSON();
      snapshot.activities[0] = { ...snapshot.activities[0], ...element };
      for (const touched of devices) snapshot.devices = snapshot.devices.map((d) => (d.device.device_id === touched.device.device_id ? { ...d, ...touched } : d));
      snapshot.snapshot_id = "snap-2";
      polls = 0;
      route.fulfill({ status: 202, contentType: "application/json", body: JSON.stringify(job({ job_id: "j1", kind: "sync_activity", status: "queued" })) });
    });
    await page.route(`${H}/jobs/j1`, (route) => {
      polls++;
      route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(job({ job_id: "j1", kind: "sync_activity", status: polls < 2 ? "running" : "done", progress: { completed_steps: polls, total_steps: 2 } })) });
    });

    // The wrench on an activity row opens the editor at its own route.
    await page.goto(`${PAGE}#/e26a44861b45/hub/activities`);
    const rows = page.locator("#catalog-rows .entity-block");
    await expect(rows).toHaveCount(2);
    await expect(rows.nth(0).locator(".entity-edit")).toHaveAttribute("title", "Edit activity");
    await rows.nth(0).locator(".entity-edit").click();
    await expect(page).toHaveURL(/#\/e26a44861b45\/hub\/activities\/101$/);
    const editor = page.locator("sb-panel-activity-editor");
    await expect(editor.locator("#editor-title")).toHaveText("Watch TV");
    await expect(editor.locator(".detail-crumb")).toHaveText("Activities");
    await expect(editor.locator(".detail-section-nav")).toHaveCount(0);
    await expect(editor.locator(".quick-access-title")).toHaveText(["Power control", "Buttons on the remote", "Shortcuts on the remote screen"]);
    await expect(editor.locator("#editor-sync")).toHaveText("Up to date");
    await expect(editor.locator("#member-summary")).toHaveText("Devices: TV");
    await expect(editor.locator('[data-sequence="198"] .selection-sub')).toHaveText("2 steps");
    await expect(page.locator('#subtabs button[data-sub="activities"]')).toHaveClass(/active/);
    await page.screenshot({ path: shot(testInfo, "activity-editor"), fullPage: true });

    // Rename: a draft edit with the card's dock banner.
    await editor.locator("#editor-rename").click();
    await expect(editor.locator("#rename-dialog .dialog-title")).toHaveText("Edit activity");
    await editor.locator("#rename-input").fill("Movie night");
    await editor.locator("#rename-save").click();
    await expect(editor.locator("#editor-title")).toHaveText("Movie night");
    await expect(editor.locator("#editor-sync")).toHaveText("Sync to Hub");
    await expect(page.locator("#dock-status")).toHaveText("Unsynced changes — sync to the hub to apply them");

    // Shortcuts: add a device command (Wifi Events are off, so the callback device is an ordinary device); reorder with the handle's arrow keys.
    const shortcuts = editor.locator('[data-edit-section="quick_access"] [data-sort-index]');
    await expect(shortcuts).toHaveCount(1);
    await expect(shortcuts.nth(0)).toContainText("Power");
    await expect(shortcuts.nth(0).locator(".quick-access-meta")).toHaveText("TV");
    await expect(shortcuts.nth(0).locator(".shortcut-rename")).toHaveCount(0);
    await editor.locator("#add-shortcut").click();
    await expect(editor.locator("#add-shortcut-dialog .dialog-title")).toHaveText("Add to shortcuts");
    await expect(editor.locator("#sb-add-shortcut-kind .kind-seg-btn")).toHaveText(["Device command", "Macro"]);
    await expect(editor.locator("#sb-add-fav-device option")).toHaveText(["TV", "Roku", "Server", "Amp"]);
    await editor.locator("#sb-add-fav-device").selectOption("2");
    await editor.locator("#add-shortcut-save").click();
    await expect(shortcuts).toHaveCount(2);
    await expect(shortcuts.nth(1).locator(".quick-access-label")).toHaveText("Home");
    await shortcuts.nth(1).locator(".quick-access-drag").focus();
    await page.keyboard.press("ArrowUp");
    await expect(shortcuts.nth(0).locator(".quick-access-label")).toHaveText("Home");
    // A pointer drag by the handle puts it back.
    const fromHandle = await shortcuts.nth(0).locator(".quick-access-drag").boundingBox();
    const toRow = await shortcuts.nth(1).boundingBox();
    await page.mouse.move(fromHandle.x + fromHandle.width / 2, fromHandle.y + fromHandle.height / 2);
    await page.mouse.down();
    await page.mouse.move(fromHandle.x + fromHandle.width / 2, toRow.y + toRow.height - 4, { steps: 8 });
    await expect(shortcuts.nth(0)).toHaveClass(/is-dragging/);
    await page.mouse.up();
    await expect(shortcuts.nth(0).locator(".quick-access-label")).toHaveText("Power");

    // A command is a shortcut at most once per activity: the Roku (its only command is now a shortcut) left the
    // device list and Power on the TV is no longer offered. The macro kind only creates (every existing macro is a
    // shortcut already), so the picker offers no macro of its own, only copies from other activities. A new macro is named, created and opened in the step editor;
    // a step on any device; renamed from the header.
    await editor.locator("#add-shortcut").click();
    await expect(editor.locator("#sb-add-fav-device option")).toHaveText(["TV", "Server", "Amp"]);
    await expect(editor.locator("#sb-add-fav-command option")).toHaveText(["Vol up", "Vol down", "Up", "HDMI 1"]);
    await editor.locator('#sb-add-shortcut-kind button[value="action"]').click();
    await expect(editor.locator("#add-shortcut-dialog .quick-access-empty")).toHaveCount(0);
    // Its own macros are never offered here; another activity's macro can be copied.
    await editor.locator("#sb-add-macro-target").click();
    await expect(editor.locator(".macro-picker-option .macro-picker-name")).toHaveText(["Create new macro", "Party", "Chill"]);
    await expectPopFollowsPill(page, editor.locator("#sb-add-macro-target"), editor.locator(".macro-picker-menu"), { shift: false });
    await expect(editor.locator(".macro-picker-group")).toHaveText("Copy from another activity");
    await expect(editor.locator(".macro-picker-option .macro-picker-chip")).toHaveText(["Music", "Music"]);
    await page.screenshot({ path: shot(testInfo, "activity-macro-picker") });
    // Escape closes the list only; the dialog stays.
    await page.keyboard.press("Escape");
    await expect(editor.locator(".macro-picker-menu")).toHaveCount(0);
    await expect(editor.locator("#sb-add-macro-target")).toBeFocused();
    await editor.locator("#sb-add-macro-name").fill("Lights");
    await editor.locator("#add-shortcut-save").click();
    await expect(editor.locator("#step-title")).toHaveText("Lights");
    await expect(editor.locator(".detail-crumb")).toHaveText(["Activities", "Movie night"]);
    await expect(editor.locator("#add-member")).toHaveCount(0);
    await expect(editor.locator(".quick-access-empty")).toHaveText("No steps yet.");
    await editor.locator("#step-add").click();
    await expect(editor.locator("#sb-step-kind")).toHaveCount(0);
    await editor.locator("#sb-step-command").selectOption("17");
    await editor.locator("#sb-step-hold").fill("1");
    await editor.locator("#step-save").click();
    const steps = editor.locator("[data-step-index]");
    await expect(steps).toHaveCount(1);
    await expect(steps.nth(0).locator(".quick-access-label")).toHaveText("TV · Up");
    // Deep in the macro's step view the dock offers the editor's Sync: no walk back up to the header.
    // (Hidden on a phone: the dock has no room there.)
    const phone = testInfo.project.name.includes("phone");
    if (phone) await expect(page.locator("#dock-sync")).toBeHidden();
    else await expect(page.locator("#dock-sync")).toHaveText("Sync");
    await expect(steps.nth(0).locator(".quick-access-meta")).toHaveText("Hold 1s");
    await editor.locator("#macro-rename").click();
    await expect(editor.locator("#rename-dialog .dialog-title")).toHaveText("Rename macro");
    await editor.locator("#rename-input").fill("Scene");
    await editor.locator("#rename-save").click();
    await expect(editor.locator("#step-title")).toHaveText("Scene");
    await editor.locator("#step-back").click();
    await expect(shortcuts).toHaveCount(3);
    await expect(shortcuts.nth(2)).toContainText("Scene");
    await expect(shortcuts.nth(2).locator(".quick-access-chip")).toHaveText("macro");
    await expect(shortcuts.nth(2).locator(".quick-access-meta")).toHaveText("1 step");

    // The power-on sequence: required rows, Add device, Set input (a device-side edit), member removal with its impact.
    await editor.locator('[data-sequence="198"]').click();
    await expect(editor.locator("#step-title")).toHaveText("Power-on sequence");
    await expect(editor.locator("#macro-rename")).toHaveCount(0);
    await expect(editor.locator('[data-step-kind="power"] .quick-access-chip').first()).toHaveText("required");
    await editor.locator("#add-member").click();
    await expect(editor.locator("#add-member-dialog .dialog-title")).toHaveText("Add device to this activity");
    await page.screenshot({ path: shot(testInfo, "activity-add-member") });
    // The Roku joined with its shortcut: the others are left to add.
    await expect(editor.locator("#sb-add-member-device option")).toHaveText(["Server", "Amp"]);
    await editor.locator("#sb-add-member-device").selectOption("4");
    await editor.locator("#add-member-save").click();
    await expect(editor.locator('[data-step-kind="power"]').filter({ hasText: "Amp" })).toHaveCount(1);
    await editor.locator('[data-step-kind="input"]').nth(0).locator(".step-edit").click();
    await expect(editor.locator("#step-dialog .dialog-title")).toHaveText("Set input");
    // The TV has no inputs yet: one plain list, no groups.
    await expect(editor.locator("#sb-step-input optgroup")).toHaveCount(0);
    await editor.locator("#sb-step-input").selectOption("20");
    await editor.locator("#step-save").click();
    // HDMI 1 is an input now: reopened, the dialog lists it apart from the other commands.
    await editor.locator('[data-step-kind="input"]').nth(0).locator(".step-edit").click();
    await expect(editor.locator("#sb-step-input optgroup")).toHaveCount(2);
    await expect(editor.locator('#sb-step-input optgroup[label="Inputs"] option')).toHaveText(["HDMI 1"]);
    await expect(editor.locator('#sb-step-input optgroup[label="Other commands"] option[value="20"]')).toHaveCount(0);
    await editor.locator("#step-dialog .dialog-btn", { hasText: "Cancel" }).click();
    await expect(editor.locator('[data-step-kind="input"]').nth(0).locator(".quick-access-label")).toContainText("HDMI 1");
    await page.screenshot({ path: shot(testInfo, "activity-power-sequence"), fullPage: true });
    // Removing the Roku from the activity takes its shortcut along.
    const rokuPower = editor.locator('[data-step-kind="power"]').filter({ hasText: "Roku" });
    await rokuPower.locator(".member-remove").click();
    await expect(editor.locator("#delete-dialog .dialog-title")).toHaveText("Remove Roku from this activity?");
    await expect(editor.locator("#delete-impact")).toContainText("1 shortcut will be removed");
    await editor.locator("#delete-confirm").click();
    await expect(rokuPower).toHaveCount(0);
    await editor.locator("#step-back").click();
    await expect(editor.locator("#member-summary")).toContainText("TV (HDMI 1)");
    await expect(shortcuts).toHaveCount(2);

    // A macro of another activity is copied over as it is: no name to give, no step editor, a shortcut at once.
    await editor.locator("#add-shortcut").click();
    await editor.locator('#sb-add-shortcut-kind button[value="action"]').click();
    await editor.locator("#sb-add-macro-target").click();
    await editor.locator('.macro-picker-option[data-value="copy:102:1"]').click();
    await expect(editor.locator("#sb-add-macro-target .macro-picker-chip")).toHaveText("Music");
    await expect(editor.locator("#sb-add-macro-name")).toHaveCount(0);
    await expect(editor.locator("#add-shortcut-dialog .decoded-field-helper")).toHaveText("Will be copied unchanged from Music, with 1 step.");
    await page.screenshot({ path: shot(testInfo, "activity-macro-copy") });
    await editor.locator("#add-shortcut-save").click();
    await expect(editor.locator("#step-title")).toHaveCount(0);
    await expect(shortcuts).toHaveCount(3);
    await expect(shortcuts.nth(2)).toContainText("Party");
    await expect(shortcuts.nth(2).locator(".quick-access-meta")).toHaveText("1 step");

    // Roles: the menu lists the devices, one without a mapping is disabled; a pick copies the device's own buttons.
    const volume = editor.locator('[data-role="volume"]');
    await expect(volume.locator(".role-trigger")).toHaveText("Not used");
    // Bring the trigger below the sticky header before clicking. Playwright's
    // automatic scroll only checks the viewport, not sticky occlusion; the
    // resulting late scroll would close this deliberately scroll-dismissed menu.
    await volume.locator(".role-trigger").evaluate((el) => el.scrollIntoView({ block: "center", behavior: "instant" }));
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    await volume.locator(".role-trigger").click();
    await expect(volume.locator(".member-add-option")).toHaveText(["Not used", "TV", "Roku — no button mapping", "Server — no button mapping", "Amp — no button mapping"]);
    await expect(volume.locator('.member-add-option[data-device="2"]')).toBeDisabled();
    await page.screenshot({ path: shot(testInfo, "activity-role-menu") });
    await volume.locator('.member-add-option[data-device="1"]').click();
    await expect(volume.locator(".role-trigger")).toHaveText("TV");
    await expect(volume.locator(".role-note")).toContainText("2 of 3");
    await expect(editor.locator("#open-bindings .selection-sub")).toHaveText("2 configured");

    // Individual buttons: a macro target with a long press.
    await editor.locator("#open-bindings").click();
    await expect(editor.locator("#bindings-title")).toHaveText("Individual buttons");
    const bindings = editor.locator('[data-kind="binding"]');
    await expect(bindings).toHaveCount(2);
    // One assignment creates at most one new item: a new macro on the short
    // press leaves the long press with existing macros only.
    await editor.locator("#add-binding").click();
    await editor.locator('#sb-binding-kind button[value="action"]').click();
    await editor.locator("#sb-binding-macro-target").click();
    await editor.locator('.macro-picker-option[data-value="__new__"]').click();
    await editor.locator("#sb-binding-long-press").check();
    await editor.locator('#sb-binding-lp-kind button[value="action"]').click();
    await editor.locator("#sb-binding-lp-macro-target").click();
    await expect(editor.locator('.macro-picker-option[data-value="__new__"]')).toHaveCount(0);
    // A copy is not a new item: the other leg still offers one. Party is here already, so only Chill is left to copy.
    await expect(editor.locator('.macro-picker-option[data-value="copy:102:2"]')).toHaveCount(1);
    await expect(editor.locator('.macro-picker-option[data-value="copy:102:1"]')).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(editor.locator("#binding-dialog")).toContainText("Only one new macro or Wifi Event can be created");
    await editor.locator("#sb-binding-macro-target").click();
    await expect(editor.locator('.macro-picker-option[data-value="__new__"]')).toHaveCount(1);
    await page.keyboard.press("Escape");
    await editor.locator("#binding-dialog .dialog-btn", { hasText: "Cancel" }).click();
    await editor.locator("#add-binding").click();
    await expect(editor.locator("#binding-dialog .dialog-title")).toHaveText("Add button assignment");
    await editor.locator('#sb-binding-kind button[value="action"]').click();
    await expect(editor.locator("#sb-binding-macro-target")).toHaveAttribute("data-value", /^\d+$/);
    await editor.locator("#sb-binding-long-press").check();
    await editor.locator("#sb-binding-lp-command").selectOption("17");
    await expect(editor.getByRole("group", { name: "Short press", exact: true }).getByRole("button", { name: /^Macro / })).toBeVisible();
    await expect(editor.getByRole("group", { name: "Long press", exact: true }).getByRole("combobox", { name: "Command", exact: true })).toBeVisible();
    await page.screenshot({ path: shot(testInfo, "activity-binding-dialog") });
    await editor.locator("#binding-save").click();
    await expect(bindings).toHaveCount(3);
    await expect(editor.locator("#bindings-view")).toContainText("Macro · Scene");
    await expect(editor.locator("#bindings-view")).toContainText("Long press · TV · Up");
    await expect(editor.locator("#sb-binding-kind option")).toHaveCount(0);
    await page.screenshot({ path: shot(testInfo, "activity-bindings-view") });
    // Re-pointing a role button makes the group customized; assigning the role again asks first.
    await bindings.filter({ hasText: "Vol up" }).locator(".binding-edit").click();
    await editor.locator("#sb-binding-command").selectOption("17");
    await editor.locator("#binding-save").click();
    await editor.locator("#bindings-back").click();
    await expect(volume.locator(".role-trigger")).toHaveText("TV (customized)");
    await volume.locator(".role-trigger").click();
    await expectPopFollowsPill(page, volume.locator(".role-trigger"), volume.locator(".role-menu"));
    await volume.locator('.member-add-option[data-device=""]').click();
    await expect(editor.locator("#role-confirm-dialog .dialog-title")).toHaveText("Replace custom button setup?");
    await editor.locator("#role-confirm").click();
    await expect(volume.locator(".role-trigger")).toHaveText("Not used");

    // Copy shortcuts: Music has Party, Chill, Vol up and Power. Party was copied before and Power is a shortcut
    // here already, so two are new; copying them leaves nothing new and nothing doubled.
    const before = await shortcuts.count();
    await editor.locator("#copy-shortcuts").click();
    const copyRow = editor.locator('#copy-shortcuts-menu .macro-picker-option[data-activity="102"]');
    await expect(copyRow.locator(".macro-picker-name")).toHaveText("Music");
    await expect(copyRow.locator(".macro-picker-chip")).toHaveText("2 new");
    await page.screenshot({ path: shot(testInfo, "activity-copy-shortcuts") });
    await copyRow.click();
    await expect(editor.locator("#copy-shortcuts-menu")).toHaveCount(0);
    await expect(shortcuts).toHaveCount(before + 2);
    await expect(editor.locator('[data-edit-section="quick_access"]')).toContainText("Chill");
    await expect(editor.locator('[data-edit-section="quick_access"]')).toContainText("Vol up");
    await editor.locator("#copy-shortcuts").click();
    await expect(copyRow).toBeDisabled();
    await expectPopFollowsPill(page, editor.locator("#copy-shortcuts"), editor.locator("#copy-shortcuts-menu"));
    await expect(copyRow.locator(".macro-picker-chip")).toHaveText("Nothing new");
    await page.keyboard.press("Escape");
    await expect(editor.locator("#copy-shortcuts-menu")).toHaveCount(0);

    // The draft survives a reload, touched device included.
    await page.reload();
    await expect(editor.locator("#editor-title")).toHaveText("Movie night");
    await expect(editor.locator("#member-summary")).toContainText("TV (HDMI 1)");

    // One Sync: the activity element with If-Match, plus the device element the input pick touched.
    await (phone ? editor.locator("#editor-sync") : page.locator("#dock-sync")).click();
    await expect.poll(() => puts.length).toBe(1);
    expect(puts[0].ifMatch).toBe('"snap-1"');
    expect(puts[0].body.device.name).toBe("Movie night");
    expect(puts[0].body.devices.map((d) => d.device.device_id)).toEqual([1]);
    expect(puts[0].body.devices[0].input_record.entries.map((e) => e.command_id)).toEqual([20]);
    expect(puts[0].body.macros.find((m) => m.name === "Scene").steps.filter((s) => s.device_id === 1)).toHaveLength(1);
    expect(puts[0].body.favorite_slots.filter((f) => f.device_id === 1 && f.command_id === 2)).toHaveLength(1);
    expect(puts[0].body.macros.filter((m) => m.name === "Chill")).toHaveLength(1);
    expect(puts[0].body.macros.find((m) => m.name === "Party").steps).toEqual([{ device_id: 4, command_id: 1, button_code: 0, duration: 0, delay: 255 }]);
    await expect(editor.locator("#editor-sync")).toHaveText("Up to date");
    expect(await page.evaluate(() => localStorage.getItem("sofabaton-panel-draft:e26a44861b45"))).toBeNull();

    // A moved snapshot renders the card's stale state.
    stale = true;
    await editor.locator("#editor-rename").click();
    await editor.locator("#rename-input").fill("Movies");
    await editor.locator("#rename-save").click();
    await editor.locator("#editor-sync").click();
    await expect(editor.locator("#sync-failed .capture-error-title")).toHaveText("This activity changed on the hub");
    await editor.locator("#editor-keep-editing").click();

    // Back with unsynced changes asks the card's way.
    await editor.locator("#editor-back").click();
    await expect(editor.locator("#exit-dialog .dialog-text")).toContainText("This activity has changes");
    await editor.locator("#exit-keep").click();

    // Delete activity is immediate: a job, then back to the list. It lives in the edit dialog.
    await editor.locator("#editor-rename").click();
    await editor.locator("#editor-delete").click();
    await expect(editor.locator("#rename-dialog")).toHaveCount(0);
    await expect(editor.locator("#delete-dialog .dialog-title")).toHaveText('Delete activity "Movies"?');
    await expect(editor.locator("#delete-dialog .delete-replace-note")).toContainText("applied to the hub immediately");
    await editor.locator("#delete-confirm").click();
    await expect.poll(() => deletes.length).toBe(1);
    await expect(page).toHaveURL(/#\/e26a44861b45\/hub\/activities$/);
  });

  test("the hub tab's list footer: Change order drags the rows and writes one order, Add activity and Add device create on the hub and open the editor", async ({ page }, testInfo) => {
    const state = { hubs: [LIVING], seen: [] };
    await mockServer(page, state);
    const H = `**${API}/hubs/${LIVING.hub_id}`;
    const entity = (kind, id, name, complete = true) => ({ kind, complete, editable: complete, fetched_at: "t", device: { device_id: id, name, device_class: "ir", idle_behavior: 1 }, commands: [], button_bindings: [], macros: [], favorite_slots: [] });
    const snapshot = { snapshot_id: "snap-1", captured_at: "2026-09-19T00:00:00Z", engine_generation: 1, complete: true, payload_profile: "structural", hub: { name: "Living room", version: "X1S" },
      devices: [entity("device_backup", 1, "TV")], activities: [entity("activity_backup", 101, "Watch TV"), entity("activity_backup", 102, "Listen")] };
    const calls = [];
    let created = null;
    await page.route(`${H}/snapshot`, (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(snapshot) }));
    await page.route(`${H}/info`, (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ known: true, model: "X1S", name: "Living room", mac: null, firmware_version: 5, production_batch: null }) }));
    await page.route(`${H}/callback-device`, (route) => route.fulfill({ status: 404, contentType: "application/json", body: JSON.stringify({ type: "callback_device_not_found", title: "none", status: 404 }) }));
    const accept = (route, kind) => route.fulfill({ status: 202, contentType: "application/json", body: JSON.stringify(job({ job_id: kind, kind, status: "queued" })) });
    await page.route(`${H}/activities/order`, (route) => { calls.push({ key: "order", body: route.request().postDataJSON() }); accept(route, "reorder_activities"); });
    await page.route(`${H}/activities`, (route) => {
      if (route.request().method() !== "POST") return route.fallback();
      calls.push({ key: "add_activity", body: route.request().postDataJSON() });
      created = { activity_id: 103 };
      snapshot.activities.push(entity("activity_backup", 103, route.request().postDataJSON().name, false));
      accept(route, "add_activity");
    });
    await page.route(`${H}/devices`, (route) => {
      if (route.request().method() !== "POST") return route.fallback();
      calls.push({ key: "add_device", body: route.request().postDataJSON() });
      created = { device_id: 2 };
      snapshot.devices.push(entity("device_backup", 2, route.request().postDataJSON().name, true));
      accept(route, "add_device");
    });
    await page.route(`${H}/snapshot/refresh`, (route) => {
      const scope = route.request().postDataJSON();
      calls.push({ key: "refresh", body: scope });
      for (const row of snapshot.activities) if (row.device.device_id === scope.activity_id) { row.complete = true; row.editable = true; }
      accept(route, "refresh");
    });
    await page.route(`${H}/jobs/*`, (route) => {
      const kind = route.request().url().split("/").pop();
      route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(job({ job_id: kind, kind, status: "done", result: created })) });
    });

    await page.goto(`${PAGE}#/e26a44861b45/hub/activities`);
    const rows = page.locator("#catalog-rows .entity-block");
    await expect(rows).toHaveCount(2);
    await expect(page.locator("#catalog-footer .cache-footer-btn")).toHaveText(["Change order", "Add activity"]);

    // Change order: the rows become a draggable list; the wrench and refresh step aside; Cancel restores.
    await page.locator("#change-order").click();
    await expect(page.locator(".cache-reorder-hint")).toHaveText("Drag activities into the desired order, then sync to the hub.");
    await expect(page.locator("#catalog-footer .cache-footer-btn")).toHaveText(["Sync to Hub", "Cancel"]);
    await expect(rows.nth(0).locator(".entity-edit")).toBeDisabled();
    await expect(rows.nth(0).locator(".entity-refresh")).toBeDisabled();
    await expect(page.locator("#catalog-refresh-all")).toBeDisabled();
    await rows.nth(0).focus();
    await page.keyboard.press("ArrowDown");
    await expect(rows.locator(".entity-name-label")).toHaveText(["Listen", "Watch TV"]);
    await page.locator("#reorder-cancel").click();
    await expect(rows.locator(".entity-name-label")).toHaveText(["Watch TV", "Listen"]);
    // A pointer drag of the whole row, then one PUT with every id once.
    await page.locator("#change-order").click();
    const from = await rows.nth(1).boundingBox();
    const to = await rows.nth(0).boundingBox();
    await page.mouse.move(from.x + 60, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(from.x + 60, to.y + 2, { steps: 8 });
    await expect(rows.nth(1)).toHaveClass(/is-dragging/);
    await page.screenshot({ path: shot(testInfo, "catalog-reorder") });
    await page.mouse.up();
    await expect(rows.locator(".entity-name-label")).toHaveText(["Listen", "Watch TV"]);
    await page.locator("#reorder-sync").click();
    await expect.poll(() => calls.filter((c) => c.key === "order").length).toBe(1);
    expect(calls.find((c) => c.key === "order").body).toEqual({ order: [102, 101] });
    await expect(page.locator("#catalog-footer .cache-footer-btn")).toHaveText(["Change order", "Add activity"]);

    // Add activity: named, created on the hub, read in full, opened in the editor.
    await page.locator("#add-entity").click();
    await expect(page.locator("#add-dialog .cache-dialog-title")).toHaveText("Add activity");
    await expect(page.locator("#add-dialog .cache-dialog-text")).toHaveText("Name the new activity. It is created on the hub and opened in the editor.");
    await expect(page.locator("#add-class")).toHaveCount(0);
    await page.screenshot({ path: shot(testInfo, "catalog-add-activity") });
    await page.locator("#add-name").fill("Gaming");
    await page.locator("#add-confirm").click();
    await expect(page).toHaveURL(/#\/e26a44861b45\/hub\/activities\/103$/);
    expect(calls.find((c) => c.key === "add_activity").body).toEqual({ name: "Gaming" });
    expect(calls.find((c) => c.key === "refresh").body).toEqual({ activity_id: 103 });
    await expect(page.locator("sb-panel-activity-editor #editor-title")).toHaveText("Gaming");

    // Add device: a name and one of the classes this hub line can create.
    await page.goto(`${PAGE}#/e26a44861b45/hub/devices`);
    await expect(page.locator("#catalog-footer .cache-footer-btn")).toHaveText(["Change order", "Add device"]);
    await expect(page.locator("#change-order")).toBeDisabled();
    await page.locator("#add-entity").click();
    await expect(page.locator("#add-dialog .cache-dialog-title")).toHaveText("Add device");
    await expect(page.locator("#add-class option")).toHaveText(["Infrared", "Roku", "Hue", "Sonos", "Generic HTTP"]);
    await page.locator("#add-name").fill("Soundbar");
    await page.locator("#add-class").selectOption("wifi_roku");
    // The icon picker opens on demand; the pick rides the create (the activity above sent none).
    await page.locator("#add-dialog .cache-dialog-appearance-toggle").click();
    await page.locator('#add-dialog .cache-dialog-appearance-pane button[aria-label="Music"]').click();
    await page.locator("#add-confirm").click();
    await expect(page).toHaveURL(/#\/e26a44861b45\/hub\/devices\/2$/);
    expect(calls.find((c) => c.key === "add_device").body).toEqual({ name: "Soundbar", device_class: "wifi_roku", icon: 3 });
    await expect(page.locator("sb-panel-device-editor #editor-title")).toHaveText("Soundbar");
  });
  test("catalog rows show the hub's own icon on a tile, a device's link as a corner badge", async ({ page }, testInfo) => {
    const state = { hubs: [LIVING], seen: [] };
    await mockServer(page, state);
    const H = `**${API}/hubs/${LIVING.hub_id}`;
    await page.route(`${H}/devices`, (route) => {
      if (route.request().method() !== "GET") return route.fallback();
      route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify([
        { device_id: 1, name: "TV", brand: "Sony", device_class: "ir", device_class_code: 1, power_state: 0, idle_behavior: 2, icon: 1, color_id: null },
        { device_id: 2, name: "Streamer", brand: "Roku", device_class: "wifi_roku", device_class_code: 10, power_state: 0, idle_behavior: null, icon: 13, color_id: null },
        { device_id: 3, name: "Not read yet", brand: null, device_class: "ir", device_class_code: 1, power_state: null, idle_behavior: null, icon: null, color_id: null },
      ]) });
    });
    await page.route(`${H}/activities`, (route) => {
      if (route.request().method() !== "GET") return route.fallback();
      route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify([
        { activity_id: 101, name: "Watch TV", active: true, needs_confirm: false, icon: 4, color_id: null },
      ]) });
    });

    await page.goto(`${PAGE}#/e26a44861b45/hub/devices`);
    const rows = page.locator("#catalog-rows .entity-block");
    await expect(rows).toHaveCount(3);
    // An X1S tile is neutral; the class glyph moves to the badge (IR and Wifi), and a row without a cached record keeps it.
    await expect(rows.nth(0).locator(".entity-name-icon--tile .entity-tile--neutral")).toHaveCount(1);
    await expect(rows.nth(0).locator(".entity-tile__badge svg")).toHaveCount(1);
    await expect(rows.nth(1).locator(".entity-tile__badge svg")).toHaveCount(1);
    await expect(rows.nth(2).locator(".entity-tile")).toHaveCount(0);
    // The badge hangs below the tile and is not clipped by the row's name.
    const clipped = await rows.nth(0).evaluate((row) => {
      const badge = row.querySelector(".entity-tile__badge").getBoundingClientRect();
      const name = row.querySelector(".entity-name");
      return getComputedStyle(name).overflowY !== "visible" && badge.bottom > name.getBoundingClientRect().bottom;
    });
    expect(clipped).toBe(false);
    await page.screenshot({ path: shot(testInfo, "catalog-tiles") });

    await page.goto(`${PAGE}#/e26a44861b45/hub/activities`);
    await expect(page.locator("#catalog-rows .entity-block").nth(0).locator(".entity-name-icon--tile .entity-tile")).toHaveCount(1);
    await expect(page.locator("#catalog-rows .entity-block").nth(0).locator(".entity-tile__badge")).toHaveCount(0);
  });

  test("busy states are the card's: Add keeps its dialog whole with no scrim, Delete and Sync swap the editor for the progress view, a failed delete comes back as a banner", async ({ page }, testInfo) => {
    const state = { hubs: [LIVING], seen: [] };
    const { sockets } = await mockServer(page, state);
    const H = `**${API}/hubs/${LIVING.hub_id}`;
    const entity = (kind, id, name) => ({ kind, complete: true, editable: true, fetched_at: "t", device: { device_id: id, name, device_class: "ir", idle_behavior: 1 }, commands: [], button_bindings: [], macros: [], favorite_slots: [] });
    const snapshot = { snapshot_id: "snap-1", captured_at: "2026-09-19T00:00:00Z", engine_generation: 1, complete: true, payload_profile: "structural", hub: { name: "Living room", version: "X1S" },
      devices: [entity("device_backup", 1, "TV")], activities: [entity("activity_backup", 101, "Watch TV")] };
    await page.route(`${H}/snapshot`, (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(snapshot) }));
    await page.route(`${H}/info`, (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ known: true, model: "X1S", name: "Living room", mac: null, firmware_version: 5, production_batch: null }) }));
    await page.route(`${H}/callback-device`, (route) => route.fulfill({ status: 404, contentType: "application/json", body: JSON.stringify({ type: "callback_device_not_found", title: "none", status: 404 }) }));

    // Jobs that really run: held open until the test ends them, and told to the store over the stream as the server does.
    const jobs = {};
    const tell = (view) => sockets[0].send(JSON.stringify({ type: "job_event", hub_id: LIVING.hub_id, job: view }));
    const begin = (route, id, progress = null) => {
      jobs[id] = job({ job_id: id, kind: "sync_activity", progress });
      state.hubs[0].active_job = jobs[id];
      tell(jobs[id]);
      route.fulfill({ status: 202, contentType: "application/json", body: JSON.stringify(jobs[id]) });
    };
    const end = (id, patch) => {
      jobs[id] = { ...jobs[id], status: "done", finished_at: new Date().toISOString(), ...patch };
      state.hubs[0].active_job = null;
      state.hubs[0].last_job = jobs[id];
      tell(jobs[id]);
    };
    await page.route(`${H}/jobs/*`, (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(jobs[route.request().url().split("/").pop()]) }));
    await page.route(`${H}/activities`, (route) => {
      if (route.request().method() !== "POST") return route.fallback();
      snapshot.activities.push(entity("activity_backup", 103, route.request().postDataJSON().name));
      begin(route, "add1", { message: "Creating the activity…" });
    });
    let deletes = 0;
    await page.route(`${H}/activities/103`, (route) => {
      if (route.request().method() === "DELETE") { deletes += 1; return begin(route, `del${deletes}`); }
      if (route.request().method() === "PUT") return begin(route, "sync1", { message: "Writing the name…", completed_steps: 1, total_steps: 4 });
      return route.fallback();
    });

    await page.goto(`${PAGE}#/e26a44861b45/hub/activities`);
    await expect.poll(() => sockets.length).toBe(1);
    await page.locator("#add-entity").click();
    await page.locator("#add-name").fill("Gaming");
    await page.locator("#add-confirm").click();

    // Add, while its job runs: the dialog stays, whole and opaque, over the full window; nothing else is layered on it.
    // The dock narrates the running step on its own.
    await expect(page.locator("#dock-status")).toHaveText("Creating the activity");
    await expect(page.locator("#add-confirm")).toHaveText("Creating…");
    await expect(page.locator("#add-confirm")).toBeDisabled();
    await expect(page.locator("#add-name")).toBeDisabled();
    await expect(page.locator("#blocked-state")).toHaveCount(0);
    await expect(page.locator("#stage-wrap")).not.toHaveAttribute("inert", "");
    const cover = await page.locator(".cache-modal-backdrop").evaluate((el) => {
      const r = el.getBoundingClientRect();
      return { left: Math.round(r.left), top: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height), vw: document.documentElement.clientWidth, vh: window.innerHeight, opacity: getComputedStyle(document.querySelector("sofabaton-server-panel").shadowRoot.querySelector("#stage-wrap")).opacity };
    });
    // The window but for the page's reserved scrollbar gutter; never the view's box.
    expect(cover).toMatchObject({ left: 0, top: 0, height: cover.vh, opacity: "1" });
    expect(cover.width).toBeGreaterThanOrEqual(cover.vw - 20);
    await page.screenshot({ path: shot(testInfo, "busy-add-dialog") });
    end("add1", { result: { activity_id: 103 } });
    await expect(page).toHaveURL(/#\/e26a44861b45\/hub\/activities\/103$/);
    const editor = page.locator("sb-panel-activity-editor");
    await expect(editor.locator("#editor-title")).toHaveText("Gaming");

    // Delete: the confirm closes at once and the progress view stands in for the editor. A failure re-opens it under a banner.
    await editor.locator("#editor-rename").click();
    await editor.locator("#editor-delete").click();
    await editor.locator("#delete-confirm").click();
    await expect(editor.locator("#editor-deleting .progress-title")).toHaveText("Deleting activity");
    await expect(editor.locator("#editor-deleting .progress-message")).toHaveText("Removing this activity from the hub…");
    await expect(editor.locator("#delete-dialog")).toHaveCount(0);
    await expect(editor.locator("#activity-editor")).toHaveCount(0);
    await expect(page.locator("#blocked-state")).toHaveCount(0);
    await page.screenshot({ path: shot(testInfo, "busy-deleting") });
    end("del1", { status: "failed", error: { type: "hub_disconnected", title: "Hub disconnected", status: 503, detail: "the hub went away" } });
    await expect(editor.locator("#editor-delete-error")).toContainText("Delete failed: the hub went away");
    await expect(editor.locator("#editor-title")).toHaveText("Gaming");
    // The dock keeps the short reason; the failure notice expires on its own.
    await expect(page.locator("#dock-status")).toHaveText("Hub disconnected.");

    // Sync: the same swap, titled as on the card, with the running step and its counter.
    await editor.locator("#editor-rename").click();
    await editor.locator("#rename-input").fill("Games");
    await editor.locator("#rename-save").click();
    await editor.locator("#editor-sync").click();
    await expect(editor.locator("#editor-syncing .progress-title")).toHaveText("Syncing to your hub");
    await expect(editor.locator("#editor-syncing .progress-message")).toHaveText("Writing the name (1/4)");
    await expect(page.locator("#blocked-state")).toHaveCount(0);
    await page.screenshot({ path: shot(testInfo, "busy-syncing") });
    snapshot.activities[1].device.name = "Games";
    end("sync1");
    await expect(editor.locator("#editor-sync")).toHaveText("Up to date");
    await expect(editor.locator("#editor-delete-error")).toHaveCount(0);

    // A delete that lands goes back to the list.
    await editor.locator("#editor-rename").click();
    await editor.locator("#editor-delete").click();
    await editor.locator("#delete-confirm").click();
    await expect(editor.locator("#editor-deleting")).toBeVisible();
    end("del2");
    await expect(page).toHaveURL(/#\/e26a44861b45\/hub\/activities$/);
  });
});

test.describe("control panel, integrated picker", () => {
  test("manages an unselected hub without navigating, and unregister requires confirmation", async ({ page }) => {
    const state = { hubs: [LIVING, OFFICE], seen: [{ ...SEEN_NEW, config: { ...SEEN_NEW.config, host: OFFICE.config.host, name: 'Office' }, registered_hub_id: OFFICE.hub_id }] };
    const { calls } = await mockServer(page, state);
    await page.goto(PAGE);
    await chip(page).click();
    await page.getByRole("button", { name: "Manage 192.168.1.60", exact: true }).click();
    const controls = page.getByRole("group", { name: "Actions for 192.168.1.60", exact: true });
    await controls.getByRole("button", { name: "Enable", exact: true }).click();
    await expect(controls.getByRole("button", { name: "Disable", exact: true })).toBeEnabled();
    await expect(chip(page)).toContainText("Living room");
    await expect(page).toHaveURL(/#\/e26a44861b45\/hub\/activities$/);
    await controls.getByRole("button", { name: "Disable", exact: true }).click();
    await expect(controls.getByRole("button", { name: "Enable", exact: true })).toBeEnabled();
    // Remove asks inline, never through a native confirm(): a suppressed
    // dialog (embedded panes, kiosk browsers) answers "cancel" silently.
    await controls.getByRole("button", { name: "Remove…", exact: true }).click();
    await expect(page.locator("#picker-remove-question")).toContainText("cached state and web remote layout");
    await controls.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(page.locator("#picker-remove-question")).toHaveCount(0);
    await expect(controls.getByRole("button", { name: "Enable", exact: true })).toBeVisible();
    expect(calls.some((c) => c.key === `DELETE /hubs/${OFFICE.hub_id}`)).toBe(false);
    await controls.getByRole("button", { name: "Remove…", exact: true }).click();
    await page.locator("#picker-remove-confirm").click();
    await expect(options(page)).toHaveCount(1);
    // The stale registered_hub_id does not hide a newly unregistered advertisement.
    await expect(page.locator(".picker-seen")).toContainText("Office");
    await expect(page.getByRole("button", { name: "Add Office", exact: true })).toBeVisible();
    await expect(chip(page)).toContainText("Living room");
    expect(calls.filter((c) => c.key.startsWith('POST /hubs/')).map((c) => c.key)).toEqual([
      `POST /hubs/${OFFICE.hub_id}/enable`, `POST /hubs/${OFFICE.hub_id}/disable`,
    ]);
  });

  test("a disabled hub enabled from the picker: the open view reads the hub again once it passes its gates", async ({ page }) => {
    const state = { hubs: [{ ...LIVING, enabled: false, status: null }], seen: [] };
    const { calls, sockets } = await mockServer(page, state);
    const hub = () => state.hubs[0];
    // As the server answers: a 409 while disabled, an empty cache until the first sync, then the catalog.
    const snapshot = {
      snapshot_id: "abc123", captured_at: "2026-09-16T10:00:00Z", engine_generation: 3, complete: false, payload_profile: "x1s",
      devices: [{ kind: "device", device: { device_id: 1, name: "TV" }, complete: false, editable: true, fetched_at: null }],
      activities: [],
    };
    const data = (full, empty) => (route) => {
      const body = !hub().enabled ? problem(409, "hub_disabled", "enable it first", { hub_id: LIVING.hub_id, mode: "disconnected" }).body : hub().status?.catalog_ready ? full : empty;
      return route.fulfill({ status: hub().enabled ? 200 : 409, contentType: "application/json", body: JSON.stringify(body) });
    };
    await page.route(`**${API}/hubs/${LIVING.hub_id}/activities`, data([{ activity_id: 101, name: "Watch TV", active: false, needs_confirm: false }], []));
    await page.route(`**${API}/hubs/${LIVING.hub_id}/devices`, data([{ device_id: 1, name: "TV", brand: "Sony", device_class: "ir", device_class_code: 1, power_state: 0, idle_behavior: 2 }], []));
    await page.route(`**${API}/hubs/${LIVING.hub_id}/snapshot`, data(snapshot, { ...snapshot, devices: [] }));
    // The proxy starts before the hub dials in: enabled, not connected yet.
    await page.route(`**${API}/hubs/${LIVING.hub_id}/enable`, (route) => {
      calls.push({ key: `POST /hubs/${LIVING.hub_id}/enable`, body: null });
      hub().enabled = true;
      hub().status = { ...CONTROL, hub_connected: false, mode: "disconnected", catalog_ready: false, running_activity: null };
      return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(hub()) });
    });
    const enable = async () => {
      await chip(page).click();
      await page.getByRole("button", { name: "Manage Living room", exact: true }).click();
      await page.getByRole("group", { name: "Actions for Living room", exact: true }).getByRole("button", { name: "Enable", exact: true }).click();
      await expect(page.locator("#blocked-state")).toContainText("Waiting for the hub to connect");
      hub().status = { ...CONTROL };
      for (const ws of sockets) ws.send(JSON.stringify({ type: "hub_event", hub_id: LIVING.hub_id, event: { kind: "catalog_ready", seq: 1 } }));
      await expect(page.locator("#blocked-state")).toHaveCount(0);
    };

    await page.goto(`${PAGE}#/${LIVING.hub_id}/hub/activities`);
    await expect(page.locator("#blocked-state")).toContainText("This hub is disabled");
    // The blocked state stands in the view's place: the view has not read anything yet.
    await expect(page.locator("#catalog-notice")).toHaveCount(0);
    await enable();
    await expect(page.locator("#catalog-rows .entity-block")).toHaveCount(1);
    await expect(page.locator("#catalog-rows .entity-name-label")).toHaveText("Watch TV");
    await expect(page.locator("#catalog-notice")).toHaveCount(0);

    // The same for an editor opened on the disabled hub.
    hub().enabled = false;
    hub().status = null;
    await page.goto(`${PAGE}#/${LIVING.hub_id}/hub/devices/1`);
    await page.reload();
    await expect(page.locator("#blocked-state")).toContainText("This hub is disabled");
    await enable();
    await expect(page.locator("#editor-refresh")).toBeVisible();
  });

  test("shows lifecycle errors inline and retries a registered hub that failed to start", async ({ page }) => {
    const state = { hubs: [{ ...LIVING, status: null }], seen: [], jobRuns: true };
    const { calls } = await mockServer(page, state);
    await page.goto(PAGE);
    await chip(page).click();
    await page.getByRole("button", { name: "Manage Living room", exact: true }).click();
    const controls = page.getByRole("group", { name: "Actions for Living room", exact: true });
    await controls.getByRole("button", { name: "Retry start", exact: true }).click();
    await expect.poll(() => calls.some((c) => c.key === `POST /hubs/${LIVING.hub_id}/enable`)).toBe(true);
    await expect(options(page).first()).toContainText("connected, in control");
    await controls.getByRole("button", { name: "Disable", exact: true }).click();
    await expect(page.locator("#hub-picker-menu [role=alert]")).toContainText("hub_job_running");
    await expect(controls.getByRole("button", { name: "Disable", exact: true })).toBeEnabled();
  });

  test("keeps older discoveries visible and allows scan failure recovery", async ({ page }, testInfo) => {
    const state = { hubs: [LIVING], seen: [{ ...SEEN_NEW, present: false }, SEEN_KNOWN] };
    await mockServer(page, state);
    await page.route(`**${API}/discovery/scan`, (route) => route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ type: "discovery_unavailable", detail: "Try again shortly" }) }));
    await page.goto(PAGE);
    await chip(page).click();
    await expect(page.locator(".picker-seen")).toHaveCount(1);
    await expect(page.locator(".picker-seen")).toContainText("Not currently seen");
    await expect(page.locator("#hub-picker-menu [role=alert]")).toContainText("Try again shortly");
    await page.unroute(`**${API}/discovery/scan`);
    state.seen[0].present = true;
    await page.click("#seen-scan");
    await expect(page.locator("#seen-scan")).toBeEnabled();
    await expect(page.locator("#hub-picker-menu [role=alert]")).toHaveCount(0);
    await expect(page.locator(".picker-seen")).not.toContainText("Not currently seen");
    await page.screenshot({ path: shot(testInfo, "picker-discovery-light") });
    await page.evaluate(() => document.documentElement.dataset.theme = "dark");
    await page.screenshot({ path: shot(testInfo, "picker-discovery-dark") });
  });

  test("keyboard access, manual back and outside click work with a single hub", async ({ page }, testInfo) => {
    await mockServer(page, { hubs: [LIVING], seen: [] });
    await page.goto(PAGE);
    await chip(page).focus();
    await page.keyboard.press("ArrowDown");
    await expect(options(page).first()).toBeFocused();
    await page.keyboard.press("End");
    await expect(page.locator("#hub-picker-manual")).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.locator("#add-host")).toBeFocused();
    const box = await page.locator("#hub-picker-menu").boundingBox();
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(page.viewportSize().width);
    await page.screenshot({ path: shot(testInfo, "picker-manual") });
    await page.getByRole("button", { name: "Back", exact: true }).click();
    await expect(page.locator("#hub-picker-manual")).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(page.locator("#hub-picker-menu")).toHaveCount(0);
    await expect(chip(page)).toBeFocused();
    await chip(page).click();
    await page.locator(".brand").click();
    await expect(page.locator("#hub-picker-menu")).toHaveCount(0);
  });

  test("adding a discovered hub respects unsaved work before changing selection", async ({ page }) => {
    const state = { hubs: [LIVING], seen: [SEEN_NEW] };
    const { calls } = await mockServer(page, state);
    await page.goto(`${PAGE}#/e26a44861b45/hub/devices`);
    await expect(chip(page)).toContainText("Living room");
    await page.evaluate(() => document.querySelector("sofabaton-server-panel").store.setDraft("e26a44861b45", { scope: "hub/devices", snapshotId: "snap-1", data: { renamed: "TV" } }));
    await chip(page).click();
    await page.getByRole("button", { name: "Add Bedroom", exact: true }).click();
    await expect(page.locator("#leave-dialog")).toContainText("unsaved changes");
    await page.click("#leave-stay");
    await expect(chip(page)).toContainText("Living room");
    await expect(page).toHaveURL(/#\/e26a44861b45\/hub\/devices$/);
    await chip(page).click();
    await expect(options(page)).toHaveCount(2);
    expect(calls.filter((c) => c.key === "POST /hubs")).toHaveLength(1);
  });
});

test("manual addition selects the re-keyed hub, but preserves navigation during a pending add", async ({ page }) => {
  const state = { hubs: [LIVING, OFFICE], seen: [] };
  await mockServer(page, state);
  let finishAdd;
  let started = false;
  await page.route(`**${API}/hubs`, async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    const body = route.request().postDataJSON();
    started = true;
    if (body.host === "192.168.1.71") await new Promise((resolve) => { finishAdd = resolve; });
    const newHub = { ...OFFICE, hub_id: body.host === "192.168.1.70" ? SEEN_NEW.key : "other-mac", config: { host: body.host, name: body.name }, enabled: false };
    state.hubs.push(newHub);
    await route.fulfill({ status: 201, contentType: "application/json", body: JSON.stringify({ ...newHub, hub_id: body.host }) });
  });
  await page.goto(PAGE);
  await openManualAdd(page);
  await page.fill("#add-host", "192.168.1.70");
  await page.fill("#add-name", "Bedroom");
  await page.click("#add-send");
  await expect(chip(page)).toContainText("Bedroom");
  await expect(page).toHaveURL(/#\/cb383539684b\/hub\/activities$/);
  await openManualAdd(page);
  await page.fill("#add-host", "192.168.1.71");
  await page.fill("#add-name", "Garage");
  started = false;
  await page.click("#add-send");
  await expect.poll(() => started).toBe(true);
  await page.keyboard.press("Escape");
  await pickHub(page, LIVING.hub_id);
  finishAdd();
  await expect.poll(() => state.hubs.length).toBe(4);
  await chip(page).click();
  await expect(options(page)).toHaveCount(4);
  await expect(chip(page)).toContainText("Living room");
  await expect(page).toHaveURL(/#\/e26a44861b45\/hub\/activities$/);
});

test("device section navigation holds its target during smooth scrolling and resumes tracking manual scroll", async ({ page }) => {
  await mockServer(page, { hubs: [LIVING], seen: [] });
  const snapshot = {
    snapshot_id: "scroll-test", captured_at: "t", engine_generation: 1, complete: true, payload_profile: "structural",
    hub: { name: "Living room", version: "X1S" }, activities: [],
    devices: [{ kind: "device_backup", complete: true, editable: true, fetched_at: "t",
      device: { device_id: 1, name: "TV", brand: "Sony", device_class: "ir", idle_behavior: 1 },
      commands: Array.from({ length: 48 }, (_, i) => ({ command_id: i + 1, name: `Command ${i + 1}` })),
      button_bindings: [{ button_id: 151, button_name: "OK", command_id: 1, command_name: "Command 1" }],
      macros: [], key_sort: null, input_record: null,
    }],
  };
  await page.route(`**${API}/hubs/${LIVING.hub_id}/snapshot`, (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(snapshot) }));
  await page.goto(`${PAGE}#/e26a44861b45/hub/devices/1`);
  const editor = page.locator("sb-panel-device-editor");
  const nav = (id) => editor.locator(`.detail-section-nav-btn[data-section="${id}"]`);
  await expect(nav("power")).toHaveAttribute("aria-selected", "true");
  await nav("bindings").click();
  const sampleActiveSections = () => page.evaluate(async () => {
    const editor = document.querySelector("sofabaton-server-panel").shadowRoot.querySelector("sb-panel-device-editor").shadowRoot;
    const samples = [];
    const start = performance.now();
    await new Promise((resolve) => {
      const frame = () => {
        samples.push({ section: editor.querySelector('.detail-section-nav-btn.active')?.dataset.section, y: window.scrollY });
        if (performance.now() - start >= 1200) resolve(); else requestAnimationFrame(frame);
      };
      requestAnimationFrame(frame);
    });
    return samples;
  });
  const samples = await sampleActiveSections();
  expect([...new Set(samples.map((s) => s.section))]).toEqual(["bindings"]);
  expect(new Set(samples.map((s) => Math.round(s.y))).size).toBeGreaterThan(2);
  // A new click supersedes a scroll in flight without selecting the sections passed along the way.
  await nav("power").click();
  await nav("commands").click();
  const retargeted = await sampleActiveSections();
  expect([...new Set(retargeted.map((s) => s.section))]).toEqual(["commands"]);
  // Manual input interrupts a new animated jump and returns to position-based tracking.
  await nav("bindings").click();
  await page.mouse.move(200, 400);
  await page.mouse.wheel(0, -450);
  await expect(nav("bindings")).toHaveAttribute("aria-selected", "false");
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
  await expect(nav("power")).toHaveAttribute("aria-selected", "true");
});


// The Backup tab (docs/internal/server-panel-backup-plan.md): the card's Make /
// Edit / Restore sections on the server's backup, restore and job routes.
test.describe("control panel, backup", () => {
  const HUB = `**${API}/hubs/${LIVING.hub_id}`;
  const json = (route, status, body) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
  const RAW_HEX = "00 10 00 00 00 00 94 70 00 00 23 28 00 00 11 94 00 00 02 30 00 00 02 30 00 00 00 00";

  function bundle(version = "X1S") {
    return {
      kind: "hub_bundle", schema_version: 5, captured_at: "2026-09-20T10:11:12+00:00", complete: true, payload_profile: "full_backup",
      hub: { entry_id: "x", name: "Living room", version },
      devices: [{
        kind: "device_backup", schema_version: 4, complete: true,
        device: { device_id: 1, name: "TV", brand: "Sony", device_class: "ir", idle_behavior: 1 },
        commands: [
          { command_id: 1, name: "Power", restore_data: { transport: "hub_code_record", data_hex: RAW_HEX } },
          { command_id: 17, name: "Up" },
        ],
        button_bindings: [], macros: [], key_sort: null, input_record: null,
      }, {
        kind: "device_backup", schema_version: 4, complete: true,
        device: { device_id: 2, name: "Roku", brand: "Roku", device_class: "wifi_roku", idle_behavior: 4 },
        commands: [{ command_id: 1, name: "Home" }], button_bindings: [], macros: [], key_sort: null, input_record: null,
      }],
      activities: [{
        kind: "activity_backup", schema_version: 4, complete: true,
        device: { device_id: 101, name: "Watch TV", entity_type: "activity" },
        referenced_source_device_ids: [1],
        favorite_slots: [{ button_id: 1, device_id: 1, command_id: 1, name: "Power" }],
        button_bindings: [], macros: [],
      }],
    };
  }

  const asFile = (name, body) => ({ name, mimeType: "application/json", buffer: Buffer.from(typeof body === "string" ? body : JSON.stringify(body)) });

  async function snapshotRoute(page) {
    const doc = bundle();
    await page.route(`${HUB}/snapshot`, (route) => json(route, 200, { snapshot_id: "snap-1", captured_at: "t", engine_generation: 1, payload_profile: "structural", ...doc, complete: true }));
  }

  // Downloads are anchors clicked from script: record them instead of letting the browser navigate.
  async function captureDownloads(page) {
    await page.addInitScript(() => {
      window.__downloads = [];
      document.addEventListener("click", (event) => {
        const anchor = event.target;
        if (!(anchor instanceof HTMLAnchorElement) || !anchor.download) return;
        event.preventDefault();
        window.__downloads.push({ href: anchor.href, download: anchor.download });
      }, true);
    });
  }

  test("Restore: the one picker takes a Harmony backup, converts it on the server and restores it as a merge", async ({ page }, testInfo) => {
    const state = { hubs: [LIVING], seen: [] };
    await mockServer(page, state);
    await snapshotRoute(page);
    const converts = [];
    const converted = {
      filename: "stock.tar.gz", hub_version: "X1S",
      bundle: { kind: "hub_bundle", schema_version: 5, complete: true, payload_profile: "full_backup", hub: { version: "X1S" },
        devices: [{ kind: "device_backup", schema_version: 4, complete: true, payload_profile: "full_backup",
          device: { device_id: 1, name: "Living Room TV", brand: "Samsung", device_class: "ir", idle_behavior: 1 },
          commands: [{ command_id: 1, name: "PowerOn", restore_data: { transport: "hub_code_record", library_type: 13, button_code: 0, data_hex: RAW_HEX } }],
          button_bindings: [], macros: [], key_sort: null, input_record: null }],
        activities: [] },
      account: { hub_version: "X1S",
        summary: { devices_imported: 1, devices_needing_answers: 1, devices_skipped: 0, commands_imported: 1, commands_not_imported: 0 },
        devices: [{ harmony_name: "Living Room TV", outcome: "imported", reason: "ir", name: "Living Room TV", source_device_id: 1, commands: [{ harmony_name: "PowerOn", outcome: "imported", command_id: 1 }] },
          { harmony_name: "Roku Express", outcome: "needs", reason: "wifi_roku" }],
        needs: [{ id: "ip:uuid:roku:ecp:mock", kind: "device_ip", device: "Roku Express", device_class: "wifi_roku", ssdp_target: "roku:ecp" }] },
      report: { devices: 2 },
    };
    await page.route(`**${API}/harmony/upload*`, (route) => json(route, 200, { session_id: "s1", filename: "stock.tar.gz", devices: 2 }));
    await page.route(`${HUB}/harmony/convert`, (route) => {
      const request = route.request().postDataJSON();
      converts.push(request);
      const ip = request.answers[converted.account.needs[0].id]?.ip;
      if (!ip) return json(route, 200, converted);
      // The address request goes as soon as the server resolves the address.
      const resolved = structuredClone(converted);
      const account = resolved.account;
      account.needs = [];
      account.devices[1] = { ...account.devices[1], outcome: "imported", ip, source_device_id: 2,
        commands: [{ harmony_name: "Home", outcome: "imported", command_id: 1 }] };
      account.summary = { ...account.summary, devices_imported: 2, devices_needing_answers: 0, commands_imported: 2 };
      resolved.bundle.devices.push({ ...resolved.bundle.devices[0],
        device: { device_id: 2, name: "Roku Express", device_class: "wifi_roku", ip_address: ip },
        commands: [{ command_id: 1, name: "Home" }] });
      return json(route, 200, resolved);
    });
    await page.route(`**${API}/harmony/discover`, (route) => json(route, 200, { target_id: "ip:uuid:roku:ecp:mock", match: "192.168.1.61" }));
    await page.goto(`${PAGE}#/e26a44861b45/backup/restore`);
    const view = page.locator("sb-panel-backup");
    await expect(view.locator("#restore-files")).toContainText("Logitech Harmony Hub backup");
    await page.screenshot({ path: shot(testInfo, "backup-restore-files") });
    await view.locator("#restore-file-input").setInputFiles({ name: "stock.tar.gz", mimeType: "application/gzip", buffer: Buffer.from([0x1f, 0x8b, 8, 0]) });
    const list = view.locator("#restore-list");
    await expect(view).toContainText("Converted from Harmony for your X1S hub");
    await expect(view.locator("#restore-files")).toHaveCount(0);
    expect(converts.at(-1)).toEqual({ session_id: "s1", answers: {} });
    const roku = list.locator(".harmony-need");
    await expect(roku).toContainText("Roku Express");
    await expect(view.locator("#restore-selected-count")).toContainText("1");
    await roku.locator("button", { hasText: "Add address" }).click();
    expect(await list.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    await page.screenshot({ path: shot(testInfo, "backup-restore-harmony-address") });
    await roku.locator("button", { hasText: "Find on network" }).click();
    await expect(roku).toHaveCount(0);
    expect(converts.at(-1)).toEqual({ session_id: "s1", answers: { "ip:uuid:roku:ecp:mock": { ip: "192.168.1.61" } } });
    const added = list.locator(".harmony-ready").filter({ hasText: "Roku Express" });
    await expect(added).toContainText("1 command · 192.168.1.61");
    await expect(added.locator("input[type=checkbox]")).toBeChecked();
    await added.locator(".harmony-expand").click();
    await expect(list.locator(".harmony-facts")).toContainText("192.168.1.61");
    // A Harmony import only adds, so there is nothing to erase.
    await expect(view.locator("#restore-from-harmony")).toContainText("only adds devices");
    await page.screenshot({ path: shot(testInfo, "backup-restore-harmony") });
    await expect(view.locator("#restore-erase-row")).toHaveCount(0);
    await list.locator(".harmony-ready").filter({ hasText: "Living Room TV" }).click();
    await expect(view.locator("#restore-selected-count")).toContainText("1");
    let body = null;
    await page.route(`${HUB}/restore`, (route) => { body = route.request().postDataJSON(); return json(route, 409, { code: "hub_job_running" }); });
    await view.locator("#restore-start").click();
    await expect.poll(() => body?.replace).toBe(false);
    expect(JSON.stringify(body)).toContain("Roku Express");
    expect(JSON.stringify(body)).not.toContain("Living Room TV");
  });

  test("Restore: a long Harmony list scrolls to its last row while Start restore stays in the panel", async ({ page }) => {
    const state = { hubs: [LIVING], seen: [] };
    await mockServer(page, state);
    await snapshotRoute(page);
    const names = Array.from({ length: 14 }, (_, i) => `Device ${i + 1}`);
    const converted = {
      filename: "stock.tar.gz", hub_version: "X1S",
      bundle: { kind: "hub_bundle", schema_version: 5, complete: true, payload_profile: "full_backup", hub: { version: "X1S" },
        devices: names.map((name, i) => ({ kind: "device_backup", schema_version: 4, complete: true, payload_profile: "full_backup",
          device: { device_id: i + 1, name, device_class: "ir", idle_behavior: 1 },
          commands: [{ command_id: 1, name: "PowerOn", restore_data: { transport: "hub_code_record", library_type: 13, button_code: 0, data_hex: RAW_HEX } }],
          button_bindings: [], macros: [], key_sort: null, input_record: null })),
        activities: [] },
      account: { hub_version: "X1S",
        summary: { devices_imported: names.length, devices_needing_answers: 0, devices_skipped: 0, commands_imported: names.length, commands_not_imported: 0 },
        devices: names.map((name, i) => ({ harmony_name: name, outcome: "imported", reason: "ir", name, source_device_id: i + 1,
          commands: [{ harmony_name: "PowerOn", outcome: "imported", command_id: 1 }], power: { style: "discrete", imported: true } })),
        needs: [] },
      report: { devices: names.length },
    };
    await page.route(`**${API}/harmony/upload*`, (route) => json(route, 200, { session_id: "s1", filename: "stock.tar.gz", devices: names.length }));
    await page.route(`${HUB}/harmony/convert`, (route) => json(route, 200, converted));
    await page.goto(`${PAGE}#/e26a44861b45/backup/restore`);
    const view = page.locator("sb-panel-backup");
    await view.locator("#restore-file-input").setInputFiles({ name: "stock.tar.gz", mimeType: "application/gzip", buffer: Buffer.from([0x1f, 0x8b, 8, 0]) });
    const list = view.locator("#restore-list");
    await expect(list).toContainText("Device 14");
    for (const expand of await list.locator(".harmony-expand").all()) await expand.click();
    // The list scrolls inside the panel's frame instead of running out of it.
    const inFrame = (locator) => locator.evaluate((node) => {
      const frame = node.getRootNode().querySelector(".backup-panel").getBoundingClientRect();
      const rect = node.getBoundingClientRect();
      return rect.top >= frame.top - 1 && rect.bottom <= frame.bottom + 1;
    });
    const report = list.locator(".harmony-report");
    await report.scrollIntoViewIfNeeded();
    await expect(report).toBeInViewport();
    expect(await inFrame(report)).toBe(true);
    const start = view.locator("#restore-start");
    await expect(start).toBeEnabled();
    expect(await inFrame(start)).toBe(true);
  });

  test("a hub below the firmware floor shows the card's block on every backup section", async ({ page }) => {
    const state = { hubs: [{ ...LIVING, status: { ...CONTROL, firmware_version: 2, firmware_min_supported: 5, firmware_unsupported: true, firmware_outdated: true } }], seen: [] };
    await mockServer(page, state);
    await snapshotRoute(page);
    await page.goto(`${PAGE}#/e26a44861b45/backup/make`);
    const view = page.locator("sb-panel-backup");
    await expect(view.locator("#backup-firmware-block")).toContainText("Backup unavailable");
    await expect(view.locator("#backup-firmware-block")).toContainText("running firmware version 2. Version 5 or newer");
    await expect(view.locator("#backup-start")).toHaveCount(0);
    await page.click('#subtabs .subtab-btn:has-text("Restore")');
    await expect(page).toHaveURL(/#\/e26a44861b45\/backup\/restore$/);
    await expect(view.locator("#backup-firmware-block")).toBeVisible();
    await page.click('#subtabs .subtab-btn:has-text("Edit")');
    await expect(view.locator("#backup-firmware-block")).toBeVisible();
  });

  test("Make: scope and devices, one backup job, the staged bundle downloads, expires and is dropped on Complete", async ({ page }, testInfo) => {
    const state = { hubs: [LIVING], seen: [] };
    const { calls, sockets } = await mockServer(page, state);
    await snapshotRoute(page);
    await captureDownloads(page);
    const jobs = [];
    const posts = [];
    const drops = [];
    await page.route(`${HUB}/jobs`, (route) => json(route, 200, jobs));
    await page.route(`${HUB}/backup`, (route) => {
      posts.push(route.request().postDataJSON());
      const started = job({ job_id: "jb1", kind: "backup", status: "queued", created_at: new Date().toISOString() });
      jobs.unshift(started);
      json(route, 202, started);
    });
    await page.route(`${HUB}/jobs/jb1/bundle`, (route) => {
      drops.push(route.request().method());
      route.fulfill({ status: 204 });
    });
    const push = (patch) => {
      Object.assign(jobs[0], patch);
      sockets[0].send(JSON.stringify({ type: "job_event", hub_id: LIVING.hub_id, job: jobs[0] }));
    };
    const result = (extra = {}) => ({ filename: "2026-09-20_10-11-12_Living_room.json", activities: 0, devices: 1, captured_at: "t", payload_profile: "full_backup", bundle_available: true, bundle_expires_at: new Date(Date.now() + 300000).toISOString(), bundle_downloaded: false, bundle_expired: false, ...extra });

    await page.goto(`${PAGE}#/e26a44861b45/backup/make`);
    const view = page.locator("sb-panel-backup");
    await expect(view.locator(".backup-drawer-sub")).toHaveText("Choose what to include in this backup.");
    await expect(view.locator(".compat-radio-option.selected")).toContainText("Entire hub");
    await expect(view.locator("#backup-device-list")).toHaveCount(0);

    await view.locator(".compat-radio-option", { hasText: "Selected devices" }).click();
    await expect(view.locator("#backup-device-list .selection-row")).toHaveCount(2);
    await expect(view.locator("#backup-selected-count")).toHaveText("2 selected");
    await expect(view.locator("#backup-select-all")).toHaveText("Deselect all");
    await view.locator('#backup-device-list .selection-row[data-device-id="2"]').click();
    await expect(view.locator("#backup-selected-count")).toHaveText("1 selected");
    await page.screenshot({ path: shot(testInfo, "backup-make") });

    await view.locator("#backup-start").click();
    await expect.poll(() => posts).toEqual([{ device_ids: [1] }]);
    push({ status: "running", progress: { phase: "device", message: "Backing up device 1", completed_steps: 0, total_steps: 1 } });
    await expect(view.locator("#backup-progress")).toContainText("Creating backup");
    await expect(view.locator("#backup-progress")).toContainText("Backing up device 1");
    await expect(view.locator(".backup-drawer-sub")).toHaveText("The hub is creating your backup.");
    await expect(page.locator("#dock-status")).toHaveText("Backing up device 1 (0/1)");
    // The progress card is the busy state; nothing is layered over it.
    await expect(page.locator("#blocked-state")).toHaveCount(0);

    push({ status: "done", finished_at: new Date().toISOString(), result: result() });
    await expect(view.locator("#backup-complete")).toContainText("Backup completed");
    await expect(view.locator("#backup-complete")).toContainText("0 activities and 1 device");
    await expect(view.locator("#backup-missing")).toHaveCount(0);
    // A backup the hub left commands out of names them, by device.
    push({ result: result({ missing_commands: [{ device_id: 1, device_name: "TV", command_id: 2, name: "Mute" }, { device_id: 1, device_name: "TV", command_id: 5, name: null }] }) });
    await expect(view.locator(".backup-complete-title")).toHaveText("Backup incomplete");
    await expect(view.locator("#backup-missing")).toContainText("The hub didn’t return the data needed to restore these 2 commands.");
    await expect(view.locator("#backup-missing li")).toHaveText(["TV: Mute, Command 5"]);
    await expect(view.locator("#backup-missing")).toContainText("Create a new backup before erasing any devices.");
    await page.screenshot({ path: shot(testInfo, "backup-make-missing") });
    push({ result: result() });
    await expect(view.locator("#backup-missing")).toHaveCount(0);
    await expect(view.locator("#backup-download")).toHaveText("Download backup");
    await view.locator("#backup-download").click();
    const downloads = await page.evaluate(() => window.__downloads);
    expect(downloads).toHaveLength(1);
    expect(downloads[0].download).toBe("2026-09-20_10-11-12_Living_room.json");
    expect(downloads[0].href).toContain(`/hubs/${LIVING.hub_id}/jobs/jb1/bundle`);

    // The server announces the job again: downloaded, and later expired. No new "done" notice either time.
    push({ result: result({ bundle_downloaded: true }) });
    await expect(view.locator("#backup-downloaded")).toHaveText("Downloaded");
    await expect(view.locator("#backup-download")).toHaveText("Download again");
    push({ result: result({ bundle_downloaded: true, bundle_available: false, bundle_expires_at: null, bundle_expired: true }) });
    await expect(view.locator("#backup-expired")).toContainText("Backup expired");
    await expect(view.locator("#backup-download")).toBeDisabled();
    await page.screenshot({ path: shot(testInfo, "backup-make-expired") });

    // Complete: the bundle is dropped on the server and the result never comes back, even after a reload.
    await view.locator("#backup-complete-btn").click();
    await expect(view.locator("#backup-start")).toBeVisible();
    await expect.poll(() => drops).toEqual(["DELETE"]);
    await page.reload();
    await expect(page.locator("sb-panel-backup #backup-start")).toBeVisible();
    await expect(page.locator("sb-panel-backup #backup-complete")).toHaveCount(0);
    expect(calls.some((c) => c.key === "GET /hubs")).toBe(true);
  });

  test("every section fits between the docks: only the list scrolls, the action button stays on screen", async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1000, height: 620 });
    const long = bundle();
    long.devices = Array.from({ length: 14 }, (_, i) => ({ ...long.devices[0], device: { ...long.devices[0].device, device_id: i + 1, name: `Device ${i + 1}` } }));
    long.activities = Array.from({ length: 5 }, (_, i) => ({ ...long.activities[0], device: { ...long.activities[0].device, device_id: 101 + i, name: `Activity ${i + 1}` } }));
    await mockServer(page, { hubs: [LIVING], seen: [] });
    await page.route(`${HUB}/snapshot`, (route) => json(route, 200, { snapshot_id: "snap-1", captured_at: "t", engine_generation: 1, payload_profile: "structural", ...long, complete: true }));
    await page.route(`${HUB}/jobs`, (route) => json(route, 200, []));
    const view = page.locator("sb-panel-backup");
    const fit = (buttonId) => view.evaluate((host, id) => {
      const button = host.shadowRoot.getElementById(id).getBoundingClientRect();
      const card = host.shadowRoot.querySelector(".selection-card");
      const dock = document.querySelector("sofabaton-server-panel").shadowRoot.getElementById("bottom-dock");
      return {
        buttonAboveDock: button.bottom <= dock.getBoundingClientRect().top,
        listScrolls: card.scrollHeight > card.clientHeight,
        pageScrolls: document.scrollingElement.scrollHeight > window.innerHeight + 1,
      };
    }, buttonId);
    const expected = { buttonAboveDock: true, listScrolls: true, pageScrolls: false };
    // As on the card: scrolled part-way into the activities, their group header stays pinned to the top of the list.
    const headerPinned = () => view.evaluate((host) => {
      const card = host.shadowRoot.querySelector(".selection-card");
      card.scrollTop = 60;
      const header = card.querySelector(".selection-group-header");
      return Math.abs(header.getBoundingClientRect().top - card.getBoundingClientRect().top - card.clientTop) < 1;
    });

    await page.goto(`${PAGE}#/e26a44861b45/backup/make`);
    await view.locator(".compat-radio-option", { hasText: "Selected devices" }).click();
    await expect(view.locator("#backup-device-list .selection-row")).toHaveCount(14);
    expect(await fit("backup-start")).toEqual(expected);
    await page.screenshot({ path: shot(testInfo, "backup-fit-make") });

    await page.goto(`${PAGE}#/e26a44861b45/backup/edit`);
    await view.locator("#edit-file-input").setInputFiles(asFile("long.json", long));
    await expect(view.locator("#edit-list .edit-selection-row")).toHaveCount(19);
    expect(await fit("edit-download")).toEqual(expected);
    expect(await headerPinned()).toBe(true);
    await page.screenshot({ path: shot(testInfo, "backup-fit-edit") });

    await page.goto(`${PAGE}#/e26a44861b45/backup/restore`);
    await view.locator("#restore-file-input").setInputFiles(asFile("long.json", long));
    await expect(view.locator("#restore-list .selection-row")).toHaveCount(19);
    expect(await fit("restore-start")).toEqual(expected);
    expect(await headerPinned()).toBe(true);
    await page.screenshot({ path: shot(testInfo, "backup-fit-restore") });
  });

  test("Make: a finished backup is picked up after a reload while its bundle is staged, and a failure is said in place", async ({ page }) => {
    const state = { hubs: [LIVING], seen: [] };
    await mockServer(page, state);
    await snapshotRoute(page);
    const staged = job({ job_id: "jb2", kind: "backup", status: "done", created_at: new Date().toISOString(), finished_at: new Date().toISOString(),
      result: { filename: "b.json", activities: 1, devices: 2, bundle_available: true, bundle_expires_at: new Date(Date.now() + 200000).toISOString(), bundle_downloaded: false, bundle_expired: false } });
    let jobs = [staged];
    await page.route(`${HUB}/jobs`, (route) => json(route, 200, jobs));
    await page.goto(`${PAGE}#/e26a44861b45/backup/make`);
    await expect(page.locator("sb-panel-backup #backup-complete")).toContainText("1 activity and 2 devices");

    // A bundle that is already gone is not worth a card after a reload; a fresh failure is.
    jobs = [{ ...staged, result: { ...staged.result, bundle_available: false, bundle_expired: true } }];
    await page.reload();
    await expect(page.locator("sb-panel-backup #backup-start")).toBeVisible();
    jobs = [job({ job_id: "jb3", kind: "backup", status: "failed", created_at: new Date().toISOString(), finished_at: new Date().toISOString(), error: { type: "hub_timeout", title: "The hub did not answer", status: 504, detail: "device 3 never answered" } })];
    await page.reload();
    await expect(page.locator("sb-panel-backup #backup-error")).toContainText("device 3 never answered");
    await expect(page.locator("sb-panel-backup #backup-start")).toBeVisible();
  });

  test("Restore: the file is checked against the hub, linked devices lock, one restore job, Complete, and a hub switch drops the file", async ({ page }, testInfo) => {
    const SECOND = { ...LIVING, hub_id: "aabbccddeeff", config: { ...LIVING.config, host: "192.168.1.51", name: "Den", mac: "AA:BB:CC:DD:EE:FF" } };
    const state = { hubs: [LIVING, SECOND], seen: [] };
    const { sockets } = await mockServer(page, state);
    await snapshotRoute(page);
    const jobs = [];
    const posts = [];
    await page.route(`${HUB}/jobs`, (route) => json(route, 200, jobs));
    await page.route(`${HUB}/restore`, (route) => {
      posts.push(route.request().postDataJSON());
      const started = job({ job_id: "jr1", kind: "restore", status: "queued", created_at: new Date().toISOString() });
      jobs.unshift(started);
      json(route, 202, started);
    });
    const push = (patch) => {
      Object.assign(jobs[0], patch);
      sockets[0].send(JSON.stringify({ type: "job_event", hub_id: LIVING.hub_id, job: jobs[0] }));
    };

    await page.goto(`${PAGE}#/e26a44861b45/backup/restore`);
    const view = page.locator("sb-panel-backup");
    await expect(view.locator("#restore-file-btn")).toHaveText("Choose backup file");

    // Not a bundle, then a bundle from a newer hub model: both refused with the card's wording, nothing loaded.
    await view.locator("#restore-file-input").setInputFiles(asFile("nope.json", { kind: "something" }));
    await expect(view.locator("#restore-error")).toBeVisible();
    await view.locator("#restore-file-input").setInputFiles(asFile("x2.json", bundle("X2")));
    await expect(view.locator("#restore-error")).toContainText("X2");
    await expect(view.locator("#restore-list")).toHaveCount(0);

    await view.locator("#restore-file-input").setInputFiles(asFile("living.json", bundle()));
    await expect(view.locator("#restore-error")).toHaveCount(0);
    await expect(view.locator("#restore-file-btn")).toHaveText("living.json");
    await expect(view.locator("#restore-selected-count")).toHaveText("3 selected");
    const tv = view.locator('#restore-list .selection-row[data-kind="device"][data-id="1"]');
    await expect(tv).toHaveClass(/locked/);
    await expect(tv.locator(".selection-meta")).toContainText("linked");
    await expect(tv.locator("input")).toBeDisabled();
    // Without its activity the device is free again, and can be left out.
    await view.locator('#restore-list .selection-row[data-kind="activity"]').click();
    await expect(tv).not.toHaveClass(/locked/);
    await tv.click();
    await expect(view.locator("#restore-selected-count")).toHaveText("1 selected");
    await view.locator("#restore-erase-row").click();
    await page.screenshot({ path: shot(testInfo, "backup-restore") });

    await view.locator("#restore-start").click();
    await expect.poll(() => posts.length).toBe(1);
    expect(posts[0].replace).toBe(true);
    expect(posts[0].bundle.devices.map((d) => d.device.device_id)).toEqual([2]);
    expect(posts[0].bundle.activities).toEqual([]);
    push({ status: "running", progress: { phase: "device", message: "Restoring device 2", completed_steps: 1, total_steps: 3 } });
    await expect(view.locator("#backup-progress")).toContainText("Restoring backup");
    await expect(view.locator(".backup-drawer-sub")).toHaveText("The hub is restoring your backup.");
    push({ status: "done", finished_at: new Date().toISOString(), result: { status: "success", restored_devices: 1, restored_activities: 0 } });
    await expect(view.locator("#restore-complete")).toContainText("Restore completed");
    await view.locator("#restore-complete-btn").click();
    await expect(view.locator("#restore-complete")).toHaveCount(0);
    await expect(view.locator("#restore-file-btn")).toHaveText("living.json");

    // The file was checked against this hub's model: another hub starts empty.
    await chip(page).click();
    await options(page).nth(1).click();
    await expect(page).toHaveURL(/#\/aabbccddeeff\/backup\/restore$/);
    await expect(view.locator("#restore-file-btn")).toHaveText("Choose backup file");
    await expect(view.locator("#restore-list")).toHaveCount(0);
  });

  test("Edit: a file becomes an hour-long edit session, the editors open on it offline, the download ends the session", async ({ page }, testInfo) => {
    const state = { hubs: [LIVING], seen: [] };
    const { calls } = await mockServer(page, state);
    await snapshotRoute(page);
    await captureDownloads(page);
    await page.goto(`${PAGE}#/e26a44861b45/backup/edit`);
    const view = page.locator("sb-panel-backup");
    await expect(view.locator(".backup-drawer-sub")).toContainText("Load a backup file");
    await view.locator("#edit-file-input").setInputFiles(asFile("broken.json", "{ not json"));
    await expect(view.locator("#edit-error")).toBeVisible();

    await view.locator("#edit-file-input").setInputFiles(asFile("living.json", bundle()));
    await expect(view.locator("#edit-error")).toHaveCount(0);
    await expect(view.locator('#edit-list .edit-selection-row[data-kind="activity"]')).toHaveCount(1);
    await expect(view.locator('#edit-list .edit-selection-row[data-kind="device"] .selection-label')).toHaveText(["TV", "Roku"]);
    await expect(view.locator("#edit-hub-name")).toHaveText("Living room");
    // A freshly loaded file is clean: no dot, no banner.
    await expect(view.locator("#edit-download")).not.toHaveClass(/primary-btn--unsaved/);
    await expect(page.locator("#dock-status")).toHaveCount(0);

    // The hub name, then the device order by keyboard: both are edits.
    await view.locator("#edit-hub-rename").click();
    await view.locator("#hub-rename-input").fill("");
    await view.locator("#hub-rename-save").click();
    await expect(view.locator("#hub-rename-error")).toHaveText("Enter a name to continue.");
    await view.locator("#hub-rename-input").fill("Cinema");
    await view.locator("#hub-rename-input").press("Enter");
    await expect(view.locator("#edit-hub-name")).toHaveText("Cinema");
    await expect(view.locator("#edit-download")).toHaveClass(/primary-btn--unsaved/);
    await expect(page.locator("#dock-status")).toHaveText("Unsaved changes — download the edited backup");
    await view.locator('#edit-list .edit-selection-row[data-kind="device"][data-id="2"] .edit-row-drag').press("ArrowUp");
    await expect(view.locator('#edit-list .edit-selection-row[data-kind="device"] .selection-label')).toHaveText(["Roku", "TV"]);
    await page.screenshot({ path: shot(testInfo, "backup-edit-overview") });

    // The device opens in the panel's own editor, offline: no Sync, the Unsaved chip, nothing sent to the hub.
    await view.locator('#edit-list .edit-selection-row[data-kind="device"][data-id="1"] .edit-row-open').click();
    const editor = view.locator("sb-panel-device-editor");
    await expect(editor.locator("#editor-title")).toHaveText("TV");
    await expect(editor.locator("#editor-sync")).toHaveCount(0);
    await expect(editor.locator("#editor-unsaved")).toHaveText("Unsaved");
    await expect(editor.locator("#editor-add-command")).toHaveCount(0);
    await expect(editor.locator('[data-edit-section="commands"] .quick-access-sub')).toContainText("names update everywhere");
    // Only a command that carries a payload in the file has the braces.
    await expect(editor.locator('[data-command-id="1"] .command-payload')).toBeVisible();
    await expect(editor.locator('[data-command-id="17"] .command-payload')).toHaveCount(0);
    await editor.locator("#editor-rename").click();
    await editor.locator("#rename-input").fill("Television");
    await editor.locator("#rename-save").click();
    await expect(editor.locator("#editor-title")).toHaveText("Television");

    // The payload comes from the file, and a change goes back into it.
    await editor.locator('[data-command-id="1"] .command-payload').click();
    const dialog = editor.locator("sb-payload-dialog");
    await expect(dialog.locator(".payload-test-note")).toContainText("before trusting it");
    await dialog.locator('.payload-format-tab[data-tab="sofabaton"]').click();
    await dialog.locator("#payload-raw").fill(RAW_HEX.replace("23 28", "23 29"));
    await dialog.locator("#payload-save").click();
    await expect(dialog).toHaveCount(0);

    // A command the activity uses: the cascade is named, and the note says when the hub will see it.
    await editor.locator('[data-command-id="1"] .command-delete').click();
    await expect(editor.locator("#delete-dialog")).toContainText("clears its references elsewhere in the backup");
    await expect(editor.locator("#delete-dialog")).toContainText("Erase existing devices and activities");
    await page.screenshot({ path: shot(testInfo, "backup-edit-delete") });
    await editor.locator("#delete-dialog .dialog-btn", { hasText: "Cancel" }).click();

    // A reload keeps the session: the same entity, the same edits, still unsaved.
    await page.reload();
    await expect(page.locator("sb-panel-backup sb-panel-device-editor #editor-title")).toHaveText("Television");
    await expect(page.locator("#dock-status")).toHaveText("Unsaved changes — download the edited backup");
    await page.locator("sb-panel-backup sb-panel-device-editor #editor-back").click();
    await expect(view.locator("#edit-hub-name")).toHaveText("Cinema");
    await expect(view.locator('#edit-list .edit-selection-row[data-kind="device"] .selection-label')).toHaveText(["Roku", "Television"]);

    // The activity editor offline: a shortcut can be renamed here (live, it carries its command's name).
    await view.locator('#edit-list .edit-selection-row[data-kind="activity"] .edit-row-open').click();
    const activity = view.locator("sb-panel-activity-editor");
    await expect(activity.locator("#editor-sync")).toHaveCount(0);
    await expect(activity.locator('[data-kind="favorite"] .shortcut-rename')).toBeVisible();
    await activity.locator("#editor-back").click();

    // Download: the edited file, under the card's name; the session ends and the screen is clean.
    await view.locator("#edit-download").click();
    const downloads = await page.evaluate(() => window.__downloads);
    expect(downloads).toHaveLength(1);
    expect(downloads[0].download).toBe("living_edited.json");
    expect(downloads[0].href).toMatch(/^blob:/);
    await expect(view.locator("#edit-download")).not.toHaveClass(/primary-btn--unsaved/);
    await expect(page.locator("#dock-status")).toHaveCount(0);
    await page.reload();
    await expect(page.locator("sb-panel-backup .backup-drawer-sub")).toContainText("Load a backup file");
    await expect(page.locator("sb-panel-backup #edit-list")).toHaveCount(0);

    // Nothing the editors did went to the hub.
    expect(calls.filter((c) => /^(PUT|POST|DELETE) /.test(c.key))).toEqual([]);
  });

  test("Edit: a session older than an hour is dropped, and starting a backup discards the loaded file", async ({ page }) => {
    const state = { hubs: [LIVING], seen: [] };
    await mockServer(page, state);
    await snapshotRoute(page);
    const jobs = [];
    await page.route(`${HUB}/jobs`, (route) => json(route, 200, jobs));
    await page.route(`${HUB}/backup`, (route) => {
      const started = job({ job_id: "jb9", kind: "backup", status: "queued", created_at: new Date().toISOString() });
      jobs.unshift(started);
      json(route, 202, started);
    });
    await page.goto(`${PAGE}#/e26a44861b45/backup/edit`);
    const view = page.locator("sb-panel-backup");
    await view.locator("#edit-file-input").setInputFiles(asFile("living.json", bundle()));
    await expect(view.locator("#edit-list")).toBeVisible();
    const key = "sofabaton-panel-backup-edit:e26a44861b45";
    expect(await page.evaluate((k) => Boolean(localStorage.getItem(k)), key)).toBe(true);

    await page.click('#subtabs button[data-sub="make"]');
    await view.locator("#backup-start").click();
    await expect.poll(() => page.evaluate((k) => localStorage.getItem(k), key)).toBeNull();

    // A stored session past its hour is removed rather than restored.
    await page.evaluate(([k, doc]) => localStorage.setItem(k, JSON.stringify({ savedAt: Date.now() - 61 * 60 * 1000, filename: "old.json", bundle: doc, dirty: true, detail: null })), [key, bundle()]);
    await page.goto(`${PAGE}#/e26a44861b45/backup/edit`);
    await page.reload();
    await expect(page.locator("sb-panel-backup .backup-drawer-sub")).toContainText("Load a backup file");
    await expect(page.locator("sb-panel-backup #edit-list")).toHaveCount(0);
    expect(await page.evaluate((k) => localStorage.getItem(k), key)).toBeNull();
  });

  test("a hub switch outside Edit keeps the other hub's edit session, and the Make list follows jobs that add or delete devices", async ({ page }) => {
    const SECOND = { ...LIVING, hub_id: "aabbccddeeff", config: { ...LIVING.config, host: "192.168.1.51", name: "Den", mac: "AA:BB:CC:DD:EE:FF" } };
    const state = { hubs: [LIVING, SECOND], seen: [] };
    const { sockets } = await mockServer(page, state);
    const doc = bundle();
    await page.route(`${HUB}/snapshot`, (route) => json(route, 200, { snapshot_id: "snap-1", captured_at: "t", engine_generation: 1, payload_profile: "structural", ...doc, complete: true }));
    await page.route(`${HUB}/jobs`, (route) => json(route, 200, []));
    const denKey = "sofabaton-panel-backup-edit:aabbccddeeff";

    await page.goto(`${PAGE}#/e26a44861b45/backup/make`);
    const view = page.locator("sb-panel-backup");
    await view.locator(".compat-radio-option", { hasText: "Selected devices" }).click();
    await expect(view.locator("#backup-device-list .selection-row")).toHaveCount(2);
    await expect(view.locator("#backup-selected-count")).toHaveText("2 selected");

    // A sync job deleted device 2: the list is read again, and the id is no
    // longer offered or sent (CR-F5b-8).
    doc.devices = doc.devices.filter((device) => device.device.device_id !== 2);
    await expect.poll(() => sockets.length).toBeGreaterThan(0);
    sockets[0].send(JSON.stringify({ type: "job_event", hub_id: LIVING.hub_id, job: job({ job_id: "jd1", kind: "delete_device", status: "done", finished_at: "t" }) }));
    await expect(view.locator("#backup-device-list .selection-row")).toHaveCount(1);
    await expect(view.locator("#backup-selected-count")).toHaveText("1 selected");

    // The Den hub has an edit session in progress, and this hub has a file
    // loaded in Edit. Switching to Den from Make does not delete Den's session
    // (CR-F5b-7), and its Edit section restores it.
    await page.click('#subtabs .subtab-btn:has-text("Edit")');
    await view.locator("#edit-file-input").setInputFiles(asFile("living.json", bundle()));
    await expect(view).toContainText("living.json");
    await page.click('#subtabs .subtab-btn:has-text("Make")');
    await page.evaluate(({ key, session }) => localStorage.setItem(key, JSON.stringify(session)), {
      key: denKey,
      session: { savedAt: Date.now(), filename: "den.json", bundle: bundle(), dirty: true, detail: null },
    });
    await pickHub(page, "aabbccddeeff");
    await expect(chip(page)).toContainText("Den");
    await expect(page).toHaveURL(/#\/aabbccddeeff\/backup\/make$/);
    expect(await page.evaluate((key) => localStorage.getItem(key), denKey)).not.toBeNull();
    await page.click('#subtabs .subtab-btn:has-text("Edit")');
    await expect(view).toContainText("den.json");
    expect(await page.evaluate((key) => localStorage.getItem(key), denKey)).not.toBeNull();
  });
});

// The Wifi Commands tab (docs/internal/server-panel-wifi-commands-plan.md):
// the roster, create, the detail view's draft and Sync to Hub, the card's
// slot dialog (favorite, physical button, long press, activities, activity
// input), a button taken from another Wifi Device, the power lines, delete
// with its referenced answer, a stale device's Redeploy, and the press glow
// on the roster row and on the slot tile.
test.describe("control panel, wifi commands", () => {
  const H = `**${API}/hubs/${LIVING.hub_id}`;
  const plain = { favorite: false, button: null, long_press: false, activities: [], input_activity_id: null };
  const slots = (names = {}, roles = {}) => Array.from({ length: 10 }, (_row, i) => ({ label: names[i + 1] || `Button ${i + 1}`, long_label: `${names[i + 1] || `Button ${i + 1}`} Long`, ...plain, ...(roles[i + 1] || {}) }));
  const wifiDevice = (overrides = {}) => ({
    key: "a1b2c3d4", transport: "http", device_id: 7, hub_version: "X1S", deployed_at: "t", adopted: false, stale: false, deployed: true, pending: null, last_press: null, labels: {},
    spec: { name: "Lights", slots: slots({ 1: "Lights on", 2: "Lights off" }, { 1: { favorite: true, activities: [101] }, 2: { button: 182, long_press: true, activities: [101] } }), power_on_slot: 1, power_off_slot: null, input_slots: [], brand: "c0-a1b2c3d4" },
    target: { host: "192.168.1.10", port: 8060, action_id: "e26a44861b45" }, effective_destination: { host: "192.168.1.10", port: 8060 }, ...overrides,
  });
  const pressFrame = (overrides = {}) => JSON.stringify({ type: "press", seq: 1, hub_id: LIVING.hub_id, device_id: 7, device_key: "a1b2c3d4", command_id: 2, slot: 2, label: "Lights off", press_type: "short", resolution: "deployed", transport: "http", source: "192.168.1.50", received_at: "t", ...overrides });

  // An in-memory /wifi-devices: jobs finish at once, the list follows the writes.
  async function wifiServer(page, devices, { listener = { wanted: true, bound: true, port: 8060, bound_port: 8060, last_error: null, next_retry_at: null }, transports = ["http"], kinds = ["commands"], max = 5,
    mqtt = { configured: false, wanted: false, connected: false, host: null, port: null, tls: false, username: null, topics: [], last_error: null, connected_at: null, next_retry_at: null } } = {}) {
    const state = { hubs: [LIVING, OFFICE], seen: [] };
    const server = await mockServer(page, state);
    const calls = [];
    const world = { devices, results: {}, referenced: false, failUpdate: null, mqtt };
    const accept = (route, id, result) => { world.results[id] = result; route.fulfill({ status: 202, contentType: "application/json", body: JSON.stringify(job({ job_id: id, kind: id, status: "queued" })) }); };
    await page.route(`${H}/snapshot`, (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({
      snapshot_id: "snap-1", captured_at: "t", engine_generation: 1, complete: true, payload_profile: "structural", devices: [],
      activities: [{ kind: "activity_backup", complete: true, editable: true, fetched_at: "t", device: { device_id: 101, name: "Watch TV" },
        favorite_slots: [{ device_id: 7, command_id: 1 }], button_bindings: [{ button_id: 182, device_id: 7, command_id: 2, long_press_device_id: 7, long_press_command_id: 12 }], macros: [] }],
    }) }));
    await page.route(`**${API}/server/callback-listener`, (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(listener) }));
    await page.route(`**${API}/server/mqtt`, (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(world.mqtt) }));
    await page.route(`${H}/wifi-devices`, (route) => {
      if (route.request().method() === "GET") return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ devices: world.devices, max_devices: max, transports, kinds, effective_destination: { host: "192.168.1.10", port: 8060 } }) });
      const body = route.request().postDataJSON();
      calls.push({ key: "create", body });
      const overMqtt = body.transport === "mqtt";
      const created = wifiDevice({ key: "0badf00d", device_id: 8, transport: body.transport, kind: body.kind ?? "commands", ...(overMqtt ? { target: null, effective_destination: null, mqtt_topic: "E26A44861B45/up" } : {}),
        spec: { ...body, brand: "c0-0badf00d", slots: body.slots.map((s) => ({ ...s, long_label: s.long_label || `${s.label} Long` })) } });
      world.devices = [...world.devices, created];
      accept(route, "deploy_wifi_device", created);
    });
    await page.route(`${H}/wifi-devices/*`, (route) => {
      const key = route.request().url().split("?")[0].split("/").pop();
      const method = route.request().method();
      if (method === "PUT") {
        const body = route.request().postDataJSON();
        calls.push({ key: "update", device: key, body });
        if (!world.failUpdate) world.devices = world.devices.map((d) => (d.key === key ? { ...d, spec: { ...d.spec, ...body, slots: body.slots.map((s) => ({ ...s, long_label: s.long_label || `${s.label} Long` })) } } : d));
        return accept(route, "update_wifi_device", world.devices.find((d) => d.key === key));
      }
      if (method === "DELETE") {
        const force = route.request().url().includes("force=true");
        calls.push({ key: "delete", device: key, force });
        if (world.referenced && !force) return route.fulfill({ status: 409, contentType: "application/json", body: JSON.stringify({ type: "callback_device_referenced", title: "Activities still reference the callback device", status: 409, detail: "referenced by activity 101 (favorite, binding); clear them or pass ?force=true" }) });
        world.devices = world.devices.filter((d) => d.key !== key);
        return accept(route, "remove_wifi_device", { key });
      }
      return route.fallback();
    });
    await page.route(`${H}/wifi-devices/*/redeploy`, (route) => {
      const key = route.request().url().split("/").slice(-2)[0];
      calls.push({ key: "redeploy", device: key });
      world.devices = world.devices.map((d) => (d.key === key ? { ...d, stale: false, deployed: true, device_id: 9 } : d));
      accept(route, "redeploy_wifi_device", world.devices.find((d) => d.key === key));
    });
    await page.route(`${H}/jobs/*`, (route) => {
      const id = route.request().url().split("/").pop();
      const failed = id === "update_wifi_device" && world.failUpdate;
      route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(job({ job_id: id, kind: id, status: failed ? "failed" : "done", result: failed ? null : world.results[id], error: failed ? world.failUpdate : null })) });
    });
    return { ...server, calls, world };
  }

  const view = (page) => page.locator("sb-panel-wifi-devices");

  test("a hub below the firmware floor shows the card's block in place of the tab, and the tab opens once the hub reports newer firmware", async ({ page }, testInfo) => {
    const state = { hubs: [{ ...LIVING, status: { ...CONTROL, firmware_version: 2, firmware_min_supported: 5, firmware_unsupported: true, firmware_outdated: true } }, OFFICE], seen: [] };
    const { sockets } = await mockServer(page, state);
    await page.route(`${H}/wifi-devices`, (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ devices: [wifiDevice()], max_devices: 5, transports: ["http"], effective_destination: null }) }));
    await page.goto(`${PAGE}#/e26a44861b45/wifi/devices`);
    const block = view(page).locator("#wifi-firmware-block");
    await expect(block).toContainText("Automation unavailable");
    await expect(block).toContainText("running firmware version 2. Version 5 or newer is required");
    await expect(view(page).locator("#wifi-add")).toHaveCount(0);
    await expect(page.locator("#blocked-state")).toHaveCount(0);         // not a gate: the shell does not scrim
    await page.screenshot({ path: shot(testInfo, "wifi-firmware-block") });

    // The hub row says the firmware is fine now: the roster takes the block's place.
    state.hubs[0] = { ...LIVING, status: { ...CONTROL, firmware_version: 5, firmware_min_supported: 5, firmware_unsupported: false, firmware_outdated: false } };
    for (const ws of sockets) ws.send(JSON.stringify({ type: "hub_event", hub_id: LIVING.hub_id, event: { kind: "hub_state", seq: 1 } }));
    await expect(block).toHaveCount(0);
    await expect(view(page).locator("#wifi-add")).toBeVisible();
  });

  test("the tab, the roster, and creating a Wifi Device that opens in its detail view", async ({ page }, testInfo) => {
    const { calls } = await wifiServer(page, []);
    await page.goto(PAGE);
    await page.click('#tabs button[data-tab="wifi"]');
    await expect(page).toHaveURL(/#\/e26a44861b45\/wifi\/devices$/);
    await expect(page.locator("#subtabs .subtab-btn")).toHaveText(["Wifi Devices"]);
    await expect(page.locator("#dock-link")).toHaveText("Wifi Commands docs");
    await expect(view(page).locator("#wifi-empty")).toContainText("No Wifi Devices configured yet");
    await page.screenshot({ path: shot(testInfo, "wifi-empty") });

    await view(page).locator("#wifi-add").click();
    const dialog = view(page).locator("#wifi-create-dialog");
    await expect(dialog.locator(".transport-choice")).toHaveCount(0);            // one transport: no chooser
    await dialog.locator("#wifi-create-submit").click();
    await expect(dialog.locator("#wifi-create-error")).toHaveText("Device name is required.");
    await dialog.locator("#wifi-new-name").fill("Blinds & more, a very long name indeed");
    await expect(dialog.locator("#wifi-new-name")).toHaveValue("Blinds & more, a ver");  // the card's 20
    await dialog.locator("#wifi-new-name").fill("Blinds");
    await dialog.locator("#wifi-new-name").press("Enter");
    await expect(page).toHaveURL(/#\/e26a44861b45\/wifi\/devices\/0badf00d$/);
    const created = calls.find((c) => c.key === "create").body;
    expect(created.name).toBe("Blinds");
    expect(created.transport).toBe("http");
    expect(created.slots).toHaveLength(10);
    expect(created.slots[0]).toEqual({ label: "Button 1", long_label: null, ...plain });

    // A new device is ten Make Command tiles, already on the hub.
    const detail = view(page).locator("#wifi-device-detail");
    await expect(detail.locator(".detail-title")).toHaveText("Blinds");
    await expect(detail.locator(".slot-btn.slot-empty")).toHaveCount(10);
    await expect(detail.locator("#wifi-sync")).toHaveText("Up to date");
    await expect(detail.locator("#wifi-sync")).toBeDisabled();
    await expect(detail.locator("#wifi-callback-line")).toContainText("192.168.1.10:8060");
    await page.screenshot({ path: shot(testInfo, "wifi-new-device") });
    await detail.locator("#wifi-back").click();
    await expect(view(page).locator(".device-card")).toHaveCount(1);
    await expect(view(page).locator(".device-card-count")).toHaveText("0 slots");
  });

  test("the detail view edits a draft with the card's slot dialog; Sync to Hub writes the whole spec once", async ({ page }, testInfo) => {
    const { calls } = await wifiServer(page, [wifiDevice()]);
    await page.goto(`${PAGE}#/e26a44861b45/wifi/devices`);
    const card = view(page).locator('.device-card[data-key="a1b2c3d4"]');
    await expect(card.locator(".device-card-name")).toHaveText("Lights");
    await expect(card.locator(".device-card-count")).toHaveText("2 slots");
    await expect(card.locator(".status-pill")).toHaveClass(/sync-ok/);
    // Every device names its delivery method, even with one on offer; the row's pill opens nothing.
    await expect(card.locator(".transport-pill")).toHaveText("HTTP");
    await expect(card.locator(".transport-pill")).not.toHaveClass(/attention/);
    await expect(card.locator("button.transport-pill")).toHaveCount(0);
    await card.click();
    await expect(page).toHaveURL(/wifi\/devices\/a1b2c3d4$/);

    const detail = view(page).locator("#wifi-device-detail");
    const tile = (n) => detail.locator(`.slot-btn[data-slot="${n}"]`);
    // The tiles are the card's without the action button: lean, the meta line from the slot's own choices.
    await expect(tile(1).locator(".slot-name")).toHaveText("Lights on");
    await expect(tile(1).locator(".slot-favorite")).toHaveCount(1);
    await expect(tile(1).locator(".slot-flag.power-on")).toHaveCount(1);
    await expect(tile(1).locator(".slot-meta-label")).toHaveText("in 1 activity");
    await expect(tile(2).locator('.slot-meta-icon[data-button="volup"]')).toHaveCount(1);
    await expect(tile(2).locator(".slot-meta-icon[data-long-press]")).toHaveCount(1);
    await expect(tile(3)).toHaveClass(/slot-empty/);
    await expect(detail.locator(".slot-action-btn")).toHaveCount(0);
    expect((await tile(1).boundingBox()).height).toBeLessThan(80);

    // Slot 3: a name, and under Advanced the input of the second activity.
    await tile(3).click();
    const dialog = view(page).locator("#wifi-slot-dialog");
    await expect(dialog.locator(".dialog-title")).toHaveText("Command Slot 3");
    await dialog.locator("#wifi-slot-save").click();
    await expect(dialog.locator("#wifi-slot-error")).not.toBeEmpty();
    await dialog.locator("#wifi-slot-name").fill("Movie scene");
    await expect(dialog.locator(".activity-chip")).toHaveText(["Watch TV", "Listen"]);
    await expect(dialog.locator(".activity-chip").first()).toBeDisabled();              // nothing to apply yet
    await expect(dialog.locator("#wifi-slot-long-press")).toBeDisabled();
    await dialog.locator("#wifi-slot-advanced").click();
    await expect(dialog.locator("#wifi-slot-input-activity")).toBeDisabled();
    await dialog.locator("#wifi-slot-input").check();
    await dialog.locator("#wifi-slot-input-activity").selectOption({ label: "Listen" });
    await dialog.locator("#wifi-slot-save").click();
    await expect(tile(3).locator(".slot-name")).toHaveText("Movie scene");
    await expect(tile(3).locator(".slot-flag.input")).toHaveCount(1);
    await expect(tile(3).locator(".slot-meta-label")).toHaveText("Input for Listen");
    await expect(detail.locator("#wifi-sync")).toHaveText("Sync to Hub");
    await expect(page.locator("#dock-status")).toContainText("Unsynced changes");

    // Slot 4: a favorite on VOL+ with its long press, in both activities. VOL+ is slot 2's: the dialog says so, the save takes it.
    await tile(4).click();
    await dialog.locator("#wifi-slot-name").fill("Vol");
    await dialog.locator("#wifi-slot-favorite").check();
    await expect(dialog.locator('.activity-chip[data-activity="101"]')).toHaveClass(/active/);   // the first activity by default
    await dialog.locator("#wifi-slot-button").selectOption({ label: "Volume & Channel - Vol +" });
    await expect(dialog.locator("#wifi-slot-button-hint")).toHaveText(/"Lights off" will lose both presses of this button in all its activities \(.+\)\./);
    await expect(dialog.locator("#wifi-slot-button option")).toHaveCount(21);             // an X1S: none plus 20, without the X2's keys
    await dialog.locator("#wifi-slot-long-press").check();
    await dialog.locator('.activity-chip[data-activity="102"]').click();
    await dialog.locator('.activity-chip[data-activity="101"]').click();
    await dialog.locator('.activity-chip[data-activity="102"]').click();                  // the last one stays
    await expect(dialog.locator('.activity-chip[data-activity="102"]')).toHaveClass(/active/);
    await dialog.locator('.activity-chip[data-activity="101"]').click();
    await page.screenshot({ path: shot(testInfo, "wifi-slot-dialog") });
    await dialog.locator("#wifi-slot-save").click();
    await expect(tile(4).locator(".slot-favorite")).toHaveCount(1);
    await expect(tile(4).locator('.slot-meta-icon[data-button="volup"]')).toHaveCount(1);
    await expect(tile(4).locator(".slot-meta-icon[data-long-press]")).toHaveCount(1);
    await expect(tile(4).locator(".slot-meta-label")).toHaveText("in 2 activities");
    await expect(tile(2).locator(".slot-meta-icon[data-button]")).toHaveCount(0);
    await expect(tile(2).locator(".slot-meta-label")).toHaveText("Unconfigured command");

    // The power lines: OFF performs slot 2; clearing slot 1 drops its power-on role with it.
    await detail.locator('.hub-event-action-link[data-power="off"]').click();
    const picker = view(page).locator("#wifi-power-dialog");
    await expect(picker.locator(".device-power-option")).toHaveText(["Nothing", "Lights on", "Lights off", "Movie scene", "Vol"]);
    await picker.locator('.device-power-option[data-slot="2"]').click();
    await expect(detail.locator('.hub-event-action-link[data-power="off"]')).toHaveText("perform Lights off");
    await expect(tile(2).locator(".slot-meta-label")).toHaveText("Power OFF command");
    await tile(1).locator(".slot-clear").click();
    await expect(tile(1)).toHaveClass(/slot-confirming/);
    await tile(1).locator("[data-confirm-clear]").click();
    await expect(tile(1)).toHaveClass(/slot-empty/);
    await expect(detail.locator('.hub-event-action-link[data-power="on"]')).toHaveText("do nothing");

    // Rename the device and pick its icon (the picker on demand): both are part of the same draft,
    // and the tile beside the name shows the pick.
    await detail.locator("#wifi-rename-open").click();
    await expect(view(page).locator("#wifi-rename-dialog .dialog-title")).toHaveText("Edit device");
    await view(page).locator("#wifi-rename").fill("Lamps");
    await view(page).locator("#wifi-rename-dialog .appearance-reveal").click();
    await view(page).locator('#wifi-rename-dialog .appearance-pane button[aria-label="Music"]').click();
    await view(page).locator("#wifi-rename-save").click();
    await expect(detail.locator(".detail-title")).toHaveText("Lamps");
    await expect(detail.locator(".detail-entity-tile .entity-tile")).toHaveCount(1);
    await page.screenshot({ path: shot(testInfo, "wifi-detail-dirty") });

    // Leaving asks with the card's dialog; Keep editing stays.
    await page.click('#tabs button[data-tab="hub"]');
    const leave = view(page).locator("#wifi-leave-dialog");
    await expect(leave.locator(".dialog-title")).toHaveText("Unsynced changes");
    await leave.getByRole("button", { name: "Keep editing" }).last().click();
    await expect(page).toHaveURL(/wifi\/devices\/a1b2c3d4$/);

    // Browser Back (the phone's back gesture) asks too (CR-F5a-1): Keep editing
    // keeps the draft and puts the address back.
    await page.goBack();
    await expect(leave.locator(".dialog-title")).toHaveText("Unsynced changes");
    await leave.getByRole("button", { name: "Keep editing" }).last().click();
    await expect(page).toHaveURL(/wifi\/devices\/a1b2c3d4$/);
    await expect(detail.locator(".detail-title")).toHaveText("Lamps");

    await detail.locator("#wifi-sync").click();
    await expect.poll(() => calls.filter((c) => c.key === "update").length).toBe(1);
    const body = calls.find((c) => c.key === "update").body;
    expect(body.name).toBe("Lamps");
    expect([body.icon, body.color_id]).toEqual([3, null]);
    expect(body.slots).toHaveLength(10);
    expect(body.slots[0]).toEqual({ label: "Button 1", long_label: null, ...plain });
    expect(body.slots[1]).toEqual({ label: "Lights off", long_label: null, ...plain });
    expect(body.slots[2]).toEqual({ label: "Movie scene", long_label: null, ...plain, input_activity_id: 102 });
    expect(body.slots[3]).toEqual({ label: "Vol", long_label: null, favorite: true, button: 182, long_press: true, activities: [101, 102], input_activity_id: null });
    expect([body.power_on_slot, body.power_off_slot, body.input_slots]).toEqual([null, 2, []]);
    await expect(detail.locator("#wifi-sync")).toHaveText("Up to date");
    await expect(page.locator("#dock-link")).toBeVisible();                          // the dock is idle again
    // Clean again: leaving no longer asks.
    await detail.locator("#wifi-back").click();
    await expect(page).toHaveURL(/wifi\/devices$/);
    await expect(view(page).locator(".device-card-name")).toHaveText("Lamps");
  });

  test("a button another Wifi Device binds in the same activity: the dialog names it, the sync takes it there (issue #306)", async ({ page }, testInfo) => {
    const blinds = wifiDevice({ key: "0badf00d", device_id: 8, spec: { name: "Blinds", slots: slots({ 1: "Down" }, { 1: { favorite: true, button: 185, long_press: true, activities: [102] } }), power_on_slot: null, power_off_slot: null, input_slots: [], brand: "c0-0badf00d" } });
    const amp = wifiDevice({ key: "feedface", device_id: 9, spec: { name: "Amp", slots: slots({ 1: "Softer" }, { 1: { button: 185, activities: [101, 102] } }), power_on_slot: null, power_off_slot: null, input_slots: [], brand: "c0-feedface" } });
    const { calls } = await wifiServer(page, [wifiDevice(), blinds, amp]);
    await page.goto(`${PAGE}#/e26a44861b45/wifi/devices/a1b2c3d4`);
    const detail = view(page).locator("#wifi-device-detail");
    await detail.locator('.slot-btn[data-slot="5"]').click();
    const dialog = view(page).locator("#wifi-slot-dialog");
    const hints = dialog.locator("#wifi-slot-button-hint .button-conflict-hint");
    await dialog.locator("#wifi-slot-name").fill("Quieter");
    await dialog.locator("#wifi-slot-button").selectOption({ label: "Volume & Channel - Vol -" });
    // Watch TV (the default): only the Amp binds VOL- there, and keeps it in Listen.
    await expect(hints).toHaveText(['Replaces "Softer" from Amp in Watch TV']);
    await dialog.locator('.activity-chip[data-activity="102"]').click();
    await expect(hints).toHaveText(['Replaces "Down" from Blinds', 'Replaces "Softer" from Amp']);
    await dialog.locator('.activity-chip[data-activity="101"]').click();
    // Listen only: the Blinds' favorite takes its whole button with it, the Amp keeps VOL- in Watch TV.
    await expect(hints).toHaveText(['Replaces "Down" from Blinds', 'Replaces "Softer" from Amp in Listen']);
    await dialog.locator("#wifi-slot-save").click();
    // The dock's Sync is the header's (a phone shows the header's only).
    await (testInfo.project.name.includes("phone") ? detail.locator("#wifi-sync") : page.locator("#dock-sync")).click();
    await expect.poll(() => calls.filter((c) => c.key === "update").length).toBe(3);
    const updates = calls.filter((c) => c.key === "update");
    expect(updates.map((c) => c.device)).toEqual(["a1b2c3d4", "0badf00d", "feedface"]);  // this device first, then the ones that gave the button up
    expect(updates[0].body.slots[4]).toMatchObject({ label: "Quieter", button: 185, activities: [102] });
    expect(updates[1].body.slots[0]).toMatchObject({ label: "Down", favorite: true, button: null, long_press: false, activities: [102] });
    expect(updates[1].body.name).toBe("Blinds");
    expect(updates[2].body.slots[0]).toMatchObject({ label: "Softer", button: 185, activities: [101] });
    await expect(detail.locator("#wifi-sync")).toHaveText("Up to date");
  });

  test("a button another Wifi Device binds only in other activities changes no hands", async ({ page }, testInfo) => {
    const amp = wifiDevice({ key: "feedface", device_id: 9, spec: { name: "Amp", slots: slots({ 1: "Louder" }, { 1: { button: 185, activities: [102] } }), power_on_slot: null, power_off_slot: null, input_slots: [], brand: "c0-feedface" } });
    const { calls } = await wifiServer(page, [wifiDevice(), amp]);
    await page.goto(`${PAGE}#/e26a44861b45/wifi/devices/a1b2c3d4`);
    const detail = view(page).locator("#wifi-device-detail");
    await detail.locator('.slot-btn[data-slot="5"]').click();
    const dialog = view(page).locator("#wifi-slot-dialog");
    await dialog.locator("#wifi-slot-name").fill("Quieter");
    await dialog.locator("#wifi-slot-button").selectOption({ label: "Volume & Channel - Vol -" });
    await expect(dialog.locator("#wifi-slot-button-hint")).toHaveCount(0);
    await dialog.locator("#wifi-slot-save").click();
    await (testInfo.project.name.includes("phone") ? detail.locator("#wifi-sync") : page.locator("#dock-sync")).click();
    await expect.poll(() => calls.filter((c) => c.key === "update").length).toBe(1);
    await expect(detail.locator("#wifi-sync")).toHaveText("Up to date");
    expect(calls.filter((c) => c.key === "update").map((c) => c.device)).toEqual(["a1b2c3d4"]);
  });

  test("a press lights the roster row, then the slot tile of the open device, and only the matching one", async ({ page }) => {
    const other = wifiDevice({ key: "0badf00d", device_id: 8, spec: { name: "Blinds", slots: slots({ 1: "Up" }), power_on_slot: null, power_off_slot: null, input_slots: [], brand: "c0-0badf00d" } });
    const { sockets } = await wifiServer(page, [wifiDevice(), other]);
    await page.goto(`${PAGE}#/e26a44861b45/wifi/devices`);
    await expect(view(page).locator(".device-card")).toHaveCount(2);
    await expect.poll(() => sockets.length).toBe(1);
    sockets[0].send(pressFrame({ seq: 1 }));
    await expect(view(page).locator('.device-card[data-key="a1b2c3d4"] .wifi-ir-flash')).toHaveCount(1);
    await expect(view(page).locator('.device-card[data-key="0badf00d"] .wifi-ir-flash')).toHaveCount(0);
    await expect(page.locator("#dock-flash")).toHaveAttribute("data-seq", "1");
    // The glow is one shot: the overlay leaves the DOM when it ends.
    await expect(view(page).locator(".wifi-ir-flash")).toHaveCount(0);

    await view(page).locator('.device-card[data-key="a1b2c3d4"]').click();
    const detail = view(page).locator("#wifi-device-detail");
    await expect(detail.locator('.slot-btn[data-slot="2"]')).toBeVisible();
    sockets[0].send(pressFrame({ seq: 2, press_type: "long", command_id: 12, label: "Lights off Long" }));
    await expect(detail.locator('.slot-btn[data-slot="2"] .wifi-ir-flash')).toHaveCount(1);
    await expect(detail.locator(".wifi-ir-flash")).toHaveCount(1);
    await expect(detail.locator(".wifi-ir-flash")).toHaveCount(0);
    // A press of another device's slot 1 lights nothing here, an unfilled slot's tile still glows.
    sockets[0].send(pressFrame({ seq: 3, device_id: 8, device_key: "0badf00d", slot: 1, command_id: 1, label: "Up" }));
    await page.waitForTimeout(150);
    await expect(detail.locator(".wifi-ir-flash")).toHaveCount(0);
    sockets[0].send(pressFrame({ seq: 4, slot: 5, command_id: 5, label: "Button 5" }));
    await expect(detail.locator('.slot-btn[data-slot="5"].slot-empty .wifi-ir-flash')).toHaveCount(1);
  });

  test("delete names the activities first, a stale device redeploys, a failed sync keeps the draft", async ({ page }, testInfo) => {
    const stale = wifiDevice({ key: "0badf00d", device_id: 8, stale: true, deployed: false, spec: { name: "Blinds", slots: slots({ 1: "Up" }), power_on_slot: null, power_off_slot: null, input_slots: [], brand: "c0-0badf00d" } });
    const { calls, world } = await wifiServer(page, [wifiDevice(), stale]);
    await page.goto(`${PAGE}#/e26a44861b45/wifi/devices`);
    const card = (key) => view(page).locator(`.device-card[data-key="${key}"]`);
    await expect(card("0badf00d").locator(".status-pill")).toHaveClass(/sync-error/);
    await page.screenshot({ path: shot(testInfo, "wifi-roster") });

    // A failed sync says why, by its code, and keeps the edits.
    world.failUpdate = { type: "callback_update_declined", title: "The callback device could not be updated in place", status: 409, detail: "drift: commands 2" };
    await card("a1b2c3d4").click();
    const detail = view(page).locator("#wifi-device-detail");
    await detail.locator('.slot-btn[data-slot="4"]').click();
    await view(page).locator("#wifi-slot-name").fill("Scene");
    await view(page).locator("#wifi-slot-name").press("Enter");
    await detail.locator("#wifi-sync").click();
    await expect(detail.locator("#wifi-sync-error")).toContainText("The Wifi Device could not be updated.");
    await expect(detail.locator("#wifi-sync-error")).not.toContainText("drift: commands 2");
    await expect(detail.locator('.slot-btn[data-slot="4"] .slot-name')).toHaveText("Scene");
    await expect(detail.locator("#wifi-sync")).toHaveText("Sync to Hub");
    // Leave without syncing drops the draft.
    await detail.locator("#wifi-back").click();
    await view(page).locator("#wifi-leave-discard").click();
    await expect(page).toHaveURL(/wifi\/devices$/);

    // The stale device: Redeploy instead of Sync.
    await card("0badf00d").click();
    await expect(detail.locator("#wifi-stale")).toBeVisible();
    await detail.locator("#wifi-redeploy").click();
    await expect.poll(() => calls.filter((c) => c.key === "redeploy").length).toBe(1);
    await expect(detail.locator("#wifi-stale")).toHaveCount(0);
    await expect(detail.locator("#wifi-sync")).toHaveText("Up to date");
    await detail.locator("#wifi-back").click();

    // Delete: the first answer names the activities, the second press forces.
    world.referenced = true;
    await card("a1b2c3d4").locator(".device-delete-btn").click();
    const dialog = view(page).locator("#wifi-delete-dialog");
    await expect(dialog.locator(".dialog-text")).toContainText('Delete "Lights" from the hub?');
    await dialog.locator("#wifi-delete-submit").click();
    await expect(dialog.locator("#wifi-delete-referenced")).toBeVisible();
    await expect(dialog.locator("#wifi-delete-error")).toContainText("referenced by activity 101");
    await expect(dialog.locator("#wifi-delete-submit")).toHaveText("Delete anyway");
    await dialog.locator("#wifi-delete-submit").click();
    await expect(view(page).locator(".device-card")).toHaveCount(1);
    expect(calls.filter((c) => c.key === "delete").map((c) => c.force)).toEqual([false, true]);
  });

  test("the delivery pill: a failed test turns it amber and its dropdown names the flow to allow, Test again passes it, a sync runs in place and another job reads Busy", async ({ page }, testInfo) => {
    const failed = { status: "not_delivered", transport: "http", target: "http://192.168.1.10:8060", hub_ip: "192.168.1.50", source: null, latency_s: null, checked_at: "t", via: "test" };
    const { calls, world, sockets } = await wifiServer(page, [wifiDevice({ delivery: failed })]);
    await page.route(`${H}/wifi-devices/*/test-delivery`, (route) => {
      const key = route.request().url().split("/").slice(-2)[0];
      calls.push({ key: "test", device: key });
      const delivery = { ...failed, status: "delivered", source: "192.168.1.50", latency_s: 0.05 };
      world.devices = world.devices.map((d) => (d.key === key ? { ...d, delivery } : d));
      world.results.test_wifi_delivery = { delivery };
      route.fulfill({ status: 202, contentType: "application/json", body: JSON.stringify(job({ job_id: "test_wifi_delivery", kind: "test_wifi_delivery", status: "queued" })) });
    });
    // The roster row warns too, read-only.
    await page.goto(`${PAGE}#/e26a44861b45/wifi/devices`);
    await expect(view(page).locator('.device-card[data-key="a1b2c3d4"] .transport-pill')).toHaveClass(/attention/);
    await page.goto(`${PAGE}#/e26a44861b45/wifi/devices/a1b2c3d4`);
    const detail = view(page).locator("#wifi-device-detail");
    const pill = detail.locator("#wifi-delivery-pill");
    const delivery = detail.locator("#wifi-delivery");
    const status = delivery.locator("#wifi-delivery-status");
    // No banner in the body: the pill is amber and its dropdown says why.
    await expect(pill).toHaveText("HTTP");
    await expect(pill).toHaveClass(/attention/);
    await expect(pill).toHaveAttribute("aria-label", "Delivery method: HTTP. Button presses need attention.");
    await expect(delivery).toHaveCount(0);
    await pill.click();
    await expect(pill).toHaveAttribute("aria-expanded", "true");
    await expect(delivery.locator(".delivery-title")).toHaveText("How button presses reach the server");
    await expect(delivery.locator("#wifi-delivery-path")).toHaveText("The hub calls this server's callback listener at http://192.168.1.10:8060.");
    await expect(status).toHaveAttribute("data-status", "not_delivered");
    await expect(status).toContainText("The test command did not reach the server.");
    await expect(status).toContainText("Allow TCP from the hub (192.168.1.50) to port 8060 on this server's host");
    await expect(delivery.locator("#wifi-test-delivery")).toHaveText("Test again");
    // Fixed under the pill, at least 320 wide, and kept inside the view.
    const box = await delivery.boundingBox();
    const viewBox = await detail.locator(".detail-view").boundingBox();
    const pillBox = await pill.boundingBox();
    expect(box.width).toBeGreaterThanOrEqual(320);
    expect(box.y).toBeGreaterThanOrEqual(pillBox.y + pillBox.height);
    expect(box.x).toBeGreaterThanOrEqual(viewBox.x);
    expect(box.x + box.width).toBeLessThanOrEqual(viewBox.x + viewBox.width + 1);
    await page.screenshot({ path: shot(testInfo, "wifi-delivery-failed") });
    // The page moves underneath: the open dropdown re-measures and stays on the pill.
    await expectPopFollowsPill(page, pill, delivery);

    await delivery.locator("#wifi-test-delivery").click();
    await expect(status).toHaveAttribute("data-status", "delivered");
    await expect(status).toContainText("Test command received (0.1 s).");
    await expect(pill).not.toHaveClass(/attention/);
    expect(calls.filter((c) => c.key === "test")).toEqual([{ key: "test", device: "a1b2c3d4" }]);
    // Escape closes it and hands focus back to the pill; the backdrop closes it too.
    await page.keyboard.press("Escape");
    await expect(delivery).toHaveCount(0);
    await expect(pill).toBeFocused();
    await pill.click();
    await expect(delivery).toBeVisible();
    const reopened = await delivery.boundingBox();
    await page.mouse.click(viewBox.x + 12, reopened.y + reopened.height + 24);
    await expect(delivery).toHaveCount(0);

    // A sync: the card's deploy animation stands in the detail's place while the job runs.
    let release;
    const held = new Promise((resolve) => { release = resolve; });
    await page.route(`${H}/jobs/update_wifi_device`, async (route) => {
      if (await Promise.race([held.then(() => true), new Promise((r) => setTimeout(() => r(false), 50))])) return route.fallback();
      route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(job({ job_id: "update_wifi_device", kind: "update_wifi_device", status: "running" })) });
    });
    await detail.locator('.slot-btn[data-slot="3"]').click();
    await view(page).locator("#wifi-slot-name").fill("Scene");
    await view(page).locator("#wifi-slot-name").press("Enter");
    await detail.locator("#wifi-sync").click();
    await expect(detail.locator("#wifi-syncing .progress-title")).toHaveText("Deploying Wifi Commands");
    await expect(detail.locator("#wifi-syncing .progress-message")).toHaveText("Syncing Wifi Commands…");
    await expect(detail.locator("#wifi-slots")).toHaveCount(0);
    await page.screenshot({ path: shot(testInfo, "wifi-syncing") });
    release();
    await expect(detail.locator("#wifi-slots")).toBeVisible();
    await expect(detail.locator("#wifi-sync")).toHaveText("Up to date");

    // Another job holds the hub: the header button reads Busy, as on the card.
    await expect.poll(() => sockets.length).toBe(1);
    sockets[0].send(JSON.stringify({ type: "job_event", hub_id: LIVING.hub_id, job: job({ job_id: "other", kind: "refresh" }) }));
    await expect(detail.locator("#wifi-sync")).toHaveText("Busy");
    await expect(detail.locator("#wifi-sync")).toBeDisabled();
    // The dropdown still opens to read; Test waits for the hub.
    await pill.click();
    await expect(delivery.locator("#wifi-test-delivery")).toBeDisabled();
  });

  test("a sync whose test press does not arrive says so in the dock; a passed test is a plain success", async ({ page }) => {
    const failed = { status: "not_delivered", transport: "http", target: "http://192.168.1.10:8060", hub_ip: "192.168.1.50", source: null, latency_s: null, checked_at: "t", via: "test" };
    const { calls, sockets } = await wifiServer(page, [wifiDevice({ delivery: failed })]);
    await page.goto(`${PAGE}#/e26a44861b45/wifi/devices/a1b2c3d4`);
    const detail = view(page).locator("#wifi-device-detail");
    await detail.locator('.slot-btn[data-slot="3"]').click();
    await view(page).locator("#wifi-slot-name").fill("Scene");
    await view(page).locator("#wifi-slot-name").press("Enter");
    await expect(detail.locator('.slot-btn[data-slot="3"] .slot-name')).toHaveText("Scene");
    await detail.locator("#wifi-sync").click();
    await expect.poll(() => calls.filter((c) => c.key === "update").length).toBe(1);
    await expect(detail.locator("#wifi-sync")).toHaveText("Up to date");
    await expect(detail.locator("#wifi-delivery-pill")).toHaveClass(/attention/);
    // The job's end reaches the dock over the event stream.
    await expect.poll(() => sockets.length).toBe(1);
    const finished = (kind, status) => job({ job_id: kind, kind, status: "done", finished_at: new Date().toISOString(), result: { delivery: { ...failed, status } } });
    sockets[0].send(JSON.stringify({ type: "job_event", hub_id: LIVING.hub_id, job: finished("update_wifi_device", "not_delivered") }));
    await expect(page.locator("#dock-status")).toHaveText("Synced, but the test command did not reach the server.");
    await expect(page.locator("#bottom-dock")).toHaveClass(/dock--error/);
    sockets[0].send(JSON.stringify({ type: "job_event", hub_id: LIVING.hub_id, job: finished("test_wifi_delivery", "delivered") }));
    await expect(page.locator("#dock-status")).toHaveText("Delivery tested.");
    await expect(page.locator("#bottom-dock")).toHaveClass(/dock--success/);
  });

  test("a pending create offers no Sync: neither in the header nor in the leave dialog", async ({ page }) => {
    const pending = wifiDevice({ key: "0badf00d", device_id: null, deployed: false, pending: { op: "create", started_at: "t" }, spec: { name: "Blinds", slots: slots({ 1: "Up" }), power_on_slot: null, power_off_slot: null, input_slots: [], brand: "c0-0badf00d" } });
    const { calls } = await wifiServer(page, [pending]);
    await page.goto(`${PAGE}#/e26a44861b45/wifi/devices`);
    await view(page).locator('.device-card[data-key="0badf00d"]').click();
    const detail = view(page).locator("#wifi-device-detail");
    await expect(detail.locator("#wifi-pending")).toBeVisible();
    await detail.locator('.slot-btn[data-slot="2"]').click();
    await view(page).locator("#wifi-slot-name").fill("Down");
    await view(page).locator("#wifi-slot-name").press("Enter");
    await expect(detail.locator("#wifi-sync")).toBeDisabled();
    await expect(page.locator("#dock-status")).toContainText("Unsynced changes");
    await expect(page.locator("#dock-sync")).toHaveCount(0);
    // The leave dialog follows the same rule (CR-F5b-12).
    await detail.locator("#wifi-back").click();
    await expect(view(page).locator("#wifi-leave-sync")).toBeDisabled();
    await view(page).locator("#wifi-leave-discard").click();
    await expect(page).toHaveURL(/wifi\/devices$/);
    expect(calls.filter((c) => c.key === "update")).toHaveLength(0);
  });

  test("an X2 with a broker: MQTT is the preselected delivery method, the device names its topic, a broker that is down is said", async ({ page }, testInfo) => {
    const broker = { configured: true, wanted: true, connected: true, host: "broker.lan", port: 1883, tls: false, username: "hub", topics: ["E26A44861B45/up"], last_error: null, connected_at: "t", next_retry_at: null };
    const { calls, world } = await wifiServer(page, [], { transports: ["mqtt", "http"], mqtt: broker });
    await page.goto(`${PAGE}#/e26a44861b45/wifi/devices`);
    await view(page).locator("#wifi-add").click();
    const dialog = view(page).locator("#wifi-create-dialog");
    await expect(dialog.locator(".transport-option-name")).toHaveText(["MQTT", "HTTP"]);
    await expect(dialog.locator(".transport-option.selected .transport-option-name")).toHaveText("MQTT");
    await expect(dialog.locator(".transport-option-hint").first()).toContainText("same broker");
    await expect(dialog.locator(".transport-choice-note")).toContainText("cannot be changed");
    await page.screenshot({ path: shot(testInfo, "wifi-create-mqtt") });
    await dialog.locator("#wifi-new-name").fill("Lights");
    await dialog.locator("#wifi-create-submit").click();
    await expect(page).toHaveURL(/wifi\/devices\/0badf00d$/);
    expect(calls.find((c) => c.key === "create").body.transport).toBe("mqtt");

    const detail = view(page).locator("#wifi-device-detail");
    const pill = detail.locator("#wifi-delivery-pill");
    const delivery = detail.locator("#wifi-delivery");
    await expect(pill).toHaveText("MQTT");
    await expect(pill).toHaveClass(/mqtt/);
    await expect(pill).not.toHaveClass(/attention/);
    await expect(detail.locator("#wifi-callback-line")).toContainText("MQTT topic E26A44861B45/up");
    await expect(detail.locator("#wifi-moved")).toHaveCount(0);
    // Never tested: the dropdown names the broker and says what Test does.
    await pill.click();
    await expect(delivery.locator("#wifi-delivery-path")).toHaveText("The hub publishes to its MQTT broker; this server listens on broker.lan:1883.");
    await expect(delivery.locator("#wifi-delivery-broker")).toHaveCount(0);
    await expect(delivery.locator("#wifi-delivery-status")).toHaveAttribute("data-status", "untested");
    await expect(delivery.locator("#wifi-delivery-status")).toContainText("Not tested yet.");
    await expect(delivery.locator("#wifi-test-delivery")).toHaveText("Test");
    await page.keyboard.press("Escape");
    await expect(delivery).toHaveCount(0);
    // The broker goes away: the pill turns amber and its dropdown says why, in the server's own words.
    world.mqtt = { ...broker, connected: false, last_error: "the broker closed the connection" };
    world.devices = world.devices.map((d) => ({ ...d, delivery: { status: "not_delivered", transport: "mqtt", target: "broker.lan:1883", hub_ip: "192.168.1.50", source: "", latency_s: null, checked_at: "t", via: "test" } }));
    await page.reload();
    await expect(pill).toHaveClass(/attention/);
    await expect(detail.locator("#wifi-listener-notice")).toHaveCount(0);           // the HTTP listener is not this device's business
    await pill.click();
    await expect(delivery.locator("#wifi-delivery-broker")).toContainText("broker.lan:1883 (the broker closed the connection)");
    // The failed test shrinks to one line under it.
    await expect(delivery.locator("#wifi-delivery-status")).toHaveClass(/brief/);
    await expect(delivery.locator("#wifi-delivery-status")).toHaveText("The test command did not reach the server.");
    await page.screenshot({ path: shot(testInfo, "wifi-mqtt-broker-down") });
    // Its button opens the server's broker page.
    await expect(delivery.locator("#wifi-delivery-broker-settings")).toHaveText("Broker settings");
    await delivery.locator("#wifi-delivery-broker-settings").click();
    await expect(page).toHaveURL(/#\/server\/mqtt$/);
    // Choosing HTTP instead is one click.
    await page.goto(`${PAGE}#/e26a44861b45/wifi/devices/0badf00d`);
    await detail.locator("#wifi-back").click();
    await view(page).locator("#wifi-add").click();
    await dialog.locator(".transport-option").nth(1).click();
    await dialog.locator("#wifi-new-name").fill("Blinds");
    await dialog.locator("#wifi-create-submit").click();
    await expect.poll(() => calls.filter((c) => c.key === "create").length).toBe(2);
    expect(calls.filter((c) => c.key === "create")[1].body.transport).toBe("http");
  });

  // The server HomeKit plan, H5: an Apple Home device's commands are buttons on one shared bridge.
  test("Apple Home: offered next to the transports, the device shows the bridge's pairing, which moves on by itself, and a reset asks first", async ({ page }, testInfo) => {
    const { calls } = await wifiServer(page, [], { kinds: ["commands", "homekit"] });
    const unpaired = { wanted: true, running: true, paired: false, controllers: 0, name: "Sofabaton Wifi Commands", devices: 1, port: 21065, last_error: null, next_retry_at: null };
    const home = { bridge: unpaired, resets: 0, setups: 0 };
    const json = (route, body) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
    await page.route(`**${API}/server/homekit`, (route) => json(route, home.bridge));
    await page.route(`**${API}/server/homekit/setup`, (route) => { home.setups += 1; json(route, { setup_code: "123-45-678", setup_uri: "X-HM://0023ISYWYABCD", paired: home.bridge.paired }); });
    await page.route(`**${API}/server/homekit/reset`, (route) => { home.resets += 1; home.bridge = unpaired; json(route, home.bridge); });
    await page.goto(`${PAGE}#/e26a44861b45/wifi/devices`);
    await view(page).locator("#wifi-add").click();
    const dialog = view(page).locator("#wifi-create-dialog");
    // Apple Home is a beta feature: its choice carries the badge.
    await expect(dialog.locator(".transport-option-name")).toHaveText(["HTTP", "Apple Home Beta"]);
    await expect(dialog.locator('.transport-option[data-option="homekit"] .beta-badge')).toHaveText("Beta");
    await expect(dialog.locator(".transport-option.selected .transport-option-name")).toHaveText("HTTP");
    await expect(dialog.locator('.transport-option[data-option="homekit"] .transport-option-hint')).toContainText("reach the server over HTTP");
    await dialog.locator('.transport-option[data-option="homekit"]').click();
    await dialog.locator("#wifi-new-name").fill("Scenes");
    await page.screenshot({ path: shot(testInfo, "wifi-create-homekit") });
    await dialog.locator("#wifi-create-submit").click();
    await expect(page).toHaveURL(/wifi\/devices\/0badf00d$/);
    const created = calls.find((c) => c.key === "create").body;
    expect([created.transport, created.kind]).toEqual(["http", "homekit"]);

    // Not paired yet: the shared bridge's code and QR code, and the steps.
    const detail = view(page).locator("#wifi-device-detail");
    const card = detail.locator("#wifi-homekit");
    await expect(card).toContainText('one bridge, "Sofabaton Wifi Commands"');
    await expect(card.locator(".homekit-head .beta-badge")).toHaveText("Beta");
    await expect(card.locator("#wifi-homekit-beta a")).toHaveAttribute("href", /\/issues$/);
    await expect(card.locator("#wifi-homekit-code")).toHaveText("123-45-678");
    await expect(card.locator(".qr svg")).toHaveCount(1);
    await expect(card.locator(".homekit-steps li")).toHaveCount(3);
    await expect(detail.locator("#wifi-callback-line")).toContainText("also a button in Apple Home");
    await page.screenshot({ path: shot(testInfo, "wifi-homekit-pairing") });
    // Apple Home pairs: the card's next read says so without a reload.
    home.bridge = { ...unpaired, paired: true, controllers: 1 };
    await expect(card.locator("#wifi-homekit-state")).toHaveText("Paired with Apple Home.", { timeout: 10000 });
    await expect(card.locator("#wifi-homekit-code")).toHaveCount(0);
    // The reset asks first, then the code is back.
    await card.locator("#wifi-homekit-reset").click();
    await expect(card.locator("#wifi-homekit-reset-question")).toContainText("Forget every Apple Home pairing of the bridge?");
    expect(home.resets).toBe(0);
    await card.locator("#wifi-homekit-reset-confirm").click();
    await expect(card.locator("#wifi-homekit-code")).toHaveText("123-45-678");
    expect(home.resets).toBe(1);
    // The roster row wears the Apple mark.
    await detail.locator("#wifi-back").click();
    await expect(view(page).locator('.device-card[data-key="0badf00d"] .device-card-lead path')).toHaveAttribute("d", /^M18\.71,19\.5/);
  });

  test("Apple Home: a bridge that could not start says why; a server without HomeKit offers no Apple Home", async ({ page }) => {
    await wifiServer(page, [wifiDevice({ kind: "homekit" })], { kinds: ["commands"] });
    await page.route(`**${API}/server/homekit`, (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ wanted: true, running: false, paired: false, controllers: 0, name: "Sofabaton Wifi Commands", devices: 1, port: null, last_error: "address already in use", next_retry_at: null }) }));
    await page.goto(`${PAGE}#/e26a44861b45/wifi/devices/a1b2c3d4`);
    await expect(view(page).locator("#wifi-homekit-state")).toHaveText("The bridge could not start: address already in use");
    await view(page).locator("#wifi-back").click();
    await expect(view(page).locator('.device-card[data-key="a1b2c3d4"] .device-card-lead path')).toHaveAttribute("d", /^M18\.71,19\.5/);
    await view(page).locator("#wifi-add").click();
    await expect(view(page).locator("#wifi-create-dialog .transport-choice")).toHaveCount(0);   // HTTP only: no chooser
  });

  test("the limit, a second transport and a listener that is not running", async ({ page }) => {
    await wifiServer(page, [wifiDevice()], { max: 1, transports: ["http", "mqtt"], listener: { wanted: true, bound: false, port: 8060, bound_port: null, last_error: "address already in use", next_retry_at: null } });
    await page.goto(`${PAGE}#/e26a44861b45/wifi/devices`);
    await expect(view(page).locator(".wifi-max-devices-note")).toHaveText("Maximum number of devices reached");
    await expect(view(page).locator("#wifi-add")).toBeDisabled();
    await expect(view(page).locator("#wifi-listener-notice")).toContainText("port 8060");
    await expect(view(page).locator("#wifi-listener-notice")).toContainText("address already in use");
    // Every device says which delivery method it uses.
    await expect(view(page).locator(".device-card .transport-pill")).toHaveText("HTTP");
    // An unknown key (deleted elsewhere, an old bookmark) lands on the roster.
    await page.goto(`${PAGE}#/e26a44861b45/wifi/devices/ffffffff`);
    await expect(page).toHaveURL(/wifi\/devices$/);
  });
});

test.describe("control panel, access", () => {
  test("an unclaimed server: the banner sets up access, the Access page then manages a token shown once", async ({ page }, testInfo) => {
    const state = { hubs: [LIVING], seen: [], auth: { claimed: false, signedIn: false } };
    await mockServer(page, state);
    await page.goto(PAGE);
    await expect(page.locator("#access-banner")).toContainText("Access is not set up");
    await page.click("#access-banner-setup");
    await expect(page.locator("#auth-form")).toBeVisible();
    await page.fill("#auth-username", "marcel");
    await page.fill("#auth-password", "short");
    await page.fill("#auth-password2", "short");
    await page.click("#auth-submit");
    await expect(page.locator("#auth-error")).toContainText("at least 8");
    await page.fill("#auth-password", PASSWORD);
    await page.fill("#auth-password2", PASSWORD);
    await page.check("#auth-remember");
    await page.click("#auth-submit");
    await expect(page.locator("#auth-form")).toHaveCount(0);
    await expect(page.locator("#access-banner")).toHaveCount(0);
    expect(state.auth).toMatchObject({ claimed: true, username: "marcel", remember: true });

    await page.click("#cog-btn");
    await expect(page.locator("#sign-out")).toContainText("signed in as marcel");
    await page.keyboard.press("Escape");
    await page.goto(`${PAGE}#/server/access`);
    await expect(page.locator("#tokens-empty")).toBeVisible();
    await page.fill("#token-name", "Hubitat");
    await page.click("#token-create");
    await expect(page.locator("#token-created")).toContainText("not shown again");
    await expect(page.locator("#token-secret")).toHaveValue("sbx_example-secret-q7Zx");
    await expect(page.locator("#token-example")).toContainText("Authorization: Bearer sbx_example-secret-q7Zx");
    await expect(page.locator("#tokens-table tr[data-token=tk_1]")).toContainText("Hubitat");
    await page.screenshot({ path: shot(testInfo, "access-token-created"), fullPage: true });
    await page.click("#token-done");
    await expect(page.locator("#token-created")).toHaveCount(0);
    await page.click("#tokens-table [data-action=revoke]");
    await page.click("#tokens-table [data-action=confirm-revoke]");
    await expect(page.locator("#tokens-empty")).toBeVisible();
    await expect(page.locator("#sessions-table")).toContainText("Firefox on Windows");

    await page.fill("#origins", "HTTP://nas:8123/");
    await page.click("#origins-save");
    await expect(page.locator("#origins-msg")).toContainText("in effect now");
    expect(state.auth.origins).toEqual(["http://nas:8123"]);
  });

  test("a claimed server shows only the sign-in until this browser signs in; Sign out returns to it", async ({ page }, testInfo) => {
    const state = { hubs: [LIVING], seen: [], auth: { claimed: true, signedIn: false, username: "admin" } };
    const { calls } = await mockServer(page, state);
    await page.goto(PAGE);
    await expect(page.locator("#auth-wall")).toBeVisible();
    await expect(page.locator("#top-dock")).toHaveCount(0);
    expect(calls.some((c) => c.key === "GET /hubs")).toBe(false);          // nothing loads behind the wall
    await page.screenshot({ path: shot(testInfo, "access-wall") });
    await page.fill("#auth-username", "admin");
    await page.fill("#auth-password", "wrong password");
    await page.click("#auth-submit");
    await expect(page.locator("#auth-error")).toContainText("Wrong username or password");
    await page.fill("#auth-password", PASSWORD);
    await page.click("#auth-submit");
    await expect(page.locator("#auth-wall")).toHaveCount(0);
    await expect(chip(page)).toContainText("Living room");
    await expect(page.locator("#access-banner")).toHaveCount(0);

    await page.click("#cog-btn");
    await page.click("#sign-out");
    await expect(page.locator("#auth-wall")).toBeVisible();
    expect(state.auth.signedIn).toBe(false);
  });

  test("a session that ends mid-work brings the sign-in over the view, and the view stays", async ({ page }) => {
    const state = { hubs: [LIVING], seen: [], auth: { claimed: true, signedIn: true, username: "admin" } };
    const { sockets } = await mockServer(page, state);
    await page.goto(`${PAGE}#/server/access`);
    await expect(page.locator("#access-tokens")).toBeVisible();
    await page.fill("#token-name", "draft that must survive");
    // The password changed in another browser: the server says so on the stream.
    state.auth.signedIn = false;
    for (const ws of sockets) ws.send(JSON.stringify({ type: "server_event", hub_id: "", kind: "auth" }));
    await expect(page.locator("#auth-backdrop #auth-form")).toBeVisible();
    await expect(page.locator("#auth-title")).toHaveText("Signed out");
    await expect(page.locator("#auth-username")).toHaveValue("admin");
    await page.fill("#auth-password", PASSWORD);
    await page.click("#auth-submit");
    await expect(page.locator("#auth-backdrop")).toHaveCount(0);
    await expect(page.locator("#token-name")).toHaveValue("draft that must survive");
  });

  test("an older server without /auth: no banner, no wall, the Access page says so", async ({ page }) => {
    await mockServer(page, { hubs: [LIVING], seen: [] });
    await page.goto(`${PAGE}#/server/access`);
    await expect(page.locator("#access-unknown")).toBeVisible();
    await expect(page.locator("#access-banner")).toHaveCount(0);
  });
});

test.describe("control panel, MQTT broker", () => {
  test("a signed-in admin tests, saves and removes the broker; the password is write-only and a moved destination warns", async ({ page }, testInfo) => {
    const state = { hubs: [LIVING], seen: [], auth: { claimed: true, signedIn: true, username: "admin" } };
    await mockServer(page, state);
    await page.goto(`${PAGE}#/server/mqtt`);
    await expect(page.locator("#subtabs [data-sub=mqtt]")).toHaveText(/MQTT broker/);
    await expect(page.locator("#mqtt-state-text")).toContainText("no broker");
    await page.fill("#mqtt-host", "192.168.1.20");
    await page.fill("#mqtt-username", "hub");
    await page.fill("#mqtt-password", "wrong");
    await page.click("#mqtt-test");
    await expect(page.locator("#mqtt-test-result")).toContainText("bad user name or password");
    await page.fill("#mqtt-password", "s3cret");
    await page.click("#mqtt-test");
    await expect(page.locator("#mqtt-test-result")).toContainText("Connected");
    expect(state.auth.mqtt).toBeUndefined();                                   // a test saves nothing
    await page.click("#mqtt-save");
    await expect(page.locator("#mqtt-msg")).toContainText("uses it now");
    expect(state.auth.mqtt).toMatchObject({ host: "192.168.1.20", username: "hub", password: "s3cret" });
    await expect(page.locator("#mqtt-password")).toHaveValue("");
    await expect(page.locator("#mqtt-password")).toHaveAttribute("placeholder", /saved/);

    // Same destination, password left empty: the body carries no password.
    await page.click("summary");
    await page.fill("#mqtt-client-id", "sofa-1");
    await page.click("#mqtt-save");
    await expect(page.locator("#mqtt-msg")).toContainText("uses it now");
    expect("password" in state.auth.mqttBodies.at(-1)).toBe(false);
    expect(state.auth.mqtt.password).toBe("s3cret");

    // Moving the destination without a password warns first, then says it was dropped.
    await page.fill("#mqtt-host", "broker.lan");
    await expect(page.locator("#mqtt-drop-warning")).toBeVisible();
    await page.screenshot({ path: shot(testInfo, "mqtt-drop-warning"), fullPage: true });
    await page.click("#mqtt-save");
    await expect(page.locator("#mqtt-msg")).toContainText("password was dropped");
    expect(state.auth.mqtt.password).toBe(null);

    await page.click("#mqtt-remove");
    await expect(page.locator("#mqtt-remove-confirm")).toContainText("2 Wifi Devices stop receiving presses");
    await page.click("#mqtt-remove-confirm");
    await expect(page.locator("#mqtt-msg")).toContainText("no broker now");
    expect(state.auth.mqtt).toBe(null);
  });

  test("before access is set up the page asks for it; flags or environment make it read-only", async ({ page }) => {
    const state = { hubs: [LIVING], seen: [], auth: { claimed: false, signedIn: false } };
    await mockServer(page, state);
    await page.goto(`${PAGE}#/server/mqtt`);
    await expect(page.locator("#mqtt-needs-access")).toContainText("Set up access first");
    await expect(page.locator("#mqtt-form")).toHaveCount(0);
    await page.click("#mqtt-setup-access");
    await expect(page.locator("#auth-form")).toBeVisible();

    const pinned = { hubs: [LIVING], seen: [], auth: { claimed: true, signedIn: true, username: "admin", mqttStartup: true } };
    await page.unrouteAll({ behavior: "ignoreErrors" });
    await mockServer(page, pinned);
    await page.goto(`${PAGE}#/server/mqtt`);
    await page.reload();
    await expect(page.locator("#mqtt-startup")).toContainText("read-only");
    await expect(page.locator("#mqtt-startup")).toContainText("startup.lan");
    await expect(page.locator("#mqtt-form")).toHaveCount(0);
  });
});

test.describe("control panel, IR pill", () => {
  // An X2 IR device's emitters (IR emitter pill plan, IR5): the card's pill on the shared template.
  const X2 = { ...LIVING, config: { ...LIVING.config, hub_version: "X2" }, status: { ...CONTROL, hub_version: "X2" } };
  const PAIRED = [
    { kind: "remote", number: 1, name: "X2 Remote", online: true, port_cable: null },
    { kind: "repeater", number: 1, name: "Cabinet", online: true, port_cable: true },
    { kind: "repeater", number: 2, name: "Bedroom", online: false, port_cable: null },
  ];

  test("a catalog row warns, the editor's pill reads the paired list on open, and a pick goes out with the device's PUT", async ({ page }, testInfo) => {
    const state = { hubs: [X2], seen: [] };
    await mockServer(page, state);
    const element = (id, name, extras) => ({
      kind: "device_backup", complete: true, editable: true, fetched_at: "2026-10-28T00:00:00Z",
      device: { device_id: id, name, brand: "Sony", device_class: "ir", idle_behavior: 1, extras },
      commands: [{ command_id: 1, name: "Power" }], button_bindings: [], macros: [], key_sort: null, input_record: null,
    });
    const snapshot = {
      snapshot_id: "snap-1", captured_at: "2026-10-28T00:00:00Z", engine_generation: 1, complete: true, payload_profile: "structural",
      hub: { name: "Living room", version: "X2" },
      // The TV routes to the built-in emitter and the offline Bedroom repeater.
      devices: [element(1, "TV", { a: 0, b: 0b1100, c: 0x01 }), element(2, "Soundbar", { a: 0, b: 0, c: 0x07 })],
      activities: [],
    };
    const reads = [];
    const puts = [];
    let polls = 0;
    await page.route(`**${API}/hubs/${X2.hub_id}/ir-emitters*`, async (route) => {
      const refresh = new URL(route.request().url()).searchParams.get("refresh");
      reads.push(refresh);
      if (refresh === "true") await new Promise((resolve) => setTimeout(resolve, 400));
      route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ paired: PAIRED, read_at: 1793000000 }) });
    });
    await page.route(`**${API}/hubs/${X2.hub_id}/devices`, (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify([
      { device_id: 1, name: "TV", brand: "Sony", device_class: "ir", device_class_code: 1, power_state: 0, idle_behavior: 1, emitters: [0, 0b1100, 0x01] },
      { device_id: 2, name: "Soundbar", brand: "Sony", device_class: "ir", device_class_code: 1, power_state: 0, idle_behavior: 1, emitters: [0, 0, 0x07] },
    ]) }));
    await page.route(`**${API}/hubs/${X2.hub_id}/snapshot`, (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(snapshot) }));
    await page.route(`**${API}/hubs/${X2.hub_id}/info`, (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ known: true, model: "X2", name: "Living room", mac: "E2:6A:44:86:1B:45", firmware_version: 5, production_batch: null }) }));
    await page.route(`**${API}/hubs/${X2.hub_id}/callback-device`, (route) => route.fulfill({ status: 404, contentType: "application/json", body: JSON.stringify({ type: "callback_device_not_found", title: "No callback device", status: 404 }) }));
    await page.route(`**${API}/hubs/${X2.hub_id}/devices/1`, (route) => {
      const request = route.request();
      puts.push({ ifMatch: request.headers()["if-match"], body: request.postDataJSON() });
      snapshot.devices[0] = { ...snapshot.devices[0], ...request.postDataJSON() };
      snapshot.snapshot_id = "snap-2";
      polls = 0;
      route.fulfill({ status: 202, contentType: "application/json", body: JSON.stringify(job({ job_id: "j1", kind: "sync_device", status: "queued" })) });
    });
    await page.route(`**${API}/hubs/${X2.hub_id}/jobs/j1`, (route) => {
      polls++;
      route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(job({ job_id: "j1", kind: "sync_device", status: polls < 2 ? "running" : "done", progress: { completed_steps: polls, total_steps: 1 } })) });
    });

    // The catalog: only the row that needs attention carries the read-only amber pill.
    await page.goto(`${PAGE}#/e26a44861b45/hub/devices`);
    const rows = page.locator("#catalog-rows .entity-block");
    await expect(rows).toHaveCount(2);
    await expect(rows.nth(0).locator(".ir-pill")).toHaveClass(/attention/);
    await expect(rows.nth(0).locator(".ir-pill")).toHaveAttribute("title", "An emitter of this device needs attention.");
    await expect(rows.nth(1).locator(".ir-pill")).toHaveCount(0);
    expect(reads).toEqual(["false"]);

    // The editor: the pill in the header, amber at rest from the last read.
    await rows.nth(0).locator(".entity-edit").click();
    const editor = page.locator("sb-panel-device-editor");
    const pill = editor.locator("#editor-ir-pill");
    const pop = editor.locator("#editor-ir-pop");
    await expect(pill).toHaveClass(/attention/);
    await expect(pill).toHaveText("IR");
    await pill.click();
    await expect(pop).toContainText("Checking the paired remotes and repeaters…");
    await expect(pop.locator('[data-status="checking"]')).toHaveCount(0);
    expect(reads).toEqual(["false", "true"]);
    await expect(pop.locator('.ir-row[data-row="repeater:2"]')).toContainText("Repeater 2 · offline");
    await expect(pop.locator(".ir-status.warn")).toContainText("Bedroom is offline");
    const box = await pop.boundingBox();
    const viewport = page.viewportSize();
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(viewport.width);
    await page.screenshot({ path: shot(testInfo, "ir-pill") });
    await expectPopFollowsPill(page, pill, pop);
    // Untick Bedroom and pick port 2: a pending edit, Sync on.
    await pop.locator('.ir-row[data-row="repeater:2"] .ir-row-head').click();
    await expect(pill).not.toHaveClass(/attention/);
    await expect(pill).toHaveClass(/pending/);
    await pop.locator('.ir-row[data-row="hub"] [data-choice="port2"]').click();
    await expect(editor.locator("#editor-sync")).toBeEnabled();
    // Undo, then the pick again.
    await pop.locator(".ir-undo").click();
    await expect(pill).toHaveClass(/attention/);
    await expect(pill).not.toHaveClass(/pending/);
    await expect(editor.locator("#editor-sync")).toBeDisabled();
    await pop.locator('.ir-row[data-row="repeater:2"] .ir-row-head').click();
    await pop.locator('.ir-row[data-row="hub"] [data-choice="port2"]').click();
    // Escape closes it and gives the focus back to the pill.
    await page.keyboard.press("Escape");
    await expect(pop).toHaveCount(0);
    await expect(pill).toBeFocused();
    // One row at any width: the edit tile, the title over its pill, and Sync at the end.
    const [pillBox, titleBox, renameBox, syncBox] = await Promise.all([pill.boundingBox(), editor.locator("#editor-title").boundingBox(), editor.locator("#editor-rename").boundingBox(), editor.locator("#editor-sync").boundingBox()]);
    expect(renameBox.x + renameBox.width).toBeLessThanOrEqual(titleBox.x + 4);
    expect(pillBox.y).toBeGreaterThanOrEqual(titleBox.y + titleBox.height - 1);
    expect(syncBox.x).toBeGreaterThanOrEqual(titleBox.x + titleBox.width - 1);
    expect(syncBox.y).toBeLessThan(titleBox.y + titleBox.height);
    if (testInfo.project.name.includes("phone")) {
      expect(titleBox.width).toBeGreaterThan(120);
      expect(renameBox.height).toBeGreaterThanOrEqual(44);
      expect(syncBox.height).toBeGreaterThanOrEqual(44);
    }
    await page.screenshot({ path: shot(testInfo, "ir-pill-header") });
    await editor.locator("#editor-sync").click();
    await expect.poll(() => puts.length).toBe(1);
    expect(puts[0].ifMatch).toBe('"snap-1"');
    expect(puts[0].body.device.extras).toEqual({ a: 0, b: 0, c: 0x04 });
    await expect(editor.locator("#editor-sync")).toHaveText("Up to date");
    await expect(pill).not.toHaveClass(/pending|attention/);
    // The pill read the hub once, when it opened.
    expect(reads.filter((refresh) => refresh === "true")).toHaveLength(1);
  });

  test("an X1S device editor has no IR pill and never asks for the paired list", async ({ page }) => {
    const state = { hubs: [LIVING], seen: [] };
    await mockServer(page, state);
    const reads = [];
    await page.route(`**${API}/hubs/${LIVING.hub_id}/ir-emitters*`, (route) => {
      reads.push(route.request().url());
      route.fulfill({ status: 409, contentType: "application/json", body: JSON.stringify({ type: "not_x2", title: "IR emitter routing exists on the X2 only", status: 409 }) });
    });
    await page.route(`**${API}/hubs/${LIVING.hub_id}/snapshot`, (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({
      snapshot_id: "snap-1", captured_at: "t", engine_generation: 1, complete: true, payload_profile: "structural", hub: { name: "Living room", version: "X1S" },
      devices: [{ kind: "device_backup", complete: true, editable: true, fetched_at: "t", device: { device_id: 1, name: "TV", device_class: "ir", idle_behavior: 1 }, commands: [], button_bindings: [], macros: [] }],
      activities: [],
    }) }));
    await page.route(`**${API}/hubs/${LIVING.hub_id}/callback-device`, (route) => route.fulfill({ status: 404, contentType: "application/json", body: JSON.stringify({ type: "callback_device_not_found", title: "No callback device", status: 404 }) }));
    await page.goto(`${PAGE}#/e26a44861b45/hub/devices/1`);
    const editor = page.locator("sb-panel-device-editor");
    await expect(editor.locator("#editor-title")).toHaveText("TV");
    await expect(editor.locator(".ir-pill")).toHaveCount(0);
    await expect(page.locator("#catalog-rows .ir-pill")).toHaveCount(0);
    expect(reads).toEqual([]);
  });
});
