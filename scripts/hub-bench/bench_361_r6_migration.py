"""bench_361: R6-1 after the dev deploy, the store migration (X1S, read-only).

Wifi Commands redesign R6 (docs/internal/wifi-commands-redesign-plan.md,
"R6 bench plan"). Runs after dev is deployed over the 0.7.4 build that
bench_360 seeded. Makes no hub writes; the presses are REQ_ACTIVATE calls
and the upgrade preview is a hub read:

    1. the integration's log since the restart: no errors from it;
    2. "Bench Legacy" and the other X1S Wifi Devices read model 1 with
       upgrade_available and a local preview; Wifi Events read model 1,
       capacity 25, upgrade_available; the X2's devices are listed only;
    3. presses on "Bench Legacy" report as before the deploy (command 1
       short, command 11 its long record, command 2);
    4. command_config/upgrade_plan for "Bench Legacy" (fresh hub read):
       unused slots and long records with long press off removed,
       "Command 8" kept for its foreign favorite, the long press renamed
       in the sensor, the commands after the upgrade in hub order.

Usage:
    .venv-bench\\Scripts\\python.exe scripts\\hub-bench\\bench_361_r6_migration.py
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
X2_ENTRY = "01KKSY1K1T6YDQ2MHV29VFSG70"
KEY = SEED["device_key"]
DEV = int(SEED["device_id"])
REMOTE = SEED["remote"]
checks: list[tuple[str, bool, str]] = []


def check(label: str, ok: bool, detail: str = "") -> bool:
    checks.append((label, bool(ok), detail))
    print(f"  {'OK  ' if ok else 'FAIL'} {label}" + (f" - {detail}" if detail else ""), flush=True)
    return bool(ok)


def devices(ws: ha_bench.HaWs, entry: str) -> list[dict]:
    listing = ws.ok({"type": f"{DOMAIN}/command_devices/list", "entry_id": entry})
    return (listing.get("devices") if isinstance(listing, dict) else listing) or []


def press(ws: ha_bench.HaWs, command_id: int) -> list[dict]:
    ws.call({"type": f"{DOMAIN}/control_panel/state"})
    sub = ws.subscribe({"type": f"{DOMAIN}/wifi_presses/subscribe", "entry_id": ENTRY})
    status, body, _ = ha_bench.rest("/api/services/remote/send_command",
                                    {"entity_id": REMOTE, "command": command_id, "device": DEV})
    if status != 200:
        raise RuntimeError(f"send_command {command_id}: {status} {body}")
    ws.pump(6)
    return [
        {k: e.get(k) for k in ("command_index", "command_label", "press_type")}
        for e in ws.events(sub) if int(e.get("device_id") or -1) == DEV
    ]


ws = ha_bench.wait_for_ha()
result: dict = {}

# 1. the log since the restart
lines = ha_bench.log_since(0)
errors = ha_bench.errors_in(lines)
check("integration log since the restart has no errors", not errors, f"{len(errors)} error line(s)")
for line in errors[:8]:
    print("     " + line[:220], flush=True)

# 2. the migrated store
rows = devices(ws, ENTRY)
legacy = next((r for r in rows if r.get("device_key") == KEY), {})
check("Bench Legacy reads model 1", legacy.get("model") == 1, str(legacy.get("model")))
check("Bench Legacy offers the upgrade", legacy.get("upgrade_available") is True)
preview = legacy.get("upgrade_preview") or {}
check("Bench Legacy carries a local preview", bool(preview.get("commands")),
      f"{len(preview.get('commands') or [])} commands")
others = [(r.get("device_name"), r.get("model"), r.get("upgrade_available")) for r in rows if r.get("device_key") != KEY]
print(f"     other X1S Wifi Devices: {others}", flush=True)
check("other X1S Wifi Devices also read model 1 with the upgrade",
      all(m == 1 and up is True for _, m, up in others), str(others))
events = ws.ok({"type": f"{DOMAIN}/wifi_event/list", "entry_id": ENTRY})
check("Wifi Events read model 1, capacity 25, upgrade available",
      (events.get("model"), events.get("capacity"), events.get("upgrade_available")) == (1, 25, True),
      f"model={events.get('model')} capacity={events.get('capacity')} upgrade={events.get('upgrade_available')}")
check("Wifi Events unchanged", [e.get("name") for e in events.get("events") or []]
      == [e.get("name") for e in (SEED.get("events_before") or {}).get("events") or []])
x2 = devices(ws, X2_ENTRY)
result["x2_devices"] = [(r.get("device_name"), r.get("model"), r.get("upgrade_available")) for r in x2]
print(f"     X2 Wifi Devices (listed only): {result['x2_devices']}", flush=True)

# 3. presses on the 10-slot device, as before the deploy
presses = {}
for command_id in (1, 11, 2):
    presses[command_id] = press(ws, command_id)
    print(f"     press {command_id}: {presses[command_id]}", flush=True)
    time.sleep(1.5)
result["presses"] = presses
for command_id, expected in SEED["presses"].items():
    got = presses.get(int(command_id))
    check(f"press {command_id} reads as before the deploy",
          [(p["command_label"], p["press_type"]) for p in got or []]
          == [(p["command_label"], p["press_type"]) for p in expected], f"{got} vs {expected}")

# 4. the upgrade preview from the hub (read-only)
plan = ws.ok({"type": f"{DOMAIN}/command_config/upgrade_plan", "entry_id": ENTRY, "device_key": KEY}, timeout=300)
result["upgrade_plan"] = plan
removed = sorted(int(e["command_id"]) for e in plan.get("removed") or [])
kept = {int(e["command_id"]): e for e in plan.get("kept") or []}
print(f"     removed ids: {removed}", flush=True)
print(f"     kept: {[(i, e.get('name'), e.get('kind'), e.get('reasons')) for i, e in sorted(kept.items())]}", flush=True)
print(f"     sensor changes: {plan.get('sensor_changes')}", flush=True)
print(f"     commands after: {[(c.get('slot'), c.get('name'), c.get('hard_button'), c.get('button_leg')) for c in plan.get('commands') or []]}", flush=True)
check("removed: unused slots 6, 7, 9, 10 and long records 12..20",
      removed == [6, 7, 9, 10, 12, 13, 14, 15, 16, 17, 18, 19, 20], str(removed))
reasons = (kept.get(8) or {}).get("reasons") or []
check("Command 8 kept for its foreign favorite in activity 102",
      any(r.get("kind") == "favorite" and int(r.get("activity_id") or 0) == 102 for r in reasons), str(reasons))
names = {int(c["slot"]): c for c in plan.get("commands") or []}
twin = names.get(10) or {}
check("slot 1's long record becomes 'Bench Fav Long Press' on RED's long press",
      (twin.get("name"), twin.get("hard_button"), twin.get("button_leg")) == ("Bench Fav Long Press", "red", "long"),
      str(twin))
check("sensor change names the long press",
      any("Bench Fav Long Press" in str(c.get("after_state")) and "longpress" in str(c.get("after_state"))
          for c in plan.get("sensor_changes") or []), str(plan.get("sensor_changes")))
check("repeats become hold over HTTP", plan.get("repeats_become_hold") is True)

(OUT / "bench_361_migration.json").write_text(json.dumps(result, indent=1, default=str), encoding="utf-8")
ws.close()
failed = [c for c in checks if not c[1]]
print(f"\n{len(checks) - len(failed)}/{len(checks)} checks passed", flush=True)
sys.exit(1 if failed else 0)
