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
from .manager import HubNotFound
from .models import Problem
from .problems import ApiProblem, hub_not_found

router = APIRouter(prefix=f"{API_PREFIX}/hubs/{{hub_id}}/homekit", tags=["homekit"])

_ERRORS: dict[int | str, dict[str, Any]] = {404: {"model": Problem}, 503: {"model": Problem}}


class HomeKitUpdate(BaseModel):
    """Body of ``PUT /hubs/{hub_id}/homekit``."""

    enabled: bool


def _service(request: Request) -> HomeKitService:
    service: HomeKitService = request.app.state.homekit
    if not service.available:
        raise ApiProblem(503, "homekit_unavailable", "HomeKit is not available",
                         detail="the HAP-python package is not installed")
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
