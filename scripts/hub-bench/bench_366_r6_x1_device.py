"""bench_366: R6-6, a new-model Wifi Device on the X1 (through HA).

Wifi Commands redesign R6 (docs/internal/wifi-commands-redesign-plan.md,
"R6 bench plan"). The X1 core of bench_363, without power and input (the
X1 collapses those callbacks, so the card hides them there):

    1. create "Bench X1 Model" on the new model and save: X1 Short
       (favorite + GREEN short in 101), X1 Long (GREEN long), X1 LongOnly
       (YELLOW long only), X1 Blue (BLUE short, for the hold test); Sync;
    2. the hub: records 1..4 only; 101 has the favorite, GREEN 1 / 2,
       YELLOW long 3 with an empty short leg, BLUE 4; the device page has
       the same button rows;
    3. presses through remote.send_command: 1 short, 2 long, 3 long,
       4 short.

Leaves the device on the X1 for Marcel's presses.

Usage:
    .venv-bench\\Scripts\\python.exe scripts\\hub-bench\\bench_366_r6_x1_device.py
"""

from __future__ import annotations

import json
import sys
import time
from pathlib import Path

import ha_bench

DOMAIN = "sofabaton_x1s"
ENTRY = "01M6KGAPPPPR29S7AP4ZR7NJGB"  # X1
REMOTE = "remote.x1_hub_remote"
NAME = "Bench X1 Model"
ACT = 101
GREEN, YELLOW, BLUE = 0xBF, 0xC0, 0xC1
OUT = Path(__file__).resolve().parent / "out"
checks: list[tuple[str, bool, str]] = []


def check(label: str, ok: bool, detail: str = "") -> bool:
    checks.append((label, bool(ok), detail))
    print(f"  {'OK  ' if ok else 'FAIL'} {label}" + (f" - {detail}" if detail else ""), flush=True)
    return bool(ok)


def ok_when_free(ws: ha_bench.HaWs, payload: dict, timeout: float = 900.0):
    deadline = time.time() + 300
    while True:
        res, _ = ws.call(payload, timeout=timeout)
        if res.get("success"):
            return res.get("result")
        if (res.get("error") or {}).get("code") != "busy" or time.time() > deadline:
            raise RuntimeError(f"{payload.get('type')} failed: {res.get('error')}")
        time.sleep(3.0)


def rows(ws: ha_bench.HaWs) -> list[dict]:
    listing = ws.ok({"type": f"{DOMAIN}/command_devices/list", "entry_id": ENTRY})
    return (listing.get("devices") if isinstance(listing, dict) else listing) or []


def command(name: str, **fields) -> dict:
    base = {"name": name, "action": {"action": "perform-action"}, "add_as_favorite": False, "activities": [],
            "hard_button": "", "button_leg": "short", "input_activity_id": ""}
    base.update(fields)
    return base


def press(ws: ha_bench.HaWs, dev: int, command_id: int) -> list[tuple]:
    ws.call({"type": f"{DOMAIN}/control_panel/state"})
    sub = ws.subscribe({"type": f"{DOMAIN}/wifi_presses/subscribe", "entry_id": ENTRY})
    status, body, _ = ha_bench.rest("/api/services/remote/send_command",
                                    {"entity_id": REMOTE, "command": command_id, "device": dev})
    if status != 200:
        raise RuntimeError(f"send_command {command_id}: {status} {body}")
    ws.pump(6)
    return [(e.get("command_index"), e.get("command_label"), e.get("press_type"))
            for e in ws.events(sub) if int(e.get("device_id") or -1) == dev]


ws = ha_bench.wait_for_ha()
for row in rows(ws):
    if row.get("device_name") == NAME:
        print(f"removing a leftover {NAME} ({row.get('device_key')})", flush=True)
        ok_when_free(ws, {"type": f"{DOMAIN}/command_device/delete", "entry_id": ENTRY, "device_key": row["device_key"]})

created = ws.ok({"type": f"{DOMAIN}/command_device/create", "entry_id": ENTRY, "device_name": NAME})
key = str(created.get("device_key") or "")
check("new device on the new model", created.get("model") == 2, str(created.get("model")))
saved = ws.ok({"type": f"{DOMAIN}/command_config/set_model", "entry_id": ENTRY, "device_key": key, "commands": [
    command("X1 Short", add_as_favorite=True, activities=[str(ACT)], hard_button="green"),
    command("X1 Long", activities=[str(ACT)], hard_button="green", button_leg="long"),
    command("X1 LongOnly", activities=[str(ACT)], hard_button="yellow", button_leg="long"),
    command("X1 Blue", activities=[str(ACT)], hard_button="blue"),
]})
check("slots 0..3", [c.get("slot") for c in saved.get("wifi_commands") or []] == [0, 1, 2, 3])
started = time.time()
ok_when_free(ws, {"type": f"{DOMAIN}/command_sync/run", "entry_id": ENTRY, "device_key": key})
progress = ws.ok({"type": f"{DOMAIN}/command_sync/progress", "entry_id": ENTRY, "device_key": key}) or {}
inner = progress.get("progress") or progress
check("create: sync finished", str(inner.get("status")) == "success",
      f"{inner.get('message')} in {round(time.time() - started, 1)} s")
dev = next((r.get("deployed_device_id") for r in rows(ws) if r.get("device_key") == key), None)
if not check("deployed on the X1", isinstance(dev, int), str(dev)):
    sys.exit(1)

ok_when_free(ws, {"type": f"{DOMAIN}/persistent_cache/refresh", "entry_id": ENTRY, "kind": "device", "target_id": dev},
             timeout=240)
ok_when_free(ws, {"type": f"{DOMAIN}/persistent_cache/refresh", "entry_id": ENTRY, "kind": "activity", "target_id": ACT},
             timeout=240)
b = ws.ok({"type": f"{DOMAIN}/cache/structural_bundle", "entry_id": ENTRY})["bundle"]
entry = next(d for d in b["devices"] if int(d["device"]["device_id"]) == dev)
recs = {int(c["command_id"]): str(c.get("name") or "") for c in entry.get("commands") or []}
print(f"     records {recs}", flush=True)
check("hub: records 1..4 only", recs == {1: "X1 Short", 2: "X1 Long", 3: "X1 LongOnly", 4: "X1 Blue"}, str(recs))
act = next(a for a in b["activities"] if int(a["device"]["device_id"]) == ACT)
binds = {int(x["button_id"]): x for x in act.get("button_bindings") or []}
g, y, bl = binds.get(GREEN) or {}, binds.get(YELLOW) or {}, binds.get(BLUE) or {}
print(f"     101 GREEN {g}\n     101 YELLOW {y}\n     101 BLUE {bl}", flush=True)
check("hub: 101 favorite on X1 Short", (dev, 1) in [(f.get("device_id"), f.get("command_id"))
                                                   for f in act.get("favorite_slots") or []])
check("hub: GREEN short 1, long 2", (g.get("device_id"), g.get("command_id"), g.get("long_press_device_id"),
                                     g.get("long_press_command_id")) == (dev, 1, dev, 2), str(g))
check("hub: YELLOW long 3, empty short leg", y.get("long_press_device_id") == dev and y.get("long_press_command_id") == 3
      and not y.get("command_id"), str(y))
check("hub: BLUE short 4", (bl.get("device_id"), bl.get("command_id")) == (dev, 4), str(bl))
page = {int(x["button_id"]): (x.get("command_id"), x.get("long_press_command_id")) for x in entry.get("button_bindings") or []}
print(f"     device page {page}", flush=True)
check("hub: device page GREEN 1/2, YELLOW long 3, BLUE 4",
      page.get(GREEN) == (1, 2) and (page.get(YELLOW) or (None, None))[1] == 3 and (page.get(BLUE) or (None,))[0] == 4,
      str(page))

presses = {cid: press(ws, dev, cid) for cid in (1, 2, 3, 4)}
for cid, got in presses.items():
    print(f"     press {cid}: {got}", flush=True)
check("press 1: X1 Short, short", any(p[1:] == ("X1 Short", "short") for p in presses[1]), str(presses[1]))
check("press 2: X1 Long, long", any(p[1:] == ("X1 Long", "long") for p in presses[2]), str(presses[2]))
check("press 3: X1 LongOnly, long", any(p[1:] == ("X1 LongOnly", "long") for p in presses[3]), str(presses[3]))
check("press 4: X1 Blue, short", any(p[1:] == ("X1 Blue", "short") for p in presses[4]), str(presses[4]))

(OUT / "bench_366_x1_device.json").write_text(json.dumps({"device_key": key, "device_id": dev, "records": recs},
                                                         indent=1), encoding="utf-8")
ws.close()
failed = [c for c in checks if not c[1]]
print(f"\n{len(checks) - len(failed)}/{len(checks)} checks passed", flush=True)
sys.exit(1 if failed else 0)
