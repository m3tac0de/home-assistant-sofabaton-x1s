"""bench_365: R6-5 press listener, the Wifi press feed of the X1S and X1.

Wifi Commands redesign R6 (docs/internal/wifi-commands-redesign-plan.md,
"R6 bench plan"). Subscribes to Home Assistant's wifi_presses feed for
the X1S and the X1 and prints each press as it arrives: hub, device,
command, press type, and the gap to the previous press of the same
command (server timestamps), so a held button's short / hold sequence
and its timing can be read afterwards. Marcel presses buttons on the
physical remotes meanwhile.

Usage:
    .venv-bench\\Scripts\\python.exe scripts\\hub-bench\\bench_365_r6_press_listener.py [seconds]
"""

from __future__ import annotations

import sys
import time

import ha_bench

DOMAIN = "sofabaton_x1s"
ENTRIES = {"01KBXGR6FW407KG891NYR5RYNC": "X1S", "01M6KGAPPPPR29S7AP4ZR7NJGB": "X1", "01KKSY1K1T6YDQ2MHV29VFSG70": "X2"}
DURATION = float(sys.argv[1]) if len(sys.argv) > 1 else 900.0

ws = ha_bench.wait_for_ha()
subs = {ws.subscribe({"type": f"{DOMAIN}/wifi_presses/subscribe", "entry_id": entry}): name
        for entry, name in ENTRIES.items()}
print(f"listening for {DURATION:.0f} s on {', '.join(ENTRIES.values())}", flush=True)
last: dict[tuple, float] = {}
started = time.time()
while time.time() - started < DURATION:
    ws.pump(0.3)
    for sub, hub in subs.items():
        for event in ws.events(sub):
            ts = float(event.get("timestamp") or time.time())
            key = (hub, event.get("device_id"), event.get("command_index"))
            gap = ts - last[key] if key in last else None
            last[key] = ts
            print(f"{time.strftime('%H:%M:%S', time.localtime(ts))}.{int(ts % 1 * 1000):03d} {hub:3} "
                  f"{str(event.get('device_name'))[:18]:18} {str(event.get('command_label'))[:24]:24} "
                  f"{str(event.get('press_type')):6} idx={event.get('command_index')}"
                  + (f"  +{gap:.3f}s" if gap is not None and gap < 5 else ""), flush=True)
ws.close()
print("listener stopped", flush=True)
