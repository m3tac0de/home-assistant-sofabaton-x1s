"""Harmony import sessions (plan H5): what a host keeps between the upload and the restore.

A host (the HA integration, the server) reads the uploaded backup into a session
and discards the uploaded file. The importer ignores Wifi passwords and
account keys in the backup. The UI then works on the session by id:

* :meth:`HarmonySessions.convert`: the devices-only bundle, the conversion summary
  and the diagnostic report for a hub model;
* :meth:`HarmonySessions.discover`: one SSDP search for a need or an offer;
* :meth:`HarmonySessions.pair_hue`: pair with a Hue bridge; conversion embeds the
  new key from the session in the bundle's Hue command paths.

Sessions expire after :data:`SESSION_TTL_S` and at most :data:`MAX_SESSIONS` are
kept. :meth:`read`, :meth:`convert`, :meth:`discover` and :meth:`pair_hue` block
(parsing, SSDP, HTTP to the bridge): hosts call them off their event loop.

Provisional API: not exported from the package root yet.
"""

from __future__ import annotations

import secrets
import threading
import time
from dataclasses import dataclass, field
from typing import Any, Callable, Optional

from . import harmony_network
from .harmony_backup import HarmonyBackup, read_harmony_backup
from .harmony_import import HarmonyImport, build_harmony_import
from .harmony_ir import RenderedDevice, render_backup
from .harmony_report import build_report

SESSION_TTL_S = 15 * 60
MAX_SESSIONS = 4
SSDP_TIMEOUT_S = 3.0


class HarmonySessionError(ValueError):
    """``code``: ``expired``, ``not_found``, ``no_address``, ``invalid`` (an
    answer the import cannot use, such as a receiver port out of range), or a
    pairing failure (``link_button``, ``unreachable``, ``refused``)."""

    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code


@dataclass
class HarmonySession:
    backup: HarmonyBackup
    filename: str
    created: float
    rendered: Optional[tuple[RenderedDevice, ...]] = None
    #: Hue keys from pairing, by need id: ``{"app_key", "ip"}``.
    hue_keys: dict[str, dict[str, str]] = field(default_factory=dict)
    last: Optional[HarmonyImport] = None


class HarmonySessions:
    """The sessions of one host. Thread-safe."""

    def __init__(self, *, ttl_s: float = SESSION_TTL_S, max_sessions: int = MAX_SESSIONS,
                 clock: Callable[[], float] = time.monotonic) -> None:
        self._ttl = ttl_s
        self._max = max_sessions
        self._clock = clock
        self._sessions: dict[str, HarmonySession] = {}
        self._lock = threading.Lock()

    def _prune(self) -> None:
        now = self._clock()
        for key in [k for k, s in self._sessions.items() if now - s.created > self._ttl]:
            self._sessions.pop(key, None)

    def add(self, backup: HarmonyBackup, filename: str) -> str:
        with self._lock:
            self._prune()
            while len(self._sessions) >= self._max:
                self._sessions.pop(min(self._sessions, key=lambda k: self._sessions[k].created), None)
            session_id = secrets.token_urlsafe(16)
            self._sessions[session_id] = HarmonySession(backup, filename, self._clock())
            return session_id

    def read(self, data: bytes, filename: str) -> dict[str, Any]:
        """Read an uploaded backup into a new session. Raises
        :class:`~.harmony_backup.HarmonyBackupError`."""

        backup = read_harmony_backup(data, filename=filename)
        return {"session_id": self.add(backup, filename), "filename": filename, "devices": len(backup.devices)}

    def get(self, session_id: Any) -> HarmonySession:
        with self._lock:
            self._prune()
            session = self._sessions.get(str(session_id or ""))
        if session is None:
            raise HarmonySessionError("expired", "The Harmony backup is no longer loaded; choose the file again")
        return session

    def forget(self, session_id: Any) -> None:
        with self._lock:
            self._sessions.pop(str(session_id or ""), None)

    def convert(self, session_id: Any, hub_version: str, answers: Optional[dict[str, Any]] = None) -> dict[str, Any]:
        session = self.get(session_id)
        if session.rendered is None:
            session.rendered = render_backup(session.backup)
        merged = {str(k): v for k, v in (answers or {}).items() if isinstance(v, dict)}
        for need_id, key in session.hue_keys.items():
            merged[need_id] = {**(merged.get(need_id) or {}), **key}
        try:
            result = build_harmony_import(session.backup, hub_version=hub_version, rendered=session.rendered,
                                          answers=merged)
        except ValueError as err:
            raise HarmonySessionError("invalid", str(err)) from err
        session.last = result
        return {
            "filename": session.filename,
            "hub_version": result.hub_version,
            "bundle": result.bundle,
            "account": result.to_dict(),
            "paired": sorted(session.hue_keys),
            "report": build_report(session.backup),
        }

    def _target(self, session: HarmonySession, target_id: str) -> Any:
        if session.last is not None:
            for target in (*session.last.needs, *session.last.offers):
                if target.id == target_id:
                    return target
            for device in session.last.devices:
                if device.offer and device.offer.id == target_id:
                    return device.offer
        return None

    def discover(self, session_id: Any, target_id: str) -> dict[str, Any]:
        session = self.get(session_id)
        target = self._target(session, target_id)
        if target is None or not getattr(target, "ssdp_target", None):
            raise HarmonySessionError("not_found", "Nothing to look for")
        found = harmony_network.ssdp_search(target.ssdp_target, timeout=SSDP_TIMEOUT_S)
        match = harmony_network.match_usn(getattr(target, "usn", None), found)
        return {"target_id": target.id, "match": match.ip if match else None,
                "candidates": [{"ip": d.ip, "server": d.server} for d in found]}

    def pair_hue(self, session_id: Any, need_id: str, ip: Optional[str] = None) -> dict[str, Any]:
        session = self.get(session_id)
        need = self._target(session, need_id)
        if need is None or getattr(need, "kind", None) != "hue_key":
            raise HarmonySessionError("not_found", "No Hue bridge to pair with")
        address = str(ip or need.ip or "").strip()
        if not address:
            raise HarmonySessionError("no_address", "Give the bridge's address")
        try:
            key = harmony_network.pair_hue(address)
        except harmony_network.HuePairingError as err:
            raise HarmonySessionError(err.code, str(err)) from err
        except ValueError as err:
            raise HarmonySessionError("no_address", "The bridge's address is not an IPv4 address") from err
        session.hue_keys[need.id] = {"app_key": key, "ip": address}
        return {"need_id": need.id, "paired": True, "ip": address}


__all__ = ["HarmonySession", "HarmonySessionError", "HarmonySessions", "MAX_SESSIONS", "SESSION_TTL_S"]
