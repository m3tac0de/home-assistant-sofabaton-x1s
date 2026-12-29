"""bench_363: R6-3, a new Wifi Device on the one-record-per-command model
(X1S, through HA).

Wifi Commands redesign R6 (docs/internal/wifi-commands-redesign-plan.md,
"R6 bench plan"). Drives Home Assistant's WS/REST APIs only:

    1. create "Bench New Model" (starts on the new model, no commands) and
       save 7 commands: NM Short (favorite + GREEN short in 101), NM Long
       (GREEN long in 101), NM LongOnly (YELLOW long only in 101), NM Input
       (input for 102), NM On / NM Off (power), NM Spare; Sync (a create);
    2. the hub: records 1..7 only; 101 has the favorite, GREEN short 1 /
       long 2, YELLOW long 3 with an empty short leg; the device page has
       the same rows; 101 and 102 hold the device (power-on step), 102's
       input step selects input 1; the input list holds command 4; power
       configured (idle mode 1);
    3. presses: 1 short, 2 long, 3 long, 4 short (the press type comes from
       the placement);
    4. reorder to LongOnly first; Sync in place; the hub's order follows;
    5. a foreign favorite on NM Spare (activity 102, activity/sync); remove
       NM Long and NM Spare; Sync: NM Long's record is deleted and GREEN's
       long leg cleared, NM Spare's record stays with its reason in
       kept_records; a new command then skips the kept slot.

Leaves the device on the hub for the press chunk (R6-5).

Usage:
    .venv-bench\\Scripts\\python.exe scripts\\hub-bench\\bench_363_r6_new_device.py
"""

from __future__ import annotations

import copy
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
NAME = "Bench New Model"
GREEN, YELLOW = 0xBF, 0xC0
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


def rows(ws: ha_bench.HaWs) -> list[dict]:
    listing = ws.ok({"type": f"{DOMAIN}/command_devices/list", "entry_id": ENTRY})
    return (listing.get("devices") if isinstance(listing, dict) else listing) or []


def row_of(ws: ha_bench.HaWs, key: str) -> dict:
    return next(r for r in rows(ws) if r.get("device_key") == key)


def command(name: str, **fields) -> dict:
    base = {"name": name, "action": {"action": "perform-action"}, "add_as_favorite": False, "activities": [],
            "hard_button": "", "button_leg": "short", "input_activity_id": ""}
    base.update(fields)
    return base


def save(ws: ha_bench.HaWs, key: str, commands: list[dict], power: tuple[int, int] | None = None) -> dict:
    payload = {"type": f"{DOMAIN}/command_config/set_model", "entry_id": ENTRY, "device_key": key, "commands": commands}
    if power:
        payload["power_on_command_id"], payload["power_off_command_id"] = power
    return ws.ok(payload)


def sync(ws: ha_bench.HaWs, key: str, tag: str) -> dict:
    started = time.time()
    result = ok_when_free(ws, {"type": f"{DOMAIN}/command_sync/run", "entry_id": ENTRY, "device_key": key}) or {}
    progress = ws.ok({"type": f"{DOMAIN}/command_sync/progress", "entry_id": ENTRY, "device_key": key}) or {}
    inner = progress.get("progress") or progress
    check(f"{tag}: sync finished", str(inner.get("status")) == "success",
          f"{inner.get('phase')} {inner.get('message')} in {round(time.time() - started, 1)} s")
    return {"result": result, "progress": inner}


def bundle(ws: ha_bench.HaWs, dev: int) -> dict:
    ok_when_free(ws, {"type": f"{DOMAIN}/persistent_cache/refresh", "entry_id": ENTRY, "kind": "device", "target_id": dev},
                 timeout=240)
    for act in (101, 102):
        ok_when_free(ws, {"type": f"{DOMAIN}/persistent_cache/refresh", "entry_id": ENTRY, "kind": "activity",
                          "target_id": act}, timeout=240)
    return ws.ok({"type": f"{DOMAIN}/cache/structural_bundle", "entry_id": ENTRY})["bundle"]


def device_entry(b: dict, dev: int) -> dict:
    return next(d for d in b.get("devices") or [] if int(d["device"]["device_id"]) == dev)


def activity(b: dict, act_id: int) -> dict:
    return next(a for a in b.get("activities") or [] if int((a.get("device") or {}).get("device_id") or 0) == act_id)


def order_of(entry: dict) -> list[int]:
    ids = [int(c.get("command_id")) for c in entry.get("commands") or []]
    body = bytes.fromhex(str((entry.get("key_sort") or {}).get("msg_hex") or "").replace(" ", ""))
    pairs = [(body[i], body[i + 1]) for i in range(0, len(body) - 1, 2)]
    positioned = [c for c, p in sorted(pairs, key=lambda cp: cp[1]) if c in ids and 1 <= p <= 0xFE]
    return positioned + sorted(set(ids) - set(positioned))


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


def macro_steps(act: dict, button_id: int) -> list[tuple]:
    macro = next((m for m in act.get("macros") or [] if int(m.get("button_id") or 0) == button_id), {})
    return [(int(s.get("device_id") or 0), int(s.get("command_id") or 0), int(s.get("duration") or 0))
            for s in macro.get("steps") or []]


ws = ha_bench.wait_for_ha()
result: dict = {}
for row in rows(ws):
    if row.get("device_name") == NAME:
        print(f"removing a leftover {NAME} ({row.get('device_key')})", flush=True)
        ok_when_free(ws, {"type": f"{DOMAIN}/command_device/delete", "entry_id": ENTRY, "device_key": row["device_key"]})

# 1. create and save
created = ws.ok({"type": f"{DOMAIN}/command_device/create", "entry_id": ENTRY, "device_name": NAME})
key = str(created.get("device_key") or "")
result["device_key"] = key
check("new device starts on the new model with no commands",
      created.get("model") == 2 and not created.get("wifi_commands") and created.get("upgrade_available") is False,
      f"model={created.get('model')} commands={len(created.get('wifi_commands') or [])}")
initial = [
    command("NM Short", add_as_favorite=True, activities=["101"], hard_button="green"),
    command("NM Long", activities=["101"], hard_button="green", button_leg="long"),
    command("NM LongOnly", activities=["101"], hard_button="yellow", button_leg="long"),
    command("NM Input", input_activity_id="102"),
    command("NM On"),
    command("NM Off"),
    command("NM Spare"),
]
saved = save(ws, key, initial)
slots = [(c.get("slot"), c.get("name")) for c in saved.get("wifi_commands") or []]
check("slots 0..6 handed out in display order", [s for s, _ in slots] == list(range(7)), str(slots))
saved = save(ws, key, saved["wifi_commands"], power=(5, 6))
wifi = saved.get("wifi") or {}
check("power on/off saved as commands 5 / 6",
      (wifi.get("power_on_command_id"), wifi.get("power_off_command_id")) == (5, 6))
created_sync = sync(ws, key, "create")
dev = row_of(ws, key).get("deployed_device_id")
result["device_id"] = dev
if not check("deployed on the hub", isinstance(dev, int), str(dev)):
    sys.exit(1)

# 2. the hub
b = bundle(ws, dev)
entry = device_entry(b, dev)
recs = {int(c["command_id"]): str(c.get("name") or "") for c in entry.get("commands") or []}
print(f"     records {recs}", flush=True)
check("hub: records 1..7 only, under their names",
      recs == {1: "NM Short", 2: "NM Long", 3: "NM LongOnly", 4: "NM Input", 5: "NM On", 6: "NM Off", 7: "NM Spare"},
      str(recs))
a101 = activity(b, 101)
binds = {int(x["button_id"]): x for x in a101.get("button_bindings") or []}
green, yellow = binds.get(GREEN) or {}, binds.get(YELLOW) or {}
print(f"     101 GREEN {green}; YELLOW {yellow}", flush=True)
check("hub: 101 favorite on NM Short", (dev, 1) in [(f.get("device_id"), f.get("command_id"))
                                                   for f in a101.get("favorite_slots") or []])
check("hub: GREEN short NM Short, long NM Long",
      (green.get("device_id"), green.get("command_id"), green.get("long_press_device_id"),
       green.get("long_press_command_id")) == (dev, 1, dev, 2), str(green))
check("hub: YELLOW long NM LongOnly with an empty short leg",
      yellow.get("long_press_device_id") == dev and yellow.get("long_press_command_id") == 3
      and not yellow.get("command_id"), str(yellow))
page = {int(x["button_id"]): (x.get("command_id"), x.get("long_press_command_id")) for x in entry.get("button_bindings") or []}
print(f"     device page {page}", flush=True)
check("hub: device page GREEN 1/2", page.get(GREEN) == (1, 2), str(page.get(GREEN)))
check("hub: device page YELLOW long 3", (page.get(YELLOW) or (None, None))[1] == 3, str(page.get(YELLOW)))
on101, on102 = macro_steps(a101, 198), macro_steps(activity(b, 102), 198)
check("hub: 101 holds the device (power-on step)", any(d == dev and c == 0xC6 for d, c, _ in on101), str(on101))
check("hub: 102 holds the device, its input step selects input 1",
      any(d == dev and c == 0xC6 for d, c, _ in on102) and any(d == dev and c == 0xC5 and n == 1 for d, c, n in on102),
      str([s for s in on102 if s[0] == dev]))
inputs = [int(e.get("command_id") or 0) for e in (entry.get("input_record") or {}).get("entries") or []]
check("hub: the input list holds NM Input", 4 in inputs, str(inputs))
check("hub: power configured (idle mode 1)", entry["device"].get("idle_behavior") == 1,
      str(entry["device"].get("idle_behavior")))

# 3. presses
presses = {cid: press(ws, dev, cid) for cid in (1, 2, 3, 4)}
result["presses"] = presses
for cid, got in presses.items():
    print(f"     press {cid}: {got}", flush=True)
check("press 1: NM Short, short", any(p[1:] == ("NM Short", "short") for p in presses[1]), str(presses[1]))
check("press 2: NM Long, long", any(p[1:] == ("NM Long", "long") for p in presses[2]), str(presses[2]))
check("press 3: NM LongOnly, long", any(p[1:] == ("NM LongOnly", "long") for p in presses[3]), str(presses[3]))
check("press 4: NM Input, short", any(p[1:] == ("NM Input", "short") for p in presses[4]), str(presses[4]))

# 4. reorder
current = row_of(ws, key).get("wifi_commands") or []
by_name = {c["name"]: c for c in current}
reordered = [by_name[n] for n in ("NM LongOnly", "NM Short", "NM Long", "NM Input", "NM On", "NM Off", "NM Spare")]
save(ws, key, reordered, power=(5, 6))
moved = sync(ws, key, "reorder")
check("reorder synced in place", "in place" in str(moved["progress"].get("message") or "").lower(),
      str(moved["progress"].get("message")))
order = order_of(device_entry(bundle(ws, dev), dev))
check("hub order follows: 3, 1, 2, 4, 5, 6, 7", order == [3, 1, 2, 4, 5, 6, 7], str(order))

# 5. removals: plain (NM Long) and with a foreign reference (NM Spare)
b = bundle(ws, dev)
edited = copy.deepcopy(b)
a102 = activity(edited, 102)
top = max([int(r.get("button_id") or 0) for r in list(a102.get("favorite_slots") or []) + list(a102.get("macros") or [])
           if int(r.get("button_id") or 0) not in (198, 199)] or [0])
a102.setdefault("favorite_slots", []).append({"button_id": top + 1, "device_id": dev, "command_id": 7, "name": "NM Spare"})
ok_when_free(ws, {"type": f"{DOMAIN}/activity/sync", "entry_id": ENTRY, "activity_id": 102, "baseline": b, "edited": edited})
time.sleep(3.0)
while (ws.ok({"type": f"{DOMAIN}/backup/state", "entry_id": ENTRY}) or {}).get("active_operation"):
    time.sleep(2.0)
favs = [(f.get("device_id"), f.get("command_id")) for f in activity(bundle(ws, dev), 102).get("favorite_slots") or []]
check("foreign favorite on NM Spare in 102", (dev, 7) in favs, str(favs))
current = row_of(ws, key).get("wifi_commands") or []
remaining = [c for c in current if c["name"] not in ("NM Long", "NM Spare")]
save(ws, key, remaining, power=(5, 6))
removed = sync(ws, key, "remove two")
kept = (removed["result"] or {}).get("kept_records") or []
result["kept_records"] = kept
print(f"     kept_records {kept}", flush=True)
check("NM Spare reported kept, for its favorite in 102",
      any(int(k.get("command_id") or 0) == 7 and any(r.get("kind") == "favorite" and int(r.get("activity_id") or 0) == 102
                                                      for r in k.get("reasons") or []) for k in kept), str(kept))
b = bundle(ws, dev)
recs = {int(c["command_id"]): str(c.get("name") or "") for c in device_entry(b, dev).get("commands") or []}
print(f"     records {recs}", flush=True)
check("hub: NM Long's record deleted, NM Spare's kept", 2 not in recs and recs.get(7) == "NM Spare", str(recs))
green = {int(x["button_id"]): x for x in activity(b, 101).get("button_bindings") or []}.get(GREEN) or {}
check("hub: GREEN keeps NM Short, its long leg cleared",
      green.get("command_id") == 1 and not green.get("long_press_command_id"), str(green))
check("hub: the foreign favorite on NM Spare stays",
      (dev, 7) in [(f.get("device_id"), f.get("command_id")) for f in activity(b, 102).get("favorite_slots") or []])
added = save(ws, key, (row_of(ws, key).get("wifi_commands") or []) + [command("NM Later")], power=(5, 6))
later = next((c for c in added.get("wifi_commands") or [] if c["name"] == "NM Later"), {})
check("a new command skips the kept slot 6 (takes slot 1, freed by NM Long)", later.get("slot") == 1, str(later.get("slot")))
sync(ws, key, "add after removal")
recs = {int(c["command_id"]): str(c.get("name") or "") for c in device_entry(bundle(ws, dev), dev).get("commands") or []}
check("hub: NM Later at id 2, NM Spare still at 7", recs.get(2) == "NM Later" and recs.get(7) == "NM Spare", str(recs))

(OUT / "bench_363_new_device.json").write_text(json.dumps(result, indent=1, default=str), encoding="utf-8")
ws.close()
failed = [c for c in checks if not c[1]]
print(f"\n{len(checks) - len(failed)}/{len(checks)} checks passed", flush=True)
sys.exit(1 if failed else 0)
