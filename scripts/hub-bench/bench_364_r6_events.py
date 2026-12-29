"""bench_364: R6-4, the Wifi Events upgrade and events past 25 (X1S, through HA).

Wifi Commands redesign R6 (docs/internal/wifi-commands-redesign-plan.md,
"R6 bench plan"). Drives Home Assistant's WS/REST APIs only:

    1. pre-state: the events record (model 1, 25 slots), the events
       device's records (the events + placeholders) and every reference to
       it in the activities;
    2. upgrade_plan for haevents (placeholders removed, events kept) and the
       upgrade with its fingerprint; its sync runs in-band;
    3. after: model 2, capacity 100, nothing pending, slot_count 25; the
       hub's events device keeps its id and holds only the events; the
       references are unchanged; an event press arrives as before;
    4. 26 bench events: the store hands out the free slots 1..26 (ids
       2..27); slot_count turns 0 once an event sits above id 25; Sync
       writes them; presses on ids 26 and 27 arrive under their names;
    5. cleanup: the bench events deleted and synced; the hub holds the
       original events again; slot_count back to 25.

Usage:
    .venv-bench\\Scripts\\python.exe scripts\\hub-bench\\bench_364_r6_events.py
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
REMOTE = SEED["remote"]
BENCH = "Bench Ev "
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


def state(ws: ha_bench.HaWs) -> dict:
    return ws.ok({"type": f"{DOMAIN}/wifi_event/list", "entry_id": ENTRY})


def events_view(ws: ha_bench.HaWs, dev: int) -> tuple[dict[int, str], list[tuple]]:
    ok_when_free(ws, {"type": f"{DOMAIN}/persistent_cache/refresh", "entry_id": ENTRY, "kind": "device", "target_id": dev},
                 timeout=240)
    b = ws.ok({"type": f"{DOMAIN}/cache/structural_bundle", "entry_id": ENTRY})["bundle"]
    entry = next((d for d in b["devices"] if int(d["device"]["device_id"]) == dev), {})
    records = {int(c["command_id"]): str(c.get("name") or "") for c in entry.get("commands") or []}
    refs = []
    for a in b["activities"]:
        aid = int(a["device"]["device_id"])
        refs += [("fav", aid, f.get("command_id")) for f in a.get("favorite_slots") or [] if f.get("device_id") == dev]
        refs += [("bind", aid, x.get("button_id"), x.get("command_id") if x.get("device_id") == dev else None,
                  x.get("long_press_command_id") if x.get("long_press_device_id") == dev else None)
                 for x in a.get("button_bindings") or [] if dev in (x.get("device_id"), x.get("long_press_device_id"))]
        refs += [("step", aid, m.get("button_id"), s.get("command_id"))
                 for m in a.get("macros") or [] for s in m.get("steps") or [] if s.get("device_id") == dev]
    return records, sorted(refs, key=str)


def press(ws: ha_bench.HaWs, dev: int, command_id: int) -> list[tuple]:
    ws.call({"type": f"{DOMAIN}/control_panel/state"})
    sub = ws.subscribe({"type": f"{DOMAIN}/wifi_presses/subscribe", "entry_id": ENTRY})
    status, body, _ = ha_bench.rest("/api/services/remote/send_command",
                                    {"entity_id": REMOTE, "command": command_id, "device": dev})
    if status != 200:
        raise RuntimeError(f"send_command {command_id}: {status} {body}")
    ws.pump(6)
    return [(e.get("device_name"), e.get("command_label"), e.get("press_type"))
            for e in ws.events(sub) if int(e.get("device_id") or -1) == dev]


ws = ha_bench.wait_for_ha()
result: dict = {}

# 1. pre-state
pre = state(ws)
dev = int(pre["device_id"])
original = [(e["slot_index"], e["name"]) for e in pre.get("events") or [] if not str(e["name"]).startswith(BENCH)]
check("before: 25-slot record with the upgrade offered",
      (pre.get("model"), pre.get("capacity"), pre.get("upgrade_available")) == (1, 25, True))
records0, refs0 = events_view(ws, dev)
result.update({"device_id": dev, "records_before": records0, "refs_before": refs0, "events_before": original})
print(f"     events {original}; {len(records0)} records; refs {refs0}", flush=True)

# 2. the upgrade
plan = ws.ok({"type": f"{DOMAIN}/command_config/upgrade_plan", "entry_id": ENTRY, "device_key": "haevents"}, timeout=300)
removed = sorted(int(e["command_id"]) for e in plan.get("removed") or [])
kept = sorted(int(e["command_id"]) for e in plan.get("kept") or [])
event_ids = sorted(s + 1 for s, _ in original)
check("preview: removes the placeholders, keeps the events",
      kept == event_ids and removed == sorted(set(records0) - set(event_ids)), f"removed {removed} kept {kept}")
check("preview: an events preview with capacity 100", plan.get("kind") == "events" and plan.get("capacity") == 100,
      f"kind={plan.get('kind')} capacity={plan.get('capacity')}")
started = time.time()
upgraded = ok_when_free(ws, {"type": f"{DOMAIN}/command_config/upgrade", "entry_id": ENTRY, "device_key": "haevents",
                             "source_fingerprint": plan["source_fingerprint"]}, timeout=900)
sync = (upgraded or {}).get("sync") or {}
check("upgrade applied, its sync succeeded", (upgraded or {}).get("upgraded") is True and sync.get("status") == "success",
      f"{sync.get('status')} {sync.get('error_code') or ''} in {round(time.time() - started, 1)} s")

# 3. after the upgrade
after = state(ws)
check("after: model 2, capacity 100, no upgrade, nothing pending",
      (after.get("model"), after.get("capacity"), after.get("upgrade_available"), after.get("record_needs_sync"))
      == (2, 100, False, False),
      f"{after.get('model')} {after.get('capacity')} {after.get('upgrade_available')} {after.get('record_needs_sync')}")
check("after: slot_count 25 while every event sits at id 25 or below", after.get("slot_count") == 25,
      str(after.get("slot_count")))
check("after: same events device", after.get("device_id") == dev, str(after.get("device_id")))
records1, refs1 = events_view(ws, dev)
check("hub: only the events' records remain", sorted(records1) == event_ids, str(records1))
check("hub: references unchanged", refs1 == refs0, f"{refs1} vs {refs0}")
first_id = event_ids[0]
got = press(ws, dev, first_id)
check(f"press {first_id}: arrives as {records1.get(first_id)!r}",
      any(p[1] == records1.get(first_id) and p[2] == "short" for p in got), str(got))

# 4. events past 25
created = []
for n in range(1, 27):
    row = ws.ok({"type": f"{DOMAIN}/wifi_event/create", "entry_id": ENTRY, "name": f"{BENCH}{n:02d}"}, timeout=300)
    created.append(row.get("event") or {})
slots = [int(e.get("slot_index", -1)) for e in created]
check("bench events take the free slots 1..26", slots == list(range(1, 27)), str(slots))
check("slot_count turns 0 once an event sits above id 25", state(ws).get("slot_count") == 0, str(state(ws).get("slot_count")))
started = time.time()
synced = ok_when_free(ws, {"type": f"{DOMAIN}/wifi_event/sync", "entry_id": ENTRY}, timeout=1200)
check("events sync succeeded", not (synced or {}).get("record_needs_sync"),
      f"in {round(time.time() - started, 1)} s, needs_sync={synced.get('record_needs_sync')}")
check("slot_count stays 0 after the sync", synced.get("slot_count") == 0, str(synced.get("slot_count")))
records2, _ = events_view(ws, dev)
check("hub: records 1..27", sorted(records2) == sorted(set(event_ids) | set(range(2, 28))), str(sorted(records2)))
for cid in (26, 27):
    got = press(ws, dev, cid)
    check(f"press {cid}: arrives as {records2.get(cid)!r}", any(p[1] == records2.get(cid) for p in got), str(got))
result["records_with_bench"] = records2

# 5. cleanup
for event in sorted(created, key=lambda e: -int(e.get("slot_index") or 0)):
    ok_when_free(ws, {"type": f"{DOMAIN}/wifi_event/delete", "entry_id": ENTRY, "slot_index": int(event["slot_index"])},
                 timeout=300)
synced = ok_when_free(ws, {"type": f"{DOMAIN}/wifi_event/sync", "entry_id": ENTRY}, timeout=1200)
final = state(ws)
check("cleanup: the original events remain",
      [(e["slot_index"], e["name"]) for e in final.get("events") or []] == original, str(final.get("events")))
check("cleanup: slot_count back to 25", final.get("slot_count") == 25, str(final.get("slot_count")))
records3, refs3 = events_view(ws, dev)
check("cleanup: hub holds the events' records only", sorted(records3) == event_ids, str(sorted(records3)))
check("cleanup: references unchanged", refs3 == refs0, str(refs3))

(OUT / "bench_364_events.json").write_text(json.dumps(result, indent=1, default=str), encoding="utf-8")
ws.close()
failed = [c for c in checks if not c[1]]
print(f"\n{len(checks) - len(failed)}/{len(checks)} checks passed", flush=True)
sys.exit(1 if failed else 0)
