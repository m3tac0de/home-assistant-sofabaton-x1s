from __future__ import annotations

import errno
import logging
import random
import selectors
import socket
import struct
import threading
import time
from typing import Callable, Dict, Optional, Tuple

from .hub_logging import HubLogger, LogTag, get_hub_logger
from .hub_listener import get_hub_listener
from .network import select_local_address as _select_local_address
from .protocol_const import OP_CALL_ME, SYNC0, SYNC1
from .deframer import Deframer
from .notify_demuxer import (
    get_notify_demuxer,
)

log = logging.getLogger("x1proxy.transport")

# Disconnect reason when a write to the hub fails; the errno is in the
# DEBUG "send failed" line logged by _flush_buffer.
_HUB_SEND_FAILED = "sending to the hub failed"


def _sum8(b: bytes) -> int:
    return sum(b) & 0xFF


def _format_duration(seconds: float) -> str:
    """Short human duration for log lines: ``4.3s``, ``12m03s``, ``1h51m15s``."""

    seconds = max(0.0, float(seconds))
    if seconds < 60:
        return f"{seconds:.1f}s"
    whole = int(seconds)
    hours, rest = divmod(whole, 3600)
    minutes, secs = divmod(rest, 60)
    if hours:
        return f"{hours}h{minutes:02d}m{secs:02d}s"
    return f"{minutes}m{secs:02d}s"


def _socket_error_reason(exc: OSError) -> str:
    """Name a socket error for the disconnect log line, e.g. ``ETIMEDOUT``."""

    name = errno.errorcode.get(exc.errno) if exc.errno is not None else None
    text = exc.strerror or str(exc) or type(exc).__name__
    if name:
        return f"socket error {name} ({text})"
    return f"socket error ({text})"


def _enable_keepalive(
    sock: socket.socket, *, idle: int = 30, interval: int = 10, count: int = 3
) -> None:
    try:
        sock.setsockopt(socket.SOL_SOCKET, socket.SO_KEEPALIVE, 1)
    except Exception:
        pass
    try:  # Linux
        TCP_KEEPIDLE = getattr(socket, "TCP_KEEPIDLE", None)
        TCP_KEEPINTVL = getattr(socket, "TCP_KEEPINTVL", None)
        TCP_KEEPCNT = getattr(socket, "TCP_KEEPCNT", None)
        if TCP_KEEPIDLE is not None:
            sock.setsockopt(socket.IPPROTO_TCP, TCP_KEEPIDLE, idle)
        if TCP_KEEPINTVL is not None:
            sock.setsockopt(socket.IPPROTO_TCP, TCP_KEEPINTVL, interval)
        if TCP_KEEPCNT is not None:
            sock.setsockopt(socket.IPPROTO_TCP, TCP_KEEPCNT, count)
    except Exception:
        pass
    try:  # macOS/Windows approx
        TCP_KEEPALIVE = getattr(socket, "TCP_KEEPALIVE", None)
        if TCP_KEEPALIVE is not None:
            sock.setsockopt(socket.IPPROTO_TCP, TCP_KEEPALIVE, idle)
    except Exception:
        pass


def _socket_is_usable(sock: socket.socket) -> bool:
    """Return True when the OS still accepts operations on this socket."""

    try:
        sock.getsockopt(socket.SOL_SOCKET, socket.SO_TYPE)
    except (OSError, ValueError):
        return False
    return True


def _disable_nagle(sock: socket.socket) -> None:
    """Disable Nagle's algorithm to avoid coalescing adjacent frames."""

    try:
        sock.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)
    except Exception:
        pass


def _flush_buffer(
    sock: socket.socket,
    buf: bytearray,
    label: str,
    logger: HubLogger | logging.Logger | None = None,
) -> bool:
    """Try to write the entire buffer to the given socket."""

    logger = logger or log

    while buf:
        try:
            # Send from a snapshot copy, never the shared bytearray
            # itself: socket.send(bytearray) holds a buffer-protocol
            # export for the duration of the syscall, and a concurrent
            # send_local() extend() on another thread then dies with
            # "BufferError: Existing exports of data: object cannot be
            # re-sized" (live-hub bench, 2026-07-12). The copy is a few
            # hundred bytes at most; del buf[:sent] below interleaves
            # GIL-atomically with a concurrent extend.
            sent = sock.send(bytes(buf))
        except (BlockingIOError, InterruptedError):
            break
        except OSError as exc:
            if logger.isEnabledFor(logging.DEBUG):
                logger.debug("%s[%s] send failed", LogTag.TRANSPORT, label, exc_info=exc)
            buf.clear()
            return True

        if not sent:
            if logger.isEnabledFor(logging.DEBUG):
                logger.debug("%s[%s] socket closed during send", LogTag.TRANSPORT, label)
            buf.clear()
            return True

        del buf[:sent]

    return False


class TransportBridge:
    """Own TCP/UDP sockets and bridge app↔hub traffic.

    This class is deliberately transport-only: callers provide callbacks for
    diagnostics and higher-level parsing.
    """

    def __init__(
        self,
        real_hub_ip: str,
        real_hub_udp_port: int,
        proxy_udp_port: int,
        hub_listen_base: int,
        *,
        proxy_id: str,
        mdns_instance: str,
        mdns_txt: Dict[str, str],
        ka_idle: int = 30,
        ka_interval: int = 10,
        ka_count: int = 3,
        local_address: Optional[str] = None,
    ) -> None:
        self.real_hub_ip = real_hub_ip
        # Manual local IPv4 address for this hub; None selects automatically.
        self.local_address = local_address
        self.real_hub_udp_port = int(real_hub_udp_port)
        self.proxy_udp_port = int(proxy_udp_port)
        self.hub_listen_base = int(hub_listen_base)
        self.proxy_id = proxy_id
        self._log = get_hub_logger(log, self.proxy_id)
        self.ka_idle = int(ka_idle)
        self.ka_interval = int(ka_interval)
        self.ka_count = int(ka_count)
        self._mdns_instance = mdns_instance
        self._mdns_txt = mdns_txt
        # The MAC the hub reported in its banner; see update_discovery_metadata.
        self._banner_mac: Optional[str] = None

        self._stop = threading.Event()
        self._hub_sock: Optional[socket.socket] = None
        self._app_sock: Optional[socket.socket] = None
        self._hub_lock = threading.Lock()
        self._app_lock = threading.Lock()
        self._wake_lock = threading.Lock()

        self._call_me_thr: Optional[threading.Thread] = None
        self._bridge_thr: Optional[threading.Thread] = None
        self._notify_registered = False
        #: The demuxer lists this hub as in use by an app.
        self._notify_in_use = False
        self._listener_registered = False
        self._discovery_enabled = False

        self._local_to_hub = bytearray()
        self._wake_reader: Optional[socket.socket] = None
        self._wake_writer: Optional[socket.socket] = None

        # callbacks
        self._hub_frame_cbs: list[Callable[[bytes, int], None]] = []
        self._app_frame_cbs: list[Callable[[bytes, int], None]] = []
        self._hub_state_cbs: list[Callable[[bool], None]] = []
        self._client_state_cbs: list[Callable[[bool], None]] = []
        self._idle_cbs: list[Callable[[float], None]] = []

        self._inter_command_gap = 0.2

        # Bridge-loop health telemetry (written by the bridge thread only;
        # plain attribute reads elsewhere are GIL-atomic snapshots). Exposed
        # via get_bridge_stats() so config-entry diagnostics can show
        # whether the loop is actually moving bytes (issue #279).
        self._hub_rx_bytes = 0
        self._hub_tx_bytes = 0
        self._hub_last_rx_ts: Optional[float] = None
        # Wall-clock time the current hub session was accepted; written
        # under _hub_lock together with _hub_sock. Feeds the disconnect
        # log line (issue #325) and the connection age in diagnostics.
        self._hub_connected_at: Optional[float] = None
        self._select_error_count = 0
        self._select_failure_streak = 0
        self._last_select_error: Optional[str] = None
        self._last_select_error_ts: Optional[float] = None
        self._select_error_log_monotonic = 0.0

        self._chunk_id = 0
        self._proxy_enabled = True
        self._busy_gate: Optional[Callable[[], bool]] = None
        # When set in the future, suppress CALL_ME pings until the deadline
        # passes or the hub dials back in. Armed by the hub's session-close
        # push (family 0x67), which it sends before a firmware update and
        # also when its back button starts Bluetooth setup.
        self._ota_pause_until: float = 0.0

    # ------------------------------------------------------------------
    # Callback registration
    # ------------------------------------------------------------------
    def on_hub_frame(self, cb: Callable[[bytes, int], None]) -> None:
        self._hub_frame_cbs.append(cb)

    def on_app_frame(self, cb: Callable[[bytes, int], None]) -> None:
        self._app_frame_cbs.append(cb)

    def on_hub_state(self, cb: Callable[[bool], None]) -> None:
        self._hub_state_cbs.append(cb)
        cb(self.is_hub_connected)

    def on_client_state(self, cb: Callable[[bool], None]) -> None:
        self._client_state_cbs.append(cb)
        cb(self.is_client_connected)

    def on_idle(self, cb: Callable[[float], None]) -> None:
        self._idle_cbs.append(cb)

    # ------------------------------------------------------------------
    # External control
    # ------------------------------------------------------------------
    @property
    def is_hub_connected(self) -> bool:
        with self._hub_lock:
            return self._hub_sock is not None

    @property
    def is_client_connected(self) -> bool:
        with self._app_lock:
            return self._app_sock is not None

    def get_bridge_stats(self) -> Dict[str, object]:
        """Snapshot of bridge-loop health counters for diagnostics."""

        last_rx = self._hub_last_rx_ts
        connected_at = self._hub_connected_at
        now = time.time()
        return {
            "hub_rx_bytes": self._hub_rx_bytes,
            "hub_tx_bytes": self._hub_tx_bytes,
            "hub_last_rx": last_rx,
            "hub_last_rx_age_s": (
                round(now - last_rx, 1) if last_rx is not None else None
            ),
            "hub_connection_age_s": (
                round(now - connected_at, 1) if connected_at is not None else None
            ),
            "select_errors": self._select_error_count,
            "last_select_error": self._last_select_error,
            "last_select_error_at": self._last_select_error_ts,
        }

    def pause_for_ota(self, seconds: float) -> None:
        """Drop the hub session and stop CALL_ME pings for ``seconds`` seconds.

        Invoked when the hub pushes its session-close frame (family 0x67).
        The hub sends it before a firmware update, when it may stay away
        for minutes, so we don't solicit it during that window. It sends
        the same frame when its back button starts Bluetooth setup, and
        then it dials back in within milliseconds: a hub that connects on
        its own is accepted and ends the pause (see _install_hub_socket).
        """

        deadline = time.time() + max(0.0, float(seconds))
        if deadline > self._ota_pause_until:
            self._ota_pause_until = deadline
            self._log.warning(
                "%s OTA pause armed for %.0fs (until %.0f)",
                LogTag.TRANSPORT,
                seconds,
                deadline,
            )
        existing: Optional[socket.socket] = None
        with self._hub_lock:
            existing = self._hub_sock
            connected_at = self._hub_connected_at
            self._hub_sock = None
            self._hub_connected_at = None
        if existing is not None:
            try:
                existing.shutdown(socket.SHUT_RDWR)
            except Exception:
                pass
            try:
                existing.close()
            except Exception:
                pass
            self._log_hub_lost("the hub announced it is closing its session", connected_at)
            self._notify_hub_state(False)
            self._signal_wake()

    def _log_hub_lost(
        self,
        reason: str,
        connected_at: Optional[float],
        *,
        level: int = logging.INFO,
    ) -> None:
        """Log one line per lost hub session: why it ended, how long it
        lasted and how long the hub had been quiet (issue #325). The
        accept is logged at INFO too, so both edges of an outage show up
        without DEBUG logging."""

        now = time.time()
        age = _format_duration(now - connected_at) if connected_at is not None else "unknown"
        last_rx = self._hub_last_rx_ts
        if last_rx is None or (connected_at is not None and last_rx < connected_at):
            quiet = "nothing received from the hub on this connection"
        else:
            quiet = f"last data from the hub {_format_duration(now - last_rx)} ago"
        self._log.log(
            level,
            "%s hub disconnected: %s; connected for %s, %s",
            LogTag.TRANSPORT,
            reason,
            age,
            quiet,
        )

    def _ota_pause_active(self) -> bool:
        return self._ota_pause_until > time.time()

    def enable_proxy(self) -> None:
        self._proxy_enabled = True
        self._log.info("%s enabled", LogTag.PROXY)
        if self._discovery_enabled and not self._notify_registered and not self.is_client_connected:
            self._register_demuxer()

    def disable_proxy(self) -> None:
        self._proxy_enabled = False
        self._log.info("%s disabled (existing TCP sessions stay alive)", LogTag.PROXY)
        self._stop_notify_listener()

    def can_issue_commands(self) -> bool:
        # Two preconditions: the hub must be TCP-connected (otherwise
        # frames go into _local_to_hub and are silently discarded by the
        # bridge loop when it notices there's no hub socket), and the
        # real Sofabaton app must NOT be attached to the proxy (when it
        # is, the app owns the session and the proxy must not race it).
        return self.is_hub_connected and not self.is_client_connected

    def send_local(self, payload: bytes) -> None:
        self._local_to_hub.extend(payload)
        self._signal_wake()

    # ------------------------------------------------------------------
    # Networking lifecycle
    # ------------------------------------------------------------------
    def start(self, *, udp_port: Optional[int] = None) -> None:
        self._stop.clear()
        self._init_wake_channel()
        if udp_port is not None:
            self.proxy_udp_port = udp_port
        demuxer = get_notify_demuxer(self.proxy_udp_port)
        self.proxy_udp_port = demuxer.listen_port

        # Hand the inbound TCP socket off to the shared listener; it
        # dispatches by peer IP and calls _install_hub_socket on accept.
        listener = get_hub_listener(self.hub_listen_base)
        self.hub_listen_base = listener.register_hub(
            proxy_id=self.proxy_id,
            real_hub_ip=self.real_hub_ip,
            on_socket=self._install_hub_socket,
        )
        self._listener_registered = True

        self._call_me_thr = threading.Thread(
            target=self._call_me_loop, name="x1proxy-call-me", daemon=True
        )
        self._call_me_thr.start()

        self._bridge_thr = threading.Thread(
            target=self._bridge_forever, name="x1proxy-bridge", daemon=True
        )
        self._bridge_thr.start()

    def stop(self) -> None:
        self._stop.set()
        self._signal_wake()
        # Let the bridge thread observe the stop flag and exit before the
        # descriptors it registers are closed underneath it. Without this
        # a stop landing between the loop's stop check and its selector
        # sync registered freshly closed sockets, which counted as a
        # selector failure and recreated the wake channel during an
        # intentional shutdown (issue #283). Bounded so a wedged thread
        # can only delay, never block, teardown; never join ourselves.
        thr = self._bridge_thr
        if (
            thr is not None
            and thr.is_alive()
            and thr is not threading.current_thread()
        ):
            thr.join(1.0)
            if thr.is_alive():
                self._log.debug(
                    "%s bridge thread still running at stop; closing anyway",
                    LogTag.TRANSPORT,
                )
        self._stop_notify_listener()
        self._clear_notify_in_use()
        if self._listener_registered:
            try:
                get_hub_listener().unregister_hub(self.proxy_id)
            except Exception:
                self._log.exception("%s hub listener unregister failed", LogTag.TRANSPORT)
            self._listener_registered = False

        with self._hub_lock:
            if self._hub_sock:
                try:
                    self._hub_sock.shutdown(socket.SHUT_RDWR)
                except Exception:
                    pass
                try:
                    self._hub_sock.close()
                except Exception:
                    pass
                self._hub_sock = None
                self._hub_connected_at = None
                self._notify_hub_state(False)

        with self._app_lock:
            if self._app_sock:
                try:
                    self._app_sock.shutdown(socket.SHUT_RDWR)
                except Exception:
                    pass
                try:
                    self._app_sock.close()
                except Exception:
                    pass
                self._app_sock = None
                self._notify_client_state(False)

        self._close_wake_channel()
        self._log.info("%s stopped", LogTag.TRANSPORT)

    # ------------------------------------------------------------------
    # Internals
    # ------------------------------------------------------------------
    def _register_demuxer(self) -> None:
        if self._notify_registered:
            return
        get_notify_demuxer(self.proxy_udp_port).register_proxy(
            proxy_id=self.proxy_id,
            real_hub_ip=self.real_hub_ip,
            mdns_txt=self._mdns_txt,
            call_me_port=self.proxy_udp_port,
            call_me_cb=self._handle_call_me,
            banner_mac=self._banner_mac,
        )
        self._notify_registered = True
        self._notify_in_use = False

    def update_discovery_metadata(
        self,
        *,
        mdns_txt: Dict[str, str],
        banner_mac: Optional[str] = None,
    ) -> None:
        """The identity the next demuxer registration advertises and
        answers to: the TXT record, and the MAC the hub reported in its
        banner (accepted as a CALL_ME hint beside the advertised one)."""

        self._mdns_txt = mdns_txt
        if banner_mac:
            self._banner_mac = banner_mac

    def start_notify_listener(self) -> None:
        self._discovery_enabled = True
        if self._proxy_enabled and not self.is_client_connected:
            self._register_demuxer()

    def stop_notify_listener(self) -> None:
        self._discovery_enabled = False
        self._stop_notify_listener()

    def set_busy_gate(self, gate: Optional[Callable[[], bool]]) -> None:
        """Register a callable that suppresses CALL_ME handling when truthy.

        Used to ignore proxy-client CALL_ME pings while the hub is occupied
        with a long-running task (backup, restore, command-config sync) so
        the in-flight TCP session is not interrupted.
        """

        self._busy_gate = gate

    def _handle_call_me(
        self, src_ip: str, src_port: int, app_ip: str, app_port: int
    ) -> None:
        if not self._proxy_enabled or self._stop.is_set():
            return

        gate = self._busy_gate
        if gate is not None:
            try:
                busy = bool(gate())
            except Exception:
                self._log.exception("%s busy gate raised", LogTag.TRANSPORT)
                busy = False
            if busy:
                self._log.info(
                    "%s APP CALL_ME from %s:%d ignored (hub busy with long-running task)",
                    LogTag.TRANSPORT,
                    src_ip,
                    src_port,
                )
                return

        self._log.info(
            "%s APP CALL_ME from %s:%d -> app tcp %s:%d",
            LogTag.TRANSPORT,
            src_ip,
            src_port,
            app_ip,
            app_port,
        )
        threading.Thread(
            target=self._handle_app_session,
            args=((app_ip, app_port),),
            name="x1proxy-app-connect",
            daemon=True,
        ).start()

    def _call_me_loop(self) -> None:
        """Send periodic UDP CALL_ME pings while the hub is not connected.

        The hub responds by dialling back to the shared TCP listener
        (see ``hub_listener.py``), which hands the accepted socket to
        :meth:`_install_hub_socket`. This loop owns only the UDP side;
        TCP accept lives in the shared :class:`HubListener`.
        """

        # Unbound, so OS routing picks the source; replaced by a bound
        # socket only for attempts whose selected address differs from it.
        udp = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        try:
            last = 0.0
            while not self._stop.is_set():
                if self.is_hub_connected:
                    time.sleep(0.3)
                    continue
                if self._ota_pause_active():
                    time.sleep(0.5)
                    continue
                now = time.time()
                if now - last >= 2.0 + random.uniform(-0.25, 0.25):
                    try:
                        selected = _select_local_address(self.real_hub_ip, self.local_address)
                        payload = (
                            b"\x00" * 6
                            + socket.inet_aton(selected.ip)
                            + struct.pack(">H", self.hub_listen_base)
                        )
                        frame = (
                            bytes([SYNC0, SYNC1, (OP_CALL_ME >> 8) & 0xFF, OP_CALL_ME & 0xFF])
                            + payload
                        )
                        frame += bytes([_sum8(frame)])
                        hub_addr = (self.real_hub_ip, self.real_hub_udp_port)
                        if selected.bind:
                            # Keep the packet source and callback address
                            # consistent. Reopened per attempt to recover
                            # from address changes or bind errors.
                            with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as bound:
                                bound.bind((selected.ip, 0))
                                bound.sendto(frame, hub_addr)
                        else:
                            udp.sendto(frame, hub_addr)
                    except OSError:
                        self._log.debug("%s CALL_ME send failed", LogTag.TRANSPORT, exc_info=True)
                    last = now
                time.sleep(0.2)
        finally:
            try:
                udp.close()
            except Exception:
                pass

    def _install_hub_socket(
        self, hub_sock: socket.socket, hub_addr: Tuple[str, int]
    ) -> None:
        """Callback invoked by :class:`HubListener` when the hub TCP-connects."""

        if self._ota_pause_active():
            # The pause only stops us soliciting the hub. A hub that dials
            # in by itself is ready for a session: refusing it made the
            # hub retry about ten times a second for the whole window.
            self._log.info(
                "%s hub dialled back in from %s:%d during the OTA pause (%.0fs left); "
                "accepting it and ending the pause",
                LogTag.TRANSPORT,
                hub_addr[0],
                hub_addr[1],
                self._ota_pause_until - time.time(),
            )
            self._ota_pause_until = 0.0

        try:
            hub_sock.settimeout(0.0)
            _disable_nagle(hub_sock)
            _enable_keepalive(
                hub_sock,
                idle=self.ka_idle,
                interval=self.ka_interval,
                count=self.ka_count,
            )
        except Exception:
            self._log.exception("%s failed to configure hub socket", LogTag.TRANSPORT)
            try:
                hub_sock.close()
            except Exception:
                pass
            return

        existing: Optional[socket.socket] = None
        with self._hub_lock:
            existing = self._hub_sock
            previous_connected_at = self._hub_connected_at
            self._hub_sock = hub_sock
            self._hub_connected_at = time.time()
        if existing is not None:
            self._log_hub_lost(
                "the hub dialled in again from %s:%d, replacing the old session" % hub_addr,
                previous_connected_at,
                level=logging.WARNING,
            )
            try:
                existing.shutdown(socket.SHUT_RDWR)
            except Exception:
                pass
            try:
                existing.close()
            except Exception:
                pass

        self._notify_hub_state(True)
        self._signal_wake()
        self._log.info("%s connected <- HUB %s:%d (shared listener)", LogTag.TRANSPORT, *hub_addr)

    @staticmethod
    def _close_quietly(sock: socket.socket) -> None:
        try:
            sock.shutdown(socket.SHUT_RDWR)
        except Exception:
            pass
        try:
            sock.close()
        except Exception:
            pass

    def _drop_hub(
        self,
        hub: socket.socket,
        reason: str,
        *,
        level: int = logging.INFO,
    ) -> bool:
        """Close ``hub`` and clear it as the hub socket only if it still IS
        the hub socket. A hub that re-dials replaces the socket under the
        bridge thread (``_install_hub_socket``); closing the old one wakes the
        bridge, and that EOF must never clear the replacement. Returns True
        when the current socket was dropped (the caller then reports the
        hub as disconnected); only then is ``reason`` logged."""
        with self._hub_lock:
            self._close_quietly(hub)
            if self._hub_sock is not hub:
                return False
            self._hub_sock = None
            connected_at = self._hub_connected_at
            self._hub_connected_at = None
        self._log_hub_lost(reason, connected_at, level=level)
        return True

    def _drop_app(self, app: socket.socket) -> bool:
        """The app-side counterpart of :meth:`_drop_hub`."""
        with self._app_lock:
            self._close_quietly(app)
            if self._app_sock is not app:
                return False
            self._app_sock = None
            return True

    def _handle_app_session(self, app_addr: Tuple[str, int]) -> None:
        self._stop_notify_listener(in_use=True)
        s = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        try:
            s.settimeout(5.0)
            # The app may sit on another subnet than the hub: select for
            # its address, and bind only when that differs from OS routing.
            selected = _select_local_address(app_addr[0])
            if selected.bind:
                s.bind((selected.ip, 0))
            s.connect(app_addr)
            s.settimeout(0.0)
            _disable_nagle(s)
            _enable_keepalive(
                s, idle=self.ka_idle, interval=self.ka_interval, count=self.ka_count
            )
            with self._app_lock:
                if self._app_sock is not None:
                    try:
                        self._app_sock.shutdown(socket.SHUT_RDWR)
                    except Exception:
                        pass
                    try:
                        self._app_sock.close()
                    except Exception:
                        pass
                self._app_sock = s
            self._log.info("%s connected -> APP %s:%d", LogTag.TRANSPORT, *app_addr)
            self._notify_client_state(True)
            self._emit_connect_ready_beacon(app_addr[0])
        except Exception:
            try:
                s.close()
            except Exception:
                pass
            if self._proxy_enabled:
                self._register_demuxer()
            else:
                self._clear_notify_in_use()
            self._log.exception("%s failed to connect -> APP %s:%d", LogTag.TRANSPORT, *app_addr)
            return

    def _emit_connect_ready_beacon(self, app_ip: str) -> None:
        return

    def _flush_to_hub(self, hub: socket.socket, buf: bytearray, label: str) -> bool:
        """_flush_buffer toward the hub, counting flushed bytes for stats.

        max(0, ...) guards the local-queue case where a concurrent
        send_local() extend() lands mid-flush and grows the buffer.
        """

        before = len(buf)
        closed = _flush_buffer(hub, buf, label, self._log)
        if not closed:
            self._hub_tx_bytes += max(0, before - len(buf))
        return closed

    def _bridge_forever(self) -> None:
        # poll/epoll-backed selector instead of select.select(): the
        # latter rejects any fd >= FD_SETSIZE (1024) with ValueError, so
        # on installs where other components hold ~1024 descriptors a
        # reconnected hub socket could never be monitored and the loop
        # wedged silently while hub_connected stayed true (issue #279).
        selector = selectors.DefaultSelector()
        try:
            self._run_bridge_loop(selector)
        finally:
            try:
                selector.close()
            except Exception:
                pass
            self._close_wake_channel()

    def _run_bridge_loop(self, selector: selectors.BaseSelector) -> None:
        app_to_hub = bytearray()
        hub_to_app = bytearray()
        app_deframer = Deframer(on_drop=self._log_client_drop)

        while not self._stop.is_set():
            with self._hub_lock:
                hub = self._hub_sock
            with self._app_lock:
                app = self._app_sock
            with self._wake_lock:
                wake_reader = self._wake_reader

            desired: Dict[socket.socket, int] = {}
            if hub is not None:
                events = selectors.EVENT_READ
                if app_to_hub or self._local_to_hub:
                    events |= selectors.EVENT_WRITE
                desired[hub] = events
            if app is not None:
                events = selectors.EVENT_READ
                if hub_to_app:
                    events |= selectors.EVENT_WRITE
                desired[app] = events
            if wake_reader is not None:
                desired[wake_reader] = selectors.EVENT_READ

            if not desired:
                time.sleep(0.05)
                continue

            try:
                self._sync_selector(selector, desired)
                ready = selector.select(0.5)
            except (OSError, ValueError) as exc:
                if self._stop.is_set():
                    # stop() owns the descriptors now; a failure here is
                    # shutdown noise, not a bridge fault (issue #283).
                    break
                self._handle_select_failure(
                    exc,
                    hub,
                    app,
                    wake_reader,
                    app_to_hub,
                    hub_to_app,
                    app_deframer,
                )
                time.sleep(0.05)
                continue
            self._select_failure_streak = 0

            r = {key.fileobj for key, mask in ready if mask & selectors.EVENT_READ}
            w = {key.fileobj for key, mask in ready if mask & selectors.EVENT_WRITE}

            if wake_reader is not None and wake_reader in r:
                self._drain_wake_socket(wake_reader)

            if hub is not None and hub in r:
                hub_lost_reason = "the hub closed the connection"
                try:
                    data = hub.recv(65536)
                except BlockingIOError:
                    data = None
                except OSError as exc:
                    if exc.errno in (errno.EAGAIN, errno.EWOULDBLOCK):
                        data = None
                    else:
                        self._log.debug("%s hub recv failed", LogTag.TRANSPORT, exc_info=exc)
                        hub_lost_reason = _socket_error_reason(exc)
                        data = b""
                if data is None:
                    pass
                elif not data:
                    if self._drop_hub(hub, hub_lost_reason):
                        self._notify_hub_state(False)
                        app_to_hub.clear()
                else:
                    self._chunk_id += 1
                    cid = self._chunk_id
                    self._hub_rx_bytes += len(data)
                    self._hub_last_rx_ts = time.time()
                    for cb in self._hub_frame_cbs:
                        cb(data, cid)
                    if app is not None:
                        hub_to_app.extend(data)

            if app is not None and app in r:
                try:
                    data = app.recv(65536)
                except BlockingIOError:
                    data = None
                except OSError as exc:
                    if exc.errno in (errno.EAGAIN, errno.EWOULDBLOCK):
                        data = None
                    else:
                        self._log.debug("%s app recv failed", LogTag.TRANSPORT, exc_info=exc)
                        data = b""
                if data is None:
                    pass
                elif not data:
                    if self._drop_app(app):
                        app_to_hub.clear()
                        app_deframer.reset()
                        hub_to_app.clear()
                        self._notify_client_state(False)
                else:
                    self._chunk_id += 1
                    cid = self._chunk_id
                    for cb in self._app_frame_cbs:
                        cb(data, cid)
                    # Forward whole frames only (docs/protocol/frame-format.md).
                    frames_to_send = [raw for _op, raw, *_ in app_deframer.feed(data, cid)]

                    for idx, frame in enumerate(frames_to_send):
                        app_to_hub.extend(frame)
                        if hub is not None:
                            if self._flush_to_hub(hub, app_to_hub, "client"):
                                if self._drop_hub(hub, _HUB_SEND_FAILED):
                                    self._notify_hub_state(False)
                                break
                            if (
                                self._inter_command_gap > 0
                                and idx + 1 < len(frames_to_send)
                            ):
                                time.sleep(self._inter_command_gap)

            if hub is not None and hub in w:
                if self._local_to_hub:
                    if self._flush_to_hub(hub, self._local_to_hub, "local"):
                        if self._drop_hub(hub, _HUB_SEND_FAILED):
                            self._notify_hub_state(False)
                            app_to_hub.clear()
                        continue
                if app_to_hub:
                    if self._flush_to_hub(hub, app_to_hub, "client"):
                        if self._drop_hub(hub, _HUB_SEND_FAILED):
                            self._notify_hub_state(False)
                            app_to_hub.clear()

            if app is not None and app in w:
                if hub_to_app:
                    if _flush_buffer(app, hub_to_app, "hub", self._log):
                        if self._drop_app(app):
                            hub_to_app.clear()
                            app_deframer.reset()
                            self._notify_client_state(False)

            for cb in self._idle_cbs:
                cb(time.monotonic())

            if self._local_to_hub:
                with self._hub_lock:
                    if self._hub_sock is None:
                        self._local_to_hub.clear()

    def _log_client_drop(self, kind: str, n: int) -> None:
        if not self._log.isEnabledFor(logging.DEBUG):
            return
        if kind == "junk":
            self._log.debug("%s drop %dB junk before sync (client→hub)", LogTag.PARSE, n)
        else:
            self._log.debug("%s drop malformed frame len=%d (client→hub)", LogTag.PARSE, n)

    @staticmethod
    def _sync_selector(
        selector: selectors.BaseSelector, desired: Dict[socket.socket, int]
    ) -> None:
        """Make the selector's registrations match ``desired`` exactly.

        Sockets are installed and closed by other threads between passes,
        so stale registrations are unregistered defensively; register and
        modify errors propagate to the caller's failure handler.
        """

        registered = dict(selector.get_map())
        for fileobj in registered:
            if fileobj not in desired:
                try:
                    selector.unregister(fileobj)
                except (KeyError, ValueError, OSError):
                    pass
        for fileobj, events in desired.items():
            key = registered.get(fileobj)
            if key is None:
                selector.register(fileobj, events)
            elif key.events != events:
                selector.modify(fileobj, events)

    def _handle_select_failure(
        self,
        exc: Exception,
        hub: Optional[socket.socket],
        app: Optional[socket.socket],
        wake_reader: Optional[socket.socket],
        app_to_hub: bytearray,
        hub_to_app: bytearray,
        app_deframer: Deframer,
    ) -> None:
        """React to a failed selector pass instead of retrying blindly.

        This branch used to swallow the error and retry the identical
        call every 50 ms forever, turning a single bad descriptor into a
        silent permanent outage while hub_connected stayed true (issue
        #279). Record the error for diagnostics, log it (throttled),
        drop any socket the OS no longer accepts, and when the failure
        persists across seemingly healthy sockets force a reconnect as a
        last resort.
        """

        self._select_error_count += 1
        self._select_failure_streak += 1
        self._last_select_error = repr(exc)
        self._last_select_error_ts = time.time()

        now = time.monotonic()
        if now - self._select_error_log_monotonic >= 30.0:
            self._select_error_log_monotonic = now
            self._log.warning(
                "%s bridge select failed (%d total): %r",
                LogTag.TRANSPORT,
                self._select_error_count,
                exc,
            )
        elif self._log.isEnabledFor(logging.DEBUG):
            self._log.debug("%s bridge select failed", LogTag.TRANSPORT, exc_info=exc)

        force = self._select_failure_streak >= 20
        if force:
            self._select_failure_streak = 0

        if hub is not None and (force or not _socket_is_usable(hub)):
            if self._drop_hub(
                hub,
                "dropped after a bridge select failure; CALL_ME will re-dial",
                level=logging.WARNING,
            ):
                app_to_hub.clear()
                self._notify_hub_state(False)

        if app is not None and (force or not _socket_is_usable(app)):
            if self._drop_app(app):
                app_to_hub.clear()
                app_deframer.reset()
                hub_to_app.clear()
                self._notify_client_state(False)
                self._log.warning(
                    "%s dropped app socket after select failure",
                    LogTag.TRANSPORT,
                )

        if wake_reader is not None and not _socket_is_usable(wake_reader):
            self._log.warning(
                "%s recreating wake channel after select failure", LogTag.TRANSPORT
            )
            self._init_wake_channel()

    def _init_wake_channel(self) -> None:
        self._close_wake_channel()
        wake_reader, wake_writer = socket.socketpair()
        wake_reader.setblocking(False)
        wake_writer.setblocking(False)
        with self._wake_lock:
            self._wake_reader = wake_reader
            self._wake_writer = wake_writer

    def _signal_wake(self) -> None:
        with self._wake_lock:
            wake_writer = self._wake_writer
        if wake_writer is None:
            return
        try:
            wake_writer.send(b"\x00")
        except (BlockingIOError, InterruptedError):
            pass
        except OSError:
            pass

    def _drain_wake_socket(self, wake_reader: socket.socket) -> None:
        while True:
            try:
                chunk = wake_reader.recv(1024)
            except (BlockingIOError, InterruptedError):
                return
            except OSError:
                return
            if not chunk:
                return

    def _close_wake_channel(self) -> None:
        with self._wake_lock:
            wake_reader = self._wake_reader
            wake_writer = self._wake_writer
            self._wake_reader = None
            self._wake_writer = None

        for sock in (wake_reader, wake_writer):
            if sock is None:
                continue
            try:
                sock.close()
            except Exception:
                pass

    # ------------------------------------------------------------------
    # Notifications
    # ------------------------------------------------------------------
    def _notify_hub_state(self, connected: bool) -> None:
        for cb in self._hub_state_cbs:
            try:
                cb(connected)
            except Exception:
                self._log.exception("hub state listener failed")

    def _notify_client_state(self, connected: bool) -> None:
        if connected:
            self._stop_notify_listener(in_use=True)
        elif self._proxy_enabled and self._discovery_enabled:
            self._register_demuxer()
        else:
            self._clear_notify_in_use()
        for cb in self._client_state_cbs:
            try:
                cb(connected)
            except Exception:
                self._log.exception("client state listener failed")

    def _stop_notify_listener(self, *, in_use: bool = False) -> None:
        """Stop offering this hub to apps. ``in_use``: an app is taking it, so
        the demuxer keeps it by name until that session ends."""

        if self._notify_registered:
            get_notify_demuxer().unregister_proxy(self.proxy_id, in_use=in_use)
            self._notify_registered = False
            self._notify_in_use = in_use

    def _clear_notify_in_use(self) -> None:
        """The app session is over and the hub is not offered again."""

        if self._notify_in_use:
            get_notify_demuxer().unregister_proxy(self.proxy_id)
            self._notify_in_use = False
