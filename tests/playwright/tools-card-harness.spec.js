import { expect, test } from "@playwright/test";

/** A drag as the card sees it: a real pointer, and ha-sortable's own
 *  drag-start / drag-end (the harness stub sorts nothing). */
async function edgeDrag(page, scroller, sortable) {
  const report = (type) => sortable.evaluate((el, name) => el.dispatchEvent(new CustomEvent(name, { bubbles: true, composed: true })), type);
  // Chrome scrolls on its own while a mouse selects text, or drags it.
  await scroller.evaluate((el) => { el.style.userSelect = "none"; });
  const drag = {
    x: 0,
    y: 0,
    top: () => scroller.evaluate((el) => Math.round(el.scrollTop)),
    async pickUp(handle) {
      const box = await handle.boundingBox();
      drag.x = box.x + box.width / 2;
      drag.y = box.y + box.height / 2;
      await page.mouse.move(drag.x, drag.y);
      await page.mouse.down();
      await report("drag-start");
    },
    async drop() {
      await page.mouse.up();
      await report("drag-end");
    },
  };
  return drag;
}

test.describe("tools-card browser harness", () => {
  test("glass theme: dropdown lists inside a blurred card and dialog open on their trigger", async ({ page }) => {
    // Liquid Glass puts backdrop-filter on ha-card and (via
    // --ha-dialog-surface-backdrop-filter) on the dialog surface. A
    // backdrop-filter makes the element the containing block of its
    // position: fixed descendants, so the fixed dropdown lists measured from
    // the wrong corner and the dialog's overflow clipped them. The helpers
    // now measure against that containing block, and the dialog's blur lives
    // on a pseudo-element so the dialog itself never becomes one.
    await page.setViewportSize({ width: 1100, height: 900 });
    await page.goto("/tests/tools-card-harness.html?scenario=macro-add-step&theme=Liquid%20Glass%7Cdark&width=900");
    const detail = page.locator("sofabaton-control-panel sofabaton-backup-tab sofabaton-edit-detail-view");
    await expect(detail.locator(".dialog")).toBeVisible();
    await detail.locator(".dialog button", { hasText: "Cancel" }).click();
    await detail.locator(".back-btn").click();

    const rect = (locator) => locator.evaluate((el) => {
      const b = el.getBoundingClientRect();
      return { left: Math.round(b.left), right: Math.round(b.right), top: Math.round(b.top), bottom: Math.round(b.bottom) };
    });
    const card = page.locator("sofabaton-control-panel ha-card");
    expect(await card.evaluate((el) => getComputedStyle(el).backdropFilter)).toBe("blur(8px)");

    // The role menu in the activity editor: under the blurred card it opens
    // flush with its trigger (here above it: the card's bottom is close).
    const roleTrigger = detail.locator(".role-trigger").first();
    await roleTrigger.click();
    const roleMenu = detail.locator(".role-menu");
    await expect(roleMenu).toBeVisible();
    const [trig, menu, cardBox] = [await rect(roleTrigger), await rect(roleMenu), await rect(card)];
    expect(menu.right).toBe(trig.right);
    expect(menu.bottom === trig.top - 4 || menu.top === trig.bottom + 4).toBe(true);
    expect(menu.top).toBeGreaterThanOrEqual(cardBox.top);
    await detail.locator(".member-add-backdrop").click();

    // The macro picker inside the button-assignment dialog.
    await detail.locator(".edit-selection-row--footer").click();
    await detail.locator(".quick-access-add-btn").click();
    const dialog = detail.locator(".dialog");
    await expect(dialog).toBeVisible();
    expect(await dialog.evaluate((el) => getComputedStyle(el).backdropFilter)).toBe("none");
    expect(await dialog.evaluate((el) => getComputedStyle(el, "::before").backdropFilter)).toBe("blur(8px)");
    await detail.locator(".kind-seg-btn", { hasText: "Macro" }).first().click();
    const pickerTrigger = detail.locator(".macro-picker-trigger").first();
    await pickerTrigger.click();
    const picker = detail.locator(".macro-picker-menu");
    await expect(picker).toBeVisible();
    await expect(picker.locator(".macro-picker-option", { hasText: "Volume Combo" })).toBeVisible();
    const [pt, pm] = [await rect(pickerTrigger), await rect(picker)];
    expect(pm.left).toBe(pt.left);
    expect(pm.right).toBe(pt.right);
    expect(pm.top).toBe(pt.bottom + 4);
    // The dialog's title is still there: nothing of the dialog body went blank.
    await expect(dialog.locator(".dialog-title")).toContainText("Add button assignment");
  });

  test("drives every supported locale through the visible harness control", async ({ page }) => {
    await page.goto("/tests/tools-card-harness.html");
    const expected = [
      ["en", ["Hub", "Automation", "Backup"]],
      ["en-gb", ["Hub", "Automation", "Backup"]],
      ["de", ["Hub", "Automatisierung", "Backup"]],
      ["es", ["Hub", "Automatización", "Backup"]],
      ["fr", ["Hub", "Automatisation", "Sauvegarde"]],
      ["nl", ["Hub", "Automatisering", "Back-up"]],
      ["zh-hans", ["Hub", "自动化", "备份"]],
    ];

    expect(await page.evaluate(
      () => window.__toolsCardHarness.supportedLanguages,
    )).toEqual(expected.map(([language]) => language));

    for (const [language, labels] of expected) {
      await page.getByLabel("Language", { exact: true }).selectOption(language);
      await page.waitForFunction((wanted) => {
        const root = document.querySelector("sofabaton-control-panel")?.shadowRoot;
        const actual = [...(root?.querySelectorAll(".tab-btn-label") ?? [])]
          .map((label) => label.textContent?.trim());
        return JSON.stringify(actual) === JSON.stringify(wanted);
      }, labels);
    }

    // The card-picker entry follows the active language (CR-X7-2).
    const pickerName = () => page.evaluate(
      () => window.customCards.find((card) => card.type === "sofabaton-control-panel")?.name,
    );
    expect(await pickerName()).toBe("Sofabaton 控制面板");
    await page.getByLabel("Language", { exact: true }).selectOption("en");
    await expect.poll(pickerName).toBe("Sofabaton Control Panel");

    expect(await page.evaluate(
      () => window.__toolsCardHarness.getUnhandledCalls(),
    )).toEqual([]);
  });

  test("icon picker tooltips and accessible labels follow the language while brands stay unchanged", async ({ page }) => {
    await page.goto("/tests/tools-card-harness.html");
    for (const [language, music] of [["en", "Music"], ["en-gb", "Music"], ["de", "Musik"], ["es", "Música"], ["fr", "Musique"], ["nl", "Muziek"], ["zh-hans", "音乐"]]) {
      await page.evaluate(async (language) => {
        await window.__toolsCardHarness.setLanguage(language);
        await window.__toolsCardHarness.loadScenario("add-device");
      }, language);
      await page.locator("sofabaton-control-panel .cache-dialog-appearance-toggle").click();
      const picker = page.locator("sofabaton-control-panel .cache-dialog-appearance-pane");
      await expect(picker.getByRole("button", { name: music, exact: true })).toHaveAttribute("title", music);
      await expect(picker.getByRole("button", { name: "Netflix", exact: true })).toHaveAttribute("title", "Netflix");
    }
  });

  test("the admins-only option shows other users a notice (CR-X2-1)", async ({ page }) => {
    await page.goto("/tests/tools-card-harness.html");
    await page.evaluate(() => window.__toolsCardHarness.loadScenario("1"));
    const setUser = (isAdmin) => page.evaluate((admin) => {
      const card = window.__toolsCardHarness.getCard();
      const base = window._harnessHass;
      card.setConfig({ admin_only: true });
      card.hass = Object.assign(Object.create(Object.getPrototypeOf(base)), base, { user: { is_admin: admin } });
    }, isAdmin);
    const view = () => page.evaluate(() => {
      const root = window.__toolsCardHarness.getCard().shadowRoot;
      return {
        notice: root.querySelector(".backend-unavailable-title")?.textContent?.trim() ?? null,
        tabs: root.querySelectorAll(".tab-btn-label").length,
      };
    });

    await setUser(false);
    await expect.poll(view).toEqual({ notice: "Admins only", tabs: 0 });
    await setUser(true);
    await expect.poll(view).toEqual({ notice: null, tabs: 3 });

    const emitted = await page.evaluate(async () => {
      const editor = document.createElement("sofabaton-control-panel-editor");
      editor.setConfig({ card_height: 500 });
      document.body.appendChild(editor);
      const configs = [];
      editor.addEventListener("config-changed", (event) => configs.push(event.detail.config));
      const box = editor.querySelector("#tools-card-admin-only");
      box.click();
      editor.setConfig(configs[0]);
      editor.querySelector("#tools-card-admin-only").click();
      editor.remove();
      return configs;
    });
    expect(emitted).toEqual([{ card_height: 500, admin_only: true }, { card_height: 500 }]);
  });

  test("Chinese Matter phrases use local punctuation and keep names escaped and actions clickable", async ({ page }) => {
    await page.goto("/tests/tools-card-harness.html?width=360");
    await page.evaluate(async () => {
      await window.__toolsCardHarness.setLanguage("zh-hans");
      await window.__toolsCardHarness.loadScenario("automation-events");
      const tab = window.__toolsCardHarness.getCard().shadowRoot.querySelector("sofabaton-wifi-commands-tab");
      tab._applyMatterEventsResult({
        available: true,
        buttons: [{ button: 1, name: "<b>客厅</b>", entity_id: "event.matter_button_1", event_types: ["multi_press_1", "long_press"] }],
        actions: {},
      });
      tab._matterEventsShowUnconfigured = true;
      await tab.updateComplete;
    });
    const row = page.locator(".matter-events .hub-event-text");
    await expect(row.locator(".phrase-name")).toHaveText("<b>客厅</b>");
    await expect(row.locator(".phrase-name b")).toHaveCount(0);
    await expect(row).toContainText("：按下，");
    await expect(row).toContainText("；长按，");
    await expect(row).toHaveText(/。$/);
    await row.locator(".hub-event-action-link").last().click();
    await expect(page.locator(".dialog-title").last()).toContainText("<b>客厅</b>，长按");
  });

  test("the Harmony restore list fits a 360 px card in every supported locale", async ({ page }) => {
    await page.goto("/tests/tools-card-harness.html?width=360");
    const languages = await page.evaluate(() => window.__toolsCardHarness.supportedLanguages);
    for (const language of languages) {
      const outside = await page.evaluate(async (lang) => {
        const h = window.__toolsCardHarness;
        await h.setLanguage(lang);
        const failures = [];
        // The file guide, a typed address that failed, and the opened device details.
        for (const scenario of ["harmony-choose", "harmony-err-convert", "harmony-details"]) {
          await h.loadScenario(scenario);
          const card = h.getCard().shadowRoot;
          const root = card.querySelector("sofabaton-backup-tab").shadowRoot;
          const bounds = card.querySelector("ha-card").getBoundingClientRect();
          const nodes = root.querySelectorAll(".restore-body *");
          if (!root.querySelector(".restore-files, .harmony-ready")) failures.push(`${scenario}: no rows`);
          for (const node of nodes) {
            const rect = node.getBoundingClientRect();
            if (!rect.width) continue;
            if (rect.right > bounds.right + 1 || rect.left < bounds.left - 1) failures.push(`${scenario}: ${node.className || node.tagName}`);
          }
          for (const node of root.querySelectorAll(".restore-body button:not(.filename-btn), .selection-row, .harmony-address, .harmony-facts")) {
            if (node.scrollWidth > node.clientWidth + 1) failures.push(`${scenario}: ${node.className} ${node.innerText?.slice(0, 40)}`);
          }
        }
        return failures;
      }, language);
      expect(outside, language).toEqual([]);
    }
  });

  test("the one restore picker takes a Harmony backup and a Sofabaton backup", async ({ page }) => {
    await page.goto("/tests/tools-card-harness.html?width=520");
    await page.evaluate(() => window.__toolsCardHarness.loadScenario("harmony-choose"));
    const tab = page.locator("sofabaton-backup-tab");
    const pick = async (file) => {
      // The button carries the picked file's name afterwards.
      const [chooser] = await Promise.all([page.waitForEvent("filechooser"), tab.locator(".filename-btn").click()]);
      await chooser.setFiles(file);
    };
    await expect(tab.locator(".restore-files .selection-row")).toHaveCount(2);
    await expect(tab.getByRole("button", { name: /harmony/i })).toHaveCount(0);

    await pick({ name: "stock.tar.gz", mimeType: "application/gzip", buffer: Buffer.from([0x1f, 0x8b, 8, 0]) });
    await expect(tab.locator(".harmony-need")).toHaveCount(2);
    await expect(tab.locator(".restore-files")).toHaveCount(0);
    await expect(tab.getByText("Erase existing devices and activities")).toHaveCount(0);

    // Ticks stay with their device when a found address renumbers the devices after it.
    const row = (name) => tab.locator(".harmony-ready").filter({ has: page.locator(".selection-label", { hasText: name }) });
    await row("AV Receiver").click();
    await expect(row("AV Receiver").getByRole("checkbox")).not.toBeChecked();
    const roku = tab.locator(".harmony-need").filter({ hasText: "Roku Express" });
    await roku.getByRole("button", { name: "Add address" }).click();
    await roku.getByRole("button", { name: "Find on network" }).click();
    await expect(tab.locator(".harmony-need")).toHaveCount(1);
    await expect(row("Roku Express").getByRole("checkbox")).toBeChecked();
    await expect(row("AV Receiver").getByRole("checkbox")).not.toBeChecked();

    await row("Roku Express").getByRole("button", { name: /Roku Express/ }).click();
    await expect(tab.locator(".harmony-facts")).toContainText("192.168.1.61");

    const backup = { kind: "hub_bundle", schema_version: 5, hub: { version: "X1S" }, activities: [],
      devices: [{ kind: "device_backup", schema_version: 4, device: { device_id: 7, name: "Garden Radio", device_class: "ir" }, commands: [] }] };
    await pick({ name: "backup.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(backup)) });
    await expect(tab.getByText("Garden Radio")).toBeVisible();
    await expect(tab.locator(".harmony-ready, .harmony-need")).toHaveCount(0);

    await pick({ name: "notes.json", mimeType: "application/json", buffer: Buffer.from("holiday notes") });
    await expect(tab.locator(".status-row.error, .status-text").first()).toBeVisible();
    await expect(tab.locator(".restore-files")).toBeVisible();
    await expect(tab.getByText("Garden Radio")).toHaveCount(0);
  });

  test("Harmony address errors stay beside the device, and a model change requires a successful retry", async ({ page }) => {
    await page.goto("/tests/tools-card-harness.html?width=360");
    await page.evaluate(() => window.__toolsCardHarness.loadScenario("harmony-err-convert"));
    const tab = page.locator("sofabaton-backup-tab");
    const sonos = tab.locator(".harmony-need").filter({ hasText: "Sonos" });
    const start = tab.getByRole("button", { name: "Start restore" });
    await expect(sonos.getByRole("status")).toContainText("Couldn’t use this address");
    await expect(start).toBeDisabled();
    await expect(tab.locator(".restore-note")).toContainText("Sonos");
    await sonos.getByRole("textbox").fill("");
    await expect(start).toBeEnabled();
    await tab.evaluate((element) => {
      const c = element._harmony;
      const current = c.result;
      let attempts = 0;
      c.backend = {
        async convert() {
          if (++attempts === 1) throw new Error();
          const result = structuredClone(current);
          result.hub_version = result.account.hub_version = result.bundle.hub.version = "X2";
          return result;
        },
      };
      void c.setDestination("X2");
    });
    await expect(tab.getByText("still viewing the X1S conversion")).toBeVisible();
    await expect(start).toBeDisabled();
    await tab.getByRole("button", { name: "Retry" }).click();
    await expect(tab.getByText("still viewing the X1S conversion")).toHaveCount(0);
    await expect(tab).toContainText("Converted from Harmony for your X2 hub");
    await expect(start).toBeEnabled();
  });

  test("a long Harmony list scrolls to its last row while Start restore stays in view", async ({ page }) => {
    await page.goto("/tests/tools-card-harness.html?scenario=harmony-details&width=360");
    const tab = page.locator("sofabaton-backup-tab");
    const list = tab.locator(".selection-card").filter({ has: page.locator(".harmony-ready") });
    const start = tab.getByRole("button", { name: "Start restore" });
    await expect(tab.locator(".harmony-facts").first()).toBeVisible();
    const inside = (locator) => locator.evaluate((node) => {
      const card = window.__toolsCardHarness.getCard().shadowRoot.querySelector("ha-card").getBoundingClientRect();
      const rect = node.getBoundingClientRect();
      return rect.top >= card.top - 1 && rect.bottom <= card.bottom + 1;
    });
    expect(await inside(start)).toBe(true);
    const scroller = await list.evaluate((node) => {
      const box = [node, ...node.querySelectorAll("*")].find((el) => el.scrollHeight > el.clientHeight + 20 && /auto|scroll/.test(getComputedStyle(el).overflowY));
      if (!box) return false;
      box.scrollTop = box.scrollHeight;
      return true;
    });
    expect(scroller).toBe(true);
    const report = tab.locator(".harmony-report");
    expect(await inside(report)).toBe(true);
    expect(await report.evaluate((node) => node.getBoundingClientRect().bottom)).toBeLessThanOrEqual(await start.evaluate((node) => node.getBoundingClientRect().top + 1));
    expect(await inside(start)).toBe(true);
  });

  test("compact controls do not clip at narrow width in any supported locale", async ({ page }) => {
    test.setTimeout(60_000);
    await page.goto("/tests/tools-card-harness.html?width=360");

    const languages = await page.evaluate(
      () => window.__toolsCardHarness.supportedLanguages,
    );
    const scenarios = ["1", "add-device", "activities-capture", "backup-edit", "automation-events", "18", "21", "24",
      "wifi-delivery-failed", "wifi-create-mqtt-no-broker", "settings-x2-broker", "settings-global-ports",
      // The Wifi Commands redesign: the command dialog, the upgrade preview, the events notice.
      "wifi-command-dialog", "wifi-button-picker", "wifi-upgrade-preview", "automation-events-upgrade"];
    const failures = [];

    for (const language of languages) {
      await page.evaluate(
        (value) => window.__toolsCardHarness.setLanguage(value),
        language,
      );
      for (const scenario of scenarios) {
        const clipped = await page.evaluate(async (scenarioId) => {
          await window.__toolsCardHarness.loadScenario(scenarioId);
          await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));

          if (scenarioId === "automation-events") {
            // Include the longer translated release label and a localized name fallback.
            const tab = window.__toolsCardHarness.getCard().shadowRoot.querySelector("sofabaton-wifi-commands-tab");
            tab._applyMatterEventsResult({
              available: true,
              buttons: [{ button: 1, name: null, entity_id: "event.matter_button_1", event_types: ["multi_press_1", "multi_press_2", "long_press", "long_release"] }],
              actions: {},
            });
            tab._matterEventsShowUnconfigured = true;
            await tab.updateComplete;
          }
          if (scenarioId === "settings-x2-broker") {
            const card = window.__toolsCardHarness.getCard();
            // Wait for the broker status before opening its form.
            await card._brokerForm.load("hub-1");
            await card.updateComplete;
            card.shadowRoot.querySelector(".setting-broker").click();
            await card.updateComplete;
          }
          if (scenarioId === "settings-global-ports") {
            // The ports dialog, open: three labelled fields and Save.
            const card = window.__toolsCardHarness.getCard();
            card.shadowRoot.querySelector(".setting-ports").click();
            await card.updateComplete;
          }
          if (scenarioId === "wifi-delivery-failed") {
            // The delivery dropdown, open: its title, status and method choice.
            const tab = window.__toolsCardHarness.getCard().shadowRoot.querySelector("sofabaton-wifi-commands-tab");
            tab.shadowRoot.querySelector(".delivery-pill").click();
            await tab.updateComplete;
          }

          const card = window.__toolsCardHarness.getCard();
          const roots = [];
          const visit = (root) => {
            roots.push(root);
            for (const element of root.querySelectorAll("*")) {
              if (element.shadowRoot) visit(element.shadowRoot);
            }
          };
          if (card?.shadowRoot) visit(card.shadowRoot);

          const failures = [];
          for (const root of roots) {
            for (const element of root.querySelectorAll("button, select, [role='tab'], .chip, .pill, .delivery-pop, .delivery-head, .delivery-choice, .broker-dialog, .broker-fields, .broker-login-option, .broker-dialog .dialog-footer-actions, .ports-dialog, .ports-fields, .matter-events, .matter-events .hub-event-text")) {
              const text = element.textContent?.replace(/\s+/g, " ").trim();
              if (!text || !element.getClientRects().length) continue;
              if (element.scrollWidth > element.clientWidth + 1) {
                failures.push({
                  text,
                  clientWidth: element.clientWidth,
                  scrollWidth: element.scrollWidth,
                });
              }
            }
          }
          return failures;
        }, scenario);

        if (clipped.length) failures.push({ language, scenario, clipped });
      }
    }

    expect(failures).toEqual([]);
  });

  test("switches locale, theme, and width while keeping a shareable URL", async ({ page }) => {
    await page.goto("/tests/tools-card-harness.html?width=320");

    await expect(page.getByLabel("Card width", { exact: true })).toHaveValue("360");

    await page.getByLabel("Language", { exact: true }).selectOption("nl");
    await page.waitForFunction(() => {
      const root = document.querySelector("sofabaton-control-panel")?.shadowRoot;
      return [...(root?.querySelectorAll(".tab-btn-label") ?? [])]
        .some((label) => label.textContent?.trim() === "Automatisering");
    });

    await page.getByLabel("Theme", { exact: true }).selectOption("dark");
    await page.getByLabel("Card width", { exact: true }).selectOption("360");

    await expect(page.locator("body")).toHaveAttribute("data-theme", "dark");
    await expect(page.locator("#active-language")).toHaveText("Nederlands");
    await expect(page.locator("#active-theme")).toHaveText("Dark");
    expect(await page.evaluate(
      () => document.documentElement.style.getPropertyValue("--harness-card-width"),
    )).toBe("360px");
    expect(await page.evaluate(
      () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
    )).toBe(true);

    const params = new URL(page.url()).searchParams;
    expect(params.get("scenario")).toBe("1");
    expect(params.get("lang")).toBe("nl");
    expect(params.get("theme")).toBe("dark");
    expect(params.get("width")).toBe("360");
  });

  test("applies Home Assistant base palette and fixture community themes the way HA does", async ({ page }) => {
    await page.goto("/tests/tools-card-harness.html?scenario=automation-events&theme=Caule%20Black%20Purple");

    // Fixture loaded: HA's real defaults replace the hand-picked palette and
    // the switcher lists the community themes (mode-aware ones twice).
    expect(await page.evaluate(() => window.__toolsCardHarness.themeFixtureLoaded)).toBe(true);
    const options = await page.evaluate(() => window.__toolsCardHarness.themeOptions);
    expect(options.map((option) => option.value)).toEqual(
      expect.arrayContaining(["light", "dark", "Caule Black Purple", "Material You|light", "Material You|dark"]),
    );
    expect(await page.evaluate(() => document.getElementById("harness-fallback-palette").disabled)).toBe(true);

    const resolve = (cssValue) => page.evaluate((value) => {
      const probe = document.createElement("span");
      probe.style.color = value;
      document.body.appendChild(probe);
      const color = getComputedStyle(probe).color;
      probe.remove();
      return color;
    }, cssValue);

    // Flat theme from the URL: HA keeps darkMode=false for themes without
    // modes, the appearance is still detected as dark, and the theme's own
    // var() chains resolve over HA's base (secondary text -> --disabled-color).
    await expect(page.locator("#active-theme")).toHaveText("Caule Black Purple");
    expect(await page.evaluate(() => window.__toolsCardHarness.getThemeState()))
      .toMatchObject({ name: "Caule Black Purple", haDarkMode: false, appearance: "dark" });
    await expect(page.locator("body")).toHaveAttribute("data-theme", "dark");
    expect(await resolve("var(--secondary-text-color)")).toBe("rgb(57, 57, 57)");
    expect(await resolve("var(--ha-card-background)")).toBe("rgb(25, 25, 25)");

    // Mode-aware theme: the dark block layers over HA's dark base vars and
    // hex values get an --rgb-* companion like processTheme generates.
    await page.getByLabel("Theme", { exact: true }).selectOption("Material You|dark");
    await expect(page.locator("#active-theme")).toHaveText("Material You · dark");
    expect(await page.evaluate(() => window.__toolsCardHarness.getThemeState()))
      .toMatchObject({ name: "Material You", haDarkMode: true, appearance: "dark" });
    expect(await page.evaluate(
      () => document.documentElement.style.getPropertyValue("--rgb-card-background-color"),
    )).toBe("");
    expect(await page.evaluate(
      () => window._harnessHass.themes,
    )).toMatchObject({ darkMode: true, theme: "Material You" });
    expect(new URL(page.url()).searchParams.get("theme")).toBe("Material You|dark");

    // HA default light: HA 2026 neutral ramp, and the inline theme vars are
    // cleared again.
    await page.getByLabel("Theme", { exact: true }).selectOption("light");
    await expect(page.locator("#active-theme")).toHaveText("Light");
    expect(await resolve("var(--primary-text-color)")).toBe("rgb(20, 20, 20)");
    expect(await resolve("var(--secondary-text-color)")).toBe("rgb(94, 94, 94)");
    expect(await page.evaluate(() => document.documentElement.style.length)).toBe(
      await page.evaluate(() => [...document.documentElement.style].filter((name) => name === "--harness-card-width").length),
    );

    // Wallpaper theme: the view area paints --lovelace-background (the
    // theme's image) and the card gets the theme's backdrop blur.
    await page.getByLabel("Theme", { exact: true }).selectOption("visionos|dark");
    expect(await page.evaluate(() => getComputedStyle(document.querySelector(".card-area")).backgroundImage))
      .toContain("night.jpg");
    expect(await page.evaluate(() => {
      const card = document.querySelector("sofabaton-control-panel");
      const haCard = card.shadowRoot.querySelector("ha-card");
      return getComputedStyle(haCard).backdropFilter;
    })).toMatch(/blur/);

    // HA default dark: the dark base vars only.
    await page.getByLabel("Theme", { exact: true }).selectOption("dark");
    expect(await resolve("var(--primary-text-color)")).toBe("rgb(225, 225, 225)");
    expect(await resolve("var(--card-background-color)")).toBe("rgb(28, 28, 28)");
    await expect(page.locator("body")).toHaveAttribute("data-theme", "dark");
  });

  test("restores a localized Automation Events scenario from URL state", async ({ page }) => {
    await page.goto(
      "/tests/tools-card-harness.html"
      + "?scenario=automation-events&lang=de&theme=light&width=900",
    );

    await expect(page.locator("#active-scenario-name"))
      .toHaveText("Events — configured actions");
    await expect(page.getByLabel("Language", { exact: true })).toHaveValue("de");
    expect(await page.evaluate(
      () => document.documentElement.style.getPropertyValue("--harness-card-width"),
    )).toBe("900px");
    expect(await page.evaluate(
      () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
    )).toBe(true);

    await page.waitForFunction(() => {
      const card = document.querySelector("sofabaton-control-panel");
      const tab = card?.shadowRoot?.querySelector("sofabaton-wifi-commands-tab");
      return tab?.shadowRoot?.textContent?.includes("Hub-Ereignisse");
    });

    const result = await page.evaluate(() => ({
      calls: window.__toolsCardHarness.getCalls()
        .filter((call) => call.channel === "ws")
        .map((call) => call.message?.type),
      unhandled: window.__toolsCardHarness.getUnhandledCalls(),
    }));
    expect(result.calls).toContain("sofabaton_x1s/hub_event_actions/get");
    expect(result.calls).toContain("sofabaton_x1s/wifi_event/list");
    expect(result.unhandled).toEqual([]);
  });

  test("fails unknown websocket operations visibly", async ({ page }) => {
    await page.goto("/tests/tools-card-harness.html");
    await page.evaluate(async () => {
      try {
        await window.__toolsCardHarness.getCard()._snapshot.hass.callWS({
          type: "sofabaton_x1s/not_a_real_operation",
        });
      } catch (_error) {
        // Expected: the harness is deliberately strict.
      }
    });

    await expect(page.locator("#unhandled-api-count")).toHaveText("1 unhandled API call");
    const unhandled = await page.evaluate(
      () => window.__toolsCardHarness.getUnhandledCalls(),
    );
    expect(unhandled).toEqual([expect.objectContaining({
      channel: "ws",
      message: { type: "sofabaton_x1s/not_a_real_operation" },
    })]);
  });

  // One test per language, so each gets its own budget: both languages in
  // one test outgrew 60 s on the Windows runner as scenarios were added.
  for (const [language, name] of [["en", "English"], ["zh-hans", "Chinese"]]) {
    test(`loads every scenario in ${name} without setup or API failures`, async ({ page }) => {
      test.setTimeout(60_000);
      await page.goto("/tests/tools-card-harness.html");
      const scenarioIds = await page.evaluate(
        () => window.__toolsCardHarness.scenarioIds,
      );
      const failures = [];

      await page.evaluate(
        (value) => window.__toolsCardHarness.setLanguage(value),
        language,
      );
      for (const scenarioId of scenarioIds) {
        const result = await page.evaluate(async (id) => {
          let error = null;
          try {
            await window.__toolsCardHarness.loadScenario(id);
          } catch (reason) {
            error = String(reason?.message ?? reason);
          }
          return {
            error,
            unhandled: window.__toolsCardHarness.getUnhandledCalls(),
          };
        }, scenarioId);
        if (result.error || result.unhandled.length) {
          failures.push({ language, scenarioId, ...result });
        }
      }

      expect(failures).toEqual([]);
    });
  }

  test("interactive scenarios reach the visible state promised by their labels", async ({ page }) => {
    test.setTimeout(45_000);
    await page.goto("/tests/tools-card-harness.html?lang=zh-hans");

    const inspect = async (scenarioId) => page.evaluate(async (id) => {
      await window.__toolsCardHarness.loadScenario(id);
      const card = window.__toolsCardHarness.getCard();
      const root = card?.shadowRoot;
      const editor = root?.querySelector("sofabaton-activities-tab");
      const wifi = root?.querySelector("sofabaton-wifi-commands-tab");
      const backup = root?.querySelector("sofabaton-backup-tab");
      return {
        selectedTab: card?._snapshot?.selectedTab ?? null,
        selectedCacheSection: card?._snapshot?.selectedCacheSection ?? null,
        openEntity: card?._snapshot?.openEntity ?? null,
        contentsGeneration: card?._snapshot?.contents?.hubs?.[0]?.cache_generation ?? null,
        firstActivity: card?._snapshot?.contents?.hubs?.[0]?.activities?.[0]?.name ?? null,
        addDeviceOpen: Boolean(card?._addDeviceOpen),
        refreshSpinner: Boolean(root?.querySelector(".icon-btn.spinning")),
        editor: editor ? { kind: editor.kind, stage: editor._stage } : null,
        wifi: wifi ? {
          section: wifi.selectedSection,
          deviceKey: wifi._selectedDeviceKey,
          commandModal: wifi._activeCommandModal,
          createModalOpen: wifi._createDeviceModalOpen,
          deleteDeviceKey: wifi._deleteDeviceKey,
        } : null,
        backup: backup ? {
          section: backup.selectedSection,
          backupStatus: backup._backupProgress?.status ?? null,
          restoreStatus: backup._restoreProgress?.status ?? null,
          hasRestoreBundle: Boolean(backup._restoreBundle),
          editDetailKind: backup._editDetailKind ?? null,
        } : null,
      };
    }, scenarioId);

    expect(await inspect("8")).toMatchObject({
      selectedTab: "cache",
      selectedCacheSection: "devices",
    });
    expect(await inspect("9")).toMatchObject({
      selectedCacheSection: "devices",
      openEntity: "dev-7",
    });
    expect(await inspect("add-device")).toMatchObject({
      selectedCacheSection: "devices",
      addDeviceOpen: true,
    });
    expect(await inspect("10")).toMatchObject({
      contentsGeneration: 2,
      firstActivity: "Watch TV (renamed elsewhere)",
    });
    expect(await inspect("11")).toMatchObject({
      selectedCacheSection: "devices",
      refreshSpinner: true,
    });
    expect(await inspect("activities-capture")).toMatchObject({
      editor: { kind: "activity" },
    });
    expect(await inspect("device-editor")).toMatchObject({
      editor: { kind: "device" },
    });
    expect(await inspect("backup-progress")).toMatchObject({
      backup: { section: "make", backupStatus: "running" },
    });
    expect(await inspect("backup-edit")).toMatchObject({
      backup: { section: "edit", editDetailKind: "activity" },
    });
    expect(await inspect("restore-selection")).toMatchObject({
      backup: { section: "restore", hasRestoreBundle: true },
    });
    expect(await inspect("restore-complete")).toMatchObject({
      backup: { section: "restore", restoreStatus: "success" },
    });
    expect(await inspect("automation-events")).toMatchObject({
      wifi: { section: "hub_events" },
    });
    expect(await inspect("18")).toMatchObject({
      wifi: { section: "wifi", deviceKey: null },
    });
    expect(await inspect("21")).toMatchObject({
      wifi: { deviceKey: "dev-lr" },
    });
    expect(await inspect("22")).toMatchObject({
      wifi: { deviceKey: "dev-lr", commandModal: "details" },
    });
    expect(await inspect("24")).toMatchObject({
      wifi: { deviceKey: null, createModalOpen: true },
    });
    expect(await inspect("25")).toMatchObject({
      wifi: { deviceKey: null, deleteDeviceKey: "dev-br" },
    });
  });

  test("creates a device from the Hub tab dialog and opens the live editor on it", async ({ page }) => {
    await page.goto("/tests/tools-card-harness.html");
    await page.evaluate(() => window.__toolsCardHarness.loadScenario("add-device"));

    const card = page.locator("sofabaton-control-panel");
    const dialog = card.locator(".cache-dialog");
    await expect(dialog).toBeVisible();
    // Class list follows the hub line (X1S in the connected fixture): generic
    // Wifi HTTP present, MQTT absent, Bluetooth never offered.
    const classes = await dialog.locator(".cache-dialog-select option").evaluateAll(
      (options) => options.map((option) => option.value),
    );
    expect(classes).toEqual(["ir", "wifi_roku", "wifi_hue", "wifi_sonos", "wifi_ip"]);

    await dialog.locator(".cache-dialog-input[type=text]").fill("Hue Bridge");
    await dialog.locator(".cache-dialog-select").selectOption("wifi_hue");
    // The Home Assistant hint only shows for the classes it applies to.
    await expect(dialog.locator(".cache-dialog-hint")).toHaveCount(0);
    await dialog.locator(".cache-dialog-select").selectOption("wifi_ip");
    await expect(dialog.locator(".cache-dialog-hint")).toHaveCount(1);
    await dialog.locator(".cache-dialog-select").selectOption("wifi_hue");
    await dialog.locator(".cache-footer-btn--primary").click();

    await page.waitForFunction(() => {
      const card = window.__toolsCardHarness.getCard();
      return card?._editingEntity?.kind === "device";
    });
    const result = await page.evaluate(() => {
      const card = window.__toolsCardHarness.getCard();
      const create = window.__toolsCardHarness.getCalls()
        .filter((call) => call.channel === "ws" && call.message?.type === "sofabaton_x1s/device/create")
        .map((call) => call.message);
      return {
        create,
        editing: card._editingEntity,
        dialogOpen: card._addDeviceOpen,
        unhandled: window.__toolsCardHarness.getUnhandledCalls(),
      };
    });
    expect(result.create).toEqual([
      { type: "sofabaton_x1s/device/create", entry_id: "hub-1", name: "Hue Bridge", device_class: "wifi_hue" },
    ]);
    expect(result.editing).toEqual({ kind: "device", id: 40 });
    expect(result.dialogOpen).toBe(false);
    expect(result.unhandled).toEqual([]);
  });

  test("the latest scenario wins when setup overlaps", async ({ page }) => {
    await page.goto("/tests/tools-card-harness.html");
    await page.evaluate(async () => {
      await Promise.allSettled([
        window.__toolsCardHarness.loadScenario("21"),
        window.__toolsCardHarness.loadScenario("24"),
      ]);
    });

    await expect(page.locator("#active-scenario-name")).toHaveText("24. Create device modal");
    expect(new URL(page.url()).searchParams.get("scenario")).toBe("24");
    expect(await page.evaluate(() => {
      const card = window.__toolsCardHarness.getCard();
      const wifi = card?.shadowRoot?.querySelector("sofabaton-wifi-commands-tab");
      return {
        selectedDeviceKey: wifi?._selectedDeviceKey ?? null,
        createModalOpen: wifi?._createDeviceModalOpen ?? false,
      };
    })).toEqual({ selectedDeviceKey: null, createModalOpen: true });
  });

  test("a refused Wifi sync names its reason in the dock, never as backend text", async ({ page }) => {
    await page.goto("/tests/tools-card-harness.html");
    await page.evaluate(() => window.__toolsCardHarness.loadScenario("wifi-sync-refused"));
    await page.waitForFunction(() => {
      const tab = window.__toolsCardHarness.getCard().shadowRoot?.querySelector("sofabaton-wifi-commands-tab");
      return Boolean(tab?.shadowRoot?.querySelector(".detail-sync-btn:not([disabled])"));
    });
    await page.evaluate(() => {
      const tab = window.__toolsCardHarness.getCard().shadowRoot.querySelector("sofabaton-wifi-commands-tab");
      tab.shadowRoot.querySelector(".detail-sync-btn").click();
    });
    const dock = () => page.evaluate(() =>
      window.__toolsCardHarness.getCard().shadowRoot?.querySelector(".card-bottom-dock-status")?.textContent?.trim() ?? "");
    await expect.poll(dock).toBe("Activities on the hub changed. Re-select this Wifi Device's activities, save, and sync again.");
    const calls = await page.evaluate(() => window.__toolsCardHarness.getCalls());
    expect(calls.some((call) => call.channel === "service")).toBe(false);
    const allText = await page.evaluate(() => {
      const collect = (root) => [...root.querySelectorAll("*")].map((el) =>
        (el.shadowRoot ? collect(el.shadowRoot) : "") + (el.childElementCount ? "" : el.textContent)).join(" ");
      return collect(window.__toolsCardHarness.getCard().shadowRoot);
    });
    expect(allText).not.toContain("Failed Activity validation");
  });

  // How Wifi Command presses reach Home Assistant
  // (docs/internal/wifi-webhook-transport-plan.md, wave 3).

  // The banner lives in the HTTP / MQTT pill's dropdown now.
  const wifiPill = (page) => page.locator("sofabaton-wifi-commands-tab .detail-title-row .delivery-pill");
  const wifiPop = (page) => page.locator("sofabaton-wifi-commands-tab .delivery-pop");
  const editorPill = (page) => page.locator("sofabaton-activities-tab sofabaton-edit-detail-view .delivery-pill");
  const editorPop = (page) => page.locator("sofabaton-activities-tab sofabaton-edit-detail-view .delivery-pop");
  const wsTypes = (page) => page.evaluate(() => window.__toolsCardHarness.getCalls().map((call) => call.message?.type));

  test("a failed delivery test turns the pill amber; its dropdown names the flow to allow, and Test clears it", async ({ page }) => {
    await page.goto("/tests/tools-card-harness.html");
    await page.evaluate(() => window.__toolsCardHarness.loadScenario("wifi-delivery-failed"));
    // At rest: no banner, the pill warns.
    await expect(wifiPill(page)).toHaveClass(/attention/);
    await expect(page.locator("sofabaton-wifi-commands-tab .delivery-panel")).toHaveCount(0);
    await expect(wifiPop(page)).toHaveCount(0);
    await wifiPill(page).click();
    await expect(wifiPop(page)).toContainText("The test command did not reach Home Assistant.");
    await expect(wifiPop(page)).toContainText("The hub calls this integration's HTTP listener at http://192.168.1.10:8060.");
    await expect(wifiPop(page)).toContainText("Allow TCP from the hub (192.168.1.110) to port 8060 on the Home Assistant host");
    await expect(wifiPop(page).locator("a")).toHaveAttribute("href", /networking\.md#optional--wifi-commands-and-wifi-events/);
    // An X2 with MQTT: the method choice sits under the status.
    await expect(wifiPop(page)).toContainText("Delivery method");
    await wifiPop(page).locator(".delivery-test-btn").click();
    await expect(wifiPop(page)).toContainText("Test command received (0.8 s).");
    await expect(wifiPop(page)).not.toContainText("did not reach");
    await expect(wifiPill(page)).not.toHaveClass(/attention/);
    const types = await wsTypes(page);
    expect(types).toContain("sofabaton_x1s/command_config/test_delivery");
    // An HTTP device never asks the hub for its broker link.
    expect(types).not.toContain("sofabaton_x1s/hub_mqtt/status");
    // Escape closes the dropdown.
    await page.keyboard.press("Escape");
    await expect(wifiPop(page)).toHaveCount(0);
  });

  test("the delivery dropdown lies over the command list's search and filters", async ({ page }) => {
    for (const width of [390, 900]) {
      await page.goto(`/tests/tools-card-harness.html?width=${width}`);
      await page.evaluate(() => window.__toolsCardHarness.loadScenario("wifi-model-full"));
      await wifiPill(page).click();
      const pop = wifiPop(page);
      await expect(pop).toBeVisible();
      const [box, tools] = [await pop.boundingBox(), await wifiTab(page).locator(".wm-tools").boundingBox()];
      expect(box.y + box.height, "the dropdown reaches the search row").toBeGreaterThan(tools.y);
      const covered = await pop.evaluate((element) => {
        const { left, top, width: w, height: h } = element.getBoundingClientRect();
        const out = [];
        for (let x = left + 14; x < left + w - 14; x += 20) {
          for (let y = top + 14; y < top + h - 14; y += 12) {
            const hit = element.getRootNode().elementFromPoint(x, y);
            if (hit !== element && !element.contains(hit)) out.push(`${Math.round(x)},${Math.round(y)} ${hit?.className}`);
          }
        }
        return out;
      });
      expect(covered, `at ${width} px`).toEqual([]);
      // A tap beside it closes it, on the search row too.
      await page.mouse.click(tools.x + tools.width - 4, tools.y + tools.height / 2);
      await expect(pop).toHaveCount(0);
    }
  });

  test("an MQTT device whose hub has no broker says so in the dropdown and sets it up from there", async ({ page }) => {
    await page.goto("/tests/tools-card-harness.html");
    await page.evaluate(() => window.__toolsCardHarness.loadScenario("wifi-delivery-mqtt-no-broker"));
    await expect(wifiPill(page)).toHaveClass(/attention/);
    // At rest only the stored record is read: no hub exchange.
    expect(await wsTypes(page)).not.toContain("sofabaton_x1s/hub_mqtt/status");
    await wifiPill(page).click();
    await expect(wifiPop(page)).toContainText("The hub is not connected to an MQTT broker.");
    await expect(wifiPop(page)).toContainText("Home Assistant's broker: core-mosquitto:1883.");
    // The broker problem leads; the failed test shrinks to one line.
    await expect(wifiPop(page)).not.toContainText("same broker Home Assistant uses");
    expect(await wsTypes(page)).toContain("sofabaton_x1s/hub_mqtt/status");
    await wifiPop(page).locator(".delivery-broker-setup").click();
    await expect(page.locator("sofabaton-wifi-commands-tab .broker-dialog")).toBeVisible();
    await page.locator("sofabaton-wifi-commands-tab .broker-connect").click();
    await expect(page.locator("sofabaton-wifi-commands-tab .broker-done")).toBeVisible();
    await page.locator("sofabaton-wifi-commands-tab .broker-done").click();
    await wifiPill(page).click();
    await expect(wifiPop(page)).not.toContainText("The hub is not connected to an MQTT broker.");
    await expect(wifiPop(page)).toContainText("The test command did not reach Home Assistant.");
  });

  test("a method picked in the Wifi Commands header waits for Sync, and Undo takes it back", async ({ page }) => {
    await page.goto("/tests/tools-card-harness.html");
    await page.evaluate(() => window.__toolsCardHarness.loadScenario("wifi-delivery-failed"));
    await wifiPill(page).click();
    await wifiPop(page).locator(".delivery-option[data-transport='mqtt']").click();
    await expect(wifiPill(page)).toHaveClass(/mqtt pending/);
    await expect(wifiPop(page)).toContainText("Switches to MQTT on the next Sync. Until then, button presses keep using HTTP.");
    await expect(page.locator("sofabaton-wifi-commands-tab .detail-sync-btn")).toHaveClass(/sync-btn-primary/);
    const calls = await page.evaluate(() => window.__toolsCardHarness.getCalls().map((call) => call.message));
    expect(calls.some((m) => m?.type === "sofabaton_x1s/command_config/set_transport" && m.transport === "mqtt")).toBe(true);
    await wifiPop(page).locator(".delivery-undo").click();
    await expect(wifiPill(page)).not.toHaveClass(/pending/);
  });

  test("the Hub editor's pill on an X1S shows the path and Test without a method choice", async ({ page }) => {
    await page.goto("/tests/tools-card-harness.html");
    await page.evaluate(() => window.__toolsCardHarness.loadScenario("device-editor-wifi-x1s"));
    await expect(editorPill(page)).toHaveClass(/attention/);
    await editorPill(page).click();
    await expect(editorPop(page)).toContainText("Allow TCP from the hub (192.168.1.110) to port 8060");
    await expect(editorPop(page).locator(".delivery-method")).toHaveCount(0);
    await editorPop(page).locator(".delivery-test-btn").click();
    await expect(editorPop(page)).toContainText("Test command received (0.8 s).");
  });

  test("the Hub editor's pill on an X2 picks MQTT as a pending edit for the next Sync", async ({ page }) => {
    await page.goto("/tests/tools-card-harness.html");
    await page.evaluate(() => window.__toolsCardHarness.loadScenario("device-editor-wifi-transport"));
    await expect(editorPill(page)).not.toHaveClass(/attention/);
    await editorPill(page).click();
    await expect(editorPop(page)).toContainText("Test command received (0.6 s).");
    await expect(editorPop(page)).toContainText("5 minutes ago");
    await editorPop(page).locator(".delivery-option[data-transport='mqtt']").click();
    await expect(editorPill(page)).toHaveClass(/mqtt pending/);
    // The broker link was checked before the pick counted.
    expect(await wsTypes(page)).toContain("sofabaton_x1s/hub_mqtt/status");
  });

  test("MQTT waits for the hub's broker, and Set it up connects it with Home Assistant's login", async ({ page }) => {
    await page.goto("/tests/tools-card-harness.html");
    await page.evaluate(() => window.__toolsCardHarness.loadScenario("wifi-create-mqtt-no-broker"));
    await page.waitForFunction(() => Boolean(window.__toolsCardHarness.getCard().shadowRoot
      ?.querySelector("sofabaton-wifi-commands-tab")?.shadowRoot?.querySelector(".transport-option")));
    const dialog = () => page.evaluate(() => {
      const root = window.__toolsCardHarness.getCard().shadowRoot.querySelector("sofabaton-wifi-commands-tab").shadowRoot;
      return {
        options: [...root.querySelectorAll(".transport-option-name")].map((node) => node.textContent.trim()),
        selected: root.querySelector(".transport-option.selected .transport-option-name")?.textContent?.trim(),
        check: root.querySelector(".transport-option-check")?.textContent?.trim() ?? "",
        createDisabled: Boolean(root.querySelector(".dialog-footer .dialog-btn-primary")?.disabled),
      };
    });
    // MQTT is preselected where it is offered, and its broker link is read at once.
    await expect.poll(async () => (await dialog()).check).toBe("The hub isn't connected to an MQTT broker. Set it up now?");
    expect(await dialog()).toMatchObject({ options: ["MQTT", "HTTP"], selected: "MQTT" });
    expect((await dialog()).createDisabled).toBe(true);
    await page.evaluate(() => {
      const root = window.__toolsCardHarness.getCard().shadowRoot.querySelector("sofabaton-wifi-commands-tab").shadowRoot;
      root.querySelector(".transport-setup-btn").click();
    });
    await page.waitForFunction(() => Boolean(window.__toolsCardHarness.getCard().shadowRoot
      .querySelector("sofabaton-wifi-commands-tab").shadowRoot.querySelector(".broker-dialog")));
    await page.evaluate(() => {
      window.__toolsCardHarness.getCard().shadowRoot.querySelector("sofabaton-wifi-commands-tab")
        .shadowRoot.querySelector(".broker-connect").click();
    });
    await page.waitForFunction(() => Boolean(window.__toolsCardHarness.getCard().shadowRoot
      .querySelector("sofabaton-wifi-commands-tab").shadowRoot.querySelector(".broker-done")));
    await page.evaluate(() => {
      window.__toolsCardHarness.getCard().shadowRoot.querySelector("sofabaton-wifi-commands-tab")
        .shadowRoot.querySelector(".broker-done").click();
    });
    await expect.poll(async () => (await dialog()).createDisabled).toBe(false);
    const setup = (await page.evaluate(() => window.__toolsCardHarness.getCalls()))
      .find((call) => call.message?.type === "sofabaton_x1s/hub_mqtt/setup");
    // Home Assistant's own login: the password never passes through the card.
    expect(setup.message).toEqual({
      type: "sofabaton_x1s/hub_mqtt/setup",
      entry_id: "hub-1",
      host: "192.168.1.10",
      port: 1883,
      use_ha_login: true,
    });
  });

  test("Settings splits into a This Hub and an All Hubs subtab, and remembers the choice", async ({ page }) => {
    await page.goto("/tests/tools-card-harness.html");
    await page.evaluate(() => window.__toolsCardHarness.loadScenario("1"));
    const view = () => page.evaluate(() => {
      const root = window.__toolsCardHarness.getCard().shadowRoot;
      return {
        tabs: [...root.querySelectorAll(".settings-panel .secondary-tab-btn")].map((tab) => ({
          label: tab.textContent.replace(/\s+/g, " ").trim(),
          active: tab.classList.contains("active"),
        })),
        hubCard: Boolean(root.querySelector(".settings-body .hub-compact-card")),
        rows: [...root.querySelectorAll(".settings-list .setting-title")].map((title) => title.textContent.trim()),
        pills: root.querySelectorAll(".setting-global-tag").length,
      };
    });
    await expect.poll(async () => (await view()).rows.length).toBeGreaterThan(0);
    // The hub's own settings, under its card, on the left subtab.
    expect(await view()).toEqual({
      tabs: [{ label: "This Hub", active: true }, { label: "All Hubs", active: false }],
      hubCard: true,
      rows: ["Hex Logging", "Proxy", "Wifi Device", "Find Remote", "Sync Remote"],
      pills: 0,
    });
    await page.locator(".settings-panel .secondary-tab-btn", { hasText: "All Hubs" }).click();
    expect(await view()).toEqual({
      tabs: [{ label: "This Hub", active: false }, { label: "All Hubs", active: true }],
      hubCard: false,
      rows: ["Persistent Cache", "Hub Tab Clicks", "Sidebar Panel", "Network Ports"],
      pills: 0,
    });
    const saved = await page.evaluate(() =>
      JSON.parse(localStorage.getItem("sofabaton_x1s:tools_card:view_state:v1") || "{}").selectedSettingsSection);
    expect(saved).toBe("global");
  });

  test("Sidebar Panel: Links only reads back and drops the rename pencil", async ({ page }) => {
    await page.goto("/tests/tools-card-harness.html");
    await page.evaluate(() => window.__toolsCardHarness.loadScenario("settings-global-ports"));
    const tile = page.locator(".setting-tile", { has: page.locator(".setting-title", { hasText: "Sidebar Panel" }) });
    const select = tile.locator("select");
    await expect(select.locator("option")).toHaveText(["Off", "All users", "Admins only", "Links only"]);
    await select.selectOption("all");
    await expect(tile.locator(".setting-inline-rename-btn")).toBeVisible();
    await select.selectOption("links");
    await expect(select).toHaveValue("links");
    await expect(tile.locator(".setting-inline-rename-btn")).toHaveCount(0);
    await expect(tile).toContainText("All users can open the remote through a link. Only administrators can open the Control Panel here.");
    await select.selectOption("admin");
    await expect(tile).toContainText("Only administrators can see the sidebar entry");
    await select.selectOption("off");
    await expect(tile).toContainText("links to this panel stop working");
  });

  test("Network Ports: the dialog checks the ports, shows one in use, and saves all three", async ({ page }) => {
    await page.goto("/tests/tools-card-harness.html");
    await page.evaluate(() => window.__toolsCardHarness.loadScenario("settings-global-ports"));
    const tile = page.locator(".setting-ports");
    await expect(tile).toContainText("Hubs connect on TCP 8200, the Sofabaton app finds Home Assistant on UDP 8102, and HTTP-delivered Wifi Commands arrive on TCP 8060.");
    await tile.click();
    const dialog = page.locator(".ports-dialog");
    await expect(dialog).toBeVisible();
    const field = (key) => dialog.locator(`#sb-ports-${key} input`);
    const setPort = async (key, value) => {
      await field(key).fill(value);
      await field(key).dispatchEvent("change");
    };
    const portCalls = () => page.evaluate(() => window.__toolsCardHarness.getCalls()
      .filter((call) => call.message?.type === "sofabaton_x1s/control_panel/set_listener_ports")
      .map(({ message: { type: _type, ...ports } }) => ports));

    // Checked here: a number in range, and two TCP listeners on one port.
    await setPort("hub_listen_base", "70000");
    await dialog.locator(".ports-save").click();
    await expect(dialog.locator("#sb-ports-hub_listen_base-error")).toHaveText("Enter a port number from 1 to 65535.");
    await setPort("hub_listen_base", "8060");
    await dialog.locator(".ports-save").click();
    await expect(dialog.locator("#sb-ports-hub_listen_base-error")).toHaveText("The hub port and the Wifi Commands port need to differ.");
    expect(await portCalls()).toEqual([]);

    // Checked by Home Assistant: a port another program holds.
    await setPort("hub_listen_base", "8201");
    await dialog.locator(".ports-save").click();
    await expect(dialog.locator("#sb-ports-hub_listen_base-error"))
      .toHaveText("Port 8201 is already in use on the Home Assistant host. Port 8202 is free.");
    await expect(dialog).toBeVisible();

    await setPort("hub_listen_base", "8300");
    await setPort("roku_listen_port", "8061");
    await dialog.locator(".ports-save").click();
    await expect(dialog).toBeHidden();
    expect(await portCalls()).toEqual([
      { hub_listen_base: 8201, proxy_udp_port: 8102, roku_listen_port: 8060 },
      { hub_listen_base: 8300, proxy_udp_port: 8102, roku_listen_port: 8061 },
    ]);
    await expect(tile).toContainText("TCP 8300");
    await expect(tile).toContainText("TCP 8061");
  });

  test("the X2 Settings tab shows the hub's broker, and Change warns before replacing it", async ({ page }) => {
    await page.goto("/tests/tools-card-harness.html");
    await page.evaluate(() => window.__toolsCardHarness.loadScenario("settings-x2-broker"));
    const tile = () => page.evaluate(() =>
      window.__toolsCardHarness.getCard().shadowRoot?.querySelector(".setting-broker")?.textContent?.replace(/\s+/g, " ").trim() ?? "");
    await expect.poll(tile).toContain("The hub is not connected to an MQTT broker.");
    expect(await tile()).toContain("Home Assistant's broker: core-mosquitto:1883.");
    expect(await tile()).toContain("Set up");
    await page.evaluate(() => window.__toolsCardHarness.getCard().shadowRoot.querySelector(".setting-broker").click());
    await page.waitForFunction(() => Boolean(window.__toolsCardHarness.getCard().shadowRoot.querySelector(".broker-dialog")));
    // A disconnected hub may still have saved settings: the warning is always present.
    expect(await page.evaluate(() => Boolean(window.__toolsCardHarness.getCard().shadowRoot.querySelector(".broker-warning")))).toBe(true);
    await page.evaluate(() => window.__toolsCardHarness.getCard().shadowRoot.querySelector(".broker-connect").click());
    await page.waitForFunction(() => Boolean(window.__toolsCardHarness.getCard().shadowRoot.querySelector(".broker-done")));
    await page.evaluate(() => window.__toolsCardHarness.getCard().shadowRoot.querySelector(".broker-done").click());
    await expect.poll(tile).toContain("The hub is connected to an MQTT broker.");
    expect(await tile()).toContain("Change");
    await page.evaluate(() => window.__toolsCardHarness.getCard().shadowRoot.querySelector(".setting-broker").click());
    await page.waitForFunction(() => Boolean(window.__toolsCardHarness.getCard().shadowRoot.querySelector(".broker-warning")));
    expect(await page.evaluate(() =>
      window.__toolsCardHarness.getCard().shadowRoot.querySelector(".broker-warning").textContent.trim()))
      .toContain("This replaces any MQTT broker settings saved on the hub");
  });

  test("broker validation stays localized and identifies the invalid field", async ({ page }) => {
    await page.goto("/tests/tools-card-harness.html?width=360");
    await page.evaluate(async () => {
      await window.__toolsCardHarness.setLanguage("fr");
      await window.__toolsCardHarness.loadScenario("settings-x2-broker");
    });
    await page.locator(".setting-broker").click();
    const dialog = page.locator(".broker-dialog");
    await expect(dialog.locator(".broker-warning")).toBeVisible();
    const address = dialog.locator("#sb-broker-host input");
    await address.fill("999.999.999.999");
    await address.dispatchEvent("change");
    await dialog.locator(".broker-connect").click();
    await expect(dialog.locator("#sb-broker-host-error")).toHaveText("Saisissez une adresse IPv4 valide pour le broker.");
    await address.fill("192.168.1.10");
    await address.dispatchEvent("change");
    const port = dialog.locator("#sb-broker-port input");
    await port.fill("65536");
    await port.dispatchEvent("change");
    await dialog.locator(".broker-connect").click();
    await expect(dialog.locator("#sb-broker-port-error")).toHaveText("Saisissez un numéro de port compris entre 1 et 65535.");
    const calls = await page.evaluate(() => window.__toolsCardHarness.getCalls());
    expect(calls.some((call) => call.message?.type === "sofabaton_x1s/hub_mqtt/setup")).toBe(false);
  });

  test("the broker line is per hub: absent on another hub's tab, a hub row on the X2's own", async ({ page }) => {
    await page.goto("/tests/tools-card-harness.html");
    await page.evaluate(() => window.__toolsCardHarness.loadScenario("settings-x2-broker-other-hub"));
    const rows = () => page.evaluate(() =>
      [...window.__toolsCardHarness.getCard().shadowRoot.querySelectorAll(".settings-list .setting-tile")].map((row) => ({
        broker: row.classList.contains("setting-broker"),
        text: row.textContent.replace(/\s+/g, " ").trim(),
      })));
    await expect.poll(async () => (await rows()).length).toBeGreaterThan(0);
    // The X1S's tab has no broker line, and nothing asks the X2 for one.
    expect((await rows()).some((row) => row.broker)).toBe(false);
    const brokerCalls = () => page.evaluate(() =>
      window.__toolsCardHarness.getCalls().filter((call) => String(call.message?.type ?? "").startsWith("sofabaton_x1s/hub_mqtt/")).length);
    expect(await brokerCalls()).toBe(0);
    await page.evaluate(() => window.__toolsCardHarness.getCard()._store.selectHub("hub-x2"));
    await expect.poll(async () => (await rows()).find((row) => row.broker)?.text ?? "")
      .toContain("The hub is connected to an MQTT broker.");
    const tile = (await rows()).find((row) => row.broker);
    // A hub row: on the left (This Hub) subtab, next to the hub's own settings.
    expect(await page.evaluate(() =>
      window.__toolsCardHarness.getCard().shadowRoot.querySelector(".settings-panel .secondary-tab-btn.active")?.textContent.trim()))
      .toBe("This Hub");
    expect(tile.text).not.toContain("Basement X2");
    expect(tile.text).toContain("Change");
  });
  // The IR pill of an X2 IR device (docs/internal/ir-emitter-pill-plan.md, IR3).
  const irDetail = "sofabaton-activities-tab sofabaton-edit-detail-view";
  const irPill = (page) => page.locator(`${irDetail} button.ir-pill`);
  const irPop = (page) => page.locator(`${irDetail} .ir-pop`);
  const irRow = (page, key) => irPop(page).locator(`.ir-row[data-row="${key}"]`);
  const irReads = (page) => page.evaluate(() => window.__toolsCardHarness.getCalls()
    .filter((call) => call.message?.type === "sofabaton_x1s/ir_emitters/status")
    .map((call) => Boolean(call.message.refresh)));
  const irSync = (page) => page.locator(`${irDetail} .detail-sync-btn`);
  const irBox = (locator) => locator.evaluate((el) => {
    const b = el.getBoundingClientRect();
    return { left: b.left, right: b.right, top: b.top, bottom: b.bottom, width: b.width };
  });
  const irFocused = (page) => page.evaluate(() => {
    let el = document.activeElement;
    while (el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement;
    return { cls: String(el?.className ?? ""), row: el?.closest?.(".ir-row")?.dataset?.row ?? null, choice: el?.dataset?.choice ?? null };
  });

  // An open dropdown is fixed: it re-measures when its trigger moves (a
  // resize, a layout shift above the card), instead of staying where it opened.
  // Under or above the trigger, and lined up with the edges it was lined up
  // with when it opened (the end edge, or both for a list as wide as its trigger).
  const fitOf = (p, d) => ({
    side: Math.abs(d.top - (p.bottom + 4)) <= 1 || Math.abs(d.bottom - (p.top - 4)) <= 1,
    left: Math.abs(d.left - p.left) <= 1,
    right: Math.abs(d.right - p.right) <= 1,
    overlap: d.left < p.right && d.right > p.left,
  });
  const followsPill = async (pill, pop, opened) => {
    await expect.poll(async () => {
      const fit = fitOf(await irBox(pill), await irBox(pop));
      return fit.side && fit.overlap && (!opened?.left || fit.left) && (!opened?.right || fit.right);
    }).toBe(true);
  };
  const movePage = async (page, pill, pop, { shift = true, width = 900, height = 1200 } = {}) => {
    await followsPill(pill, pop);
    const opened = fitOf(await irBox(pill), await irBox(pop));
    const before = await irBox(pill);
    if (shift) {
      await page.evaluate(() => { document.body.style.paddingTop = "140px"; });
      await expect.poll(async () => (await irBox(pill)).top).toBeGreaterThan(before.top + 100);
      await followsPill(pill, pop, opened);
    }
    await page.setViewportSize({ width, height });
    await expect.poll(async () => (await irBox(pill)).left).not.toBe(before.left);
    await followsPill(pill, pop, opened);
  };

  test("the role menu and the macro picker follow their trigger when the page moves underneath", async ({ page }) => {
    await page.setViewportSize({ width: 1100, height: 900 });
    await page.goto("/tests/tools-card-harness.html?scenario=macro-add-step&width=900");
    const detail = page.locator("sofabaton-control-panel sofabaton-backup-tab sofabaton-edit-detail-view");
    await expect(detail.locator(".dialog")).toBeVisible();
    await detail.locator(".dialog button", { hasText: "Cancel" }).click();
    await detail.locator(".back-btn").click();
    // The role menu in the activity editor: a layout shift, then a narrower window.
    const roleTrigger = detail.locator(".role-trigger").first();
    await roleTrigger.click();
    const roleMenu = detail.locator(".role-menu");
    await expect(roleMenu).toBeVisible();
    await movePage(page, roleTrigger, roleMenu, { width: 800, height: 900 });
    await detail.locator(".member-add-backdrop").click();
    await expect(roleMenu).toHaveCount(0);
    await page.evaluate(() => { document.body.style.paddingTop = ""; });
    await page.setViewportSize({ width: 1100, height: 900 });
    // The macro picker in the assignment dialog: a resize re-centers the dialog.
    await detail.locator(".edit-selection-row--footer").click();
    await detail.locator(".quick-access-add-btn").first().click();
    await expect(detail.locator(".dialog")).toBeVisible();
    await detail.locator(".kind-seg-btn", { hasText: "Macro" }).first().click();
    const pickerTrigger = detail.locator(".macro-picker-trigger").first();
    await pickerTrigger.click();
    const picker = detail.locator(".macro-picker-menu");
    await expect(picker).toBeVisible();
    await movePage(page, pickerTrigger, picker, { shift: false, width: 800, height: 900 });
  });

  test("an open IR dropdown follows its pill when the page moves underneath", async ({ page }) => {
    await page.goto("/tests/tools-card-harness.html");
    await page.evaluate(() => window.__toolsCardHarness.loadScenario("device-editor-ir-repeaters"));
    await irPill(page).click();
    await expect(irPop(page).locator('[data-status="checking"]')).toHaveCount(0);
    await movePage(page, irPill(page), irPop(page));
    await page.screenshot({ path: test.info().outputPath("ir-pop-follows.png") });
  });

  test("an open delivery dropdown follows its pill when the page moves underneath", async ({ page }) => {
    await page.goto("/tests/tools-card-harness.html");
    await page.evaluate(() => window.__toolsCardHarness.loadScenario("wifi-delivery-failed"));
    await wifiPill(page).click();
    await expect(wifiPop(page)).toContainText("The test command did not reach Home Assistant.");
    await movePage(page, wifiPill(page), wifiPop(page));
  });

  test("the IR pill reads the paired list when it opens; a pick waits for Sync and Undo takes it back", async ({ page }) => {
    await page.goto("/tests/tools-card-harness.html");
    await page.evaluate(() => window.__toolsCardHarness.loadScenario("device-editor-ir-repeaters"));
    await expect(irPill(page)).toBeVisible();
    await expect(irPill(page)).toHaveText("IR");
    await expect(irPill(page)).not.toHaveClass(/attention|pending/);
    // At rest only Home Assistant's kept read: no hub exchange.
    await expect.poll(() => irReads(page)).toEqual([false]);
    await irPill(page).click();
    await expect(irPop(page)).toContainText("Checking the paired remotes and repeaters…");
    await expect(irPop(page).locator('[data-status="checking"]')).toHaveCount(0);
    expect(await irReads(page)).toEqual([false, true]);
    await expect(irRow(page, "repeater:1")).toContainText("Cabinet");
    await expect(irRow(page, "repeater:1")).toContainText("Repeater 1 · online");
    await expect(irRow(page, "repeater:2")).toContainText("Repeater 2 · offline");
    await expect(irRow(page, "remote:1")).toContainText("X2 Remote");
    await expect(irPop(page)).toContainText("Two emitters that both reach the device send each command twice.");
    await expect(irPop(page)).toContainText("Test plays and the Home Assistant Infrared entity always fire from the hub.");
    // Both ports are always pickable: no cable state anywhere.
    await expect(irRow(page, "hub").locator('[data-choice="builtin"]')).toHaveAttribute("aria-checked", "true");
    await expect(irRow(page, "hub").locator('[data-choice="port1"]')).toBeEnabled();
    await expect(irRow(page, "hub").locator('[data-choice="port2"]')).toBeEnabled();
    await expect(irPop(page)).not.toContainText("cable");
    // Tick Bedroom (offline): amber pill and line, a pending edit for Sync.
    await irRow(page, "repeater:2").locator(".ir-row-head").click();
    await expect(irPill(page)).toHaveClass(/attention/);
    await expect(irPill(page)).toHaveClass(/pending/);
    await expect(irPop(page).locator(".ir-status.warn")).toContainText("Bedroom is offline");
    await expect(irSync(page)).toHaveClass(/sync-btn-primary/);
    await irPop(page).locator(".ir-undo").click();
    await expect(irPill(page)).not.toHaveClass(/attention|pending/);
    await expect(irSync(page)).not.toHaveClass(/sync-btn-primary/);
    await expect(irPop(page).locator(".ir-status.warn")).toHaveCount(0);
    // A hub choice goes out with the device sync, as device.extras.
    await irRow(page, "hub").locator('[data-choice="port2"]').click();
    await expect(irPill(page)).toHaveClass(/pending/);
    await expect(irPop(page)).toContainText("Changes on the next Sync.");
    await page.keyboard.press("Escape");
    await expect(irPop(page)).toHaveCount(0);
    await irSync(page).click();
    await expect.poll(() => page.evaluate(() => {
      const call = window.__toolsCardHarness.getCalls().find((item) => item.message?.type === "sofabaton_x1s/device/sync");
      const extras = (bundle) => bundle?.devices?.find((entry) => entry.device?.device_id === 1)?.device?.extras ?? null;
      return call ? { baseline: extras(call.message.baseline), edited: extras(call.message.edited) } : null;
    })).toEqual({ baseline: { a: 0, b: 3, c: 1 }, edited: { a: 0, b: 3, c: 4 } });
    // Nothing went through a service call (Home Assistant's toast).
    const calls = await page.evaluate(() => window.__toolsCardHarness.getCalls());
    expect(calls.some((call) => call.channel === "service")).toBe(false);
  });

  test("the IR pill works from the keyboard and returns focus on Escape", async ({ page }) => {
    await page.goto("/tests/tools-card-harness.html");
    await page.evaluate(() => window.__toolsCardHarness.loadScenario("device-editor-ir-hub"));
    await irPill(page).focus();
    await page.keyboard.press("Enter");
    await expect(irPop(page)).toBeVisible();
    await expect(irPill(page)).toHaveAttribute("aria-expanded", "true");
    await expect(irPop(page).locator('[data-status="checking"]')).toHaveCount(0);
    // Tab reaches the hub row first; it is the only pick, so it stays.
    await page.keyboard.press("Tab");
    expect(await irFocused(page)).toMatchObject({ row: "hub" });
    await expect(irRow(page, "hub").locator(".ir-row-head")).toHaveAttribute("aria-disabled", "true");
    await page.keyboard.press("Space");
    await expect(irRow(page, "hub").locator(".ir-row-head")).toHaveAttribute("aria-checked", "true");
    await expect(irPop(page)).toContainText("At least one emitter stays picked.");
    // Into the choices: the arrow keys walk them and pick.
    await page.keyboard.press("Tab");
    expect(await irFocused(page)).toMatchObject({ row: "hub", choice: "all" });
    await page.keyboard.press("ArrowRight");
    expect(await irFocused(page)).toMatchObject({ choice: "builtin" });
    await expect(irRow(page, "hub").locator('[data-choice="builtin"]')).toHaveAttribute("aria-checked", "true");
    await expect(irPill(page)).toHaveClass(/pending/);
    // On to the remote row: Space ticks it (a second pick: the duplicate hint).
    for (let i = 0; i < 4 && (await irFocused(page)).row !== "remote:1"; i += 1) await page.keyboard.press("Tab");
    expect(await irFocused(page)).toMatchObject({ row: "remote:1" });
    await page.keyboard.press("Space");
    await expect(irRow(page, "remote:1").locator(".ir-row-head")).toHaveAttribute("aria-checked", "true");
    await expect(irPop(page)).toContainText("The hub passes this device's commands to the remote");
    await expect(irPop(page)).toContainText("Two emitters that both reach the device send each command twice.");
    await page.keyboard.press("Escape");
    await expect(irPop(page)).toHaveCount(0);
    await expect(irPill(page)).toHaveAttribute("aria-expanded", "false");
    await expect.poll(async () => (await irFocused(page)).cls).toContain("ir-pill");
  });

  test("a routing to an emitter that is no longer paired is amber at rest; the device list row says so too", async ({ page }) => {
    await page.goto("/tests/tools-card-harness.html");
    await page.evaluate(() => window.__toolsCardHarness.loadScenario("device-editor-ir-unpaired"));
    await expect(irPill(page)).toHaveClass(/attention/);
    await expect(irPill(page)).toHaveAttribute("aria-label", "IR emitters. An emitter needs attention.");
    await irPill(page).click();
    await expect(irPop(page).locator(".ir-status.warn")).toContainText("Remote 2 is no longer paired");
    await expect(irRow(page, "remote:2")).toContainText("Remote 2 · no longer paired");
    // Untick it: the hub alone, no longer amber (still a pending edit).
    await irRow(page, "remote:2").locator(".ir-row-head").click();
    await expect(irPill(page)).not.toHaveClass(/attention/);
    await expect(irPill(page)).toHaveClass(/pending/);

    await page.goto("/tests/tools-card-harness.html");
    await page.evaluate(() => window.__toolsCardHarness.loadScenario("hub-x2-ir-attention"));
    const rowPill = page.locator("sofabaton-control-panel .entity-block[data-device-id='1'] .ir-pill");
    await expect(rowPill).toHaveClass(/attention/);
    await expect(rowPill).toHaveAttribute("title", "An emitter of this device needs attention.");
    // Healthy IR rows carry no pill at all.
    await expect(page.locator("sofabaton-control-panel .entity-block[data-device-id='2'] .ir-pill")).toHaveCount(0);
    await expect(page.locator("sofabaton-control-panel .ir-pill")).toHaveCount(1);
  });

  test("remote only is a neutral note; a custom hub mix shows as it is; a refused read says why inside the dropdown", async ({ page }) => {
    await page.goto("/tests/tools-card-harness.html");
    await page.evaluate(() => window.__toolsCardHarness.loadScenario("device-editor-ir-remote-only"));
    await expect(irPill(page)).not.toHaveClass(/attention/);
    await irPill(page).click();
    await expect(irPop(page).locator('[data-note="remote_only"]')).toContainText("Commands sent to this device fire from the remote only.");
    await expect(irPop(page).locator('[role="alert"]')).toHaveCount(0);
    await expect(irRow(page, "hub").locator(".ir-row-head")).toHaveAttribute("aria-checked", "false");

    await page.goto("/tests/tools-card-harness.html");
    await page.evaluate(() => window.__toolsCardHarness.loadScenario("device-editor-ir-custom"));
    await irPill(page).click();
    await expect(irRow(page, "hub")).toContainText("Now: built-in emitter and IR port 2");
    await expect(irRow(page, "hub").locator('[role="radio"][aria-checked="true"]')).toHaveCount(0);
    await expect(irPill(page)).not.toHaveClass(/pending/);
    await irRow(page, "hub").locator('[data-choice="all"]').click();
    await expect(irPill(page)).toHaveClass(/pending/);
    await expect(irRow(page, "hub")).not.toContainText("Now:");

    await page.goto("/tests/tools-card-harness.html");
    await page.evaluate(() => window.__toolsCardHarness.loadScenario("device-editor-ir-busy"));
    await irPill(page).click();
    await expect(irPop(page).locator('[data-status="error"]')).toContainText("The hub is busy, so the paired remotes and repeaters weren't checked.");
    await expect(irPop(page).locator('[data-status="error"]')).toContainText("The rows show the last check.");
    await expect(irPop(page).locator(".ir-retry")).toHaveText("Check again");
    await expect(irRow(page, "remote:1")).toContainText("X2 Remote");
    const calls = await page.evaluate(() => window.__toolsCardHarness.getCalls());
    expect(calls.some((call) => call.channel === "service")).toBe(false);
  });

  test("IR translations fit at phone width and explain recovery from the only selected unpaired emitter", async ({ page }) => {
    test.setTimeout(60_000);
    await page.setViewportSize({ width: 360, height: 900 });
    await page.goto("/tests/tools-card-harness.html?width=360");
    const cases = [
      ["en", "IR emitters", "Select another emitter before deselecting this one"],
      ["en-gb", "IR emitters", "Select another emitter before deselecting this one"],
      ["de", "Infrarotsender", "Wähle einen anderen Sender aus, bevor du diesen abwählst"],
      ["es", "Emisores de infrarrojos", "Selecciona otro emisor antes de desmarcar este"],
      ["fr", "Émetteurs infrarouges", "Sélectionnez un autre émetteur avant de décocher celui-ci"],
      ["nl", "Infraroodzenders", "Selecteer een andere zender voordat je deze uitvinkt"],
      ["zh-hans", "红外发射器", "请先选择其他发射器，再取消选择此发射器"],
    ];
    for (const [language, label, recovery] of cases) {
      await page.evaluate(async (language) => {
        await window.__toolsCardHarness.setLanguage(language);
        await window.__toolsCardHarness.loadScenario("device-editor-ir-unpaired");
      }, language);
      await expect(irPill(page)).toHaveAttribute("aria-label", new RegExp(`^${label}`));
      await irPill(page).click();
      await expect(irPop(page).locator('[data-status="checking"]')).toHaveCount(0);
      // Leave the unpaired remote as the only selection. Its checkbox is
      // locked; the translated warning tells the user how to replace it.
      await irRow(page, "hub").locator(".ir-row-head").click();
      await expect(irRow(page, "remote:2").locator(".ir-row-head")).toHaveAttribute("aria-disabled", "true");
      await expect(irPop(page).locator(".ir-status.warn")).toContainText(recovery);
      await irRow(page, "hub").locator(".ir-row-head").click();
      await irRow(page, "remote:2").locator(".ir-row-head").click();
      await expect(irPop(page).locator(".ir-status.warn")).toHaveCount(0);
      await irRow(page, "repeater:1").locator(".ir-row-head").click();
      const clipped = await irPop(page).locator(".ir-option, .ir-link-btn").evaluateAll((elements) =>
        elements.filter((el) => el.scrollWidth > el.clientWidth + 1).map((el) => el.textContent.trim()),
      );
      expect(clipped, language).toEqual([]);
      const pop = await irBox(irPop(page));
      expect(pop.left).toBeGreaterThanOrEqual(0);
      expect(pop.right).toBeLessThanOrEqual(360);
    }
  });

  test("the IR dropdown fits a phone-width card and follows a right-to-left page", async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 900 });
    await page.goto("/tests/tools-card-harness.html?scenario=device-editor-ir-repeaters&width=360");
    await irPill(page).click();
    await expect(irPop(page).locator('[data-status="checking"]')).toHaveCount(0);
    const pop = await irBox(irPop(page));
    expect(pop.left).toBeGreaterThanOrEqual(0);
    expect(pop.right).toBeLessThanOrEqual(360);
    // Four hub choices side by side, each still showing its whole label.
    const fits = await irRow(page, "hub").locator(".ir-option").evaluateAll((buttons) => buttons.every((b) => b.scrollWidth <= b.clientWidth + 1));
    expect(fits).toBe(true);
    await page.keyboard.press("Escape");

    await page.setViewportSize({ width: 900, height: 900 });
    await page.goto("/tests/tools-card-harness.html?scenario=device-editor-ir-repeaters");
    await expect(irPill(page)).toBeVisible();
    await page.evaluate(() => {
      document.documentElement.dir = "rtl";
      document.documentElement.style.setProperty("--scale-direction", "-1");
    });
    await irPill(page).click();
    await expect(irPop(page).locator('[data-status="checking"]')).toHaveCount(0);
    const rtlPop = await irBox(irPop(page));
    expect(rtlPop.left).toBeGreaterThanOrEqual(0);
    expect(rtlPop.right).toBeLessThanOrEqual(900);
    // The tick box leads on the right; the choices indent from the right.
    const hub = irRow(page, "hub");
    const [box, name, choices, row] = await Promise.all([irBox(hub.locator(".ir-box")), irBox(hub.locator(".ir-name")), irBox(hub.locator(".ir-choice")), irBox(hub)]);
    expect(box.left).toBeGreaterThan(name.left);
    expect(row.right - choices.right).toBeGreaterThan(choices.left - row.left);
  });


  test("an RF command learns straight from the hub's RF receiver and tests on its band", async ({ page }) => {
    await page.setViewportSize({ width: 900, height: 900 });
    await page.goto("/tests/tools-card-harness.html?scenario=payload-editor-rf");
    const detail = page.locator("sofabaton-activities-tab sofabaton-edit-detail-view");
    const dialog = detail.locator(".dialog");
    await expect(dialog.locator(".payload-class-badge")).toHaveText("rf_433mhz");

    // RF has no Home Assistant source: Learn opens on the listening view.
    await dialog.locator(".payload-learn-btn").click();
    await expect(dialog.locator(".learn-stage")).toContainText("RF remote near the hub");
    await expect(dialog.locator(".learn-option")).toHaveCount(0);
    await expect(dialog.locator(".payload-test-status.success")).toContainText("433 MHz RF code");
    await expect(dialog.locator("textarea")).toHaveValue("00 0d 05 e0 1e 5c 01 e4 03 5c 01 e4 03 5c 01");

    const played = page.waitForEvent("console", (msg) => msg.text().startsWith("rf-play "));
    await page.evaluate(() => {
      const tab = document.querySelector("sofabaton-control-panel").shadowRoot.querySelector("sofabaton-activities-tab");
      const callWS = tab.hass.callWS.bind(tab.hass);
      tab.hass.callWS = (msg) => {
        if (String(msg.type).endsWith("blobs/play")) console.log(`rf-play ${msg.band}`);
        return callWS(msg);
      };
    });
    await dialog.locator(".payload-test-btn").click();
    expect((await played).text()).toBe("rf-play 433");
  });

  // ── The Wifi Commands redesign (docs/internal/wifi-commands-redesign-plan.md, R4) ──

  const wifiTab = (page) => page.locator("sofabaton-wifi-commands-tab");
  const modelRows = (page) => wifiTab(page).locator(".wm-rows .wm-item");
  // Not exact: the harness draws its icons with a font, whose glyph counts as text.
  const listButton = (page, name) => wifiTab(page).locator(".wm-head, .wm-tools, .wm-reorder-dock").getByRole("button", { name });
  const setModelCalls = (page) => page.evaluate(() => window.__toolsCardHarness.getCalls()
    .map((call) => call.message)
    .filter((message) => message?.type === "sofabaton_x1s/command_config/set_model"));
  const lastSetModel = async (page) => (await setModelCalls(page)).at(-1);
  const dockStatus = (page) => page.evaluate(() =>
    window.__toolsCardHarness.getCard().shadowRoot?.querySelector(".card-bottom-dock-status")?.textContent?.trim() ?? "");

  test("a 10-slot device opens read-only; its preview's Upgrade moves it to the editable list", async ({ page }) => {
    await page.goto("/tests/tools-card-harness.html");
    await page.evaluate(() => window.__toolsCardHarness.loadScenario("wifi-upgrade-legacy"));
    await expect(wifiTab(page).locator(".wm-upgrade-notice")).toBeVisible();
    await expect(wifiTab(page).locator(".upgrade-pill")).toBeVisible();
    // Read-only: nothing to open, add or move, and the power sentences are text.
    await expect(modelRows(page)).toHaveCount(0);
    await expect(wifiTab(page).locator(".wm-head")).toHaveCount(0);
    await expect(wifiTab(page).locator(".wm-power-dock button").first()).toBeDisabled();

    await wifiTab(page).locator(".upgrade-pill").click();
    const dialog = page.getByRole("dialog", { name: "Upgrade Living Room Remote" });
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText("Removed from the hub");
    // The long press becomes a command, named after its Action.
    const box = dialog.locator(".wm-box", { hasText: "New commands for a long press (1)" });
    await expect(box).toContainText("Select next option · Lamp scene");
    await expect(box).toContainText("Red long press");
    await expect(dialog.locator(".wm-state-after")).toHaveText("Living Room Remote/Next Lamp scene/longpress");
    const name = box.locator("#sb-upgrade-name-11");
    await expect(name).toHaveJSProperty("value", "Next Lamp scene");
    const type = (value) => name.evaluate((input, next) => {
      input.value = next;
      input.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
    }, value);
    await type("");
    await expect(dialog.locator(".dialog-btn-primary")).toBeDisabled();
    await type("Lamp scenes");
    await expect(dialog.locator(".wm-state-after")).toHaveText("Living Room Remote/Lamp scenes/longpress");
    await dialog.locator(".dialog-btn-primary").click();
    await expect(dialog).toHaveCount(0);

    await expect(listButton(page, "Add command")).toBeVisible();
    await expect(modelRows(page)).toHaveCount(6);
    await expect(wifiTab(page).locator(".upgrade-pill")).toHaveCount(0);
    const upgrade = await page.evaluate(() => window.__toolsCardHarness.getCalls()
      .map((call) => call.message).find((message) => message?.type === "sofabaton_x1s/command_config/upgrade"));
    expect(upgrade).toMatchObject({ device_key: "dev-old", source_fingerprint: "harness", names: { 11: "Lamp scenes" } });
    await expect(modelRows(page).filter({ hasText: "Lamp scenes" })).toHaveCount(1);
    await expect.poll(() => dockStatus(page)).toBe("Wifi Device upgraded");
  });

  /** Log each view the Wifi tab shows, from now on. */
  const watchViews = (page) => page.evaluate(() => {
    const tab = window.__toolsCardHarness.getCard().shadowRoot.querySelector("sofabaton-wifi-commands-tab");
    window.__views = [];
    const look = () => {
      const root = tab.shadowRoot;
      const view = root.querySelector(".progress-shell") ? "progress"
        : root.querySelector(".wm-upgrade-notice") ? "10-slot page"
          : root.querySelector(".wm-item") ? "commands" : "other";
      if (window.__views.at(-1) !== view) window.__views.push(view);
      requestAnimationFrame(look);
    };
    look();
  });

  test("an upgrade keeps its progress view while the backend still reads the hub", async ({ page }) => {
    await page.goto("/tests/tools-card-harness.html");
    await page.evaluate(() => window.__toolsCardHarness.loadScenario("wifi-upgrade-legacy"));
    await wifiTab(page).locator(".upgrade-pill").click();
    const dialog = page.getByRole("dialog", { name: "Upgrade Living Room Remote" });
    await expect(dialog).toBeVisible();
    // The status stays idle for as long as the call is out: the card asks
    // for it every second, and once more when the store changes.
    await page.evaluate(() => {
      const tab = window.__toolsCardHarness.getCard().shadowRoot.querySelector("sofabaton-wifi-commands-tab");
      const callWS = tab.hass.callWS.bind(tab.hass);
      tab.hass.callWS = async (message) => {
        if (message.type !== "sofabaton_x1s/command_config/upgrade") return callWS(message);
        await new Promise((resolve) => setTimeout(resolve, 1600));
        const result = await callWS(message);
        tab.changeKey = "stored";
        await new Promise((resolve) => setTimeout(resolve, 900));
        return result;
      };
    });
    await watchViews(page);
    await page.evaluate(() => window.__toolsCardHarness.clearCalls());
    await dialog.locator(".dialog-btn-primary").click();
    await expect(modelRows(page)).toHaveCount(6);
    expect(await page.evaluate(() => window.__views)).toEqual(["10-slot page", "progress", "commands"]);
    const asked = await page.evaluate(() => window.__toolsCardHarness.getCalls()
      .filter((call) => call.message?.type === "sofabaton_x1s/command_sync/progress").length);
    expect(asked).toBeGreaterThan(2);
  });

  test("a device page shows the progress of an upgrade another browser runs", async ({ page }) => {
    await page.goto("/tests/tools-card-harness.html");
    await page.evaluate(() => window.__toolsCardHarness.loadScenario("wifi-upgrade-legacy"));
    await expect(wifiTab(page).locator(".wm-upgrade-notice")).toBeVisible();
    const push = (runtime, status) => page.evaluate(([runtime_state, progress]) => {
      const card = window.__toolsCardHarness.getCard();
      const tab = card.shadowRoot.querySelector("sofabaton-wifi-commands-tab");
      window.__callWS ??= tab.hass.callWS.bind(tab.hass);
      tab.hass.callWS = async (message) => {
        const reply = await window.__callWS(message);
        return message.type === "sofabaton_x1s/command_sync/progress" ? { ...reply, ...progress } : reply;
      };
      const { state } = card._snapshot;
      const hub = state.hubs[0];
      card._store._applyHubStatePush(hub.entry_id, { hub: { ...hub, runtime_state }, config_revision: state.config_revision });
    }, [runtime, status]);
    await push(
      { kind: "operation_running", operation: "wifi_deploy", device_key: "dev-old", phase: "reading_device" },
      { status: "running", phase: "reading_device" },
    );
    await expect(wifiTab(page).locator(".progress-message")).toHaveText("Reading the deployed Wifi Device…");
    // Refused there: this page returns to the device as it was.
    await push({ kind: "idle", last_wifi_deploys: {}, last_wifi_deploy_errors: {} }, { status: "idle", phase: null });
    await expect(wifiTab(page).locator(".wm-upgrade-notice")).toBeVisible();
    await expect(wifiTab(page).locator(".progress-shell")).toHaveCount(0);
  });

  test("an upgraded device's list: a remove asks first and can be undone, a new command goes at the end", async ({ page }) => {
    await page.goto("/tests/tools-card-harness.html");
    await page.evaluate(() => window.__toolsCardHarness.loadScenario("wifi-model-device"));
    await expect(modelRows(page)).toHaveCount(6);
    await expect(modelRows(page).first()).toContainText("Netflix");
    await expect(modelRows(page).first()).toContainText("Select media player source");

    // Remove, from the command's own dialog: our confirm says what goes with it.
    await modelRows(page).filter({ hasText: "Lights Off" }).locator(".wm-row").click();
    await page.getByRole("dialog", { name: "Edit command" }).locator(".dialog-footer .wm-danger").click();
    const confirm = page.getByRole("dialog", { name: "Remove Lights Off?" });
    await expect(confirm).toContainText("Green short press in Game Mode");
    await expect(confirm).toContainText("The next Sync removes it from the hub");
    await confirm.locator(".dialog-btn-primary").click();
    await expect(modelRows(page)).toHaveCount(5);
    expect((await lastSetModel(page)).commands.map((command) => command.name)).not.toContain("Lights Off");

    // Undo puts the same command back where it was.
    const notice = wifiTab(page).locator(".wm-notice");
    await expect(notice).toContainText("Lights Off removed");
    await notice.getByRole("button", { name: "Undo" }).click();
    await expect(modelRows(page)).toHaveCount(6);
    await expect(modelRows(page).nth(2)).toContainText("Lights Off");
    await expect(notice).toHaveCount(0);
    const undone = await lastSetModel(page);
    expect(undone.restored_slots).toEqual([2]);
    expect(undone.commands[2]).toMatchObject({ slot: 2, name: "Lights Off", hard_button: "green" });

    // Add: a name is required; the new command has no slot until the backend gives it one.
    await listButton(page, "Add command").click();
    const add = page.getByRole("dialog", { name: "New command" });
    await expect(add).toContainText("No Action. A press updates the Wifi Commands sensor");
    await add.locator(".dialog-btn-primary").click();
    await expect(add.locator(".wm-error")).toHaveText("Give the command a name.");
    await add.locator("#sb-model-command-name input").fill("Hue Scene");
    await add.locator(".dialog-btn-primary").click();
    await expect(add).toHaveCount(0);
    await expect(modelRows(page)).toHaveCount(7);
    await expect(modelRows(page).last()).toContainText("Hue Scene");
    await expect(modelRows(page).last()).toContainText("Sensor only");
    await expect(modelRows(page).last()).toHaveClass(/wm-item--new/);
    const added = (await lastSetModel(page)).commands.at(-1);
    expect(added.name).toBe("Hue Scene");
    expect("slot" in added).toBe(false);
    // The device now waits for a Sync.
    await expect(wifiTab(page).locator(".detail-sync-btn")).toHaveClass(/sync-btn-primary/);
  });

  test("Reorder keeps the rows as they are: a handle for the icon, drag or arrow keys, and nothing saved before Done", async ({ page }) => {
    await page.goto("/tests/tools-card-harness.html");
    await page.evaluate(() => window.__toolsCardHarness.loadScenario("wifi-model-device"));
    await expect(wifiTab(page).locator(".wm-drag")).toHaveCount(0);
    const looks = () => modelRows(page).evaluateAll((rows) => rows.map((row) => {
      const list = row.closest(".detail-scroll").getBoundingClientRect();
      const place = (selector) => { const box = row.querySelector(selector).getBoundingClientRect(); return [box.x - list.x, box.y - list.y, box.width, box.height].map(Math.round); };
      return {
        text: [...row.querySelectorAll(".wm-row-name, .wm-row-sub")].map((el) => el.textContent),
        marks: row.querySelectorAll(".wm-marks > span").length,
        places: [".wm-row", ".wm-row-icon", ".wm-row-name", ".wm-row-sub", ".wm-marks"].map(place),
      };
    }));
    const before = await looks();
    await listButton(page, "Reorder").click();
    await expect(wifiTab(page).locator(".wm-drag")).toHaveCount(6);
    expect(await looks()).toEqual(before);
    // The way out sits where the power sentences were, and the list's own buttons wait.
    await expect(wifiTab(page).locator(".wm-power-dock")).toHaveCount(0);
    await expect(wifiTab(page).locator(".wm-reorder-dock")).toContainText("Drag commands into the desired order.");
    await expect(listButton(page, "Reorder")).toBeDisabled();
    await expect(listButton(page, "Add command")).toBeDisabled();
    // A mouse picks the row up by any part of it.
    const grabbed = await modelRows(page).first().evaluate((row) => {
      const box = row.getBoundingClientRect();
      return [0.02, 0.5, 0.98].map((x) => row.getRootNode().elementFromPoint(box.x + box.width * x, box.y + box.height / 2).className);
    });
    expect(grabbed.every((name) => name.includes("wm-drag"))).toBe(true);

    // The handle moves the command and keeps the focus on it.
    await wifiTab(page).locator(".wm-drag").first().focus();
    await page.keyboard.press("ArrowDown");
    await expect(modelRows(page).nth(1)).toContainText("Netflix");
    const focused = await page.evaluate(() => {
      const tab = window.__toolsCardHarness.getCard().shadowRoot.querySelector("sofabaton-wifi-commands-tab");
      return tab.shadowRoot.activeElement?.getAttribute("aria-label") ?? "";
    });
    expect(focused).toContain("Netflix");

    // Home Assistant's ha-sortable reports a drop as item-moved.
    const sortable = wifiTab(page).locator("ha-sortable");
    await expect(sortable).toHaveAttribute("handle-selector", ".wm-drag");
    await sortable.evaluate((el) => el.dispatchEvent(new CustomEvent("item-moved", { detail: { oldIndex: 1, newIndex: 2 }, bubbles: true, composed: true })));
    await expect(modelRows(page).nth(2)).toContainText("Netflix");

    expect(await setModelCalls(page)).toHaveLength(0);

    // Cancel leaves the order as it was.
    await listButton(page, "Cancel").click();
    await expect(modelRows(page).first()).toContainText("Netflix");
    expect(await setModelCalls(page)).toHaveLength(0);

    await listButton(page, "Reorder").click();
    await sortable.evaluate((el) => el.dispatchEvent(new CustomEvent("item-moved", { detail: { oldIndex: 2, newIndex: 0 }, bubbles: true, composed: true })));
    await listButton(page, "Done").click();
    await expect(wifiTab(page).locator(".wm-drag")).toHaveCount(0);
    await expect(modelRows(page).first()).toContainText("Lights Off");
    expect((await lastSetModel(page)).commands.map((command) => command.name).slice(0, 3)).toEqual(["Lights Off", "Netflix", "Spotify"]);
  });

  test("dragging a row against the list's edge scrolls the list, and only the list", async ({ page }) => {
    await page.goto("/tests/tools-card-harness.html");
    await page.evaluate(() => window.__toolsCardHarness.loadScenario("wifi-model-full"));
    await listButton(page, "Reorder").click();
    const tab = wifiTab(page);
    const scroller = tab.locator(".detail-scroll");
    await scroller.evaluate((el) => el.scrollIntoView({ block: "center" }));
    const drag = await edgeDrag(page, scroller, tab.locator("ha-sortable"));
    // The search and filters wait in place, and scroll away with the rows.
    await expect(tab.locator(".wm-tools")).toHaveAttribute("inert", "");

    // Picked up at the bottom edge: the list waits until the drag goes there.
    const handles = tab.locator(".wm-drag");
    const box = await scroller.boundingBox();
    const visible = await handles.evaluateAll((all, end) => all.filter((el) => el.getBoundingClientRect().bottom < end).length, box.y + box.height);
    await drag.pickUp(handles.nth(visible - 1));
    await page.mouse.move(drag.x, drag.y + 2);
    await page.waitForTimeout(300);
    expect(await drag.top()).toBe(0);
    await drag.drop();

    // Down to the last row, and no scrolling after the drop.
    await drag.pickUp(handles.nth(1));
    await page.mouse.move(drag.x, box.y + box.height - 6, { steps: 5 });
    await expect(handles.last()).toBeInViewport({ ratio: 1, timeout: 10_000 });
    await drag.drop();
    const end = await drag.top();
    await page.mouse.move(drag.x, box.y - 10, { steps: 5 });
    await page.waitForTimeout(200);
    expect(await drag.top()).toBe(end);

    // Up again with the pointer above the list: ha-sortable is told the place
    // at its edge, or the row would stay behind where the scroll began.
    await page.evaluate(() => {
      window.__placed = [];
      document.addEventListener("pointermove", (event) => { if (!event.isTrusted) window.__placed.push(event.clientY); });
    });
    await drag.pickUp(handles.nth(48));
    await page.mouse.move(drag.x, box.y - 10, { steps: 5 });
    await expect(handles.first()).toBeInViewport({ ratio: 1, timeout: 10_000 });
    await drag.drop();
    const placed = await page.evaluate(() => window.__placed);
    expect(placed.length).toBeGreaterThan(0);
    expect(Math.min(...placed)).toBeGreaterThanOrEqual(box.y);
  });

  for (const [scenario, editor, section] of [
    ["activities-capture", "sofabaton-activities-tab", "quick_access"],
    ["device-editor-ir-hub", "sofabaton-activities-tab", "commands"],
  ]) {
    test(`a drag in the ${section} list of the editor scrolls it and stops at its last row`, async ({ page }) => {
      await page.setViewportSize({ width: 390, height: 800 });
      await page.goto("/tests/tools-card-harness.html?width=390");
      await page.evaluate((id) => window.__toolsCardHarness.loadScenario(id), scenario);
      const scroller = page.locator(`${editor} .detail-scroll`);
      const list = scroller.locator(`[data-edit-section="${section}"]`);
      // Room to scroll before, in and after the list, whatever the scenario holds.
      await list.locator(".quick-access-sortable-item").evaluateAll((rows) => rows.forEach((row) => { row.style.minHeight = "260px"; }));
      await scroller.evaluate((el) => { const more = document.createElement("div"); more.style.cssText = "flex: 0 0 auto; height: 1500px"; el.append(more); });
      await scroller.evaluate((el) => el.scrollIntoView({ block: "center" }));
      await list.locator(".quick-access-drag").first().evaluate((el) => { const box = el.closest(".detail-scroll"); box.scrollTop += el.getBoundingClientRect().top - box.getBoundingClientRect().top; });
      expect(await scroller.evaluate((el) => { const box = el.getBoundingClientRect(); return box.top >= 0 && box.bottom <= window.innerHeight; })).toBe(true);
      const box = await scroller.boundingBox();
      const drag = await edgeDrag(page, scroller, list.locator("ha-sortable"));
      const start = await drag.top();
      await drag.pickUp(list.locator(".quick-access-drag").first());
      await page.mouse.move(drag.x, box.y + box.height - 6, { steps: 5 });
      await expect.poll(() => drag.top()).toBeGreaterThan(start + 50);
      const settled = async () => { const before = await drag.top(); await page.waitForTimeout(250); return (await drag.top()) === before; };
      await expect.poll(settled, { timeout: 10_000 }).toBe(true);
      const last = await list.locator(".quick-access-sortable-item").last().boundingBox();
      expect(box.y + box.height - (last.y + last.height)).toBeGreaterThanOrEqual(0);
      expect(box.y + box.height - (last.y + last.height)).toBeLessThan(40);
      await drag.drop();
    });
  }

  test("50 commands: search, filters that say where a command sits, and the limit", async ({ page }) => {
    await page.goto("/tests/tools-card-harness.html");
    await page.evaluate(() => window.__toolsCardHarness.loadScenario("wifi-model-full"));
    await expect(modelRows(page)).toHaveCount(50);
    const row = (name) => modelRows(page).filter({ has: page.getByText(name, { exact: true }) });
    await expect(row("Reading Light")).toContainText("Toggle light · Reading lamp");
    await expect(row("Kitchen Lights")).toContainText("Toggle light · Kitchen spots +2");
    await expect(row("Driveway Lights").locator(".wm-missing")).toHaveText("Toggle light · light.driveway_old not found");
    await expect(row("Garage Door")).toContainText("Sensor only");

    const filter = (name) => wifiTab(page).locator(`.wm-filters [data-filter="${name}"]`);
    await filter("buttons").click();
    await expect(modelRows(page)).toHaveCount(7);
    await expect(row("Lights Dim")).toContainText("Red long press in");
    await filter("unplaced").click();
    await expect(row("House On")).toHaveCount(0);

    // The power sentences make room while searching; the search spans the filter.
    await filter("all").click();
    await expect(wifiTab(page).locator(".wm-power-dock")).toBeVisible();
    const search = wifiTab(page).getByRole("searchbox", { name: "Search commands" });
    await search.fill("kitchen speaker");
    await expect(modelRows(page)).toHaveCount(5);
    await expect(wifiTab(page).locator(".wm-power-dock")).toHaveCount(0);
    await search.fill("zzz");
    await expect(wifiTab(page).locator(".wm-none")).toContainText("No command matches “zzz”.");
    await wifiTab(page).getByRole("button", { name: "Show all commands" }).click();
    await expect(modelRows(page)).toHaveCount(50);

    // Full: Add stays there to say why.
    const add = listButton(page, "Add command");
    await expect(add).toHaveAttribute("aria-disabled", "true");
    await add.click({ force: true });
    await expect(wifiTab(page).locator(".wm-notice")).toContainText("A Wifi Device holds up to 50 commands.");
    await expect(page.getByRole("dialog", { name: "New command" })).toHaveCount(0);
  });

  test("the power sentences sit under the list and open their picker", async ({ page }) => {
    await page.goto("/tests/tools-card-harness.html");
    await page.evaluate(() => window.__toolsCardHarness.loadScenario("wifi-model-full"));
    const dock = wifiTab(page).locator(".wm-power-dock button");
    await expect(dock.first()).toHaveText(/When the hub turns this device ON,\s+perform House On\./);
    await dock.nth(1).click();
    const picker = wifiTab(page).locator(".dialog.small");
    await expect(picker.locator(".device-power-option.active")).toHaveText("perform House Off");
    await picker.getByRole("searchbox").fill("good n");
    await expect(picker.locator(".device-power-option")).toHaveCount(1);
    await picker.getByRole("searchbox").fill("");
    await picker.locator(".device-power-option").first().click();
    await expect(dock.nth(1)).toHaveText(/When the hub turns this device OFF,\s+do nothing\./);
    expect(await lastSetModel(page)).toMatchObject({ power_on_command_id: 1 });
    expect((await lastSetModel(page)).power_off_command_id).toBeUndefined();
  });

  test("the Action opens in its own dialog and lands in the command on Done", async ({ page }) => {
    await page.goto("/tests/tools-card-harness.html");
    await page.evaluate(() => window.__toolsCardHarness.loadScenario("wifi-model-full"));
    await modelRows(page).filter({ hasText: "Reading Light" }).locator(".wm-row").click();
    const edit = page.getByRole("dialog", { name: "Edit command" });
    await edit.locator(".wm-action-box .wm-action-field").click();
    const action = page.getByRole("dialog", { name: "Action for Reading Light" });
    await expect(action.locator("ha-selector")).toBeVisible();
    await expect(edit).toBeHidden();
    // Home Assistant loads the editor's labels late and then replaces `localize`:
    // the open editor has to get the hass that has them.
    const handedOn = await page.evaluate(async () => {
      const card = window.__toolsCardHarness.getCard();
      const localize = () => "loaded late";
      card.hass = { ...window._harnessHass, localize };
      await card.updateComplete;
      const tab = card.shadowRoot.querySelector("sofabaton-wifi-commands-tab");
      await tab.updateComplete;
      return tab.shadowRoot.querySelector(".wm-action-dialog ha-selector").hass.localize === localize;
    });
    expect(handedOn).toBe(true);
    await action.locator("ha-selector").evaluate((el) => el.dispatchEvent(new CustomEvent("value-changed", {
      detail: { value: { action: "perform-action", perform_action: "light.turn_off", target: { entity_id: "light.floor_lamp" } } }, bubbles: true, composed: true,
    })));
    await action.getByRole("button", { name: "Done" }).click();
    await expect(action).toHaveCount(0);
    await expect(edit.locator(".wm-action-box .wm-action-field")).toContainText("Turn off light");
    await expect(edit.locator(".wm-action-box .wm-action-field")).toContainText("Floor lamp");
    expect(await setModelCalls(page)).toHaveLength(0);
    await edit.locator(".dialog-btn-primary").click();
    await expect(modelRows(page).filter({ hasText: "Reading Light" })).toContainText("Turn off light · Floor lamp");

    await modelRows(page).filter({ hasText: "Reading Light" }).locator(".wm-row").click();
    await edit.locator(".wm-action-box .wm-action-field").click();
    await action.getByRole("button", { name: "Remove the Action" }).click();
    await expect(edit.locator(".wm-action-box .wm-action-field")).toContainText("Add an Action");
  });

  test("on a phone the filters fit beside the scrollbar and nothing runs off the side, in each language", async ({ page }) => {
    await page.setViewportSize({ width: 400, height: 840 });
    for (const language of ["en", "de", "es", "fr", "nl", "zh-hans"]) {
      await page.goto(`/tests/tools-card-harness.html?scenario=wifi-model-full&width=responsive&lang=${language}`);
      await expect(modelRows(page)).toHaveCount(50);
      const fit = await wifiTab(page).evaluate((tab) => {
        const root = tab.shadowRoot;
        const scroll = root.querySelector(".detail-scroll");
        const wide = [...root.querySelectorAll(".wm-head, .wm-tools, .wm-power-dock, .wm-rows")]
          .filter((el) => el.scrollWidth > el.clientWidth + 1).map((el) => el.className);
        return { side: scroll.scrollWidth - scroll.clientWidth, wide };
      });
      expect(fit, language).toEqual({ side: 0, wide: [] });
      const filters = wifiTab(page).locator(".wm-filters");
      expect(await filters.evaluate((el) => el.scrollWidth - el.clientWidth), `${language} filters`).toBeLessThanOrEqual(0);
    }
  });

  test("a new device explains a command in one sentence and offers one button", async ({ page }) => {
    await page.goto("/tests/tools-card-harness.html");
    await page.evaluate(() => window.__toolsCardHarness.loadScenario("wifi-model-empty"));
    await expect(wifiTab(page).locator(".wm-empty")).toContainText("A command is a name your remote can send.");
    await expect(wifiTab(page).locator(".wm-empty button")).toHaveCount(1);
    await wifiTab(page).locator(".wm-add").click();
    const dialog = page.getByRole("dialog", { name: "New command" });
    await expect(dialog).toBeVisible();
    // Only what applies: the activities once there is something to put in them.
    await expect(dialog.locator(".wm-act")).toHaveCount(0);
    await expect(dialog.locator(".wm-button-field")).toHaveText(/No button\s+Pick a button on the remote/);
    await dialog.locator("ha-switch").click();
    await expect(dialog.locator(".wm-act").first()).toBeVisible();
    await expect(dialog.locator(".wm-placed-label")).toHaveText("Favorite in these activities");
  });

  test("Wifi assignment and upgrade warnings fit at 360 px in each language", async ({ page }) => {
    await page.goto("/tests/tools-card-harness.html?width=360");
    const tab = wifiTab(page);
    const dialog = tab.locator(".wm-dialog");
    const save = dialog.locator("button.dialog-btn-primary");
    const fits = () => dialog.locator(".dialog-body").evaluate((body) => body.scrollWidth <= body.clientWidth + 1);
    for (const language of ["en", "en-gb", "de", "es", "fr", "nl", "zh-hans"]) {
      await page.evaluate(async (lang) => {
        await window.__toolsCardHarness.setLanguage(lang);
        await window.__toolsCardHarness.loadScenario("wifi-command-dialog");
      }, language);
      await tab.evaluate(async (element) => {
        const lamp = { name: "Lamp", hard_button: "blue", add_as_favorite: true, activities: ["101", "102"],
          long_press_enabled: true, long_press_action: { action: "perform-action", perform_action: "light.toggle" } };
        element._wifiDevices = [element._wifiDevices[0], { ...element._wifiDevices[1], model: 1, commands: [lamp] }];
        element._patchCommandDialog({ button_leg: "short", hard_button: "blue" });
        await element.updateComplete;
      });
      const warning = dialog.locator(".wm-warn");
      await expect(warning).toContainText("Watch TV");
      await expect(warning).toContainText("Listen to Music");
      await expect(save).toBeDisabled();
      expect(await fits(), language).toBe(true);
      await tab.evaluate(async (element) => {
        element._hubVersion = () => "X2";
        element._patchCommandDialog({ hard_button: "red", button_leg: "long", activities: [], add_as_favorite: false });
        await element.updateComplete;
      });
      await expect(warning).toContainText("X2");
      await expect(save).toBeDisabled();
      expect(await fits(), language).toBe(true);
      await dialog.locator(".wm-act").first().click();
      await expect(save).toBeEnabled();

      await page.evaluate(() => window.__toolsCardHarness.loadScenario("wifi-upgrade-preview"));
      await tab.evaluate(async (element) => {
        const state = element._upgradeDialog;
        element._upgradeDialog = { ...state, preview: { ...state.preview, deployed: true, command_count: 0,
          kept: [], long_presses: [], sensor_changes: [], commands: [], repeats_become_hold: true } };
        await element.updateComplete;
      });
      await expect(dialog.locator('[role="alert"]')).toContainText("Living Room Remote");
      await expect(dialog).not.toContainText("press_type");
      await expect(save).toBeEnabled();
      expect(await fits(), language).toBe(true);
    }
  });

  test("the command dialog settles a button per press: a long press keeps the short press, a short press replaces it", async ({ page }) => {
    await page.goto("/tests/tools-card-harness.html");
    await page.evaluate(() => window.__toolsCardHarness.loadScenario("wifi-command-dialog"));
    const dialog = page.getByRole("dialog", { name: "Edit command" });
    await expect(dialog).toContainText("A long press sends this command once, however long the button is held.");
    await expect(dialog).toContainText('Replaces "Netflix Long Press" on Red long press in Watch TV');
    await expect(dialog).toContainText('A short press of Red in Watch TV runs "Netflix".');

    // Short press: Netflix is a favorite, so it gives up the button outright.
    await dialog.locator(".wm-button-field").click();
    const picker = page.getByRole("dialog", { name: "Button on the remote" });
    await expect(picker.locator(".wm-key.on")).toHaveAttribute("data-key", "red");
    await expect(picker.locator('[data-leg="long"]')).toContainText("Replaces Netflix Long Press in Watch TV");
    await picker.locator('[data-leg="short"]').click();
    await expect(picker.locator('[data-leg="short"]')).toContainText("Replaces Netflix in Watch TV");
    await expect(picker.locator('[data-leg="long"]')).toContainText("Now: Netflix Long Press in Watch TV");
    await picker.getByRole("button", { name: "Use this button" }).click();
    await expect(picker).toHaveCount(0);
    await expect(dialog).toContainText('Replaces "Netflix" on Red short press in Watch TV');
    await expect(dialog).toContainText(/"Netflix" also loses this button in .+\. It stays a favorite\./);
    await expect(dialog).not.toContainText("A long press sends this command once");
    await expect(dialog).not.toContainText("A short press of Red");

    await dialog.locator(".dialog-btn-primary").click();
    await expect(dialog).toHaveCount(0);
    const commands = (await lastSetModel(page)).commands;
    expect(commands.find((command) => command.name === "Doorbell Cam")).toMatchObject({
      slot: 3, hard_button: "red", button_leg: "short", activities: ["101"],
    });
    expect(commands.find((command) => command.name === "Netflix")).toMatchObject({ hard_button: "", add_as_favorite: true });
    await expect(modelRows(page).filter({ hasText: "Doorbell Cam" }).getByTitle("Red short press in Watch TV")).toBeVisible();
  });

  test("the command dialog fits a phone-width card", async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 800 });
    await page.goto("/tests/tools-card-harness.html?scenario=wifi-command-dialog&width=360");
    const dialog = page.getByRole("dialog", { name: "Edit command" });
    await expect(dialog).toBeVisible();
    const box = await dialog.boundingBox();
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(360);
    // No sideways scroll in the dialog.
    const fits = (target) => target.evaluate((el) => {
      const body = el.querySelector(".dialog-body");
      return body.scrollWidth <= body.clientWidth + 1;
    });
    expect(await fits(dialog)).toBe(true);
    // The picker fits too, each key inside the screen and its buttons on one screen.
    await dialog.locator(".wm-button-field").click();
    const picker = page.getByRole("dialog", { name: "Button on the remote" });
    expect(await fits(picker)).toBe(true);
    for (const key of await picker.locator(".wm-key").all()) {
      const at = await key.boundingBox();
      expect(at.x).toBeGreaterThanOrEqual(0);
      expect(at.x + at.width).toBeLessThanOrEqual(360);
      expect(at.width).toBeGreaterThanOrEqual(40);
    }
    await expect(picker.getByRole("button", { name: "Use this button" })).toBeInViewport();
  });

  test("the button picker shows what another device does on a press, and the free press next to it", async ({ page }) => {
    await page.goto("/tests/tools-card-harness.html");
    await page.evaluate(() => window.__toolsCardHarness.loadScenario("wifi-command-dialog"));
    const dialog = page.getByRole("dialog", { name: "Edit command" });
    await dialog.locator(".wm-button-field").click();
    const picker = page.getByRole("dialog", { name: "Button on the remote" });
    await expect(dialog).toBeHidden();
    // An X1S: no A, B, C, Play, Guide, DVR or Exit.
    await expect(picker.locator(".wm-key")).toHaveCount(20);
    // A dot only where both presses are taken: OK and Red, not Volume up.
    await expect(picker.locator(".wm-key:has(.wm-key-dot)")).toHaveCount(2);
    await expect(picker.getByRole("button", { name: "OK, no free press" })).toBeVisible();
    await expect(picker.getByRole("button", { name: "Red, no free press" })).toBeVisible();
    await expect(picker).toContainText("Both presses in use in Watch TV");

    await picker.getByRole("button", { name: "Vol +", exact: true }).click();
    await expect(picker.locator('[data-leg="short"]')).toContainText("Now: Power on Soundbar in Watch TV");
    await expect(picker.locator('[data-leg="long"]')).toHaveAttribute("aria-checked", "true");
    await expect(picker.locator('[data-leg="long"]')).toContainText("Free");
    await picker.getByRole("button", { name: "Use this button" }).click();
    await expect(dialog.locator(".wm-button-field")).toHaveText(/Vol \+ long press\s+This press was free\./);
    await expect(dialog.locator(".wm-placed-label")).toContainText("Vol + long press in these activities");
    await expect(dialog).toContainText('A short press of Vol + in Watch TV runs "Power on Soundbar".');

    // Cancel leaves the command's button; No button takes it off.
    await dialog.locator(".wm-button-field").click();
    await picker.locator('.wm-key[data-key="green"]').click();
    await picker.getByRole("button", { name: "Cancel" }).click();
    await expect(dialog.locator(".wm-button-field")).toContainText("Vol + long press");
    await dialog.locator(".wm-button-field").click();
    await picker.getByRole("button", { name: "No button" }).click();
    await expect(dialog.locator(".wm-button-field")).toContainText("No button");
  });

  test("Wifi Events on the 25-slot record: the notice opens the preview, Upgrade leaves the limit line", async ({ page }) => {
    await page.goto("/tests/tools-card-harness.html");
    await page.evaluate(() => window.__toolsCardHarness.loadScenario("automation-events-upgrade"));
    const notice = wifiTab(page).locator(".wm-events-upgrade");
    await expect(notice).toContainText("Wifi Events can go up to 100 after a one-time upgrade");
    await notice.locator(".wm-upgrade-btn").click();
    const dialog = page.getByRole("dialog", { name: "Upgrade Wifi Events" });
    await expect(dialog).toContainText("Removed from the hub (23)");
    await expect(dialog).toContainText("Movie Night");
    await dialog.locator(".dialog-btn-primary").click();
    await expect(dialog).toHaveCount(0);
    await expect(notice).toHaveCount(0);
    await expect(wifiTab(page)).toContainText("Up to 100 Wifi Events.");
    const upgrade = await page.evaluate(() => window.__toolsCardHarness.getCalls()
      .map((call) => call.message).find((message) => message?.type === "sofabaton_x1s/command_config/upgrade"));
    expect(upgrade).toMatchObject({ device_key: "haevents", source_fingerprint: "fp-events" });
    await expect.poll(() => dockStatus(page)).toBe("Wifi Events upgraded");
  });

  test("a held press glows on its command and the dock says it was held", async ({ page }) => {
    await page.goto("/tests/tools-card-harness.html");
    await page.evaluate(() => window.__toolsCardHarness.loadScenario("wifi-model-press-hold"));
    await expect(modelRows(page).first().locator(".wifi-ir-flash")).toHaveCount(1);
    await expect(modelRows(page).nth(1).locator(".wifi-ir-flash")).toHaveCount(0);
    await expect.poll(() => page.evaluate(() =>
      window.__toolsCardHarness.getCard().shadowRoot?.querySelector(".card-bottom-dock-ir-flash")?.getAttribute("title") ?? ""))
      .toBe("Living Room Remote • Netflix (held)");
  });

});
