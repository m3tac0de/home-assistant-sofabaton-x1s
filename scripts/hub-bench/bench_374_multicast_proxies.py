"""Bench 374: two real hubs behind one proxy host, each at a multicast address.

Follows bench 373: the iOS app merges its hub list by IP address, so proxies
on one host show up as a single hub (issue #194). Here every proxied hub
announces its own multicast group in its mDNS record, and the proxy joins
those groups on UDP 8102. The app's CALL_ME goes to the group; the proxy
connects back over TCP from this PC's own address, as it does today.

Question: do the apps accept that connect-back, coming from another address
than the one announced? Result 2026-12-30: iOS (4.1.7) does not. It accepts the
TCP connection, sends nothing and hangs up in under a second, while the same X1
announced at this PC's own address opens normally. Android was not tried.

Differences from the shipped proxy, all patched in here and nothing in the
library: the announced address, the joined groups, and no NOTIFY_ME reply
(those leave from the host's one address, so iOS would merge them again).

The bench itself only identifies the hubs. Whatever the app does in a session
goes to the real hub, so look around, but change nothing.

The hubs' Home Assistant entries must be disabled while this runs.

    .venv-py313\\Scripts\\python.exe scripts\\hub-bench\\bench_374_multicast_proxies.py --minutes 20

``--own-address X1`` announces that hub at this PC's own address instead, as
the shipped proxy does: the control. Creating ``out/stop_374`` ends the run
early and cleanly, with the hubs released and the mDNS records withdrawn.
"""

from __future__ import annotations

import argparse
import logging
import socket
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from bench_common import BENCH_DIR, setup_logging  # noqa: E402  (aliases the library as x1slib)
from x1slib import notify_demuxer  # noqa: E402
from x1slib.x1_proxy import X1Proxy  # noqa: E402

# (label, address, model, multicast group, TXT record)
HUBS = (
    (
        "X1",
        "192.168.2.105",
        "X1",
        "239.255.81.11",
        {"NAME": "TEST X1", "MAC": "cb383539684b", "HVER": "1", "AVER": "17", "NO": "20210609"},
    ),
    (
        "X1S",
        "192.168.2.151",
        "X1S",
        "239.255.81.12",
        {"NAME": "TEST X1S", "MAC": "e26a44861b45", "HVER": "2", "AVER": "5", "NO": "20221120"},
    ),
)


def say(text: str) -> None:
    print(f"{time.strftime('%H:%M:%S')} {text}", flush=True)


def host_ip() -> str:
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as sock:
        sock.connect((HUBS[0][1], 9))
        return sock.getsockname()[0]


class GroupProxy(X1Proxy):
    """The library's proxy, announcing a multicast group as its address."""

    group = ""
    _announcing = False

    def _start_mdns(self) -> bool:
        self._announcing = True
        try:
            return super()._start_mdns()
        finally:
            self._announcing = False

    def get_routed_local_ip(self) -> str:
        return self.group if self._announcing else super().get_routed_local_ip()


def patch_demuxer(ip: str, groups: list[str]) -> None:
    open_socket = notify_demuxer.NotifyDemuxer._open_socket

    def open_and_join(self):
        sock = open_socket(self)
        for group in groups:
            member = socket.inet_aton(group) + socket.inet_aton(ip)
            sock.setsockopt(socket.IPPROTO_IP, socket.IP_ADD_MEMBERSHIP, member)
        return sock

    notify_demuxer.NotifyDemuxer._open_socket = open_and_join
    notify_demuxer.NotifyDemuxer._handle_notify_me = lambda self, *args: None


class Events(logging.Handler):
    """Print the few log lines worth following live, count app frames."""

    KEEP = ("CALL_ME from", "connected -> APP", "hub disconnected", "[MDNS] registered", "app connect", "client")

    def __init__(self) -> None:
        super().__init__(logging.INFO)
        self.last = ""

    def emit(self, record: logging.LogRecord) -> None:
        text = record.getMessage()
        if text != self.last and any(part in text for part in self.KEEP):
            self.last = text
            say(text)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--minutes", type=float, default=20.0, help="stops by itself after this long")
    parser.add_argument("--own-address", default="", choices=("", "X1", "X1S"), help="hub to announce at this PC's address")
    args = parser.parse_args()
    stop_file = BENCH_DIR / "stop_374"
    stop_file.unlink(missing_ok=True)

    ip = host_ip()
    log_path = setup_logging("bench_374_multicast")
    logging.getLogger().addHandler(Events())
    hubs = [(label, host, model, ip if label == args.own_address else group, txt) for label, host, model, group, txt in HUBS]
    patch_demuxer(ip, [hub[3] for hub in hubs if hub[3] != ip])

    proxies: list[GroupProxy] = []
    try:
        for label, host, model, group, txt in hubs:
            proxy = GroupProxy(host, hub_version=model, mdns_txt=dict(txt), mdns_instance=f"{label}-HUB-TEST")
            proxy.group = group
            proxies.append(proxy)
            proxy.start()
        for proxy, (label, host, model, group, txt) in zip(proxies, hubs):
            deadline = time.monotonic() + 45
            while not proxy.can_issue_commands() and time.monotonic() < deadline:
                time.sleep(0.25)
            if not proxy.can_issue_commands() or not proxy.identify_hub():
                say(f"FAILED {label} at {host}: not connected or not identified")
                return 1
            proxy.update_discovery_identity(mdns_txt=dict(txt), hub_version=model)
            proxy.on_client_state_change(
                lambda connected, label=label: say(f"{label}: app {'CONNECTED' if connected else 'not connected'}")
            )
            say(f"{label}: hub connected, model {proxy.hub_version}, announced as {txt['NAME']!r} at {group}")
        say(f"READY on {ip}, {args.minutes:g} min, log {log_path}")
        deadline = time.monotonic() + args.minutes * 60
        while time.monotonic() < deadline and not stop_file.exists():
            time.sleep(0.5)
    except KeyboardInterrupt:
        pass
    finally:
        for proxy in proxies:
            proxy.stop()
        say("STOPPED, hubs released")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
