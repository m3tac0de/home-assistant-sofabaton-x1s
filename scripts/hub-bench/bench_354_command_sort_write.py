"""bench_354: our command-order write, read back (command sort C1 + C3).

Plan: docs/internal/command-sort-plan.md, gates C1 and C3. Uses the
production writer (`build_key_sort_steps` + `run_create_sequence`, the
frame the app sends, captured by bench_353) and the production reader
(`fetch_device_key_sort`).

    C1a  device 5 (X1 Marantz, X1S AV Receiver): read the order, write it
         reversed, read back, write the original back, read back.
    C1b  a temporary Wifi device with N records (X1: 99, the key table's
         reach minus one for C3; X1S: 130, past the 121-pair single frame,
         so the write and the hub's reply both span two frames): write the
         reversed order, read back; write a rotated order, read back.
    C3   on that device, one production in-place plan: add one record
         (cloned from id 1, so it goes through the add-time order
         registration) and delete id 50 (command_delete +
         command_sort_rewrite). The order must stay the user's: the
         survivors in the rotated order, renumbered 1..N, the new id last.

The temporary device is deleted at the end and the device catalog checked.

Usage (the hub's HA entry disabled first, see ha_entry.py):
    .venv-py313\\Scripts\\python.exe scripts\\hub-bench\\bench_354_command_sort_write.py <x1|x1s>
"""

from __future__ import annotations

import sys
import time
from dataclasses import replace

from bench_common import connect, save_json, setup_logging
from bench_wifi_listener import local_ip_toward  # noqa: F401  (route check side effect free)

import x1slib.proxy_wifi_device as pwd
from x1slib.backup_export import normalize_dump_to_blobs
from x1slib.commands import hub_command_label
from x1slib.device_create import build_key_sort_steps, encode_command_sort_body, run_create_sequence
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
    raise SystemExit("usage: bench_354_command_sort_write.py <x1|x1s>")
HOST, HUB_VERSION = HOSTS[HUB]
IS_X1 = HUB_VERSION == "X1"
SHORT_DEV = 5
LONG_N = 99 if IS_X1 else 130
DELETE_ID = 50
if not IS_X1:
    # X1S records are numbered by write order; the table only caps the
    # count, so extend it past 100 for the 130-record device (probe only).
    pwd._ROKU_APP_SLOTS = [(0x18 + i, 0x4E21 + i) for i in range(LONG_N)]

log_path = setup_logging(f"bench354-{HUB}")
print(f"logging to {log_path}", flush=True)
checks: list[tuple[str, bool, str]] = []
artifacts: dict = {"hub": HUB, "hub_version": HUB_VERSION, "long_n": LONG_N}


def check(label: str, ok: bool, detail: str = "") -> bool:
    checks.append((label, bool(ok), detail))
    print(f"  {'OK  ' if ok else 'FAIL'} {label}" + (f" - {detail}" if detail else ""), flush=True)
    return bool(ok)


def project(label: str) -> str:
    try:
        return hub_command_label(label, HUB_VERSION)
    except ValueError:
        return str(label or "").strip()


def read_order(proxy, dev: int) -> tuple[list[int], bool]:
    """Ids by position, and whether positions are exactly 1..N."""
    table = proxy.fetch_device_key_sort(dev, timeout=8.0) or {}
    body = bytes.fromhex(str(table.get("msg_hex") or "").replace(" ", ""))
    pairs = [(body[i], body[i + 1]) for i in range(0, len(body) - 1, 2)]
    positions = sorted(p for _c, p in pairs)
    return [c for c, _p in sorted(pairs, key=lambda cp: cp[1])], positions == list(range(1, len(pairs) + 1))


def write_order(proxy, dev: int, ids: list[int]) -> tuple[bool, int]:
    pairs = [(cid, pos) for pos, cid in enumerate(ids, start=1)]
    steps = build_key_sort_steps(device_id=dev, msg_hex=encode_command_sort_body(pairs).hex(), ack_timeout=5.0)
    proxy.reset_ack_queues()
    result = run_create_sequence(proxy, steps)
    if result.success:
        proxy.record_written_key_sort(dev, pairs)
    return bool(result.success), len(steps)


def roundtrip(proxy, dev: int, ids: list[int], tag: str) -> bool:
    ok, frames = write_order(proxy, dev, ids)
    check(f"{tag}: write acked ({len(ids)} ids, {frames} frame(s))", ok)
    got, dense = read_order(proxy, dev)
    artifacts.setdefault("reads", {})[tag] = got
    return check(f"{tag}: read back equals the write", got == ids and dense,
                 f"dense={dense} first={got[:5]} last={got[-3:]} n={len(got)}")


def device_ids(proxy) -> set[int]:
    proxy._refresh_catalog("devices", timeout=20.0)
    time.sleep(0.6)
    return {int(d) for d in proxy.state.entities("device")}


def fresh_commands(proxy, dev: int, timeout: float = 60.0) -> dict[int, str]:
    proxy.state.commands.pop(dev, None)
    proxy._commands_complete.discard(dev)
    proxy.get_commands_for_entity(dev, fetch_if_missing=True)
    deadline = time.time() + timeout
    while time.time() < deadline and dev not in proxy._commands_complete:
        time.sleep(0.3)
    cmds, _ready = proxy.get_commands_for_entity(dev, fetch_if_missing=False)
    return {int(c) & 0xFF: str((e.get("name") or e.get("label")) if isinstance(e, dict) else e or "")
            for c, e in dict(cmds or {}).items()}


proxy = connect(HOST, HUB_VERSION)
long_dev: int | None = None
devs_before: set[int] = set()
original_short: list[int] = []
try:
    devs_before = device_ids(proxy)
    print(f"baseline devices: {sorted(devs_before)}", flush=True)

    print(f"\nC1a: device {SHORT_DEV}", flush=True)
    original_short, dense = read_order(proxy, SHORT_DEV)
    artifacts["short_original"] = original_short
    if check(f"C1a: device {SHORT_DEV} has a stored order to start from", bool(original_short) and dense,
             f"n={len(original_short)}"):
        roundtrip(proxy, SHORT_DEV, list(reversed(original_short)), "C1a reversed")
        roundtrip(proxy, SHORT_DEV, original_short, "C1a restored")

    print(f"\nC1b: temporary device with {LONG_N} records", flush=True)
    defs = [{"display_name": f"K{i + 1:03d}", "press_type": "short", "command_index": i} for i in range(LONG_N)]
    t0 = time.time()
    result = proxy.create_wifi_device(device_name="Bench Sort Long", commands=defs, request_port=8060,
                                      brand_name="m3-benchwifi-sort000000001", send_remote_sync=False)
    long_dev = int(result["device_id"]) & 0xFF if result else None
    if not check(f"C1b: create {LONG_N} records", long_dev is not None, f"{result} in {round(time.time() - t0, 1)} s"):
        orphans = device_ids(proxy) - devs_before
        long_dev = orphans.pop() if orphans else None
        raise SystemExit("create failed")
    time.sleep(2.0)
    table = fresh_commands(proxy, long_dev)
    check(f"C1b: table holds 1..{LONG_N}", set(table) == set(range(1, LONG_N + 1)), f"n={len(table)}")
    created_order, _dense = read_order(proxy, long_dev)
    artifacts["long_after_create"] = created_order
    print(f"  order after create: n={len(created_order)} first={created_order[:5]}", flush=True)
    ids = list(range(1, LONG_N + 1))
    roundtrip(proxy, long_dev, list(reversed(ids)), "C1b reversed")
    rotated = ids[60:] + ids[:60]
    roundtrip(proxy, long_dev, rotated, "C1b rotated")

    print(f"\nC3: add one record, delete id {DELETE_ID}, in one plan", flush=True)
    new_id = LONG_N + 1
    baseline = baseline_snapshot_from_bundle(proxy.backup_device(long_dev, include_blobs=False), [])
    slots = {cid: WifiCommandSlot(cid, baseline.slots[cid].label) for cid in baseline.slots if cid != DELETE_ID}
    slots[new_id] = WifiCommandSlot(new_id, f"K{new_id:03d}")
    desired = ManagedWifiSnapshot(
        device_id=long_dev, device_name=baseline.device_name, brand=baseline.brand,
        power_on_command_id=baseline.power_on_command_id, power_off_command_id=baseline.power_off_command_id,
        input_command_ids=baseline.input_command_ids, slots=slots, device_bindings=baseline.device_bindings,
    )
    plan = build_wifi_inplace_plan(baseline, desired, deployed=None, label_key=project)
    check("C3: planner gives a plan", not plan.is_fallback, str(plan.fallback_reason or ""))
    dump = proxy.request_ir_command_dump(long_dev, command_id=1, timeout=10.0)
    device_class = "wifi_roku" if IS_X1 else "wifi_ip"
    normalized = normalize_dump_to_blobs(dump, resolve_device_class=lambda _d: device_class, fallback_device_id=long_dev)
    rows = [r for r in (normalized or {}).get("commands") or [] if int(r.get("command_id") or 0) == 1]
    template = rows[0].get("decoded") if rows else None
    steps = []
    for step in plan.steps:
        print(f"    step {step.kind}: {step.payload.get('command_id', step.payload.get('removed_command_ids', ''))}", flush=True)
        if step.kind == "command_add":
            restore = clone_wifi_record_for_add(
                template or {},
                template_tail=proxy._build_launch_action_path(device_id=long_dev, command_index=0, press_type="short"),
                new_tail=proxy._build_launch_action_path(device_id=long_dev, command_index=new_id - 1, press_type="short"),
                command_id=new_id,
            )
            check("C3: clone record bytes", restore is not None)
            step = replace(step, payload={**step.payload, "restore_data": restore})
        steps.append(step)
    t0 = time.time()
    run = proxy.run_wifi_inplace_plan(replace(plan, steps=tuple(steps)))
    check("C3: plan ran", isinstance(run, dict) and run.get("status") == "success",
          f"{(run or {}).get('status')} {(run or {}).get('message') or ''} in {round(time.time() - t0, 1)} s")
    expected = [cid for cid in rotated if cid != DELETE_ID] + [new_id]
    got, dense = read_order(proxy, long_dev)
    artifacts["c3_expected"] = expected
    artifacts["c3_read"] = got
    check("C3: order after add + delete = user order minus the deleted id, new id last",
          got == expected and dense,
          f"dense={dense} n={len(got)} first={got[:5]} last={got[-3:]}"
          + ("" if got == expected else f" first_diff_at={next((i for i, (a, b) in enumerate(zip(got, expected)) if a != b), min(len(got), len(expected)))}"))
finally:
    if long_dev is not None:
        print(f"\ncleanup: delete_device(0x{long_dev:02X})", flush=True)
        deadline = time.time() + 90
        while time.time() < deadline:
            proxy.delete_device(long_dev)
            time.sleep(3.0)
            if long_dev not in device_ids(proxy):
                break
        after = device_ids(proxy)
        check("cleanup: device catalog back to baseline", after == devs_before,
              f"before={sorted(devs_before)} after={sorted(after)}")
    if original_short:
        final, _dense = read_order(proxy, SHORT_DEV)
        check(f"cleanup: device {SHORT_DEV} order as it was", final == original_short)
    artifacts["checks"] = [{"label": l, "ok": ok, "detail": d} for l, ok, d in checks]
    print("artifacts:", save_json(f"bench354-{HUB}", artifacts), flush=True)
    proxy.stop()
    print("disconnected", flush=True)

failed = [c for c in checks if not c[1]]
print(f"\n{len(checks) - len(failed)}/{len(checks)} checks passed", flush=True)
sys.exit(1 if failed else 0)
