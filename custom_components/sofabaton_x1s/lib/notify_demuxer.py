from __future__ import annotations

import logging
import ipaddress
import socket
import sys
import struct
import threading
import time
from dataclasses import dataclass
from typing import Callable, Dict, Optional, Sequence

from . import network
from .hub_versions import HUB_VERSION_X1, HUB_VERSION_X1S, HUB_VERSION_X2, classify_hub_version
from .hub_logging import get_hub_logger
from .network import select_local_address as _select_local_address
from .protocol_const import OP_CALL_ME, SYNC0, SYNC1

log = logging.getLogger("x1proxy.notify")

NOTIFY_ME_PAYLOAD = bytes.fromhex("a55a00c1c0")
BROADCAST_LISTEN_PORT = 8100
_NOTIFY_BATCH_BYTES: dict[str, bytes] = {
    HUB_VERSION_X1: bytes.fromhex("20210609"),
    HUB_VERSION_X1S: bytes.fromhex("20221120"),
    HUB_VERSION_X2: bytes.fromhex("20221120"),
}
_NOTIFY_FW_DEFAULTS: dict[str, int] = {
    HUB_VERSION_X1: 17,
    HUB_VERSION_X1S: 5,
    HUB_VERSION_X2: 8,
}
_NOTIFY_MODEL_BYTES: dict[str, int] = {
    HUB_VERSION_X1: 0x01,
    HUB_VERSION_X1S: 0x02,
    HUB_VERSION_X2: 0x03,
}


def _sum8(payload: bytes) -> int:
    return sum(payload) & 0xFF


def _broadcast_ip(peer_ip: str) -> str:
    """The subnet broadcast address the app at ``peer_ip`` hears.

    Taken from the netmask of the local interface on the app's subnet, as
    the physical hub does: a /24 guess is an ordinary host address on a
    /23 or /16 LAN, and off-subnet on a /25.
    """

    try:
        addr = ipaddress.ip_address(peer_ip)
    except ValueError:
        return "255.255.255.255"
    for interface in network._local_ipv4_interfaces():
        if addr in interface.network:
            return str(interface.network.broadcast_address)
    return str(ipaddress.ip_network(f"{addr}/24", strict=False).broadcast_address)


@dataclass(frozen=True)
class NotifyRegistration:
    proxy_id: str
    real_hub_ip: str
    mdns_txt: Dict[str, str]
    hub_version: str
    call_me_port: int
    call_me_cb: Callable[[str, int, str, int], None]
    mac_bytes: bytes
    device_id: bytes
    call_me_hint: bytes
    #: The MAC the hub reported in its banner (6 bytes, all zero when not
    #: known yet). A manually added hub advertises a synthetic MAC, so an
    #: app that names the hub by its real MAC is matched through this one.
    banner_mac_bytes: bytes = b"\x00" * 6


def _classify_or_x1(mdns_txt: Dict[str, str]) -> str:
    """Classify ``mdns_txt`` for transport-layer NOTIFY routing.

    NOTIFY framing only branches on the X1 vs X1S/X2 vs X2 envelope
    shape; an unrecognised advertisement does not justify dropping the
    listener registration, so this helper falls back to the X1 line
    when classification fails. The shape is byte-compatible across the
    rest of the family and the subsequent connect banner re-classifies
    authoritatively.
    """

    try:
        return classify_hub_version(mdns_txt)
    except ValueError:
        return HUB_VERSION_X1


def build_connect_ready_beacon(mdns_txt: Dict[str, str]) -> bytes:
    """Build the UDP post-connect readiness beacon emitted by physical hubs."""

    mac_bytes = NotifyDemuxer._extract_mac_bytes(mdns_txt)
    hub_version = _classify_or_x1(mdns_txt)
    _device_id, call_me_hint = NotifyDemuxer._build_device_identifiers(mac_bytes, hub_version)
    frame = bytes([SYNC0, SYNC1, 0x07, 0xC4]) + call_me_hint + b"\x00"
    return frame + bytes([_sum8(frame)])


class NotifyDemuxer:
    """Listen for NOTIFY_ME broadcasts and respond for registered proxies."""

    def __init__(self, listen_port: int = 8102) -> None:
        self.listen_port = listen_port
        self._sock: Optional[socket.socket] = None
        self._thr: Optional[threading.Thread] = None
        self._stop_event = threading.Event()
        self._lock = threading.Lock()
        self._registrations: Dict[str, NotifyRegistration] = {}
        #: Hubs an app is connected to: not offered, but still known by name,
        #: so a request for one is never taken for the hub that is left.
        self._in_use: Dict[str, NotifyRegistration] = {}
        self._last_reply: Dict[tuple[str, int, str], float] = {}

    # ------------------------------------------------------------------
    # Public API
    # ------------------------------------------------------------------
    def register_proxy(
        self,
        proxy_id: str,
        real_hub_ip: str,
        mdns_txt: Dict[str, str],
        call_me_port: int,
        call_me_cb: Callable[[str, int, str, int], None],
        banner_mac: Optional[str] = None,
    ) -> None:
        mac_bytes = self._extract_mac_bytes(mdns_txt)
        hub_version = _classify_or_x1(mdns_txt)
        device_id, call_me_hint = self._build_device_identifiers(
            mac_bytes, hub_version
        )
        reg = NotifyRegistration(
            proxy_id,
            real_hub_ip,
            dict(mdns_txt),
            hub_version,
            int(call_me_port),
            call_me_cb,
            mac_bytes,
            device_id,
            call_me_hint,
            self._mac_bytes_from_text(banner_mac),
        )
        with self._lock:
            self._in_use.pop(proxy_id, None)
            self._registrations[proxy_id] = reg
            get_hub_logger(log, proxy_id).info(
                "[DEMUX] registered proxy for hub %s (app CALL_ME on port %d)",
                real_hub_ip,
                reg.call_me_port,
            )
            self._ensure_running_locked()

    def retarget_if_idle(self, listen_port: int) -> bool:
        """Take ``listen_port`` for the next start, if no proxy is registered.

        A registered proxy keeps the port its hub and app were told, so a
        busy demuxer refuses. An idle one has closed its socket already,
        so the next registration opens the new port.
        """

        port = int(listen_port)
        with self._lock:
            if self._registrations:
                return False
            if port != self.listen_port:
                log.info("[DEMUX] idle listener moves from %d to %d", self.listen_port, port)
                self.listen_port = port
            return True

    def unregister_proxy(self, proxy_id: str, *, in_use: bool = False) -> None:
        """Stop offering a hub. ``in_use`` says an app is connected to it, so
        it stays known until it is registered again or unregistered plainly."""

        with self._lock:
            self._in_use.pop(proxy_id, None)
            reg = self._registrations.pop(proxy_id, None)
            if reg is not None:
                if in_use:
                    self._in_use[proxy_id] = reg
                get_hub_logger(log, proxy_id).info(
                    "[DEMUX] unregistered proxy%s", " (an app is connected)" if in_use else ""
                )
            self._stop_if_idle_locked()

    def shutdown(self) -> None:
        with self._lock:
            self._registrations.clear()
            self._in_use.clear()
            self._stop_thread_locked()

    # ------------------------------------------------------------------
    # Internals
    # ------------------------------------------------------------------
    def _ensure_running_locked(self) -> None:
        if self._thr and self._thr.is_alive():
            return
        self._stop_event = threading.Event()
        self._sock = self._open_socket()
        self._thr = threading.Thread(
            target=self._notify_loop, name="x1proxy-notify-demux", daemon=True
        )
        self._thr.start()

    def _stop_if_idle_locked(self) -> None:
        if self._registrations:
            return
        self._stop_thread_locked()

    def _stop_thread_locked(self) -> None:
        self._stop_event.set()
        if self._sock is not None:
            try:
                self._sock.close()
            except Exception:
                pass
            self._sock = None
        if self._thr is not None:
            self._thr.join(timeout=1.0)
            self._thr = None
        self._last_reply.clear()

    def _open_socket(self) -> socket.socket:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        reuseport_enabled = False
        reuseport_opt = getattr(socket, "SO_REUSEPORT", None)
        if reuseport_opt is not None:
            try:
                s.setsockopt(socket.SOL_SOCKET, reuseport_opt, 1)
                reuseport_enabled = True
            except OSError:
                log.warning("[DEMUX] SO_REUSEPORT not available")
        s.setsockopt(socket.SOL_SOCKET, socket.SO_BROADCAST, 1)
        s.bind(("0.0.0.0", self.listen_port))
        s.settimeout(1.0)
        log.info(
            "[DEMUX] listening for NOTIFY_ME/CALL_ME on *:%d (SO_REUSEPORT=%s)",
            self.listen_port,
            reuseport_enabled,
        )
        return s

    def _notify_loop(self) -> None:
        sock = self._sock
        if sock is None:
            return
        last_error_log = 0.0
        while not self._stop_event.is_set():
            try:
                pkt, (src_ip, src_port) = sock.recvfrom(2048)
            except socket.timeout:
                continue
            except OSError as exc:
                # Only a closed socket ends the loop; a transient error
                # (Windows reports an ICMP port-unreachable for an earlier
                # send as WSAECONNRESET here) must not stop discovery.
                if self._stop_event.is_set() or sock.fileno() == -1:
                    break
                now = time.monotonic()
                if now - last_error_log >= 5.0:
                    last_error_log = now
                    log.warning("[DEMUX] receive failed, still listening: %s", exc)
                time.sleep(0.1)
                continue

            if pkt == NOTIFY_ME_PAYLOAD:
                self._handle_notify_me(sock, pkt, src_ip, src_port)
                continue

            if len(pkt) >= 16 and pkt[0] == SYNC0 and pkt[1] == SYNC1:
                op = (pkt[2] << 8) | pkt[3]
                if op == OP_CALL_ME:
                    self._handle_call_me(pkt, src_ip, src_port)

    def _build_notify_reply(self, reg: NotifyRegistration) -> Optional[bytes]:
        name = (
            reg.mdns_txt.get("NAME")
            or reg.mdns_txt.get("name")
            or reg.mdns_txt.get("Name")
            or "X1 Hub"
        ).encode("utf-8")
        # Physical hubs use a variable-length UTF-8 name field. The byte after the
        # sync header is a length covering the 6-byte device-id tail, 9-byte version
        # block, and UTF-8 name bytes; it does not count the fixed leading 0xC2.
        # 30 bytes, cut on a character boundary.
        name_bytes = name[:30].decode("utf-8", "ignore").encode("utf-8")
        version_block = self._build_notify_version_block(reg)
        payload_len = (len(reg.device_id) - 1) + len(version_block) + len(name_bytes)
        frame = (
            bytes([SYNC0, SYNC1, payload_len & 0xFF])
            + reg.device_id
            + version_block
            + name_bytes
        )
        frame += bytes([_sum8(frame)])

        get_hub_logger(log, reg.proxy_id).info(
            "[DEMUX][REPLY] mac=%s name=%s",
            reg.mac_bytes.hex(":"),
            name.decode("utf-8", "ignore"),
        )
        return frame

    def _build_notify_version_block(self, reg: NotifyRegistration) -> bytes:
        hub_version = reg.hub_version
        model_byte = _NOTIFY_MODEL_BYTES.get(
            hub_version, _NOTIFY_MODEL_BYTES[HUB_VERSION_X1]
        )
        batch_bytes = _NOTIFY_BATCH_BYTES.get(
            hub_version, _NOTIFY_BATCH_BYTES[HUB_VERSION_X1]
        )
        firmware_version = self._extract_firmware_version(reg.mdns_txt, hub_version)
        tail_flags = (
            b"\x00\x00" if hub_version == HUB_VERSION_X1 else b"\x01\x00"
        )
        return (
            bytes([0x64, model_byte])
            + batch_bytes
            + bytes([firmware_version])
            + tail_flags
        )

    def _extract_firmware_version(self, mdns_txt: Dict[str, str], hub_version: str) -> int:
        raw = mdns_txt.get("AVER")
        try:
            if raw is not None:
                value = int(str(raw).strip(), 10)
                if 0 <= value <= 0xFF:
                    return value
        except (TypeError, ValueError):
            pass
        return _NOTIFY_FW_DEFAULTS.get(hub_version, _NOTIFY_FW_DEFAULTS[HUB_VERSION_X1])

    def _handle_notify_me(
        self, sock: socket.socket, pkt: bytes, src_ip: str, src_port: int
    ) -> None:
        with self._lock:
            registrations = list(self._registrations.values())

        for reg in registrations:
            key = (src_ip, src_port, reg.proxy_id)
            now = time.monotonic()
            last = self._last_reply.get(key, 0.0)
            if now - last < 2.0:
                continue

            reply = self._build_notify_reply(reg)
            if reply is None:
                continue

            self._last_reply[key] = now
            dest_ip = _broadcast_ip(src_ip)
            get_hub_logger(log, reg.proxy_id).info(
                "[DEMUX] NOTIFY_ME from %s:%d -> CALL_ME=%d broadcast=%s",
                src_ip,
                src_port,
                reg.call_me_port,
                dest_ip,
            )
            try:
                self._send_notify_reply(sock, reply, src_ip, dest_ip)
            except OSError:
                get_hub_logger(log, reg.proxy_id).exception("[DEMUX] failed to send NOTIFY_ME reply")

    @staticmethod
    def _send_notify_reply(
        sock: socket.socket, reply: bytes, app_ip: str, dest_ip: str
    ) -> None:
        """Broadcast one reply, from the address selected for the app.

        The app takes the proxy address from this packet's source. The
        shared listener is bound to all addresses, so OS routing normally
        picks that source; only when the address selected for the app
        differs is it set per packet, which needs Linux ``IP_PKTINFO``.
        Anywhere else, or when that send fails, the plain send stands.
        """

        dest = (dest_ip, BROADCAST_LISTEN_PORT)
        selected = _select_local_address(app_ip)
        if selected.bind and sys.platform == "linux" and hasattr(sock, "sendmsg"):
            # Linux's IP_PKTINFO ABI is 8; Python <3.12 omits its name.
            pktinfo = getattr(socket, "IP_PKTINFO", 8)
            info = struct.pack("=I4s4s", 0, socket.inet_aton(selected.ip), b"\x00" * 4)
            try:
                sock.sendmsg([reply], [(socket.IPPROTO_IP, pktinfo, info)], 0, dest)
                return
            except OSError:
                log.debug("[DEMUX] source-selected reply failed; sending unbound", exc_info=True)
        sock.sendto(reply, dest)

    def _handle_call_me(self, pkt: bytes, src_ip: str, src_port: int) -> None:
        try:
            app_ip = socket.inet_ntoa(pkt[10:14])
            app_port = struct.unpack(">H", pkt[14:16])[0]
        except Exception:
            return

        mac_hint = pkt[4:10]
        with self._lock:
            registrations = list(self._registrations.values())
            in_use = list(self._in_use.values())

        reg = self._select_registration(mac_hint, registrations, in_use)
        if reg is None:
            log.warning(
                "[DEMUX] CALL_ME from %s:%d ignored (no proxy match, mac=%s)",
                src_ip,
                src_port,
                mac_hint.hex(":"),
            )
            return
        if any(reg is busy for busy in in_use):
            get_hub_logger(log, reg.proxy_id).info(
                "[DEMUX] CALL_ME from %s:%d ignored: another app is connected to this hub",
                src_ip,
                src_port,
            )
            return

        get_hub_logger(log, reg.proxy_id).info(
            "[DEMUX] CALL_ME from %s:%d -> app tcp %s:%d (hint %s)",
            src_ip,
            src_port,
            app_ip,
            app_port,
            mac_hint.hex(":"),
        )
        try:
            reg.call_me_cb(src_ip, src_port, app_ip, app_port)
        except Exception:
            get_hub_logger(log, reg.proxy_id).exception("[DEMUX] proxy callback failed")

    def _select_registration(
        self,
        mac_hint: bytes,
        registrations: list[NotifyRegistration],
        in_use: Sequence[NotifyRegistration] = (),
    ) -> Optional[NotifyRegistration]:
        """The hub a CALL_ME is for: one of ``registrations``, one of
        ``in_use`` when the hint names a hub an app is connected to, or
        None when the request cannot be told apart."""

        if not registrations:
            return None

        has_hint = mac_hint and any(mac_hint)
        if has_hint:
            named = self._match_hint(mac_hint, [*registrations, *in_use])
            if named is not None:
                return named

        if len(registrations) + len(in_use) > 1:
            # No hint, or one that names another hub; with several hubs,
            # guessing would connect the app to a hub under the wrong
            # identity.
            return None

        if has_hint:
            # One proxy: the hint cannot be telling the hubs apart, and an
            # app that learned its MAC elsewhere must still get through.
            get_hub_logger(log, registrations[0].proxy_id).info(
                "[DEMUX] CALL_ME hint %s matches no advertised or reported MAC; "
                "routing to the only registered proxy",
                mac_hint.hex(":"),
            )
        return registrations[0]

    @staticmethod
    def _match_hint(
        mac_hint: bytes, registrations: list[NotifyRegistration]
    ) -> Optional[NotifyRegistration]:
        """The hub ``mac_hint`` names, by the closest match first."""

        for reg in registrations:
            if reg.call_me_hint == mac_hint:
                return reg
        for reg in registrations:
            if reg.mac_bytes == mac_hint:
                return reg
        # The X1/X1S hint is the MAC's first five bytes plus a model
        # suffix byte; the five MAC bytes alone still name the hub when
        # the suffix disagrees with the model we classified.
        for reg in registrations:
            if any(reg.mac_bytes[:5]) and reg.mac_bytes[:5] == mac_hint[:5]:
                return reg
        # The app may name the hub by the MAC the hub itself reports,
        # which differs from the advertised one for a manually added
        # hub (its TXT record carries a synthetic MAC).
        for reg in registrations:
            if any(reg.banner_mac_bytes[:5]) and reg.banner_mac_bytes[:5] == mac_hint[:5]:
                return reg
        return None

    @staticmethod
    def _extract_mac_bytes(mdns_txt: Dict[str, str]) -> bytes:
        return NotifyDemuxer._mac_bytes_from_text(
            mdns_txt.get("MAC") or mdns_txt.get("mac") or mdns_txt.get("macaddress")
        )

    @staticmethod
    def _mac_bytes_from_text(mac_raw: object) -> bytes:
        """A MAC in any spelling as exactly 6 bytes; all zero when absent
        or malformed."""

        try:
            mac_bytes = (
                bytes.fromhex(str(mac_raw).replace(":", "").replace("-", ""))
                if mac_raw
                else b""
            )
        except ValueError:
            mac_bytes = b""

        if len(mac_bytes) < 6:
            mac_bytes = mac_bytes.ljust(6, b"\x00")
        else:
            mac_bytes = mac_bytes[:6]

        return mac_bytes

    @staticmethod
    def _build_device_identifiers(mac_bytes: bytes, hub_version: str) -> tuple[bytes, bytes]:
        """Return the device id used in NOTIFY_ME replies and the CALL_ME hint."""

        required_prefix_byte = b"\xc2"
        if hub_version == HUB_VERSION_X2:
            device_id = required_prefix_byte + mac_bytes
            call_me_hint = mac_bytes
            return device_id, call_me_hint

        static_id_suffix_byte = b"\x4b" if hub_version == HUB_VERSION_X1 else b"\x45"
        unique_tail_mac = mac_bytes[0:5]
        device_id = required_prefix_byte + unique_tail_mac + static_id_suffix_byte
        call_me_hint = unique_tail_mac + static_id_suffix_byte

        return device_id, call_me_hint


_GLOBAL_DEMUXER: Optional[NotifyDemuxer] = None


def get_notify_demuxer(listen_port: Optional[int] = None) -> NotifyDemuxer:
    """Return the process-wide :class:`NotifyDemuxer` singleton.

    The first caller fixes the listen port. A later caller requesting a
    different port moves an idle demuxer (no proxy registered) to it, so
    a port change applies once every proxy has stopped; a busy one keeps
    its port, with a warning.
    """

    global _GLOBAL_DEMUXER
    if _GLOBAL_DEMUXER is None:
        _GLOBAL_DEMUXER = NotifyDemuxer(listen_port or 8102)
    elif (
        listen_port is not None
        and listen_port != _GLOBAL_DEMUXER.listen_port
        and not _GLOBAL_DEMUXER.retarget_if_idle(listen_port)
    ):
        log.warning(
            "[DEMUX] existing listener on %d (ignoring requested %d)",
            _GLOBAL_DEMUXER.listen_port,
            listen_port,
        )
    return _GLOBAL_DEMUXER
