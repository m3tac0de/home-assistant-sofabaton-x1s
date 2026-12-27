"""bench_355: command sort on the X2 sandbox (command sort C4, incl. C2).

Plan: docs/internal/command-sort-plan.md, gate C4. The X2 is in daily
use: this bench only makes, reorders and deletes its own `J `-named
devices; no production device is read for order or written.

    run      C1 + C3 on a temporary 130-record device "J Sort Long" (deleted
             at the end): reversed and rotated orders read back, then one
             in-place plan adds a record and deletes id 50; the user's order
             must survive. Then C2: creates a 12-command device "J Sort"
             WITH the create's remote sync (order-only + per-item on the X2)
             so it reaches the remote, waits for that sync, and writes the
             reversed order (no sync). "J Sort" stays for the remote check.
    sync     a per-item remote sync of "J Sort" only.
    cleanup  deletes "J Sort" (an X2 delete needs no sync).

Usage (the X2's HA entry disabled first, see ha_entry.py):
    .venv-py313\\Scripts\\python.exe scripts\\hub-bench\\bench_355_x2_command_sort.py <run|sync|cleanup>
"""

from __future__ import annotations

import sys
import time
from dataclasses import replace

from bench_common import connect, save_json, setup_logging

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

HOST, HUB_VERSION = "192.168.2.123", "X2"
CMD = sys.argv[1].lower() if len(sys.argv) > 1 else ""
if CMD not in ("run", "sync", "cleanup"):
    raise SystemExit("usage: bench_355_x2_command_sort.py <run|sync|cleanup>")
LONG_N, SMALL_N, DELETE_ID = 130, 12, 50
BRAND = "m3-benchwifi-x2sort000001"
pwd._ROKU_APP_SLOTS = [(0x18 + i, 0x4E21 + i) for i in range(LONG_N)]  # count cap only on X2

log_path = setup_logging(f"bench355-{CMD}")
print(f"logging to {log_path}", flush=True)
checks: list[tuple[str, bool, str]] = []
artifacts: dict = {"cmd": CMD}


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
    table = proxy.fetch_device_key_sort(dev, timeout=8.0) or {}
    body = bytes.fromhex(str(table.get("msg_hex") or "").replace(" ", ""))
    pairs = [(body[i], body[i + 1]) for i in range(0, len(body) - 1, 2)]
    return [c for c, _p in sorted(pairs, key=lambda cp: cp[1])], sorted(p for _c, p in pairs) == list(range(1, len(pairs) + 1))


def roundtrip(proxy, dev: int, ids: list[int], tag: str) -> bool:
    pairs = [(cid, pos) for pos, cid in enumerate(ids, start=1)]
    steps = build_key_sort_steps(device_id=dev, msg_hex=encode_command_sort_body(pairs).hex(), ack_timeout=5.0)
    proxy.reset_ack_queues()
    result = run_create_sequence(proxy, steps)
    check(f"{tag}: write acked ({len(ids)} ids, {len(steps)} frame(s))", result.success)
    if result.success:
        proxy.record_written_key_sort(dev, pairs)
    got, dense = read_order(proxy, dev)
    artifacts.setdefault("reads", {})[tag] = got
    return check(f"{tag}: read back equals the write", got == ids and dense,
                 f"dense={dense} first={got[:5]} last={got[-3:]} n={len(got)}")


def devices(proxy) -> dict[int, str]:
    proxy._refresh_catalog("devices", timeout=20.0)
    time.sleep(0.8)
    return {int(d): str(v.get("name") or "") for d, v in proxy.state.entities("device").items()}


def delete(proxy, dev: int) -> bool:
    deadline = time.time() + 90
    while time.time() < deadline:
        proxy.delete_device(dev)
        time.sleep(3.0)
        if dev not in devices(proxy):
            return True
    return False


def create(proxy, name: str, n: int, prefix: str, *, sync: bool) -> int | None:
    defs = [{"display_name": f"{prefix}{i + 1:03d}", "press_type": "short", "command_index": i} for i in range(n)]
    t0 = time.time()
    result = proxy.create_wifi_device(device_name=name, commands=defs, request_port=8060, brand_name=BRAND,
                                      send_remote_sync=sync)
    dev = int(result["device_id"]) & 0xFF if result else None
    check(f"create {name!r} with {n} records (remote sync {'on' if sync else 'off'})", dev is not None,
          f"{result} in {round(time.time() - t0, 1)} s")
    return dev


proxy = connect(HOST, HUB_VERSION)
try:
    before = devices(proxy)
    artifacts["devices_before"] = before
    print(f"devices: {before}", flush=True)
    small = next((d for d, n in before.items() if n == "J Sort"), None)

    if CMD == "run":
        if small is not None or any(n == "J Sort Long" for n in before.values()):
            raise SystemExit("a J Sort device is already on the hub; run cleanup first")
        long_dev = create(proxy, "J Sort Long", LONG_N, "L", sync=False)
        if long_dev is not None:
            try:
                time.sleep(3.0)
                got, _dense = read_order(proxy, long_dev)
                print(f"  order after create: n={len(got)}", flush=True)
                ids = list(range(1, LONG_N + 1))
                roundtrip(proxy, long_dev, list(reversed(ids)), "C1 reversed")
                rotated = ids[60:] + ids[:60]
                roundtrip(proxy, long_dev, rotated, "C1 rotated")

                new_id = LONG_N + 1
                baseline = baseline_snapshot_from_bundle(proxy.backup_device(long_dev, include_blobs=False), [])
                slots = {c: WifiCommandSlot(c, baseline.slots[c].label) for c in baseline.slots if c != DELETE_ID}
                slots[new_id] = WifiCommandSlot(new_id, f"L{new_id:03d}")
                desired = ManagedWifiSnapshot(
                    device_id=long_dev, device_name=baseline.device_name, brand=baseline.brand,
                    power_on_command_id=baseline.power_on_command_id,
                    power_off_command_id=baseline.power_off_command_id,
                    input_command_ids=baseline.input_command_ids, slots=slots,
                    device_bindings=baseline.device_bindings,
                )
                plan = build_wifi_inplace_plan(baseline, desired, deployed=None, label_key=project)
                check("C3: planner gives a plan", not plan.is_fallback, str(plan.fallback_reason or ""))
                dump = proxy.request_ir_command_dump(long_dev, command_id=1, timeout=10.0)
                norm = normalize_dump_to_blobs(dump, resolve_device_class=lambda _d: "wifi_ip", fallback_device_id=long_dev)
                rows = [r for r in (norm or {}).get("commands") or [] if int(r.get("command_id") or 0) == 1]
                template = rows[0].get("decoded") if rows else None
                steps = []
                for step in plan.steps:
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
                run = proxy.run_wifi_inplace_plan(replace(plan, steps=tuple(steps)))
                check("C3: plan ran", isinstance(run, dict) and run.get("status") == "success",
                      f"{(run or {}).get('status')} {(run or {}).get('message') or ''}")
                expected = [c for c in rotated if c != DELETE_ID] + [new_id]
                got, dense = read_order(proxy, long_dev)
                check("C3: user order kept, deleted id gone, new id last", got == expected and dense,
                      f"dense={dense} n={len(got)} first={got[:5]} last={got[-3:]}")
            finally:
                check("delete 'J Sort Long'", delete(proxy, long_dev))

        print("\nC2: 'J Sort' on the remote", flush=True)
        small = create(proxy, "J Sort", SMALL_N, "S", sync=True)
        if small is not None:
            print("  waiting 90 s for the create's remote sync to finish", flush=True)
            time.sleep(90.0)
            got, _dense = read_order(proxy, small)
            print(f"  order after create: n={len(got)} {got}", flush=True)
            roundtrip(proxy, small, list(reversed(range(1, SMALL_N + 1))), "C2 reversed (no sync)")
            artifacts["small_device"] = small
            print(f"\nLOOK: open 'J Sort' on the X2 remote. Reversed order starts with S{SMALL_N:03d};"
                  f" the old id order starts with S001.", flush=True)

    elif CMD == "sync":
        if not check("'J Sort' is on the hub", small is not None):
            raise SystemExit("no J Sort device")
        ok = proxy.sync_remotes_after_write(touched=(small,), origin="bench355")
        check("per-item remote sync of 'J Sort' sent", ok)

    else:
        if small is not None:
            check("delete 'J Sort'", delete(proxy, small))
        after = devices(proxy)
        leftovers = {d: n for d, n in after.items() if n.startswith("J Sort")}
        check("no J Sort devices left", not leftovers, str(leftovers))
finally:
    artifacts["checks"] = [{"label": l, "ok": ok, "detail": d} for l, ok, d in checks]
    print("artifacts:", save_json(f"bench355-{CMD}", artifacts), flush=True)
    proxy.stop()
    print("disconnected", flush=True)

failed = [c for c in checks if not c[1]]
print(f"\n{len(checks) - len(failed)}/{len(checks)} checks passed", flush=True)
sys.exit(1 if failed else 0)
