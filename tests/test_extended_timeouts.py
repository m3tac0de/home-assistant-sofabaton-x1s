"""Opt-in slow-network timings, persisted globally without changing active work."""

import asyncio
import contextlib
from types import SimpleNamespace

import pytest

from custom_components.sofabaton_x1s import runtime, ws_panel
from custom_components.sofabaton_x1s.const import DOMAIN
from custom_components.sofabaton_x1s.hub import SofabatonHub
from custom_components.sofabaton_x1s.lib.ack import AckOutcome
from custom_components.sofabaton_x1s.lib.macros import MacroRecord
from custom_components.sofabaton_x1s.lib.state_helpers import BurstScheduler
from custom_components.sofabaton_x1s.lib.timeouts import DEFAULT_HUB_TIMEOUTS, EXTENDED_HUB_TIMEOUTS
from custom_components.sofabaton_x1s.lib.x1_proxy import X1Proxy
from custom_components.sofabaton_x1s.ui_settings_store import UiSettingsStore
from tests.hub_fakes import FakeHass
from tests.test_persistent_cache_ws import _Conn
from tests.test_restore_key_sort_finalize import _device_backup, _stub_create_sequences


def _tick(scheduler, now):
    scheduler.tick(now=now, can_issue=lambda: True, sender=lambda *_: None)


@pytest.fixture
def hub():
    loop = asyncio.new_event_loop()
    asyncio.set_event_loop(loop)
    instance = SofabatonHub(
        FakeHass(loop), "hub", "Test Hub", "127.0.0.1", 8102, {}, 0, 0, False, False
    )
    yield instance
    loop.close()


def test_global_setting_defaults_off_and_survives_reload():
    store = UiSettingsStore(SimpleNamespace(data={}))

    async def scenario():
        await store.async_load()
        assert not store.extended_timeouts
        await store.async_set_extended_timeouts(True)
        reloaded = UiSettingsStore(SimpleNamespace(data={}))
        reloaded._store = store._store
        await reloaded.async_load()
        assert reloaded.extended_timeouts
        await reloaded.async_set_extended_timeouts(False)
        await store.async_load()
        assert not store.extended_timeouts

    asyncio.run(scenario())


def test_failed_setting_save_does_not_change_runtime_value(monkeypatch):
    store = UiSettingsStore(SimpleNamespace(data={}))

    async def fail(_data):
        raise OSError("storage unavailable")

    monkeypatch.setattr(store._store, "async_save", fail)
    with pytest.raises(OSError, match="storage unavailable"):
        asyncio.run(store.async_set_extended_timeouts(True))
    assert not store.extended_timeouts


def test_toggle_applies_to_all_hubs_and_preserves_active_operation(hub, monkeypatch):
    other = SofabatonHub(
        hub.hass, "other", "Other Hub", "127.0.0.2", 8102, {}, 0, 0, False, False
    )
    hub.hass.data[DOMAIN] = {"hub": hub, "other": other}
    store = UiSettingsStore(hub.hass)
    monkeypatch.setattr(runtime, "_async_get_ui_settings_store", lambda _: asyncio.sleep(0, result=store))
    monkeypatch.setattr(hub, "_async_ensure_hub_identified", lambda: asyncio.sleep(0))

    @contextlib.asynccontextmanager
    async def batch():
        yield

    monkeypatch.setattr(hub, "async_write_batch", batch)

    async def scenario():
        async with hub.async_hub_work():
            conn = _Conn()
            await ws_panel._ws_control_panel_set_setting(
                hub.hass, conn,
                {"id": 1, "entry_id": "hub", "setting": "extended_timeouts", "enabled": True},
            )
            assert conn.error is None
            assert store.extended_timeouts
            assert hub._proxy.timeouts == DEFAULT_HUB_TIMEOUTS
            assert other._proxy.timeouts == EXTENDED_HUB_TIMEOUTS
        assert hub._proxy.timeouts == EXTENDED_HUB_TIMEOUTS
        conn = _Conn()
        await ws_panel._ws_control_panel_set_setting(
            hub.hass, conn,
            {"id": 2, "entry_id": "other", "setting": "extended_timeouts", "enabled": False},
        )
        assert hub._proxy.timeouts == other._proxy.timeouts == DEFAULT_HUB_TIMEOUTS

    hub.hass.loop.run_until_complete(scenario())


@pytest.mark.parametrize("kind", ["devices", "activities"])
def test_catalog_grace_survives_long_delays_but_still_expires(kind):
    scheduler = BurstScheduler()
    scheduler.timeouts = EXTENDED_HUB_TIMEOUTS
    scheduler.start(kind, now=0)
    _tick(scheduler, 260)
    assert scheduler.active
    _tick(scheduler, 301)
    assert not scheduler.active

    scheduler.start(kind, now=400)
    scheduler.finish(kind, can_issue=lambda: True, sender=lambda *_: None)
    assert scheduler.idle()


def test_extended_profile_does_not_extend_other_bursts_or_retime_active_read():
    scheduler = BurstScheduler()
    scheduler.start("devices", now=0)
    scheduler.timeouts = EXTENDED_HUB_TIMEOUTS
    _tick(scheduler, 6)
    assert not scheduler.active
    scheduler.start("macros", now=10)
    _tick(scheduler, 16)
    assert not scheduler.active


@pytest.mark.parametrize("kind", ["devices", "activities"])
@pytest.mark.parametrize("enabled, expected", [(False, 15), (True, 300)])
def test_refresh_budget_and_partial_snapshot_safety(hub, monkeypatch, kind, enabled, expected):
    hub.set_extended_timeouts(enabled)
    clock = [0.0]
    monkeypatch.setattr("custom_components.sofabaton_x1s.hub_fetch.monotonic", lambda: clock[0])
    monkeypatch.setattr(hub._proxy, f"request_{kind}", lambda: True)
    catalog = getattr(hub._proxy.state, kind)
    catalog[1] = {"name": "Cached"}

    async def sleep(_delay):
        clock[0] += 1

    monkeypatch.setattr("custom_components.sofabaton_x1s.hub_fetch.asyncio.sleep", sleep)
    refresh = getattr(hub, f"_async_refresh_{kind}_snapshot")
    with pytest.raises(TimeoutError):
        hub.hass.loop.run_until_complete(refresh())
    assert clock[0] == expected
    assert catalog == {1: {"name": "Cached"}}


@pytest.mark.parametrize("kind", ["devices", "activities"])
def test_catalog_commits_after_260_seconds_and_honors_explicit_deadline(hub, monkeypatch, kind):
    hub.set_extended_timeouts(True)
    clock = [0.0]
    proxy = hub._proxy
    monkeypatch.setattr("custom_components.sofabaton_x1s.hub_fetch.monotonic", lambda: clock[0])
    monkeypatch.setattr(proxy, f"request_{kind}", lambda: True)
    serial = f"_{kind}_commit_serial"

    async def sleep(_delay):
        clock[0] += 1
        if clock[0] == 260:
            setattr(proxy, serial, getattr(proxy, serial) + 1)
            getattr(proxy.state, kind)[1] = {"name": "Complete"}

    monkeypatch.setattr("custom_components.sofabaton_x1s.hub_fetch.asyncio.sleep", sleep)
    result = hub.hass.loop.run_until_complete(hub.async_request_catalog(kind))
    assert result == {1: {"name": "Complete"}}
    assert clock[0] == 260
    clock[0] = 0
    with pytest.raises(TimeoutError):
        hub.hass.loop.run_until_complete(hub.async_request_catalog(kind, timeout_seconds=1))
    assert clock[0] == 1


@pytest.mark.parametrize("version, device_class, enabled, expected", [
    ("X2", "wifi_mqtt", True, 15),
    ("X2", "wifi_mqtt", False, 5),
    ("X2", "IR", True, 5),
    ("X1S", "wifi_mqtt", True, 5),
])
def test_only_x2_mqtt_creation_gets_extended_command_ack(
    monkeypatch, version, device_class, enabled, expected
):
    proxy = X1Proxy("127.0.0.1", proxy_enabled=False, hub_version=version)
    proxy.timeouts = EXTENDED_HUB_TIMEOUTS if enabled else DEFAULT_HUB_TIMEOUTS
    monkeypatch.setattr(proxy, "can_issue_commands", lambda: True)
    monkeypatch.setattr(proxy, "_refresh_destination_catalog", lambda: None)
    backup = _device_backup(None)
    backup["device"]["device_class"] = device_class
    calls = []
    _stub_create_sequences(monkeypatch, calls)
    timeouts = []
    original = proxy._build_restore_command_batch

    def build(**kwargs):
        timeouts.append(kwargs["ack_timeout"])
        return original(**kwargs)

    monkeypatch.setattr(proxy, "_build_restore_command_batch", build)
    assert proxy.restore_device(backup)["status"] == "success"
    assert timeouts == [expected]


@pytest.mark.parametrize("enabled, expected", [(False, 5), (True, 30)])
def test_activity_assignment_uses_profile_and_keeps_rejection_failure(monkeypatch, enabled, expected):
    proxy = X1Proxy("127.0.0.1", proxy_enabled=False)
    proxy.timeouts = EXTENDED_HUB_TIMEOUTS if enabled else DEFAULT_HUB_TIMEOUTS
    monkeypatch.setattr(proxy, "can_issue_commands", lambda: True)
    monkeypatch.setattr(proxy, "request_activity_mapping", lambda _: True)
    waits = []
    monkeypatch.setattr(proxy, "_wait_for_activity_map_burst", lambda _, timeout: waits.append(timeout) or True)
    confirmations = []

    def reject(_name, _opcode, _payload, *, timeout):
        confirmations.append(timeout)
        return AckOutcome.rejected

    monkeypatch.setattr(proxy, "_status_exchange", reject)
    assert proxy.add_device_to_activity(101, 2) is None
    assert waits == confirmations == [expected]


@pytest.mark.parametrize("enabled", [False, True])
def test_slow_power_macros_require_extended_assignment_budget(monkeypatch, enabled):
    proxy = X1Proxy("127.0.0.1", proxy_enabled=False)
    proxy.timeouts = EXTENDED_HUB_TIMEOUTS if enabled else DEFAULT_HUB_TIMEOUTS
    clock = [0.0]
    monkeypatch.setattr("custom_components.sofabaton_x1s.lib.proxy_activity_ops.time.monotonic", lambda: clock[0])
    monkeypatch.setattr(proxy, "can_issue_commands", lambda: True)
    monkeypatch.setattr(proxy, "request_activity_mapping", lambda _: True)
    monkeypatch.setattr(proxy, "_wait_for_activity_map_burst", lambda *_, **__: True)
    monkeypatch.setattr(proxy, "_status_exchange", lambda *_, **__: AckOutcome.acked)
    monkeypatch.setattr(proxy, "_send_cmd_frame", lambda *_: None)
    monkeypatch.setattr(proxy, "_wait_for_ack_any_impl", lambda *_, **__: None)
    starts = {}

    def wait(activity, button, timeout):
        start = starts.setdefault(button, clock[0])
        clock[0] += timeout
        if clock[0] - start >= 20:
            return MacroRecord(activity_id=activity, key_id=button, label="", key_sequence=())
        return None

    monkeypatch.setattr(proxy, "wait_for_macro_record", wait)
    monkeypatch.setattr(proxy, "_build_macro_save_payload", lambda *_, **__: b"\x00\x00\x00")
    saves = []

    def save(*, payload, macro_button, ack_timeout):
        saves.append(ack_timeout)
        return (0x0112, bytes([macro_button]))

    monkeypatch.setattr(proxy, "_send_paged_macro_save", save)
    result = proxy.add_device_to_activity(101, 2)
    if enabled:
        assert result["status"] == "success"
        assert saves == [30, 30]
    else:
        assert result is None
        assert saves == []
