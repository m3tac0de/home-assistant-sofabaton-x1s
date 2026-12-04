"""Issue #335: does an OFF-only Wifi device fire its power-off on activity off?

The reporter (X1S, 0.7.2) set only an OFF command on a Wifi Commands
device. The X1S/X2 power writer skips the unset POWER_ON row, so the
device carries a POWER_OFF row and no POWER_ON row at all. Activity off
never fires the OFF command. The app's own "off only" shape (seen in the
reporter's older backup) carries an EMPTY POWER_ON row plus POWER_OFF,
with power_style 3 in the head.

Every earlier bench set both ON and OFF (bench_83, bench_107 deliver the
OFF fine), so this A/B isolates the missing row:

  A  create_wifi_device(power_on=None, power_off=2, inputs=[3]) as today;
     two idle->ACT->idle cycles; record callbacks + the hub's tracked
     power_state byte (device row body[28]) after each transition.
  B  write an empty POWER_ON row (the X1 path's form); two more cycles.
  C  only if B still misses the OFF: rewrite the head with power_style 3
     (the app's shape); two more cycles.

Cleanup deletes the bench device (the hub cascade strips the activity
refs) and canon-compares the activity against its baseline (report-only).

ACT must be idle at start and reference at least one other device.

Usage:
    python bench_345_power_off_only.py <ip> <X1|X1S> <tag> recon
    python bench_345_power_off_only.py <ip> <X1|X1S> <tag> run <act>
"""

from __future__ import annotations

import copy
import json
import sys
import time

from bench_common import connect, save_json, setup_logging
from bench_wifi_listener import BenchWifiListener, local_ip_toward

from x1slib.devices import parse_device_record
from x1slib.protocol_const import ButtonName

HOST = sys.argv[1]
HUB_VERSION = sys.argv[2]
TAG = sys.argv[3]
MODE = sys.argv[4]
ACT = int(sys.argv[5], 0) if len(sys.argv) > 5 else None

LISTENER_PORT = 8060
DEVICE_NAME = "Bench Wifi C345"
BRAND_NAME = "m3-benchwifi-c345offonly000"
SLOT_NAMES = ["Bench One", "Bench Two", "Bench Three", "Bench Four", "Bench Five"]
POWER_OFF_ID = 2
INPUT_ID = 3

log_path = setup_logging(f"wifi-c345-offonly-{TAG}")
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


def referenced_devices(payload) -> set[int]:
    out: set[int] = set()

    def walk(node) -> None:
        if isinstance(node, dict):
            value = node.get("device_id")
            if isinstance(value, int):
                out.add(value)
            for child in node.values():
                walk(child)
        elif isinstance(node, list):
            for child in node:
                walk(child)

    walk(payload)
    return out


def refresh_devices(proxy) -> None:
    proxy.request_devices()
    deadline = time.time() + 20
    while time.time() < deadline:
        _, ready = proxy.get_devices(force_refresh=False)
        if ready:
            return
        time.sleep(0.5)


def head(proxy, dev_id: int):
    row = dict((proxy.state.devices or {}).get(dev_id) or {})
    body = row.get("raw_body") or b""
    try:
        return parse_device_record(bytes(body), hub_version=HUB_VERSION)
    except ValueError:
        return None


def head_summary(proxy, dev_id: int) -> dict:
    refresh_devices(proxy)
    cfg = head(proxy, dev_id)
    if cfg is None:
        return {"parse": "failed"}
    return {
        "power_state": cfg.power_state,
        "power_mode": cfg.power_mode,
        "power_style": cfg.power_style,
        "tail_marker": cfg.tail_marker,
        "input_mode": cfg.input_mode,
        "idle_behavior": proxy.get_idle_behavior(dev_id, fetch_if_missing=True)[0],
    }


def device_macros(proxy, dev_id: int) -> list:
    payload = proxy.backup_device(dev_id) or {}
    return payload.get("macros") or []


proxy = connect(HOST, HUB_VERSION)

if MODE == "recon":
    try:
        refresh_devices(proxy)
        print("devices:")
        for did, row in sorted((proxy.state.devices or {}).items()):
            cfg = head(proxy, did)
            print(f"  {did:3d} {row.get('name')!r} power_state={getattr(cfg, 'power_state', '?')}")
        proxy.request_activities()
        deadline = time.time() + 15
        acts = {}
        while time.time() < deadline:
            acts, ready = proxy.get_activities(force_refresh=False)
            if ready:
                break
            time.sleep(0.5)
        print("activities:")
        for aid, row in sorted((acts or {}).items()):
            payload = proxy.backup_activity(aid) or {}
            print(f"  {aid:3d} {row.get('name')!r} state={row.get('state')!r} refs={sorted(referenced_devices(payload))}")
        print("current_activity:", proxy.state.current_activity)
    finally:
        proxy.stop()
    raise SystemExit(0)

if ACT is None:
    raise SystemExit("run mode needs <act>")

bench_ip = local_ip_toward(HOST)
listener = BenchWifiListener(LISTENER_PORT, mode="ok").start()
print(f"listener on {bench_ip}:{LISTENER_PORT} mode=ok")

artifacts: dict = {"host": HOST, "hub_version": HUB_VERSION, "bench_ip": bench_ip, "act": ACT, "cycles": []}
dev = None
pre_act = None
try:
    action_id = proxy._stable_hub_action_id()
    pre_act = proxy.backup_activity(ACT)
    if not isinstance(pre_act, dict):
        raise SystemExit(f"pre-capture failed for activity 0x{ACT:02X}")
    members = sorted(referenced_devices(pre_act))
    print(f"activity 0x{ACT:02X} references {members}")
    if not members:
        raise SystemExit("activity references no devices; refusing (the delete sweep would GC it)")
    artifacts["pre_activity"] = pre_act

    def wait_current(expected: int | None, timeout: float = 12.0) -> bool:
        deadline = time.time() + timeout
        while time.time() < deadline:
            current = proxy.state.current_activity
            if (expected is None and current != ACT) or (expected is not None and current == expected):
                return True
            time.sleep(0.5)
        return False

    def path(cmd_id: int) -> str:
        return f"/launch/{action_id}/{dev}/{cmd_id - 1}/short"

    def transition(label: str, key: int, expected: int | None, settle: float = 10.0) -> dict:
        listener.clear()
        print(f"{label}: send_command(0x{ACT:02X}, 0x{key:02X})...")
        proxy.send_command(ACT, key)
        landed = wait_current(expected)
        if not landed:
            print("  no realtime state change; re-sending once...")
            proxy.send_command(ACT, key)
            landed = wait_current(expected)
        time.sleep(settle)
        hits = sorted({h["path"] for h in listener.snapshot()})
        shape = head_summary(proxy, dev)
        entry = {"label": label, "landed": landed, "current_after": proxy.state.current_activity, "hits": hits, "head": shape}
        print(f"  -> landed={landed} current={proxy.state.current_activity} callbacks={hits} power_state={shape.get('power_state')}")
        return entry

    def run_cycles(phase: str, count: int = 2) -> bool:
        delivered_all = True
        for n in range(1, count + 1):
            on = transition(f"{phase}{n} idle -> ACT", ButtonName.POWER_ON, ACT)
            off = transition(f"{phase}{n} ACT -> idle", ButtonName.POWER_OFF, None)
            fired = path(POWER_OFF_ID) in off["hits"]
            delivered_all = delivered_all and fired
            artifacts["cycles"].append({"phase": phase, "n": n, "on": on, "off": off, "off_delivered": fired})
            print(f"  {phase}{n}: input on start={path(INPUT_ID) in on['hits']} OFF delivered={fired}")
        return delivered_all

    if proxy.state.current_activity == ACT:
        transition("pre-settle", ButtonName.POWER_OFF, None)

    print("create_wifi_device (OFF only: power_on=None, power_off=2, inputs [3])...")
    defs = [
        {"display_name": n, "trigger_name": n, "press_type": "short", "command_index": i}
        for i, n in enumerate(SLOT_NAMES)
    ]
    result = proxy.create_wifi_device(
        device_name=DEVICE_NAME,
        commands=defs,
        request_port=LISTENER_PORT,
        brand_name=BRAND_NAME,
        power_on_command_id=None,
        power_off_command_id=POWER_OFF_ID,
        input_command_ids=[INPUT_ID],
    )
    artifacts["create_result"] = result
    check("GATE: create", bool(result) and result.get("status") == "success", f"{result}")
    if not result or result.get("status") != "success":
        raise SystemExit("create failed")
    dev = int(result["device_id"])
    print(f"bench device id = {dev}")

    r = proxy.add_device_to_activity(ACT, dev, input_cmd_id=INPUT_ID)
    check("GATE: add to activity", bool(r), f"{r}")
    if not r:
        raise SystemExit("add_device_to_activity failed")

    artifacts["A_head"] = head_summary(proxy, dev)
    artifacts["A_macros"] = device_macros(proxy, dev)
    print("A head:", artifacts["A_head"])
    print("A device macros:", json.dumps(artifacts["A_macros"]))
    act_now = proxy.backup_activity(ACT) or {}
    artifacts["A_activity_macros"] = act_now.get("macros")
    a_ok = run_cycles("A")
    artifacts["A_off_delivered_all"] = a_ok

    print("B: writing an empty POWER_ON row...")
    proxy.reset_ack_queues()
    step = proxy._send_step(
        step_name="bench-empty-power-on",
        family=0x12,
        payload=proxy._build_device_power_binding_payload(device_id=dev, button_id=ButtonName.POWER_ON, command_id=None),
        ack_opcode=0x0112,
        ack_first_byte=ButtonName.POWER_ON,
        ack_fallback_opcodes=(0x0103,),
    )
    check("GATE: empty POWER_ON row accepted", step.ok, f"{step}")
    artifacts["B_head"] = head_summary(proxy, dev)
    artifacts["B_macros"] = device_macros(proxy, dev)
    print("B head:", artifacts["B_head"])
    print("B device macros:", json.dumps(artifacts["B_macros"]))
    b_ok = run_cycles("B") if step.ok else False
    artifacts["B_off_delivered_all"] = b_ok

    c_ok = None
    if not b_ok:
        print("C: head rewrite with power_style 3...")
        refresh_devices(proxy)
        cfg = head(proxy, dev)
        payload = proxy._build_wifi_device_payload(
            device_name=DEVICE_NAME,
            ip_address=bench_ip,
            state_byte=0x01,
            device_id=dev,
            ip_device=True,
            brand_name=BRAND_NAME,
            wifi_power_state=(cfg.power_mode, 3, cfg.tail_marker),
        )
        step = proxy._send_step(step_name="bench-head-style3", family=0x08, payload=payload, ack_opcode=0x0103)
        check("GATE: head rewrite accepted", step.ok, f"{step}")
        artifacts["C_head"] = head_summary(proxy, dev)
        print("C head:", artifacts["C_head"])
        c_ok = run_cycles("C") if step.ok else False
    artifacts["C_off_delivered_all"] = c_ok

    check("A (OFF only, as deployed today) delivers OFF", a_ok)
    check("B (+ empty POWER_ON row) delivers OFF", b_ok)
    if c_ok is not None:
        check("C (+ power_style 3) delivers OFF", c_ok)
finally:
    try:
        if proxy.state.current_activity == ACT:
            proxy.send_command(ACT, ButtonName.POWER_OFF)
            time.sleep(8)
        if dev is not None:
            print(f"cleanup: delete_device({dev})...")
            artifacts["delete_result"] = proxy.delete_device(dev)
            time.sleep(5)
            post = proxy.backup_activity(ACT)
            same = isinstance(post, dict) and isinstance(pre_act, dict) and canon(post) == canon(pre_act)
            artifacts["post_matches_baseline"] = same
            check("cleanup: activity back to baseline (report-only)", same)
    except Exception as exc:  # noqa: BLE001 - best effort, keep the artifacts
        print(f"cleanup error: {exc!r}")
        artifacts["cleanup_error"] = repr(exc)
    listener.stop()
    artifacts["checks"] = [{"label": l, "ok": ok, "detail": d} for l, ok, d in checks]
    print("artifacts saved:", save_json(f"wifi-c345-offonly-{TAG}", artifacts))
    proxy.stop()
    print("disconnected")
