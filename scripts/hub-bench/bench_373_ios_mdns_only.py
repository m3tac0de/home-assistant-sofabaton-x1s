"""Bench 373: does the iOS app find several proxied hubs through mDNS alone?

Background (issue #194): iOS lists one hub when several proxies run on one
host. Our proxy answers the app's UDP NOTIFY_ME broadcast and advertises over
mDNS; the 2025-11 finding was that iOS ignores mDNS. App 4.1.7 shows an
"mDNS discovery" check, so this bench separates the two paths.

No hub is involved. This PC advertises three made-up hubs the way the proxy
does (one host, UDP 8102, the HA_PROXY mark, so Home Assistant ignores them)
and logs what the app sends to UDP 8102:

    mdns   mDNS only; NOTIFY_ME is logged and never answered
    both   mDNS plus the NOTIFY_ME replies the proxy sends today
    ports  mDNS only, each hub on its own UDP port (8102, 8103, 8104)
    addrs  mDNS only, each hub at its own address from ``--addresses``; pick
           unused ones. Nothing answers there: this is about the list only.
           A multicast group (239.x) in the list is joined, and "self" is
           this PC, so a tapped hub's CALL_ME can still arrive

``--order CBA`` announces the hubs in another order, a few seconds apart, to
tell "the first one wins" from "only an X1 is shown".

Read the app's hub list in each mode. The Android app finds hubs through mDNS,
so it is the control: it should list all three TEST hubs in both modes.
Tapping a TEST hub fails to connect; its CALL_ME is logged with the MAC it
names.

    .venv-py313\\Scripts\\python.exe scripts\\hub-bench\\bench_373_ios_mdns_only.py mdns
    .venv-py313\\Scripts\\python.exe scripts\\hub-bench\\bench_373_ios_mdns_only.py both
"""

from __future__ import annotations

import argparse
import ipaddress
import select
import socket
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import bench_common  # noqa: E402,F401  (aliases the library as x1slib)
from x1slib.hub_versions import (  # noqa: E402
    PROXY_TXT_KEY,
    PROXY_TXT_VALUE,
    mdns_service_type_for_props,
)
from x1slib.notify_demuxer import (  # noqa: E402
    NOTIFY_ME_PAYLOAD,
    NotifyDemuxer,
    NotifyRegistration,
    _broadcast_ip,
)
from x1slib.protocol_const import OP_CALL_ME, SYNC0, SYNC1  # noqa: E402
from zeroconf import IPVersion, ServiceInfo, Zeroconf  # noqa: E402

APP_PORT = 8100
HUB_PORT = 8102

# Locally administered MACs, so none can be a real hub. The last bytes follow
# the pattern of real X1 (4b) and X1S (45) hubs.
FAKE_HUBS = (
    ("X1-HUB-TESTA1", {"NAME": "TEST A (X1)", "MAC": "02000000a14b", "HVER": "1", "AVER": "17", "NO": "20210609"}),
    ("X1S-HUB-TESTB2", {"NAME": "TEST B (X1S)", "MAC": "02000000b245", "HVER": "2", "AVER": "5", "NO": "20221120"}),
    ("X2-HUB-TESTC3", {"NAME": "TEST C (X2)", "MAC": "02000000c390", "HVER": "3", "AVER": "10", "NO": "20221120"}),
)


def say(text: str) -> None:
    print(f"{time.strftime('%H:%M:%S')} {text}", flush=True)


def local_ip() -> str:
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as sock:
        sock.connect(("192.168.2.1", 9))
        return sock.getsockname()[0]


def registrations() -> list[NotifyRegistration]:
    """The fake hubs as the proxy registers its own, for identical replies."""

    from x1slib.hub_versions import classify_hub_version

    out = []
    for instance, txt in FAKE_HUBS:
        mac = NotifyDemuxer._extract_mac_bytes(txt)
        version = classify_hub_version(txt)
        device_id, hint = NotifyDemuxer._build_device_identifiers(mac, version)
        out.append(
            NotifyRegistration(
                instance, "0.0.0.0", dict(txt), version, HUB_PORT, lambda *a: None, mac, device_id, hint
            )
        )
    return out


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("mode", choices=("mdns", "both", "ports", "addrs"))
    parser.add_argument("--minutes", type=float, default=10.0, help="stops by itself after this long")
    parser.add_argument("--addresses", default="", help="addrs mode: three unused addresses, comma separated")
    parser.add_argument("--order", default="ABC", help="announce order, for example CBA or just C")
    args = parser.parse_args()

    ip = local_ip()
    hosts = [ip] * len(FAKE_HUBS)
    if args.mode == "addrs":
        hosts = [ip if part.strip() == "self" else part.strip() for part in args.addresses.split(",")]
        if len(set(hosts)) != len(FAKE_HUBS):
            parser.error("addrs mode needs three different --addresses")
    order = [("ABC".index(letter), letter) for letter in args.order.upper()]
    ports = {i: HUB_PORT + (i if args.mode == "ports" else 0) for i, _ in order}
    socks: dict[int, socket.socket] = {}
    for hub_port in sorted({HUB_PORT, *ports.values()}):
        sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        sock.setsockopt(socket.SOL_SOCKET, socket.SO_BROADCAST, 1)
        sock.bind(("0.0.0.0", hub_port))
        socks[hub_port] = sock
    for host in hosts:
        if ipaddress.ip_address(host).is_multicast:
            member = socket.inet_aton(host) + socket.inet_aton(ip)
            socks[HUB_PORT].setsockopt(socket.IPPROTO_IP, socket.IP_ADD_MEMBERSHIP, member)

    regs = registrations()
    replies = NotifyDemuxer(HUB_PORT)  # only its frame builder is used
    names = {bytes(reg.mac_bytes): reg.mdns_txt["NAME"] for reg in regs}

    zc = Zeroconf(ip_version=IPVersion.V4Only)
    seen: dict[tuple[str, str], int] = {}
    last_reply: dict[str, float] = {}
    try:
        for step, (i, _letter) in enumerate(order):
            instance, txt = FAKE_HUBS[i]
            if step and args.order.upper() != "ABC":
                time.sleep(2.0)
            service = mdns_service_type_for_props(txt)
            zc.register_service(
                ServiceInfo(
                    type_=service,
                    name=f"{instance}.{service}",
                    addresses=[socket.inet_aton(hosts[i])],
                    port=ports[i],
                    properties={**txt, PROXY_TXT_KEY: PROXY_TXT_VALUE},
                    server=f"{instance}.local.",
                )
            )
        answer = "answered like the proxy does" if args.mode == "both" else "logged, never answered"
        shown = ", ".join(f"{letter}={hosts[i]}:{ports[i]}" for i, letter in order)
        say(f"READY mode={args.mode} on {ip}: TEST hubs {shown} on mDNS, NOTIFY_ME {answer}, {args.minutes:g} min")

        deadline = time.monotonic() + args.minutes * 60
        while time.monotonic() < deadline:
            ready, _, _ = select.select(list(socks.values()), [], [], 0.5)
            if not ready:
                continue
            sock = ready[0]
            at = sock.getsockname()[1]
            try:
                pkt, (src, port) = sock.recvfrom(2048)
            except OSError as exc:  # Windows reports an ICMP refusal here
                say(f"receive error, still listening: {exc}")
                continue

            if pkt == NOTIFY_ME_PAYLOAD:
                key = (src, "NOTIFY_ME")
                seen[key] = seen.get(key, 0) + 1
                if seen[key] == 1:
                    say(f"NOTIFY_ME from {src}:{port} on {at} (further ones are counted only)")
                if args.mode == "both" and time.monotonic() - last_reply.get(src, 0.0) >= 2.0:
                    last_reply[src] = time.monotonic()
                    for reg in regs:
                        sock.sendto(replies._build_notify_reply(reg), (_broadcast_ip(src), APP_PORT))
            elif len(pkt) >= 16 and pkt[0] == SYNC0 and pkt[1] == SYNC1 and (pkt[2] << 8 | pkt[3]) == OP_CALL_ME:
                hint = bytes(pkt[4:10])
                key = (src, "CALL_ME")
                seen[key] = seen.get(key, 0) + 1
                app = f"{socket.inet_ntoa(pkt[10:14])}:{int.from_bytes(pkt[14:16], 'big')}"
                say(f"CALL_ME from {src}:{port} on {at} for {names.get(hint, 'UNKNOWN')} (mac {hint.hex(':')}), app tcp {app}")
            else:
                say(f"other packet from {src}:{port} on {at}: {pkt[:32].hex(' ')}")
    except KeyboardInterrupt:
        pass
    finally:
        zc.unregister_all_services()
        zc.close()
        for sock in socks.values():
            sock.close()
        say("STOPPED " + (", ".join(f"{k[0]} {k[1]} x{n}" for k, n in sorted(seen.items())) or "nothing received"))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
