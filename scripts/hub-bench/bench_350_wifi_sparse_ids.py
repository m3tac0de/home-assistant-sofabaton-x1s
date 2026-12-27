"""bench_350: Wifi Devices with gaps in their record ids (issue #343).

Plan: docs/internal/wifi-capacity-plan.md section 5 (gates G1, G2).

The capacity plan deploys only configured records and lays ids out in
blocks of 20 (slot s: short 20*(s//10) + s%10 + 1, long = short + 10).
That needs a hub that accepts a Wifi Device whose record ids have gaps.
Today's create writes records by POSITION; this bench rewrites each
family-0x0E record write to an explicit id (X1: key 0x17+id and code
0x4E20+id, the lib's _ROKU_APP_SLOTS law; X1S/X2: the id byte itself)
and recomputes the record token. Nothing in the library changes.

    g1   create ids {1, 2, 3, 11}: does the X1 number records by the key
         it is given (1, 2, 3, 11) or by write order (1, 2, 3, 4)?
         Fires every id and checks the callback path.
    g2   create ids {1, 2, 3, 11, 21, 31} (slots 1-3, slot 11 = block 1,
         long records of slots 1 and 11), fire the high ids, then one
         in-place plan through the PRODUCTION planner + executor:
         delete id 2, add id 25 (slot 15, cloned from id 1), favorite on
         21, a free colour button short 21 / long 31 in one activity and
         on the device page, and on the X1S power-on 21, power-off 1 and
         input 25. Read back, fire 25, then (X1S) start the activity and
         expect the power-on and input callbacks, then stop it.

Every run deletes its own device at the end and checks the device
catalog and the activity it used against the baseline.

Usage (HA entry of the hub disabled first, see ha_entry.py):
    .venv-py313\\Scripts\\python.exe scripts\\hub-bench\\bench_350_wifi_sparse_ids.py <x1|x1s> <g1|g2> [noact] [powercreate] [pause<N>]

    noact     skip the activity start/stop check (g2, X1S)
    powercreate  create with power-on 1 / power-off 3 (X1S control for
              #335 probe P1: power added later in place never sends the
              0x41 power enable)
    pause<N>  after the read-back, trigger a remote sync and wait N s
              (>= 90) so the remote can be looked at before cleanup
"""

from __future__ import annotations

import sys
import time
from dataclasses import replace

from bench_common import connect, save_json, setup_logging
from bench_wifi_listener import BenchWifiListener, local_ip_toward

from x1slib.backup_export import normalize_dump_to_blobs
from x1slib.commands import hub_command_label
from x1slib.protocol_const import ButtonName
from x1slib.wifi_inplace_plan import (
    ManagedWifiSnapshot,
    WifiActivityRefs,
    WifiCommandSlot,
    baseline_snapshot_from_bundle,
    build_wifi_inplace_plan,
    clone_wifi_record_for_add,
)

HOSTS = {"x1": ("192.168.2.105", "X1"), "x1s": ("192.168.2.151", "X1S")}
HUB = sys.argv[1].lower() if len(sys.argv) > 1 else ""
GATE = sys.argv[2].lower() if len(sys.argv) > 2 else ""
if HUB not in HOSTS or GATE not in ("g1", "g2"):
    raise SystemExit("usage: bench_350_wifi_sparse_ids.py <x1|x1s> <g1|g2> [noact] [pause<N>]")
HOST, HUB_VERSION = HOSTS[HUB]
NO_ACT = "noact" in sys.argv[3:]
# powercreate: the create sets power-on 1 / power-off 3 (sends the 0x41 power
# enable), so the plan only moves power-on to 21 (control for #335 probe P1)
POWER_CREATE = "powercreate" in sys.argv[3:]
PAUSE_SECS = next((int(a[5:]) for a in sys.argv[3:] if a.startswith("pause") and a[5:].isdigit()), 0)
IS_X1 = HUB_VERSION == "X1"

LISTENER_PORT = 8060
DEVICE_NAME = "Bench Sparse"
BRAND_NAME = "m3-benchwifi-sparse0000001"
FREE_BUTTON_CANDIDATES = (ButtonName.RED, ButtonName.GREEN, ButtonName.YELLOW, ButtonName.BLUE)

TAG = f"{HUB}-{GATE}" + ("-powercreate" if "powercreate" in sys.argv[3:] else "")
log_path = setup_logging(f"bench350-{TAG}")
print(f"logging to {log_path}")

checks: list[tuple[str, bool, str]] = []
artifacts: dict = {"hub": HUB, "hub_version": HUB_VERSION, "gate": GATE}


def check(label: str, ok: bool, detail: str = "") -> bool:
    checks.append((label, bool(ok), detail))
    print(f"  {'OK  ' if ok else 'FAIL'} {label}" + (f" - {detail}" if detail else ""), flush=True)
    return bool(ok)


def project(label: str) -> str:
    try:
        return hub_command_label(label, HUB_VERSION)
    except ValueError:
        return str(label or "").strip()


# ── explicit-id record writes ────────────────────────────────────────────


def rewrite_record_id(payload: bytes, command_id: int) -> bytes:
    """Point one family-0x0E create record at an explicit command id."""
    p = bytearray(payload)
    if IS_X1:
        p[0] = (0x17 + command_id) & 0xFF
        p[13:15] = (0x4E20 + command_id).to_bytes(2, "big")
    else:
        p[0] = command_id & 0xFF
    base = p[:-1]
    p[-1] = (sum(base) - (base[0] + 1)) & 0xFF
    return bytes(p)


def create_with_ids(proxy, records: list[dict], power: tuple[int | None, int | None] = (None, None)) -> int | None:
    """Create a Wifi Device whose records land at the given ids.

    ``records``: [{"id", "name", "index", "press"}] in write order.
    """
    queue = [int(r["id"]) for r in records]
    original = proxy._send_step

    def patched(*args, **kwargs):
        name = str(kwargs.get("step_name") or "")
        if kwargs.get("family") == 0x0E and name.startswith("define-") and queue:
            target = queue.pop(0)
            kwargs["payload"] = rewrite_record_id(kwargs["payload"], target)
            kwargs["step_name"] = f"{name} -> id {target}"
        return original(*args, **kwargs)

    proxy._send_step = patched
    try:
        result = proxy.create_wifi_device(
            device_name=DEVICE_NAME,
            commands=[
                {"display_name": r["name"], "press_type": r["press"], "command_index": r["index"]}
                for r in records
            ],
            request_port=LISTENER_PORT,
            brand_name=BRAND_NAME,
            power_on_command_id=power[0],
            power_off_command_id=power[1],
            input_command_ids=None,
            send_remote_sync=False,
        )
    finally:
        proxy._send_step = original
    check("every record write went out with its explicit id", not queue, f"left={queue}")
    if not result or result.get("status") != "success":
        return None
    return int(result["device_id"]) & 0xFF


# ── reads ───────────────────────────────────────────────────────────────


def fresh_commands(proxy, dev: int, timeout: float = 20.0) -> dict[int, str]:
    for _ in range(4):
        proxy.state.commands.pop(dev, None)
        proxy._commands_complete.discard(dev)
        proxy.get_commands_for_entity(dev, fetch_if_missing=True)
        deadline = time.time() + timeout
        while time.time() < deadline and dev not in proxy._commands_complete:
            time.sleep(0.3)
        cmds, _ready = proxy.get_commands_for_entity(dev, fetch_if_missing=False)
        if cmds:
            out = {}
            for cid, entry in dict(cmds).items():
                label = entry.get("name") or entry.get("label") if isinstance(entry, dict) else entry
                out[int(cid) & 0xFF] = str(label or "")
            return out
        time.sleep(1.0)
    return {}


def device_ids(proxy) -> set[int]:
    proxy._refresh_catalog("devices", timeout=15.0)
    time.sleep(0.6)
    return {int(d) for d in proxy.state.entities("device")}


def activity_ids(proxy) -> list[int]:
    proxy._refresh_catalog("activities", timeout=15.0)
    time.sleep(0.6)
    return sorted(int(a) for a in proxy.state.entities("activity"))


def read_baseline(proxy, dev: int, acts: list[int]):
    device_entry = proxy.backup_device(dev, include_blobs=False)
    proxy._refresh_catalog("activities", timeout=5.0)
    entries = []
    for act in acts:
        payload = proxy.backup_activity(act, refresh_catalog=False)
        if isinstance(payload, dict):
            entries.append(payload)
    return device_entry, entries


def key_sort(proxy, dev: int):
    try:
        return proxy.fetch_device_key_sort(dev)
    except Exception as exc:  # noqa: BLE001 - diagnostic only
        return f"error: {exc}"


# ── callbacks ───────────────────────────────────────────────────────────


def fire(proxy, listener, dev: int, cid: int, expected: list[str], window: float = 10.0) -> list[str]:
    listener.clear()
    proxy.send_command(dev, cid)
    time.sleep(window)
    paths = [h["path"] for h in listener.snapshot()]
    artifacts.setdefault("fires", {})[str(cid)] = paths
    check(f"fire id {cid} -> {expected or 'nothing'}", paths == expected, f"got={paths}")
    return paths


# ── main ────────────────────────────────────────────────────────────────

bench_ip = local_ip_toward(HOST)
listener = BenchWifiListener(LISTENER_PORT, mode="ok").start()
print(f"listener on {bench_ip}:{LISTENER_PORT}")
proxy = connect(HOST, HUB_VERSION)
dev: int | None = None
devs_before: set[int] = set()
act_a: int | None = None
act_a_before: dict | None = None
started_activity = False

try:
    devs_before = device_ids(proxy)
    artifacts["devices_before"] = sorted(devs_before)
    print(f"baseline: {len(devs_before)} devices {sorted(devs_before)}")
    action_id = proxy._stable_hub_action_id()

    def path(index: int, press: str) -> str:
        return f"/launch/{action_id}/{dev}/{index}/{press}"

    if GATE == "g1":
        records = [
            {"id": 1, "name": "G1 A", "index": 0, "press": "short"},
            {"id": 2, "name": "G1 B", "index": 1, "press": "short"},
            {"id": 3, "name": "G1 C", "index": 2, "press": "short"},
            {"id": 11, "name": "G1 A Long Press", "index": 0, "press": "long"},
        ]
    else:
        records = [
            {"id": 1, "name": "S1", "index": 0, "press": "short"},
            {"id": 2, "name": "S2", "index": 1, "press": "short"},
            {"id": 3, "name": "S3", "index": 2, "press": "short"},
            {"id": 11, "name": "S1 Long Press", "index": 0, "press": "long"},
            {"id": 21, "name": "S11", "index": 10, "press": "short"},
            {"id": 31, "name": "S11 Long Press", "index": 10, "press": "long"},
        ]
    artifacts["records"] = records
    # G1 + first G2 run (2026-12-27): the X1 AND the X1S number created
    # records by write order (the id byte of a create record write is
    # acked and ignored), so the create writes only the leading ids and
    # the planner adds the rest at their ids (plan section 5, G1 fallback).
    if GATE == "g2":
        records = [r for r in records if r["id"] <= 3]
        artifacts["created_records"] = records

    create_power = (1, 3) if (POWER_CREATE and GATE == "g2" and not IS_X1) else (None, None)
    artifacts["create_power"] = list(create_power)
    print(f"create with ids {[r['id'] for r in records]} (power {list(create_power)}, no inputs, no remote sync)")
    t0 = time.time()
    dev = create_with_ids(proxy, records, create_power)
    artifacts["create_secs"] = round(time.time() - t0, 1)
    if dev is None:
        orphans = device_ids(proxy) - devs_before
        artifacts["create_failed_orphans"] = sorted(orphans)
        if orphans:
            dev = orphans.pop()
        check("create acked", False, f"orphan={dev}")
        raise SystemExit("create failed")
    check("create acked", True, f"device 0x{dev:02X} in {artifacts['create_secs']} s")

    table = fresh_commands(proxy, dev)
    artifacts["table_after_create"] = table
    want_ids = {r["id"] for r in records}
    by_id = check(
        "command table holds exactly the explicit ids",
        set(table) == want_ids,
        f"ids={sorted(table)} want={sorted(want_ids)}",
    )
    if not by_id and len(table) == len(records):
        artifacts["numbering"] = "write order" if set(table) == set(range(1, len(records) + 1)) else "other"
    else:
        artifacts["numbering"] = "explicit" if by_id else "other"
    print(f"numbering: {artifacts['numbering']}")
    for r in records:
        got = table.get(r["id"])
        check(f"label at id {r['id']} == {r['name']!r}", project(got or "") == project(r["name"]), f"got={got!r}")
    artifacts["key_sort_after_create"] = key_sort(proxy, dev)

    if GATE == "g1":
        for r in records:
            fire(proxy, listener, dev, r["id"], [path(r["index"], r["press"])])

    # id -> (slot index, press) under the blocks-of-20 law
    LAW = {1: (0, "short"), 2: (1, "short"), 3: (2, "short"), 11: (0, "long"),
           21: (10, "short"), 25: (14, "short"), 31: (10, "long")}

    if GATE == "g2" and by_id:
        acts = activity_ids(proxy)
        _dev_entry, act_entries = read_baseline(proxy, dev, acts)
        # an activity with at least two members (the hub sweeps member-less
        # activities on a device delete) and a free colour button
        for entry in act_entries:
            members = [int(m) for m in entry.get("referenced_source_device_ids") or []]
            bound = {int(row.get("button_id") or 0) for row in entry.get("button_bindings") or []}
            free = next((b for b in FREE_BUTTON_CANDIDATES if int(b) not in bound), None)
            if len(members) >= 2 and free is not None:
                act_a = int((entry.get("device") or {}).get("device_id") or 0)
                act_a_before = entry
                button = int(free)
                break
        if not check("an activity with >= 2 members and a free colour button", act_a is not None, f"activities={acts}"):
            raise SystemExit("no usable activity")
        artifacts["activity"] = act_a
        artifacts["button"] = button
        print(f"using activity {act_a}, button 0x{button:02X}")

        device_entry, act_entries = read_baseline(proxy, dev, acts)
        baseline = baseline_snapshot_from_bundle(device_entry, act_entries)
        artifacts["baseline"] = {
            "slots": sorted(baseline.slots),
            "power": [baseline.power_on_command_id, baseline.power_off_command_id],
            "inputs": list(baseline.input_command_ids),
            "activities": sorted(baseline.activities),
            "device_bindings": list(baseline.device_bindings),
        }
        slots = {
            1: WifiCommandSlot(1, "S1"),
            3: WifiCommandSlot(3, "S3"),
            11: WifiCommandSlot(11, "S1 Long Press", press_type="long"),
            21: WifiCommandSlot(21, "S11"),
            25: WifiCommandSlot(25, "S15"),
            31: WifiCommandSlot(31, "S11 Long Press", press_type="long"),
        }
        power_on, power_off, inputs, ordinal = (None, None, (), 0) if IS_X1 else (21, 1, (25,), 1)
        desired = ManagedWifiSnapshot(
            device_id=dev,
            device_name=baseline.device_name,
            brand=baseline.brand,
            power_on_command_id=power_on,
            power_off_command_id=power_off,
            input_command_ids=inputs,
            slots=slots,
            activities={
                act_a: WifiActivityRefs(
                    activity_id=act_a,
                    input_ordinal=ordinal,
                    favorites={21: 0},
                    bindings=((button, 21, 31),),
                )
            },
            device_bindings=((button, 21, 31),),
        )
        plan = build_wifi_inplace_plan(baseline, desired, deployed=None, label_key=project)
        artifacts["plan"] = [{"kind": s.kind, "label": s.label, "payload": dict(s.payload)} for s in plan.steps]
        if not check("planner gives a plan", not plan.is_fallback, str(plan.fallback_reason or "")):
            raise SystemExit("planner fallback")
        for step in plan.steps:
            print(f"    step {step.kind}: {step.label}")

        # command_add bytes: clone record 1, swap its callback path
        dump = proxy.request_ir_command_dump(dev, command_id=1, timeout=10.0)
        device_class = "wifi_roku" if IS_X1 else "wifi_ip"
        normalized = normalize_dump_to_blobs(
            dump, resolve_device_class=lambda _d: device_class, fallback_device_id=dev
        )
        rows = [r for r in (normalized or {}).get("commands") or [] if int(r.get("command_id") or 0) == 1]
        template = rows[0].get("decoded") if rows else None
        filled = []
        for step in plan.steps:
            if step.kind == "command_add":
                cid = int(step.payload["command_id"])
                index, press = LAW[cid]
                restore = clone_wifi_record_for_add(
                    template or {},
                    template_tail=proxy._build_launch_action_path(device_id=dev, command_index=0, press_type="short"),
                    new_tail=proxy._build_launch_action_path(device_id=dev, command_index=index, press_type=press),
                    command_id=cid,
                )
                check(f"clone record bytes for id {cid}", restore is not None, f"template={bool(template)}")
                if restore is not None:
                    step = replace(step, payload={**step.payload, "restore_data": restore})
            filled.append(step)
        plan = replace(plan, steps=tuple(filled))

        t0 = time.time()
        result = proxy.run_wifi_inplace_plan(plan)
        artifacts["plan_secs"] = round(time.time() - t0, 1)
        artifacts["plan_result"] = result
        check("in-place plan ran", isinstance(result, dict) and result.get("status") == "success",
              f"{(result or {}).get('status')} {(result or {}).get('message') or ''} in {artifacts['plan_secs']} s")

        table = fresh_commands(proxy, dev)
        artifacts["table_after_plan"] = table
        check("table after plan is {1,3,11,21,25,31}", set(table) == set(slots), f"ids={sorted(table)}")
        check("label at id 25 == 'S15'", project(table.get(25, "")) == "S15", f"got={table.get(25)!r}")
        artifacts["key_sort_after_plan"] = key_sort(proxy, dev)

        device_entry, act_entries = read_baseline(proxy, dev, acts)
        after = baseline_snapshot_from_bundle(device_entry, act_entries)
        refs = after.activities.get(act_a)
        artifacts["after"] = {
            "power": [after.power_on_command_id, after.power_off_command_id],
            "inputs": list(after.input_command_ids),
            "activity_refs": None if refs is None else {
                "favorites": dict(refs.favorites), "bindings": list(refs.bindings),
                "input_ordinal": refs.input_ordinal, "member_count": refs.member_count,
            },
            "device_bindings": list(after.device_bindings),
        }
        check(f"device is a member of activity {act_a}", refs is not None)
        if refs is not None:
            check("favorite on id 21", 21 in refs.favorites, f"favorites={dict(refs.favorites)}")
            check(f"activity binding 0x{button:02X} short 21 / long 31", (button, 21, 31) in refs.bindings,
                  f"bindings={list(refs.bindings)}")
            if not IS_X1:
                check("activity input ordinal 1", refs.input_ordinal == 1, f"ordinal={refs.input_ordinal}")
        check(f"device-page binding 0x{button:02X} short 21 / long 31", (button, 21, 31) in after.device_bindings,
              f"device_bindings={list(after.device_bindings)}")
        if not IS_X1:
            check("power rows on 21 / 1", (after.power_on_command_id, after.power_off_command_id) == (21, 1),
                  f"power={[after.power_on_command_id, after.power_off_command_id]}")
            check("input list is [25]", list(after.input_command_ids) == [25], f"inputs={list(after.input_command_ids)}")

        for cid in (1, 11, 21, 25, 31):
            index, press = LAW[cid]
            fire(proxy, listener, dev, cid, [path(index, press)])
        fire(proxy, listener, dev, 2, [])

        if not IS_X1 and not NO_ACT:
            print(f"activity {act_a}: off, then on (expect power-on id 21 + input id 25), then off (expect id 1)")
            proxy.send_command(act_a, ButtonName.POWER_OFF)
            time.sleep(10.0)
            listener.clear()
            proxy.send_command(act_a, ButtonName.POWER_ON)
            started_activity = True
            time.sleep(20.0)
            on_paths = [h["path"] for h in listener.snapshot()]
            listener.clear()
            proxy.send_command(act_a, ButtonName.POWER_OFF)
            started_activity = False
            time.sleep(15.0)
            off_paths = [h["path"] for h in listener.snapshot()]
            artifacts["activity_on_paths"] = on_paths
            artifacts["activity_off_paths"] = off_paths
            check("activity start fires power-on id 21", path(10, "short") in on_paths, f"got={on_paths}")
            check("activity start fires input id 25", path(14, "short") in on_paths, f"got={on_paths}")
            check("activity stop fires power-off id 1", path(0, "short") in off_paths, f"got={off_paths}")

        if PAUSE_SECS:
            print("remote sync, then a pause to look at the remote")
            proxy.resync_remote(HUB_VERSION)
            for remaining in range(max(PAUSE_SECS, 90), 0, -15):
                print(f"  cleanup in {remaining} s...", flush=True)
                time.sleep(min(15, remaining))
finally:
    if started_activity and act_a is not None:
        proxy.send_command(act_a, ButtonName.POWER_OFF)
        time.sleep(5.0)
    if dev is not None:
        print(f"\ncleanup: delete_device(0x{dev:02X})")
        try:
            devs_after = None
            deadline = time.time() + 60
            while time.time() < deadline:
                proxy.delete_device(dev)
                time.sleep(2.0)
                devs_after = device_ids(proxy)
                if dev not in devs_after:
                    break
            check("cleanup: device catalog back to baseline", devs_after == devs_before,
                  f"before={sorted(devs_before)} after={sorted(devs_after or set())}")
            if act_a is not None and act_a_before is not None:
                act_after = proxy.backup_activity(act_a)
                members_before = sorted(int(m) for m in act_a_before.get("referenced_source_device_ids") or [])
                members_after = sorted(int(m) for m in (act_after or {}).get("referenced_source_device_ids") or [])
                check(f"cleanup: activity {act_a} members back to baseline", members_before == members_after,
                      f"before={members_before} after={members_after}")
                binds_before = sorted((int(r.get("button_id") or 0), int(r.get("device_id") or 0))
                                      for r in act_a_before.get("button_bindings") or [])
                binds_after = sorted((int(r.get("button_id") or 0), int(r.get("device_id") or 0))
                                     for r in (act_after or {}).get("button_bindings") or [])
                check(f"cleanup: activity {act_a} bindings back to baseline", binds_before == binds_after,
                      f"before={len(binds_before)} after={len(binds_after)}")
        except Exception as exc:  # noqa: BLE001
            check("cleanup", False, str(exc))
    listener.stop()
    artifacts["checks"] = [{"label": l, "ok": ok, "detail": d} for l, ok, d in checks]
    print("artifacts:", save_json(f"bench350-{TAG}", artifacts))
    proxy.stop()
    print("disconnected")

failed = [c for c in checks if not c[1]]
print(f"\n{len(checks) - len(failed)}/{len(checks)} checks passed")
sys.exit(1 if failed else 0)
