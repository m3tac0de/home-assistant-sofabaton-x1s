"""Issue #335 fix: live check of the power writers that now write both rows.

bench_345 proved the hub skips a device's POWER_OFF on activity off when
the device has no POWER_ON row, and that an empty POWER_ON row fixes it.
The fix writes an unset button as an empty row in the X1S/X2 create path
and in the in-place power step. This bench drives the fixed code:

  V1  create_wifi_device(power_on=None, power_off=2, inputs=[3])
      -> both rows on the hub; one cycle delivers the OFF.
  V2  in-place power step {on: 1, off: 2} -> ON, input and OFF delivered.
  V3  in-place {on: None, off: 2} -> ON row empty, ON silent, OFF delivered.
  V4  in-place {on: None, off: None} -> both rows empty, no power callback,
      input still fires (the device stays a member).
  P1  report-only probe of the remaining gap: a second device created with
      no power at all, then the in-place step sets OFF only (no 0x41 idle
      enable, which the in-place path never sends). Does the OFF fire?

Cleanup deletes both bench devices and canon-compares the activity.

Usage:
    python bench_346_power_fix_verify.py <ip> <X1|X1S> <tag> <act>
"""

from __future__ import annotations

import copy
import json
import sys
import time

from bench_common import connect, save_json, setup_logging
from bench_wifi_listener import BenchWifiListener, local_ip_toward

from x1slib.protocol_const import ButtonName

HOST, HUB_VERSION, TAG, ACT = sys.argv[1], sys.argv[2], sys.argv[3], int(sys.argv[4], 0)
LISTENER_PORT = 8060
SLOT_NAMES = ["Bench One", "Bench Two", "Bench Three", "Bench Four", "Bench Five"]
INPUT_ID = 3

log_path = setup_logging(f"wifi-c346-fixverify-{TAG}")
print(f"logging to {log_path}")
checks: list[tuple[str, bool, str]] = []


def check(label: str, ok: bool, detail: str = "") -> None:
    checks.append((label, bool(ok), detail))
    print(f"  {'OK  ' if ok else 'FAIL'} {label}" + (f" - {detail}" if detail else ""))


def canon(payload: dict) -> str:
    def strip(node):
        if isinstance(node, dict):
            return {k: strip(v) for k, v in node.items() if k not in ("captured_at", "fetched_at")}
        if isinstance(node, list):
            return [strip(v) for v in node]
        return node

    return json.dumps(strip(copy.deepcopy(payload)), sort_keys=True)


def defs() -> list[dict]:
    return [
        {"display_name": n, "trigger_name": n, "press_type": "short", "command_index": i}
        for i, n in enumerate(SLOT_NAMES)
    ]


bench_ip = local_ip_toward(HOST)
listener = BenchWifiListener(LISTENER_PORT, mode="ok").start()
print(f"listener on {bench_ip}:{LISTENER_PORT}")
proxy = connect(HOST, HUB_VERSION)
artifacts: dict = {"host": HOST, "act": ACT, "phases": {}}
created: list[int] = []
pre_act = None
try:
    action_id = proxy._stable_hub_action_id()
    pre_act = proxy.backup_activity(ACT)
    if not isinstance(pre_act, dict):
        raise SystemExit("activity pre-capture failed")

    def path(dev: int, cmd_id: int) -> str:
        return f"/launch/{action_id}/{dev}/{cmd_id - 1}/short"

    def wait_current(expected: int | None, timeout: float = 12.0) -> bool:
        deadline = time.time() + timeout
        while time.time() < deadline:
            current = proxy.state.current_activity
            if (expected is None and current != ACT) or (expected is not None and current == expected):
                return True
            time.sleep(0.5)
        return False

    def transition(key: int, expected: int | None) -> list[str]:
        listener.clear()
        proxy.send_command(ACT, key)
        if not wait_current(expected):
            proxy.send_command(ACT, key)
            wait_current(expected)
        time.sleep(10)
        return sorted({h["path"] for h in listener.snapshot()})

    def cycle(name: str) -> tuple[list[str], list[str]]:
        on = transition(ButtonName.POWER_ON, ACT)
        off = transition(ButtonName.POWER_OFF, None)
        print(f"{name}: start callbacks={on} off callbacks={off}")
        return on, off

    def power_rows(dev: int) -> dict[int, list]:
        macros = (proxy.backup_device(dev) or {}).get("macros") or []
        return {int(m.get("button_id")): [int(s.get("command_id")) for s in m.get("steps") or []] for m in macros}

    def power_step(dev: int, on, off) -> bool:
        ok = proxy._sync_step_wifi_power_config(
            {"device_id": dev, "power_on_command_id": on, "power_off_command_id": off}
        )
        check(f"power step dev={dev} on={on} off={off} accepted", ok)
        return ok

    if proxy.state.current_activity == ACT:
        transition(ButtonName.POWER_OFF, None)

    # V1: fixed create, OFF only
    result = proxy.create_wifi_device(
        device_name="Bench Wifi C346", commands=defs(), request_port=LISTENER_PORT,
        brand_name="m3-benchwifi-c346fixverify0", power_on_command_id=None,
        power_off_command_id=2, input_command_ids=[INPUT_ID],
    )
    check("GATE: create (OFF only)", bool(result) and result.get("status") == "success", f"{result}")
    if not result or result.get("status") != "success":
        raise SystemExit("create failed")
    dev = int(result["device_id"])
    created.append(dev)
    check("GATE: add to activity", bool(proxy.add_device_to_activity(ACT, dev, input_cmd_id=INPUT_ID)))
    rows = power_rows(dev)
    artifacts["phases"]["V1_rows"] = rows
    check("V1: both rows on the hub, ON empty", rows.get(198) == [] and rows.get(199) == [2], f"{rows}")
    on, off = cycle("V1")
    artifacts["phases"]["V1"] = {"on": on, "off": off}
    check("V1: OFF delivered", path(dev, 2) in off)

    # V2: in-place ON + OFF
    power_step(dev, 1, 2)
    rows = power_rows(dev)
    on, off = cycle("V2")
    artifacts["phases"]["V2"] = {"rows": rows, "on": on, "off": off}
    check("V2: rows 1/2", rows.get(198) == [1] and rows.get(199) == [2], f"{rows}")
    check("V2: ON + input on start", {path(dev, 1), path(dev, INPUT_ID)} <= set(on), f"{on}")
    check("V2: OFF delivered", path(dev, 2) in off)

    # V3: clear ON
    power_step(dev, None, 2)
    rows = power_rows(dev)
    on, off = cycle("V3")
    artifacts["phases"]["V3"] = {"rows": rows, "on": on, "off": off}
    check("V3: ON row cleared", rows.get(198) == [] and rows.get(199) == [2], f"{rows}")
    check("V3: ON silent, input fires", path(dev, 1) not in on and path(dev, INPUT_ID) in on, f"{on}")
    check("V3: OFF delivered", path(dev, 2) in off)

    # V4: clear both
    power_step(dev, None, None)
    rows = power_rows(dev)
    on, off = cycle("V4")
    artifacts["phases"]["V4"] = {"rows": rows, "on": on, "off": off}
    check("V4: both rows empty", rows.get(198) == [] and rows.get(199) == [], f"{rows}")
    check("V4: input still fires (still a member)", path(dev, INPUT_ID) in on, f"{on}")
    check("V4: no power callbacks", path(dev, 1) not in on and path(dev, 2) not in off, f"{on} {off}")

    # P1: probe the idle-enable gap (report-only)
    result = proxy.create_wifi_device(
        device_name="Bench Wifi C346b", commands=defs(), request_port=LISTENER_PORT,
        brand_name="m3-benchwifi-c346probe00000", input_command_ids=[INPUT_ID],
    )
    if result and result.get("status") == "success":
        dev_b = int(result["device_id"])
        created.append(dev_b)
        proxy.add_device_to_activity(ACT, dev_b, input_cmd_id=INPUT_ID)
        idle_before = proxy.get_idle_behavior(dev_b, fetch_if_missing=True)[0]
        time.sleep(3)
        power_step(dev_b, None, 2)
        idle_after = proxy.get_idle_behavior(dev_b, fetch_if_missing=True)[0]
        on, off = cycle("P1")
        fired = path(dev_b, 2) in off
        artifacts["phases"]["P1"] = {"idle_before": idle_before, "idle_after": idle_after,
                                     "rows": power_rows(dev_b), "on": on, "off": off, "off_fired": fired}
        print(f"P1 (report-only): idle {idle_before}->{idle_after}, OFF fired={fired}")
    else:
        artifacts["phases"]["P1"] = {"create_failed": result}
        print("P1 create failed; probe skipped")
finally:
    try:
        if proxy.state.current_activity == ACT:
            proxy.send_command(ACT, ButtonName.POWER_OFF)
            time.sleep(8)
        for dev in created:
            print(f"cleanup: delete_device({dev})...")
            artifacts.setdefault("deletes", {})[dev] = proxy.delete_device(dev)
            time.sleep(5)
        post = proxy.backup_activity(ACT)
        same = isinstance(post, dict) and isinstance(pre_act, dict) and canon(post) == canon(pre_act)
        check("cleanup: activity back to baseline (report-only)", same)
    except Exception as exc:  # noqa: BLE001 - best effort, keep the artifacts
        print(f"cleanup error: {exc!r}")
        artifacts["cleanup_error"] = repr(exc)
    listener.stop()
    artifacts["checks"] = [{"label": l, "ok": ok, "detail": d} for l, ok, d in checks]
    print("artifacts saved:", save_json(f"wifi-c346-fixverify-{TAG}", artifacts))
    proxy.stop()
    print("disconnected")
