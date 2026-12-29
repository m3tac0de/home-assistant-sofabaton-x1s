"""bench_368: R6-6, the upgrade on the X1, and going back to 0.7.4 (X1S).

Wifi Commands redesign R6 (docs/internal/wifi-commands-redesign-plan.md,
"R6 bench plan"). Home Assistant runs 0.7.4 for the first two steps and
dev for the last two:

    check074  (0.7.4) the release notes' going-back claims on the X1S,
              read-only plus one press: the upgraded Bench Legacy shows its
              commands from before the upgrade and needs a sync; a press on
              it runs no Action; Bench New Model (made on the new model)
              shows no commands; Wifi Events list the events from before
              their upgrade; the store file has lost the new-model fields
              once 0.7.4 saved.
    seed      (0.7.4) "Bench X1 Legacy" on the X1: slot 1 a favorite in 101
              on GREEN with long press on, slot 2 on BLUE, slots 3-10
              unused; Sync; presses 1, 11, 2.
    upgrade   (dev) upgrade_plan (unused slots and long records with long
              press off removed), upgrade with its sync; read-back: records
              1, 2, 11 ("X1L Fav Long Press"), GREEN 1 / 11, BLUE 2, the
              favorite; presses 1 short, 11 the long-press command long,
              2 short.
    cleanup   (dev) delete Bench X1 Legacy, and the X1S bench devices.

Usage:
    .venv-bench\\Scripts\\python.exe scripts\\hub-bench\\bench_368_r6_x1_upgrade.py check074|seed|upgrade|cleanup
"""

from __future__ import annotations

import json
import sys
import time
from pathlib import Path

import ha_bench

DOMAIN = "sofabaton_x1s"
X1 = "01M6KGAPPPPR29S7AP4ZR7NJGB"
X1S = "01KBXGR6FW407KG891NYR5RYNC"
REMOTES = {X1: "remote.x1_hub_remote", X1S: "remote.souterrain_hub_remote"}
NAME = "Bench X1 Legacy"
ACT = 101
GREEN, BLUE = 0xBF, 0xC1
OUT = Path(__file__).resolve().parent / "out"
SEED = OUT / "bench_368_seed.json"
STORE_FILE = Path(r"Z:\homeassistant\config\.storage\sofabaton_x1s.command_config")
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


def rows(ws: ha_bench.HaWs, entry: str) -> list[dict]:
    listing = ws.ok({"type": f"{DOMAIN}/command_devices/list", "entry_id": entry})
    return (listing.get("devices") if isinstance(listing, dict) else listing) or []


def press(ws: ha_bench.HaWs, entry: str, dev: int, command_id: int) -> list[tuple]:
    ws.call({"type": f"{DOMAIN}/control_panel/state"})
    sub = ws.subscribe({"type": f"{DOMAIN}/wifi_presses/subscribe", "entry_id": entry})
    status, body, _ = ha_bench.rest("/api/services/remote/send_command",
                                    {"entity_id": REMOTES[entry], "command": command_id, "device": dev})
    if status != 200:
        raise RuntimeError(f"send_command {command_id}: {status} {body}")
    ws.pump(6)
    return [(e.get("command_index"), e.get("command_label"), e.get("press_type"))
            for e in ws.events(sub) if int(e.get("device_id") or -1) == dev]


def x1_bundle(ws: ha_bench.HaWs, dev: int) -> dict:
    ok_when_free(ws, {"type": f"{DOMAIN}/persistent_cache/refresh", "entry_id": X1, "kind": "device", "target_id": dev},
                 timeout=300)
    ok_when_free(ws, {"type": f"{DOMAIN}/persistent_cache/refresh", "entry_id": X1, "kind": "activity", "target_id": ACT},
                 timeout=300)
    return ws.ok({"type": f"{DOMAIN}/cache/structural_bundle", "entry_id": X1})["bundle"]


def run_sync(ws: ha_bench.HaWs, entry: str, key: str, tag: str) -> dict:
    started = time.time()
    result = ok_when_free(ws, {"type": f"{DOMAIN}/command_sync/run", "entry_id": entry, "device_key": key}) or {}
    progress = ws.ok({"type": f"{DOMAIN}/command_sync/progress", "entry_id": entry, "device_key": key}) or {}
    inner = progress.get("progress") or progress
    check(f"{tag}: sync finished", str(inner.get("status")) == "success",
          f"{inner.get('message')} in {round(time.time() - started, 1)} s")
    return result


def check074(ws: ha_bench.HaWs) -> None:
    pre = json.loads((OUT / "bench_368_pre_downgrade.json").read_text(encoding="utf-8"))
    devs = {r.get("device_key"): r for r in rows(ws, X1S)}
    legacy = devs.get("f8ffd7a3") or {}
    names = [str(c.get("name")) for c in (legacy.get("commands") or [])[:10]]
    print(f"     0.7.4 sees Bench Legacy: model={legacy.get('model')} slots={names}", flush=True)
    check("0.7.4 shows Bench Legacy with its commands from before the upgrade",
          names[:5] == ["Bench Fav", "Bench Blue", "Bench On", "Bench Off", "Bench Input"], str(names))
    progress = ws.ok({"type": f"{DOMAIN}/command_sync/progress", "entry_id": X1S, "device_key": "f8ffd7a3"}) or {}
    check("0.7.4: Bench Legacy needs a sync", bool(progress.get("sync_needed")), str(progress.get("sync_needed")))
    newer = devs.get("1393e88b") or {}
    check("0.7.4 shows Bench New Model without commands", int(newer.get("configured_slot_count") or 0) == 0,
          f"configured={newer.get('configured_slot_count')}")
    mark = ha_bench.log_mark()
    got = press(ws, X1S, 13, 1)
    time.sleep(2.0)
    lines = ha_bench.grep(ha_bench.log_since(mark), "no action runs")
    print(f"     press on Bench Legacy command 1: feed {got}; log {[l[-140:] for l in lines]}", flush=True)
    check("0.7.4: a press on the upgraded device runs no Action (matches no synced device)",
          bool(lines) or all(not p[1] for p in got), f"feed={got}")
    events = ws.ok({"type": f"{DOMAIN}/wifi_event/list", "entry_id": X1S})
    check("0.7.4 lists the Wifi Events from before their upgrade",
          [e.get("name") for e in events.get("events") or []] == ["3D"], str(events.get("events")))
    raw = json.loads(STORE_FILE.read_text(encoding="utf-8"))
    hub = (raw.get("data") or {}).get("hubs", {}).get(X1S, {})
    devices = hub.get("devices") or hub.get("hub_devices") or []
    with_model = [d.get("device_key") for d in devices if isinstance(d, dict) and ("wifi" in d or "model" in d)]
    print(f"     store file: version {raw.get('version')}.{raw.get('minor_version')}, new-model fields on {with_model}", flush=True)
    check("0.7.4 dropped the new-model fields once it saved", not with_model and raw.get("minor_version") == 3,
          f"minor={raw.get('minor_version')} with_model={with_model}")
    print(f"     (pre-downgrade X1S: {pre['x1s_devices']})", flush=True)


def seed(ws: ha_bench.HaWs) -> None:
    for row in rows(ws, X1):
        if row.get("device_name") == NAME:
            ok_when_free(ws, {"type": f"{DOMAIN}/command_device/delete", "entry_id": X1, "device_key": row["device_key"]})
    created = ws.ok({"type": f"{DOMAIN}/command_device/create", "entry_id": X1, "device_name": NAME})
    key = str(created.get("device_key") or "")
    check("0.7.4 creates a 10-slot device", int(created.get("slot_count") or 0) == 10 and "model" not in created,
          f"slot_count={created.get('slot_count')} model={created.get('model')}")
    ws.ok({"type": f"{DOMAIN}/command_config/set", "entry_id": X1, "device_key": key, "commands": [
        {"name": "X1L Fav", "add_as_favorite": True, "activities": [str(ACT)], "hard_button": "green",
         "long_press_enabled": True},
        {"name": "X1L Blue", "add_as_favorite": False, "activities": [str(ACT)], "hard_button": "blue"},
    ]})
    run_sync(ws, X1, key, "create (0.7.4)")
    dev = next((r.get("deployed_device_id") for r in rows(ws, X1) if r.get("device_key") == key), None)
    if not check("deployed on the X1", isinstance(dev, int), str(dev)):
        raise SystemExit(1)
    b = x1_bundle(ws, dev)
    entry = next(d for d in b["devices"] if int(d["device"]["device_id"]) == dev)
    ids = sorted(int(c["command_id"]) for c in entry.get("commands") or [])
    check("20 records (10 short + 10 long)", ids == list(range(1, 21)), str(ids))
    presses = {cid: press(ws, X1, dev, cid) for cid in (1, 11, 2)}
    for cid, got in presses.items():
        print(f"     press {cid}: {got}", flush=True)
    check("press 11 reads X1L Fav, long (0.7.4)", any(p[1:] == ("X1L Fav", "long") for p in presses[11]), str(presses[11]))
    SEED.write_text(json.dumps({"device_key": key, "device_id": dev, "presses": presses}, indent=1), encoding="utf-8")


def upgrade(ws: ha_bench.HaWs) -> None:
    seeded = json.loads(SEED.read_text(encoding="utf-8"))
    key, dev = seeded["device_key"], int(seeded["device_id"])
    row = next(r for r in rows(ws, X1) if r.get("device_key") == key)
    check("dev: the seeded device reads model 1 with the upgrade", row.get("model") == 1 and row.get("upgrade_available"))
    plan = ws.ok({"type": f"{DOMAIN}/command_config/upgrade_plan", "entry_id": X1, "device_key": key}, timeout=300)
    removed = sorted(int(e["command_id"]) for e in plan.get("removed") or [])
    kept = sorted(int(e["command_id"]) for e in plan.get("kept") or [])
    check("preview: removes 3-10 and 12-20, keeps 1, 2, 11",
          removed == [3, 4, 5, 6, 7, 8, 9, 10, 12, 13, 14, 15, 16, 17, 18, 19, 20] and kept == [1, 2, 11],
          f"removed {removed} kept {kept}")
    started = time.time()
    upgraded = ok_when_free(ws, {"type": f"{DOMAIN}/command_config/upgrade", "entry_id": X1, "device_key": key,
                                 "source_fingerprint": plan["source_fingerprint"]}, timeout=900)
    sync = (upgraded or {}).get("sync") or {}
    check("upgrade + its sync succeeded", sync.get("status") == "success",
          f"{sync.get('status')} {sync.get('error_code') or ''} in {round(time.time() - started, 1)} s")
    row = next(r for r in rows(ws, X1) if r.get("device_key") == key)
    check("store: model 2, same device", row.get("model") == 2 and row.get("deployed_device_id") == dev,
          f"model={row.get('model')} dev={row.get('deployed_device_id')}")
    b = x1_bundle(ws, dev)
    entry = next(d for d in b["devices"] if int(d["device"]["device_id"]) == dev)
    recs = {int(c["command_id"]): str(c.get("name") or "") for c in entry.get("commands") or []}
    print(f"     records {recs}", flush=True)
    check("hub: records 1, 2, 11", recs == {1: "X1L Fav", 2: "X1L Blue", 11: "X1L Fav Long Press"}, str(recs))
    act = next(a for a in b["activities"] if int(a["device"]["device_id"]) == ACT)
    binds = {int(x["button_id"]): x for x in act.get("button_bindings") or []}
    g, bl = binds.get(GREEN) or {}, binds.get(BLUE) or {}
    check("hub: GREEN short 1, long 11", (g.get("command_id"), g.get("long_press_command_id")) == (1, 11), str(g))
    check("hub: BLUE 2", bl.get("command_id") == 2, str(bl))
    check("hub: favorite on 1", (dev, 1) in [(f.get("device_id"), f.get("command_id")) for f in act.get("favorite_slots") or []])
    presses = {cid: press(ws, X1, dev, cid) for cid in (1, 11, 2)}
    for cid, got in presses.items():
        print(f"     press {cid}: {got}", flush=True)
    check("press 1: X1L Fav short", any(p[1:] == ("X1L Fav", "short") for p in presses[1]), str(presses[1]))
    check("press 11: X1L Fav Long Press long", any(p[1:] == ("X1L Fav Long Press", "long") for p in presses[11]),
          str(presses[11]))
    check("press 2: X1L Blue short", any(p[1:] == ("X1L Blue", "short") for p in presses[2]), str(presses[2]))


def cleanup(ws: ha_bench.HaWs) -> None:
    for entry, names in ((X1, {NAME}), (X1S, {"Bench Legacy", "Bench New Model"})):
        for row in rows(ws, entry):
            if row.get("device_name") in names:
                ok_when_free(ws, {"type": f"{DOMAIN}/command_device/delete", "entry_id": entry,
                                  "device_key": row["device_key"]})
                check(f"deleted {row.get('device_name')}", True, row.get("device_key"))
    print(f"     X1: {[r.get('device_name') for r in rows(ws, X1)]}; X1S: {[r.get('device_name') for r in rows(ws, X1S)]}",
          flush=True)


ws = ha_bench.wait_for_ha()
try:
    {"check074": check074, "seed": seed, "upgrade": upgrade, "cleanup": cleanup}[sys.argv[1]](ws)
finally:
    ws.close()
failed = [c for c in checks if not c[1]]
print(f"\n{len(checks) - len(failed)}/{len(checks)} checks passed", flush=True)
sys.exit(1 if failed else 0)
