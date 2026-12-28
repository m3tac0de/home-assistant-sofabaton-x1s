"""bench_359: a Wifi command on a button's long press only (issue #343, Q6).

Plan: docs/internal/wifi-commands-redesign-plan.md, Q6 (before R3).

The new Wifi Commands model lets a command sit on a button's long press
without anything on the short press. The deploy then writes a binding row
with an empty short leg (command 0, code 0) and a bound long leg. Bench BP2
(2026-09-30, bench_286) showed the X1S keeps such a row with an IR device.
This bench asks the rest:

- does the X1 keep the row too (read-back), on an activity page and on a
  device page, written by the production writer ``command_to_button``;
- does a physical long press fire the Wifi command (one callback), and
  does a short press of that button stay silent;
- control rows: GREEN short + long (both legs fire their own command) and
  YELLOW short only (held: the HTTP repeat rate, for the R2 hold window).

A throwaway Wifi Device "Bench LP Only" (5 records, brand key
``benchwifi``) and a throwaway activity of the same name; both deleted by
``cleanup``.

Result 2026-12-28 (docs/protocol/live-hub-testing.md): the X1S stores an
empty short leg on the device itself as command 1 and fires it; a short leg
of all zeros (device 0) is silent on both hubs. ROWS now carry both forms.

Steps (HA entry of the hub disabled first, see ha_entry.py):
    python bench_359_long_press_only_wifi.py listen <seconds>   (background)
    python bench_359_long_press_only_wifi.py setup <x1|x1s>
    python bench_359_long_press_only_wifi.py member <x1|x1s>    (if the add failed)
    python bench_359_long_press_only_wifi.py variants <x1|x1s>  (other empty-leg forms)
    ... presses on the physical remote ...
    python bench_359_long_press_only_wifi.py cleanup <x1|x1s>
"""

from __future__ import annotations

import json
import shutil
import sys
import time
from pathlib import Path

from bench_common import BENCH_DIR, connect, save_json, setup_logging
from bench_wifi_listener import BenchWifiListener, local_ip_toward

from x1slib.commands import hub_command_label
from x1slib.protocol_const import ButtonName

HOSTS = {"x1": ("192.168.2.105", "X1"), "x1s": ("192.168.2.151", "X1S"), "x2": ("192.168.2.123", "X2")}
LISTENER_PORT = 8060
# The X2 is in daily use: sandbox `J ` names only, nothing else touched.
NAMES = {"x1": "Bench LP Only", "x1s": "Bench LP Only", "x2": "J Bench LP"}
RECOVERY_DIR = Path.home() / "x1s-bench-recovery"
VOLATILE_KEYS = {"captured_at", "fetched_at", "power_state", "state", "_progress_total_steps"}
BRAND_NAME = "m3-benchwifi-lponly0000001"
RED, GREEN, YELLOW, BLUE = (int(ButtonName.RED), int(ButtonName.GREEN),
                            int(ButtonName.YELLOW), int(ButtonName.BLUE))
# record id -> (callback index, label); create numbers records 1..N in order
RECORDS = {
    1: (0, "LP Red"),
    2: (1, "Green Long"),
    3: (2, "Green Short"),
    4: (3, "Yellow Short"),
    5: (4, "Blue LP Dev"),
    6: (5, "Blue LP Act"),
}
# (page, button, short command, long command, short device); page "act" or
# "dev"; short device "dev" = the Wifi Device, "none" = device 0. Round 1 on
# the X1S showed an empty short leg on the Wifi Device (command 0) is stored
# as command 1 and fires it; device 0 stays silent. RED keeps the round-1
# encoding, the BLUE rows use device 0.
ROWS = [
    ("act", RED, 0, 1, "dev"),
    ("act", GREEN, 3, 2, "dev"),
    ("act", YELLOW, 4, 0, "dev"),
    ("act", BLUE, 0, 6, "none"),
    ("dev", BLUE, 0, 5, "none"),
]
BUTTON_NAMES = {RED: "RED", GREEN: "GREEN", YELLOW: "YELLOW", BLUE: "BLUE"}

checks: list[tuple[str, bool, str]] = []


def check(label: str, ok: bool, detail: str = "") -> bool:
    checks.append((label, bool(ok), detail))
    print(f"  {'OK  ' if ok else 'FAIL'} {label}" + (f" - {detail}" if detail else ""), flush=True)
    return bool(ok)


def state_path(hub: str):
    return BENCH_DIR / f"bench359-{hub}-state.json"


def finish(tag: str, artifacts: dict) -> int:
    artifacts["checks"] = [{"label": l, "ok": ok, "detail": d} for l, ok, d in checks]
    print("artifacts:", save_json(tag, artifacts))
    failed = [c for c in checks if not c[1]]
    print(f"\n{len(checks) - len(failed)}/{len(checks)} checks passed")
    return 1 if failed else 0


def catalog_ids(proxy, kind: str) -> set[int]:
    proxy._refresh_catalog("devices" if kind == "device" else "activities", timeout=15.0)
    time.sleep(0.6)
    return {int(i) for i in proxy.state.entities(kind)}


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


def structural_backup(proxy, tag: str) -> dict:
    t0 = time.time()
    bundle = proxy.backup_hub_bundle(include_blobs=False) or {}
    path = save_json(tag, bundle)
    print(f"  structural backup {path.name}: {len(bundle.get('devices') or [])} devices, "
          f"{len(bundle.get('activities') or [])} activities in {time.time() - t0:.0f} s")
    return bundle


def _strip(value):
    if isinstance(value, dict):
        return {k: _strip(v) for k, v in value.items() if k not in VOLATILE_KEYS}
    if isinstance(value, list):
        return [_strip(v) for v in value]
    return value


def _entities(bundle: dict, kind: str) -> dict[int, dict]:
    out = {}
    for entry in bundle.get(kind) or []:
        head = entry.get("device") or {}
        if str(head.get("name") or "").startswith("J "):
            continue
        out[int(head.get("device_id") or 0)] = _strip(entry)
    return out


def compare_bundles(before: dict, after: dict) -> list[str]:
    """Differences outside the sandbox `J ` entities."""
    problems = []
    for kind in ("devices", "activities"):
        b, a = _entities(before, kind), _entities(after, kind)
        if set(b) != set(a):
            problems.append(f"{kind}: ids before {sorted(b)} after {sorted(a)}")
        for ent in sorted(set(b) & set(a)):
            if b[ent] != a[ent]:
                keys = sorted(k for k in set(b[ent]) | set(a[ent]) if b[ent].get(k) != a[ent].get(k))
                problems.append(f"{kind} {ent}: differs in {keys}")
    return problems


def read_row(proxy, page: str, owner: int, button: int) -> tuple[dict | None, list]:
    proxy.clear_entity_cache(owner, clear_buttons=True, clear_favorites=True)
    time.sleep(1.0)
    back = (proxy.backup_device(owner, include_blobs=False) if page == "dev"
            else proxy.backup_activity(owner)) or {}
    exported = [r for r in back.get("button_bindings") or [] if int(r.get("button_id") or 0) == button]
    raw = (proxy.state.button_details.get(owner) or {}).get(button)
    return (dict(raw) if isinstance(raw, dict) else raw), exported


# --------------------------------------------------------------------- listen
def run_listen(seconds: float) -> int:
    listener = BenchWifiListener(LISTENER_PORT, mode="ok").start()
    print(f"listening on {local_ip_toward(HOSTS['x1s'][0])}:{LISTENER_PORT} for {seconds:.0f} s", flush=True)
    seen = 0
    start = time.time()
    last_at: dict[str, float] = {}
    try:
        while time.time() - start < seconds:
            hits = listener.snapshot()
            for hit in hits[seen:]:
                at = float(hit.get("at") or time.time())
                path = str(hit.get("path") or "")
                gap = at - last_at[path] if path in last_at else None
                last_at[path] = at
                stamp = time.strftime("%H:%M:%S", time.localtime(at)) + f".{int((at % 1) * 1000):03d}"
                gap_s = f" gap={gap:.3f}s" if gap is not None else ""
                print(f"{stamp} {hit.get('method')} {path} from {hit.get('client')}{gap_s}", flush=True)
            seen = len(hits)
            time.sleep(0.05)
    finally:
        listener.stop()
    print("listener stopped", flush=True)
    return 0


# ---------------------------------------------------------------------- setup
def run_setup(hub: str) -> int:
    host, version = HOSTS[hub]
    print(f"logging to {setup_logging(f'bench359-setup-{hub}')}")
    artifacts: dict = {"hub": hub, "hub_version": version}
    state: dict = {"hub": hub}
    name = NAMES[hub]
    proxy = connect(host, version)
    try:
        if hub == "x2":
            structural_backup(proxy, f"bench359-{hub}-before")
            RECOVERY_DIR.mkdir(exist_ok=True)
            shutil.copy2(BENCH_DIR / f"bench359-{hub}-before.json", RECOVERY_DIR / f"bench359-{hub}-before.json")
        state["devices_before"] = sorted(catalog_ids(proxy, "device"))
        state["activities_before"] = sorted(catalog_ids(proxy, "activity"))
        state["action_id"] = proxy._stable_hub_action_id()
        print(f"baseline devices {state['devices_before']} activities {state['activities_before']}")

        result = proxy.create_wifi_device(
            device_name=name,
            commands=[{"display_name": label, "press_type": "short", "command_index": idx}
                      for _cid, (idx, label) in sorted(RECORDS.items())],
            request_port=LISTENER_PORT,
            brand_name=BRAND_NAME,
            power_on_command_id=None,
            power_off_command_id=None,
            input_command_ids=None,
            send_remote_sync=False,
        )
        ok = bool(result) and result.get("status") == "success"
        if not check("create Wifi Device", ok, str(result)):
            new = catalog_ids(proxy, "device") - set(state["devices_before"])
            state["device_id"] = min(new) if new else None
            return 1
        dev = int(result["device_id"]) & 0xFF
        state["device_id"] = dev
        save_json(f"bench359-{hub}-state", state)

        table = fresh_commands(proxy, dev)
        artifacts["table"] = table
        check("records are ids 1..5", set(table) == set(RECORDS), f"ids={sorted(table)}")
        for cid, (_idx, label) in RECORDS.items():
            got = table.get(cid, "")
            want = hub_command_label(label, version)
            check(f"record {cid} label {label!r}", got.strip() == want.strip(), f"got={got!r}")

        made = proxy.create_activity(name)
        if not check("create activity", bool(made) and made.get("status") == "success", str(made)):
            return 1
        act = int(made["activity_id"]) & 0xFF
        state["activity_id"] = act
        save_json(f"bench359-{hub}-state", state)
        added = None
        for _attempt in range(3):
            # the create's remote sync can swallow the first add
            time.sleep(5.0)
            added = proxy.add_device_to_activity(act, dev)
            if added is not None:
                break
        check("add device to activity", added is not None, str(added))
        print(f"device 0x{dev:02X}, activity 0x{act:02X}")

        for page, button, short_cmd, long_cmd, short_kind in ROWS:
            owner = act if page == "act" else dev
            tag = f"{page} {BUTTON_NAMES[button]}"
            res = proxy.command_to_button(
                owner, button, dev if short_kind == "dev" else 0, short_cmd,
                long_press_device_id=dev if long_cmd else None,
                long_press_command_id=long_cmd or None,
            )
            check(f"{tag}: write (short {short_cmd}, long {long_cmd}) acked", res is not None, str(res))

        for page, button, short_cmd, long_cmd, short_kind in ROWS:
            owner = act if page == "act" else dev
            tag = f"{page} {BUTTON_NAMES[button]}"
            raw, exported = read_row(proxy, page, owner, button)
            artifacts.setdefault("rows", {})[tag] = {"raw": raw, "exported": exported}
            print(f"  {tag} raw={raw} exported={exported}")
            raw = raw if isinstance(raw, dict) else {}
            want_dev = dev if short_kind == "dev" else 0
            check(f"{tag}: reads back short device {want_dev}", bool(raw) and int(raw.get("device_id") or 0) == want_dev,
                  f"got={raw.get('device_id')}")
            got_short = int(raw.get("command_id") or 0)
            got_long = int(raw.get("long_press_command_id") or 0)
            got_long_dev = int(raw.get("long_press_device_id") or 0)
            check(f"{tag}: reads back short {short_cmd}", bool(raw) and got_short == short_cmd, f"got={got_short}")
            check(f"{tag}: reads back long {long_cmd}", got_long == long_cmd
                  and (not long_cmd or got_long_dev == dev), f"got={got_long} dev={got_long_dev}")
            check(f"{tag}: backup export keeps the row", len(exported) == 1, f"rows={len(exported)}")

        synced = proxy.resync_remote(version)
        check("remote sync", bool(synced), str(synced))
        state["rows"] = [list(r) for r in ROWS]
        state["records"] = {str(k): list(v) for k, v in RECORDS.items()}
        save_json(f"bench359-{hub}-state", state)
    finally:
        proxy.stop()
        print("disconnected")
    return finish(f"bench359-setup-{hub}", artifacts)


# --------------------------------------------------------------------- member
def run_member(hub: str) -> int:
    """Add the device to the activity again (a create's remote sync can
    swallow the first add) and re-read the rows."""
    host, version = HOSTS[hub]
    print(f"logging to {setup_logging(f'bench359-member-{hub}')}")
    state = json.loads(state_path(hub).read_text(encoding="utf-8"))
    dev, act = int(state["device_id"]), int(state["activity_id"])
    artifacts: dict = {"hub": hub}
    proxy = connect(host, version)
    try:
        added = proxy.add_device_to_activity(act, dev)
        check("add device to activity", added is not None, str(added))
        members = (proxy.state.activity_members or {}).get(act)
        print(f"  members of 0x{act:02X}: {members}")
        for page, button, _short_cmd, long_cmd, _short_kind in ROWS:
            owner = act if page == "act" else dev
            tag = f"{page} {BUTTON_NAMES[button]}"
            raw, exported = read_row(proxy, page, owner, button)
            artifacts.setdefault("rows", {})[tag] = {"raw": raw, "exported": exported}
            print(f"  {tag} raw={raw}")
            raw = raw if isinstance(raw, dict) else {}
            check(f"{tag}: row still there, long {long_cmd}",
                  bool(raw) and int(raw.get("long_press_command_id") or 0) == long_cmd)
        synced = proxy.resync_remote(version)
        check("remote sync", bool(synced), str(synced))
    finally:
        proxy.stop()
        print("disconnected")
    return finish(f"bench359-member-{hub}", artifacts)


# ------------------------------------------------------------------- variants
def run_variants(hub: str) -> int:
    """Round 1 showed the hub turns an empty short leg (device = the Wifi
    Device, command 0) into command 1 and fires it on a short press. Try
    other empty-leg encodings on the same buttons and read back what the
    hub stores: short device 0 (RED, device-page BLUE) and short device =
    the activity itself (GREEN)."""
    host, version = HOSTS[hub]
    print(f"logging to {setup_logging(f'bench359-variants-{hub}')}")
    state = json.loads(state_path(hub).read_text(encoding="utf-8"))
    dev, act = int(state["device_id"]), int(state["activity_id"])
    variants = [
        ("act", RED, 0, 1, "short device 0"),
        ("act", GREEN, act, 2, "short device = activity"),
        ("dev", BLUE, 0, 5, "short device 0"),
    ]
    artifacts: dict = {"hub": hub, "variants": []}
    proxy = connect(host, version)
    try:
        for page, button, short_dev, long_cmd, label in variants:
            owner = act if page == "act" else dev
            tag = f"{page} {BUTTON_NAMES[button]} ({label})"
            res = proxy.command_to_button(owner, button, short_dev, 0,
                                          long_press_device_id=dev, long_press_command_id=long_cmd)
            check(f"{tag}: write acked", res is not None, str(res))
        for page, button, short_dev, long_cmd, label in variants:
            owner = act if page == "act" else dev
            tag = f"{page} {BUTTON_NAMES[button]} ({label})"
            raw, exported = read_row(proxy, page, owner, button)
            artifacts["variants"].append({"tag": tag, "raw": raw, "exported": exported})
            print(f"  {tag} raw={raw}")
            raw = raw if isinstance(raw, dict) else {}
            check(f"{tag}: long {long_cmd} kept", int(raw.get("long_press_command_id") or 0) == long_cmd)
            check(f"{tag}: short stored as written (dev {short_dev}, cmd 0)",
                  int(raw.get("device_id") or 0) == short_dev and int(raw.get("command_id") or 0) == 0,
                  f"dev={raw.get('device_id')} cmd={raw.get('command_id')}")
        synced = proxy.resync_remote(version)
        check("remote sync", bool(synced), str(synced))
    finally:
        proxy.stop()
        print("disconnected")
    return finish(f"bench359-variants-{hub}", artifacts)


# -------------------------------------------------------------------- devpage
def run_devpage(hub: str) -> int:
    """The X2's device page called nothing for a long-press-only row (short
    leg device 0) that its activity page fires. Control rows on the device
    page: YELLOW short only, GREEN short + long, RED the device-itself
    command-0 form; BLUE keeps the device-0 form."""
    host, version = HOSTS[hub]
    print(f"logging to {setup_logging(f'bench359-devpage-{hub}')}")
    state = json.loads(state_path(hub).read_text(encoding="utf-8"))
    dev = int(state["device_id"])
    rows = [(YELLOW, dev, 4, 0), (GREEN, dev, 3, 2), (RED, dev, 0, 1), (BLUE, 0, 0, 5)]
    artifacts: dict = {"hub": hub, "rows": {}}
    proxy = connect(host, version)
    try:
        for button, short_dev, short_cmd, long_cmd in rows[:3]:
            res = proxy.command_to_button(dev, button, short_dev, short_cmd,
                                          long_press_device_id=dev if long_cmd else None,
                                          long_press_command_id=long_cmd or None)
            check(f"dev {BUTTON_NAMES[button]}: write (short {short_dev}/{short_cmd}, long {long_cmd}) acked",
                  res is not None, str(res))
        for button, _short_dev, _short_cmd, long_cmd in rows:
            raw, exported = read_row(proxy, "dev", dev, button)
            artifacts["rows"][BUTTON_NAMES[button]] = {"raw": raw, "exported": exported}
            print(f"  dev {BUTTON_NAMES[button]} raw={raw}")
            raw = raw if isinstance(raw, dict) else {}
            check(f"dev {BUTTON_NAMES[button]}: row there with long {long_cmd}",
                  bool(raw) and int(raw.get("long_press_command_id") or 0) == long_cmd)
        synced = proxy.resync_remote(version)
        check("remote sync", bool(synced), str(synced))
    finally:
        proxy.stop()
        print("disconnected")
    return finish(f"bench359-devpage-{hub}", artifacts)


# -------------------------------------------------------------------- cleanup
def run_cleanup(hub: str) -> int:
    host, version = HOSTS[hub]
    print(f"logging to {setup_logging(f'bench359-cleanup-{hub}')}")
    state = json.loads(state_path(hub).read_text(encoding="utf-8"))
    proxy = connect(host, version)
    try:
        for key, kind in (("activity_id", "activity"), ("device_id", "device")):
            ent = state.get(key)
            if ent is None:
                continue
            deadline = time.time() + 60
            while time.time() < deadline:
                proxy.delete_device(int(ent))
                time.sleep(2.0)
                if int(ent) not in catalog_ids(proxy, kind):
                    break
            check(f"deleted {kind} 0x{int(ent):02X}", int(ent) not in catalog_ids(proxy, kind))
        devs = catalog_ids(proxy, "device")
        acts = catalog_ids(proxy, "activity")
        check("device catalog back to baseline", devs == set(state["devices_before"]),
              f"before={state['devices_before']} after={sorted(devs)}")
        check("activity catalog back to baseline", acts == set(state["activities_before"]),
              f"before={state['activities_before']} after={sorted(acts)}")
        synced = proxy.resync_remote(version)
        check("remote sync", bool(synced), str(synced))
        before_path = BENCH_DIR / f"bench359-{hub}-before.json"
        if hub == "x2" and before_path.exists():
            time.sleep(5.0)
            after = structural_backup(proxy, f"bench359-{hub}-after")
            before = json.loads(before_path.read_text(encoding="utf-8"))
            problems = compare_bundles(before, after)
            for line in problems:
                print(f"    {line}")
            check("X2 setup outside the sandbox unchanged", not problems, f"{len(problems)} differences")
    finally:
        proxy.stop()
        print("disconnected")
    return finish(f"bench359-cleanup-{hub}", {"hub": hub, "state": state})


if __name__ == "__main__":
    step = sys.argv[1] if len(sys.argv) > 1 else ""
    if step == "listen":
        sys.exit(run_listen(float(sys.argv[2]) if len(sys.argv) > 2 else 900))
    hub_arg = sys.argv[2].lower() if len(sys.argv) > 2 else ""
    runners = {"setup": run_setup, "member": run_member, "variants": run_variants, "devpage": run_devpage,
               "cleanup": run_cleanup}
    if step not in runners or hub_arg not in HOSTS:
        raise SystemExit(__doc__)
    sys.exit(runners[step](hub_arg))
