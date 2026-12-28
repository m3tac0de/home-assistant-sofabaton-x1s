"""bench_358: the Wifi Device power fix and its heal, through the deployed HA.

0.7.5 plan 3.1. Drives HA over its WebSocket API and REST, on the X1S:

    1. create "Bench Power" in Wifi Commands: 3 commands, the first a
       favorite in activity 101 (so the device is a member), no power;
       Sync (a create);
    2. set power-on = command 2, power-off = command 3; Sync (in place, the
       fix): the device's idle mode reads 1, and an activity start / stop
       through HA's activity select runs power-on / power-off (HA's own
       press feed);
    3. set idle mode 4 through a device/sync of the bundle (the broken state
       of a device that got power before the fix): start / stop run no
       power;
    4. rename command 1 in Wifi Commands; Sync (in place): the heal rewrites
       the power rows, idle mode reads 1, start / stop run power again;
    5. delete the Wifi Device.

Usage:
    .venv-bench\\Scripts\\python.exe scripts\\hub-bench\\bench_358_ha_power_heal.py
"""

from __future__ import annotations

import copy
import sys
import time

import ha_bench

ENTRY = "01KBXGR6FW407KG891NYR5RYNC"  # X1S
DOMAIN = "sofabaton_x1s"
SELECT = "select.souterrain_hub_activity"
ACTIVITY_NAME = "Play a Game"  # activity 101
checks: list[tuple[str, bool, str]] = []


def check(label: str, ok: bool, detail: str = "") -> bool:
    checks.append((label, bool(ok), detail))
    print(f"  {'OK  ' if ok else 'FAIL'} {label}" + (f" - {detail}" if detail else ""), flush=True)
    return bool(ok)


def ok_when_free(ws: ha_bench.HaWs, payload: dict, timeout: float = 600.0):
    """ws.ok, waiting out "busy" (the hub lock a finishing sync still holds)."""
    deadline = time.time() + 180
    while True:
        res, _ = ws.call(payload, timeout=timeout)
        if res.get("success"):
            return res.get("result")
        if (res.get("error") or {}).get("code") != "busy" or time.time() > deadline:
            raise RuntimeError(f"{payload.get('type')} failed: {res.get('error')}")
        time.sleep(3.0)


def commands(first_name: str) -> list[dict]:
    return [
        {"name": first_name, "add_as_favorite": True, "activities": ["101"]},
        {"name": "Bench On", "add_as_favorite": False},
        {"name": "Bench Off", "add_as_favorite": False},
    ]


def select(option: str) -> None:
    status, body, _ = ha_bench.rest("/api/services/select/select_option",
                                    {"entity_id": SELECT, "option": option})
    if status != 200:
        raise RuntimeError(f"select {option}: {status} {body}")


def device_row(ws: ha_bench.HaWs, dev: int) -> dict:
    ok_when_free(ws, {"type": f"{DOMAIN}/persistent_cache/refresh", "entry_id": ENTRY, "kind": "device", "target_id": dev},
                 timeout=180)
    bundle = ws.ok({"type": f"{DOMAIN}/cache/structural_bundle", "entry_id": ENTRY})["bundle"]
    return next(d for d in bundle["devices"] if int(d["device"]["device_id"]) == dev), bundle


def run_sync(ws: ha_bench.HaWs, key: str, tag: str) -> dict:
    started = time.time()
    try:
        ok_when_free(ws, {"type": f"{DOMAIN}/command_sync/run", "entry_id": ENTRY, "device_key": key})
        res = {"success": True}
    except RuntimeError as err:
        res = {"success": False, "error": str(err)}
    deadline = time.time() + 600
    progress = {}
    while time.time() < deadline:
        progress = ws.ok({"type": f"{DOMAIN}/command_sync/progress", "entry_id": ENTRY, "device_key": key}) or {}
        state = str((progress.get("progress") or progress).get("status") or "")
        if state in {"success", "failed", "error"} and not progress.get("sync_needed"):
            break
        if state in {"failed", "error"}:
            break
        time.sleep(2.0)
    inner = progress.get("progress") or progress
    check(f"{tag}: Wifi sync finished", res.get("success") is True and str(inner.get("status")) == "success",
          f"{res.get('error') or ''} {inner.get('phase')} {inner.get('message')} in {round(time.time() - started, 1)} s")
    return progress


def cycle(ws: ha_bench.HaWs, sub: int, dev: int, tag: str) -> tuple[list[int], list[int]]:
    select("Powered Off")
    ws.pump(10)
    # A fresh subscription: ws.call reopens an idle connection, and a
    # subscription does not survive that (the first live run lost it).
    ws.call({"type": f"{DOMAIN}/control_panel/state"})
    sub = ws.subscribe({"type": f"{DOMAIN}/wifi_presses/subscribe", "entry_id": ENTRY})
    select(ACTIVITY_NAME)
    ws.pump(20)
    on = [e.get("command_index") for e in ws.events(sub) if int(e.get("device_id") or -1) == dev]
    select("Powered Off")
    ws.pump(15)
    off = [e.get("command_index") for e in ws.events(sub) if int(e.get("device_id") or -1) == dev]
    print(f"     {tag}: start presses {on}, stop presses {off}", flush=True)
    return on, off


ws = ha_bench.wait_for_ha()
sub = ws.subscribe({"type": f"{DOMAIN}/wifi_presses/subscribe", "entry_id": ENTRY})
key = None
dev = None
try:
    listing = ws.ok({"type": f"{DOMAIN}/command_devices/list", "entry_id": ENTRY})
    for row in (listing.get("devices") if isinstance(listing, dict) else listing) or []:
        if row.get("device_name") == "Bench Power":
            print(f"removing a leftover Bench Power ({row.get('device_key')})", flush=True)
            ok_when_free(ws, {"type": f"{DOMAIN}/command_device/delete", "entry_id": ENTRY, "device_key": row["device_key"]})
    created = ws.ok({"type": f"{DOMAIN}/command_device/create", "entry_id": ENTRY, "device_name": "Bench Power"})
    key = str(created.get("device_key") or "")
    check("Wifi Device created in the store", bool(key), key)
    ws.ok({"type": f"{DOMAIN}/command_config/set", "entry_id": ENTRY, "device_key": key,
           "commands": commands("Bench Fav")})
    progress = run_sync(ws, key, "create (no power)")
    dev = progress.get("deployed_device_id") or (progress.get("progress") or {}).get("wifi_device_id")
    listing = ws.ok({"type": f"{DOMAIN}/command_devices/list", "entry_id": ENTRY})
    rows = listing.get("devices") if isinstance(listing, dict) else listing
    dev = next((r.get("deployed_device_id") for r in rows or [] if r.get("device_key") == key), dev)
    if not check("deployed on the hub", isinstance(dev, int), str(dev)):
        raise SystemExit("not deployed")

    # 2. the fix: power set in place switches the device's power on
    ws.ok({"type": f"{DOMAIN}/command_config/set", "entry_id": ENTRY, "device_key": key,
           "commands": commands("Bench Fav"), "power_on_command_id": 2, "power_off_command_id": 3})
    run_sync(ws, key, "add power (in place)")
    row, bundle = device_row(ws, dev)
    check("idle mode 1 after power was added in place", row["device"].get("idle_behavior") == 1,
          f"idle={row['device'].get('idle_behavior')}")
    on, off = cycle(ws, sub, dev, "fixed")
    check("fixed: activity start runs power-on (command 2)", 1 in on, str(on))
    check("fixed: activity stop runs power-off (command 3)", 2 in off, str(off))

    # 3. the broken state: idle mode 4 through a device sync
    edited = copy.deepcopy(bundle)
    next(d for d in edited["devices"] if int(d["device"]["device_id"]) == dev)["device"]["idle_behavior"] = 4
    plan = ws.ok({"type": f"{DOMAIN}/device/sync_plan", "entry_id": ENTRY, "device_id": dev,
                  "baseline": bundle, "edited": edited})
    check("idle-mode edit plans one idle step", [s.get("kind") for s in plan.get("steps") or []] == ["idle_behavior"],
          str([s.get("kind") for s in plan.get("steps") or []]))
    ok_when_free(ws, {"type": f"{DOMAIN}/device/sync", "entry_id": ENTRY, "device_id": dev,
                      "baseline": bundle, "edited": edited}, timeout=240)
    deadline = time.time() + 300
    while time.time() < deadline:
        op = (ws.ok({"type": f"{DOMAIN}/backup/state", "entry_id": ENTRY}) or {}).get("device_sync") or {}
        if op.get("status") in {"success", "failed", "error"}:
            break
        time.sleep(1.0)
    check("idle mode 4 written", op.get("status") == "success", f"{op.get('status')} {op.get('message')}")
    row, _ = device_row(ws, dev)
    check("idle mode reads 4 (broken state)", row["device"].get("idle_behavior") == 4,
          f"idle={row['device'].get('idle_behavior')}")
    on, off = cycle(ws, sub, dev, "broken")
    check("broken: activity start runs no power-on", 1 not in on, str(on))
    check("broken: activity stop runs no power-off", 2 not in off, str(off))

    # 4. the heal: an unrelated change, synced in place
    ws.ok({"type": f"{DOMAIN}/command_config/set", "entry_id": ENTRY, "device_key": key,
           "commands": commands("Bench Fav 2"), "power_on_command_id": 2, "power_off_command_id": 3})
    run_sync(ws, key, "rename (in place, heals)")
    row, _ = device_row(ws, dev)
    check("idle mode back to 1 after the rename sync", row["device"].get("idle_behavior") == 1,
          f"idle={row['device'].get('idle_behavior')}")
    on, off = cycle(ws, sub, dev, "healed")
    check("healed: activity start runs power-on", 1 in on, str(on))
    check("healed: activity stop runs power-off", 2 in off, str(off))
finally:
    try:
        select("Powered Off")
    except Exception:  # noqa: BLE001
        pass
    if key:
        try:
            ok_when_free(ws, {"type": f"{DOMAIN}/command_device/delete", "entry_id": ENTRY, "device_key": key})
            check("Bench Power deleted", True)
        except RuntimeError as err:
            check("Bench Power deleted", False, str(err))
        listing = ws.ok({"type": f"{DOMAIN}/command_devices/list", "entry_id": ENTRY})
        rows = listing.get("devices") if isinstance(listing, dict) else listing
        check("store back to its devices", not any(r.get("device_key") == key for r in rows or []))
    ws.close()

failed = [c for c in checks if not c[1]]
print(f"\n{len(checks) - len(failed)}/{len(checks)} checks passed", flush=True)
sys.exit(1 if failed else 0)
