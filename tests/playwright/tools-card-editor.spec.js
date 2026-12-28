import { expect, test } from "@playwright/test";

const POWER_ON = 0xC6;
const INPUT = 0xC5;
const POWER_OFF = 0xC7;
const DELAY = 0xFF;

async function mountActivityEditor(page) {
  await page.goto("/tests/tools-card-harness.html");
  await page.evaluate(async () => {
    await window.__toolsCardHarness.loadScenario("activities-capture");
    window.__toolsCardHarness.clearCalls();
  });
}

function isDelay(step) {
  return Number(step?.device_id ?? 0) === DELAY || Number(step?.command_id ?? 0) === DELAY;
}

function assertActivityMembershipInvariant(bundle, activityId) {
  const activity = bundle.activities.find(
    (candidate) => Number(candidate?.device?.device_id ?? 0) === activityId,
  );
  expect(activity, `activity ${activityId} exists`).toBeTruthy();

  const linked = [...new Set((activity.referenced_source_device_ids ?? []).map(Number))]
    .sort((left, right) => left - right);
  expect(activity.referenced_source_device_ids).toEqual(linked);

  const macro = (buttonId) => activity.macros.find((candidate) => Number(candidate.button_id) === buttonId);
  const heads = (buttonId) => (macro(buttonId)?.steps ?? []).filter((step) => !isDelay(step));
  const on = heads(198);
  const off = heads(199);
  const references = new Set();
  for (const slot of activity.favorite_slots ?? []) references.add(Number(slot.device_id ?? 0));
  for (const binding of activity.button_bindings ?? []) {
    references.add(Number(binding.device_id ?? 0));
    references.add(Number(binding.long_press_device_id ?? 0));
  }
  for (const row of activity.macros ?? []) {
    for (const step of (row.steps ?? []).filter((candidate) => !isDelay(candidate))) {
      const commandId = Number(step.command_id ?? 0);
      if (commandId !== INPUT && commandId !== POWER_ON && commandId !== POWER_OFF) {
        references.add(Number(step.device_id ?? 0));
      }
    }
  }
  references.delete(0);
  references.delete(activityId);

  const powerMembers = new Set([...on, ...off]
    .filter((step) => [INPUT, POWER_ON, POWER_OFF].includes(Number(step.command_id)))
    .map((step) => Number(step.device_id)));
  powerMembers.delete(0);
  expect(linked).toEqual([...powerMembers].sort((left, right) => left - right));
  for (const deviceId of references) {
    expect(powerMembers.has(deviceId), `referenced device ${deviceId} has power linkage`).toBe(true);
  }

  for (const deviceId of linked) {
    const count = (steps, commandId) => steps.filter(
      (step) => Number(step.device_id) === deviceId && Number(step.command_id) === commandId,
    ).length;
    expect(count(on, POWER_ON), `device ${deviceId} start power row`).toBe(1);
    expect(count(on, INPUT), `device ${deviceId} start input row`).toBe(1);
    expect(count(off, POWER_OFF), `device ${deviceId} shutdown row`).toBe(1);
  }
}

test.describe("tools-card activity editor harness", () => {
  test("adding a favorite through the UI links its device and repairs power macros", async ({ page }) => {
    await mountActivityEditor(page);

    await page.locator('[data-edit-section="quick_access"] .quick-access-add-btn').click();
    await page.locator("#sb-add-fav-device").selectOption("3");
    await page.locator("#sb-add-fav-command").selectOption("30");
    await page.locator(".dialog-footer .dialog-btn-primary").click();

    await expect(page.getByRole("button", { name: "Sync to Hub", exact: true })).toBeEnabled();
    await page.getByRole("button", { name: "Sync to Hub", exact: true }).click();

    await expect.poll(async () => {
      const calls = await page.evaluate(() => window.__toolsCardHarness.getCalls());
      return calls.some(
        (call) => call.channel === "ws" && call.message?.type === "sofabaton_x1s/activity/sync",
      );
    }).toBe(true);

    const syncMessage = await page.evaluate(() => {
      const call = window.__toolsCardHarness.getCalls().find(
        (candidate) => candidate.channel === "ws"
          && candidate.message?.type === "sofabaton_x1s/activity/sync",
      );
      return call?.message ?? null;
    });

    expect(syncMessage).toBeTruthy();
    expect(syncMessage.activity_id).toBe(101);
    const edited = syncMessage.edited;
    const activity = edited.activities.find((candidate) => candidate.device?.device_id === 101);
    // The shortcut carries the referenced command's name — there is no
    // separate display name (the remote shows the command name verbatim).
    expect(activity.favorite_slots).toContainEqual(expect.objectContaining({
      device_id: 3,
      command_id: 30,
      name: "Home",
    }));
    expect(activity.referenced_source_device_ids).toEqual([1, 2, 3]);
    assertActivityMembershipInvariant(edited, 101);
  });

  test("macro waits attach to their step and a wait landing last is zeroed", async ({ page }) => {
    await mountActivityEditor(page);

    await page.getByRole("button", { name: "Edit steps", exact: true }).click();
    // Two steps but only one wait control: the last step's wait sub-row is
    // hidden (a trailing wait is dead time).
    const waitInputs = page.locator(".step-wait-input");
    await expect(waitInputs).toHaveCount(1);
    await waitInputs.nth(0).fill("4");
    await waitInputs.nth(0).press("Tab");

    const sortable = page.locator("ha-sortable.quick-access-sortable");
    await expect(sortable).toHaveCount(1);
    await sortable.evaluate((element) => {
      element.dispatchEvent(new CustomEvent("item-moved", {
        detail: { oldIndex: 0, newIndex: 1 },
        bubbles: true,
        composed: true,
      }));
    });

    // The waited step landed last, so its wait was normalized to 0.
    const reordered = await page.evaluate(() => window.__toolsCardHarness.getWorkingBundle());
    const activityAfterReorder = reordered.activities.find((candidate) => candidate.device?.device_id === 101);
    const macroAfterReorder = activityAfterReorder.macros.find((candidate) => candidate.button_id === 3);
    expect(macroAfterReorder.steps.map((step) => [step.device_id, step.command_id, step.delay])).toEqual([
      [2, 21, undefined],
      [1, 11, undefined],
      [DELAY, DELAY, 0],
    ]);

    // The single visible wait control now belongs to the new first step;
    // a wait set there stays attached mid-sequence.
    await expect(waitInputs).toHaveCount(1);
    await waitInputs.nth(0).fill("2");
    await waitInputs.nth(0).press("Tab");

    const bundle = await page.evaluate(() => window.__toolsCardHarness.getWorkingBundle());
    const activity = bundle.activities.find((candidate) => candidate.device?.device_id === 101);
    const userMacro = activity.macros.find((candidate) => candidate.button_id === 3);
    expect(userMacro.steps.map((step) => [step.device_id, step.command_id, step.delay])).toEqual([
      [2, 21, undefined],
      [DELAY, DELAY, 4],
      [1, 11, undefined],
      [DELAY, DELAY, 0],
    ]);
    assertActivityMembershipInvariant(bundle, 101);
  });

  test("a device power-on sequence shows and keeps the delay after its last step", async ({ page }) => {
    await page.goto("/tests/tools-card-harness.html");
    await page.evaluate(async () => {
      await window.__toolsCardHarness.loadScenario("device-editor");
      window.__toolsCardHarness.clearCalls();
    });

    // Television: Power (wait 1.5 s), then Volume Up. Unlike an activity
    // macro, the last step of a power sequence shows its delay: it is the
    // device's boot delay before the activity carries on (#341).
    await page.getByRole("button", { name: /Power-on sequence/ }).click();
    const waitInputs = page.locator(".step-wait-input");
    await expect(waitInputs).toHaveCount(2);
    await expect(waitInputs.nth(0)).toHaveValue("1.5");
    await expect(waitInputs.nth(1)).toHaveValue("0");
    await waitInputs.nth(1).fill("5");
    await waitInputs.nth(1).press("Tab");

    const powerOnSteps = async () => {
      const bundle = await page.evaluate(() => window.__toolsCardHarness.getWorkingBundle());
      const tv = bundle.devices.find((candidate) => candidate.device?.device_id === 1);
      return tv.macros.find((candidate) => candidate.button_id === 198).steps
        .map((step) => [step.command_id, step.delay]);
    };
    expect(await powerOnSteps()).toEqual([[10, DELAY], [DELAY, 3], [11, DELAY], [DELAY, 10]]);

    // Deleting the last step takes its delay with it; the first step is now
    // last and still shows (and keeps) its own.
    await page.getByRole("button", { name: "Delete step" }).nth(1).click();
    await expect(waitInputs).toHaveCount(1);
    await expect(waitInputs.nth(0)).toHaveValue("1.5");
    expect(await powerOnSteps()).toEqual([[10, DELAY], [DELAY, 3]]);
  });

  test("a device's commands take the remote's order and Sync sends it (command sort)", async ({ page }) => {
    await page.goto("/tests/tools-card-harness.html");
    await page.evaluate(async () => {
      await window.__toolsCardHarness.loadScenario("device-editor");
      window.__toolsCardHarness.clearCalls();
    });

    // Television has no stored order yet: id order, with a drag handle per row.
    const section = page.locator('[data-edit-section="commands"]');
    const order = () => section.locator(".quick-access-sortable-item")
      .evaluateAll((rows) => rows.map((row) => Number(row.dataset.commandId)));
    await expect.poll(order).toEqual([10, 11, 12]);
    await expect(section.locator(".quick-access-drag")).toHaveCount(3);

    // The handle is the keyboard way: Input HDMI1 up twice, to the top.
    const handle = section.getByRole("button", { name: "Reorder Input HDMI1 (arrow keys)" });
    await handle.focus();
    await handle.press("ArrowUp");
    await expect.poll(order).toEqual([10, 12, 11]);
    await section.getByRole("button", { name: "Reorder Input HDMI1 (arrow keys)" }).press("ArrowUp");
    await expect.poll(order).toEqual([12, 10, 11]);

    const keySort = await page.evaluate(() => window.__toolsCardHarness.getWorkingBundle()
      .devices.find((device) => device.device?.device_id === 1).key_sort);
    expect(keySort).toEqual({ device_id: 1, msg_hex: "0c 01 0a 02 0b 03" });

    await expect(page.getByRole("button", { name: "Sync to Hub", exact: true })).toBeEnabled();
    await page.getByRole("button", { name: "Sync to Hub", exact: true }).click();
    await expect.poll(async () => {
      const calls = await page.evaluate(() => window.__toolsCardHarness.getCalls());
      return calls.some((call) => call.channel === "ws" && call.message?.type === "sofabaton_x1s/device/sync");
    }).toBe(true);
    const syncMessage = await page.evaluate(() => window.__toolsCardHarness.getCalls().find(
      (call) => call.channel === "ws" && call.message?.type === "sofabaton_x1s/device/sync",
    ).message);
    expect(syncMessage.device_id).toBe(1);
    const sent = syncMessage.edited.devices.find((device) => device.device?.device_id === 1);
    expect(sent.key_sort).toEqual({ device_id: 1, msg_hex: "0c 01 0a 02 0b 03" });
    const baseline = syncMessage.baseline.devices.find((device) => device.device?.device_id === 1);
    expect(baseline.key_sort ?? null).toBeNull();
  });

  test("adding an individual button binding links the selected device", async ({ page }) => {
    await mountActivityEditor(page);

    await page.getByRole("button", { name: "Customize individual buttons", exact: false }).click();
    await page.locator(".quick-access-head .quick-access-add-btn").click();
    await expect(page.getByRole("group", { name: "Short press", exact: true }).getByRole("combobox", { name: "Command", exact: true })).toBeVisible();
    const longPress = page.getByRole("group", { name: "Long press", exact: true });
    await longPress.locator("ha-switch").click();
    await expect(longPress.getByRole("combobox", { name: "Command", exact: true })).toBeVisible();
    await longPress.locator("ha-switch").click();
    await page.locator("#sb-binding-device").selectOption("3");
    await page.locator("#sb-binding-command").selectOption("30");
    await page.locator(".dialog-footer .dialog-btn-primary").click();

    const bundle = await page.evaluate(() => window.__toolsCardHarness.getWorkingBundle());
    const activity = bundle.activities.find((candidate) => candidate.device?.device_id === 101);
    expect(activity.button_bindings).toContainEqual(expect.objectContaining({
      device_id: 3,
      command_id: 30,
    }));
    expect(activity.referenced_source_device_ids).toEqual([1, 2, 3]);
    assertActivityMembershipInvariant(bundle, 101);

    const bindingRow = page.locator('[data-kind="binding"]').filter({ hasText: "Streamer" });
    await bindingRow.getByRole("button", { name: "Delete assignment", exact: true }).click();
    await page.getByRole("button", { name: "Delete", exact: true }).click();

    const afterDelete = await page.evaluate(() => window.__toolsCardHarness.getWorkingBundle());
    expect(afterDelete.activities.find((candidate) => candidate.device?.device_id === 101)
      .referenced_source_device_ids).toEqual([1, 2]);
    assertActivityMembershipInvariant(afterDelete, 101);
  });

  test("adding a device with no buttons or shortcuts makes it a power-only member", async ({ page }) => {
    await mountActivityEditor(page);

    // The sequences are the management surface: Add device sits beside
    // Add step inside the power-sequence editor.
    await page.getByRole("button", { name: "Power-on sequence", exact: false }).click();
    await page.locator(".add-member-btn").click();
    await page.locator("#sb-add-member-device").selectOption("3");
    await page.locator(".dialog-footer .dialog-btn-primary").click();

    const bundle = await page.evaluate(() => window.__toolsCardHarness.getWorkingBundle());
    const activity = bundle.activities.find((candidate) => candidate.device?.device_id === 101);
    // Member with no editable references: no favorite, binding, or step.
    expect(activity.referenced_source_device_ids).toEqual([1, 2, 3]);
    expect((activity.favorite_slots ?? []).some((slot) => Number(slot.device_id) === 3)).toBe(false);
    expect((activity.button_bindings ?? []).some((binding) => Number(binding.device_id) === 3)).toBe(false);
    assertActivityMembershipInvariant(bundle, 101);

    // Deleting the device's power-ref row = removing the device, via the
    // member impact-confirm dialog.
    await page.locator("[data-step-index]").filter({ hasText: "Streamer" })
      .getByRole("button", { name: "Remove device from this activity", exact: true }).click();
    await page.getByRole("button", { name: "Delete", exact: true }).click();

    const after = await page.evaluate(() => window.__toolsCardHarness.getWorkingBundle());
    expect(after.activities.find((candidate) => candidate.device?.device_id === 101)
      .referenced_source_device_ids).toEqual([1, 2]);
    assertActivityMembershipInvariant(after, 101);

    // Back at the section level, the roster is a one-line summary.
    await page.locator(".back-btn").click();
    await expect(page.locator('[data-kind="member-summary"]')).toContainText("Television");
  });

  test("the Set input dialog lists a device's inputs apart from its other commands", async ({ page }) => {
    await mountActivityEditor(page);
    await page.getByRole("button", { name: "Power-on sequence", exact: false }).click();
    const inputRow = (device) => page.locator("[data-step-index]").filter({ hasText: `Input · ${device}` });
    const select = page.locator("#sb-step-input");

    // The Television has an input: it gets its own group, the rest follow.
    await inputRow("Television").getByRole("button", { name: "Edit step", exact: true }).click();
    await expect(select.locator('optgroup[label="Inputs"] option')).toHaveText(["Input HDMI1"]);
    await expect(select.locator('optgroup[label="Other commands"] option')).toHaveText(["Power", "Volume Up"]);
    await expect(select).toHaveValue("12");
    await page.locator(".dialog-close").click();

    // The Soundbar has none: one plain list, no groups.
    await inputRow("Soundbar").getByRole("button", { name: "Edit step", exact: true }).click();
    await expect(select.locator("optgroup")).toHaveCount(0);
    await expect(select.locator("option")).toHaveText(["— no input —", "Power", "Volume Up", "Volume Down", "Mute"]);
  });

  test("deleting a device's final favorite removes its power linkage", async ({ page }) => {
    await mountActivityEditor(page);

    await page.locator('[data-edit-section="quick_access"] .quick-access-add-btn').click();
    await page.locator("#sb-add-fav-device").selectOption("3");
    await page.locator("#sb-add-fav-command").selectOption("30");
    await page.locator(".dialog-footer .dialog-btn-primary").click();

    const favoriteRow = page.locator('[data-kind="favorite"]').filter({ hasText: "Home" });
    await favoriteRow.getByRole("button", { name: "Delete shortcut", exact: true }).click();
    await page.getByRole("button", { name: "Delete", exact: true }).click();

    const bundle = await page.evaluate(() => window.__toolsCardHarness.getWorkingBundle());
    const activity = bundle.activities.find((candidate) => candidate.device?.device_id === 101);
    expect(activity.referenced_source_device_ids).toEqual([1, 2]);
    assertActivityMembershipInvariant(bundle, 101);
  });

  test("deleting a device's final macro step removes its power linkage", async ({ page }) => {
    await mountActivityEditor(page);

    await page.getByRole("button", { name: "Edit steps", exact: true }).click();
    await page.getByRole("button", { name: "Add step", exact: false }).click();
    await page.locator("#sb-step-device").selectOption("3");
    await page.locator("#sb-step-command").selectOption("30");
    await page.locator(".dialog-footer .dialog-btn-primary").click();

    let bundle = await page.evaluate(() => window.__toolsCardHarness.getWorkingBundle());
    expect(bundle.activities.find((candidate) => candidate.device?.device_id === 101)
      .referenced_source_device_ids).toEqual([1, 2, 3]);

    const stepRow = page.locator("[data-step-index]").filter({ hasText: "Streamer" });
    await stepRow.getByRole("button", { name: "Delete step", exact: true }).click();

    bundle = await page.evaluate(() => window.__toolsCardHarness.getWorkingBundle());
    const activity = bundle.activities.find((candidate) => candidate.device?.device_id === 101);
    expect(activity.referenced_source_device_ids).toEqual([1, 2]);
    assertActivityMembershipInvariant(bundle, 101);
  });
});

test.describe("tools-card Hub list layout", () => {
  test("keeps narrow device rows compact with ellipsized names and visible counts", async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 800 });
    await page.goto("/tests/tools-card-harness.html");
    await page.evaluate(async () => {
      await window.__toolsCardHarness.loadScenario("8");
      document.body.style.padding = "0";
      document.querySelector(".controls")?.remove();
      document.querySelector(".status-bar")?.remove();
      const layout = document.querySelector(".harness-layout");
      if (layout) layout.style.display = "block";

      const root = document.querySelector("sofabaton-control-panel")?.shadowRoot;
      const label = root?.querySelector(".entity-name-label");
      if (label) label.textContent = "Philips Hue 2 (192.168.2.162) Living Room Entertainment";
    });

    const metrics = await page.evaluate(() => {
      const card = document.querySelector("sofabaton-control-panel");
      const root = card?.shadowRoot;
      const body = root?.querySelector(".cache-panel-body");
      const row = root?.querySelector(".entity-summary");
      const label = root?.querySelector(".entity-name-label");
      const copy = root?.querySelector(".entity-name-copy");
      const count = root?.querySelector(".entity-count");
      const icon = root?.querySelector(".entity-name-icon");
      const meta = root?.querySelector(".entity-meta");
      if (!card || !body || !row || !label || !copy || !count || !icon || !meta) return null;

      const rowRect = row.getBoundingClientRect();
      const labelRect = label.getBoundingClientRect();
      const copyRect = copy.getBoundingClientRect();
      const countRect = count.getBoundingClientRect();
      const iconRect = icon.getBoundingClientRect();
      const metaRect = meta.getBoundingClientRect();
      return {
        cardWidth: card.clientWidth,
        bodyWidth: body.clientWidth,
        bodyScrollWidth: body.scrollWidth,
        rowWidth: row.clientWidth,
        rowScrollWidth: row.scrollWidth,
        rowHeight: row.clientHeight,
        labelWidth: label.clientWidth,
        labelScrollWidth: label.scrollWidth,
        textOverflow: getComputedStyle(label).textOverflow,
        countText: count.textContent?.trim(),
        countDisplay: getComputedStyle(count).display,
        countBelowLabel: countRect.top >= labelRect.bottom - 0.5,
        iconCenterDelta: Math.abs(
          (iconRect.top + iconRect.height / 2) - (copyRect.top + copyRect.height / 2),
        ),
        metaInsideRow: metaRect.right <= rowRect.right + 0.5,
      };
    });

    expect(metrics).not.toBeNull();
    expect(metrics.cardWidth).toBeLessThanOrEqual(320);
    expect(metrics.bodyScrollWidth).toBeLessThanOrEqual(metrics.bodyWidth);
    expect(metrics.rowScrollWidth).toBeLessThanOrEqual(metrics.rowWidth);
    expect(metrics.labelScrollWidth).toBeGreaterThan(metrics.labelWidth);
    expect(metrics.textOverflow).toBe("ellipsis");
    expect(metrics.countText).toMatch(/cmds/);
    expect(metrics.countDisplay).toBe("block");
    expect(metrics.countBelowLabel).toBe(true);
    expect(metrics.iconCenterDelta).toBeLessThanOrEqual(0.5);
    expect(metrics.metaInsideRow).toBe(true);
    expect(metrics.rowHeight).toBeLessThanOrEqual(50);

    await page.getByText("Devices", { exact: true }).click();
    const deviceMetrics = await page.evaluate(() => {
      const root = document.querySelector("sofabaton-control-panel")?.shadowRoot;
      const row = root?.querySelector(".entity-summary");
      const copy = root?.querySelector(".entity-name-copy");
      const label = root?.querySelector(".entity-name-label");
      const count = root?.querySelector(".entity-count");
      const icon = root?.querySelector(".entity-name-icon");
      if (!row || !copy || !label || !count || !icon) return null;
      label.textContent = "Philips Hue 2 (192.168.2.162) Living Room Entertainment";
      const copyRect = copy.getBoundingClientRect();
      const iconRect = icon.getBoundingClientRect();
      return {
        rowHeight: row.clientHeight,
        labelWidth: label.clientWidth,
        labelScrollWidth: label.scrollWidth,
        textOverflow: getComputedStyle(label).textOverflow,
        countText: count.textContent?.trim(),
        countDisplay: getComputedStyle(count).display,
        iconCenterDelta: Math.abs(
          (iconRect.top + iconRect.height / 2) - (copyRect.top + copyRect.height / 2),
        ),
      };
    });

    expect(deviceMetrics).not.toBeNull();
    expect(deviceMetrics.labelScrollWidth).toBeGreaterThan(deviceMetrics.labelWidth);
    expect(deviceMetrics.textOverflow).toBe("ellipsis");
    expect(deviceMetrics.countText).toMatch(/cmd/);
    expect(deviceMetrics.countDisplay).toBe("block");
    expect(deviceMetrics.iconCenterDelta).toBeLessThanOrEqual(0.5);
    expect(deviceMetrics.rowHeight).toBeLessThanOrEqual(50);
  });

  const mountHeader = async (page, url, scenario) => {
    await page.setViewportSize({ width: 900, height: 800 });
    await page.goto(url);
    await page.evaluate(async (name) => {
      await window.__toolsCardHarness.loadScenario(name);
      document.body.style.padding = "0";
      document.querySelector(".controls")?.remove();
      document.querySelector(".status-bar")?.remove();
      const layout = document.querySelector(".harness-layout");
      if (layout) layout.style.display = "block";
    }, scenario);
  };

  test("keeps long Backup edit titles on one ellipsized line, with the tile at every width", async ({ page }) => {
    await mountHeader(page, "/tests/tools-card-harness.html", "backup-edit");

    const measureDetail = (kind) => page.evaluate(async ({ kind: detailKind }) => {
      const card = document.querySelector("sofabaton-control-panel");
      const backup = card?.shadowRoot?.querySelector("sofabaton-backup-tab");
      if (!card || !backup) return null;

      const id = detailKind === "activity" ? 101 : 1;
      backup._closeEditDetail();
      backup.requestUpdate();
      await backup.updateComplete;
      backup._openEditDetail(detailKind, id, "");
      backup.requestUpdate();
      await backup.updateComplete;

      const detail = backup.shadowRoot?.querySelector("sofabaton-edit-detail-view");
      await detail?.updateComplete;
      const root = detail?.shadowRoot;
      const row = root?.querySelector(".detail-title-row");
      const title = root?.querySelector(".detail-title");
      const back = root?.querySelector(".back-btn");
      if (!row || !title || !back) return null;

      title.textContent = `${detailKind} — An exceptionally long living room entertainment system name that must never widen the card`;
      const titleStyle = getComputedStyle(title);
      const tile = root.querySelector(".detail-entity-tile");
      return {
        cardWidth: card.clientWidth,
        cardScrollWidth: card.scrollWidth,
        rowWidth: row.clientWidth,
        rowScrollWidth: row.scrollWidth,
        titleWidth: title.clientWidth,
        titleScrollWidth: title.scrollWidth,
        textOverflow: titleStyle.textOverflow,
        whiteSpace: titleStyle.whiteSpace,
        tileVisible: Boolean(tile && tile.getBoundingClientRect().width > 0),
        backInsideRow: back.getBoundingClientRect().left >= row.getBoundingClientRect().left - 0.5,
      };
    }, { kind });

    for (const width of [320, 440, 470, 900]) {
      await page.setViewportSize({ width, height: 800 });
      for (const kind of ["activity", "device"]) {
        const metrics = await measureDetail(kind);
        expect(metrics).not.toBeNull();
        expect(metrics.cardWidth).toBeLessThanOrEqual(width);
        expect(metrics.cardScrollWidth).toBeLessThanOrEqual(metrics.cardWidth);
        expect(metrics.rowScrollWidth).toBeLessThanOrEqual(metrics.rowWidth);
        expect(metrics.tileVisible).toBe(true);
        expect(metrics.titleScrollWidth).toBeGreaterThan(metrics.titleWidth);
        expect(metrics.textOverflow).toBe("ellipsis");
        expect(metrics.whiteSpace).toBe("nowrap");
        expect(metrics.backInsideRow).toBe(true);
      }
    }
  });

  // The German Sync wording is the long one: if the title keeps its room there, it does everywhere.
  const expectOneRowHeader = async (page, host, pillSelector) => {
    const row = page.locator(`${host} .detail-title-row`);
    const title = page.locator(`${host} .detail-title-row .detail-title`);
    const pill = page.locator(`${host} .detail-title-meta ${pillSelector}`);
    const sync = page.locator(`${host} .detail-title-row .detail-sync-btn`);
    const label = page.locator(`${host} .detail-title-row .detail-sync-label`);
    const icon = page.locator(`${host} .detail-title-row .detail-sync-icon`);

    for (const width of [320, 440, 470, 900]) {
      await page.setViewportSize({ width, height: 800 });
      const [titleBox, pillBox, syncBox] = await Promise.all([title.boundingBox(), pill.boundingBox(), sync.boundingBox()]);
      expect(pillBox.y).toBeGreaterThanOrEqual(titleBox.y + titleBox.height - 1);
      expect(syncBox.x).toBeGreaterThanOrEqual(titleBox.x + titleBox.width - 1);
      expect(syncBox.y).toBeLessThan(titleBox.y + titleBox.height);
      expect(titleBox.width).toBeGreaterThanOrEqual(100);
      expect(await row.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
      if (width <= 440) {
        await expect(label).toBeHidden();
        await expect(icon).toBeVisible();
        expect(syncBox.height).toBeGreaterThanOrEqual(44);
      } else {
        await expect(label).toBeVisible();
        await expect(icon).toBeHidden();
      }
    }
  };

  test("the live editor header stays one row with Sync's long wording at every width", async ({ page }) => {
    await mountHeader(page, "/tests/tools-card-harness.html?lang=de", "device-editor-ir-repeaters");
    const host = "sofabaton-activities-tab sofabaton-edit-detail-view";
    await page.locator(host).evaluate((el) => { el.dirty = true; return el.updateComplete; });
    await expect(page.locator(`${host} .detail-title-row .detail-sync-label`)).toHaveText("Synchronisieren");
    await expectOneRowHeader(page, host, "button.ir-pill");
  });

  test("the Wifi device header stays one row at every width, as in the editors", async ({ page }) => {
    await mountHeader(page, "/tests/tools-card-harness.html?lang=de", "wifi-delivery-failed");
    await expectOneRowHeader(page, "sofabaton-wifi-commands-tab", "button.delivery-pill");
  });

  test("the header tile opens the edit dialog, where Delete lives", async ({ page }) => {
    await mountHeader(page, "/tests/tools-card-harness.html", "device-editor-ir-repeaters");
    const host = "sofabaton-activities-tab sofabaton-edit-detail-view";
    await page.locator(`${host} .detail-entity-tile`).click();
    const dialog = page.locator(`${host} .dialog.small`);
    await expect(dialog.locator(".dialog-title")).toHaveText("Edit device");
    await expect(dialog.locator(".appearance-pane")).toHaveCount(0);
    await dialog.locator(".dialog-footer-delete").click();
    await expect(dialog.locator(".dialog-footer-delete")).toHaveCount(0);
    await expect(page.locator(`${host} .dialog-btn-danger`)).toHaveText("Delete");
  });

  test("uses the full Automation label and hides device-detail nav icons on mobile", async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 800 });
    await page.goto("/tests/tools-card-harness.html");

    const tabLabels = await page.evaluate(() => {
      const root = document.querySelector("sofabaton-control-panel")?.shadowRoot;
      return [...(root?.querySelectorAll(".tabs .tab-btn-label") ?? [])]
        .map((label) => label.textContent?.trim());
    });
    expect(tabLabels).toContain("Automation");
    expect(tabLabels).not.toContain("Auto");

    const localeRequests = [];
    page.on("request", (request) => {
      const url = new URL(request.url());
      if (url.pathname.includes("/tools-card-locales/")) {
        localeRequests.push(`${url.pathname}${url.search}`);
      }
    });

    const translatedTabs = [
      ["nl-NL", ["Hub", "Automatisering", "Back-up"]],
      ["de-DE", ["Hub", "Automatisierung", "Backup"]],
      ["fr-FR", ["Hub", "Automatisation", "Sauvegarde"]],
      ["es-ES", ["Hub", "Automatización", "Backup"]],
      ["zh-Hans", ["Hub", "自动化", "备份"]],
    ];
    for (const [locale, expectedLabels] of translatedTabs) {
      await page.evaluate(({ language }) => {
        const card = window._harnessCard;
        card.hass = {
          ...(card._snapshot?.hass ?? {}),
          locale: { language },
        };
      }, { language: locale });
      await page.waitForFunction((expected) => {
        const root = document.querySelector("sofabaton-control-panel")?.shadowRoot;
        const labels = [...(root?.querySelectorAll(".tabs .tab-btn-label") ?? [])]
          .map((label) => label.textContent?.trim());
        return JSON.stringify(labels) === JSON.stringify(expected);
      }, expectedLabels);
      const metrics = await page.evaluate(async () => {
        const card = window._harnessCard;
        await card.updateComplete;
        const root = card.shadowRoot;
        const scroll = root?.querySelector(".tabs-scroll");
        return {
          labels: [...(root?.querySelectorAll(".tabs .tab-btn-label") ?? [])]
            .map((label) => label.textContent?.trim()),
          clientWidth: scroll?.clientWidth ?? 0,
          scrollWidth: scroll?.scrollWidth ?? 0,
        };
      });
      expect(metrics.labels).toEqual(expectedLabels);
      expect(metrics.scrollWidth).toBeLessThanOrEqual(metrics.clientWidth + 1);
    }
    expect(localeRequests).toEqual([
      "/custom_components/sofabaton_x1s/www/tools-card-locales/nl.js?v=harness",
      "/custom_components/sofabaton_x1s/www/tools-card-locales/de.js?v=harness",
      "/custom_components/sofabaton_x1s/www/tools-card-locales/fr.js?v=harness",
      "/custom_components/sofabaton_x1s/www/tools-card-locales/es.js?v=harness",
      "/custom_components/sofabaton_x1s/www/tools-card-locales/zh-hans.js?v=harness",
    ]);

    await page.evaluate(async () => {
      const card = window._harnessCard;
      card.hass = {
        ...(card._snapshot?.hass ?? {}),
        locale: { language: "en" },
      };
      await card.updateComplete;
    });

    await page.evaluate(() => {
      const root = document.querySelector("sofabaton-control-panel")?.shadowRoot;
      const automationTab = [...(root?.querySelectorAll(".tabs .tab-btn") ?? [])]
        .find((tab) => tab.textContent?.trim() === "Automation");
      automationTab?.click();
    });
    await page.waitForFunction(() => {
      const root = document.querySelector("sofabaton-control-panel")?.shadowRoot;
      const automation = root?.querySelector("sofabaton-wifi-commands-tab");
      return automation?.shadowRoot?.querySelectorAll(".secondary-tab-btn-label").length === 2;
    });
    const automationSubTabLabels = await page.evaluate(() => {
      const root = document.querySelector("sofabaton-control-panel")?.shadowRoot;
      const automation = root?.querySelector("sofabaton-wifi-commands-tab");
      return [...(automation?.shadowRoot?.querySelectorAll(".secondary-tab-btn-label") ?? [])]
        .map((label) => label.textContent?.trim());
    });
    expect(automationSubTabLabels).toEqual(["Wifi Commands", "Events"]);

    const assertTextOnlyDetailNav = async () => {
      const icons = page.locator(".detail-section-nav-btn ha-icon");
      const labels = page.locator(".detail-section-nav-label");
      expect(await icons.count()).toBeGreaterThan(1);
      expect(await labels.count()).toBeGreaterThan(1);
      expect(await icons.evaluateAll((nodes) => nodes.map((node) => getComputedStyle(node).display)))
        .toEqual(expect.arrayContaining(["none"]));
      expect((await icons.evaluateAll((nodes) => nodes.every((node) => getComputedStyle(node).display === "none"))))
        .toBe(true);
      expect((await labels.evaluateAll((nodes) => nodes.every((node) => getComputedStyle(node).display !== "none"))))
        .toBe(true);
    };

    await page.evaluate(() => window.__toolsCardHarness.loadScenario("device-editor"));
    await assertTextOnlyDetailNav();

    await page.evaluate(async () => {
      await window.__toolsCardHarness.loadScenario("backup-edit");
      const card = document.querySelector("sofabaton-control-panel");
      const backup = card?.shadowRoot?.querySelector("sofabaton-backup-tab");
      if (!backup) return;
      backup._closeEditDetail();
      backup.requestUpdate();
      await backup.updateComplete;
      backup._openEditDetail("device", 1, "");
      backup.requestUpdate();
      await backup.updateComplete;
    });
    await assertTextOnlyDetailNav();
  });
});
