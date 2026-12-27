"""bench_353: capture the official app's command reorder through the proxy (command sort C0).

Plan: docs/internal/command-sort-plan.md, gate C0. Starts an app-facing
proxy against the hub (same method as bench_101 for activity order), reads
every device's command order (``0x0162 [dev]`` -> family 0x63) while we
still hold control, then idles while the user attaches the official app and
reorders a few commands of one device. Every relayed frame lands in the
frame log. The run finishes by itself once the app has detached and stayed
away for 20 s (or on the stop file, or after 20 minutes), re-reads every
device's order and reports the devices whose order changed, with their
command names.

Usage (the hub's HA entry disabled first, see ha_entry.py):
    .venv-py313\\Scripts\\python.exe scripts\\hub-bench\\bench_353_command_sort_capture.py <ip> <X1|X1S|X2> <tag>
"""

from __future__ import annotations

import sys
import time

import bench_common
from bench_common import save_json, setup_logging
from x1slib.discovery import discover_hubs  # noqa: E402
from x1slib.hub_versions import HVER_BY_HUB_VERSION  # noqa: E402
from x1slib.x1_proxy import X1Proxy  # noqa: E402

DETACH_GRACE_S = 20.0
MAX_RUN_S = 20 * 60


def device_ids(proxy: X1Proxy) -> dict[int, str]:
    proxy._refresh_catalog("devices", timeout=20.0)
    time.sleep(0.8)
    return {int(d): str(v.get("name") or "") for d, v in proxy.state.entities("device").items()}


def sort_pairs(msg_hex: str) -> list[tuple[int, int]]:
    """(command_id, position) pairs from a cached 0x63 body (bench_350: plain
    pairs from the first byte)."""
    body = bytes.fromhex(msg_hex.replace(" ", "")) if msg_hex else b""
    return [(body[i], body[i + 1]) for i in range(0, len(body) - 1, 2)]


def read_sorts(proxy: X1Proxy, devices: dict[int, str]) -> dict[int, str]:
    out: dict[int, str] = {}
    for dev in sorted(devices):
        try:
            result = proxy.fetch_device_key_sort(dev)
        except Exception as exc:  # noqa: BLE001 - diagnostic read
            out[dev] = f"error: {exc}"
            continue
        out[dev] = str((result or {}).get("msg_hex") or "")
    return out


def command_names(proxy: X1Proxy, dev: int) -> dict[int, str]:
    proxy.state.commands.pop(dev, None)
    proxy._commands_complete.discard(dev)
    proxy.get_commands_for_entity(dev, fetch_if_missing=True)
    deadline = time.time() + 30.0
    while time.time() < deadline and dev not in proxy._commands_complete:
        time.sleep(0.3)
    cmds, _ready = proxy.get_commands_for_entity(dev, fetch_if_missing=False)
    return {
        int(cid) & 0xFF: str((e.get("name") or e.get("label")) if isinstance(e, dict) else e or "")
        for cid, e in dict(cmds or {}).items()
    }


def main() -> None:
    if len(sys.argv) < 4:
        print(__doc__)
        raise SystemExit(2)
    host, hub_version, tag = sys.argv[1], sys.argv[2], sys.argv[3]
    log_path = setup_logging(f"cmdsort-capture-{tag}")
    print(f"frame log: {log_path}", flush=True)

    mdns_txt: dict[str, str] = {}
    mdns_instance = "X1-HUB-PROXY"
    try:
        for hub in discover_hubs(timeout=6.0, include_proxies=False):
            if hub.host == host:
                mdns_txt, mdns_instance = dict(hub.txt), hub.name
                print(f"mDNS identity: {hub.name}", flush=True)
                break
    except Exception as err:  # noqa: BLE001
        print(f"discovery failed ({err}); advertising with defaults", flush=True)
    mdns_txt.setdefault("HVER", HVER_BY_HUB_VERSION[hub_version])

    proxy = X1Proxy(host, hub_version=hub_version, proxy_enabled=True, diag_dump=True, diag_parse=True,
                    mdns_txt=mdns_txt, mdns_instance=mdns_instance)
    proxy.start()
    artifacts: dict = {"host": host, "hub_version": hub_version, "tag": tag}
    try:
        deadline = time.time() + 60.0
        while time.time() < deadline and not proxy.can_issue_commands():
            time.sleep(0.5)
        if not proxy.can_issue_commands() or not proxy.identify_hub():
            raise RuntimeError("hub not controllable / not identified within 60 s")
        deadline = time.time() + 15.0
        while time.time() < deadline and not proxy.has_banner_identity():
            proxy.fetch_banner_info()
            time.sleep(1.0)
        if not proxy.has_banner_identity():
            raise RuntimeError("no banner identity; cannot advertise")
        info = proxy.get_banner_info()
        model = info.get("model") or proxy.hub_version
        txt = dict(proxy.mdns_txt)
        if HVER_BY_HUB_VERSION.get(model):
            txt["HVER"] = HVER_BY_HUB_VERSION[model]
        if str(info.get("name") or "").strip():
            txt["NAME"] = str(info.get("name")).strip()
        proxy.update_discovery_identity(mdns_txt=txt, hub_version=model)
        if not proxy._adv_started:
            raise RuntimeError("mDNS advertisement did not start")
        print(f"advertising as {proxy.mdns_instance}", flush=True)

        devices = device_ids(proxy)
        artifacts["devices"] = devices
        before = read_sorts(proxy, devices)
        artifacts["sorts_before"] = before
        print(f"{len(devices)} devices; command order read for each:", flush=True)
        for dev, name in sorted(devices.items()):
            pairs = sort_pairs(before.get(dev, "")) if not before.get(dev, "").startswith("error") else []
            print(f"  0x{dev:02X} {name!r}: {len(pairs)} entries", flush=True)

        print("=" * 70, flush=True)
        print("READY: connect the official app, reorder a few commands of ONE", flush=True)
        print("device, then close the app. This run ends by itself 20 s later.", flush=True)
        print("=" * 70, flush=True)
        stop_file = bench_common.BENCH_DIR / f"STOP-{tag}"
        stop_file.unlink(missing_ok=True)
        started = time.time()
        app_attached, ever_attached, detached_at = False, False, None
        while time.time() - started < MAX_RUN_S:
            if stop_file.exists():
                stop_file.unlink(missing_ok=True)
                print("stop file seen", flush=True)
                break
            attached = not proxy.can_issue_commands()
            if attached != app_attached:
                app_attached = attached
                ever_attached = ever_attached or attached
                detached_at = None if attached else time.time()
                print(f"[{time.strftime('%H:%M:%S')}] app {'ATTACHED' if attached else 'DETACHED'}", flush=True)
            if ever_attached and not app_attached and detached_at and time.time() - detached_at > DETACH_GRACE_S:
                print("app gone for 20 s; finishing", flush=True)
                break
            time.sleep(0.5)
        artifacts["app_attached"] = ever_attached

        wait_until = time.time() + 30.0
        while time.time() < wait_until and not proxy.can_issue_commands():
            time.sleep(0.5)
        devices_after = device_ids(proxy)
        after = read_sorts(proxy, devices_after)
        artifacts["sorts_after"] = after
        changed = sorted(d for d in set(before) | set(after) if before.get(d) != after.get(d))
        artifacts["changed"] = changed
        print(f"devices whose command order changed: {[f'0x{d:02X}' for d in changed]}", flush=True)
        for dev in changed:
            names = command_names(proxy, dev)
            artifacts.setdefault("names", {})[str(dev)] = names
            for label, msg in (("before", before.get(dev, "")), ("after", after.get(dev, ""))):
                pairs = sort_pairs(msg) if msg and not msg.startswith("error") else []
                order = [f"{names.get(cid, '?')}({cid})@{pos}" for cid, pos in sorted(pairs, key=lambda p: p[1])]
                print(f"  0x{dev:02X} {label}: {msg}", flush=True)
                print(f"       by position: {order}", flush=True)
    finally:
        print("artifacts:", save_json(f"cmdsort-capture-{tag}", artifacts), flush=True)
        proxy.stop()
        print(f"done. frame log: {log_path}", flush=True)


if __name__ == "__main__":
    main()
