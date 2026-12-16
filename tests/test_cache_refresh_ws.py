"""WS + store tests for the blob-free hub cache refresh (Part 1/2)."""

import asyncio
import importlib
from types import SimpleNamespace

from homeassistant.exceptions import HomeAssistantError

integration = importlib.import_module("custom_components.sofabaton_x1s.__init__")
runtime_module = importlib.import_module("custom_components.sofabaton_x1s.runtime")
operations_module = importlib.import_module("custom_components.sofabaton_x1s.operations")


class _Conn:
    def __init__(self):
        self.result = None
        self.error = None

    def send_result(self, msg_id, payload=None):
        self.result = (msg_id, payload)

    def send_error(self, msg_id, code, message):
        self.error = (msg_id, code, message)


class _Hub:
    entry_id = "entry-1"
    name = "Living Room"
    cache_generation = 7

    def __init__(self, *, bundle=None):
        self._bundle = bundle

    async def async_get_structural_bundle(self):
        return self._bundle


class _Store:
    def __init__(self, *, enabled=True):
        self.enabled = enabled


def _run(coro):
    loop = asyncio.new_event_loop()
    try:
        return loop.run_until_complete(coro)
    finally:
        loop.close()


def _patch(monkeypatch, *, hub=None, locked=False, store=None):
    hub = hub if hub is not None else _Hub()
    async def fake_resolve(_hass, _data):
        return hub

    async def fake_store(_hass):
        return store if store is not None else _Store()

    monkeypatch.setattr(runtime_module, "_async_resolve_hub_from_data", fake_resolve)
    monkeypatch.setattr(runtime_module, "_async_get_persistent_cache_store", fake_store)

    def fake_lock(*_a, **_k):
        if locked:
            raise HomeAssistantError("The Sofabaton app is connected")

    monkeypatch.setattr(runtime_module, "_raise_if_hub_operation_locked", fake_lock)


def test_ws_refresh_all_cache_starts_operation(monkeypatch):
    conn = _Conn()
    started = {}
    _patch(monkeypatch)
    hass = SimpleNamespace(
        async_create_task=lambda coro: started.setdefault("coro", coro) or SimpleNamespace(),
        data={integration.DOMAIN: {}},
    )
    _run(integration._ws_refresh_all_cache(hass, conn, {"id": 1, "entry_id": "entry-1"}))
    assert conn.error is None
    assert "operation_id" in conn.result[1]
    started["coro"].close()


def test_ws_refresh_all_cache_busy(monkeypatch):
    conn = _Conn()
    _patch(monkeypatch)
    registry = operations_module._BackupOperationRegistry(SimpleNamespace(loop=asyncio.new_event_loop()))
    registry.create(kind="cache_refresh", entry_id="entry-1", initial_state={"status": "running"})
    hass = SimpleNamespace(
        async_create_task=lambda c: SimpleNamespace(),
        data={integration.DOMAIN: {operations_module._BACKUP_OPERATIONS_KEY: registry}},
    )
    _run(integration._ws_refresh_all_cache(hass, conn, {"id": 2, "entry_id": "entry-1"}))
    assert conn.error[1] == "busy"


def test_ws_refresh_all_cache_blocked_when_locked(monkeypatch):
    conn = _Conn()
    _patch(monkeypatch, locked=True)
    hass = SimpleNamespace(async_create_task=lambda c: SimpleNamespace(), data={integration.DOMAIN: {}})
    _run(integration._ws_refresh_all_cache(hass, conn, {"id": 3, "entry_id": "entry-1"}))
    assert conn.error[1] == "unavailable"


def test_cache_refresh_progress_messages_use_cache_language():
    rewrite = integration._cache_refresh_progress_message
    assert rewrite("Backing up device 11…") == "Refreshing device 11…"
    assert rewrite("Backed up device 11.") == "Refreshed device 11."
    assert rewrite("Backing up activity 101…") == "Refreshing activity 101…"
    assert rewrite("Finalizing backup bundle…") == "Finalizing hub cache…"
    assert (
        rewrite("Refreshing devices and activities from the hub…")
        == "Refreshing devices and activities from the hub…"
    )


def test_runtime_payload_labels_cache_refresh():
    registry = operations_module._BackupOperationRegistry(SimpleNamespace(loop=asyncio.new_event_loop()))
    registry.create(
        kind="cache_refresh",
        entry_id="entry-1",
        initial_state={"status": "running", "message": "Refreshing device 11…"},
    )
    hass = SimpleNamespace(data={integration.DOMAIN: {operations_module._BACKUP_OPERATIONS_KEY: registry}})
    hub = SimpleNamespace(entry_id="entry-1", client_connected=False)
    payload = _run(integration._async_build_control_panel_runtime_payload(hass, hub))
    assert payload["kind"] == "operation_running"
    assert payload["operation"] == "cache_refresh"
    assert payload["label"] == "Refreshing hub cache"
    assert payload["detail"] == "Refreshing device 11…"


def test_runtime_payload_forwards_structured_progress_for_localization():
    """`detail` is English prose the frontend cannot translate, so the payload
    also carries the structured phase/target the control panel localizes into
    "Refreshing device 11…" in the user's own language."""
    registry = operations_module._BackupOperationRegistry(SimpleNamespace(loop=asyncio.new_event_loop()))
    operation_id = registry.create(
        kind="cache_refresh",
        entry_id="entry-1",
        initial_state={"status": "running"},
    )
    registry.update(
        operation_id,
        phase="device",
        current_device_id=11,
        message="Refreshing device 11…",
        completed_steps=3,
        total_steps=9,
    )
    hass = SimpleNamespace(data={integration.DOMAIN: {operations_module._BACKUP_OPERATIONS_KEY: registry}})
    hub = SimpleNamespace(entry_id="entry-1", client_connected=False)

    payload = _run(integration._async_build_control_panel_runtime_payload(hass, hub))
    assert payload["phase"] == "device"
    assert payload["current_device_id"] == 11
    assert payload["current_activity_id"] is None
    assert payload["current_step"] == 3
    assert payload["total_steps"] == 9

    # Activity phases travel the same way.
    registry.update(operation_id, phase="activity", current_device_id=None, current_activity_id=101)
    payload = _run(integration._async_build_control_panel_runtime_payload(hass, hub))
    assert payload["phase"] == "activity"
    assert payload["current_activity_id"] == 101


def test_ws_structural_bundle_present(monkeypatch):
    conn = _Conn()
    bundle = {"kind": "hub_bundle", "schema_version": 5, "devices": [], "activities": []}
    _patch(monkeypatch, hub=_Hub(bundle=bundle))
    hass = SimpleNamespace(data={integration.DOMAIN: {}})
    _run(integration._ws_get_structural_bundle(hass, conn, {"id": 4, "entry_id": "entry-1"}))
    assert conn.error is None
    assert conn.result[1]["bundle"]["kind"] == "hub_bundle"
    assert conn.result[1]["generation"] == 7


def test_ws_structural_bundle_absent(monkeypatch):
    conn = _Conn()
    _patch(monkeypatch, hub=_Hub(bundle=None))
    hass = SimpleNamespace(data={integration.DOMAIN: {}})
    _run(integration._ws_get_structural_bundle(hass, conn, {"id": 5, "entry_id": "entry-1"}))
    assert conn.error is None
    assert conn.result[1] == {"bundle": None, "generation": None}


def test_ws_structural_bundle_gated_on_cache_enabled(monkeypatch):
    conn = _Conn()
    bundle = {"kind": "hub_bundle", "schema_version": 5, "devices": [], "activities": []}
    _patch(monkeypatch, hub=_Hub(bundle=bundle), store=_Store(enabled=False))
    hass = SimpleNamespace(data={integration.DOMAIN: {}})
    _run(integration._ws_get_structural_bundle(hass, conn, {"id": 6, "entry_id": "entry-1"}))
    assert conn.error is None
    assert conn.result[1] == {"bundle": None, "generation": None}


def test_runtime_payload_reports_how_the_last_operation_ended(monkeypatch):
    """CR-F1-1: the control panel sees a running operation disappear from the
    poll; the idle payload says whether it succeeded or failed, so a failed
    restore is never announced as a success."""
    registry = operations_module._BackupOperationRegistry(SimpleNamespace(loop=asyncio.new_event_loop()))
    operation_id = registry.create(kind="backup_restore", entry_id="entry-1", initial_state={"status": "running"})
    hass = SimpleNamespace(data={integration.DOMAIN: {operations_module._BACKUP_OPERATIONS_KEY: registry}})

    class _Devices:
        async def async_list_hub_devices(self, entry_id, *, roku_listen_port=None):
            return [{"device_key": "livingroom", "commands": []}, {"device_key": "kitchen", "commands": []}]

    async def _store(_hass):
        return _Devices()

    progress = {"livingroom": {"status": "failed", "error_code": "activities_changed"}, "kitchen": {"status": "idle"}}
    hub = SimpleNamespace(
        entry_id="entry-1",
        client_connected=False,
        get_command_sync_progress=lambda key: dict(progress.get(key, {"status": "idle"})),
        get_managed_command_hashes=lambda: {},
    )
    monkeypatch.setattr(runtime_module, "_async_get_command_config_store", _store)
    monkeypatch.setattr(runtime_module, "_resolve_roku_listen_port", lambda *_a: 8060)

    running = _run(integration._async_build_control_panel_runtime_payload(hass, hub))
    assert running["kind"] == "operation_running" and running["operation_id"] == operation_id

    registry.update(operation_id, status="failed")
    idle = _run(integration._async_build_control_panel_runtime_payload(hass, hub))
    assert idle["kind"] == "idle"
    assert idle["last_operation"] == {"operation_id": operation_id, "status": "failed"}
    assert idle["last_wifi_deploys"] == {"livingroom": "failed"}
    # Why it failed, for the dock (the code, never the backend prose).
    assert idle["last_wifi_deploy_errors"] == {"livingroom": "activities_changed"}

    export = registry.create(kind="backup_export", entry_id="entry-1", initial_state={"status": "running"})
    registry.update(export, status="success", backup={"missing_commands": [{"command_id": 1}]})
    idle = _run(integration._async_build_control_panel_runtime_payload(hass, hub))
    assert idle["last_operation"] == {"operation_id": export, "status": "success", "missing_commands": True}
