import asyncio
from types import SimpleNamespace

import importlib

integration = importlib.import_module("custom_components.sofabaton_x1s.__init__")
ws_panel_module = importlib.import_module("custom_components.sofabaton_x1s.ws_panel")
frontend_module = importlib.import_module("custom_components.sofabaton_x1s.frontend_resources")
runtime_module = importlib.import_module("custom_components.sofabaton_x1s.runtime")


class _Conn:
    def __init__(self):
        self.result = None
        self.error = None

    def send_result(self, msg_id, payload):
        self.result = (msg_id, payload)

    def send_error(self, msg_id, code, message):
        self.error = (msg_id, code, message)


class _CacheStore:
    def __init__(self, enabled=True):
        self.enabled = enabled
        self.set_enabled_to = None

    async def async_set_enabled(self, enabled):
        self.enabled = bool(enabled)
        self.set_enabled_to = self.enabled

    async def async_clear_all_hub_cache(self):
        self.cleared = True


class _UiSettingsStore:
    def __init__(self, hub_click_action="none", sidebar_panel_mode="off"):
        self.extended_timeouts = False
        self.hub_click_action = hub_click_action
        self.set_hub_click_action_to = None
        self.sidebar_panel_mode = sidebar_panel_mode
        self.sidebar_panel_title = "Sofabaton X"

    async def async_set_sidebar_panel_mode(self, mode):
        self.sidebar_panel_mode = mode

    async def async_set_hub_click_action(self, action):
        self.hub_click_action = action
        self.set_hub_click_action_to = action


class _Hub:
    entry_id = "entry-1"
    name = "Living Room"

    def __init__(self):
        self.cleared = None
        self.fetched = None
        self.refreshed = None
        self.cache_generation = 7
        self.host = "192.168.1.50"
        self.banner_model = None
        # Classified hub line + banner AVER, as the firmware gate reads them.
        self.version = "X1S"
        self.hub_firmware_version = 5
        self.activities = {101: {"name": "Movies"}, 102: {"name": "TV"}}
        self.devices = {1: {"name": "TV"}, 2: {"name": "Amp"}}
        self.proxy_enabled = True
        self.hex_logging_enabled = False
        self.roku_server_enabled = True
        self.client_connected = False
        self.hub_connected = True
        self.find_remote_called = False
        self.sync_remote_called = False

    async def async_clear_cache_for(self, *, kind, ent_id):
        self.cleared = (kind, ent_id)

    async def async_fetch_device_commands(self, ent_id, wait_timeout=10.0):
        self.fetched = (ent_id, wait_timeout)

    async def async_refresh_entity_structure(self, *, kind, ent_id):
        self.refreshed = (kind, ent_id)

    async def async_export_cache_state(self):
        return {"devices": {"1": {"name": "TV"}}}

    async def async_get_cache_contents(self):
        return {
            "entry_id": self.entry_id,
            "name": self.name,
            "cache_generation": self.cache_generation,
            "devices": {"1": {"name": "TV"}},
            "activities": [{"id": 101, "name": "Movies", "favorite_count": 1, "keybinding_count": 1, "macro_count": 0}],
            "activity_favorites": {"101": [{"button_id": 1, "device_id": 1, "device_name": "TV", "command_id": 2, "label": "Power", "source": "activity_map"}]},
            "devices_list": [{"id": 1, "name": "TV", "command_count": 1, "has_commands": True}],
        }

    async def async_set_proxy_enabled(self, enabled):
        self.proxy_enabled = bool(enabled)

    async def async_set_hex_logging_enabled(self, enabled):
        self.hex_logging_enabled = bool(enabled)

    async def async_set_roku_server_enabled(self, enabled):
        self.roku_server_enabled = bool(enabled)

    async def async_find_remote(self):
        self.find_remote_called = True

    async def async_resync_remote(self):
        self.sync_remote_called = True


def test_ws_refresh_persistent_cache_entry(monkeypatch):
    conn = _Conn()
    store = _CacheStore(enabled=True)
    hub = _Hub()

    async def fake_store(_hass):
        return store

    async def fake_resolve(_hass, _data):
        return hub

    saved = {}

    async def fake_set_hub_cache(entry_id, payload):
        saved[entry_id] = payload

    store.async_set_hub_cache = fake_set_hub_cache

    monkeypatch.setattr(runtime_module, "_async_get_persistent_cache_store", fake_store)
    monkeypatch.setattr(runtime_module, "_async_resolve_hub_from_data", fake_resolve)

    loop = asyncio.new_event_loop()
    try:
        loop.run_until_complete(
            integration._ws_refresh_persistent_cache_entry(
                SimpleNamespace(data={}),
                conn,
                {
                    "id": 2,
                    "entity_id": "remote.sofabaton_x1s",
                    "kind": "device",
                    "target_id": 17,
                },
            )
        )
    finally:
        loop.close()

    assert conn.error is None
    assert conn.result == (2, {"ok": True})
    # Per-entity refresh is a full structural fetch now (not commands-only).
    assert hub.refreshed == ("device", 17)
    assert hub.fetched is None
    assert saved["entry-1"] == {"devices": {"1": {"name": "TV"}}}


def test_ws_get_persistent_cache_contents_disabled(monkeypatch):
    conn = _Conn()
    store = _CacheStore(enabled=False)

    async def fake_store(_hass):
        return store

    monkeypatch.setattr(runtime_module, "_async_get_persistent_cache_store", fake_store)

    loop = asyncio.new_event_loop()
    try:
        loop.run_until_complete(
            integration._ws_get_persistent_cache_contents(SimpleNamespace(data={}), conn, {"id": 3})
        )
    finally:
        loop.close()

    assert conn.error is None
    assert conn.result == (3, {"enabled": False, "hubs": []})


def test_ws_get_persistent_cache_contents_returns_derived_activity_data(monkeypatch):
    conn = _Conn()
    store = _CacheStore(enabled=True)
    hub = _Hub()

    async def fake_store(_hass):
        return store

    monkeypatch.setattr(runtime_module, "_async_get_persistent_cache_store", fake_store)
    monkeypatch.setattr(runtime_module, "_get_hubs", lambda _data: [hub])

    loop = asyncio.new_event_loop()
    try:
        loop.run_until_complete(
            integration._ws_get_persistent_cache_contents(SimpleNamespace(data={}), conn, {"id": 33})
        )
    finally:
        loop.close()

    assert conn.error is None
    assert conn.result == (
        33,
        {
            "enabled": True,
            "hubs": [
                {
                    "entry_id": "entry-1",
                    "name": "Living Room",
                    "cache_generation": 7,
                    "devices": {"1": {"name": "TV"}},
                    "activities": [{"id": 101, "name": "Movies", "favorite_count": 1, "keybinding_count": 1, "macro_count": 0}],
                    "activity_favorites": {"101": [{"button_id": 1, "device_id": 1, "device_name": "TV", "command_id": 2, "label": "Power", "source": "activity_map"}]},
                    "devices_list": [{"id": 1, "name": "TV", "command_count": 1, "has_commands": True}],
                }
            ],
        },
    )


def test_ws_refresh_persistent_cache_entry_by_entry_id(monkeypatch):
    conn = _Conn()
    store = _CacheStore(enabled=True)
    hub = _Hub()

    async def fake_store(_hass):
        return store

    async def fake_resolve(_hass, data):
        assert data["entry_id"] == "entry-1"
        assert data["entity_id"] is None
        return hub

    saved = {}

    async def fake_set_hub_cache(entry_id, payload):
        saved[entry_id] = payload

    store.async_set_hub_cache = fake_set_hub_cache

    monkeypatch.setattr(runtime_module, "_async_get_persistent_cache_store", fake_store)
    monkeypatch.setattr(runtime_module, "_async_resolve_hub_from_data", fake_resolve)

    loop = asyncio.new_event_loop()
    try:
        loop.run_until_complete(
            integration._ws_refresh_persistent_cache_entry(
                SimpleNamespace(data={}),
                conn,
                {
                    "id": 4,
                    "entry_id": "entry-1",
                    "kind": "activity",
                    "target_id": 33,
                },
            )
        )
    finally:
        loop.close()

    assert conn.error is None
    assert conn.result == (4, {"ok": True})
    assert hub.refreshed == ("activity", 33)
    assert hub.fetched is None
    assert saved["entry-1"] == {"devices": {"1": {"name": "TV"}}}


def test_ws_get_control_panel_state_returns_hub_metadata(monkeypatch):
    conn = _Conn()
    store = _CacheStore(enabled=False)
    ui_settings = _UiSettingsStore(hub_click_action="send")
    hub = _Hub()

    async def fake_store(_hass):
        return store

    async def fake_ui_settings(_hass):
        return ui_settings

    async def fake_version(_hass):
        return "2026.5.1"

    hass = SimpleNamespace(
        data={},
        config_entries=SimpleNamespace(
            # _resolve_roku_listen_port reads entry.options; provide an empty
            # mapping so it falls through to DEFAULT_ROKU_LISTEN_PORT.
            async_get_entry=lambda _entry_id: SimpleNamespace(options={}),
            # The shared listener ports come from the first hub entry; this
            # one moved the hub port off its default.
            async_entries=lambda _domain: [SimpleNamespace(options={"hub_listen_base": 8300})],
        ),
    )

    monkeypatch.setattr(runtime_module, "_async_get_persistent_cache_store", fake_store)
    monkeypatch.setattr(runtime_module, "_async_get_ui_settings_store", fake_ui_settings)
    monkeypatch.setattr(frontend_module, "_async_get_integration_version", fake_version)
    monkeypatch.setattr(runtime_module, "_get_hubs", lambda _data: [hub])
    monkeypatch.setattr(ws_panel_module, "get_hub_model", lambda _entry: "X1S")

    loop = asyncio.new_event_loop()
    try:
        loop.run_until_complete(
            integration._ws_get_control_panel_state(hass, conn, {"id": 40})
        )
    finally:
        loop.close()

    assert conn.error is None
    assert conn.result == (
        40,
        {
            "persistent_cache_enabled": False,
            "extended_timeouts": False,
            # Global Hub-tab click behavior from the UI settings store.
            "hub_click_action": "send",
            "sidebar_panel": "off",
            "sidebar_panel_title": "Sofabaton X",
            "tools_frontend_version": "2026.5.1",
            # The command-config store's revision: open lists reload when
            # it moves.
            "config_revision": 0,
            # The listener ports every hub shares (Settings tab, Global).
            "listener_ports": {"hub_listen_base": 8300, "proxy_udp_port": 8102, "roku_listen_port": 8060},
            "listener_port_defaults": {"hub_listen_base": 8200, "proxy_udp_port": 8102, "roku_listen_port": 8060},
            "hubs": [
                {
                    "entry_id": "entry-1",
                    "name": "Living Room",
                    "version": "X1S",
                    "firmware_version": 5,
                    # X1S firmware is frozen at its final version 5, so both
                    # floors coincide there and AVER 5 clears them.
                    "firmware_outdated": False,
                    "firmware_unsupported": False,
                    "firmware_min_recommended": 5,
                    "firmware_min_supported": 5,
                    "ip_address": "192.168.1.50",
                    "device_count": 2,
                    "activity_count": 2,
                    "hub_connected": True,
                    "proxy_client_connected": False,
                    "persistent_cache_enabled": False,
                    "mqtt_available": False,
                    "broker_setup_available": False,
                    "settings": {
                        "proxy_enabled": True,
                        "hex_logging_enabled": False,
                        "wifi_device_enabled": True,
                    },
                    "actions": {
                        "can_find_remote": True,
                        "can_sync_remote": True,
                    },
                    "active_backup_operation": None,
                    # runtime_state was added to the hub payload alongside the
                    # long-running backup/restore work; defaults to an idle
                    # record when no operation is in flight.
                    "runtime_state": {
                        "kind": "idle",
                        "operation": None,
                        "label": None,
                        "detail": None,
                        "current_step": None,
                        "total_steps": None,
                        "device_key": None,
                        "device_name": None,
                        "last_operation": None,
                        "last_wifi_deploys": {},
                        "last_wifi_deploy_errors": {},
                    },
                    # Where the hub's cache stands: an open card reloads the
                    # hub's rows when this moves past what it holds.
                    "cache_generation": 7,
                    "cache_epoch": 0,
                }
            ],
        },
    )


def test_ws_get_control_panel_state_disables_actions_when_client_connected(monkeypatch):
    conn = _Conn()
    store = _CacheStore(enabled=True)
    ui_settings = _UiSettingsStore()
    hub = _Hub()
    hub.client_connected = True

    async def fake_store(_hass):
        return store

    async def fake_ui_settings(_hass):
        return ui_settings

    async def fake_version(_hass):
        return "2026.5.1"

    hass = SimpleNamespace(
        data={},
        config_entries=SimpleNamespace(
            # _resolve_roku_listen_port reads entry.options; provide an empty
            # mapping so it falls through to DEFAULT_ROKU_LISTEN_PORT.
            async_get_entry=lambda _entry_id: SimpleNamespace(options={}),
            async_entries=lambda _domain: [],
        ),
    )

    monkeypatch.setattr(runtime_module, "_async_get_persistent_cache_store", fake_store)
    monkeypatch.setattr(runtime_module, "_async_get_ui_settings_store", fake_ui_settings)
    monkeypatch.setattr(frontend_module, "_async_get_integration_version", fake_version)
    monkeypatch.setattr(runtime_module, "_get_hubs", lambda _data: [hub])
    monkeypatch.setattr(ws_panel_module, "get_hub_model", lambda _entry: "X1S")

    loop = asyncio.new_event_loop()
    try:
        loop.run_until_complete(
            integration._ws_get_control_panel_state(hass, conn, {"id": 41})
        )
    finally:
        loop.close()

    assert conn.error is None
    assert conn.result[1]["hubs"][0]["actions"] == {
        "can_find_remote": False,
        "can_sync_remote": False,
    }


def test_ws_control_panel_set_setting_updates_hub_setting(monkeypatch):
    conn = _Conn()
    hub = _Hub()

    async def fake_resolve(_hass, data):
        assert data["entry_id"] == "entry-1"
        return hub

    monkeypatch.setattr(runtime_module, "_async_resolve_hub_from_data", fake_resolve)

    loop = asyncio.new_event_loop()
    try:
        loop.run_until_complete(
            integration._ws_control_panel_set_setting(
                SimpleNamespace(data={}),
                conn,
                {
                    "id": 42,
                    "entry_id": "entry-1",
                    "setting": "hex_logging_enabled",
                    "enabled": True,
                },
            )
        )
    finally:
        loop.close()

    assert conn.error is None
    assert conn.result == (42, {"ok": True, "enabled": True})
    assert hub.hex_logging_enabled is True


def test_ws_control_panel_set_setting_updates_hub_click_action(monkeypatch):
    conn = _Conn()
    ui_settings = _UiSettingsStore()

    async def fake_ui_settings(_hass):
        return ui_settings

    monkeypatch.setattr(runtime_module, "_async_get_ui_settings_store", fake_ui_settings)

    loop = asyncio.new_event_loop()
    try:
        loop.run_until_complete(
            integration._ws_control_panel_set_setting(
                SimpleNamespace(data={}),
                conn,
                {
                    "id": 43,
                    "entry_id": "entry-1",
                    "setting": "hub_click_action",
                    "value": "copy",
                },
            )
        )
    finally:
        loop.close()

    assert conn.error is None
    assert conn.result == (43, {"ok": True, "value": "copy"})
    assert ui_settings.set_hub_click_action_to == "copy"


def test_ws_control_panel_set_setting_hub_click_action_requires_value(monkeypatch):
    conn = _Conn()
    ui_settings = _UiSettingsStore()

    async def fake_ui_settings(_hass):
        return ui_settings

    monkeypatch.setattr(runtime_module, "_async_get_ui_settings_store", fake_ui_settings)

    loop = asyncio.new_event_loop()
    try:
        loop.run_until_complete(
            integration._ws_control_panel_set_setting(
                SimpleNamespace(data={}),
                conn,
                {
                    "id": 44,
                    "entry_id": "entry-1",
                    "setting": "hub_click_action",
                },
            )
        )
    finally:
        loop.close()

    assert conn.result is None
    assert conn.error == (44, "invalid_format", "hub_click_action requires a value")
    assert ui_settings.set_hub_click_action_to is None


def test_ws_control_panel_set_setting_boolean_requires_enabled(monkeypatch):
    conn = _Conn()
    hub = _Hub()

    async def fake_resolve(_hass, data):
        return hub

    monkeypatch.setattr(runtime_module, "_async_resolve_hub_from_data", fake_resolve)

    loop = asyncio.new_event_loop()
    try:
        loop.run_until_complete(
            integration._ws_control_panel_set_setting(
                SimpleNamespace(data={}),
                conn,
                {
                    "id": 45,
                    "entry_id": "entry-1",
                    "setting": "hex_logging_enabled",
                },
            )
        )
    finally:
        loop.close()

    assert conn.result is None
    assert conn.error == (
        45,
        "invalid_format",
        "hex_logging_enabled requires an enabled boolean",
    )
    assert hub.hex_logging_enabled is False


def test_ws_control_panel_run_action_triggers_hub_action(monkeypatch):
    conn = _Conn()
    hub = _Hub()

    async def fake_resolve(_hass, data):
        assert data["entry_id"] == "entry-1"
        return hub

    monkeypatch.setattr(runtime_module, "_async_resolve_hub_from_data", fake_resolve)

    loop = asyncio.new_event_loop()
    try:
        loop.run_until_complete(
            integration._ws_control_panel_run_action(
                SimpleNamespace(data={}),
                conn,
                {
                    "id": 43,
                    "entry_id": "entry-1",
                    "action": "find_remote",
                },
            )
        )
    finally:
        loop.close()

    assert conn.error is None
    assert conn.result == (43, {"ok": True})
    assert hub.find_remote_called is True


def test_ws_get_sidebar_state_returns_light_hub_list(monkeypatch):
    """The sidebar panel's poll: name, model, reachability and the runtime
    summary per hub, nothing of the control panel's heavier payload."""
    conn = _Conn()
    hub = _Hub()
    hass = SimpleNamespace(
        data={},
        config_entries=SimpleNamespace(async_get_entry=lambda _entry_id: SimpleNamespace(options={})),
    )
    monkeypatch.setattr(runtime_module, "_get_hubs", lambda _data: [hub])
    monkeypatch.setattr(ws_panel_module, "get_hub_model", lambda _entry: "X1S")

    loop = asyncio.new_event_loop()
    try:
        loop.run_until_complete(integration._ws_get_sidebar_state(hass, conn, {"id": 41}))
    finally:
        loop.close()

    assert conn.error is None
    assert conn.result == (
        41,
        {
            "hubs": [
                {
                    "entry_id": "entry-1",
                    "name": "Living Room",
                    "version": "X1S",
                    "hub_connected": True,
                    "proxy_client_connected": False,
                    "runtime_state": {
                        "kind": "idle",
                        "operation": None,
                        "label": None,
                        "current_step": None,
                        "total_steps": None,
                    },
                }
            ]
        },
    )
