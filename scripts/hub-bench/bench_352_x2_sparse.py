"""bench_352: X2 sandbox runs for the Wifi capacity plan (issue #343, G2 + G3).

Plan: docs/internal/wifi-capacity-plan.md section 5. The X2 is in daily
use: this bench only makes and deletes its own `J `-named devices, writes
no activity and sends no remote sync.

    mqtt  G2 over MQTT: create a wifi_mqtt device with ids 1-3 (no power),
          then one production in-place plan: add 11, 21, 25, 31, delete 2,
          power-on 21 / power-off 1, input [25], a device-page VOL_UP short
          21 / long 31. Reads back the table, the idle mode (the power
          enable fix: 4 -> 1), power rows, input list, then fires 1, 11,
          21, 25, 31 and expects key_id == command id on <MAC>/up; id 2
          publishes nothing. Then POWER_ON / POWER_OFF on the device itself
          as a diagnostic.
    cap   G3: a wifi_mqtt device with 100 records (50 short + 50 long),
          fires 50, 51, 90, 100 over MQTT; then an HTTP device with 100
          records, fires 90 and 100 over HTTP.

Usage (the X2's HA entry disabled first, see ha_entry.py):
    .venv-py313\\Scripts\\python.exe scripts\\hub-bench\\bench_352_x2_sparse.py <mqtt|cap>
"""

from __future__ import annotations

import json
import sys
import time
from dataclasses import replace

from bench_common import connect, save_json, setup_logging
from bench_mqtt_client import MiniMqttSubscriber
from bench_wifi_listener import BenchWifiListener, local_ip_toward

from x1slib.backup_export import normalize_dump_to_blobs
from x1slib.commands import hub_command_label
from x1slib.protocol_const import ButtonName
from x1slib.wifi_inplace_plan import (
    ManagedWifiSnapshot,
    WifiCommandSlot,
    baseline_snapshot_from_bundle,
    build_wifi_inplace_plan,
    clone_wifi_record_for_add,
)

HOST, HUB_VERSION = "192.168.2.123", "X2"
MAC = "FC012C39D390"
BROKER, BROKER_USER, BROKER_PASS = "192.168.2.77", "test", "test"
PART = sys.argv[1].lower() if len(sys.argv) > 1 else ""
if PART not in ("mqtt", "cap"):
    raise SystemExit("usage: bench_352_x2_sparse.py <mqtt|cap>")
LISTENER_PORT = 8060
BRAND_NAME = "m3-benchwifi-x2sparse00001"

log_path = setup_logging(f"bench352-{PART}")
print(f"logging to {log_path}")
checks: list[tuple[str, bool, str]] = []
artifacts: dict = {"part": PART}


def check(label: str, ok: bool, detail: str = "") -> bool:
    checks.append((label, bool(ok), detail))
    print(f"  {'OK  ' if ok else 'FAIL'} {label}" + (f" - {detail}" if detail else ""), flush=True)
    return bool(ok)


def project(label: str) -> str:
    try:
        return hub_command_label(label, HUB_VERSION)
    except ValueError:
        return str(label or "").strip()


def fresh_commands(proxy, dev: int, timeout: float = 30.0) -> dict[int, str]:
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
    proxy._refresh_catalog("devices", timeout=20.0)
    time.sleep(0.8)
    return {int(d) for d in proxy.state.entities("device")}


def mqtt_fire(proxy, sub, dev: int, key: int, expect: int | None, window: float = 6.0) -> None:
    sub.clear()
    proxy.send_command(dev, key)
    time.sleep(window)
    got = []
    for hit in sub.snapshot():
        try:
            body = json.loads(hit["payload"])
        except ValueError:
            continue
        if int(body.get("device_id", -1)) == dev:
            got.append(int(body.get("key_id", -1)))
    artifacts.setdefault("mqtt_fires", {})[str(key)] = got
    want = [] if expect is None else [expect]
    check(f"press 0x{key:02X} on dev 0x{dev:02X} publishes key_id {want or 'nothing'}", got == want, f"got={got}")


def delete(proxy, dev: int) -> None:
    print(f"cleanup: delete_device(0x{dev:02X})")
    deadline = time.time() + 90
    while time.time() < deadline:
        proxy.delete_device(dev)
        time.sleep(3.0)
        if dev not in device_ids(proxy):
            return


sub = MiniMqttSubscriber(BROKER, username=BROKER_USER, password=BROKER_PASS).start()
granted = sub.subscribe([f"{MAC}/up"])
listener = BenchWifiListener(LISTENER_PORT, mode="ok").start() if PART == "cap" else None
proxy = connect(HOST, HUB_VERSION)
made: list[int] = []
devs_before: set[int] = set()
try:
    check("broker subscription granted", all(code != 0x80 for code in granted), f"granted={granted}")
    devs_before = device_ids(proxy)
    artifacts["devices_before"] = sorted(devs_before)
    print(f"baseline: {sorted(devs_before)}")

    if PART == "mqtt":
        t0 = time.time()
        result = proxy.create_wifi_mqtt_device(
            device_name="J Sparse MQTT",
            commands=[{"display_name": f"S{i + 1}", "press_type": "short", "command_index": i} for i in range(3)],
            brand_name=BRAND_NAME,
        )
        dev = int(result["device_id"]) & 0xFF if result else None
        if not check("MQTT create with ids 1-3", dev is not None, f"{result} in {round(time.time() - t0, 1)} s"):
            raise SystemExit("create failed")
        made.append(dev)
        time.sleep(3.0)
        table = fresh_commands(proxy, dev)
        check("table after create is {1, 2, 3}", set(table) == {1, 2, 3}, f"ids={sorted(table)}")
        mode, _known = proxy.fetch_idle_behavior(dev, timeout=3.0)
        artifacts["idle_after_create"] = mode
        print(f"idle mode after create: {mode}")

        baseline = baseline_snapshot_from_bundle(proxy.backup_device(dev, include_blobs=False), [])
        slots = {
            1: WifiCommandSlot(1, "S1"),
            3: WifiCommandSlot(3, "S3"),
            11: WifiCommandSlot(11, "S1 Long Press", press_type="long"),
            21: WifiCommandSlot(21, "S11"),
            25: WifiCommandSlot(25, "S15"),
            31: WifiCommandSlot(31, "S11 Long Press", press_type="long"),
        }
        button = int(ButtonName.VOL_UP)
        desired = ManagedWifiSnapshot(
            device_id=dev,
            device_name=baseline.device_name,
            brand=baseline.brand,
            power_on_command_id=21,
            power_off_command_id=1,
            input_command_ids=(25,),
            slots=slots,
            device_bindings=((button, 21, 31),),
        )
        plan = build_wifi_inplace_plan(baseline, desired, deployed=None, label_key=project)
        if not check("planner gives a plan", not plan.is_fallback, str(plan.fallback_reason or "")):
            raise SystemExit("planner fallback")
        dump = proxy.request_ir_command_dump(dev, command_id=1, timeout=10.0)
        normalized = normalize_dump_to_blobs(dump, resolve_device_class=lambda _d: "wifi_mqtt", fallback_device_id=dev)
        rows = [r for r in (normalized or {}).get("commands") or [] if int(r.get("command_id") or 0) == 1]
        template = rows[0].get("decoded") if rows else None
        steps = []
        for step in plan.steps:
            print(f"    step {step.kind}: {step.payload.get('command_id', '')}")
            if step.kind == "command_add":
                cid = int(step.payload["command_id"])
                restore = clone_wifi_record_for_add(template or {}, template_tail="", new_tail="", command_id=cid)
                check(f"clone record bytes for id {cid}", restore is not None, f"template={bool(template)}")
                if restore is not None:
                    step = replace(step, payload={**step.payload, "restore_data": restore})
            steps.append(step)
        artifacts["plan"] = [{"kind": s.kind, "command_id": s.payload.get("command_id")} for s in steps]
        t0 = time.time()
        result = proxy.run_wifi_inplace_plan(replace(plan, steps=tuple(steps)))
        check("in-place plan ran", isinstance(result, dict) and result.get("status") == "success",
              f"{(result or {}).get('status')} {(result or {}).get('message') or ''} in {round(time.time() - t0, 1)} s")
        time.sleep(2.0)

        table = fresh_commands(proxy, dev)
        artifacts["table_after_plan"] = table
        check("table after plan is {1,3,11,21,25,31}", set(table) == set(slots), f"ids={sorted(table)}")
        for cid, slot in slots.items():
            check(f"label at id {cid} == {slot.label!r}", project(table.get(cid, "")) == project(slot.label),
                  f"got={table.get(cid)!r}")
        mode, _known = proxy.fetch_idle_behavior(dev, force_refresh=True, timeout=3.0)
        artifacts["idle_after_plan"] = mode
        check("idle mode after setting power is 1 (power enable fix)", mode == 1, f"mode={mode}")
        after = baseline_snapshot_from_bundle(proxy.backup_device(dev, include_blobs=False), [])
        check("power rows on 21 / 1", (after.power_on_command_id, after.power_off_command_id) == (21, 1),
              f"power={[after.power_on_command_id, after.power_off_command_id]}")
        check("input list is [25]", list(after.input_command_ids) == [25], f"inputs={list(after.input_command_ids)}")
        check(f"device-page binding 0x{button:02X} short 21 / long 31", (button, 21, 31) in after.device_bindings,
              f"device_bindings={list(after.device_bindings)}")

        for cid in (1, 11, 21, 25, 31):
            mqtt_fire(proxy, sub, dev, cid, cid)
        mqtt_fire(proxy, sub, dev, 2, None)
        # diagnostic: the device's own power keys run its power rows
        mqtt_fire(proxy, sub, dev, ButtonName.POWER_ON, 21)
        mqtt_fire(proxy, sub, dev, ButtonName.POWER_OFF, 1)

    else:
        print("\nG3 MQTT: 50 short + 50 long records")
        defs = [{"display_name": f"C{i + 1:02d}", "press_type": "short", "command_index": i} for i in range(50)]
        defs += [{"display_name": f"C{i + 1:02d} Long", "press_type": "long", "command_index": i} for i in range(50)]
        t0 = time.time()
        result = proxy.create_wifi_mqtt_device(device_name="J Cap MQTT", commands=defs, brand_name=BRAND_NAME)
        dev = int(result["device_id"]) & 0xFF if result else None
        artifacts["mqtt_create_secs"] = round(time.time() - t0, 1)
        if check("MQTT create with 100 records", dev is not None, f"{result} in {artifacts['mqtt_create_secs']} s"):
            made.append(dev)
            time.sleep(3.0)
            table = fresh_commands(proxy, dev, timeout=60.0)
            check("MQTT table is 1..100", set(table) == set(range(1, 101)),
                  f"count={len(table)} min={min(table) if table else None} max={max(table) if table else None}")
            for cid in (50, 51, 90, 100):
                mqtt_fire(proxy, sub, dev, cid, cid)

        print("\nG3 HTTP: 50 short + 50 long records")
        t0 = time.time()
        result = proxy.create_wifi_device(
            device_name="J Cap HTTP", commands=defs, request_port=LISTENER_PORT, brand_name=BRAND_NAME,
            send_remote_sync=False,
        )
        dev_h = int(result["device_id"]) & 0xFF if result else None
        artifacts["http_create_secs"] = round(time.time() - t0, 1)
        if check("HTTP create with 100 records", dev_h is not None, f"{result} in {artifacts['http_create_secs']} s"):
            made.append(dev_h)
            time.sleep(3.0)
            table = fresh_commands(proxy, dev_h, timeout=60.0)
            check("HTTP table is 1..100", set(table) == set(range(1, 101)),
                  f"count={len(table)} min={min(table) if table else None} max={max(table) if table else None}")
            action_id = proxy._stable_hub_action_id()
            for cid, (idx, press) in {90: (39, "long"), 100: (49, "long"), 50: (49, "short")}.items():
                listener.clear()
                proxy.send_command(dev_h, cid)
                time.sleep(10.0)
                paths = [h["path"] for h in listener.snapshot()]
                want = [f"/launch/{action_id}/{dev_h}/{idx}/{press}"]
                check(f"HTTP fire id {cid} -> {want[0]}", paths == want, f"got={paths}")
finally:
    for dev in made:
        delete(proxy, dev)
    if made:
        after = device_ids(proxy)
        check("cleanup: device catalog back to baseline", after == devs_before,
              f"before={sorted(devs_before)} after={sorted(after)}")
    if listener is not None:
        listener.stop()
    sub.stop()
    artifacts["checks"] = [{"label": l, "ok": ok, "detail": d} for l, ok, d in checks]
    print("artifacts:", save_json(f"bench352-{PART}", artifacts))
    proxy.stop()
    print("disconnected")

failed = [c for c in checks if not c[1]]
print(f"\n{len(checks) - len(failed)}/{len(checks)} checks passed")
sys.exit(1 if failed else 0)
