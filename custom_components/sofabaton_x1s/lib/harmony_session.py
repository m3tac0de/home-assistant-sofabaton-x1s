"""Harmony import sessions (plan H5): what a host keeps between the upload and the restore.

A host (the HA integration, the server) reads the uploaded backup into a session
and discards the uploaded file. The reader opens only the device files, never
the Wifi passwords and account keys a backup also holds. The UI then works on
the session by id:

* :meth:`HarmonySessions.convert`: the devices-only bundle, the conversion summary
  and the diagnostic report for a hub model;
* :meth:`HarmonySessions.discover`: look for a Roku or Sonos on the network by the
  USN the backup names.

Sessions expire after :data:`SESSION_TTL_S` and at most :data:`MAX_SESSIONS` are
kept. :meth:`read`, :meth:`convert` and :meth:`discover` block (parsing, SSDP):
hosts call them off their event loop.

Provisional API: not exported from the package root yet.
"""

from __future__ import annotations

import secrets
import threading
import time
from dataclasses import dataclass
from typing import Any, Callable, Optional

from . import harmony_network
from .harmony_backup import HarmonyBackup, read_harmony_backup
from .harmony_import import HarmonyImport, Need, build_harmony_import
from .harmony_ir import RenderedDevice, render_backup
from .harmony_report import build_report

SESSION_TTL_S = 15 * 60
MAX_SESSIONS = 4
SSDP_TIMEOUT_S = 3.0


class HarmonySessionError(ValueError):
    """``code``: ``expired``, ``not_found`` (nothing to look for), or ``invalid``
    (a conversion the import cannot make, such as an unknown hub model)."""

    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code


@dataclass
class HarmonySession:
    backup: HarmonyBackup
    filename: str
    created: float
    rendered: Optional[tuple[RenderedDevice, ...]] = None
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
        answers = {str(k): v for k, v in (answers or {}).items() if isinstance(v, dict)}
        try:
            result = build_harmony_import(session.backup, hub_version=hub_version, rendered=session.rendered,
                                          answers=answers)
        except ValueError as err:
            raise HarmonySessionError("invalid", str(err)) from err
        session.last = result
        return {
            "filename": session.filename,
            "hub_version": result.hub_version,
            "bundle": result.bundle,
            "account": result.to_dict(),
            "report": build_report(session.backup),
        }

    def discover(self, session_id: Any, target_id: str) -> dict[str, Any]:
        """Look for the Roku or Sonos of need ``target_id`` by its USN: ``match``
        is its address, or None when it did not answer."""

        session = self.get(session_id)
        needs = session.last.needs if session.last is not None else ()
        need: Optional[Need] = next((n for n in needs if n.id == target_id), None)
        if need is None or not need.usn or not need.ssdp_target:
            raise HarmonySessionError("not_found", "The backup does not identify this device on the network")
        found = harmony_network.ssdp_search(need.ssdp_target, timeout=SSDP_TIMEOUT_S)
        match = harmony_network.match_usn(need.usn, found)
        return {"target_id": need.id, "match": match.ip if match else None}


__all__ = ["HarmonySession", "HarmonySessionError", "HarmonySessions", "MAX_SESSIONS", "SESSION_TTL_S"]
