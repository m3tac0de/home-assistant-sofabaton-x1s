"""bench_362: R6-2, the upgrade of a 10-slot Wifi Device (X1S, through HA).

Wifi Commands redesign R6 (docs/internal/wifi-commands-redesign-plan.md,
"R6 bench plan"). Upgrades "Bench Legacy" from bench_360's seed on the
deployed dev build, through Home Assistant's WS/REST APIs only:

    1. upgrade_plan (fresh hub read) and upgrade with its fingerprint; the
       upgrade runs its sync and reports it in-band;
    2. the store: model 2, no upgrade offered, the commands in hub order,
       nothing waiting for a sync;
    3. the hub: device 13 kept its id; records 1..5, 8 and 11 remain with
       their labels (11 = "Bench Fav Long Press"), the unused ones are gone;
       activity 101 keeps the favorite and RED short 1 / long 11 and BLUE 2;
       activity 102 keeps the foreign favorite on command 8;
    4. presses: 1 Bench Fav short, 11 Bench Fav Long Press long (its old
       /0/long path maps to slot 10), 8 Command 8 short, 2 Bench Blue short;
    5. an edit on the upgraded device: rename Bench Blue, add "Bench New";
       Sync runs in place (same device id), the new command takes the
       lowest free slot (id 6) and fires under its name.

Leaves the upgraded device on the hub for the press chunk (R6-5).

Usage:
    .venv-bench\\Scripts\\python.exe scripts\\hub-bench\\bench_362_r6_upgrade.py
"""

from __future__ import annotations

import json
import sys
import time
from pathlib import Path

import ha_bench

DOMAIN = "sofabaton_x1s"
OUT = Path(__file__).resolve().parent / "out"
SEED = json.loads((OUT / "bench_360_seed.json").read_text(encoding="utf-8"))
ENTRY = SEED["entry_id"]
KEY = SEED["device_key"]
DEV = int(SEED["device_id"])
REMOTE = SEED["remote"]
RED, BLUE = 0xBE, 0xC1
checks: list[tuple[str, bool, str]] = []


def check(label: str, ok: bool, detail: str = "") -> bool:
    checks.append((label, bool(ok), detail))
    print(f"  {'OK  ' if ok else 'FAIL'} {label}" + (f" - {detail}" if detail else ""), flush=True)
    return bool(ok)


def ok_when_free(ws: ha_bench.HaWs, payload: dict, timeout: float = 900.0):
    deadline = time.time() + 180
    while True:
        res, _ = ws.call(payload, timeout=timeout)
        if res.get("success"):
            return res.get("result")
        if (res.get("error") or {}).get("code") != "busy" or time.time() > deadline:
            raise RuntimeError(f"{payload.get('type')} failed: {res.get('error')}")
        time.sleep(3.0)


def device_row(ws: ha_bench.HaWs) -> dict:
    listing = ws.ok({"type": f"{DOMAIN}/command_devices/list", "entry_id": ENTRY})
    rows = (listing.get("devices") if isinstance(listing, dict) else listing) or []
    return next(r for r in rows if r.get("device_key") == KEY)


def refreshed_bundle(ws: ha_bench.HaWs) -> dict:
    ok_when_free(ws, {"type": f"{DOMAIN}/persistent_cache/refresh", "entry_id": ENTRY, "kind": "device", "target_id": DEV},
                 timeout=240)
    for act in (101, 102):
        ok_when_free(ws, {"type": f"{DOMAIN}/persistent_cache/refresh", "entry_id": ENTRY, "kind": "activity",
                          "target_id": act}, timeout=240)
    return ws.ok({"type": f"{DOMAIN}/cache/structural_bundle", "entry_id": ENTRY})["bundle"]


def activity(b: dict, act_id: int) -> dict:
    return next(a for a in b.get("activities") or [] if int((a.get("device") or {}).get("device_id") or 0) == act_id)


def records(b: dict) -> dict[int, str]:
    entry = next((d for d in b.get("devices") or [] if int(d["device"]["device_id"]) == DEV), None)
    return {int(c["command_id"]): str(c.get("name") or c.get("label") or "") for c in (entry or {}).get("commands") or []}


def press(ws: ha_bench.HaWs, command_id: int) -> list[tuple]:
    ws.call({"type": f"{DOMAIN}/control_panel/state"})
    sub = ws.subscribe({"type": f"{DOMAIN}/wifi_presses/subscribe", "entry_id": ENTRY})
    status, body, _ = ha_bench.rest("/api/services/remote/send_command",
                                    {"entity_id": REMOTE, "command": command_id, "device": DEV})
    if status != 200:
        raise RuntimeError(f"send_command {command_id}: {status} {body}")
    ws.pump(6)
    return [(e.get("command_index"), e.get("command_label"), e.get("press_type"))
            for e in ws.events(sub) if int(e.get("device_id") or -1) == DEV]


def run_sync(ws: ha_bench.HaWs, tag: str) -> dict:
    started = time.time()
    ok_when_free(ws, {"type": f"{DOMAIN}/command_sync/run", "entry_id": ENTRY, "device_key": KEY})
    deadline = time.time() + 900
    progress: dict = {}
    while time.time() < deadline:
        progress = ws.ok({"type": f"{DOMAIN}/command_sync/progress", "entry_id": ENTRY, "device_key": KEY}) or {}
        inner = progress.get("progress") or progress
        if str(inner.get("status") or "") in {"success", "failed", "error"}:
            break
        time.sleep(2.0)
    inner = progress.get("progress") or progress
    check(f"{tag}: sync finished", str(inner.get("status")) == "success",
          f"{inner.get('phase')} {inner.get('message')} in {round(time.time() - started, 1)} s")
    return inner


ws = ha_bench.wait_for_ha()
result: dict = {}

# 1. the upgrade
plan = ws.ok({"type": f"{DOMAIN}/command_config/upgrade_plan", "entry_id": ENTRY, "device_key": KEY}, timeout=300)
print(f"     preview: removed {sorted(e['command_id'] for e in plan.get('removed') or [])}, "
      f"kept {sorted(e['command_id'] for e in plan.get('kept') or [])}", flush=True)
started = time.time()
upgraded = ok_when_free(ws, {"type": f"{DOMAIN}/command_config/upgrade", "entry_id": ENTRY, "device_key": KEY,
                             "source_fingerprint": plan["source_fingerprint"]}, timeout=900)
result["upgrade"] = upgraded
sync = (upgraded or {}).get("sync") or {}
check("upgrade applied", (upgraded or {}).get("upgraded") is True, f"in {round(time.time() - started, 1)} s")
check("its sync succeeded", sync.get("status") == "success", f"{sync.get('status')} {sync.get('error_code') or ''} "
      f"{sync.get('message') or ''}")
check("no kept records (Command 8 stays as a command)", not sync.get("kept_records"), str(sync.get("kept_records")))

# 2. the store
row = device_row(ws)
names = [c.get("name") for c in row.get("wifi_commands") or []]
check("store: model 2, no upgrade offered", row.get("model") == 2 and row.get("upgrade_available") is False,
      f"model={row.get('model')} upgrade={row.get('upgrade_available')}")
check("store: the commands in hub order",
      names == ["Bench Fav", "Bench Blue", "Bench On", "Bench Off", "Bench Input", "Command 8", "Bench Fav Long Press"],
      str(names))
progress = ws.ok({"type": f"{DOMAIN}/command_sync/progress", "entry_id": ENTRY, "device_key": KEY}) or {}
check("store: nothing waiting for a sync", not progress.get("sync_needed"), str(progress.get("sync_needed")))
check("store: same hub device", row.get("deployed_device_id") == DEV, str(row.get("deployed_device_id")))

# 3. the hub
b = refreshed_bundle(ws)
recs = records(b)
result["records"] = recs
print(f"     hub records: {recs}", flush=True)
check("hub: records 1-5, 8, 11 remain", sorted(recs) == [1, 2, 3, 4, 5, 8, 11], str(sorted(recs)))
check("hub: record 11 is 'Bench Fav Long Press'", recs.get(11) == "Bench Fav Long Press", str(recs.get(11)))
a101 = activity(b, 101)
favs101 = [(f.get("device_id"), f.get("command_id")) for f in a101.get("favorite_slots") or []]
binds101 = {int(x.get("button_id")): x for x in a101.get("button_bindings") or [] if int(x.get("device_id") or 0) == DEV
            or int(x.get("long_press_device_id") or 0) == DEV}
print(f"     101 favorites {favs101}; bindings {[(k, v.get('command_id'), v.get('long_press_command_id')) for k, v in binds101.items()]}", flush=True)
check("hub: activity 101 favorite on command 1", (DEV, 1) in favs101)
red = binds101.get(RED) or {}
check("hub: RED short 1, long 11", (red.get("command_id"), red.get("long_press_command_id")) == (1, 11),
      f"{red.get('command_id')}/{red.get('long_press_command_id')}")
check("hub: BLUE on command 2", int((binds101.get(BLUE) or {}).get("command_id") or 0) == 2)
favs102 = [(f.get("device_id"), f.get("command_id")) for f in activity(b, 102).get("favorite_slots") or []]
check("hub: the foreign favorite on command 8 stays", (DEV, 8) in favs102, str(favs102))

# 4. presses
presses = {cid: press(ws, cid) for cid in (1, 11, 8, 2)}
result["presses"] = presses
for cid, rows in presses.items():
    print(f"     press {cid}: {rows}", flush=True)
check("press 1: Bench Fav, short", any(p[1:] == ("Bench Fav", "short") for p in presses[1]), str(presses[1]))
check("press 11: Bench Fav Long Press, long", any(p[1:] == ("Bench Fav Long Press", "long") for p in presses[11]),
      str(presses[11]))
check("press 8: Command 8, short", any(p[1:] == ("Command 8", "short") for p in presses[8]), str(presses[8]))
check("press 2: Bench Blue, short", any(p[1:] == ("Bench Blue", "short") for p in presses[2]), str(presses[2]))

# 5. an edit on the upgraded device, in place
commands = [dict(c) for c in row.get("wifi_commands") or []]
for command in commands:
    if command.get("name") == "Bench Blue":
        command["name"] = "Bench Blue 2"
commands.append({"name": "Bench New", "action": {"action": "perform-action"}, "add_as_favorite": False,
                 "activities": [], "hard_button": "", "button_leg": "short", "input_activity_id": ""})
wifi = row.get("wifi") or {}
payload = {"type": f"{DOMAIN}/command_config/set_model", "entry_id": ENTRY, "device_key": KEY, "commands": commands}
for field in ("power_on_command_id", "power_off_command_id"):
    if isinstance(wifi.get(field), int):
        payload[field] = wifi[field]
check("power ids carried over from the upgrade (3 / 4)",
      (wifi.get("power_on_command_id"), wifi.get("power_off_command_id")) == (3, 4),
      f"{wifi.get('power_on_command_id')}/{wifi.get('power_off_command_id')}")
saved = ws.ok(payload)
new = next((c for c in saved.get("wifi_commands") or [] if c.get("name") == "Bench New"), {})
check("the new command takes the lowest free slot (5, id 6)", new.get("slot") == 5, str(new.get("slot")))
inner = run_sync(ws, "rename + add")
check("the edit synced in place", "in place" in str(inner.get("message") or "").lower(), str(inner.get("message")))
row2 = device_row(ws)
check("same hub device after the edit", row2.get("deployed_device_id") == DEV, str(row2.get("deployed_device_id")))
b2 = refreshed_bundle(ws)
recs2 = records(b2)
print(f"     hub records: {recs2}", flush=True)
check("hub: id 2 renamed, id 6 added", recs2.get(2) == "Bench Blue 2" and recs2.get(6) == "Bench New", str(recs2))
p2, p6 = press(ws, 2), press(ws, 6)
print(f"     press 2: {p2}; press 6: {p6}", flush=True)
check("press 2: Bench Blue 2", any(p[1] == "Bench Blue 2" for p in p2), str(p2))
check("press 6: Bench New, short", any(p[1:] == ("Bench New", "short") for p in p6), str(p6))

(OUT / "bench_362_upgrade.json").write_text(json.dumps(result, indent=1, default=str), encoding="utf-8")
ws.close()
failed = [c for c in checks if not c[1]]
print(f"\n{len(checks) - len(failed)}/{len(checks)} checks passed", flush=True)
sys.exit(1 if failed else 0)
