"""Saving a one-record-per-command Wifi Device from the card (redesign
plan R4a): the store's save and the set_model WS command."""

from __future__ import annotations

import importlib
import json
from copy import deepcopy
from pathlib import Path

import pytest

from custom_components.sofabaton_x1s import wifi_model
from tests.test_wifi_events_ws import _Conn, _msg, _run, _setup

integration = importlib.import_module("custom_components.sofabaton_x1s.__init__")

FIXTURES = json.loads(
    (Path(__file__).parent / "fixtures" / "wifi-store-0.7.4-records.json").read_text(encoding="utf-8")
)
KEY = FIXTURES["lights"]["device_key"]


def _upgraded(monkeypatch, *, synced: bool):
    store, hub = _setup(monkeypatch)
    hub.activities = {101: {"name": "Watch a movie"}, 102: {"name": "Play Xbox"}}
    store._data = {"hubs": {"entry-1": {"devices": [deepcopy(FIXTURES["lights"])]}}}  # type: ignore[attr-defined]
    plan = store.plan_device_upgrade("entry-1", KEY)
    _run(store.async_apply_device_upgrade("entry-1", KEY, plan, roku_listen_port=8060))
    if synced:
        raw = store._data["hubs"]["entry-1"]["devices"][0]  # type: ignore[attr-defined]
        raw["wifi"] = wifi_model.record_deploy(raw["wifi"], raw["wifi"])
    return store, hub


def _wifi(store):
    return store._data["hubs"]["entry-1"]["devices"][0]["wifi"]  # type: ignore[attr-defined]


def _commands(store):
    return [dict(c) for c in wifi_model.ordered_commands(_wifi(store))]


def test_saving_reorders_renames_and_adds(monkeypatch) -> None:
    store, _hub = _upgraded(monkeypatch, synced=True)
    rows = _commands(store)
    rows.reverse()
    rows[0]["name"] = "Movie scene"
    rows.append({"name": "Kitchen", "hard_button": "red", "button_leg": "long", "activities": ["101"]})

    payload = _run(store.async_set_wifi_model("entry-1", KEY, rows, power_on_command_id=2))

    wifi = _wifi(store)
    assert [c["name"] for c in wifi_model.ordered_commands(wifi)] == [
        "Movie scene", "Bright", "Dim", "Toggle light", "Kitchen"
    ]
    # The new command takes the lowest free slot (3: nothing blocks it after the sync).
    assert wifi_model.ordered_commands(wifi)[-1]["slot"] == 3
    assert wifi["power_on_command_id"] == 2
    assert wifi["deployed"] is not None  # the deployed snapshot stays
    assert payload["model"] == 2 and payload["commands_hash"] != ""


def test_a_slot_still_on_the_hub_is_not_reused(monkeypatch) -> None:
    store, _hub = _upgraded(monkeypatch, synced=False)
    rows = _commands(store)
    # Slot 4 was removed by the upgrade but its record is still on the hub.
    rows.append({"slot": 4, "name": "Sneaky"})
    rows.append({"slot": 0, "name": "Duplicate slot"})
    _run(store.async_set_wifi_model("entry-1", KEY, rows))

    slots = {c["name"]: c["slot"] for c in _wifi(store)["commands"]}
    assert slots["Sneaky"] not in range(20) and slots["Duplicate slot"] not in range(20)
    assert slots["Toggle light"] == 0


def test_the_save_refuses_what_it_cannot_hold(monkeypatch) -> None:
    store, _hub = _upgraded(monkeypatch, synced=True)
    with pytest.raises(ValueError, match="too_many_commands"):
        _run(store.async_set_wifi_model("entry-1", KEY, [{"name": f"C{n}"} for n in range(51)]))
    legacy, _ = _setup(monkeypatch)
    legacy._data = {"hubs": {"entry-1": {"devices": [deepcopy(FIXTURES["receiver"])]}}}  # type: ignore[attr-defined]
    with pytest.raises(ValueError, match="not_upgraded"):
        _run(legacy.async_set_wifi_model("entry-1", FIXTURES["receiver"]["device_key"], []))


def test_the_ws_save_and_the_old_save_guard(monkeypatch) -> None:
    store, hub = _upgraded(monkeypatch, synced=True)
    rows = _commands(store)
    rows.append({"name": "Kitchen", "add_as_favorite": True, "activities": ["101"]})

    conn = _Conn()
    _run(integration._ws_set_command_model(None, conn, _msg(device_key=KEY, commands=rows)))
    assert conn.error is None
    assert [c["name"] for c in conn.result[1]["wifi_commands"]][-1] == "Kitchen"
    labels = store._data["hubs"]["entry-1"]["devices"][0]["activity_labels"]  # type: ignore[attr-defined]
    assert labels.get("101") == "Watch a movie"

    conn = _Conn()
    _run(integration._ws_set_command_config(None, conn, _msg(device_key=KEY, commands=[])))
    assert conn.error[1] == "upgraded_device"

    conn = _Conn()
    _run(integration._ws_set_command_model(None, conn, _msg(device_key="nope", commands=[])))
    assert conn.error[1] == "not_found"


def test_sync_payload_counts_an_upgraded_devices_commands():
    """R6 finding F-4: the sync payload counted commands from the legacy
    slot fields, so a device on the new model read 0 commands in the list
    and, once its in-memory sync progress was gone (a restart), counted as
    needing a sync; a pending delivery switch did not mark it either."""

    ws_wifi = importlib.import_module("custom_components.sofabaton_x1s.ws_wifi")

    class Hub:
        def __init__(self, progress):
            self._progress = progress

        def get_managed_command_hashes(self):
            return ["hash1"]

        def get_command_sync_progress(self, _key):
            return dict(self._progress)

        def wifi_mqtt_available(self):
            return True

    payload = {
        "model": 2,
        "wifi_commands": [{"slot": 0, "name": "A"}, {"slot": 1, "name": "B"}, {"slot": 3, "name": "C"}],
        "commands": [{"name": f"Command {i + 1}"} for i in range(10)],
        "commands_hash": "hash1",
        "deployed_commands_hash": "hash1",
        "deployed_device_id": 14,
        "requested_transport": "http",
        "deployed_transport": "http",
    }
    fresh = ws_wifi._build_wifi_device_sync_payload(Hub({}), payload, device_key="k")
    assert fresh["configured_slot_count"] == 3
    assert fresh["sync_needed"] is False
    changed = ws_wifi._build_wifi_device_sync_payload(Hub({}), {**payload, "commands_hash": "hash2"}, device_key="k")
    assert changed["sync_needed"] is True
    switching = ws_wifi._build_wifi_device_sync_payload(Hub({}), {**payload, "requested_transport": "mqtt"}, device_key="k")
    assert switching["sync_needed"] is True
    emptied = ws_wifi._build_wifi_device_sync_payload(Hub({}), {**payload, "wifi_commands": []}, device_key="k")
    assert (emptied["configured_slot_count"], emptied["sync_needed"]) == (0, True)
