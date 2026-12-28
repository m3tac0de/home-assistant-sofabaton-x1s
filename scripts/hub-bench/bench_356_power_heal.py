"""bench_356: a Wifi Device left without a power key is healed by its next sync.

0.7.5 plan 3.1 (the power enable fix and its heal). The fix writes idle
mode 1 when power commands are set in place; a device that got its power
commands BEFORE the fix still has idle mode 4 ("no power key") with its
power rows on the hub, and the hub ignores them. The heal: the baseline
flags "power set, idle mode 0/4", so the next in-place sync rewrites the
power rows and the step switches power on.

    1. create a device with ids 1-3, no power;
    2. plan A (production planner): power-on 1 / power-off 3 and a favorite
       on 2 in an activity, run with the enable write held back (the
       pre-fix step), so the hub keeps idle mode 4;
    3. activity off / on / off: expect NO power callbacks (the broken state);
    4. plan B from a fresh baseline with only a rename of command 2: the
       baseline must flag power_not_enabled and the plan must rewrite the
       power rows; run it with the real step;
    5. activity off / on / off: expect power-on 1 and power-off 3.

Cleanup deletes the device; the activity's members are checked.

Usage (the hub's HA entry disabled first):
    .venv-py313\\Scripts\\python.exe scripts\\hub-bench\\bench_356_power_heal.py <x1s>
"""

from __future__ import annotations

import sys
import time
from dataclasses import replace

from bench_common import connect, save_json, setup_logging
from bench_wifi_listener import BenchWifiListener

from x1slib.commands import hub_command_label
from x1slib.protocol_const import ButtonName
from x1slib.wifi_inplace_plan import (
    ManagedWifiSnapshot,
    WifiActivityRefs,
    WifiCommandSlot,
    baseline_snapshot_from_bundle,
    build_wifi_inplace_plan,
)

HOSTS = {"x1s": ("192.168.2.151", "X1S")}
HUB = sys.argv[1].lower() if len(sys.argv) > 1 else ""
if HUB not in HOSTS:
    raise SystemExit("usage: bench_356_power_heal.py x1s")
HOST, HUB_VERSION = HOSTS[HUB]
ACT = 101

log_path = setup_logging(f"bench356-{HUB}")
print(f"logging to {log_path}", flush=True)
checks: list[tuple[str, bool, str]] = []
artifacts: dict = {"hub": HUB}


def check(label: str, ok: bool, detail: str = "") -> bool:
    checks.append((label, bool(ok), detail))
    print(f"  {'OK  ' if ok else 'FAIL'} {label}" + (f" - {detail}" if detail else ""), flush=True)
    return bool(ok)


def project(label: str) -> str:
    try:
        return hub_command_label(label, HUB_VERSION)
    except ValueError:
        return str(label or "").strip()


def device_ids(proxy) -> set[int]:
    proxy._refresh_catalog("devices", timeout=15.0)
    time.sleep(0.6)
    return {int(d) for d in proxy.state.entities("device")}


def baseline(proxy, dev: int):
    device_entry = proxy.backup_device(dev, include_blobs=False)
    proxy._refresh_catalog("activities", timeout=5.0)
    acts = [proxy.backup_activity(a, refresh_catalog=False) for a in sorted(int(x) for x in proxy.state.entities("activity"))]
    return device_entry, [a for a in acts if isinstance(a, dict)]


def activity_cycle(proxy, listener, tag: str) -> tuple[list[str], list[str]]:
    proxy.send_command(ACT, ButtonName.POWER_OFF)
    time.sleep(10.0)
    listener.clear()
    proxy.send_command(ACT, ButtonName.POWER_ON)
    time.sleep(20.0)
    on_paths = [h["path"] for h in listener.snapshot()]
    listener.clear()
    proxy.send_command(ACT, ButtonName.POWER_OFF)
    time.sleep(15.0)
    off_paths = [h["path"] for h in listener.snapshot()]
    artifacts[f"{tag}_on"], artifacts[f"{tag}_off"] = on_paths, off_paths
    return on_paths, off_paths


listener = BenchWifiListener(8060, mode="ok").start()
proxy = connect(HOST, HUB_VERSION)
dev: int | None = None
devs_before: set[int] = set()
members_before: list[int] = []
try:
    devs_before = device_ids(proxy)
    act_entry = proxy.backup_activity(ACT)
    members_before = sorted(int(m) for m in (act_entry or {}).get("referenced_source_device_ids") or [])
    action_id = proxy._stable_hub_action_id()

    result = proxy.create_wifi_device(
        device_name="Bench Heal",
        commands=[{"display_name": f"H{i + 1}", "press_type": "short", "command_index": i} for i in range(3)],
        request_port=8060, brand_name="m3-benchwifi-heal00000001", send_remote_sync=False,
    )
    dev = int(result["device_id"]) & 0xFF if result else None
    if not check("create with ids 1-3, no power", dev is not None, str(result)):
        raise SystemExit("create failed")

    def path(index: int) -> str:
        return f"/launch/{action_id}/{dev}/{index}/short"

    # Plan A with the pre-fix step: power rows without the enable write.
    device_entry, act_entries = baseline(proxy, dev)
    base = baseline_snapshot_from_bundle(device_entry, act_entries)
    slots = {cid: WifiCommandSlot(cid, base.slots[cid].label) for cid in base.slots}
    desired = replace(base, power_on_command_id=1, power_off_command_id=3, power_row_missing=False,
                      activities={ACT: WifiActivityRefs(activity_id=ACT, favorites={2: 0})}, slots=slots)
    plan = build_wifi_inplace_plan(base, desired, deployed=None, label_key=project)
    original = proxy._wifi_power_needs_enable
    proxy._wifi_power_needs_enable = lambda dev_lo: False
    try:
        run = proxy.run_wifi_inplace_plan(plan)
    finally:
        proxy._wifi_power_needs_enable = original
    check("plan A (pre-fix power step) ran", isinstance(run, dict) and run.get("status") == "success",
          f"{[s.kind for s in plan.steps]}")
    mode, _ = proxy.fetch_idle_behavior(dev, force_refresh=True, timeout=3.0)
    check("idle mode stays 4 (the broken state)", mode == 4, f"mode={mode}")
    on_paths, off_paths = activity_cycle(proxy, listener, "broken")
    check("broken: activity start plays no power-on", path(0) not in on_paths, f"got={on_paths}")
    check("broken: activity stop plays no power-off", path(2) not in off_paths, f"got={off_paths}")

    # Plan B: a fresh baseline, only a rename; the heal rides along.
    device_entry, act_entries = baseline(proxy, dev)
    base = baseline_snapshot_from_bundle(device_entry, act_entries)
    check("baseline flags power without a power key", base.power_not_enabled is True,
          f"idle={device_entry.get('device', {}).get('idle_behavior')} power={[base.power_on_command_id, base.power_off_command_id]}")
    slots = {cid: WifiCommandSlot(cid, base.slots[cid].label) for cid in base.slots}
    slots[2] = WifiCommandSlot(2, "H2 renamed")
    desired = replace(base, power_not_enabled=False, power_row_missing=False, slots=slots)
    plan = build_wifi_inplace_plan(base, desired, deployed=None, label_key=project)
    kinds = [s.kind for s in plan.steps]
    artifacts["plan_b"] = kinds
    check("plan B rewrites the power rows next to the rename",
          "wifi_power_config" in kinds and "command_rename" in kinds, f"steps={kinds}")
    run = proxy.run_wifi_inplace_plan(plan)
    check("plan B ran", isinstance(run, dict) and run.get("status") == "success", str((run or {}).get("message") or ""))
    mode, _ = proxy.fetch_idle_behavior(dev, force_refresh=True, timeout=3.0)
    check("idle mode is 1 after the heal", mode == 1, f"mode={mode}")
    on_paths, off_paths = activity_cycle(proxy, listener, "healed")
    check("healed: activity start plays power-on 1", path(0) in on_paths, f"got={on_paths}")
    check("healed: activity stop plays power-off 3", path(2) in off_paths, f"got={off_paths}")
finally:
    if dev is not None:
        print(f"\ncleanup: delete_device(0x{dev:02X})", flush=True)
        deadline = time.time() + 60
        while time.time() < deadline:
            proxy.delete_device(dev)
            time.sleep(2.0)
            if dev not in device_ids(proxy):
                break
        check("cleanup: device catalog back to baseline", device_ids(proxy) == devs_before)
        after = proxy.backup_activity(ACT)
        check(f"cleanup: activity {ACT} members back to baseline",
              sorted(int(m) for m in (after or {}).get("referenced_source_device_ids") or []) == members_before)
    listener.stop()
    artifacts["checks"] = [{"label": l, "ok": ok, "detail": d} for l, ok, d in checks]
    print("artifacts:", save_json(f"bench356-{HUB}", artifacts), flush=True)
    proxy.stop()
    print("disconnected", flush=True)

failed = [c for c in checks if not c[1]]
print(f"\n{len(checks) - len(failed)}/{len(checks)} checks passed", flush=True)
sys.exit(1 if failed else 0)
