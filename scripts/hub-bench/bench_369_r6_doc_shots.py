"""bench_369: R6-8, screenshots of the Wifi Commands pages for the guide.

Opens the Control Panel in Home Assistant's sidebar panel with headless
Chromium signed in by the bench token (journeys/ui.py), picks the X1S,
Automation, Wifi Commands, and writes element screenshots:

    list    the Wifi Device list           -> out/r6-shot-list.png
    device  the DEVICE page                 -> out/r6-shot-device.png
    dialog  its "Movie Night" command dialog -> out/r6-shot-dialog.png

Usage:
    .venv-bench\\Scripts\\python.exe scripts\\hub-bench\\bench_369_r6_doc_shots.py [width] [height] [--working-copy]

``--working-copy`` shows the working copy's card instead of the deployed one.
"""

from __future__ import annotations

import sys
from pathlib import Path

import ha_bench as hb
from journeys import ui
from playwright.sync_api import sync_playwright

OUT = Path(__file__).resolve().parent / "out"
DEVICE = "Whole House"
# DEVICE's Actions point at made-up `demo_*` entities, so a press changes
# nothing. For the picture they get a name, in this browser page only. An
# Action on a real entity gets a neutral name: the picture goes in the guide.
NAME_DEMO_TARGETS = """async (tab) => {
  const names = { reading: "Reading lamp", bright: "Living room bright", dim: "Living room dim", movie_night: "Cinema" };
  const states = { ...tab.hass.states };
  for (const command of tab._modelCommands) {
    for (const id of [command.action?.target?.entity_id ?? []].flat()) {
      if (!id.split(".")[1].startsWith("demo_")) {
        states[id] = { state: "on", attributes: { friendly_name: "Hallway light" } };
        continue;
      }
      const key = id.split(".")[1].replace(/^demo_/, "");
      const words = key.replace(/_/g, " ");
      states[id] ??= { state: "on", attributes: { friendly_name: names[key] ?? words[0].toUpperCase() + words.slice(1) } };
    }
  }
  tab.hass = { ...tab.hass, states };
  await tab.updateComplete;
}"""
SIZE = [int(arg) for arg in sys.argv[1:] if arg.isdigit()]
WIDTH = SIZE[0] if SIZE else 560
HEIGHT = SIZE[1] if len(SIZE) > 1 else 760

ws = hb.wait_for_ha()
hub = hb.resolve_hub(ws, "x1s")
ws.close()

with sync_playwright() as pw:
    browser, ctx = ui.new_context(pw)
    if "--working-copy" in sys.argv:
        ui.serve_working_copy(ctx)
    page = ctx.new_page()
    page.set_viewport_size({"width": WIDTH, "height": HEIGHT})
    page.goto(hb.BASE_URL + "/sofabaton-x/control-panel", wait_until="domcontentloaded", timeout=60000)
    page.locator("sofabaton-x-panel").wait_for(timeout=30000)
    ui.open_panel(page, hub, "Automation", None)
    page.wait_for_timeout(1500)
    tab = page.locator("sofabaton-x-panel sofabaton-control-panel sofabaton-wifi-commands-tab")
    wifi = page.locator("sofabaton-x-panel sofabaton-control-panel .secondary-tab-btn", has_text="Wifi Commands")
    if wifi.count():
        wifi.first.click()
        page.wait_for_timeout(1200)
    page.screenshot(path=str(OUT / "r6-shot-list.png"), clip={"x": 0, "y": 0, "width": WIDTH, "height": 400})
    page.set_viewport_size({"width": WIDTH, "height": 840})
    tab.locator(".device-card", has_text=DEVICE).first.click()
    page.wait_for_timeout(2500)
    tab.evaluate(NAME_DEMO_TARGETS)
    page.screenshot(path=str(OUT / "r6-shot-device.png"))
    tab.locator(".wm-row", has_text="Movie Night").first.click()
    page.wait_for_timeout(1500)
    page.screenshot(path=str(OUT / "r6-shot-dialog.png"))
    browser.close()
print("shots in out/r6-shot-*.png", flush=True)
