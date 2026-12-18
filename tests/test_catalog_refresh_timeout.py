"""An unanswered catalog read must never look like a powered-off hub.

Regression coverage for issue #279 / PR #280: the explicit catalog refresh
used to clear the cached catalog (and the active-activity hint) before the
request went out, so a burst that ended on the scheduler timeout published
a phantom ``activity -> Off`` transition, and the next good read replayed
the same activity as a fresh start. The cached catalog now stays in place
until a complete burst replaces it, only a committed burst evaluates the
active state, and a timed-out refresh surfaces as ``TimeoutError``.
"""

from __future__ import annotations

import asyncio
import importlib
from types import SimpleNamespace

import pytest

from custom_components.sofabaton_x1s.const import HUB_VERSION_X2
from custom_components.sofabaton_x1s.hub import SofabatonHub
from custom_components.sofabaton_x1s.lib.x1_proxy import X1Proxy

integration = importlib.import_module("custom_components.sofabaton_x1s.__init__")
runtime_module = importlib.import_module("custom_components.sofabaton_x1s.runtime")


# ---------------------------------------------------------------------------
# Proxy: active-state evaluation is gated on a committed burst
# ---------------------------------------------------------------------------


def _proxy(**kwargs) -> X1Proxy:
    return X1Proxy(
        "127.0.0.1",
        proxy_udp_port=0,
        proxy_enabled=False,
        diag_dump=False,
        diag_parse=False,
        **kwargs,
    )


def _seed_running_activity(proxy: X1Proxy) -> None:
    proxy.state.activities = {
        0x65: {"name": "Watch TV", "active": True, "needs_confirm": False},
        0x66: {"name": "Play Xbox", "active": False, "needs_confirm": False},
    }
    proxy.state.set_hint(0x65)
    proxy.state.update_activity_state()
    proxy._activities_catalog_ready = True
    assert proxy.state.current_activity == 0x65


def test_timed_out_activities_burst_publishes_nothing() -> None:
    proxy = _proxy()
    _seed_running_activity(proxy)
    changes: list[tuple] = []
    proxy.on_activity_change(lambda new_id, old_id, name: changes.append((new_id, old_id)))

    # Request goes out, the hub never answers, the scheduler ends the burst.
    proxy._begin_activity_request()
    proxy._on_activities_burst_end("activities")
    proxy.handle_active_state("activities")

    assert proxy.last_activities_burst_committed is False
    assert changes == []
    assert proxy.state.current_activity == 0x65
    assert proxy.state.activities[0x65]["name"] == "Watch TV"
    assert proxy._activities_catalog_ready is True


def test_partial_activities_burst_publishes_nothing() -> None:
    proxy = _proxy()
    _seed_running_activity(proxy)
    changes: list[tuple] = []
    proxy.on_activity_change(lambda new_id, old_id, name: changes.append((new_id, old_id)))

    proxy._begin_activity_request()
    assert proxy.ingest_activity_row(
        row_idx=1,
        expected_rows=2,
        act_id=0x66,
        activity={"id": 0x66, "name": "Play Xbox", "active": False, "needs_confirm": False},
    )
    # Row 2 (the running one) never arrives.
    proxy._on_activities_burst_end("activities")
    proxy.handle_active_state("activities")

    assert changes == []
    assert proxy.state.current_activity == 0x65


def test_complete_burst_with_nothing_active_still_publishes_off() -> None:
    proxy = _proxy()
    _seed_running_activity(proxy)
    changes: list[tuple] = []
    proxy.on_activity_change(lambda new_id, old_id, name: changes.append((new_id, old_id)))

    proxy._begin_activity_request()
    for idx, (act_id, name) in enumerate(((0x65, "Watch TV"), (0x66, "Play Xbox")), start=1):
        assert proxy.ingest_activity_row(
            row_idx=idx,
            expected_rows=2,
            act_id=act_id,
            activity={"id": act_id, "name": name, "active": False, "needs_confirm": False},
        )
    proxy._on_activities_burst_end("activities")
    proxy.handle_active_state("activities")

    assert proxy.last_activities_burst_committed is True
    assert changes == [(None, 0x65)]
    assert proxy.state.current_activity is None


def test_complete_empty_catalog_still_publishes_off() -> None:
    # A truly empty hub answers STATUS_ACK 0x07, which sets expected=0:
    # that is a complete read and must still report Off.
    proxy = _proxy()
    _seed_running_activity(proxy)
    changes: list[tuple] = []
    proxy.on_activity_change(lambda new_id, old_id, name: changes.append((new_id, old_id)))

    proxy._begin_activity_request()
    proxy._activity_pending_expected_rows = 0
    proxy._on_activities_burst_end("activities")
    proxy.handle_active_state("activities")

    assert proxy.last_activities_burst_committed is True
    assert changes == [(None, 0x65)]
    assert proxy.state.activities == {}


def test_next_complete_burst_after_timeout_publishes_normally() -> None:
    proxy = _proxy()
    _seed_running_activity(proxy)
    changes: list[tuple] = []
    proxy.on_activity_change(lambda new_id, old_id, name: changes.append((new_id, old_id)))

    proxy._begin_activity_request()
    proxy._on_activities_burst_end("activities")
    proxy.handle_active_state("activities")
    assert changes == []

    proxy._begin_activity_request()
    assert proxy.ingest_activity_row(
        row_idx=1,
        expected_rows=1,
        act_id=0x66,
        activity={"id": 0x66, "name": "Play Xbox", "active": True, "needs_confirm": False},
    )
    proxy._on_activities_burst_end("activities")
    proxy.handle_active_state("activities")

    assert changes == [(0x66, 0x65)]


def test_timed_out_burst_drops_pending_redundant_off_check_without_retry() -> None:
    # X1/X1S: no incomplete-snapshot retry, so nothing can confirm the
    # press; the check must not linger and fire on a later burst.
    proxy = _proxy()
    proxy._activities_catalog_ready = True
    fired: list[str] = []
    proxy.on_redundant_off_press(lambda: fired.append("off"))

    proxy.flag_pending_redundant_off_check()
    proxy._begin_activity_request()
    proxy._on_activities_burst_end("activities")
    proxy.handle_active_state("activities")
    assert fired == []
    assert proxy._pending_redundant_off_check is False

    # A later, unrelated complete read finds the hub still off: no
    # phantom redundant-OFF from the stale arming.
    proxy._begin_activity_request()
    proxy._activity_pending_expected_rows = 0
    proxy._on_activities_burst_end("activities")
    proxy.handle_active_state("activities")
    assert fired == []


def test_timed_out_burst_keeps_pending_redundant_off_check_for_x2_retry() -> None:
    proxy = _proxy(hub_version=HUB_VERSION_X2)
    proxy._activities_catalog_ready = True
    fired: list[str] = []
    proxy.on_redundant_off_press(lambda: fired.append("off"))

    proxy.flag_pending_redundant_off_check()
    proxy._begin_activity_request()
    proxy._on_activities_burst_end("activities")
    proxy.handle_active_state("activities")
    assert fired == []
    assert proxy._activity_retry_due_at is not None
    assert proxy._pending_redundant_off_check is True

    # The retry lands complete and confirms nothing changed: the press
    # was a genuine redundant OFF.
    proxy._begin_activity_request(is_retry=True)
    proxy._activity_pending_expected_rows = 0
    proxy._on_activities_burst_end("activities")
    proxy.handle_active_state("activities")
    assert fired == ["off"]


def test_timed_out_devices_burst_is_reported_uncommitted() -> None:
    proxy = _proxy()
    proxy.state.devices = {0x0B: {"name": "TV"}}
    proxy._devices_catalog_ready = True

    proxy._begin_device_request()
    proxy._on_devices_burst_end("devices")

    assert proxy.last_devices_burst_committed is False
    assert proxy.state.devices == {0x0B: {"name": "TV"}}
    assert proxy._devices_catalog_ready is True


# ---------------------------------------------------------------------------
# Hub: no clear-before-read, uncommitted bursts do not advance generations
# ---------------------------------------------------------------------------


class _FakeHass:
    def __init__(self, loop: asyncio.AbstractEventLoop) -> None:
        self.loop = loop
        self.data: dict = {}
        self._entries: dict = {}
        self.config_entries = SimpleNamespace(
            async_get_entry=lambda entry_id: self._entries.get(entry_id),
            async_update_entry=lambda *a, **kw: None,
        )

    async def async_add_executor_job(self, func, *args, **kwargs):
        return func(*args, **kwargs)

    def async_create_task(self, coro):
        return self.loop.create_task(coro)


@pytest.fixture
def hub():
    loop = asyncio.new_event_loop()
    asyncio.set_event_loop(loop)
    hub = SofabatonHub(
        _FakeHass(loop),
        "entry-id",
        "hub-name",
        "127.0.0.1",
        1234,
        {},
        9999,
        10000,
        True,
        False,
    )
    try:
        yield hub
    finally:
        loop.close()


def _silence_dispatcher(monkeypatch) -> None:
    monkeypatch.setattr("custom_components.sofabaton_x1s.hub_proxy_events.async_dispatcher_send", lambda *_: None)


def test_uncommitted_activities_burst_keeps_catalog_and_generation(hub, monkeypatch):
    _silence_dispatcher(monkeypatch)
    hub.activities = {101: {"name": "Watch TV", "active": True, "needs_confirm": False}}
    hub.current_activity = 101
    hub.activities_ready = True
    generation = hub._activities_generation

    # The proxy still reports the last good catalog as ready, but the
    # burst that just ended committed nothing.
    monkeypatch.setattr(
        hub._proxy,
        "get_activities",
        lambda **_kw: ({101: {"name": "Watch TV", "active": True, "needs_confirm": False}}, True),
    )
    hub._proxy._last_activities_burst_committed = False

    hub._on_activities_burst("activities")
    hub.hass.loop.run_until_complete(asyncio.sleep(0))

    assert hub._activities_generation == generation
    assert hub.current_activity == 101
    assert hub.activities_ready is True


def test_committed_activities_burst_advances_generation(hub, monkeypatch):
    _silence_dispatcher(monkeypatch)
    generation = hub._activities_generation
    monkeypatch.setattr(
        hub._proxy,
        "get_activities",
        lambda **_kw: ({101: {"name": "Watch TV", "active": False, "needs_confirm": False}}, True),
    )
    hub._proxy._last_activities_burst_committed = True

    hub._on_activities_burst("activities")
    hub.hass.loop.run_until_complete(asyncio.sleep(0))

    assert hub._activities_generation == generation + 1


def test_uncommitted_devices_burst_keeps_catalog_and_generation(hub, monkeypatch):
    _silence_dispatcher(monkeypatch)
    hub.devices = {0x0B: {"name": "TV"}}
    generation = hub._devices_generation
    monkeypatch.setattr(hub._proxy, "get_devices", lambda: ({0x0B: {"name": "TV"}}, True))
    hub._proxy._last_devices_burst_committed = False

    hub._on_devices_burst("devices")
    hub.hass.loop.run_until_complete(asyncio.sleep(0))

    assert hub._devices_generation == generation
    assert hub.devices == {0x0B: {"name": "TV"}}


def test_request_catalog_activities_times_out_without_clearing(hub, monkeypatch):
    _silence_dispatcher(monkeypatch)
    hub._proxy.state.activities = {101: {"name": "Watch TV", "active": True, "needs_confirm": False}}
    hub._proxy.state.set_hint(101)
    hub._proxy._activities_catalog_ready = True
    monkeypatch.setattr(hub._proxy, "request_activities", lambda *a, **kw: None)

    def _clear_must_not_run():
        raise AssertionError("clear_activities_catalog must not run before the read")

    monkeypatch.setattr(hub._proxy, "clear_activities_catalog", _clear_must_not_run)
    pruned: list = []
    monkeypatch.setattr(
        hub._proxy, "clear_cached_entity_detail", lambda ent_id, *, kind: pruned.append((ent_id, kind))
    )

    with pytest.raises(TimeoutError):
        hub.hass.loop.run_until_complete(
            hub.async_request_catalog("activities", timeout_seconds=0.05)
        )

    assert hub._proxy.state.activities[101]["name"] == "Watch TV"
    assert hub._proxy.state.current_activity_hint == 101
    assert hub._proxy._activities_catalog_ready is True
    assert pruned == []


def test_request_catalog_devices_times_out_without_clearing(hub, monkeypatch):
    _silence_dispatcher(monkeypatch)
    hub._proxy.state.devices = {0x0B: {"name": "TV"}}
    hub._proxy._devices_catalog_ready = True
    monkeypatch.setattr(hub._proxy, "request_devices", lambda *a, **kw: None)

    def _clear_must_not_run():
        raise AssertionError("clear_devices_catalog must not run before the read")

    monkeypatch.setattr(hub._proxy, "clear_devices_catalog", _clear_must_not_run)
    pruned: list = []
    monkeypatch.setattr(
        hub._proxy, "clear_cached_entity_detail", lambda ent_id, *, kind: pruned.append((ent_id, kind))
    )

    with pytest.raises(TimeoutError):
        hub.hass.loop.run_until_complete(
            hub.async_request_catalog("devices", timeout_seconds=0.05)
        )

    assert hub._proxy.state.devices == {0x0B: {"name": "TV"}}
    assert hub._proxy._devices_catalog_ready is True
    assert pruned == []


def test_request_catalog_devices_prunes_removed_ids_on_success(hub, monkeypatch):
    _silence_dispatcher(monkeypatch)
    hub._proxy.state.devices = {0x0B: {"name": "TV"}, 0x0C: {"name": "Gone"}}
    hub._proxy._devices_catalog_ready = True

    def _request_devices(*_a, **_kw):
        # Simulate the committed burst: wholesale replace + generation bump.
        hub._proxy.state.devices = {0x0B: {"name": "TV"}}
        hub._proxy._devices_commit_serial += 1

    monkeypatch.setattr(hub._proxy, "request_devices", _request_devices)
    pruned: list = []
    monkeypatch.setattr(
        hub._proxy, "clear_cached_entity_detail", lambda ent_id, *, kind: pruned.append((ent_id, kind))
    )

    hub.hass.loop.run_until_complete(hub.async_request_catalog("devices", timeout_seconds=1.0))

    assert pruned == [(0x0C, "device")]


def test_device_power_state_returns_none_on_timeout(hub, monkeypatch):
    monkeypatch.setattr(hub._proxy, "request_devices", lambda *a, **kw: None)
    monkeypatch.setattr(
        SofabatonHub, "_async_refresh_devices_snapshot", _timeout_snapshot
    )

    assert hub.hass.loop.run_until_complete(hub.async_get_device_power_state(0x0B)) is None


async def _timeout_snapshot(self, timeout_seconds: float = 15.0):
    raise TimeoutError("no burst")


# ---------------------------------------------------------------------------
# WS: the card is told the refresh failed
# ---------------------------------------------------------------------------


class _Conn:
    def __init__(self):
        self.result = None
        self.error = None

    def send_result(self, msg_id, payload=None):
        self.result = (msg_id, payload)

    def send_error(self, msg_id, code, message):
        self.error = (msg_id, code, message)


def test_ws_refresh_catalog_reports_timeout(monkeypatch):
    class _Hub:
        entry_id = "entry-1"

        async def async_request_catalog(self, kind):
            raise TimeoutError("Timed out waiting for a complete Activity list from the hub")

    async def fake_resolve(_hass, _data):
        return _Hub()

    persisted: list = []

    async def fake_store(_hass):
        raise AssertionError("no cache persist after a failed refresh")

    monkeypatch.setattr(runtime_module, "_async_resolve_hub_from_data", fake_resolve)
    monkeypatch.setattr(runtime_module, "_async_get_persistent_cache_store", fake_store)
    monkeypatch.setattr(runtime_module, "_raise_if_hub_operation_locked", lambda *a, **k: None)

    conn = _Conn()
    loop = asyncio.new_event_loop()
    try:
        loop.run_until_complete(
            integration._ws_refresh_catalog(
                SimpleNamespace(data={}), conn, {"id": 3, "entry_id": "entry-1", "kind": "activities"}
            )
        )
    finally:
        loop.close()

    assert conn.result is None
    assert conn.error[0] == 3
    assert conn.error[1] == "timeout"
    assert "Activity list" in conn.error[2]
    assert persisted == []


# ---------------------------------------------------------------------------
# Refresh consistency (PR #280 follow-up cases 1 and 2)
# ---------------------------------------------------------------------------


def _commit_activities(proxy: X1Proxy, rows: list[tuple[int, str, bool]]) -> None:
    """Drive a complete activities burst through the proxy on the caller's thread."""

    proxy._begin_activity_request()
    for idx, (act_id, name, active) in enumerate(rows, start=1):
        assert proxy.ingest_activity_row(
            row_idx=idx,
            expected_rows=len(rows),
            act_id=act_id,
            activity={"id": act_id, "name": name, "active": active, "needs_confirm": False},
        )
    proxy._on_activities_burst_end("activities")


def test_queued_old_completion_cannot_satisfy_a_new_refresh(hub, monkeypatch):
    """Case 1: read A committed but its HA callback is still queued when
    read B goes out unanswered. A's callback must not satisfy B's wait."""
    _silence_dispatcher(monkeypatch)
    loop = hub.hass.loop

    # Read A commits in the proxy; the hub's burst callback is queued on
    # the loop but has not run yet.
    _commit_activities(hub._proxy, [(101, "TV", True), (102, "Music", False)])
    hub._on_activities_burst("activities")
    generation = hub._activities_generation
    assert hub._proxy.activities_commit_serial == 1

    # Read B goes out and the hub never answers.
    monkeypatch.setattr(hub._proxy, "request_activities", lambda *a, **kw: True)

    with pytest.raises(TimeoutError):
        loop.run_until_complete(hub.async_request_catalog("activities", timeout_seconds=0.3))

    # A's callback did run meanwhile (the HA-side counter moved), and that
    # is exactly what must not count as B's completion.
    assert hub._activities_generation == generation + 1
    assert hub.activities[101]["name"] == "TV"


def test_refresh_returns_proxy_commit_before_ha_callback_runs(hub, monkeypatch):
    """Case 2: the wait is satisfied by the proxy commit itself, so the
    returned snapshot may be ahead of ``hub.activities``; callers validate
    against the return value."""
    _silence_dispatcher(monkeypatch)
    loop = hub.hass.loop
    hub.activities = {101: {"name": "TV", "active": True, "needs_confirm": False}}

    def _request_activities(*a, **kw):
        # Commit lands on the frame thread; the HA callback is not delivered
        # in this test at all.
        _commit_activities(hub._proxy, [(101, "Movie Night", True)])
        return True

    monkeypatch.setattr(hub._proxy, "request_activities", _request_activities)

    snapshot = loop.run_until_complete(hub.async_request_catalog("activities", timeout_seconds=1.0))

    assert snapshot[101]["name"] == "Movie Night"
    assert hub.activities[101]["name"] == "TV"


def test_sync_validates_labels_against_returned_snapshot(hub, monkeypatch):
    """Case 2, sync side: a stale HA-side dict must not let a renamed
    activity pass label validation when the refreshed snapshot disagrees."""
    from homeassistant.exceptions import HomeAssistantError

    hub.roku_server_enabled = True
    monkeypatch.setattr(hub._proxy, "can_issue_commands", lambda: True)
    hub.activities = {101: {"name": "TV", "active": False, "needs_confirm": False}}

    async def _request_catalog(kind, timeout_seconds=30.0):
        # The proxy committed a rename, but the HA-side dict is still old.
        return {101: {"name": "Movie Night", "active": False, "needs_confirm": False}}

    monkeypatch.setattr(hub, "async_request_catalog", _request_catalog)

    async def _no_devices(*a, **kw):
        raise AssertionError("sync passed stale activity validation")

    monkeypatch.setattr(hub, "_async_refresh_devices_snapshot", _no_devices)
    deleted: list[int] = []

    async def _delete(dev_id, *a, **kw):
        deleted.append(dev_id)
        return {"status": "success"}

    monkeypatch.setattr(hub, "async_delete_device", _delete)

    payload = {
        "commands": [{"name": "Command 1", "add_as_favorite": True, "activities": ["101"]}],
        "commands_hash": "abc",
        "activity_labels": {"101": "TV"},
    }
    with pytest.raises(HomeAssistantError, match="Failed Activity validation"):
        hub.hass.loop.run_until_complete(
            hub.async_sync_command_config(command_payload=payload, request_port=8060)
        )
    assert deleted == []


def test_hub_disconnect_clears_pending_redundant_off_check() -> None:
    proxy = _proxy()
    proxy._activities_catalog_ready = True
    fired: list[str] = []
    proxy.on_redundant_off_press(lambda: fired.append("off"))

    proxy.flag_pending_redundant_off_check()
    proxy._notify_hub_state(False)
    assert proxy._pending_redundant_off_check is False

    # First complete read after reconnect finds the hub off: no phantom
    # confirmation of the pre-drop press.
    proxy._notify_hub_state(True)
    proxy._begin_activity_request()
    proxy._activity_pending_expected_rows = 0
    proxy._on_activities_burst_end("activities")
    proxy.handle_active_state("activities")
    assert fired == []


# ---------------------------------------------------------------------------
# The HA list wait ends with the engine's read, not at its ceiling
# ---------------------------------------------------------------------------


def test_list_wait_reports_a_read_that_ended_without_a_commit_at_once(hub, monkeypatch):
    # Nothing queued, nothing in flight: the engine's read is over (it went
    # quiet past its silence window). The wait says so now instead of
    # sitting out its ceiling.
    monkeypatch.setattr(hub._proxy, "request_devices", lambda *a, **kw: True)
    started = asyncio.get_event_loop().time()

    with pytest.raises(TimeoutError):
        hub.hass.loop.run_until_complete(hub._async_refresh_devices_snapshot(timeout_seconds=30.0))

    assert asyncio.get_event_loop().time() - started < 1.0


def test_list_wait_keeps_waiting_while_the_read_is_outstanding(hub, monkeypatch):
    proxy = hub._proxy
    polls = {"n": 0}

    def _outstanding(kind: str) -> bool:
        assert kind == "activities"
        polls["n"] += 1
        if polls["n"] == 3:
            # The list commits while the wait is still polling.
            proxy._activities_commit_serial += 1
        return True

    monkeypatch.setattr(proxy, "request_activities", lambda *a, **kw: True)
    monkeypatch.setattr(proxy, "catalog_read_outstanding", _outstanding)

    snapshot = hub.hass.loop.run_until_complete(
        hub._async_refresh_activities_snapshot(timeout_seconds=30.0)
    )

    assert snapshot == dict(proxy.state.entities("activity"))
    assert polls["n"] == 3
