import sys
import types
from pathlib import Path


def _install_homeassistant_stubs() -> None:
    vol = types.ModuleType("voluptuous")

    class _Schema:  # pragma: no cover - only used as stub
        def __init__(self, schema=None, **kwargs) -> None:
            self.schema = schema
            self.kwargs = kwargs

        def __call__(self, *args, **kwargs):
            return self

    class _Marker(str):  # pragma: no cover - only used as stub
        """A schema key that still compares and hashes as the plain key,
        but remembers whether it was Required (the WS schema guard,
        tests/test_ws_frontend_schema.py, reads it)."""

        required = False

    class _Required(_Marker):  # pragma: no cover - only used as stub
        required = True

    def _required(key, default=None):
        if not isinstance(key, str):
            return key
        marker = _Required(key)
        marker.default = default  # what a form preselects
        return marker

    vol.Schema = _Schema
    vol.Required = _required  # type: ignore[assignment]
    vol.Optional = lambda key, default=None: _Marker(key) if isinstance(key, str) else key  # type: ignore[assignment]
    vol.All = lambda *args, **kwargs: args  # type: ignore[assignment]
    vol.Range = lambda **kwargs: kwargs  # type: ignore[assignment]
    vol.In = lambda *args, **kwargs: args  # type: ignore[assignment]
    vol.ALLOW_EXTRA = object()
    sys.modules.setdefault("voluptuous", vol)

    ha = types.ModuleType("homeassistant")
    sys.modules.setdefault("homeassistant", ha)

    config_entries = types.ModuleType("homeassistant.config_entries")

    class ConfigEntry:  # pragma: no cover - only used as stub
        pass

    class ConfigFlow:  # pragma: no cover - only used as stub
        def __init_subclass__(cls, **kwargs):
            super().__init_subclass__()

        async def async_set_unique_id(self, *args, **kwargs):
            return None

        def _abort_if_unique_id_configured(self, *args, **kwargs):
            return False

        def async_show_form(self, *args, **kwargs):
            return {"type": "form", **kwargs}

        def async_abort(self, *args, **kwargs):
            return {"type": "abort", **kwargs}

        def async_create_entry(self, *args, **kwargs):
            return {"type": "create_entry", **kwargs}

        def async_show_progress(self, *args, **kwargs):
            return {"type": "progress", **kwargs}

        def async_show_progress_done(self, *args, **kwargs):
            return {"type": "progress_done", **kwargs}

        def async_show_menu(self, *args, **kwargs):
            return {"type": "menu", **kwargs}

        def _async_current_entries(self, include_ignore=None):
            return []

    class OptionsFlow:  # pragma: no cover - only used as stub
        def __init_subclass__(cls, **kwargs):
            super().__init_subclass__()

        def async_show_form(self, *args, **kwargs):
            return {"type": "form", **kwargs}

        def async_create_entry(self, *args, **kwargs):
            return {"type": "create_entry", **kwargs}

    config_entries.ConfigEntry = ConfigEntry
    config_entries.ConfigFlow = ConfigFlow
    config_entries.OptionsFlow = OptionsFlow
    sys.modules.setdefault("homeassistant.config_entries", config_entries)

    core = types.ModuleType("homeassistant.core")

    class HomeAssistant:  # pragma: no cover - only used as stub
        pass

    class ServiceCall:  # pragma: no cover - only used as stub
        pass

    class SupportsResponse:  # pragma: no cover - only used as stub
        OPTIONAL = "optional"
        ONLY = "only"

    core.HomeAssistant = HomeAssistant
    core.ServiceCall = ServiceCall
    core.SupportsResponse = SupportsResponse
    core.callback = lambda func: func  # type: ignore[assignment]
    sys.modules.setdefault("homeassistant.core", core)

    const = types.ModuleType("homeassistant.const")
    const.PERCENTAGE = "%"
    sys.modules.setdefault("homeassistant.const", const)

    helpers = types.ModuleType("homeassistant.helpers")
    sys.modules.setdefault("homeassistant.helpers", helpers)

    config_validation = types.ModuleType("homeassistant.helpers.config_validation")
    config_validation.boolean = lambda value=None: value  # type: ignore[assignment]
    config_validation.entity_id = lambda value=None: value  # type: ignore[assignment]
    config_validation.string = lambda value=None: value  # type: ignore[assignment]
    sys.modules.setdefault("homeassistant.helpers.config_validation", config_validation)

    service_info = types.ModuleType("homeassistant.helpers.service_info")
    sys.modules.setdefault("homeassistant.helpers.service_info", service_info)

    zeroconf_service_info = types.ModuleType("homeassistant.helpers.service_info.zeroconf")

    class ZeroconfServiceInfo:  # pragma: no cover - only used as stub
        def __init__(
            self,
            *,
            host: str | None = None,
            port: int | None = None,
            name: str | None = None,
            properties: dict | None = None,
            type: str | None = None,
            ip_addresses: list | None = None,
        ) -> None:
            self.host = host
            self.ip_addresses = ip_addresses if ip_addresses is not None else ([host] if host else [])
            self.port = port
            self.name = name
            self.properties = properties
            self.type = type

    zeroconf_service_info.ZeroconfServiceInfo = ZeroconfServiceInfo
    sys.modules.setdefault("homeassistant.helpers.service_info.zeroconf", zeroconf_service_info)

    selector = types.ModuleType("homeassistant.helpers.selector")

    class SelectSelectorConfig(dict):  # pragma: no cover - only used as stub
        def __init__(self, **kwargs) -> None:
            super().__init__(**kwargs)

    class SelectSelector:  # pragma: no cover - only used as stub
        def __init__(self, config) -> None:
            self.config = config

    class SelectSelectorMode:  # pragma: no cover - only used as stub
        DROPDOWN = "dropdown"
        LIST = "list"

    selector.SelectOptionDict = dict
    selector.SelectSelector = SelectSelector
    selector.SelectSelectorConfig = SelectSelectorConfig
    selector.SelectSelectorMode = SelectSelectorMode
    sys.modules.setdefault("homeassistant.helpers.selector", selector)

    dispatcher = types.ModuleType("homeassistant.helpers.dispatcher")
    dispatcher.async_dispatcher_send = lambda hass=None, signal=None, *args, **kwargs: None
    dispatcher.async_dispatcher_connect = lambda hass=None, signal=None, target=None: None
    dispatcher.dispatcher_send = lambda *args, **kwargs: None
    dispatcher.dispatcher_connect = lambda *args, **kwargs: None
    sys.modules.setdefault("homeassistant.helpers.dispatcher", dispatcher)

    exceptions = types.ModuleType("homeassistant.exceptions")
    class HomeAssistantError(Exception):
        pass

    class ServiceValidationError(HomeAssistantError):
        pass

    exceptions.HomeAssistantError = HomeAssistantError
    exceptions.ServiceValidationError = ServiceValidationError
    sys.modules.setdefault("homeassistant.exceptions", exceptions)

    device_registry = types.ModuleType("homeassistant.helpers.device_registry")
    device_registry.async_get = lambda hass=None: None
    sys.modules.setdefault("homeassistant.helpers.device_registry", device_registry)

    issue_registry = types.ModuleType("homeassistant.helpers.issue_registry")
    issue_registry.async_create_issue = lambda *args, **kwargs: None
    issue_registry.async_delete_issue = lambda *args, **kwargs: None
    issue_registry.IssueSeverity = types.SimpleNamespace(
        WARNING="warning", ERROR="error", CRITICAL="critical"
    )
    sys.modules.setdefault("homeassistant.helpers.issue_registry", issue_registry)


    storage = types.ModuleType("homeassistant.helpers.storage")

    class Store:  # pragma: no cover - only used as stub
        def __init__(self, hass, version, key, minor_version=1):
            self._data = None

        def __class_getitem__(cls, item):
            return cls

        async def async_load(self):
            return self._data

        async def async_save(self, data):
            self._data = data

    storage.Store = Store
    sys.modules.setdefault("homeassistant.helpers.storage", storage)

    entity_registry = types.ModuleType("homeassistant.helpers.entity_registry")
    entity_registry.async_get = lambda hass=None: None
    entity_registry.async_entries_for_device = lambda registry, device_id, include_disabled_entities=False: []
    sys.modules.setdefault("homeassistant.helpers.entity_registry", entity_registry)

    event = types.ModuleType("homeassistant.helpers.event")
    event.async_call_later = lambda hass, delay, action: None
    event.async_track_time_interval = lambda hass, action, interval: None
    event.async_track_state_change_event = lambda hass, entity_ids, action: (lambda: None)
    sys.modules.setdefault("homeassistant.helpers.event", event)

    util = types.ModuleType("homeassistant.util")
    util_dt = types.ModuleType("homeassistant.util.dt")

    def _utcnow():  # pragma: no cover - only used as stub
        import datetime as _datetime

        return _datetime.datetime.now(_datetime.timezone.utc)

    util_dt.utcnow = _utcnow
    util.dt = util_dt
    sys.modules.setdefault("homeassistant.util", util)
    sys.modules.setdefault("homeassistant.util.dt", util_dt)

    entity = types.ModuleType("homeassistant.helpers.entity")

    class DeviceInfo(dict):  # pragma: no cover - only used as stub
        pass

    class EntityCategory:  # pragma: no cover - only used as stub
        CONFIG = "config"
        DIAGNOSTIC = "diagnostic"

    entity.DeviceInfo = DeviceInfo
    entity.EntityCategory = EntityCategory
    sys.modules.setdefault("homeassistant.helpers.entity", entity)

    entity_platform = types.ModuleType("homeassistant.helpers.entity_platform")
    entity_platform.AddEntitiesCallback = object

    class _StubEntityPlatform:  # pragma: no cover - only used as stub
        def __init__(self) -> None:
            self.registered_services: list[tuple] = []

        def async_register_entity_service(self, name, schema, func):
            self.registered_services.append((name, schema, func))

    entity_platform._stub_platform = _StubEntityPlatform()
    entity_platform.async_get_current_platform = (
        lambda: entity_platform._stub_platform
    )
    sys.modules.setdefault("homeassistant.helpers.entity_platform", entity_platform)

    components = types.ModuleType("homeassistant.components")
    sys.modules.setdefault("homeassistant.components", components)


    select = types.ModuleType("homeassistant.components.select")

    class SelectEntity:  # pragma: no cover - only used as stub
        def async_on_remove(self, *args, **kwargs):
            return None

        def async_write_ha_state(self):
            return None

    select.SelectEntity = SelectEntity
    sys.modules.setdefault("homeassistant.components.select", select)

    switch = types.ModuleType("homeassistant.components.switch")

    class SwitchEntity:  # pragma: no cover - only used as stub
        def async_on_remove(self, *args, **kwargs):
            return None

        def async_write_ha_state(self):
            return None

    switch.SwitchEntity = SwitchEntity
    sys.modules.setdefault("homeassistant.components.switch", switch)

    remote = types.ModuleType("homeassistant.components.remote")

    class RemoteEntity:  # pragma: no cover - only used as stub
        def async_on_remove(self, *args, **kwargs):
            return None

        def async_write_ha_state(self):
            return None

    class RemoteEntityFeature:  # pragma: no cover - only used as stub
        ACTIVITY = 4

    remote.ATTR_DELAY_SECS = "delay_secs"
    remote.RemoteEntity = RemoteEntity
    remote.RemoteEntityFeature = RemoteEntityFeature
    sys.modules.setdefault("homeassistant.components.remote", remote)

    infrared = types.ModuleType("homeassistant.components.infrared")

    class InfraredEmitterEntity:  # pragma: no cover - only used as stub
        async def async_added_to_hass(self) -> None:
            return None

        async def async_send_command_internal(self, command) -> None:
            # Real HA wraps async_send_command and updates the timestamp
            # state; the stub just delegates.
            await self.async_send_command(command)

        def async_on_remove(self, *args, **kwargs):
            return None

        def async_write_ha_state(self):
            return None

        def schedule_update_ha_state(self, *args, **kwargs):
            return None

    infrared.InfraredEmitterEntity = InfraredEmitterEntity
    sys.modules.setdefault("homeassistant.components.infrared", infrared)

    sensor = types.ModuleType("homeassistant.components.sensor")

    class SensorEntity:  # pragma: no cover - only used as stub
        def async_on_remove(self, *args, **kwargs):
            return None

        def async_write_ha_state(self):
            return None

    class SensorDeviceClass:  # pragma: no cover - only used as stub
        BATTERY = "battery"
        ENUM = "enum"

    class SensorStateClass:  # pragma: no cover - only used as stub
        MEASUREMENT = "measurement"

    sensor.SensorEntity = SensorEntity
    sensor.SensorDeviceClass = SensorDeviceClass
    sensor.SensorStateClass = SensorStateClass
    sys.modules.setdefault("homeassistant.components.sensor", sensor)

    button = types.ModuleType("homeassistant.components.button")

    class ButtonEntity:  # pragma: no cover - only used as stub
        def async_on_remove(self, *args, **kwargs):
            return None

        def async_write_ha_state(self):
            return None

    button.ButtonEntity = ButtonEntity
    sys.modules.setdefault("homeassistant.components.button", button)

    text = types.ModuleType("homeassistant.components.text")

    class TextEntity:  # pragma: no cover - only used as stub
        def async_on_remove(self, *args, **kwargs):
            return None

        def async_write_ha_state(self):
            return None

    text.TextEntity = TextEntity
    sys.modules.setdefault("homeassistant.components.text", text)

    frontend = types.ModuleType("homeassistant.components.frontend")
    frontend.add_extra_js_url = lambda *args, **kwargs: None
    frontend.async_register_built_in_panel = lambda *args, **kwargs: None
    frontend.async_remove_panel = lambda *args, **kwargs: None
    sys.modules.setdefault("homeassistant.components.frontend", frontend)
    components.frontend = frontend


    websocket_api = types.ModuleType("homeassistant.components.websocket_api")
    websocket_api.async_register_command = lambda *args, **kwargs: None
    def _websocket_command(schema):
        # Keep the schema on the handler, as HA does, so a guard test can
        # compare it with the frontend's message fields (CR-X2-7).
        def decorate(func):
            func._ws_schema = schema
            return func

        return decorate

    websocket_api.websocket_command = _websocket_command
    websocket_api.async_response = lambda func: func
    websocket_api.event_message = lambda msg_id, event: {"id": msg_id, "type": "event", "event": event}
    sys.modules.setdefault("homeassistant.components.websocket_api", websocket_api)

    http = types.ModuleType("homeassistant.components.http")

    class StaticPathConfig:  # pragma: no cover - only used as stub
        def __init__(self, url_path: str, path: str, cache_headers: bool) -> None:
            self.url_path = url_path
            self.path = path
            self.cache_headers = cache_headers

    class HomeAssistantView:  # pragma: no cover - only used as stub
        url = ""
        name = ""
        requires_auth = True

    http.StaticPathConfig = StaticPathConfig
    http.HomeAssistantView = HomeAssistantView
    sys.modules.setdefault("homeassistant.components.http", http)

    # Minimal aiohttp.web stub — the integration imports ``web.Request``
    # and constructs ``web.Response``. Tests that don't actually serve
    # HTTP can use these inert placeholders, and the import succeeds.
    aiohttp = types.ModuleType("aiohttp")
    aiohttp_web = types.ModuleType("aiohttp.web")

    class _AiohttpRequest:  # pragma: no cover - only used as stub
        pass

    class _AiohttpResponse:  # pragma: no cover - only used as stub
        def __init__(self, *args, **kwargs) -> None:
            self.status = kwargs.get("status", 200)
            self.body = kwargs.get("body")
            self.text = kwargs.get("text")
            self.headers = kwargs.get("headers", {})

    aiohttp_web.Request = _AiohttpRequest
    aiohttp_web.Response = _AiohttpResponse
    aiohttp.web = aiohttp_web
    sys.modules.setdefault("aiohttp", aiohttp)
    sys.modules.setdefault("aiohttp.web", aiohttp_web)

    zeroconf = types.ModuleType("homeassistant.components.zeroconf")
    zeroconf.async_get_instance = lambda *args, **kwargs: None
    sys.modules.setdefault("homeassistant.components.zeroconf", zeroconf)

    persistent_notification = types.ModuleType(
        "homeassistant.components.persistent_notification"
    )
    persistent_notification.async_create = lambda *args, **kwargs: None
    persistent_notification.async_dismiss = lambda *args, **kwargs: None
    sys.modules.setdefault(
        "homeassistant.components.persistent_notification", persistent_notification
    )


_install_homeassistant_stubs()

# Ensure custom_components is importable when running tests directly
ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))


import pytest  # noqa: E402


@pytest.fixture(autouse=True)
def _fresh_interface_listing():
    """The local-address selection reuses one interface listing for a few
    seconds; every test starts from the inventory it installs itself."""

    from custom_components.sofabaton_x1s.lib import network

    network.clear_interface_cache()
    yield
    network.clear_interface_cache()


@pytest.fixture(autouse=True)
def _x1_live_quick_access_read_unavailable(monkeypatch):
    """The X1 order writers re-read the activity's favorites and macros from
    the hub before writing the order table (the unlisted-record repair).
    Without a hub that read would wait out its timeouts, so by default it
    reports "could not be read" and the writers act exactly as before. Tests
    of the repair patch ``_x1_live_quick_access_ids`` themselves."""

    from custom_components.sofabaton_x1s.lib.proxy_activity_ops import ActivityOpsMixin

    monkeypatch.setattr(ActivityOpsMixin, "_x1_live_quick_access_ids", lambda self, act_lo: None)


@pytest.fixture(autouse=True)
def _restore_display_order_unchecked(monkeypatch):
    """A bundle restore ends by reading both catalogs back to give the
    restored entities the bundle's display order. Without a hub those reads
    would wait out their timeouts, so by default the step reports
    "skipped". Tests of the step put the real method back (captured at
    import, before this fixture runs)."""

    from custom_components.sofabaton_x1s.lib.proxy_restore import RestoreMixin

    monkeypatch.setattr(RestoreMixin, "_restore_display_order", lambda self, kind, source_order, id_map: "skipped")


@pytest.fixture(autouse=True)
def _settle_order_unchecked(monkeypatch):
    """Device and activity creates end by reading the catalog back to put
    the new entity last in the display order (_settle_order). Without a hub
    that read would wait out its timeout, so by default the step reports
    "kept". Tests of the step put the real method back (captured at import,
    before this fixture runs)."""

    from custom_components.sofabaton_x1s.lib.proxy_activity_ops import ActivityOpsMixin

    monkeypatch.setattr(ActivityOpsMixin, "_settle_order", lambda self, kind, last_ids: "kept")


@pytest.fixture(autouse=True)
def _hub_identity_assumed(monkeypatch):
    """The engine sends nothing but the banner request until the hub has
    named its model on the current connection (lib/proxy_identity.py).
    Tests drive engines that never saw a banner, so by default the gate is
    open and identify_hub reports success. Tests of the gate put the real
    methods back (captured at import, before this fixture runs).

    Many tests/lib modules load their own copy of the library under a
    private package name, so every loaded copy of proxy_identity is stubbed,
    not only the integration's."""

    import sys

    import custom_components.sofabaton_x1s.lib.proxy_identity  # noqa: F401  (always among them)

    for name, module in list(sys.modules.items()):
        if not name.endswith("proxy_identity"):
            continue
        mixin = getattr(module, "IdentityMixin", None)
        if mixin is None:
            continue
        monkeypatch.setattr(mixin, "_identity_allows", lambda self, opcode, *, where: True)
        monkeypatch.setattr(mixin, "identify_hub", lambda self, **_kw: True)
