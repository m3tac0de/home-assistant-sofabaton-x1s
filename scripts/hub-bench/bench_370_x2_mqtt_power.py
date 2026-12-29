"""bench_370: an MQTT Wifi Device's power at activity start and stop, X2 sandbox.

0.7.5 plan section 6 (the open half of 3.1). The X2 is Marcel's daily hub:
this bench creates only `J `-prefixed items, uses only those and removes
them afterwards. It refuses to run unless the X2's activity is Powered
Off, so starting the sandbox activity switches nothing else off.

    1. pre-state snapshot (out/bench_370_x2_pre.json); activity "J Power";
    2. Wifi Device "J Power Dev" over MQTT on the new model: J Fav
       (favorite in J Power, so the device is a member), J On, J Off; no
       power; Sync (a create): idle mode 4 (no power key); start / stop
       J Power through HA's activity select run no power;
    3. power-on = J On, power-off = J Off; Sync (in place, the 3.1 fix):
       idle mode 1; start runs J On and stop runs J Off, over MQTT (HA's
       press feed);
    4. cleanup in any case: Powered Off, delete the Wifi Device, delete the
       activity if the hub did not sweep it, compare the X2's devices and
       activities with the snapshot.

Usage:
    .venv-bench\\Scripts\\python.exe scripts\\hub-bench\\bench_370_x2_mqtt_power.py
"""

from __future__ import annotations

import json
import sys
import time
from pathlib import Path

import ha_bench

DOMAIN = "sofabaton_x1s"
ENTRY = "01KKSY1K1T6YDQ2MHV29VFSG70"  # X2
SELECT = "select.x2_hub_activity"
ACT_NAME = "J Power"
DEV_NAME = "J Power Dev"
OUT = Path(__file__).resolve().parent / "out"
PRE = OUT / "bench_370_x2_pre.json"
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


def bundle(ws: ha_bench.HaWs) -> dict:
    return ws.ok({"type": f"{DOMAIN}/cache/structural_bundle", "entry_id": ENTRY})["bundle"]


def rows(ws: ha_bench.HaWs) -> list[dict]:
    listing = ws.ok({"type": f"{DOMAIN}/command_devices/list", "entry_id": ENTRY})
    return (listing.get("devices") if isinstance(listing, dict) else listing) or []


def summary(b: dict) -> dict:
    """The real configuration, for the before/after compare (as bench_367)."""

    acts = {}
    for a in b.get("activities") or []:
        aid = int(a["device"]["device_id"])
        acts[str(aid)] = {
            "name": a["device"].get("name"),
            "favorites": sorted([f.get("device_id"), f.get("command_id")] for f in a.get("favorite_slots") or []),
            "bindings": sorted([x.get("button_id"), x.get("device_id"), x.get("command_id"),
                                x.get("long_press_device_id"), x.get("long_press_command_id")]
                               for x in a.get("button_bindings") or []),
            "macros": sorted([m.get("button_id"), m.get("name"),
                              [[s.get("device_id"), s.get("command_id")] for s in m.get("steps") or []]]
                             for m in a.get("macros") or []),
        }
    return {
        "devices": {str(d["device"]["device_id"]): [d["device"].get("name"), d["device"].get("brand"),
                                                     len(d.get("commands") or [])]
                    for d in b.get("devices") or []},
        "activities": acts,
    }


def select_state() -> tuple[str, list[str]]:
    status, body, _ = ha_bench.rest(f"/api/states/{SELECT}")
    if status != 200 or not isinstance(body, dict):
        raise RuntimeError(f"{SELECT}: {status} {body}")
    return str(body.get("state")), list((body.get("attributes") or {}).get("options") or [])


def select(option: str) -> None:
    status, body, _ = ha_bench.rest("/api/services/select/select_option", {"entity_id": SELECT, "option": option})
    if status != 200:
        raise RuntimeError(f"select {option}: {status} {body}")


def run_sync(ws: ha_bench.HaWs, key: str, tag: str) -> dict:
    started = time.time()
    result = ok_when_free(ws, {"type": f"{DOMAIN}/command_sync/run", "entry_id": ENTRY, "device_key": key}) or {}
    progress = ws.ok({"type": f"{DOMAIN}/command_sync/progress", "entry_id": ENTRY, "device_key": key}) or {}
    inner = progress.get("progress") or progress
    check(f"{tag}: sync finished", str(inner.get("status")) == "success",
          f"{inner.get('message')} in {round(time.time() - started, 1)} s; kept={result.get('kept_records')}")
    return progress


def device_entry(ws: ha_bench.HaWs, dev: int) -> dict:
    ok_when_free(ws, {"type": f"{DOMAIN}/persistent_cache/refresh", "entry_id": ENTRY, "kind": "device",
                      "target_id": dev}, timeout=300)
    return next(d for d in bundle(ws)["devices"] if int(d["device"]["device_id"]) == dev)


def cycle(ws: ha_bench.HaWs, dev: int, tag: str) -> tuple[list[str], list[str]]:
    """Start J Power, then Powered Off; the Wifi presses of our device in each window."""
    select("Powered Off")
    ws.pump(8)
    # A fresh subscription right before the window: ws.call reopens an idle
    # connection, and a subscription does not survive that.
    ws.call({"type": f"{DOMAIN}/control_panel/state"})
    sub = ws.subscribe({"type": f"{DOMAIN}/wifi_presses/subscribe", "entry_id": ENTRY})
    select(ACT_NAME)
    ws.pump(25)
    on = [f"{e.get('command_label')}/{e.get('press_type')}" for e in ws.events(sub)
          if int(e.get("device_id") or -1) == dev]
    state_on, _ = select_state()
    ws.call({"type": f"{DOMAIN}/control_panel/state"})
    sub = ws.subscribe({"type": f"{DOMAIN}/wifi_presses/subscribe", "entry_id": ENTRY})
    select("Powered Off")
    ws.pump(20)
    off = [f"{e.get('command_label')}/{e.get('press_type')}" for e in ws.events(sub)
           if int(e.get("device_id") or -1) == dev]
    state_off, _ = select_state()
    print(f"     {tag}: activity {state_on!r} -> start presses {on}; {state_off!r} -> stop presses {off}", flush=True)
    check(f"{tag}: J Power started, then Powered Off", state_on == ACT_NAME and state_off == "Powered Off",
          f"{state_on} / {state_off}")
    return on, off


def command(name: str, act: int, **fields) -> dict:
    base = {"name": name, "action": {"action": "perform-action"}, "add_as_favorite": False, "activities": [str(act)],
            "hard_button": "", "button_leg": "short", "input_activity_id": ""}
    base.update(fields)
    return base


def main(ws: ha_bench.HaWs) -> None:
    state, _ = select_state()
    if state != "Powered Off":
        raise SystemExit(f"X2 activity is {state!r}, not Powered Off: not starting a sandbox activity")
    if any(r.get("device_name") == DEV_NAME for r in rows(ws)):
        raise SystemExit(f"{DEV_NAME} already exists: remove it first")
    b0 = bundle(ws)
    if any(str(a["device"].get("name")) == ACT_NAME for a in b0.get("activities") or []):
        raise SystemExit(f"activity {ACT_NAME} already exists: remove it first")
    PRE.write_text(json.dumps({"summary": summary(b0)}, indent=1), encoding="utf-8")
    acts0 = {int(a["device"]["device_id"]) for a in b0.get("activities") or []}

    # 1. the sandbox activity
    ok_when_free(ws, {"type": f"{DOMAIN}/activity/create", "entry_id": ENTRY, "name": ACT_NAME}, timeout=300)
    new_acts = [int(a["device"]["device_id"]) for a in bundle(ws).get("activities") or []
                if int(a["device"]["device_id"]) not in acts0 and a["device"].get("name") == ACT_NAME]
    if not check("sandbox activity J Power created", len(new_acts) == 1, str(new_acts)):
        raise SystemExit(1)
    act = new_acts[0]

    # 2. the MQTT device without power
    created = ws.ok({"type": f"{DOMAIN}/command_device/create", "entry_id": ENTRY, "device_name": DEV_NAME,
                     "transport": "mqtt"})
    key = str(created.get("device_key") or "")
    STATE["device_key"] = key
    check("J Power Dev on the new model, MQTT requested",
          created.get("model") == 2 and created.get("requested_transport") == "mqtt",
          f"model={created.get('model')} transport={created.get('requested_transport')}")
    cmds = [command("J Fav", act, add_as_favorite=True), command("J On", act), command("J Off", act)]
    ws.ok({"type": f"{DOMAIN}/command_config/set_model", "entry_id": ENTRY, "device_key": key, "commands": cmds})
    run_sync(ws, key, "create without power")
    row = next(r for r in rows(ws) if r.get("device_key") == key)
    dev = row.get("deployed_device_id")
    check("deployed over MQTT", isinstance(dev, int) and row.get("deployed_transport") == "mqtt",
          f"dev={dev} transport={row.get('deployed_transport')}")
    if not isinstance(dev, int):
        raise SystemExit(1)
    STATE["device_id"] = dev
    entry = device_entry(ws, dev)
    recs = {str(c.get("name") or ""): int(c["command_id"]) for c in entry.get("commands") or []}
    check("hub: records J Fav 1, J On 2, J Off 3", recs == {"J Fav": 1, "J On": 2, "J Off": 3}, str(recs))
    print(f"     idle mode after the create: {entry['device'].get('idle_behavior')}", flush=True)

    # Wait for HA's activity select to offer the new activity.
    deadline = time.time() + 120
    while ACT_NAME not in select_state()[1] and time.time() < deadline:
        time.sleep(3.0)
    if not check("activity select offers J Power", ACT_NAME in select_state()[1], str(select_state()[1])):
        raise SystemExit(1)

    on, off = cycle(ws, dev, "no power")
    check("no power: start and stop run no command of J Power Dev", not on and not off, f"{on} / {off}")

    # 3. power in place (the 3.1 fix)
    stored = ws.ok({"type": f"{DOMAIN}/command_config/get", "entry_id": ENTRY, "device_key": key}) or {}
    model_cmds = stored.get("wifi_commands") or []
    check("stored model: J Fav, J On, J Off at slots 0-2",
          [(c.get("name"), c.get("slot")) for c in model_cmds] == [("J Fav", 0), ("J On", 1), ("J Off", 2)],
          str([(c.get("name"), c.get("slot")) for c in model_cmds]))
    if len(model_cmds) != 3:
        raise SystemExit(1)
    ws.ok({"type": f"{DOMAIN}/command_config/set_model", "entry_id": ENTRY, "device_key": key,
           "commands": model_cmds, "power_on_command_id": recs.get("J On", 2),
           "power_off_command_id": recs.get("J Off", 3)})
    run_sync(ws, key, "power added in place")
    entry = device_entry(ws, dev)
    check("idle mode 1 after power was added in place", entry["device"].get("idle_behavior") == 1,
          f"idle={entry['device'].get('idle_behavior')}")
    on, off = cycle(ws, dev, "with power")
    check("with power: activity start runs J On over MQTT", "J On/short" in on, str(on))
    check("with power: activity stop runs J Off over MQTT", "J Off/short" in off, str(off))


def cleanup(ws: ha_bench.HaWs) -> None:
    try:
        if select_state()[0] != "Powered Off":
            select("Powered Off")
            ws.pump(10)
    except Exception as err:  # noqa: BLE001
        check("X2 back to Powered Off", False, str(err))
    for row in rows(ws):
        if row.get("device_name") == DEV_NAME:
            ok_when_free(ws, {"type": f"{DOMAIN}/command_device/delete", "entry_id": ENTRY,
                              "device_key": row["device_key"]})
            check("J Power Dev deleted", True, str(row.get("device_key")))
    time.sleep(5.0)
    still = [int(a["device"]["device_id"]) for a in bundle(ws).get("activities") or []
             if a["device"].get("name") == ACT_NAME]
    for act_id in still:
        ok_when_free(ws, {"type": f"{DOMAIN}/activity/delete", "entry_id": ENTRY, "activity_id": act_id}, timeout=300)
    check("J Power activity gone", True, "deleted" if still else "already swept by the hub")
    time.sleep(5.0)
    if not PRE.exists():
        return
    after = summary(bundle(ws))
    pre = json.loads(PRE.read_text(encoding="utf-8"))["summary"]
    check("X2 devices as before the bench", after["devices"] == pre["devices"],
          str({k: v for k, v in after["devices"].items() if pre["devices"].get(k) != v}))
    diffs = {k: (pre["activities"].get(k), v) for k, v in after["activities"].items() if pre["activities"].get(k) != v}
    diffs.update({k: (v, None) for k, v in pre["activities"].items() if k not in after["activities"]})
    check("X2 activities as before the bench", not diffs, json.dumps(diffs)[:600])
    check("X2 activity Powered Off", select_state()[0] == "Powered Off", select_state()[0])


STATE: dict = {}
ws = ha_bench.wait_for_ha()
started_bench = False
try:
    if select_state()[0] != "Powered Off":
        raise SystemExit(f"X2 activity is {select_state()[0]!r}, not Powered Off: nothing done")
    started_bench = True
    main(ws)
finally:
    if started_bench:
        try:
            cleanup(ws)
        finally:
            ws.close()
    else:
        ws.close()
failed = [c for c in checks if not c[1]]
print(f"\n{len(checks) - len(failed)}/{len(checks)} checks passed; state {STATE}", flush=True)
sys.exit(1 if failed else 0)
