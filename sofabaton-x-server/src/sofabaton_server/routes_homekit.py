"""``/api/v1/hubs/{hub_id}/homekit``: a hub as an Apple Home TV (homekit.py).

* ``GET``: the switch and what runs for it (read, free).
* ``PUT``: turn the switch on or off (write).
* ``GET .../setup``: the setup code and QR payload (write class: the code
  is what lets a phone pair, so a claimed server shows it to a token or
  the panel's session only; access.SECRET_READ_OPERATIONS).
* ``POST .../reset``: forget every Apple Home pairing (write).
"""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Request
from pydantic import BaseModel

from . import API_PREFIX
from .homekit import HomeKitService, HomeKitSetup, HomeKitView
from .homekit_buttons import HomeKitBridgeSetup, HomeKitBridgeView
from .manager import HubNotFound
from .models import Problem
from .problems import ApiProblem, hub_not_found

router = APIRouter(prefix=f"{API_PREFIX}/hubs/{{hub_id}}/homekit", tags=["homekit"])
# The Wifi Commands bridge (homekit_buttons.py): one per server, every hub's
# Apple Home Wifi Devices on it.
bridge_router = APIRouter(prefix=f"{API_PREFIX}/server/homekit", tags=["homekit"])

_ERRORS: dict[int | str, dict[str, Any]] = {404: {"model": Problem}, 503: {"model": Problem}}


class HomeKitUpdate(BaseModel):
    """Body of ``PUT /hubs/{hub_id}/homekit``."""

    enabled: bool


def _service(request: Request) -> HomeKitService:
    service: HomeKitService = request.app.state.homekit
    if not service.available:
        raise ApiProblem(503, "homekit_unavailable", "HomeKit is not available",
                         detail="the server was installed without its homekit extra (HAP-python)")
    return service


@router.get("", operation_id="getHomeKit", response_model=HomeKitView,
            summary="The hub's Apple Home TV: switch, pairing and status", responses=_ERRORS)
async def get_homekit(request: Request, hub_id: str) -> HomeKitView:
    service = _service(request)
    try:
        return service.view(hub_id)
    except HubNotFound:
        raise hub_not_found(hub_id) from None


@router.put("", operation_id="setHomeKit", response_model=HomeKitView,
            summary="Show the hub in Apple Home as a TV, or stop",
            description="On, the hub's activities become the TV's inputs and the TV starts once the hub has "
                        "shown its activities; off stops it. Pairings are kept either way "
                        "(`POST .../reset` forgets them).",
            responses=_ERRORS)
async def set_homekit(request: Request, hub_id: str, body: HomeKitUpdate) -> HomeKitView:
    service = _service(request)
    try:
        await service.set_enabled(hub_id, body.enabled)
        return service.view(hub_id)
    except HubNotFound:
        raise hub_not_found(hub_id) from None


@router.get("/setup", operation_id="getHomeKitSetup", response_model=HomeKitSetup,
            summary="The setup code Apple Home asks for", responses=_ERRORS)
async def get_homekit_setup(request: Request, hub_id: str) -> HomeKitSetup:
    service = _service(request)
    try:
        return service.setup(hub_id)
    except HubNotFound:
        raise hub_not_found(hub_id) from None


@router.post("/reset", operation_id="resetHomeKit", response_model=HomeKitView,
             summary="Forget every Apple Home pairing of this hub",
             description="The TV gets a new identity (Apple Home shows the old one as unresponsive; remove it "
                         "there) and keeps its setup code.",
             responses=_ERRORS)
async def reset_homekit(request: Request, hub_id: str) -> HomeKitView:
    service = _service(request)
    try:
        await service.reset(hub_id)
        return service.view(hub_id)
    except HubNotFound:
        raise hub_not_found(hub_id) from None


# -- the Wifi Commands bridge -----------------------------------------------------------


@bridge_router.get("", operation_id="getHomeKitBridge", response_model=HomeKitBridgeView,
                   summary="The Apple Home bridge of the Wifi Commands buttons",
                   description="Every Wifi Device of kind `homekit` is a 10-button switch on this one bridge. "
                               "It runs while any enabled hub has one; its pairing survives it stopping.",
                   responses={503: {"model": Problem}})
async def get_homekit_bridge(request: Request) -> HomeKitBridgeView:
    return _service(request).bridge_view()


@bridge_router.get("/setup", operation_id="getHomeKitBridgeSetup", response_model=HomeKitBridgeSetup,
                   summary="The bridge's setup code Apple Home asks for", responses={503: {"model": Problem}})
async def get_homekit_bridge_setup(request: Request) -> HomeKitBridgeSetup:
    return _service(request).bridge_setup()


@bridge_router.post("/reset", operation_id="resetHomeKitBridge", response_model=HomeKitBridgeView,
                    summary="Forget every Apple Home pairing of the bridge",
                    description="The bridge gets a new identity (remove the old one in Apple Home) and keeps "
                                "its setup code.",
                    responses={503: {"model": Problem}})
async def reset_homekit_bridge(request: Request) -> HomeKitBridgeView:
    service = _service(request)
    await service.reset_bridge()
    return service.bridge_view()
