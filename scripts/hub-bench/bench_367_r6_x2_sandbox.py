"""bench_367: R6-7, the new model on the X2 over MQTT, sandbox only.

Wifi Commands redesign R6 (docs/internal/wifi-commands-redesign-plan.md,
"R6 bench plan"). The X2 is Marcel's daily hub: this bench creates only
`J `-prefixed items, uses only those and removes them afterwards.

    setup   pre-state snapshot (out/bench_367_x2_pre.json); activity "J R6";
            Wifi Device "J R6 Model" over MQTT on the new model: J Short
            (favorite + GREEN short in J R6), J Long (GREEN long), J LongOnly
            (YELLOW long only), J Blue (BLUE short); Sync; read-back (the X2
            device page gets no long presses); REQ_ACTIVATE presses arrive
            over MQTT with the placement's press type.
    cleanup delete the Wifi Device and the activity (if the hub did not
            already sweep it); compare the real devices and activities with
            the pre-state snapshot.

Usage:
    .venv-bench\\Scripts\\python.exe scripts\\hub-bench\\bench_367_r6_x2_sandbox.py setup|cleanup
"""

from __future__ import annotations

import json
import sys
import time
from pathlib import Path

import ha_bench

DOMAIN = "sofabaton_x1s"
ENTRY = "01KKSY1K1T6YDQ2MHV29VFSG70"  # X2
REMOTE = "remote.x2_hub_remote"
ACT_NAME = "J R6"
DEV_NAME = "J R6 Model"
GREEN, YELLOW, BLUE = 0xBF, 0xC0, 0xC1
OUT = Path(__file__).resolve().parent / "out"
PRE = OUT / "bench_367_x2_pre.json"
STATE = OUT / "bench_367_x2_state.json"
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
    """The real configuration, for the before/after compare."""

    def acts():
        out = {}
        for a in b.get("activities") or []:
            aid = int(a["device"]["device_id"])
            out[str(aid)] = {
                "name": a["device"].get("name"),
                "favorites": sorted([f.get("device_id"), f.get("command_id")] for f in a.get("favorite_slots") or []),
                "bindings": sorted([x.get("button_id"), x.get("device_id"), x.get("command_id"),
                                    x.get("long_press_device_id"), x.get("long_press_command_id")]
                                   for x in a.get("button_bindings") or []),
                "macros": sorted([m.get("button_id"), m.get("name"),
                                  [[s.get("device_id"), s.get("command_id")] for s in m.get("steps") or []]]
                                 for m in a.get("macros") or []),
            }
        return out

    return {
        "devices": {str(d["device"]["device_id"]): [d["device"].get("name"), d["device"].get("brand"),
                                                     len(d.get("commands") or [])]
                    for d in b.get("devices") or []},
        "activities": acts(),
    }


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


def command(name: str, act: int, **fields) -> dict:
    base = {"name": name, "action": {"action": "perform-action"}, "add_as_favorite": False, "activities": [str(act)],
            "hard_button": "", "button_leg": "short", "input_activity_id": ""}
    base.update(fields)
    return base


def setup(ws: ha_bench.HaWs) -> None:
    if any(r.get("device_name") == DEV_NAME for r in rows(ws)):
        raise SystemExit(f"{DEV_NAME} already exists: run cleanup first")
    b0 = bundle(ws)
    if any(str(a["device"].get("name")) == ACT_NAME for a in b0.get("activities") or []):
        raise SystemExit(f"activity {ACT_NAME} already exists: run cleanup first")
    PRE.write_text(json.dumps({"summary": summary(b0)}, indent=1), encoding="utf-8")
    acts0 = {int(a["device"]["device_id"]) for a in b0.get("activities") or []}

    ok_when_free(ws, {"type": f"{DOMAIN}/activity/create", "entry_id": ENTRY, "name": ACT_NAME}, timeout=300)
    b1 = bundle(ws)
    new_acts = [int(a["device"]["device_id"]) for a in b1.get("activities") or []
                if int(a["device"]["device_id"]) not in acts0 and a["device"].get("name") == ACT_NAME]
    if not check("sandbox activity J R6 created", len(new_acts) == 1, str(new_acts)):
        raise SystemExit(1)
    act = new_acts[0]

    created = ws.ok({"type": f"{DOMAIN}/command_device/create", "entry_id": ENTRY, "device_name": DEV_NAME,
                     "transport": "mqtt"})
    key = str(created.get("device_key") or "")
    STATE.write_text(json.dumps({"device_key": key, "activity_id": act}), encoding="utf-8")
    check("J R6 Model on the new model, MQTT requested",
          created.get("model") == 2 and created.get("requested_transport") == "mqtt",
          f"model={created.get('model')} transport={created.get('requested_transport')}")
    ws.ok({"type": f"{DOMAIN}/command_config/set_model", "entry_id": ENTRY, "device_key": key, "commands": [
        command("J Short", act, add_as_favorite=True, hard_button="green"),
        command("J Long", act, hard_button="green", button_leg="long"),
        command("J LongOnly", act, hard_button="yellow", button_leg="long"),
        command("J Blue", act, hard_button="blue"),
    ]})
    started = time.time()
    result = ok_when_free(ws, {"type": f"{DOMAIN}/command_sync/run", "entry_id": ENTRY, "device_key": key}) or {}
    progress = ws.ok({"type": f"{DOMAIN}/command_sync/progress", "entry_id": ENTRY, "device_key": key}) or {}
    inner = progress.get("progress") or progress
    check("create over MQTT: sync finished", str(inner.get("status")) == "success",
          f"{inner.get('message')} in {round(time.time() - started, 1)} s; kept={result.get('kept_records')}")
    row = next(r for r in rows(ws) if r.get("device_key") == key)
    dev = row.get("deployed_device_id")
    check("deployed over MQTT", isinstance(dev, int) and row.get("deployed_transport") == "mqtt",
          f"dev={dev} transport={row.get('deployed_transport')}")
    STATE.write_text(json.dumps({"device_key": key, "activity_id": act, "device_id": dev}), encoding="utf-8")
    if not isinstance(dev, int):
        raise SystemExit(1)

    ok_when_free(ws, {"type": f"{DOMAIN}/persistent_cache/refresh", "entry_id": ENTRY, "kind": "device",
                      "target_id": dev}, timeout=300)
    ok_when_free(ws, {"type": f"{DOMAIN}/persistent_cache/refresh", "entry_id": ENTRY, "kind": "activity",
                      "target_id": act}, timeout=300)
    b = bundle(ws)
    entry = next(d for d in b["devices"] if int(d["device"]["device_id"]) == dev)
    recs = {int(c["command_id"]): str(c.get("name") or "") for c in entry.get("commands") or []}
    check("hub: records 1..4 only", recs == {1: "J Short", 2: "J Long", 3: "J LongOnly", 4: "J Blue"}, str(recs))
    a = next(x for x in b["activities"] if int(x["device"]["device_id"]) == act)
    binds = {int(x["button_id"]): x for x in a.get("button_bindings") or []}
    g, y, bl = binds.get(GREEN) or {}, binds.get(YELLOW) or {}, binds.get(BLUE) or {}
    print(f"     J R6 GREEN {g}\n     J R6 YELLOW {y}\n     J R6 BLUE {bl}", flush=True)
    check("hub: GREEN short 1, long 2", (g.get("command_id"), g.get("long_press_command_id")) == (1, 2), str(g))
    check("hub: YELLOW long 3, empty short leg", y.get("long_press_command_id") == 3 and not y.get("command_id"), str(y))
    check("hub: BLUE 4", bl.get("command_id") == 4, str(bl))
    check("hub: favorite on J Short", (dev, 1) in [(f.get("device_id"), f.get("command_id")) for f in a.get("favorite_slots") or []])
    page = {int(x["button_id"]): (x.get("command_id"), x.get("long_press_command_id")) for x in entry.get("button_bindings") or []}
    print(f"     device page {page}", flush=True)
    check("hub: X2 device page has no long presses (GREEN 1 only, no YELLOW row)",
          page.get(GREEN) == (1, None) and YELLOW not in page, str(page))

    for cid, expected in ((1, ("J Short", "short")), (2, ("J Long", "long")), (3, ("J LongOnly", "long")),
                          (4, ("J Blue", "short"))):
        got = press(ws, dev, cid)
        check(f"press {cid}: {expected[0]}, {expected[1]} (MQTT)", any(p[1:] == expected for p in got), str(got))


def cleanup(ws: ha_bench.HaWs) -> None:
    state = json.loads(STATE.read_text(encoding="utf-8")) if STATE.exists() else {}
    key = state.get("device_key")
    act = state.get("activity_id")
    for row in rows(ws):
        if row.get("device_name") == DEV_NAME:
            ok_when_free(ws, {"type": f"{DOMAIN}/command_device/delete", "entry_id": ENTRY, "device_key": row["device_key"]})
            check("J R6 Model deleted", True, str(row.get("device_key")))
    time.sleep(5.0)
    b = bundle(ws)
    still = [int(a["device"]["device_id"]) for a in b.get("activities") or [] if a["device"].get("name") == ACT_NAME]
    for act_id in still:
        ok_when_free(ws, {"type": f"{DOMAIN}/activity/delete", "entry_id": ENTRY, "activity_id": act_id}, timeout=300)
    check("J R6 activity gone", True, "deleted" if still else "already swept by the hub")
    time.sleep(5.0)
    after = summary(bundle(ws))
    pre = json.loads(PRE.read_text(encoding="utf-8"))["summary"]
    check("X2 devices as before the bench", after["devices"] == pre["devices"],
          str({k: v for k, v in after["devices"].items() if pre["devices"].get(k) != v}))
    diffs = {k: (pre["activities"].get(k), v) for k, v in after["activities"].items() if pre["activities"].get(k) != v}
    diffs.update({k: (v, None) for k, v in pre["activities"].items() if k not in after["activities"]})
    check("X2 activities as before the bench", not diffs, json.dumps(diffs)[:600])
    print(f"     state was {state}; key {key} act {act}", flush=True)


ws = ha_bench.wait_for_ha()
try:
    {"setup": setup, "cleanup": cleanup}[sys.argv[1] if len(sys.argv) > 1 else "setup"](ws)
finally:
    ws.close()
failed = [c for c in checks if not c[1]]
print(f"\n{len(checks) - len(failed)}/{len(checks)} checks passed", flush=True)
sys.exit(1 if failed else 0)
