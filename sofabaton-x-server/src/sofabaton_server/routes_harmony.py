"""Harmony import over REST (plan H5): a Logitech Harmony backup into a restorable bundle.

``POST /harmony/upload`` reads the backup file (the request body) into a session
that keeps only the parsed model: the bytes, which may hold Wifi passwords and
account keys, are dropped at once and never stored or logged. Then, by session:

* ``POST /hubs/{hub_id}/harmony/convert``: the devices-only ``hub_bundle`` for
  that hub's model, the conversion summary and the diagnostic report;
* ``POST /harmony/discover``: one SSDP search for a need or an offer;
* ``POST /harmony/pair-hue``: pair with a Hue bridge after its link button (the
  response omits the key, which conversion embeds in Hue command paths);
* ``DELETE /harmony/sessions/{session_id}``: drop the session.

None of these talks to a Sofabaton hub; the bundle is restored with ``POST
/hubs/{hub_id}/restore``. Upload, convert, discover and forget are free like the
other control routes; pairing creates a key on the user's bridge and needs write
access.
"""

from __future__ import annotations

from typing import Any, Optional

from fastapi import APIRouter, Request, Response
from pydantic import BaseModel, ConfigDict, Field
from starlette.concurrency import run_in_threadpool

from sofabaton.harmony_backup import HarmonyBackupError
from sofabaton.harmony_session import HarmonySessionError, HarmonySessions

from . import API_PREFIX
from .models import Problem
from .problems import ApiProblem
from .routes_edit import _proxy

router = APIRouter(prefix=API_PREFIX, tags=["harmony"])

_ERRORS: dict[int | str, dict[str, Any]] = {404: {"model": Problem}, 409: {"model": Problem}, 422: {"model": Problem},
                                          502: {"model": Problem}}
_MODELS = ("X1", "X1S", "X2")
#: Session errors as problems: (status, type, title).
_PROBLEMS = {
    "expired": (404, "harmony_session_expired", "The Harmony backup is no longer loaded"),
    "not_found": (404, "not_found", "Nothing to act on in this session"),
    "no_address": (422, "invalid_request", "No usable bridge address"),
    "link_button": (409, "hue_link_button", "Press the bridge's link button first"),
    "refused": (409, "hue_refused", "The bridge refused to pair"),
    "unreachable": (502, "hue_unreachable", "No Hue bridge answered"),
}


class HarmonyUploadView(BaseModel):
    session_id: str
    filename: str
    devices: int


class HarmonyConvertRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    session_id: str
    answers: dict[str, dict[str, Any]] = Field(default_factory=dict, description=(
        'Use setup IDs from needs and offers. Supply {"ip": ...} for an address or {"ip": ..., "port": ...} '
        'for HTTP receiver control. The optional port must be an integer from 1 to 65535.'))


class HarmonyConvertView(BaseModel):
    filename: str
    hub_version: str
    bundle: dict[str, Any] = Field(description="Devices-only hub_bundle for POST /hubs/{hub_id}/restore. Includes paired Hue keys in command paths. Keep private.")
    account: dict[str, Any] = Field(description="Conversion summary for each device, including required setup and optional network control")
    paired: list[str] = Field(description="Setup IDs of Hue bridges paired in this session")
    report: dict[str, Any] = Field(description="Diagnostic report with device makes, models, types and protocols. Omits user-assigned names, command codes and network addresses.")


class HarmonyTargetRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    session_id: str
    target_id: str


class HarmonyCandidate(BaseModel):
    ip: str
    server: str = ""


class HarmonyDiscoverView(BaseModel):
    target_id: str
    match: Optional[str] = None
    candidates: list[HarmonyCandidate]


class HarmonyPairRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    session_id: str
    need_id: str
    ip: Optional[str] = None


class HarmonyPairView(BaseModel):
    need_id: str
    paired: bool
    ip: str


def _sessions(request: Request) -> HarmonySessions:
    store = getattr(request.app.state, "harmony_sessions", None)
    if not isinstance(store, HarmonySessions):
        store = request.app.state.harmony_sessions = HarmonySessions()
    return store


async def _call(func, *args: Any) -> Any:
    try:
        return await run_in_threadpool(func, *args)
    except HarmonySessionError as err:
        status, type_, title = _PROBLEMS.get(err.code, (422, "invalid_request", "Cannot complete this import step"))
        raise ApiProblem(status, type_, title, detail=str(err)) from None


@router.post("/harmony/upload", operation_id="uploadHarmonyBackup", response_model=HarmonyUploadView,
             summary="Upload a Logitech Harmony backup for conversion",
             description="The server discards the uploaded file and keeps extracted device data for up to 15 minutes. "
                         "It ignores Wifi passwords and account keys in the backup.",
             responses={422: {"model": Problem}})
async def upload_harmony_backup(request: Request, filename: str = "backup") -> HarmonyUploadView:
    data = await request.body()
    try:
        result = await run_in_threadpool(_sessions(request).read, data, filename[:200])
    except HarmonyBackupError as err:
        raise ApiProblem(422, f"harmony_{err.code}", "Cannot read this Harmony backup", detail=str(err)) from None
    finally:
        del data  # the upload may hold secrets: keep only the parsed model
    return HarmonyUploadView(**result)


@router.post("/hubs/{hub_id}/harmony/convert", operation_id="convertHarmonyBackup",
             response_model=HarmonyConvertView,
             summary="Convert a loaded Harmony backup for this hub's model (nothing is written)",
             responses=_ERRORS)
async def convert_harmony_backup(request: Request, hub_id: str, body: HarmonyConvertRequest) -> HarmonyConvertView:
    proxy = _proxy(request, hub_id)
    version = str((await proxy.status()).hub_version or "").upper()
    if version not in _MODELS:
        raise ApiProblem(409, "hub_model_unknown", "The hub's model is not known yet", hub_id=hub_id)
    result = await _call(_sessions(request).convert, body.session_id, version, body.answers)
    return HarmonyConvertView(**result)


@router.post("/harmony/discover", operation_id="discoverHarmonyDevice", response_model=HarmonyDiscoverView,
             summary="Search the local network for devices matching the selected Harmony device (SSDP)",
             responses=_ERRORS)
async def discover_harmony_device(request: Request, body: HarmonyTargetRequest) -> HarmonyDiscoverView:
    result = await _call(_sessions(request).discover, body.session_id, body.target_id)
    return HarmonyDiscoverView(**result)


@router.post("/harmony/pair-hue", operation_id="pairHarmonyHue", response_model=HarmonyPairView,
             summary="Pair after pressing the Hue bridge link button",
             description="Requires write access. Pairing creates a key on the bridge. The response omits this key. "
                         "Conversion embeds it in Hue commands. Keep the converted backup private.",
             responses=_ERRORS)
async def pair_harmony_hue(request: Request, body: HarmonyPairRequest) -> HarmonyPairView:
    result = await _call(_sessions(request).pair_hue, body.session_id, body.need_id, body.ip)
    return HarmonyPairView(**result)


@router.delete("/harmony/sessions/{session_id}", operation_id="forgetHarmonySession", status_code=204,
               summary="Drop a Harmony import session")
async def forget_harmony_session(request: Request, session_id: str) -> Response:
    _sessions(request).forget(session_id)
    return Response(status_code=204)
