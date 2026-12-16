"""Harmony import for the Backup tab (plan H5): upload view and WebSocket API.

The browser posts the backup file to :class:`SofabatonHarmonyUploadView`, which
reads it into a :class:`~.lib.harmony_session.HarmonySessions` session (only the
parsed model is kept; the bytes are dropped) and the WebSocket commands work on
that session:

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
from typing import Any

import voluptuous as vol
from aiohttp import web
from homeassistant.components import websocket_api
from homeassistant.components.http import HomeAssistantView
from homeassistant.core import HomeAssistant

from . import runtime
from .const import DOMAIN
from .lib.harmony_backup import HarmonyBackupError
from .lib.harmony_session import HarmonySessionError, HarmonySessions

_LOGGER = logging.getLogger(__name__)

_SESSIONS_KEY = "harmony_sessions"


def sessions(hass: HomeAssistant) -> HarmonySessions:
    domain_data = hass.data.setdefault(DOMAIN, {})
    store = domain_data.get(_SESSIONS_KEY)
    if not isinstance(store, HarmonySessions):
        store = domain_data[_SESSIONS_KEY] = HarmonySessions()
    return store


def _json(payload: dict[str, Any], *, status: int = 200) -> web.Response:
    return web.Response(status=status, text=json.dumps(payload), content_type="application/json")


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
            result = await self.hass.async_add_executor_job(sessions(self.hass).read, data, filename)
        except HarmonyBackupError as err:
            return _json({"code": err.code, "message": str(err)}, status=400)
        finally:
            del data  # the upload may hold secrets: keep only the parsed model
        _LOGGER.info("[%s] Harmony backup read: %d devices", DOMAIN, result["devices"])
        return _json(result)


async def _run(hass: HomeAssistant, connection, msg: dict[str, Any], func, *args: Any) -> None:
    try:
        result = await hass.async_add_executor_job(func, *args)
    except HarmonySessionError as err:
        connection.send_error(msg["id"], err.code, str(err))
        return
    except ValueError as err:
        connection.send_error(msg["id"], "invalid", str(err))
        return
    connection.send_result(msg["id"], result)


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/harmony/convert",
        vol.Required("session_id"): str,
        vol.Required("entry_id"): str,
        vol.Optional("answers", default={}): dict,
    }
)
@websocket_api.async_response
async def _ws_harmony_convert(hass: HomeAssistant, connection, msg: dict[str, Any]) -> None:
    hub = await runtime._async_resolve_hub_from_data(hass, {"entry_id": msg["entry_id"]})
    version = str(getattr(hub, "version", "") or "").upper() if hub is not None else ""
    if version not in ("X1", "X1S", "X2"):
        connection.send_error(msg["id"], "not_found", "The hub's model is not known yet")
        return
    await _run(hass, connection, msg, sessions(hass).convert, msg["session_id"], version, msg.get("answers") or {})


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/harmony/discover",
        vol.Required("session_id"): str,
        vol.Required("target_id"): str,
    }
)
@websocket_api.async_response
async def _ws_harmony_discover(hass: HomeAssistant, connection, msg: dict[str, Any]) -> None:
    await _run(hass, connection, msg, sessions(hass).discover, msg["session_id"], msg["target_id"])


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/harmony/pair_hue",
        vol.Required("session_id"): str,
        vol.Required("need_id"): str,
        vol.Optional("ip"): str,
    }
)
@websocket_api.async_response
async def _ws_harmony_pair_hue(hass: HomeAssistant, connection, msg: dict[str, Any]) -> None:
    await _run(hass, connection, msg, sessions(hass).pair_hue, msg["session_id"], msg["need_id"], msg.get("ip"))


@websocket_api.websocket_command(
    {vol.Required("type"): f"{DOMAIN}/harmony/forget", vol.Required("session_id"): str}
)
@websocket_api.async_response
async def _ws_harmony_forget(hass: HomeAssistant, connection, msg: dict[str, Any]) -> None:
    sessions(hass).forget(msg["session_id"])
    connection.send_result(msg["id"], {"forgotten": True})


#: The WebSocket commands; the integration registers them with its others.
COMMANDS = (_ws_harmony_convert, _ws_harmony_discover, _ws_harmony_pair_hue, _ws_harmony_forget)


def register(hass: HomeAssistant) -> None:
    """Register the upload view (once)."""

    domain_data = hass.data.setdefault(DOMAIN, {})
    if domain_data.get("harmony_view_registered"):
        return
    hass.http.register_view(SofabatonHarmonyUploadView(hass))
    domain_data["harmony_view_registered"] = True
