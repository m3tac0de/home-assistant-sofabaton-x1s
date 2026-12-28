"""Presses on upgraded Wifi Devices (redesign plan R2, section 4.4).

The press type comes from the placement; over HTTP a quick repeat of the
same command reports ``hold``; legacy devices keep today's output.
"""

import asyncio
import json
from copy import deepcopy
from pathlib import Path
from types import SimpleNamespace

import pytest

import custom_components.sofabaton_x1s.wifi_ingress as wifi_ingress_module
from custom_components.sofabaton_x1s import wifi_model
from custom_components.sofabaton_x1s.command_config import CommandConfigStore
from custom_components.sofabaton_x1s.hub import SofabatonHub
from custom_components.sofabaton_x1s.sensor import SofabatonIpCommandsSensor
from tests.hub_fakes import FakeHass

FIXTURES = json.loads(
    (Path(__file__).parent / "fixtures" / "wifi-store-0.7.4-records.json").read_text(encoding="utf-8")
)


# ── pure helpers ────────────────────────────────────────────────────


def test_press_type_follows_the_placement() -> None:
    assert wifi_model.placement_press_type(None) == "short"
    assert wifi_model.placement_press_type({"button_leg": "long", "hard_button": "red"}) == "long"
    assert wifi_model.placement_press_type({"button_leg": "long", "hard_button": ""}) == "short"
    assert wifi_model.placement_press_type({"button_leg": "short", "hard_button": "red"}) == "short"


def test_callback_and_key_map_to_slots() -> None:
    migrated = {"legacy_slot_count": 10}
    created = {"legacy_slot_count": None}
    assert wifi_model.slot_for_http_press(migrated, 3, "short") == 3
    assert wifi_model.slot_for_http_press(migrated, 0, "long") == 10
    assert wifi_model.slot_for_http_press(created, 0, "long") is None
    assert wifi_model.slot_for_http_press(created, 100, "short") is None
    assert wifi_model.slot_for_mqtt_key(1) == 0
    assert wifi_model.slot_for_mqtt_key(100) == 99
    assert wifi_model.slot_for_mqtt_key(0) is None
    assert wifi_model.slot_for_mqtt_key(101) is None


# Arrival times of held buttons and double taps, from the bench_359
# listener logs (2026-12-28, plain HTTP, seconds after the first call).
X1S_HOLD = [0.0, 0.502, 0.649, 0.802, 0.989, 1.119, 1.279, 1.429, 1.559, 1.729, 1.870, 2.010]
X1_HOLD = [0.0, 0.440, 0.660, 0.880, 1.080, 1.260, 1.460, 1.660, 1.840, 2.040, 2.260, 2.480, 2.720]
X2_HOLD = [0.0, 0.357, 0.736, 0.999, 1.259, 1.519, 1.739, 2.019, 2.260]
# The X2 sometimes repeats with no delay before the first repeat.
X2_HOLD_NO_DELAY = [0.0, 0.24, 0.48, 0.72, 0.96, 1.20, 1.44, 1.68, 1.94, 2.18]
DOUBLE_TAPS = [[0.0, 0.241], [0.0, 0.300], [0.0, 0.240]]


def _observe(tracker, times, key="a", start=10.0) -> list[bool]:
    return [tracker.observe(key, start + t) for t in times]


@pytest.mark.parametrize("times", [X1S_HOLD, X1_HOLD, X2_HOLD], ids=["x1s", "x1", "x2"])
def test_a_held_button_reads_press_then_hold(times) -> None:
    assert _observe(wifi_model.HoldTracker(), times) == [False] + [True] * (len(times) - 1)


def test_an_x2_hold_without_a_first_delay_holds_from_the_third_call() -> None:
    times = X2_HOLD_NO_DELAY
    assert _observe(wifi_model.HoldTracker(), times) == [False, False] + [True] * (len(times) - 2)


@pytest.mark.parametrize("times", DOUBLE_TAPS, ids=["x1-x1s", "x2-slow", "x2"])
def test_a_double_tap_reads_as_two_presses(times) -> None:
    assert _observe(wifi_model.HoldTracker(), times) == [False, False]


def test_a_fast_triple_tap_reads_as_a_hold_on_its_third_tap() -> None:
    # The cost of catching X2 holds that start without a delay.
    assert _observe(wifi_model.HoldTracker(), [0.0, 0.24, 0.48]) == [False, False, True]


def test_holding_the_second_tap_of_a_double_tap() -> None:
    tracker = wifi_model.HoldTracker()
    assert _observe(tracker, [0.0, 0.24, 0.74, 0.92]) == [False, False, True, True]


def test_one_late_repeat_costs_one_call() -> None:
    tracker = wifi_model.HoldTracker()
    # Hold, one repeat 0.5 s late (a busy event loop), the next one early.
    times = [0.0, 0.5, 0.65, 1.15, 1.2, 1.35]
    assert _observe(tracker, times) == [False, True, True, False, True, True]


def test_a_pause_starts_a_new_press_and_keys_are_separate() -> None:
    tracker = wifi_model.HoldTracker()
    assert _observe(tracker, [0.0, 0.5, 0.65]) == [False, True, True]
    assert tracker.observe("b", 10.7) is False
    # Released; pressed again a second later.
    assert _observe(tracker, [1.65, 2.15], start=10.0) == [False, True]


# ── through the hub ─────────────────────────────────────────────────


class _Clock:
    def __init__(self) -> None:
        self.now = 100.0

    def monotonic(self) -> float:
        return self.now


@pytest.fixture
def rig(monkeypatch):
    """A hub over a real store: "lights" (HTTP, hub device 10) and
    "streaming" (MQTT, hub device 8), both upgraded, plus "receiver"
    (HTTP, hub device 6) left on the 10-slot layout."""

    loop = asyncio.new_event_loop()
    asyncio.set_event_loop(loop)
    hass = FakeHass(loop)
    calls: list[tuple[str, str]] = []

    async def _async_call(domain, service, data, target=None, blocking=False):
        calls.append((domain, service))

    hass.services = SimpleNamespace(async_call=_async_call)
    store = CommandConfigStore(SimpleNamespace())
    loop.run_until_complete(store.async_load())
    store._data = {  # type: ignore[attr-defined]
        "hubs": {"entry-id": {"devices": [deepcopy(FIXTURES[n]) for n in ("lights", "streaming", "receiver")]}}
    }
    for name in ("lights", "streaming"):
        plan = store.plan_device_upgrade("entry-id", FIXTURES[name]["device_key"])
        loop.run_until_complete(store.async_apply_device_upgrade("entry-id", FIXTURES[name]["device_key"], plan))
    hass.data = {"sofabaton_x1s": {"command_config_store": store}}
    clock = _Clock()
    monkeypatch.setattr(wifi_ingress_module, "time", clock)
    hub = SofabatonHub(hass, "entry-id", "hub-name", "127.0.0.1", 1234, {}, 9999, 10000, True, False)
    hub.roku_server_enabled = True

    def post(path: str) -> dict:
        loop.run_until_complete(
            hub.async_handle_roku_http_post(path=path, headers={}, body=b"", source_ip="192.168.2.123")
        )
        return hub.get_last_ip_command()

    def publish(device_id: int, key_id: int) -> dict:
        msg = SimpleNamespace(payload=json.dumps({"device_id": device_id, "key_id": key_id}), retain=False)
        loop.run_until_complete(hub._async_handle_wifi_mqtt_message(msg))
        return hub.get_last_ip_command()

    yield SimpleNamespace(hub=hub, calls=calls, clock=clock, post=post, publish=publish, store=store)
    loop.close()


def _sensor_state(hub, record) -> str:
    sensor = SofabatonIpCommandsSensor.__new__(SofabatonIpCommandsSensor)
    sensor._display_command = record
    return sensor.state


def test_http_press_then_hold_on_an_upgraded_device(rig) -> None:
    first = rig.post("/launch/actionid/10/0/short")
    assert first["command_label"] == "Toggle light"
    assert first["command_index"] == 0
    assert first["press_type"] == "short"
    assert _sensor_state(rig.hub, first).endswith("/Toggle light")
    # The hub's first repeat, then its steady pace.
    rig.clock.now += 0.5
    repeat = rig.post("/launch/actionid/10/0/short")
    assert repeat["press_type"] == "hold"
    assert _sensor_state(rig.hub, repeat).endswith("/Toggle light/hold")
    rig.clock.now += 0.15
    assert rig.post("/launch/actionid/10/0/short")["press_type"] == "hold"
    # The Action runs on every arrival, as before.
    assert rig.calls == [("light", "toggle")] * 3
    # A pause, then a double tap: two presses.
    rig.clock.now += 1.0
    assert rig.post("/launch/actionid/10/0/short")["press_type"] == "short"
    rig.clock.now += 0.24
    assert rig.post("/launch/actionid/10/0/short")["press_type"] == "short"


def test_migrated_long_press_keeps_reporting_long(rig) -> None:
    record = rig.post("/launch/actionid/10/0/long")
    assert record["command_label"] == "Toggle light Long Press"
    assert record["command_index"] == 10
    assert record["press_type"] == "long"
    assert _sensor_state(rig.hub, record).endswith("/Toggle light Long Press/longpress")
    # A long press sends once; a repeat is never a hold.
    rig.clock.now += 0.2
    assert rig.post("/launch/actionid/10/0/long")["press_type"] == "long"
    assert rig.calls == [("select", "select_next")] * 2


def test_a_record_the_upgrade_removed_runs_nothing(rig, caplog) -> None:
    record = rig.post("/launch/actionid/10/3/short")
    assert record["command_label"] == ""
    assert rig.calls == []
    assert "matches no command" in caplog.text


def test_mqtt_presses_have_no_hold(rig) -> None:
    first = rig.publish(8, 2)
    assert first["command_label"] == "Prime Video"
    assert first["command_index"] == 1
    assert first["transport"] == "mqtt"
    rig.clock.now += 0.1
    assert rig.publish(8, 2)["press_type"] == "short"
    assert rig.calls == [("media_player", "select_source")] * 2


def test_a_legacy_device_keeps_todays_output(rig) -> None:
    first = rig.post("/launch/actionid/6/0/short")
    assert first["command_label"] == "Movie"
    rig.clock.now += 0.25
    # No hold before the user upgrades the device.
    assert rig.post("/launch/actionid/6/0/short")["press_type"] == "short"
    assert rig.calls == [("script", "movie")] * 2


def test_the_delivery_test_press_is_claimed_on_an_upgraded_device(rig) -> None:
    loop = asyncio.get_event_loop()
    future = loop.create_future()
    rig.hub._wifi_probes = {10: future}
    rig.hub._last_ip_command = None
    loop.run_until_complete(
        rig.hub.async_handle_roku_http_post(
            path="/launch/actionid/10/0/short", headers={}, body=b"", source_ip="192.168.2.123"
        )
    )
    assert future.done() and future.result()["transport"] == "http"
    assert rig.calls == []
    assert rig.hub.get_last_ip_command() is None
