"""Harmony import for the Backup tab (plan H5): upload view, session and WebSocket API.

The browser posts the backup file to :class:`SofabatonHarmonyUploadView`. The view
reads it in memory, keeps only the parsed model (no secrets: the reader never
copies one) in a short-lived session, and drops the bytes. The WebSocket commands
then work on that session:

* ``harmony/convert``: the devices-only bundle, the account, the needs and offers,
  and the anonymous report, for the selected hub's model;
* ``harmony/discover``: one SSDP search for a need or an offer;
* ``harmony/pair_hue``: pair with a Hue bridge after its link button; the key
  stays in the session and only ever reaches the bundle's Hue command paths;
* ``harmony/forget``: drop the session.

Nothing here talks to a Sofabaton hub; the restore goes through the normal
``backup/restore`` command.
"""

from __future__ import annotations

import json
import logging
import secrets
import time
from dataclasses import dataclass, field
from typing import Any, Optional

import voluptuous as vol
from aiohttp import web
from homeassistant.components import websocket_api
from homeassistant.components.http import HomeAssistantView
from homeassistant.core import HomeAssistant

from . import runtime
from .const import DOMAIN
from .lib.harmony_backup import HarmonyBackup, HarmonyBackupError, read_harmony_backup
from .lib.harmony_import import HarmonyImport, build_harmony_import
from .lib.harmony_ir import RenderedDevice, render_backup
from .lib.harmony_network import HuePairingError, match_usn, pair_hue, ssdp_search
from .lib.harmony_report import build_report

_LOGGER = logging.getLogger(__name__)

SESSION_TTL_S = 15 * 60
MAX_SESSIONS = 4
SSDP_TIMEOUT_S = 3.0
_SESSIONS_KEY = "harmony_sessions"


@dataclass
class HarmonySession:
    backup: HarmonyBackup
    filename: str
    created: float = field(default_factory=time.monotonic)
    rendered: Optional[tuple[RenderedDevice, ...]] = None
    #: Hue keys from pairing, by need id; never sent to the browser on their own.
    hue_keys: dict[str, dict[str, str]] = field(default_factory=dict)
    last: Optional[HarmonyImport] = None


def _sessions(hass: HomeAssistant) -> dict[str, HarmonySession]:
    store = hass.data.setdefault(DOMAIN, {}).setdefault(_SESSIONS_KEY, {})
    now = time.monotonic()
    for key in [k for k, s in store.items() if now - s.created > SESSION_TTL_S]:
        store.pop(key, None)
    return store


def _session(hass: HomeAssistant, session_id: Any) -> Optional[HarmonySession]:
    return _sessions(hass).get(str(session_id or ""))


def add_session(hass: HomeAssistant, backup: HarmonyBackup, filename: str) -> str:
    store = _sessions(hass)
    while len(store) >= MAX_SESSIONS:
        store.pop(min(store, key=lambda k: store[k].created), None)
    session_id = secrets.token_urlsafe(16)
    store[session_id] = HarmonySession(backup, filename)
    return session_id


class SofabatonHarmonyUploadView(HomeAssistantView):
    """``POST /api/sofabaton_x1s/harmony/upload?filename=...`` with the file as the body."""

    url = "/api/sofabaton_x1s/harmony/upload"
    name = "api:sofabaton_x1s:harmony_upload"
    requires_auth = True

    def __init__(self, hass: HomeAssistant) -> None:
        self.hass = hass

    async def post(self, request: web.Request) -> web.Response:
        filename = str(request.query.get("filename") or "backup")[:200]
        data = await request.read()
        try:
            backup = await self.hass.async_add_executor_job(_read, data, filename)
        except HarmonyBackupError as err:
            return _json({"code": err.code, "message": str(err)}, status=400)
        finally:
            del data  # the upload may hold secrets: keep only the parsed model
        session_id = add_session(self.hass, backup, filename)
        _LOGGER.info("[%s] Harmony backup read: %d devices", DOMAIN, len(backup.devices))
        return _json({"session_id": session_id, "filename": filename, "devices": len(backup.devices)})


def _json(payload: dict[str, Any], *, status: int = 200) -> web.Response:
    return web.Response(status=status, text=json.dumps(payload), content_type="application/json")


def _read(data: bytes, filename: str) -> HarmonyBackup:
    return read_harmony_backup(data, filename=filename)


def _convert(session: HarmonySession, hub_version: str, answers: dict[str, Any]) -> dict[str, Any]:
    if session.rendered is None:
        session.rendered = render_backup(session.backup)
    merged = dict(answers)
    for need_id, key in session.hue_keys.items():
        merged[need_id] = {**(merged.get(need_id) or {}), **key}
    result = build_harmony_import(session.backup, hub_version=hub_version, rendered=session.rendered, answers=merged)
    session.last = result
    return {
        "filename": session.filename,
        "hub_version": result.hub_version,
        "bundle": result.bundle,
        "account": result.to_dict(),
        "paired": sorted(session.hue_keys),
        "report": build_report(session.backup),
    }


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/harmony/convert",
        vol.Required("session_id"): str,
        vol.Required("entry_id"): str,
        vol.Optional("answers", default={}): dict,
    }
)
@websocket_api.async_response
async def ws_harmony_convert(hass: HomeAssistant, connection, msg: dict[str, Any]) -> None:
    session = _session(hass, msg["session_id"])
    if session is None:
        connection.send_error(msg["id"], "expired", "The Harmony backup is no longer loaded; choose the file again")
        return
    hub = await runtime._async_resolve_hub_from_data(hass, {"entry_id": msg["entry_id"]})
    version = str(getattr(hub, "version", "") or "").upper() if hub is not None else ""
    if version not in ("X1", "X1S", "X2"):
        connection.send_error(msg["id"], "not_found", "The hub's model is not known yet")
        return
    answers = {str(k): v for k, v in (msg.get("answers") or {}).items() if isinstance(v, dict)}
    try:
        payload = await hass.async_add_executor_job(_convert, session, version, answers)
    except ValueError as err:
        connection.send_error(msg["id"], "invalid", str(err))
        return
    connection.send_result(msg["id"], payload)


def _target(session: HarmonySession, target_id: str) -> Any:
    if session.last is None:
        return None
    return next((t for t in (*session.last.needs, *session.last.offers) if t.id == target_id), None)


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/harmony/discover",
        vol.Required("session_id"): str,
        vol.Required("target_id"): str,
    }
)
@websocket_api.async_response
async def ws_harmony_discover(hass: HomeAssistant, connection, msg: dict[str, Any]) -> None:
    session = _session(hass, msg["session_id"])
    target = _target(session, msg["target_id"]) if session is not None else None
    if target is None or not getattr(target, "ssdp_target", None):
        connection.send_error(msg["id"], "not_found", "Nothing to look for")
        return
    found = await hass.async_add_executor_job(lambda: ssdp_search(target.ssdp_target, timeout=SSDP_TIMEOUT_S))
    match = match_usn(getattr(target, "usn", None), found)
    connection.send_result(msg["id"], {
        "target_id": target.id,
        "match": match.ip if match else None,
        "candidates": [{"ip": d.ip, "server": d.server} for d in found],
    })


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/harmony/pair_hue",
        vol.Required("session_id"): str,
        vol.Required("need_id"): str,
        vol.Optional("ip"): str,
    }
)
@websocket_api.async_response
async def ws_harmony_pair_hue(hass: HomeAssistant, connection, msg: dict[str, Any]) -> None:
    session = _session(hass, msg["session_id"])
    need = _target(session, msg["need_id"]) if session is not None else None
    if need is None or getattr(need, "kind", None) != "hue_key":
        connection.send_error(msg["id"], "not_found", "No Hue bridge to pair with")
        return
    ip = str(msg.get("ip") or need.ip or "").strip()
    if not ip:
        connection.send_error(msg["id"], "no_address", "Give the bridge's address")
        return
    try:
        key = await hass.async_add_executor_job(pair_hue, ip)
    except HuePairingError as err:
        connection.send_error(msg["id"], err.code, str(err))
        return
    except ValueError:
        connection.send_error(msg["id"], "no_address", "The bridge's address is not an IPv4 address")
        return
    assert session is not None
    session.hue_keys[need.id] = {"app_key": key, "ip": ip}
    connection.send_result(msg["id"], {"need_id": need.id, "paired": True, "ip": ip})


@websocket_api.websocket_command(
    {vol.Required("type"): f"{DOMAIN}/harmony/forget", vol.Required("session_id"): str}
)
@websocket_api.async_response
async def ws_harmony_forget(hass: HomeAssistant, connection, msg: dict[str, Any]) -> None:
    _sessions(hass).pop(str(msg["session_id"]), None)
    connection.send_result(msg["id"], {"forgotten": True})


COMMANDS = (ws_harmony_convert, ws_harmony_discover, ws_harmony_pair_hue, ws_harmony_forget)


def register(hass: HomeAssistant) -> None:
    """Register the upload view and the WebSocket commands (once)."""

    domain_data = hass.data.setdefault(DOMAIN, {})
    if domain_data.get("harmony_registered"):
        return
    for command in COMMANDS:
        websocket_api.async_register_command(hass, command)
    hass.http.register_view(SofabatonHarmonyUploadView(hass))
    domain_data["harmony_registered"] = True
