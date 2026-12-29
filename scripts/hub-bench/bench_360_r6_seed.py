"""bench_360: R6-1 seed, a 10-slot Wifi Device on the 0.7.4 build (X1S).

Wifi Commands redesign R6 (docs/internal/wifi-commands-redesign-plan.md,
"R6 bench plan"). Runs against the DEPLOYED 0.7.4 build, before dev is
deployed, through Home Assistant's WS/REST APIs only:

    1. pre-state: Wifi Devices, the Wifi Events state, a structural bundle;
    2. create "Bench Legacy" (a 10-slot device on this build): slot 1 a
       favorite in activity 101 on RED with long press on, slot 2 on BLUE
       in 101, slots 3/4 power on/off, slot 5 the input for activity 102,
       slots 6..10 unused; Sync (a create);
    3. a foreign reference: a favorite on unused "Command 8" in activity
       102 through activity/sync (outside Wifi Commands);
    4. presses through remote.send_command: commands 1, 11 (slot 1's long
       record) and 2, read from the press feed (the 0.7.4 output);
    5. writes out/bench_360_seed.json for R6-2 (device key, hub device id,
       bundle, presses, events state).

Leaves "Bench Legacy" in place for the upgrade bench (R6-2).

Usage:
    .venv-bench\\Scripts\\python.exe scripts\\hub-bench\\bench_360_r6_seed.py
"""

from __future__ import annotations

import copy
import json
import sys
import time
from pathlib import Path

import ha_bench

ENTRY = "01KBXGR6FW407KG891NYR5RYNC"  # X1S
DOMAIN = "sofabaton_x1s"
NAME = "Bench Legacy"
ACT_FAV = 101
ACT_INPUT = 102
OUT = Path(__file__).resolve().parent / "out"
checks: list[tuple[str, bool, str]] = []


def check(label: str, ok: bool, detail: str = "") -> bool:
    checks.append((label, bool(ok), detail))
    print(f"  {'OK  ' if ok else 'FAIL'} {label}" + (f" - {detail}" if detail else ""), flush=True)
    return bool(ok)


def ok_when_free(ws: ha_bench.HaWs, payload: dict, timeout: float = 600.0):
    deadline = time.time() + 180
    while True:
        res, _ = ws.call(payload, timeout=timeout)
        if res.get("success"):
            return res.get("result")
        if (res.get("error") or {}).get("code") != "busy" or time.time() > deadline:
            raise RuntimeError(f"{payload.get('type')} failed: {res.get('error')}")
        time.sleep(3.0)


def run_sync(ws: ha_bench.HaWs, key: str, tag: str) -> dict:
    started = time.time()
    ok_when_free(ws, {"type": f"{DOMAIN}/command_sync/run", "entry_id": ENTRY, "device_key": key})
    deadline = time.time() + 900
    progress: dict = {}
    while time.time() < deadline:
        progress = ws.ok({"type": f"{DOMAIN}/command_sync/progress", "entry_id": ENTRY, "device_key": key}) or {}
        inner = progress.get("progress") or progress
        if str(inner.get("status") or "") in {"success", "failed", "error"}:
            break
        time.sleep(2.0)
    inner = progress.get("progress") or progress
    check(f"{tag}: sync finished", str(inner.get("status")) == "success",
          f"{inner.get('phase')} {inner.get('message')} in {round(time.time() - started, 1)} s")
    return progress


def devices(ws: ha_bench.HaWs) -> list[dict]:
    listing = ws.ok({"type": f"{DOMAIN}/command_devices/list", "entry_id": ENTRY})
    return (listing.get("devices") if isinstance(listing, dict) else listing) or []


def bundle(ws: ha_bench.HaWs) -> dict:
    return ws.ok({"type": f"{DOMAIN}/cache/structural_bundle", "entry_id": ENTRY})["bundle"]


def find_activity(b: dict, act_id: int) -> dict:
    return next(a for a in b.get("activities") or [] if int((a.get("device") or {}).get("device_id") or 0) == act_id)


def next_button_id(activity: dict) -> int:
    top = 0
    for row in list(activity.get("favorite_slots") or []) + list(activity.get("macros") or []):
        bid = int(row.get("button_id") or 0)
        if 0 < bid not in (198, 199) and bid > top:
            top = bid
    return top + 1


def sync_activity(ws: ha_bench.HaWs, act_id: int, baseline: dict, edited: dict, tag: str) -> bool:
    """Run activity/sync and wait for the hub operation to end; the caller
    judges the result by the read-back (a finished activity sync leaves no
    status in backup/state on this build)."""

    ok_when_free(ws, {"type": f"{DOMAIN}/activity/sync", "entry_id": ENTRY, "activity_id": act_id,
                      "baseline": baseline, "edited": edited})
    time.sleep(3.0)
    deadline = time.time() + 300
    while time.time() < deadline:
        state = ws.ok({"type": f"{DOMAIN}/backup/state", "entry_id": ENTRY}) or {}
        if not state.get("active_operation"):
            return True
        time.sleep(2.0)
    return check(f"{tag}: activity/sync still running after 300 s", False)


def remote_entity(ws: ha_bench.HaWs) -> str:
    states, _ = ws.call({"type": "get_states"})
    return next(s["entity_id"] for s in states.get("result") or []
                if s["entity_id"].startswith("remote.") and (s.get("attributes") or {}).get("entry_id") == ENTRY)


def press(ws: ha_bench.HaWs, remote: str, dev: int, command_id: int) -> list[dict]:
    """REQ_ACTIVATE one command; the presses it put on the feed."""

    ws.call({"type": f"{DOMAIN}/control_panel/state"})
    sub = ws.subscribe({"type": f"{DOMAIN}/wifi_presses/subscribe", "entry_id": ENTRY})
    status, body, _ = ha_bench.rest("/api/services/remote/send_command",
                                    {"entity_id": remote, "command": command_id, "device": dev})
    if status != 200:
        raise RuntimeError(f"send_command {command_id}: {status} {body}")
    ws.pump(6)
    return [
        {k: e.get(k) for k in ("command_index", "command_label", "press_type", "device_name")}
        for e in ws.events(sub) if int(e.get("device_id") or -1) == dev
    ]


SLOTS = [
    {"name": "Bench Fav", "add_as_favorite": True, "activities": [str(ACT_FAV)], "hard_button": "red",
     "long_press_enabled": True},
    {"name": "Bench Blue", "add_as_favorite": False, "activities": [str(ACT_FAV)], "hard_button": "blue"},
    {"name": "Bench On", "add_as_favorite": False},
    {"name": "Bench Off", "add_as_favorite": False},
    {"name": "Bench Input", "add_as_favorite": False, "input_activity_id": str(ACT_INPUT)},
]

ws = ha_bench.wait_for_ha()
remote = remote_entity(ws)
print(f"remote entity: {remote}", flush=True)
seed: dict = {"entry_id": ENTRY, "remote": remote}

# 1. pre-state
pre_devices = devices(ws)
events_state = ws.ok({"type": f"{DOMAIN}/wifi_event/list", "entry_id": ENTRY})
seed["pre_devices"] = [{k: d.get(k) for k in ("device_key", "device_name", "deployed_device_id")} for d in pre_devices]
seed["events_before"] = events_state
print(f"Wifi Devices: {seed['pre_devices']}", flush=True)
print(f"Wifi Events: {[(e.get('slot_index'), e.get('name')) for e in events_state.get('events') or []]} "
      f"device_id={events_state.get('device_id')} slot_count={events_state.get('slot_count')}", flush=True)

for row in pre_devices:
    if row.get("device_name") == NAME:
        print(f"removing a leftover {NAME} ({row.get('device_key')})", flush=True)
        ok_when_free(ws, {"type": f"{DOMAIN}/command_device/delete", "entry_id": ENTRY, "device_key": row["device_key"]})

# 2. the 10-slot device
created = ws.ok({"type": f"{DOMAIN}/command_device/create", "entry_id": ENTRY, "device_name": NAME})
key = str(created.get("device_key") or "")
check("created in the store", bool(key), key)
check("this build creates a 10-slot device", "model" not in created and int(created.get("slot_count") or 0) == 10,
      f"model={created.get('model')} slot_count={created.get('slot_count')}")
ws.ok({"type": f"{DOMAIN}/command_config/set", "entry_id": ENTRY, "device_key": key,
       "commands": SLOTS, "power_on_command_id": 3, "power_off_command_id": 4})
run_sync(ws, key, "create")
dev = next((r.get("deployed_device_id") for r in devices(ws) if r.get("device_key") == key), None)
if not check("deployed on the hub", isinstance(dev, int), str(dev)):
    sys.exit(1)
seed.update({"device_key": key, "device_id": dev})

b0 = bundle(ws)
entry = next(d for d in b0["devices"] if int(d["device"]["device_id"]) == dev)
ids = sorted(int(c["command_id"]) for c in entry.get("commands") or [])
check("20 records on the hub (10 short + 10 long)", ids == list(range(1, 21)), str(ids))

# 3. the foreign favorite on unused "Command 8"
edited = copy.deepcopy(b0)
act = find_activity(edited, ACT_INPUT)
act.setdefault("favorite_slots", []).append(
    {"button_id": next_button_id(act), "device_id": dev, "command_id": 8, "name": "Command 8"})
sync_activity(ws, ACT_INPUT, b0, edited, "foreign favorite")
b1 = bundle(ws)
favs = [(f.get("device_id"), f.get("command_id")) for f in find_activity(b1, ACT_INPUT).get("favorite_slots") or []]
check("foreign favorite on Command 8 in activity 102", (dev, 8) in favs, str(favs))
seed["bundle"] = b1

# 4. presses (0.7.4 output)
presses = {}
for command_id in (1, 11, 2):
    presses[command_id] = press(ws, remote, dev, command_id)
    print(f"  press {command_id}: {presses[command_id]}", flush=True)
    time.sleep(1.5)
seed["presses"] = presses
check("command 1 reads Bench Fav, short", any(p["command_label"] == "Bench Fav" and p["press_type"] == "short"
                                               for p in presses[1]), str(presses[1]))
check("command 11 reads Bench Fav, long", any(p["command_label"] == "Bench Fav" and p["press_type"] == "long"
                                               for p in presses[11]), str(presses[11]))

OUT.mkdir(exist_ok=True)
(OUT / "bench_360_seed.json").write_text(json.dumps(seed, indent=1, default=str), encoding="utf-8")
ws.close()
failed = [c for c in checks if not c[1]]
print(f"\n{len(checks) - len(failed)}/{len(checks)} checks passed; seed in out/bench_360_seed.json", flush=True)
sys.exit(1 if failed else 0)
