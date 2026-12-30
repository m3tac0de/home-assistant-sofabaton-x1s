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


def test_an_undone_removal_keeps_its_slot_and_the_device_in_sync(monkeypatch) -> None:
    store, _hub = _upgraded(monkeypatch, synced=True)
    before = _run(store.async_set_wifi_model("entry-1", KEY, _commands(store)))
    rows = _commands(store)
    removed = rows[1]
    _run(store.async_set_wifi_model("entry-1", KEY, [r for r in rows if r is not removed]))

    # Without the undo's word for it, the slot belongs to the record still on the hub.
    _run(store.async_set_wifi_model("entry-1", KEY, rows))
    assert {c["name"]: c["slot"] for c in _commands(store)}[removed["name"]] != removed["slot"]
    _run(store.async_set_wifi_model("entry-1", KEY, [r for r in rows if r is not removed]))

    conn = _Conn()
    _run(integration._ws_set_command_model(
        None, conn, _msg(device_key=KEY, commands=deepcopy(rows), restored_slots=[removed["slot"]])
    ))
    assert conn.error is None
    assert _commands(store) == rows
    assert conn.result[1]["commands_hash"] == before["commands_hash"]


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


def _button_edit(monkeypatch, *, paired=False, favorite=False):
    store, _hub = _upgraded(monkeypatch, synced=True)
    other = deepcopy(FIXTURES["receiver"])
    other["commands"][0].update(
        hard_button="blue", name="Lamp", activities=["101", "102"], add_as_favorite=favorite,
        long_press_enabled=paired, long_press_action={"action": "perform-action", "perform_action": "light.toggle"},
    )
    store._data["hubs"]["entry-1"]["devices"].append(other)
    move = dict(
        device_key=other["device_key"], model=1, slot=0, name="Lamp", button="blue", leg="short",
        paired=paired, favorite=favorite, activities=["101", "102"], shared=["101"], kept=["102"],
    )
    rows = _commands(store)
    rows.append({"name": "Doorbell", "hard_button": "blue", "activities": ["101"]})
    return store, rows, move


def test_one_save_changes_both_devices_and_keeps_a_partial_long_press(monkeypatch) -> None:
    store, rows, move = _button_edit(monkeypatch, paired=True)
    revision = store.revision
    conn = _Conn()
    _run(integration._ws_set_command_model(
        None, conn, _msg(device_key=KEY, commands=rows, button_takeovers=[move])
    ))
    assert conn.error is None
    assert store.revision == revision + 1
    assert _commands(store)[-1]["hard_button"] == "blue"
    other = store._hub_device_records("entry-1")[1]["commands"][0]
    assert other["activities"] == ["102"]
    assert other["hard_button"] == "blue" and other["long_press_enabled"]
    assert other["long_press_action"]["perform_action"] == "light.toggle"


def test_a_deleted_activity_does_not_keep_the_button(monkeypatch) -> None:
    """999 is gone from the hub. The card doesn't count it as kept, so the
    other command loses the button instead of holding it for 999 alone."""
    def take(activities, kept, paired=False):
        store, rows, move = _button_edit(monkeypatch, paired=paired)
        store._data["hubs"]["entry-1"]["devices"][1]["commands"][0]["activities"] = activities
        conn = _Conn()
        _run(integration._ws_set_command_model(None, conn, _msg(
            device_key=KEY, commands=rows, button_takeovers=[{**move, "activities": activities, "kept": kept}],
        )))
        other = store._hub_device_records("entry-1")[1]["commands"][0]
        return conn.error and conn.error[1], other["hard_button"], other["activities"]

    assert take(["101", "999"], []) == (None, "", [])
    assert take(["101", "102", "999"], ["102"]) == (None, "blue", ["102"])
    # Nothing is left to hold the long-press Action either.
    assert take(["101", "999"], [], paired=True) == ("upgrade_required", "blue", ["101", "999"])
    # A kept activity has to be one the command still has.
    assert take(["101", "999"], ["102"]) == ("button_changed", "blue", ["101", "999"])
    assert take(["101", "999"], ["101"]) == ("button_changed", "blue", ["101", "999"])


def test_whole_takeover_cannot_discard_a_legacy_action(monkeypatch) -> None:
    store, rows, move = _button_edit(monkeypatch, paired=True, favorite=True)
    before = deepcopy(store._hub_device_records("entry-1"))
    conn = _Conn()
    _run(integration._ws_set_command_model(
        None, conn, _msg(device_key=KEY, commands=rows, button_takeovers=[move])
    ))
    assert conn.error[1] == "upgrade_required"
    assert store._hub_device_records("entry-1") == before


def test_stale_second_holder_and_failed_write_never_commit_part_of_an_edit(monkeypatch) -> None:
    store, rows, move = _button_edit(monkeypatch)
    before = deepcopy(store._hub_device_records("entry-1"))
    with pytest.raises(ValueError, match="button_changed"):
        _run(store.async_set_wifi_model("entry-1", KEY, rows, button_takeovers=[move, {**move, "slot": 4}]))
    assert store._hub_device_records("entry-1") == before
    with pytest.raises(ValueError, match="too_many_commands"):
        _run(store.async_set_wifi_model("entry-1", KEY, rows * 11, button_takeovers=[move]))
    assert store._hub_device_records("entry-1") == before

    async def fail(_data):
        # Another open panel can refresh the list while storage is pending.
        await store.async_list_hub_devices("entry-1")
        raise OSError("storage unavailable")

    monkeypatch.setattr(store._store, "async_save", fail)
    with pytest.raises(OSError):
        _run(store.async_set_wifi_model("entry-1", KEY, rows, button_takeovers=[move]))
    assert store._hub_device_records("entry-1") == before


def test_upgraded_holder_loses_only_the_reviewed_button(monkeypatch) -> None:
    store, rows, move = _button_edit(monkeypatch, favorite=True)
    key = move["device_key"]
    plan = store.plan_device_upgrade("entry-1", key)
    _run(store.async_apply_device_upgrade("entry-1", key, plan))
    before = deepcopy(store._hub_device_records("entry-1")[1]["wifi"])
    _run(store.async_set_wifi_model("entry-1", KEY, rows, button_takeovers=[{**move, "model": 2}]))
    after = store._hub_device_records("entry-1")[1]["wifi"]
    before["commands"][0]["hard_button"] = ""
    assert after == before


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


def test_the_ws_save_keeps_names_up_to_the_hubs_30_character_label(monkeypatch) -> None:
    """Review finding: set_model cut names to the 10-slot layout's 20
    characters, though the card allows 30 and an upgrade makes names like
    "<name> Long Press" up to 30; a reorder then renamed those on the hub."""

    store, _hub = _upgraded(monkeypatch, synced=True)
    rows = _commands(store)
    rows[0]["name"] = "Living Room Movie Scene"  # 23
    rows.append({"name": "Kitchen Lights Dimmed Long Pres"})  # 31: cut to the label width

    conn = _Conn()
    _run(integration._ws_set_command_model(None, conn, _msg(device_key=KEY, commands=rows)))
    assert conn.error is None
    names = [c["name"] for c in conn.result[1]["wifi_commands"]]
    assert names[0] == "Living Room Movie Scene"
    assert names[-1] == "Kitchen Lights Dimmed Long Pre"
    assert len(names[-1]) == 30


def test_a_record_kept_for_an_outside_reference_is_deleted_once_nothing_points_at_it():
    """A record the last sync kept (D5) is a live record the config no
    longer has: the next plan deletes it when it is not kept again (record
    deletes are not limited to owned records), and the sync before recorded
    its label as expected, so it does not read as drift."""

    from dataclasses import replace

    from custom_components.sofabaton_x1s.lib.wifi_inplace_plan import (
        WifiCommandSlot,
        build_wifi_inplace_plan,
        classify_live_slots,
        desired_snapshot_from_wifi_model,
    )

    wifi = wifi_model.normalize_wifi_model({"commands": [{"slot": 0, "name": "A"}, {"slot": 1, "name": "B"}]})
    wifi = wifi_model.record_deploy(wifi, wifi, kept_labels={7: "Spare"})
    codes = {"red": 0xBE}
    desired = desired_snapshot_from_wifi_model(wifi, device_id=14, device_name="D", brand="b", hard_button_codes=codes)
    live = replace(desired, slots={**desired.slots, 7: WifiCommandSlot(command_id=7, label="Spare")})
    owned = desired_snapshot_from_wifi_model(
        wifi["deployed"], device_id=14, device_name="", brand="", hard_button_codes=codes
    )
    classified = classify_live_slots(live.slots, wifi_model.deployed_label_map(wifi), desired.slots, label_key=str)
    assert classified.drift == ()
    plan = build_wifi_inplace_plan(live, desired, deployed=owned, label_key=str)
    assert [s.payload["command_id"] for s in plan.steps if s.kind == "command_delete"] == [7]
