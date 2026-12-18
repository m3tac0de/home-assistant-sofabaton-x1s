"""FastAPI application factory.

Wires settings, hub management, discovery, jobs, callbacks, REST routes
and the WebSocket lifecycle. The OpenAPI document uses stable operation
IDs, named components, the advertised server URL and any root path for
generated clients.
"""

from __future__ import annotations

import logging
import time
from contextlib import asynccontextmanager
from dataclasses import dataclass, field
from typing import Any, AsyncIterator, Optional

from fastapi import Depends, FastAPI

from . import API_PREFIX, API_VERSION, __version__
from .access import ADMIN, WRITE, CorsMiddleware, OriginPolicy, enforce_access, operation_classes
from .auth import AuthStore, LoginThrottle
from .callbacks import CallbackService, ListenerState
from .mqtt_client import MqttState
from .backup_stage import BackupStage
from .config import Settings
from .discovery import DiscoveryService
from .homekit import HomeKitService
from .jobs import JobRunner
from .manager import HubManager
from .problems import install as install_problem_handler, problem_body
from .routes_callbacks import router as callbacks_router, server_router as callback_listener_router
from .routes_apply import router as apply_router
from .routes_auth import router as auth_router
from .routes_mqtt import router as mqtt_router
from .routes_discovery import router as discovery_router
from .routes_edit import router as edit_router
from .routes_homekit import bridge_router as homekit_bridge_router, router as homekit_router
from .routes_hub_data import router as hub_data_router
from .routes_harmony import router as harmony_router
from .routes_hubs import router as hubs_router
from .routes_payload import router as payload_router
from .routes_settings import router as settings_router
from .routes_snapshot import router as snapshot_router
from .store import ApplyStore
from .tls import CertificateReloader
from .routes_updates import router as updates_router
from .updates import UpdateChecker, UpdateStatus
from .routes_ui import router as ui_router, ui_pages_router
from .hub_updates import CacheVersions, HubUpdates
from .ws import WS_MESSAGE_TYPES, EventRelay, WsPress, WsServerEvent, router as events_router

# ``sofabaton`` is the library's import name (PyPI: sofabaton-x). Only
# its version is needed at the skeleton stage; the hub manager (S1) is
# where AsyncXProxy comes in.
from sofabaton import __version__ as library_version

log = logging.getLogger(__name__)



@dataclass(frozen=True)
class AuthInfo:
    """Whether writes need a credential: false until the admin account exists."""

    claimed: bool


@dataclass(frozen=True)
class ServerInfo:
    """What ``GET /api/v1/server`` returns (and what the mDNS TXT says, in full)."""

    name: str
    version: str
    library_version: str
    api_version: str
    api_path: str
    hubs: int
    uptime_seconds: float
    base_url: str | None = None
    features: list[str] = field(default_factory=list)
    # Minted at boot; the press sequence and ring belong to it.
    instance_id: str = ""
    callback_listener: ListenerState | None = None
    # The broker connection for X2 Wifi Devices on the mqtt transport; never the password.
    mqtt: MqttState | None = None
    # The last PyPI update check (GET /server/updates says the same); answering this fetches nothing.
    update: UpdateStatus | None = None
    # Access (auth plan): once claimed, writes need a token (mDNS TXT says auth=1).
    auth: AuthInfo | None = None


def create_app(settings: Settings | None = None, *, manager: Optional[HubManager] = None,
               discovery: Optional[DiscoveryService] = None,
               ws_queue_size: Optional[int] = None,
               callbacks: Optional[CallbackService] = None,
               backup_keep_seconds: Optional[float] = None,
               update_checker: Optional[UpdateChecker] = None,
               tls_reloader: Optional["CertificateReloader"] = None,
               homekit: Optional[HomeKitService] = None) -> FastAPI:
    """Build the application. ``manager`` is injectable for tests; by
    default one is created from the settings and started with the app.
    ``tls_reloader`` (built-in TLS, ``tls.py``) only needs its poll run
    with the app; the CLI hands its context to uvicorn."""

    settings = settings or Settings()
    started = time.monotonic()
    hub_manager = manager or HubManager(settings)
    discovery_service = discovery or DiscoveryService(settings, hub_manager)
    job_runner = JobRunner(problem_for=problem_body)
    hub_manager.jobs = job_runner
    # A job follows its hub from host id to MAC id (CR-S1-1).
    hub_manager.on_rekey(job_runner.rekey)
    # Before the event relay: a finished backup is announced with its expiry set.
    backup_stage = BackupStage(job_runner, **({"keep_seconds": backup_keep_seconds} if backup_keep_seconds is not None else {}))
    callback_service = callbacks or CallbackService(hub_manager, settings)
    homekit_service = homekit or HomeKitService(hub_manager, settings, callbacks=callback_service)
    checker = update_checker or UpdateChecker(settings)
    auth_store = AuthStore(settings.data_dir)
    origin_policy = OriginPolicy(settings)
    discovery_service.auth_claimed = lambda: auth_store.claimed

    @asynccontextmanager
    async def lifespan(_app: FastAPI) -> AsyncIterator[None]:
        # Discovery first: it owns the shared Zeroconf the proxies adopt.
        await discovery_service.start()
        await hub_manager.start()
        # Then the callback devices: pending intents reconcile against
        # the running hubs, and the listener comes up when any exist.
        await callback_service.start()
        # The Apple Home TVs of the hubs whose switch is on (each waits for
        # its hub's activities if they are not cached yet).
        await homekit_service.start()
        # Last, and a schedule only: no request leaves unless update_check is on.
        await checker.start()
        if tls_reloader is not None:
            await tls_reloader.start()
        if not auth_store.claimed:
            # Decision 2: as open as 0.2.1 until someone sets up access; say so once per start.
            log.warning("access is not set up: anyone who can reach this server can change hubs and settings; "
                        "set up an admin account in the control panel (Server settings > Access)")
        try:
            yield
        finally:
            await hub_updates.stop()
            if tls_reloader is not None:
                await tls_reloader.stop()
            await checker.stop()
            await job_runner.shutdown()
            backup_stage.close()
            await homekit_service.stop()
            await callback_service.stop()
            await hub_manager.stop()
            await discovery_service.stop()
            auth_store.flush()

    app = FastAPI(
        lifespan=lifespan,
        title="sofabaton-x-server",
        version=__version__,
        description=(
            "REST + WebSocket over the sofabaton-x library for Sofabaton "
            "X1 / X1S / X2 hubs. LAN service. Reads and control calls are free; "
            "once the admin account exists, every other write needs a token "
            "(Authorization: Bearer, or X-Sofabaton-Token) made in the control panel."
        ),
        root_path=settings.root_path,
        # An advertised URL already carries any public prefix, so it must
        # be the one and only servers entry; without one, FastAPI's own
        # root-path entry is the best hint a client gets.
        servers=[{"url": settings.advertise_url}] if settings.advertise_url else None,
        root_path_in_servers=not bool(settings.advertise_url),
        openapi_url=f"{API_PREFIX}/openapi.json",
        docs_url=f"{API_PREFIX}/docs",
        redoc_url=None,
        # The Origin guard and the access classes (access.py) for every route.
        dependencies=[Depends(enforce_access)],
    )
    app.add_middleware(CorsMiddleware, policy=origin_policy)
    app.state.settings = settings
    app.state.hub_manager = hub_manager
    app.state.discovery = discovery_service
    app.state.job_runner = job_runner
    app.state.backup_stage = backup_stage
    app.state.apply_store = ApplyStore(settings.data_dir, keep=settings.apply_keep)
    apply_store = app.state.apply_store
    # A removed hub's apply records go with it: a re-added hub must not
    # resume or replay them (CR-S1-6).
    hub_manager.on_server_event(
        lambda hub_id, kind: apply_store.delete_hub(hub_id) if kind == "hub_removed" else None
    )
    relay = EventRelay(hub_manager, jobs=job_runner, **({"maxsize": ws_queue_size} if ws_queue_size else {}))
    relay.instance_id = callback_service.ring.instance_id
    callback_service.on_press(lambda press: relay.publish(press.hub_id, WsPress(**press.to_dict())))
    app.state.event_relay = relay
    # Each hub's cache version (in every hub view) and the hub_update
    # frames for the clients that ask for them (the control panel).
    cache_versions = CacheVersions(hub_manager)
    hub_manager.cache_versions = cache_versions
    hub_updates = HubUpdates(hub_manager, relay, cache_versions, jobs=job_runner)
    app.state.hub_updates = hub_updates
    app.state.callbacks = callback_service
    app.state.homekit = homekit_service
    app.state.update_checker = checker
    app.state.tls_reloader = tls_reloader
    app.state.auth = auth_store
    app.state.origin_policy = origin_policy
    app.state.login_throttle = LoginThrottle()
    # A finished check (either source) tells open panels to re-read GET /server.
    checker.on_result(lambda _result: relay.publish("", WsServerEvent(hub_id="", kind="update_check")))
    install_problem_handler(app)
    app.include_router(auth_router)
    app.include_router(hubs_router)
    app.include_router(callbacks_router)
    app.include_router(callback_listener_router)
    app.include_router(settings_router)
    app.include_router(mqtt_router)
    app.include_router(updates_router)
    app.include_router(hub_data_router)
    app.include_router(homekit_router)
    app.include_router(homekit_bridge_router)
    app.include_router(snapshot_router)
    app.include_router(edit_router)
    app.include_router(apply_router)
    app.include_router(payload_router)
    app.include_router(harmony_router)
    app.include_router(events_router)
    app.include_router(discovery_router)
    app.include_router(ui_router)
    app.include_router(ui_pages_router)
    _publish_ws_components(app)


    @app.get(
        f"{API_PREFIX}/server",
        operation_id="getServerInfo",
        response_model=ServerInfo,
        summary="Identify the server",
        tags=["server"],
    )
    async def get_server_info() -> ServerInfo:
        return ServerInfo(
            name="sofabaton-x-server",
            version=__version__,
            library_version=library_version,
            api_version=API_VERSION,
            api_path=API_PREFIX,
            hubs=_hub_count(app),
            uptime_seconds=round(time.monotonic() - started, 1),
            base_url=settings.advertise_url,
            features=(["discovery"] if discovery_service.enabled else []) + ["callbacks"]
                     + (["mqtt"] if callback_service.mqtt.configured else [])
                     + (["homekit"] if homekit_service.available else []),
            instance_id=callback_service.ring.instance_id,
            callback_listener=callback_service.listener_state(),
            mqtt=callback_service.mqtt_state(),
            update=checker.status(),
            auth=AuthInfo(claimed=auth_store.claimed),
        )

    return app


def _hub_count(app: FastAPI) -> int:
    manager: Any = getattr(app.state, "hub_manager", None)
    return int(manager.count()) if manager is not None else 0


_SECURITY_SCHEMES = {
    "bearerAuth": {
        "type": "http", "scheme": "bearer",
        "description": "A write token (sbx_...) made in the control panel under Server settings > Access.",
    },
    "tokenHeader": {
        "type": "apiKey", "in": "header", "name": "X-Sofabaton-Token",
        "description": "The same token, for clients whose Authorization header belongs to a reverse proxy's own auth.",
    },
    "sessionCookie": {
        "type": "apiKey", "in": "cookie", "name": "sbx_session_<install id>",
        "description": "The control panel's sign-in (POST /auth/login); the name carries the server's install id.",
    },
}


def _apply_security(spec: dict, classes: dict[str, str], problem_ref: dict) -> None:
    """``security`` per operation from the access classes (access.py).

    Free operations say so with an empty list; the enforcement only
    applies once the admin account exists, which the document cannot
    know, so the descriptions of the schemes say it.
    """

    spec.setdefault("components", {})["securitySchemes"] = _SECURITY_SCHEMES
    unauthorized = {"description": "No valid credential (once access is set up)",
                    "content": {"application/json": {"schema": problem_ref}}}
    forbidden = {"description": "Refused: another website's request, or a token on an admin route",
                 "content": {"application/json": {"schema": problem_ref}}}
    for operations in spec.get("paths", {}).values():
        for operation in operations.values():
            if not isinstance(operation, dict) or "operationId" not in operation:
                continue
            kind = classes.get(operation["operationId"])
            responses = operation.setdefault("responses", {})
            if kind == WRITE:
                operation["security"] = [{"bearerAuth": []}, {"tokenHeader": []}, {"sessionCookie": []}]
                responses.setdefault("401", unauthorized)
                responses.setdefault("403", forbidden)
            elif kind == ADMIN:
                operation["security"] = [{"sessionCookie": []}]
                responses.setdefault("401", unauthorized)
                responses.setdefault("403", forbidden)
            else:
                operation["security"] = []


def _publish_ws_components(app: FastAPI) -> None:
    """Add the WebSocket message types to the OpenAPI components.

    OpenAPI cannot describe a WebSocket route, but generated clients
    still want the message types. The document's ``info.description``
    points at the endpoint; the schemas ride along as components under
    their dataclass names.
    """

    from pydantic import TypeAdapter

    default_openapi = app.openapi

    def openapi() -> dict:
        if app.openapi_schema:
            return app.openapi_schema
        spec = default_openapi()
        components = spec.setdefault("components", {}).setdefault("schemas", {})
        for message_type in WS_MESSAGE_TYPES:
            schema = TypeAdapter(message_type).json_schema(
                mode="serialization", ref_template="#/components/schemas/{model}"
            )
            for name, definition in schema.pop("$defs", {}).items():
                components.setdefault(name, definition)
            components[message_type.__name__] = schema
        # The document is committed and compared byte for byte, so nothing
        # in it may depend on the framework version: FastAPI's default 422
        # description changed wording between releases, and its
        # HTTPValidationError body is not what this app sends. Every 422
        # the app can produce is a Problem (the validation handler in
        # problems.py makes that true for bad input too), so the contract
        # states its own description and schema.
        problem_ref = {"$ref": "#/components/schemas/Problem"}
        for operations in spec.get("paths", {}).values():
            for operation in operations.values():
                responses = operation.get("responses", {}) if isinstance(operation, dict) else {}
                if "422" in responses:
                    responses["422"] = {
                        "description": "Validation error",
                        "content": {"application/json": {"schema": problem_ref}},
                    }
        for orphan in ("HTTPValidationError", "ValidationError"):
            components.pop(orphan, None)
        _apply_security(spec, operation_classes(app.routes), problem_ref)
        blank = chr(10) + chr(10)
        spec["info"]["description"] = (
            spec["info"].get("description", "")
            + blank
            + f"WebSocket: `{API_PREFIX}/events` (optional `?hub_id=` filter, repeatable) streams "
            "WsHello once, then WsHubEvent / WsServerEvent / WsJobEvent / WsPress / WsDropped messages (see components)."
        )
        app.openapi_schema = spec
        return spec

    app.openapi = openapi  # type: ignore[method-assign]
