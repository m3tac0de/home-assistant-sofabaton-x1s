import { expect, test } from "@playwright/test";

// The "Sofabaton X" sidebar panel and the sidebar remote
// (docs/internal/sidebar-remote-plan.md), against the harness in
// tests/playwright/fixtures/sidebar-panel-harness.*.

const HARNESS = "/tests/playwright/fixtures/sidebar-panel-harness.html";
const PHONE = { width: 390, height: 844 };

async function open(page, query = "") {
  await page.goto(`${HARNESS}${query ? `?${query}` : ""}`);
  // The hub poll + the integration probe have settled once the mode button is up.
  await page.waitForFunction(() => {
    const remote = window.__sidebarHarness?.remote();
    return Boolean(remote?.entityId) && Boolean(remote.shadowRoot?.querySelector("[data-key]"));
  });
}

const panel = (page) => page.locator("sofabaton-x-panel");
const remote = (page) => page.locator("sofabaton-x-panel sofabaton-sidebar-remote");
// The options menu (docs/internal/sidebar-options-menu-plan.md): three dots in the header.
const more = (page) => panel(page).locator(".toolbar .more");
const optionsMenu = (page) => panel(page).locator(".menu.options");

/** Picks the D-pad ("wheel") or the touchpad ("touch") in the options menu and closes it. */
async function chooseFace(page, face) {
  await more(page).click();
  await optionsMenu(page).locator(`[data-face="${face}"]`).click();
  await page.keyboard.press("Escape");
  await expect(optionsMenu(page)).toHaveCount(0);
}

/** Flips one "Show on the remote" switch in the options menu and closes it. */
async function flipShow(page, key) {
  await more(page).click();
  await optionsMenu(page).locator(`[data-show="${key}"]`).click();
  await page.keyboard.press("Escape");
  await expect(optionsMenu(page)).toHaveCount(0);
}

test.use({ viewport: PHONE, hasTouch: true });

test.describe("sidebar panel", () => {
  test("unavailable hubs and missing remote entities never claim powered off or no configured hubs", async ({ page }) => {
    await open(page);
    await panel(page).locator(".hub").click();
    await panel(page).locator(".menu .mi").nth(2).click();
    await expect(remote(page).locator(".activity .name")).toHaveText("Hub unavailable");
    await expect(remote(page).locator(".app")).toHaveClass(/inert/);
    await panel(page).locator(".hub").click();
    await panel(page).locator(".menu .mi").nth(0).click();
    await expect(remote(page).locator(".activity .name")).toHaveText("Watch a movie");
    await page.evaluate(() => {
      const harness = window.__sidebarHarness;
      delete harness.hass.states[harness.remote().entityId];
      harness.push();
    });
    await expect(remote(page).locator(".notice")).toHaveText("The remote for this hub is unavailable.");
    await expect(panel(page).locator(".hub .name")).toHaveText("Souterrain");
    await page.goto(`${HARNESS}?hubs=0`);
    await expect(panel(page).locator(".content > .empty")).toHaveText("No Sofabaton hub is set up yet.");
  });

  test("Dutch drawer names and unknown-operation progress remain localized", async ({ page }) => {
    await open(page, "lang=nl");
    await expect(panel(page).locator(".tab.panel")).toHaveAccessibleName("Bedieningspaneel");
    await remote(page).locator(".pull").click();
    await expect(remote(page).getByRole("dialog")).toHaveAccessibleName("Favorieten");
    await remote(page).getByRole("tab", { name: "Macro's" }).click();
    await expect(remote(page).getByRole("dialog")).toHaveAccessibleName("Macro's");
    await remote(page).getByRole("button", { name: "Sluiten", exact: true }).click();
    await page.evaluate(() => {
      window.__sidebarHarness.remote().runtime = {
        kind: "operation_running", operation: "future_operation", label: "Backend label in English",
      };
    });
    await expect(remote(page).locator(".activity .eyebrow")).toHaveText("Bezig…");
  });

  test("a panel bundle failure explains that the Control Panel could not load", async ({ page }) => {
    await open(page, "lang=nl");
    await page.route("**/tools-card.js*", (route) => route.abort());
    await panel(page).locator(".tab.panel").click();
    await expect(panel(page).locator(".content > .empty")).toHaveText("Het bedieningspaneel kon niet worden geladen. Laad de pagina opnieuw om het nogmaals te proberen.");
    await expect(remote(page)).toBeVisible();
  });

  test("opens on the remote tab, shows the admin tabs, lists hubs in the header menu", async ({ page }) => {
    await open(page);
    await expect(panel(page).locator(".tab.remote")).toHaveClass(/active/);
    await expect(panel(page).locator(".tab.panel")).toBeVisible();
    // Phone + three hubs: the labelled strip does not fit, the tabs fall back to icons.
    await expect(panel(page).locator(".tabs")).toHaveClass(/compact/);
    await expect(panel(page).locator(".tab.remote .label")).toBeHidden();
    await expect(panel(page).locator(".hub .name")).toHaveText("Souterrain");
    await panel(page).locator(".hub").click();
    const items = panel(page).locator(".menu .mi");
    await expect(items).toHaveCount(3);
    await expect(items.nth(0)).toHaveClass(/current/);
    await expect(items.nth(2).locator(".dot")).toHaveClass(/down/);
    await items.nth(1).click();
    await expect(panel(page).locator(".hub .name")).toHaveText("Living room");
    await expect(remote(page)).toHaveJSProperty("entityId", "remote.living_room");
  });

  test("the hub menu stays on top of the remote when the theme blurs the header", async ({ page }) => {
    await open(page, "header_blur=1");
    await panel(page).locator(".hub").click();
    const item = panel(page).locator(".menu .mi").nth(1);
    await expect(item).toBeVisible();
    // A real pointer click on the item (not a programmatic one) must reach it.
    await item.click();
    await expect(panel(page).locator(".hub .name")).toHaveText("Living room");
  });

  test("a non-admin gets a plain icon + label, no tabs", async ({ page }) => {
    await open(page, "admin=0&hubs=1");
    await expect(panel(page).locator(".tab")).toHaveCount(0);
    await expect(panel(page).locator(".title .label")).toHaveText("Virtual Remote");
    await expect(panel(page).locator(".tabs")).not.toHaveClass(/compact/);
    await expect(remote(page)).toBeVisible();
    // Three hubs on a phone: beside the hub chip and the options menu's dots the label
    // does not fit, so the title keeps only its icon.
    await open(page, "admin=0");
    await expect(panel(page).locator(".tabs")).toHaveClass(/compact/);
    await expect(panel(page).locator(".tabs > .title .label")).toBeHidden();
    await expect(panel(page).locator(".tabs > .title ha-icon")).toBeVisible();
  });

  test("a wide header shows the tab labels; a single hub hides the hub picker", async ({ page }) => {
    await page.setViewportSize({ width: 1024, height: 800 });
    await open(page);
    await expect(panel(page).locator(".tabs")).not.toHaveClass(/compact/);
    await expect(panel(page).locator(".tab.remote .label")).toHaveText("Virtual Remote");
    await expect(panel(page).locator(".tab.panel .label")).toHaveText("Control Panel");
    await expect(panel(page).locator(".hub")).toHaveCount(1);
    await open(page, "hubs=1");
    await expect(panel(page).locator(".hub")).toHaveCount(0);
    await expect(remote(page)).toHaveJSProperty("entityId", "remote.souterrain");
  });

  for (const [name, query] of [["menu button", ""], ["back arrow", "path=/control-panel"], ["single hub", "hubs=1"]]) {
    test(`the tab labels settle at every width (${name}), no flicker in the band where they drop`, async ({ page }) => {
      // The strip's share of the row and the labelled probe must both be the same width in
      // either mode; when one of them was not, the labels flickered endlessly in a 16px band.
      await page.setViewportSize({ width: 640, height: 800 });
      await page.goto(`${HARNESS}${query ? `?${query}` : ""}`);
      // `.toolbar .tabs`: the control panel subview has a tab strip of its own inside.
      await expect(panel(page).locator(".toolbar .tabs")).not.toHaveClass(/compact/);
      await page.evaluate(() => {
        const tabs = document.querySelector("sofabaton-x-panel").shadowRoot.querySelector(".toolbar .tabs");
        window.__compactFlips = 0;
        let last = tabs.classList.contains("compact");
        new MutationObserver(() => {
          const now = tabs.classList.contains("compact");
          if (now !== last) { window.__compactFlips += 1; last = now; }
        }).observe(tabs, { attributes: true, attributeFilter: ["class"] });
      });
      let dropped = false;
      for (let width = 640; width >= 340; width -= 6) {
        await page.setViewportSize({ width, height: 800 });
        await page.waitForTimeout(100);
        const flips = await page.evaluate(() => { const n = window.__compactFlips; window.__compactFlips = 0; return n; });
        expect(flips, `compact flips at ${width}px`).toBeLessThanOrEqual(1);
        if (flips === 1) dropped = true;
      }
      expect(dropped).toBe(true);
      await expect(panel(page).locator(".toolbar .tabs")).toHaveClass(/compact/);
    });
  }

  test("X1S: unbound keys are ghosts, the rocker with every segment unbound fades as one", async ({ page }) => {
    await open(page);
    const r = remote(page);
    for (const id of [181, 183, 186, 193]) {
      await expect(r.locator(`[data-key="${id}"]`)).toHaveClass(/off/);
      await expect(r.locator(`[data-key="${id}"]`)).toHaveAttribute("aria-disabled", "true");
    }
    await expect(r.locator(".pill.ch")).toHaveClass(/off/);
    await expect(r.locator(".pill.vol")).not.toHaveClass(/off/);
    await expect(r.locator(".numtoggle")).toHaveCount(0);
    await expect(r.locator(".orbit")).toHaveCount(0);
    await expect(r.locator(".orbit.abc")).toHaveCount(0);
    await expect(r.locator(".media .pill.single [data-key='188']")).toHaveCount(1);
  });

  test("X2: pause, DVR/EXIT, A/B/C and the number pad flip", async ({ page }) => {
    await open(page, "hub=x2");
    const r = remote(page);
    await expect(r.locator(".media .pill [data-key='156']")).toHaveCount(1);
    await expect(r.locator(".media .pill [data-key='188']")).toHaveCount(1);
    await expect(r.locator(".orbit.dvr")).toHaveCount(1);
    await expect(r.locator(".orbit.exit")).toHaveCount(1);
    await expect(r.locator(".orbit.abc")).toHaveCount(3);
    await expect(r.locator("[data-key='157']")).toHaveCount(1);
    await r.locator(".numtoggle").click();
    await expect(r.locator(".wheel")).toHaveClass(/flipped/);
    await expect(r.locator(".numpad [data-key]")).toHaveCount(12);
    await expect(r.locator(".numpad [data-key='160']")).toHaveClass(/off/);
    await expect(r.locator(".numtoggle")).toBeHidden();
    await r.locator(".rockers").click({ position: { x: 5, y: 5 } });
    await expect(r.locator(".wheel")).not.toHaveClass(/flipped/);
  });

  test("re-attached (HA parks a background panel): one send per tap, and the layout still follows the size", async ({ page }) => {
    await open(page, "switch_ms=200");
    const r = remote(page);
    // HA detaches the panel element after a while in a background tab and
    // puts the same element back on return.
    await page.evaluate(() => {
      const element = window.__sidebarHarness.panel();
      const parent = element.parentNode;
      const next = element.nextSibling;
      element.remove();
      parent.insertBefore(element, next);
    });
    const calls = () => page.evaluate(() => window.__sidebarHarness.serviceCalls.map((c) => c.data));
    await r.locator("[data-key='176']").click();
    await expect.poll(calls).toEqual([{ entity_id: "remote.souterrain", command: 176, device: 101 }]);
    await page.waitForTimeout(300);
    expect(await calls()).toHaveLength(1);
    await page.setViewportSize({ width: 844, height: 390 });
    await expect(r.locator(".app")).toHaveClass(/landscape/);
  });

  test("a tap sends the key in the activity's scope; a held arrow repeats; a bound long-press fires its pair", async ({ page }) => {
    await open(page, "switch_ms=200");
    const r = remote(page);
    const calls = () => page.evaluate(() => window.__sidebarHarness.serviceCalls.map((c) => c.data));
    await r.locator("[data-key='176']").click();
    await expect.poll(calls).toEqual([{ entity_id: "remote.souterrain", command: 176, device: 101 }]);
    // Hold right for ~1s: the first repeat lands at 400ms, then every 250ms.
    // The arrow keys are quadrants of the disc: aim at the chevron, not the box centre (that is OK).
    const right = r.locator("[data-key='177'] ha-icon");
    const box = await right.boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.waitForTimeout(1000);
    await page.mouse.up();
    const after = await calls();
    const repeats = after.filter((c) => c.command === 177).length;
    expect(repeats).toBeGreaterThanOrEqual(2);
    expect(repeats).toBeLessThanOrEqual(4);
    // Volume up carries a long-press binding on activity 101: holding sends the pair once, no repeat, no tap.
    const volup = r.locator("[data-key='182']");
    const vbox = await volup.boundingBox();
    await page.mouse.move(vbox.x + vbox.width / 2, vbox.y + vbox.height / 2);
    await page.mouse.down();
    await page.waitForTimeout(900);
    await page.mouse.up();
    const pair = (await calls()).filter((c) => c.device === 2);
    expect(pair).toEqual([{ entity_id: "remote.souterrain", command: 22, device: 2 }]);
    expect((await calls()).filter((c) => c.command === 182)).toEqual([]);
  });

  test("the touchpad face: a tap anywhere is OK, a swipe sends its direction, a held swipe repeats, the face is remembered", async ({ page }) => {
    await open(page, "switch_ms=200");
    let r = remote(page);
    const commands = () => page.evaluate(() => window.__sidebarHarness.serviceCalls.map((c) => c.data.command));
    await expect(r.locator(".touchpad")).toBeHidden();
    await more(page).click();
    await expect(optionsMenu(page).locator("[data-face='wheel']")).toHaveAttribute("aria-checked", "true");
    await expect(optionsMenu(page).locator("[data-face='touch']")).toHaveAttribute("aria-checked", "false");
    await page.keyboard.press("Escape");
    await chooseFace(page, "touch");
    await expect(r.locator(".wheel")).toHaveClass(/touch/);
    await expect(r.locator(".touchpad")).toBeVisible();
    await expect(r.locator(".dir.up")).toBeHidden();
    // No tap highlight: a phone's WebView paints it over the pad's whole box (desktop never shows it).
    await expect(r.locator(".touchpad")).toHaveCSS("-webkit-tap-highlight-color", "rgba(0, 0, 0, 0)");
    const box = await r.locator(".touchpad").boundingBox();
    const at = (fx, fy) => [box.x + box.width * fx, box.y + box.height * fy];
    // A tap well away from the OK label is still OK.
    await page.mouse.click(...at(0.85, 0.2));
    await expect.poll(commands).toEqual([176]);
    // A swipe left, started on the right half.
    await page.mouse.move(...at(0.75, 0.5));
    await page.mouse.down();
    await page.mouse.move(...at(0.4, 0.55), { steps: 6 });
    await page.mouse.up();
    await expect.poll(commands).toEqual([176, 175]);
    // A small wobble is still a tap, not a swipe.
    await page.mouse.move(...at(0.3, 0.7));
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.3 + 6, box.y + box.height * 0.7 + 4, { steps: 3 });
    await page.mouse.up();
    await expect.poll(commands).toEqual([176, 175, 176]);
    // A swipe up held at its end repeats like a held arrow: the swipe, then every 250 ms after 400 ms.
    await page.mouse.move(...at(0.5, 0.8));
    await page.mouse.down();
    await page.mouse.move(...at(0.5, 0.45), { steps: 6 });
    await expect(r.locator(".touchpad")).toHaveAttribute("data-dir", "up");
    await page.waitForTimeout(1000);
    await page.mouse.up();
    await expect(r.locator(".touchpad")).not.toHaveAttribute("data-dir", /./);
    const ups = (await commands()).filter((c) => c === 174).length;
    expect(ups).toBeGreaterThanOrEqual(3);
    expect(ups).toBeLessThanOrEqual(5);
    // The face is this browser's choice: it is back after a reload, and the menu returns the D-pad.
    await open(page, "switch_ms=200");
    r = remote(page);
    await expect(r.locator(".wheel")).toHaveClass(/touch/);
    await chooseFace(page, "wheel");
    await expect(r.locator(".wheel")).not.toHaveClass(/touch/);
    await expect(r.locator(".dir.up")).toBeVisible();
    await expect(r.locator(".touchpad")).toBeHidden();
  });

  test("a touchpad step is marked by a wave towards its edge, one per step, red when refused; a tap keeps the ring", async ({ page }) => {
    await open(page, "switch_ms=200");
    const r = remote(page);
    await chooseFace(page, "touch");
    // Record the marks the remote adds: waves with their direction, rings, and the failed ones.
    await page.evaluate(() => {
      const app = window.__sidebarHarness.remote().shadowRoot.querySelector(".app");
      window.__marks = [];
      new MutationObserver((records) => {
        for (const record of records) for (const node of record.addedNodes) {
          const err = node.classList?.contains("err") ? ":err" : "";
          if (node.classList?.contains("wave")) window.__marks.push(`wave:${node.dataset.dir}${err}`);
          else if (node.classList?.contains("ring")) window.__marks.push(`ring${err}`);
        }
      }).observe(app, { childList: true, subtree: true });
    });
    const marks = () => page.evaluate(() => window.__marks.slice());
    const commands = () => page.evaluate(() => window.__sidebarHarness.serviceCalls.map((c) => c.data.command));
    const box = await r.locator(".touchpad").boundingBox();
    const at = (fx, fy) => [box.x + box.width * fx, box.y + box.height * fy];
    const swipe = async (from, to, holdMs = 0) => {
      await page.mouse.move(...from);
      await page.mouse.down();
      await page.mouse.move(...to, { steps: 6 });
      if (holdMs) await page.waitForTimeout(holdMs);
      await page.mouse.up();
    };

    await swipe(at(0.3, 0.5), at(0.7, 0.5));
    // Half way through, the wave has left the centre towards the right edge.
    const shift = await page.evaluate(() => {
      const root = window.__sidebarHarness.remote().shadowRoot;
      const wave = [...root.querySelectorAll(".wave")].pop();
      // Its travel (the fade runs beside it on its own timing).
      const animations = wave.getAnimations();
      for (const a of animations) a.pause();
      const animation = animations.find((a) => a.animationName === "wave");
      animation.currentTime = 260;
      const w = wave.getBoundingClientRect();
      const p = root.querySelector(".touchpad").getBoundingClientRect();
      // At its end the crest is a little past the pad's rim (1.15 x the radius).
      animation.currentTime = 519;
      const end = wave.getBoundingClientRect();
      return {
        dx: w.left + w.width / 2 - (p.left + p.width / 2),
        dy: w.top + w.height / 2 - (p.top + p.height / 2),
        past: (end.right - (p.left + p.width / 2)) / (p.width / 2),
      };
    });
    expect(shift.dx).toBeGreaterThan(10);
    expect(Math.abs(shift.dy)).toBeLessThan(3);
    expect(shift.past).toBeGreaterThan(1.1);
    expect(shift.past).toBeLessThan(1.2);
    // Straight after one another: a swipe right after the last one must count too (the
    // wheel used to tilt back in 3D, and the hit test missed the pad meanwhile).
    await swipe(at(0.5, 0.3), at(0.5, 0.7));
    await swipe(at(0.7, 0.5), at(0.3, 0.5));
    await swipe(at(0.5, 0.7), at(0.5, 0.3));
    await expect.poll(marks).toEqual(["wave:right", "wave:down", "wave:left", "wave:up"]);
    expect(await commands()).toEqual([177, 178, 175, 174]);

    // A tap is a press: the ring from the fingertip, no wave.
    await page.mouse.click(...at(0.8, 0.25));
    await expect.poll(marks).toEqual(["wave:right", "wave:down", "wave:left", "wave:up", "ring"]);

    // A held swipe: one wave per step sent, repeats included.
    const before = (await marks()).length;
    await swipe(at(0.5, 0.75), at(0.5, 0.4), 900);
    const ups = (await commands()).filter((c) => c === 174).length - 1;
    const upWaves = (await marks()).slice(before).filter((m) => m === "wave:up").length;
    expect(ups).toBeGreaterThanOrEqual(3);
    expect(upWaves).toBe(ups);

    // A refused step: its wave turns red, no red ring.
    await page.evaluate(() => window.__sidebarHarness.failSends(true));
    const start = (await marks()).length;
    await swipe(at(0.7, 0.5), at(0.3, 0.5));
    await expect.poll(async () => (await marks()).slice(start)).toEqual(["wave:left", "wave:left:err"]);
  });

  test("powered off, the touchpad is as dead as the D-pad: no press, no focus, nothing sent", async ({ page }) => {
    await page.addInitScript(() => window.localStorage.setItem("sofabaton_x1s:sidebar:face", "touch"));
    await open(page, "scenario=off");
    const r = remote(page);
    const pad = r.locator(".touchpad");
    await expect(pad).toBeVisible();
    await expect(pad).toHaveClass(/dead/);
    await expect(pad).toHaveAttribute("tabindex", "-1");
    await expect(pad).toHaveAttribute("aria-disabled", "true");
    await expect(pad).toHaveCSS("cursor", "default");
    const sends = () => page.evaluate(() => window.__sidebarHarness.serviceCalls.length);
    const before = await sends();
    const box = await pad.boundingBox();
    await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.5);
    await page.mouse.down();
    await expect(pad).not.toHaveClass(/pressed/);
    await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.15, { steps: 6 });
    await page.mouse.up();
    await page.mouse.click(box.x + box.width * 0.7, box.y + box.height * 0.7);
    expect(await sends()).toBe(before);
    await expect(r.locator(".wave, .ring")).toHaveCount(0);
  });

  test("X2: the number pad flips over the touchpad face, and the touchpad is back when it closes", async ({ page }) => {
    await open(page, "hub=x2");
    const r = remote(page);
    await chooseFace(page, "touch");
    await expect(r.locator(".touchpad")).toBeVisible();
    await expect(r.locator(".orbit.exit")).toBeVisible();
    await r.locator(".numtoggle").click();
    await expect(r.locator(".wheel")).toHaveClass(/flipped/);
    await expect(r.locator(".numpad [data-key]")).toHaveCount(12);
    await expect(r.locator(".touchpad")).toBeHidden();
    await r.locator(".rockers").click({ position: { x: 5, y: 5 } });
    await expect(r.locator(".wheel")).not.toHaveClass(/flipped/);
    await expect(r.locator(".touchpad")).toBeVisible();
    await page.waitForTimeout(400);
    await expect(panel(page)).toHaveScreenshot("sidebar-x2-touchpad.png");
  });

  // The tilt lighting (a gradient on the wheel disc / the rocker pill) fades out after
  // release. Its angle must stay on the pressed edge for the whole fade: clearing it with
  // the tilt attribute snapped the light to the default edge mid-fade and read as a flash.
  const LIGHT_CASES = [
    { name: "wheel", press: ".dir.up ha-icon", host: ".wheel", layer: ".disc" },
    { name: "wheel", press: ".dir.left ha-icon", host: ".wheel", layer: ".disc" },
    { name: "wheel", press: ".dir.right ha-icon", host: ".wheel", layer: ".disc" },
    { name: "wheel", press: ".dir.down ha-icon", host: ".wheel", layer: ".disc" },
    { name: "volume rocker", press: ".pill.vol .seg:first-child", host: ".pill.vol", layer: null },
    { name: "volume rocker", press: ".pill.vol .seg:last-child", host: ".pill.vol", layer: null },
  ];
  for (const c of LIGHT_CASES) {
    test(`${c.name} lighting keeps its direction while it fades after release (${c.press})`, async ({ page }) => {
      await page.emulateMedia({ reducedMotion: "no-preference" });
      await open(page, "hub=x2");
      const r = remote(page);
      const host = r.locator(c.host);
      await r.locator(c.press).hover();
      await page.mouse.down();
      await expect(host).toHaveAttribute("data-tilt", /left|right|up|down/);
      const heldState = await host.evaluate((el, layer) => {
        for (const a of el.getAnimations({ subtree: true })) a.finish();
        const target = layer ? el.querySelector(layer) : el;
        const style = getComputedStyle(target, "::before");
        return { paint: style.backgroundImage, opacity: Number(style.opacity) };
      }, c.layer);
      expect(heldState.paint).not.toBe("none");
      expect(heldState.opacity).toBe(1);
      await page.mouse.up();
      await expect(host).not.toHaveAttribute("data-tilt");
      const fading = await host.evaluate((el, layer) => {
        for (const a of el.getAnimations({ subtree: true })) {
          a.pause();
          a.currentTime = Number(a.effect.getTiming().duration) / 2;
        }
        const target = layer ? el.querySelector(layer) : el;
        const style = getComputedStyle(target, "::before");
        return { paint: style.backgroundImage, opacity: Number(style.opacity) };
      }, c.layer);
      expect(fading.opacity).toBeGreaterThan(0);
      expect(fading.opacity).toBeLessThan(1);
      expect(fading.paint, "the fading light must not swing to another edge").toBe(heldState.paint);
      await host.evaluate((el) => {
        for (const a of el.getAnimations({ subtree: true })) a.finish();
      });
      await expect(host).toHaveCSS("transform", "none");
      const rested = await host.evaluate((el, layer) => {
        const target = layer ? el.querySelector(layer) : el;
        return getComputedStyle(target, "::before").opacity;
      }, c.layer);
      expect(rested).toBe("0");
    });
  }

  test("drawer items sink on press and ring above the sheet from the tap point; a drifted release sends nothing", async ({ page }) => {
    await open(page);
    const r = remote(page);
    const calls = () => page.evaluate(() => window.__sidebarHarness.serviceCalls.length);
    await r.locator(".pull").click();
    await expect(r.locator(".app")).toHaveClass(/open/);
    const tile = r.locator(".tile").first();
    // hover() waits for the sheet's slide-in to settle before the raw mouse.down below.
    await tile.hover();
    const box = await tile.boundingBox();
    // Press near the tile's right end (short of its pin): the ring must start there, a key's size, not from the whole tile.
    const x = box.x + box.width - 80;
    const y = box.y + box.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await expect(tile).toHaveClass(/pressed/);
    await page.mouse.up();
    await expect(tile).not.toHaveClass(/pressed/);
    const ring = await r.locator(".ring").first().evaluate((el) => {
      const b = el.getBoundingClientRect();
      const sheet = el.parentElement.querySelector(".sheet");
      return { z: Number(getComputedStyle(el).zIndex), sheetZ: Number(getComputedStyle(sheet).zIndex), w: el.offsetWidth, cx: b.x + b.width / 2, cy: b.y + b.height / 2 };
    });
    expect(ring.z).toBeGreaterThan(ring.sheetZ);
    expect(ring.w).toBe(92);
    expect(Math.abs(ring.cx - x)).toBeLessThanOrEqual(2);
    expect(Math.abs(ring.cy - y)).toBeLessThanOrEqual(2);
    await expect.poll(calls).toBe(1);
    // A press that leaves the tile before release sinks and un-sinks without sending.
    await page.mouse.move(box.x + 10, y);
    await page.mouse.down();
    await expect(tile).toHaveClass(/pressed/);
    await page.mouse.move(box.x + 10, box.y + box.height + 60);
    await expect(tile).not.toHaveClass(/pressed/);
    await page.mouse.up();
    await page.waitForTimeout(100);
    expect(await calls()).toBe(1);
    // The activity rows sink too.
    await r.locator(".close").click();
    await r.locator(".activity .text").click();
    const row = r.locator(".row", { hasText: "Watch TV" });
    await row.hover();
    const rb = await row.boundingBox();
    await page.mouse.move(rb.x + rb.width / 2, rb.y + rb.height / 2);
    await page.mouse.down();
    await expect(row).toHaveClass(/pressed/);
    // The release is the pick: the sheet closes and the rows go with it.
    await page.mouse.up();
    await expect(r.locator(".app")).not.toHaveClass(/open/);
    await expect(r.locator(".activity .eyebrow")).toContainText("Starting");
  });

  test("pins put two favorites or macros on the dock per activity; a full dock pins nothing more", async ({ page }) => {
    await open(page, "switch_ms=300");
    const r = remote(page);
    const sent = () => page.evaluate(() => window.__sidebarHarness.serviceCalls.map((c) => c.data));
    await expect(r.locator(".dock .sc")).toHaveCount(0);
    await r.locator(".pull").click();
    // A phone fits one favorite per row, in the hub's order.
    const tiles = r.locator(".grid .tile");
    await expect(tiles.locator("b")).toHaveText(["Netflix", "YouTube", "HDMI 1", "Night mode", "Disney+", "Scene: Movie"]);
    // Measured once the sheet has slid in, both tiles in one frame (two boundingBox calls can straddle the slide).
    await expect(r.locator(".sheet:not(.dsheet)")).toHaveCSS("transform", "none");
    const [first, second] = await tiles.evaluateAll((els) => els.slice(0, 2).map((el) => {
      const b = el.getBoundingClientRect();
      return { top: b.top, bottom: b.bottom };
    }));
    expect(second.top).toBeGreaterThanOrEqual(first.bottom);
    // The pin pins: it sends nothing, and a pinned item's pin says so (and opens its options).
    const netflix = r.getByRole("button", { name: "Pin Netflix to the dock" });
    await netflix.click();
    const netflixPinned = r.getByRole("button", { name: "Netflix, pinned to the dock" });
    await expect(netflixPinned).toHaveAttribute("aria-haspopup", "dialog");
    await r.getByRole("tab", { name: "Macros" }).click();
    await r.getByRole("button", { name: "Pin Movie night to the dock" }).click();
    await r.getByRole("tab", { name: "Favorites" }).click();
    // Both sides taken: the other pins dim and do nothing.
    const youtube = r.getByRole("button", { name: "Pin YouTube to the dock" });
    await expect(youtube).toHaveAttribute("aria-disabled", "true");
    await expect(youtube).toHaveAttribute("title", "The dock is full");
    await youtube.click({ force: true });
    await expect(youtube).toBeVisible();
    await expect(r.locator(".app")).not.toHaveClass(/dock-open/);
    // A pinned item's pin opens the shortcut's drawer, stacked on the sheet,
    // which goes inert under a scrim of its own.
    await netflixPinned.click();
    const drawer = r.locator(".dsheet");
    await expect(r.locator(".app")).toHaveClass(/dock-open/);
    await expect(r.locator(".app")).toHaveClass(/(^|\s)open(\s|$)/);
    await expect(r.locator(".sheet:not(.dsheet)")).toHaveAttribute("inert", "");
    await expect(r.locator(".dscrim")).toHaveCSS("opacity", "1");
    await expect(drawer.locator(".phead .name")).toHaveText("Netflix");
    // Unpinning frees the side for the next pin, and lands back on the sheet, on the pin.
    await drawer.getByRole("button", { name: "Unpin" }).click();
    await expect(r.locator(".app")).not.toHaveClass(/dock-open/);
    await expect(r.locator(".app")).toHaveClass(/(^|\s)open(\s|$)/);
    await expect(netflix).toBeFocused();
    await youtube.click();
    await expect(r.getByRole("button", { name: "YouTube, pinned to the dock" })).toBeVisible();
    expect(await sent()).toEqual([]);
    await r.locator(".sheet .close").first().click();
    // The dock: the favorite's guessed icon; a tap sends it like the sheet does.
    const left = r.locator(".dock .sc.left");
    const right = r.locator(".dock .sc.right");
    await expect(left).toHaveAttribute("aria-label", "YouTube");
    await expect(right).toHaveAttribute("aria-label", "Movie night");
    await expect(left.locator("ha-icon")).toHaveJSProperty("icon", "mdi:youtube");
    await left.click();
    await expect.poll(sent).toEqual([{ entity_id: "remote.souterrain", command: 601, device: 3 }]);
    // Nothing hides behind the dock: a hold is a tap, a right-click opens nothing.
    const box = await left.boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.waitForTimeout(700);
    await page.mouse.up();
    await expect.poll(async () => (await sent()).length).toBe(2);
    await left.click({ button: "right" });
    await expect(r.locator(".app")).not.toHaveClass(/dock-open/);
    expect(await sent()).toHaveLength(2);
    // The options are on the pin: the same sheet look and motion as the favorites.
    await r.locator(".pull").click();
    const youtubePinned = r.getByRole("button", { name: "YouTube, pinned to the dock" });
    await youtubePinned.click();
    await expect(r.locator(".app")).toHaveClass(/dock-open/);
    const motion = await drawer.evaluate((el) => {
      const main = el.parentElement.querySelector(".sheet:not(.dsheet)");
      return [getComputedStyle(el).transition, getComputedStyle(main).transition];
    });
    expect(motion[0]).toBe(motion[1]);
    await expect(drawer.locator(".phead .name")).toHaveText("YouTube");
    await expect(drawer.locator(".phead .owner")).toHaveText("Apple TV");
    // HA's icon selector: the automatic icon is its placeholder, a picked one replaces it.
    const field = drawer.getByRole("textbox", { name: "Icon" });
    await expect(field).toHaveAttribute("placeholder", "mdi:youtube");
    await field.fill("mdi:fan");
    await field.press("Enter");
    await expect(left.locator("ha-icon")).toHaveJSProperty("icon", "mdi:fan");
    // Swap sides moves the held shortcut, trading places; the drawer stays on the shortcut it was opened for.
    const swap = drawer.getByRole("button", { name: "Swap sides" });
    // The drawer covers the dock: the swap button's filled dot says which side the shortcut is on.
    await expect(swap.locator(".dot")).toHaveClass([/(^|\s)on(\s|$)/, /^\s*dot\s*$/]);
    await expect(swap).toHaveAttribute("aria-description", "On the left");
    await swap.click();
    await expect(swap.locator(".dot")).toHaveClass([/^\s*dot\s*$/, /(^|\s)on(\s|$)/]);
    await expect(swap).toHaveAttribute("aria-description", "On the right");
    await expect(right).toHaveAttribute("aria-label", "YouTube");
    await expect(left).toHaveAttribute("aria-label", "Movie night");
    await expect(drawer.locator(".phead .name")).toHaveText("YouTube");
    await swap.click();
    await expect(left).toHaveAttribute("aria-label", "YouTube");
    await swap.click();
    await expect(right).toHaveAttribute("aria-label", "YouTube");
    await page.keyboard.press("Escape");
    // Escape closes the drawer only, back on the pin that opened it.
    await expect(r.locator(".app")).not.toHaveClass(/dock-open/);
    await expect(r.locator(".app")).toHaveClass(/(^|\s)open(\s|$)/);
    await expect(youtubePinned).toBeFocused();
    // A macro has no device line: it lives in the one activity. The drawer's own scrim closes it too.
    await r.getByRole("tab", { name: "Macros" }).click();
    await r.getByRole("button", { name: "Movie night, pinned to the dock" }).click();
    await expect(drawer.locator(".phead .name")).toHaveText("Movie night");
    await expect(drawer.locator(".phead .owner")).toHaveCount(0);
    await r.locator(".dscrim").click({ position: { x: 20, y: 20 } });
    await expect(r.locator(".app")).not.toHaveClass(/dock-open/);
    await expect(r.locator(".app")).toHaveClass(/(^|\s)open(\s|$)/);
    // Kept in this browser across reloads; another activity has its own (empty) dock.
    await open(page, "switch_ms=300");
    await expect(remote(page).locator(".dock .sc")).toHaveCount(2);
    await expect(remote(page).locator(".dock .sc.right ha-icon")).toHaveJSProperty("icon", "mdi:fan");
    await remote(page).locator(".activity .text").click();
    await remote(page).locator(".row", { hasText: "Watch TV" }).click();
    await expect(remote(page).locator(".activity .name span").first()).toHaveText("Watch TV");
    await expect(remote(page).locator(".dock .sc")).toHaveCount(0);
  });

  test("device mode pins the device's commands; the pinned pin's drawer unpins and empties the side", async ({ page }) => {
    await open(page);
    const r = remote(page);
    await r.locator(".mode").click();
    await r.locator(".pull").click();
    await r.locator(".row", { hasText: "Television" }).click();
    await r.locator(".pull").click();
    await r.getByRole("button", { name: "Pin Sleep to the dock" }).click();
    await r.locator(".sheet .close").first().click();
    const shortcut = r.locator(".dock .sc.left");
    await expect(shortcut.locator("ha-icon")).toHaveJSProperty("icon", "mdi:sleep");
    await shortcut.click();
    await expect.poll(() => page.evaluate(() => window.__sidebarHarness.serviceCalls.map((c) => c.data)))
      .toEqual([{ entity_id: "remote.souterrain", command: 13, device: 1 }]);
    await r.locator(".pull").click();
    await r.getByRole("button", { name: "Sleep, pinned to the dock" }).click();
    await expect(r.locator(".app")).toHaveClass(/dock-open/);
    await expect(r.locator(".dsheet .phead .owner")).toHaveCount(0);
    await r.locator(".dsheet").getByRole("button", { name: "Unpin" }).click();
    await expect(r.locator(".app")).not.toHaveClass(/dock-open/);
    await expect(r.getByRole("button", { name: "Pin Sleep to the dock" })).toBeFocused();
    await r.locator(".sheet .close").first().click();
    await expect(r.locator(".dock .sc")).toHaveCount(0);
  });

  test("the activity picker starts an activity and the remote veils until the hub reports it", async ({ page }) => {
    await open(page, "switch_ms=700");
    const r = remote(page);
    await r.locator(".activity .text").click();
    await expect(r.locator(".segs .s.active")).toHaveText("Activities");
    await r.locator(".row", { hasText: "Watch TV" }).click();
    await expect(r.locator(".app")).toHaveClass(/busy/);
    await expect(r.locator(".activity .eyebrow")).toContainText("Starting");
    await expect(r.locator("[data-key='176']")).not.toBeEnabled({ timeout: 100 }).catch(() => {});
    await expect(r.locator(".app")).not.toHaveClass(/busy/, { timeout: 3000 });
    await expect(r.locator(".activity .name span").first()).toHaveText("Watch TV");
    // All off is the power disc beside the selector, not a row in the sheet.
    await expect(r.locator(".phead")).toHaveCount(0);
    await expect(r.locator(".power")).toHaveAttribute("aria-label", "All off");
    await r.locator(".power").click();
    await expect(r.locator(".app")).toHaveClass(/busy/);
    await expect(r.locator(".app")).not.toHaveClass(/busy/, { timeout: 3000 });
    await expect(r.locator(".activity .name span").first()).toHaveText("Powered Off");
    await expect(r.locator(".power")).toHaveCount(0);
  });

  test("device mode: pick a device, its commands sheet, the power key", async ({ page }) => {
    await open(page);
    const r = remote(page);
    await r.locator(".mode").click();
    await r.locator(".pull").click();
    await expect(r.locator(".segs .s.active")).toHaveText("Devices");
    await r.locator(".row", { hasText: "Television" }).click();
    await expect(r.locator(".activity .name span").first()).toHaveText("Television");
    await expect(r.locator(".power")).toBeVisible();
    await r.locator(".pull").click();
    await expect(r.locator(".phead .eyebrow")).toHaveText("Television");
    await expect(r.locator(".lrow")).toHaveCount(4);
    await r.locator(".filter input").fill("sleep");
    await expect(r.locator(".lrow")).toHaveCount(1);
    await r.locator(".lrow").click();
    const calls = await page.evaluate(() => window.__sidebarHarness.serviceCalls.map((c) => c.data));
    expect(calls).toEqual([{ entity_id: "remote.souterrain", command: 13, device: 1 }]);
    // The view is remembered per hub: reopening lands on that device again.
    await open(page);
    await expect(remote(page).locator(".activity .name span").first()).toHaveText("Television");
    await expect(remote(page).locator(".power")).toBeVisible();
    // ... and back to activities once the user flips the mode.
    await remote(page).locator(".mode").click();
    await open(page);
    await expect(remote(page).locator(".activity .eyebrow")).toContainText("Activity");
    await expect(remote(page).locator(".activity .name span").first()).toHaveText("Watch a movie");
  });

  test("the selector sheet is an Activities | Devices picker; a pick from the other tab switches the mode", async ({ page }) => {
    await open(page);
    const r = remote(page);
    // Activity mode: both tabs, Activities selected, the running activity marked.
    await r.locator(".activity .text").click();
    const tabs = r.locator(".segs [role='tab']");
    await expect(tabs).toHaveText(["Activities", "Devices"]);
    await expect(tabs.nth(0)).toHaveClass(/active/);
    await expect(r.locator(".row.current")).toHaveText(/Watch a movie/);
    // The Devices tab lists the devices (none marked yet); picking one puts the remote in device mode.
    await tabs.nth(1).click();
    await expect(tabs.nth(1)).toHaveClass(/active/);
    await expect(r.locator(".row.current")).toHaveCount(0);
    await r.locator(".row", { hasText: "Television" }).click();
    await expect(r.locator(".app")).not.toHaveClass(/open/);
    await expect(r.locator(".app")).toHaveAttribute("data-mode", "device");
    await expect(r.locator(".activity .name span").first()).toHaveText("Television");
    // Device mode: the selector opens on the Devices tab with that device marked.
    await r.locator(".activity .text").click();
    await expect(r.locator(".segs [role='tab']").nth(1)).toHaveClass(/active/);
    await expect(r.locator(".row.current")).toHaveText(/Television/);
    // Picking an activity from the first tab brings the remote back to activity mode.
    await r.locator(".segs [role='tab']").nth(0).click();
    await r.locator(".row", { hasText: "Watch TV" }).click();
    await expect(r.locator(".app")).toHaveAttribute("data-mode", "activity");
    await expect(r.locator(".activity .eyebrow")).toContainText("Starting");
    // The pull handle still opens Favorites | Macros in activity mode.
    await expect(r.locator(".app")).not.toHaveClass(/busy/, { timeout: 3000 });
    await r.locator(".pull").click();
    await expect(r.locator(".segs [role='tab']")).toHaveText(["Favorites", "Macros"]);
  });

  test("a long-running integration operation veils the remote with its label", async ({ page }) => {
    await open(page, "runtime=operation");
    const r = remote(page);
    await expect(r.locator(".app")).toHaveClass(/inert/);
    await expect(r.locator(".activity .eyebrow")).toContainText("Refreshing hub cache");
    await expect(panel(page).locator(".hub .dot")).toHaveClass(/busy/);
  });

  test("the Control Panel tab swaps in the control panel and the Virtual Remote tab brings the remote back", async ({ page }) => {
    await open(page);
    await panel(page).locator(".tab.panel").click();
    await expect(panel(page).locator("sofabaton-control-panel")).toHaveCount(1, { timeout: 15000 });
    await expect(panel(page).locator(".tab.panel")).toHaveClass(/active/);
    await expect(panel(page).locator(".tab.remote")).not.toHaveClass(/active/);
    await panel(page).locator(".tab.remote").click();
    await expect(remote(page)).toBeVisible();
    await expect(panel(page).locator(".tab.remote")).toHaveClass(/active/);
  });

  test.describe("subview paths", () => {
    test("/control-panel opens that tab with a back arrow in place of the menu button", async ({ page }) => {
      // Not open(): that waits for the remote's keys, and this path never shows the remote.
      await page.goto(`${HARNESS}?path=/control-panel`);
      await expect(panel(page).locator("sofabaton-control-panel")).toHaveCount(1, { timeout: 15000 });
      await expect(panel(page).locator(".tab.panel")).toHaveClass(/active/);
      await expect(panel(page).locator(".back")).toBeVisible();
      await expect(panel(page).locator("ha-menu-button")).toHaveCount(0);
      // Switching tabs inside the subview moves the URL to the other tab's path.
      // HA arrived here with a `from` entry: the switch keeps it, and back is one history step.
      await page.evaluate(() => window.history.replaceState({ from: "/lovelace/0" }, "", window.location.href));
      await panel(page).locator(".tab.remote").click();
      await expect(remote(page)).toBeVisible();
      expect(new URL(page.url()).pathname).toBe("/sofabaton-x/virtual-remote");
      expect(await page.evaluate(() => window.history.state)).toEqual({ from: "/lovelace/0" });
    });

    test("the back arrow at a root entry (fresh tab, deep link) replaces it with the default dashboard", async ({ page }) => {
      await open(page, "path=/virtual-remote");
      await page.evaluate(() => {
        window.history.replaceState({ root: true }, "", window.location.href);
        window.__nav = [];
        window.addEventListener("location-changed", (ev) => window.__nav.push({ path: window.location.pathname, detail: ev.detail }));
      });
      await panel(page).locator(".back").click();
      expect(await page.evaluate(() => window.__nav)).toEqual([{ path: "/", detail: { replace: true } }]);
      expect(await page.evaluate(() => window.history.state)).toEqual({ root: true });
    });

    test("/control-panel for a non-admin: the remote, and the panel bundle is never fetched", async ({ page }) => {
      const bundles = [];
      page.on("request", (request) => { if (request.url().includes("tools-card.js")) bundles.push(request.url()); });
      await open(page, "path=/control-panel&admin=0");
      await expect(remote(page)).toBeVisible();
      await expect(panel(page).locator("sofabaton-control-panel")).toHaveCount(0);
      await expect(panel(page).locator(".tab")).toHaveCount(0);
      expect(bundles).toEqual([]);
    });

    test("/virtual-remote for a non-admin: the remote, the back arrow, no tabs", async ({ page }) => {
      await open(page, "path=/virtual-remote&admin=0");
      await expect(remote(page)).toBeVisible();
      await expect(panel(page).locator(".back")).toBeVisible();
      await expect(panel(page).locator(".tab")).toHaveCount(0);
    });

    test("the plain path keeps the menu button and no back arrow", async ({ page }) => {
      await open(page);
      await expect(panel(page).locator("ha-menu-button")).toHaveCount(1);
      await expect(panel(page).locator(".back")).toHaveCount(0);
    });
  });

  test.describe("hub links", () => {
    const storedHub = (page) => page.evaluate(() => window.localStorage.getItem("sofabaton_x1s:sidebar:hub"));
    const reroute = (page, path) => page.evaluate((p) => { window.__sidebarHarness.panel().route = { prefix: "/sofabaton-x", path: p }; }, path);

    test("/virtual-remote/<remote entity> opens that hub for this visit; the remembered hub stays", async ({ page }) => {
      await open(page, "hub=x2&path=/virtual-remote/remote.souterrain");
      await expect(panel(page).locator(".hub .name")).toHaveText("Souterrain");
      await expect(panel(page).locator(".back")).toBeVisible();
      expect(await page.evaluate(() => window.__sidebarHarness.remote().entityId)).toBe("remote.souterrain");
      expect(await storedHub(page)).toBe("x2-entry");
      // A later hub poll keeps the link's hub.
      await page.waitForTimeout(4500);
      await expect(panel(page).locator(".hub .name")).toHaveText("Souterrain");
      // A tab switch keeps the hub in the address.
      await panel(page).locator(".tab.panel").click();
      expect(new URL(page.url()).pathname).toBe("/sofabaton-x/control-panel/remote.souterrain");
    });

    test("back on a plain path, the remembered hub returns", async ({ page }) => {
      await open(page, "hub=x2&path=/virtual-remote/remote.souterrain");
      await expect(panel(page).locator(".hub .name")).toHaveText("Souterrain");
      await reroute(page, "/virtual-remote");
      await expect(panel(page).locator(".hub .name")).toHaveText("Living room");
      expect(await storedHub(page)).toBe("x2-entry");
    });

    test("a menu pick on a hub link is remembered and the address follows", async ({ page }) => {
      await open(page, "hub=x2&path=/virtual-remote/remote.souterrain");
      await expect(panel(page).locator(".hub .name")).toHaveText("Souterrain");
      await panel(page).locator(".hub").click();
      await panel(page).locator(".menu .mi").nth(2).click();
      await expect(panel(page).locator(".hub .name")).toHaveText("Bedroom");
      expect(new URL(page.url()).pathname).toBe("/sofabaton-x/virtual-remote/remote.bedroom");
      expect(await storedHub(page)).toBe("x1-entry");
      // HA hands the new address back through `route`: still the picked hub.
      await reroute(page, "/virtual-remote/remote.bedroom");
      await expect(panel(page).locator(".hub .name")).toHaveText("Bedroom");
    });

    test("a menu pick on a plain tab path keeps the address plain", async ({ page }) => {
      await open(page, "path=/virtual-remote");
      const before = new URL(page.url()).pathname;
      await panel(page).locator(".hub").click();
      await panel(page).locator(".menu .mi").nth(1).click();
      await expect(panel(page).locator(".hub .name")).toHaveText("Living room");
      expect(new URL(page.url()).pathname).toBe(before);
      expect(await storedHub(page)).toBe("x2-entry");
    });

    test("a broken link after a valid one falls back to the stored hub and explains the switch", async ({ page }) => {
      await open(page, "hub=x2&path=/virtual-remote/remote.souterrain");
      await expect(panel(page).locator(".hub .name")).toHaveText("Souterrain");
      await reroute(page, "/control-panel/remote.nope");
      await expect(panel(page).locator("sofabaton-control-panel")).toHaveCount(1);
      await expect(panel(page).locator(".hub .name")).toHaveText("Living room");
      await expect(panel(page).locator(".link-missing")).toContainText("Showing Living room");
      expect(await storedHub(page)).toBe("x2-entry");
      await reroute(page, "/virtual-remote/remote.souterrain");
      await expect(panel(page).locator(".link-missing")).toHaveCount(0);
      await expect(panel(page).locator(".hub .name")).toHaveText("Souterrain");
    });

    test("an entity that names no hub opens the tab with the remembered hub", async ({ page }) => {
      await open(page, "hub=x2&path=/virtual-remote/remote.nope");
      await expect(panel(page).locator(".hub .name")).toHaveText("Living room");
      await expect(panel(page).locator(".link-missing")).toBeVisible();
      await panel(page).locator(".hub").click();
      await panel(page).locator(".menu .mi").nth(2).click();
      await expect(panel(page).locator(".link-missing")).toHaveCount(0);
      expect(await storedHub(page)).toBe("x1-entry");
      await expect(panel(page).locator(".back")).toBeVisible();
    });

    test("/control-panel/<remote entity> hands the link's hub to the control panel", async ({ page }) => {
      await page.goto(`${HARNESS}?hub=x2&path=/control-panel/remote.souterrain`);
      await expect(panel(page).locator("sofabaton-control-panel")).toHaveCount(1, { timeout: 15000 });
      await expect(panel(page).locator(".hub .name")).toHaveText("Souterrain");
      expect(await page.evaluate(() => window.__sidebarHarness.panel().selectedHub)).toBe("x1s-entry");
      expect(await storedHub(page)).toBe("x2-entry");
    });
  });

  test.describe("options menu", () => {
    test("the three dots open it; a switch changes the remote behind it and the menu stays open; Escape closes it", async ({ page }) => {
      await open(page);
      const r = remote(page);
      await expect(more(page)).toHaveAttribute("aria-expanded", "false");
      await more(page).click();
      await expect(more(page)).toHaveAttribute("aria-expanded", "true");
      const menu = optionsMenu(page);
      // An X1S on a touch device: the D-pad / touchpad pair and the color row, no X2 groups.
      await expect(menu.locator("[data-face]")).toHaveCount(2);
      await expect(menu.locator("[data-show]")).toHaveCount(1);
      await expect(menu.locator("[data-show='colors']")).toHaveAttribute("aria-checked", "true");
      await expect(menu.locator("[data-show='colors']")).toHaveText(/Color buttons/);
      const before = await r.locator(".wheel-wrap").boundingBox();
      await menu.locator("[data-show='colors']").click();
      await expect(r.locator(".colors")).toHaveCount(0);
      await expect(menu).toBeVisible();
      await expect(menu.locator("[data-show='colors']")).toHaveAttribute("aria-checked", "false");
      await page.keyboard.press("Escape");
      await expect(menu).toHaveCount(0);
      await expect(more(page)).toBeFocused();
      const after = await r.locator(".wheel-wrap").boundingBox();
      expect(after.width).toBeGreaterThanOrEqual(before.width);
      // Kept per hub in this browser: back after a reload, while another hub keeps its color row.
      expect(await page.evaluate(() => localStorage.getItem("sofabaton_x1s:sidebar:show:remote.souterrain"))).toBe(JSON.stringify({ hide: ["colors"] }));
      await open(page);
      await expect(remote(page).locator(".colors")).toHaveCount(0);
      await panel(page).locator(".hub").click();
      await panel(page).locator(".menu .mi").nth(1).click();
      await expect(remote(page)).toHaveJSProperty("entityId", "remote.living_room");
      await expect(remote(page).locator(".colors")).toHaveCount(1);
      // Showing everything again leaves nothing stored.
      await panel(page).locator(".hub").click();
      await panel(page).locator(".menu .mi").nth(0).click();
      await flipShow(page, "colors");
      await expect(remote(page).locator(".colors")).toHaveCount(1);
      expect(await page.evaluate(() => localStorage.getItem("sofabaton_x1s:sidebar:show:remote.souterrain"))).toBeNull();
    });

    test("X2: the switches hide A/B/C, DVR/EXIT and the number pad; with all three off the orbit is empty", async ({ page }) => {
      await open(page, "hub=x2");
      const r = remote(page);
      await expect(r.locator(".wheel-area")).toHaveClass(/has-orbit/);
      // An open number pad closes when its switch goes off.
      await r.locator(".numtoggle").click();
      await expect(r.locator(".wheel")).toHaveClass(/flipped/);
      await more(page).click();
      const menu = optionsMenu(page);
      expect(await menu.locator("[data-show]").evaluateAll((els) => els.map((el) => el.dataset.show))).toEqual(["abc", "dvr_exit", "numpad", "colors"]);
      await menu.locator("[data-show='numpad']").click();
      await expect(r.locator(".wheel")).not.toHaveClass(/flipped/);
      await expect(r.locator(".numtoggle")).toHaveCount(0);
      await menu.locator("[data-show='abc']").click();
      await expect(r.locator(".orbit.abc")).toHaveCount(0);
      await expect(r.locator(".orbit.exit")).toHaveCount(1);
      await expect(r.locator(".wheel-area")).toHaveClass(/has-orbit/);
      await menu.locator("[data-show='dvr_exit']").click();
      await expect(r.locator(".orbit")).toHaveCount(0);
      await expect(r.locator(".wheel-area")).not.toHaveClass(/has-orbit/);
      // Hidden from view only: switching the groups sent nothing to the hub.
      expect(await page.evaluate(() => window.__sidebarHarness.serviceCalls.length)).toBe(0);
      await menu.locator("[data-show='numpad']").click();
      await expect(r.locator(".numtoggle")).toHaveCount(1);
      await expect(r.locator(".wheel-area")).toHaveClass(/has-orbit/);
    });

    test("a tap beside an open header menu only closes it: the touchpad under it sends nothing", async ({ page }) => {
      await open(page, "switch_ms=200");
      const r = remote(page);
      await chooseFace(page, "touch");
      const calls = () => page.evaluate(() => window.__sidebarHarness.serviceCalls.length);
      const before = await calls();
      const pad = await r.locator(".touchpad").boundingBox();
      // Low on the pad's left, clear of the menu at the top right.
      const spot = [pad.x + pad.width * 0.2, pad.y + pad.height * 0.85];
      await more(page).click();
      await page.mouse.click(...spot);
      await expect(optionsMenu(page)).toHaveCount(0);
      await page.waitForTimeout(300);
      expect(await calls()).toBe(before);
      // The hub menu as well.
      await panel(page).locator(".hub").click();
      await page.mouse.click(...spot);
      await expect(panel(page).locator(".menu")).toHaveCount(0);
      await page.waitForTimeout(300);
      expect(await calls()).toBe(before);
      // With no menu open, the same tap is OK.
      await page.mouse.click(...spot);
      await expect.poll(calls).toBe(before + 1);
    });

    test("the three dots: for non-admins too, only on the remote tab, never open with the hub menu", async ({ page }) => {
      await open(page, "admin=0");
      await expect(more(page)).toBeVisible();
      await open(page);
      await more(page).click();
      await expect(optionsMenu(page)).toBeVisible();
      await panel(page).locator(".hub").click();
      await expect(optionsMenu(page)).toHaveCount(0);
      await expect(panel(page).locator(".menu")).toHaveCount(1);
      await more(page).click();
      await expect(optionsMenu(page)).toBeVisible();
      await expect(panel(page).locator(".menu")).toHaveCount(1);
      await panel(page).locator(".tab.panel").click();
      await expect(optionsMenu(page)).toHaveCount(0);
      await expect(more(page)).toHaveCount(0);
      await panel(page).locator(".tab.remote").click();
      await expect(more(page)).toBeVisible();
    });

    test("on a 320px phone the hub chip gives way: both tabs, the chip and the three dots fit", async ({ page }) => {
      await page.setViewportSize({ width: 320, height: 640 });
      await open(page);
      await expect(panel(page).locator(".toolbar .tabs")).toHaveClass(/compact/);
      const panelTab = await panel(page).locator(".tab.panel").boundingBox();
      const chip = await panel(page).locator(".hub").boundingBox();
      const dots = await more(page).boundingBox();
      expect(panelTab.x + panelTab.width).toBeLessThanOrEqual(chip.x + 0.5);
      expect(chip.x + chip.width).toBeLessThanOrEqual(dots.x + 0.5);
      expect(dots.x + dots.width).toBeLessThanOrEqual(320);
    });

    test("captures the open menu on an X2", async ({ page }) => {
      await open(page, "hub=x2");
      await more(page).click();
      // One switch off, so both states show; the remote behind has no DVR / EXIT.
      await optionsMenu(page).locator("[data-show='dvr_exit']").click();
      await page.waitForTimeout(400);
      await expect(panel(page)).toHaveScreenshot("sidebar-x2-options-menu.png");
    });
  });

  test.describe("without touch", () => {
    // A desktop without a touchscreen: no touch points, no coarse pointer.
    test.use({ hasTouch: false });

    test("no touchpad choice in the menu, and the D-pad shows even when this browser chose the touchpad before", async ({ page }) => {
      await page.addInitScript(() => window.localStorage.setItem("sofabaton_x1s:sidebar:face", "touch"));
      await open(page, "hub=x2");
      const r = remote(page);
      expect(await page.evaluate(() => [navigator.maxTouchPoints, matchMedia("(any-pointer: coarse)").matches])).toEqual([0, false]);
      // The menu offers the key groups only: no Navigation heading, no face rows.
      await more(page).click();
      await expect(optionsMenu(page).locator("[data-face]")).toHaveCount(0);
      await expect(optionsMenu(page).locator(".ms")).toHaveCount(1);
      await expect(optionsMenu(page).locator("[data-show]")).toHaveCount(4);
      await page.keyboard.press("Escape");
      await expect(r.locator(".wheel")).not.toHaveClass(/touch/);
      await expect(r.locator(".dir.up")).toBeVisible();
      await expect(r.locator(".touchpad")).toBeHidden();
      // The stored choice is kept for a device that does take touch.
      expect(await page.evaluate(() => window.localStorage.getItem("sofabaton_x1s:sidebar:face"))).toBe("touch");
      // The number pad is unaffected.
      await r.locator(".numtoggle").click();
      await expect(r.locator(".wheel")).toHaveClass(/flipped/);
    });
  });

  test.describe("landscape", () => {
    test("a phone in landscape puts the wheel left of the key rows", async ({ page }) => {
      await page.setViewportSize({ width: 844, height: 390 });
      await open(page, "hub=x2");
      const r = remote(page);
      await expect(r.locator(".app")).toHaveClass(/landscape/);
      const wheel = await r.locator(".wheel-area").boundingBox();
      const rockers = await r.locator(".rockers").boundingBox();
      const activity = await r.locator(".activity").boundingBox();
      expect(wheel.x + wheel.width).toBeLessThanOrEqual(rockers.x + 1);
      expect(activity.width).toBeGreaterThan(wheel.width + rockers.width);
      // Every satellite stays inside the viewport.
      for (const sel of [".orbit.a", ".orbit.exit", ".numtoggle"]) {
        const box = await r.locator(sel).boundingBox();
        expect(box.x).toBeGreaterThanOrEqual(0);
        expect(box.x + box.width).toBeLessThanOrEqual(844);
      }
      await page.waitForTimeout(400);
      await expect(panel(page)).toHaveScreenshot("sidebar-x2-landscape-phone.png");
      // Beside the wheel the sheet opens to the full height of the remote.
      await r.locator(".pull").click();
      await expect(r.locator(".app")).toHaveClass(/open/);
      const app = await r.locator(".app").boundingBox();
      const sheet = await r.locator(".sheet:not(.dsheet)").boundingBox();
      expect(Math.abs(sheet.height - app.height)).toBeLessThanOrEqual(1);
    });

    test("a panel narrower than the viewport (docked HA sidebar) never overflows the split", async ({ page }) => {
      await page.setViewportSize({ width: 1106, height: 560 });
      await open(page, "hub=x1s&width=830");
      const r = remote(page);
      await expect(r.locator(".app")).toHaveClass(/landscape/);
      const app = await r.locator(".app").boundingBox();
      expect(app.width).toBe(830);
      for (const sel of [".rockers", ".colors", ".media", ".wheel-wrap"]) {
        const box = await r.locator(sel).boundingBox();
        expect(box.x).toBeGreaterThanOrEqual(app.x);
        expect(box.x + box.width).toBeLessThanOrEqual(app.x + app.width + 0.5);
      }
      // The wheel's column is the wheel itself: an X1S has no satellites on the orbit.
      await expect(r.locator(".wheel-area")).not.toHaveClass(/has-orbit/);
      const keys = await r.locator(".rockers").boundingBox();
      const wheel = await r.locator(".wheel-area").boundingBox();
      const gaps = [wheel.x - app.x, keys.x - (wheel.x + wheel.width), app.x + app.width - (keys.x + keys.width)];
      expect(Math.max(...gaps) - Math.min(...gaps)).toBeLessThanOrEqual(1);
    });

    test("a wide window stays portrait while the wheel fits, and splits once it would not", async ({ page }) => {
      await page.setViewportSize({ width: 1180, height: 760 });
      await open(page, "theme=dark");
      const r = remote(page);
      await expect(panel(page).locator(".tabs")).not.toHaveClass(/compact/);
      // Tall enough: the portrait column keeps a large wheel, so no split.
      await expect(r.locator(".app")).not.toHaveClass(/landscape/);
      const tall = await r.locator(".wheel-wrap").boundingBox();
      expect(tall.width).toBeGreaterThanOrEqual(240);
      await page.waitForTimeout(400);
      await expect(panel(page)).toHaveScreenshot("sidebar-x1s-landscape-wide.png");
      // Shorter: the portrait wheel would drop under the floor, the split kicks in.
      await page.setViewportSize({ width: 1180, height: 560 });
      await expect(r.locator(".app")).toHaveClass(/landscape/);
      await page.setViewportSize({ width: 1180, height: 760 });
      await expect(r.locator(".app")).not.toHaveClass(/landscape/);
      // Dragging the window through the threshold must never hang the page
      // (a layout flip that re-measured itself used to spin without yielding).
      for (let h = 640; h >= 540; h -= 4) {
        await page.setViewportSize({ width: 1180, height: h });
        await expect(page.evaluate(() => document.readyState)).resolves.toBe("complete");
      }
      for (let h = 540; h <= 640; h += 4) {
        await page.setViewportSize({ width: 1180, height: h });
        await expect(page.evaluate(() => 1)).resolves.toBe(1);
      }
      await expect(r.locator(".app")).not.toHaveClass(/landscape/);
    });
  });

  // The HA app draws under the status bar and tells the page how much room to
  // leave. The panel is registered with handle_safe_area (sidebar_panel.py), so
  // it is the only one applying these: each inset must show up exactly once.
  test.describe("safe areas", () => {
    const setInsets = (page, insets) => page.evaluate((values) => {
      for (const [name, value] of Object.entries(values)) document.documentElement.style.setProperty(`--safe-area-${name}`, value);
    }, insets);

    test("portrait: the status bar pushes the toolbar down once and the dock stays on screen", async ({ page }) => {
      await open(page);
      const flat = await panel(page).locator(".toolbar").boundingBox();
      await setInsets(page, { "inset-top": "36px", "inset-bottom": "24px", "inset-left": "0px", "inset-right": "0px" });
      const header = await panel(page).locator(".header").boundingBox();
      const toolbar = await panel(page).locator(".toolbar").boundingBox();
      expect(header.y).toBe(0);
      expect(toolbar.y).toBe(36);
      expect(toolbar.height).toBe(flat.height);
      expect(header.height).toBe(36 + flat.height);
      const host = await panel(page).boundingBox();
      expect(host.y + host.height).toBe(PHONE.height);
      const knob = await remote(page).locator(".pull .knob").boundingBox();
      expect(knob.y + knob.height).toBeLessThanOrEqual(PHONE.height - 24);
      expect(knob.y + knob.height).toBeGreaterThan(PHONE.height - 24 - 16);
      expect(await page.evaluate(() => document.scrollingElement.scrollHeight)).toBe(PHONE.height);
      // The Control Panel page keeps clear of the bottom as well.
      await panel(page).locator(".tab.panel").click();
      const card = await panel(page).locator("sofabaton-control-panel").boundingBox();
      expect(card.y + card.height).toBeLessThanOrEqual(PHONE.height - 24);
      // A dialog of the card starts below this panel's bar, which lies over it.
      const top = await panel(page).locator("sofabaton-control-panel").evaluate((el) => {
        const backdrop = document.createElement("div");
        backdrop.className = "modal-backdrop";
        backdrop.innerHTML = '<div class="dialog"><div class="dialog-header">Title</div><div style="height: 3000px; overflow: auto"></div></div>';
        el.shadowRoot.append(backdrop);
        const { y, bottom } = backdrop.firstElementChild.getBoundingClientRect();
        backdrop.remove();
        return { y, bottom };
      });
      expect(top.y).toBeGreaterThanOrEqual(header.height);
      expect(top.y).toBeLessThanOrEqual(header.height + 10);
      expect(top.bottom).toBeLessThanOrEqual(PHONE.height);
    });

    test("landscape: header, menus and remote clear a cutout; a docked HA sidebar covers its own side", async ({ page }) => {
      await page.setViewportSize({ width: 844, height: 390 });
      await open(page, "hub=x2");
      await setInsets(page, { "inset-top": "0px", "inset-bottom": "0px", "inset-left": "36px", "inset-right": "30px" });
      const header = await panel(page).locator(".header").boundingBox();
      expect([header.x, header.width]).toEqual([0, 844]);
      const box = async (locator) => {
        const b = await locator.boundingBox();
        return [b.x, b.x + b.width];
      };
      expect(await box(panel(page).locator(".toolbar"))).toEqual([36, 814]);
      expect(await box(remote(page))).toEqual([36, 814]);
      await panel(page).locator(".hub").click();
      expect((await box(panel(page).locator(".menu")))[1]).toBe(814 - 8);
      await setInsets(page, { "content-inset-left": "0px", "content-inset-right": "30px" });
      expect(await box(panel(page).locator(".toolbar"))).toEqual([0, 814]);
      expect(await box(remote(page))).toEqual([0, 814]);
    });
  });

  test.describe("baselines", () => {
    for (const [name, query] of [
      ["sidebar-x1s-light", ""],
      ["sidebar-x2-dark", "hub=x2&theme=dark"],
      ["sidebar-x1s-off", "scenario=off"],
    ]) {
      test(`captures ${name}`, async ({ page }) => {
        await open(page, query);
        await page.waitForTimeout(400);
        await expect(panel(page)).toHaveScreenshot(`${name}.png`);
      });
    }
  });
});
