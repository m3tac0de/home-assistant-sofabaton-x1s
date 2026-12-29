"""bench_369: R6-8, screenshots of the Wifi Commands pages for the guide.

Opens the Control Panel in Home Assistant's sidebar panel with headless
Chromium signed in by the bench token (journeys/ui.py), picks the X1S,
Automation, Wifi Commands, and writes element screenshots:

    list    the Wifi Device list           -> out/r6-shot-list.png
    device  the "Living Room" device page   -> out/r6-shot-device.png
    dialog  its "Movie Night" command dialog -> out/r6-shot-dialog.png

Usage:
    .venv-bench\\Scripts\\python.exe scripts\\hub-bench\\bench_369_r6_doc_shots.py [width] [height]
"""

from __future__ import annotations

import sys
from pathlib import Path

import ha_bench as hb
from journeys import ui
from playwright.sync_api import sync_playwright

OUT = Path(__file__).resolve().parent / "out"
WIDTH = int(sys.argv[1]) if len(sys.argv) > 1 else 520
HEIGHT = int(sys.argv[2]) if len(sys.argv) > 2 else 760

ws = hb.wait_for_ha()
hub = hb.resolve_hub(ws, "x1s")
ws.close()

with sync_playwright() as pw:
    browser, ctx = ui.new_context(pw)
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
    tab.locator(".device-card", has_text="Living Room").first.click()
    page.wait_for_timeout(2500)
    page.screenshot(path=str(OUT / "r6-shot-device.png"))
    tab.locator(".wm-card-body", has_text="Movie Night").first.click()
    page.wait_for_timeout(1500)
    page.screenshot(path=str(OUT / "r6-shot-dialog.png"))
    browser.close()
print("shots in out/r6-shot-*.png", flush=True)
