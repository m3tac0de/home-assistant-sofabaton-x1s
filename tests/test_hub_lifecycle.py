"""SofabatonHub lifecycle branches: settings changes, busy gate, proxy events."""

import asyncio
from unittest.mock import AsyncMock

from custom_components.sofabaton_x1s.const import DOMAIN
from custom_components.sofabaton_x1s.hub import SofabatonHub

from tests.hub_fakes import FakeHass


def _hub(loop):
    hass = FakeHass(loop)
    hub = SofabatonHub(hass, "entry-id", "hub-name", "127.0.0.1", 1234, {}, 9999, 10000, True, False)
    hass.data = {DOMAIN: {"entry-id": hub}}
    return hub


def test_a_host_change_keeps_the_engine_cache(monkeypatch):
    """CR-H1-3: the rebuilt engine starts from the old engine's cache, so the
    initial sync that follows cannot persist an empty export over it."""

    loop = asyncio.new_event_loop()
    try:
        hub = _hub(loop)
        old_proxy = hub._proxy
        old_proxy.state.commands[0x0A] = {0x2A: "Power"}
        old_proxy.state.buttons[0x0A] = {0x97}
        started_with: list = []

        async def _start():
            started_with.append(dict(hub._proxy.state.commands))

        monkeypatch.setattr(hub, "async_stop", AsyncMock())
        monkeypatch.setattr(hub, "async_start", _start)
        monkeypatch.setattr(hub, "_async_initial_sync", AsyncMock())

        loop.run_until_complete(
            hub.async_apply_new_settings(host="127.0.0.2", port=1234, proxy_udp_port=9999, hub_listen_base=10000)
        )

        assert hub._proxy is not old_proxy
        assert started_with == [{0x0A: {0x2A: "Power"}}]
        assert 0x0A in hub._command_entities
        assert hub.host == "127.0.0.2"
    finally:
        loop.close()


def test_an_uncommitted_devices_burst_never_requests_the_catalog_again(monkeypatch):
    """CR-H1-2: with no complete catalog yet, the burst callback used to
    enqueue REQ_DEVICES after every failed read, polling the hub forever."""

    loop = asyncio.new_event_loop()
    try:
        hub = _hub(loop)
        proxy = hub._proxy
        assert not proxy._devices_catalog_ready
        sent: list = []
        monkeypatch.setattr(proxy, "can_issue_commands", lambda: True)
        monkeypatch.setattr(proxy, "enqueue_cmd", lambda *args, **kwargs: sent.append(args))
        monkeypatch.setattr(proxy, "_last_devices_burst_committed", False, raising=False)

        hub._on_devices_burst("devices")
        loop.run_until_complete(asyncio.sleep(0))

        assert sent == []
        assert hub.devices_ready is False
    finally:
        loop.close()


def test_the_busy_gate_covers_a_wifi_sync_and_a_running_backup(monkeypatch):
    """CR-H1-7: the CALL_ME gate (is_long_running_task_active)."""

    import custom_components.sofabaton_x1s.operations as operations_module

    loop = asyncio.new_event_loop()
    try:
        hub = _hub(loop)
        running: dict = {"value": False}

        class _Registry:
            def has_running_for_entry(self, entry_id):
                return entry_id == "entry-id" and running["value"]

        monkeypatch.setattr(operations_module, "_backup_operation_registry", lambda _hass: _Registry())
        assert hub.is_long_running_task_active() is False

        running["value"] = True
        assert hub.is_long_running_task_active() is True
        running["value"] = False

        async def _with_sync_lock():
            async with hub._command_sync_lock:
                return hub.is_long_running_task_active()

        assert loop.run_until_complete(_with_sync_lock()) is True
        assert hub.is_long_running_task_active() is False
    finally:
        loop.close()


def test_initial_and_repeated_client_reports_do_not_start_disconnect_work(monkeypatch):
    loop = asyncio.new_event_loop()
    try:
        hub = _hub(loop)
        after_app_left = AsyncMock()
        monkeypatch.setattr(hub, "_async_after_app_left", after_app_left)

        # A cached activity can be present by the time the proxy's initial
        # "no client" report reaches the event loop.
        hub.current_activity = 0x65
        loop.run_until_complete(asyncio.sleep(0))
        after_app_left.assert_not_called()

        hub._proxy._notify_client_state(True)
        hub._proxy._notify_client_state(False)
        hub._proxy._notify_client_state(False)
        loop.run_until_complete(asyncio.sleep(0))
        after_app_left.assert_awaited_once_with()
        assert not hub.client_connected
    finally:
        loop.close()


def test_a_client_disconnect_reprimes_the_current_activitys_buttons(monkeypatch):
    """CR-H1-7: the vendor app leaving re-primes what it may have changed."""

    loop = asyncio.new_event_loop()
    try:
        hub = _hub(loop)
        primed: list = []

        async def _prime(act_id):
            primed.append(act_id)

        monkeypatch.setattr(hub, "_async_prime_buttons_for", _prime)
        loop.run_until_complete(asyncio.sleep(0))  # the listener's initial state report
        hub.current_activity = 0x65

        hub._on_client_state_change(True)
        loop.run_until_complete(asyncio.sleep(0))
        assert hub.client_connected is True and primed == []

        hub._on_client_state_change(False)
        loop.run_until_complete(asyncio.sleep(0.01))
        assert hub.client_connected is False and primed == [0x65]
    finally:
        loop.close()


def _patch_ota_side_effects(monkeypatch, hub):
    """Record the transport pause, the delayed-notice timer and notifications."""

    import custom_components.sofabaton_x1s.hub_proxy_events as hub_proxy_events_module

    seen: dict = {"pauses": [], "timers": [], "cancelled": [], "notices": [], "dismissed": []}
    monkeypatch.setattr(
        hub._proxy.transport, "pause_for_ota", lambda seconds: seen["pauses"].append(seconds)
    )

    def fake_call_later(_hass, delay, action):
        seen["timers"].append((delay, action))
        return lambda: seen["cancelled"].append(delay)

    monkeypatch.setattr(hub_proxy_events_module, "async_call_later", fake_call_later)
    monkeypatch.setattr(
        hub_proxy_events_module.persistent_notification,
        "async_create",
        lambda _hass, message, *, title, notification_id: seen["notices"].append(notification_id),
    )
    monkeypatch.setattr(
        hub_proxy_events_module.persistent_notification,
        "async_dismiss",
        lambda _hass, notification_id: seen["dismissed"].append(notification_id),
    )
    monkeypatch.setattr(hub, "_async_initial_sync", AsyncMock())
    monkeypatch.setattr(hub, "async_update_activity_state_ingress", AsyncMock())
    return seen


def test_a_session_close_pauses_call_me_once_and_delays_the_notice(monkeypatch):
    """CR-H1-7: the hub's 0x67 push arms the transport pause once; the notice
    waits, so a hub that comes straight back (Bluetooth setup) shows none."""

    loop = asyncio.new_event_loop()
    try:
        hub = _hub(loop)
        seen = _patch_ota_side_effects(monkeypatch, hub)

        hub._on_ota_update()
        hub._on_ota_update()
        loop.run_until_complete(asyncio.sleep(0))

        assert seen["pauses"] == [hub._ota_pause_seconds]
        assert [delay for delay, _ in seen["timers"]] == [hub._ota_notice_delay_s]
        assert seen["notices"] == []
        assert hub._ota_in_progress is True

        # The hub dials straight back in: no notice, the timer is cancelled.
        hub._on_hub_state_change(True)
        loop.run_until_complete(asyncio.sleep(0))
        assert hub._ota_in_progress is False
        assert seen["cancelled"] == [hub._ota_notice_delay_s]
        assert seen["notices"] == []
    finally:
        loop.close()


def test_a_hub_that_stays_away_after_a_session_close_gets_the_notice(monkeypatch):
    loop = asyncio.new_event_loop()
    try:
        hub = _hub(loop)
        seen = _patch_ota_side_effects(monkeypatch, hub)
        hub.hub_connected = False

        hub._on_ota_update()
        loop.run_until_complete(asyncio.sleep(0))
        (_, fire), = seen["timers"]
        fire(None)

        assert seen["notices"] == ["sofabaton_x1s_ota_entry-id"]

        # The hub returns later: the notice is dismissed.
        hub._on_hub_state_change(True)
        loop.run_until_complete(asyncio.sleep(0))
        assert seen["dismissed"] == ["sofabaton_x1s_ota_entry-id"]
        assert hub._ota_in_progress is False
    finally:
        loop.close()


def test_a_settings_change_for_an_unloaded_hub_does_nothing(monkeypatch):
    """CR-H3-5: an update listener that runs after the unload must not start
    a proxy for a hub that is no longer live."""

    loop = asyncio.new_event_loop()
    try:
        hub = _hub(loop)
        hub.hass.data = {DOMAIN: {}}  # unloaded
        old_proxy = hub._proxy
        monkeypatch.setattr(hub, "async_stop", AsyncMock())
        monkeypatch.setattr(hub, "async_start", AsyncMock())

        loop.run_until_complete(
            hub.async_apply_new_settings(host="127.0.0.2", port=1234, proxy_udp_port=9999, hub_listen_base=10000)
        )

        assert hub._proxy is old_proxy
        hub.async_start.assert_not_called()
    finally:
        loop.close()


def test_a_wifi_press_action_does_not_hold_the_hubs_callback(monkeypatch):
    """CR-H3-9: the hub waits for the callback's answer; a blocking service
    call held it for a whole script and invited a re-delivery."""

    loop = asyncio.new_event_loop()
    try:
        hub = _hub(loop)
        calls: list = []

        async def _async_call(domain, service, data, target=None, blocking=None):
            calls.append((domain, service, blocking))

        hub.hass.services = type("S", (), {"async_call": staticmethod(_async_call)})()
        loop.run_until_complete(
            hub._async_execute_action_config({"action": "perform-action", "perform_action": "script.movie_night"})
        )
        assert calls == [("script", "movie_night", False)]
    finally:
        loop.close()


def test_a_committed_devices_read_on_an_x2_asks_for_its_matter_device(monkeypatch):
    """REQ_DEVICES never lists the X2's Matter device: every committed
    devices read is followed by REQ_MATTER_DEVICE, and a catalog change is
    published and persisted."""

    from custom_components.sofabaton_x1s.const import HUB_VERSION_X2

    loop = asyncio.new_event_loop()
    try:
        hub = _hub(loop)
        hub.version = HUB_VERSION_X2
        matter = {"name": "Matter", "device_class": "matter"}
        catalogs = [({3: {"name": "TV"}}, True), ({3: {"name": "TV"}, 51: matter}, True)]
        asked: list = []
        persisted: list = []
        monkeypatch.setattr(hub._proxy, "get_devices", lambda fetch_if_missing=False: catalogs[0 if not asked else 1])
        monkeypatch.setattr(hub._proxy, "refresh_matter_device", lambda: asked.append(True) or True)
        monkeypatch.setattr(hub, "_async_reconcile_deployed_wifi_device_ids", AsyncMock())
        monkeypatch.setattr(hub, "_async_persist_cache_if_enabled", AsyncMock(side_effect=lambda: persisted.append(True)))
        assert hub._proxy.last_devices_burst_committed is True  # an engine starts that way

        hub._on_devices_burst("devices")
        loop.run_until_complete(asyncio.sleep(0.05))

        assert asked == [True]
        assert 51 in hub.devices
        assert persisted == [True]
    finally:
        loop.close()


def test_an_x1s_devices_read_never_asks_for_a_matter_device(monkeypatch):
    loop = asyncio.new_event_loop()
    try:
        hub = _hub(loop)
        hub.version = "X1S"
        asked: list = []
        monkeypatch.setattr(hub._proxy, "get_devices", lambda fetch_if_missing=False: ({3: {"name": "TV"}}, True))
        monkeypatch.setattr(hub._proxy, "refresh_matter_device", lambda: asked.append(True))
        monkeypatch.setattr(hub, "_async_reconcile_deployed_wifi_device_ids", AsyncMock())

        hub._on_devices_burst("devices")
        loop.run_until_complete(asyncio.sleep(0.05))

        assert asked == []
    finally:
        loop.close()
