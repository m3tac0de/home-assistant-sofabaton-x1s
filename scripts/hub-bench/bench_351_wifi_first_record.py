"""bench_351: a Wifi Device that does not start at record 1 (issue #343, G1b).

Plan: docs/internal/wifi-capacity-plan.md section 5 (gate G1b).

bench_350 showed a create numbers its records 1..N by write order on the
X1 and the X1S, so a device whose first configured slot is not slot 1
cannot be created with its ids directly. Two ways out, both through the
PRODUCTION in-place planner + executor:

    A  placeholder: create with one record at id 1, add ids 5 and 21
       (cloned from id 1), then delete id 1 in the same plan.
    B  empty create: create with NO records, then add ids 5 and 21
       (record bytes cloned from device A's id 1 with the callback path
       swapped; the executor takes the record type from the device class
       when the device has no command yet).

Each device ends as {5, 21}; ids 5 and 21 are fired and must call back
slot 4 and slot 10 short. Both devices are deleted at the end and the
device catalog checked against the baseline.

Usage (HA entry of the hub disabled first, see ha_entry.py):
    .venv-py313\\Scripts\\python.exe scripts\\hub-bench\\bench_351_wifi_first_record.py <x1|x1s>
"""

from __future__ import annotations

import sys
import time
from dataclasses import replace

from bench_common import connect, save_json, setup_logging
from bench_wifi_listener import BenchWifiListener, local_ip_toward

from x1slib.backup_export import normalize_dump_to_blobs
from x1slib.commands import hub_command_label
from x1slib.wifi_inplace_plan import (
    ManagedWifiSnapshot,
    WifiCommandSlot,
    baseline_snapshot_from_bundle,
    build_wifi_inplace_plan,
    clone_wifi_record_for_add,
)

HOSTS = {"x1": ("192.168.2.105", "X1"), "x1s": ("192.168.2.151", "X1S")}
HUB = sys.argv[1].lower() if len(sys.argv) > 1 else ""
if HUB not in HOSTS:
    raise SystemExit("usage: bench_351_wifi_first_record.py <x1|x1s>")
HOST, HUB_VERSION = HOSTS[HUB]
IS_X1 = HUB_VERSION == "X1"
LISTENER_PORT = 8060
BRAND_NAME = "m3-benchwifi-first00000001"
# id -> (slot index, label) for the records the plan adds
TARGETS = {5: (4, "F5"), 21: (10, "F21")}

log_path = setup_logging(f"bench351-{HUB}")
print(f"logging to {log_path}")
checks: list[tuple[str, bool, str]] = []
artifacts: dict = {"hub": HUB, "hub_version": HUB_VERSION}


def check(label: str, ok: bool, detail: str = "") -> bool:
    checks.append((label, bool(ok), detail))
    print(f"  {'OK  ' if ok else 'FAIL'} {label}" + (f" - {detail}" if detail else ""), flush=True)
    return bool(ok)


def project(label: str) -> str:
    try:
        return hub_command_label(label, HUB_VERSION)
    except ValueError:
        return str(label or "").strip()


def fresh_commands(proxy, dev: int, timeout: float = 20.0) -> dict[int, str]:
    for _ in range(3):
        proxy.state.commands.pop(dev, None)
        proxy._commands_complete.discard(dev)
        proxy.get_commands_for_entity(dev, fetch_if_missing=True)
        deadline = time.time() + timeout
        while time.time() < deadline and dev not in proxy._commands_complete:
            time.sleep(0.3)
        cmds, _ready = proxy.get_commands_for_entity(dev, fetch_if_missing=False)
        if cmds:
            return {
                int(cid) & 0xFF: str((e.get("name") or e.get("label")) if isinstance(e, dict) else e or "")
                for cid, e in dict(cmds).items()
            }
        time.sleep(1.0)
    return {}


def device_ids(proxy) -> set[int]:
    proxy._refresh_catalog("devices", timeout=15.0)
    time.sleep(0.6)
    return {int(d) for d in proxy.state.entities("device")}


def create(proxy, name: str, records: list[dict]) -> int | None:
    result = proxy.create_wifi_device(
        device_name=name,
        commands=[{"display_name": r["name"], "press_type": "short", "command_index": r["index"]} for r in records],
        request_port=LISTENER_PORT,
        brand_name=BRAND_NAME,
        power_on_command_id=None,
        power_off_command_id=None,
        input_command_ids=None,
        send_remote_sync=False,
    )
    if not result or result.get("status") != "success":
        return None
    return int(result["device_id"]) & 0xFF


def dump_template(proxy, dev: int, cid: int) -> dict | None:
    dump = proxy.request_ir_command_dump(dev, command_id=cid, timeout=10.0)
    device_class = "wifi_roku" if IS_X1 else "wifi_ip"
    normalized = normalize_dump_to_blobs(dump, resolve_device_class=lambda _d: device_class, fallback_device_id=dev)
    rows = [r for r in (normalized or {}).get("commands") or [] if int(r.get("command_id") or 0) == cid]
    return rows[0].get("decoded") if rows else None


def plan_to(proxy, dev: int, template: dict, template_tail: str) -> bool:
    """One in-place plan taking ``dev`` to exactly TARGETS."""
    device_entry = proxy.backup_device(dev, include_blobs=False)
    baseline = baseline_snapshot_from_bundle(device_entry, [])
    desired = ManagedWifiSnapshot(
        device_id=dev,
        device_name=baseline.device_name,
        brand=baseline.brand,
        power_on_command_id=baseline.power_on_command_id,
        power_off_command_id=baseline.power_off_command_id,
        input_command_ids=baseline.input_command_ids,
        slots={cid: WifiCommandSlot(cid, label) for cid, (_idx, label) in TARGETS.items()},
        device_bindings=baseline.device_bindings,
    )
    plan = build_wifi_inplace_plan(baseline, desired, deployed=None, label_key=project)
    if not check(f"dev 0x{dev:02X}: planner gives a plan", not plan.is_fallback, str(plan.fallback_reason or "")):
        return False
    steps = []
    for step in plan.steps:
        print(f"    step {step.kind}: {step.payload.get('command_id', '')}")
        if step.kind == "command_add":
            cid = int(step.payload["command_id"])
            restore = clone_wifi_record_for_add(
                template,
                template_tail=template_tail,
                new_tail=proxy._build_launch_action_path(device_id=dev, command_index=TARGETS[cid][0], press_type="short"),
                command_id=cid,
            )
            check(f"dev 0x{dev:02X}: clone record bytes for id {cid}", restore is not None)
            if restore is not None:
                step = replace(step, payload={**step.payload, "restore_data": restore})
        steps.append(step)
    artifacts.setdefault("plans", {})[str(dev)] = [{"kind": s.kind, "command_id": s.payload.get("command_id")} for s in steps]
    t0 = time.time()
    result = proxy.run_wifi_inplace_plan(replace(plan, steps=tuple(steps)))
    secs = round(time.time() - t0, 1)
    return check(f"dev 0x{dev:02X}: plan ran", isinstance(result, dict) and result.get("status") == "success",
                 f"{(result or {}).get('status')} {(result or {}).get('message') or ''} in {secs} s")


def verify(proxy, listener, dev: int, action_id: str, tag: str) -> None:
    table = fresh_commands(proxy, dev)
    artifacts.setdefault("tables", {})[tag] = table
    check(f"{tag}: table is exactly {{5, 21}}", set(table) == set(TARGETS), f"ids={sorted(table)}")
    for cid, (_idx, label) in TARGETS.items():
        check(f"{tag}: label at id {cid} == {label!r}", project(table.get(cid, "")) == label, f"got={table.get(cid)!r}")
    try:
        artifacts.setdefault("key_sort", {})[tag] = proxy.fetch_device_key_sort(dev)
    except Exception as exc:  # noqa: BLE001 - diagnostic only
        artifacts.setdefault("key_sort", {})[tag] = f"error: {exc}"
    for cid, (idx, _label) in TARGETS.items():
        listener.clear()
        proxy.send_command(dev, cid)
        time.sleep(10.0)
        paths = [h["path"] for h in listener.snapshot()]
        want = [f"/launch/{action_id}/{dev}/{idx}/short"]
        check(f"{tag}: fire id {cid} -> {want[0]}", paths == want, f"got={paths}")
    listener.clear()
    proxy.send_command(dev, 1)
    time.sleep(8.0)
    paths = [h["path"] for h in listener.snapshot()]
    check(f"{tag}: id 1 calls nothing", paths == [], f"got={paths}")


listener = BenchWifiListener(LISTENER_PORT, mode="ok").start()
print(f"listener on {local_ip_toward(HOST)}:{LISTENER_PORT}")
proxy = connect(HOST, HUB_VERSION)
made: list[int] = []
devs_before: set[int] = set()
try:
    devs_before = device_ids(proxy)
    print(f"baseline: {sorted(devs_before)}")
    action_id = proxy._stable_hub_action_id()

    print("\nA: placeholder at id 1, add 5 and 21, delete 1")
    dev_a = create(proxy, "Bench First A", [{"name": "P1", "index": 0}])
    if not check("A: create with one record acked", dev_a is not None):
        raise SystemExit("create A failed")
    made.append(dev_a)
    template = dump_template(proxy, dev_a, 1)
    template_tail = proxy._build_launch_action_path(device_id=dev_a, command_index=0, press_type="short")
    if not check("A: template record 1 decoded", isinstance(template, dict)):
        raise SystemExit("no template")
    if plan_to(proxy, dev_a, template, template_tail):
        verify(proxy, listener, dev_a, action_id, "A")

    print("\nB: create with no records, add 5 and 21")
    dev_b = create(proxy, "Bench First B", [])
    if check("B: create with no records acked", dev_b is not None):
        made.append(dev_b)
        table = fresh_commands(proxy, dev_b, timeout=8.0)
        check("B: new device has no records", table == {}, f"ids={sorted(table)}")
        if plan_to(proxy, dev_b, template, template_tail):
            verify(proxy, listener, dev_b, action_id, "B")
    else:
        orphans = device_ids(proxy) - devs_before - set(made)
        made.extend(sorted(orphans))
        artifacts["create_b_orphans"] = sorted(orphans)
finally:
    for dev in made:
        print(f"\ncleanup: delete_device(0x{dev:02X})")
        deadline = time.time() + 60
        while time.time() < deadline:
            proxy.delete_device(dev)
            time.sleep(2.0)
            if dev not in device_ids(proxy):
                break
    if made:
        after = device_ids(proxy)
        check("cleanup: device catalog back to baseline", after == devs_before,
              f"before={sorted(devs_before)} after={sorted(after)}")
    listener.stop()
    artifacts["checks"] = [{"label": l, "ok": ok, "detail": d} for l, ok, d in checks]
    print("artifacts:", save_json(f"bench351-{HUB}", artifacts))
    proxy.stop()
    print("disconnected")

failed = [c for c in checks if not c[1]]
print(f"\n{len(checks) - len(failed)}/{len(checks)} checks passed")
sys.exit(1 if failed else 0)
