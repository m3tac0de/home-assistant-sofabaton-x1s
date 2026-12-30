"""The new Wifi Commands model and the per-device upgrade (redesign plan R1).

Fixtures: tests/fixtures/wifi-store-0.7.4-records.json, 0.7.4 records shaped
on a real store.
"""

import asyncio
import json
from copy import deepcopy
from pathlib import Path
from types import SimpleNamespace

import pytest

from custom_components.sofabaton_x1s import wifi_model
from custom_components.sofabaton_x1s.command_config import (
    COMMAND_CONFIG_STORE_MINOR_VERSION,
    CommandConfigStore,
)

FIXTURES = json.loads(
    (Path(__file__).parent / "fixtures" / "wifi-store-0.7.4-records.json").read_text(encoding="utf-8")
)


def _run(coro):
    loop = asyncio.new_event_loop()
    try:
        return loop.run_until_complete(coro)
    finally:
        loop.close()


def _store(*names: str) -> CommandConfigStore:
    store = CommandConfigStore(SimpleNamespace())
    _run(store.async_load())
    store._data = {  # type: ignore[attr-defined]
        "hubs": {"hub-1": {"devices": [deepcopy(FIXTURES[name]) for name in names]}}
    }
    return store


def _key(name: str) -> str:
    return FIXTURES[name]["device_key"]


def _raw(store: CommandConfigStore, name: str) -> dict:
    return next(d for d in store._hub_device_records("hub-1") if d["device_key"] == _key(name))


# ── the model ──────────────────────────────────────────────────────


def test_normalize_command_rules() -> None:
    assert wifi_model.normalize_wifi_command({"slot": 100, "name": "x"}) is None
    assert wifi_model.normalize_wifi_command({"name": "no slot"}) is None
    command = wifi_model.normalize_wifi_command({
        "slot": 3,
        "name": "  A   name that is longer than thirty characters  ",
        "activities": ["101"],
        "button_leg": "long",
    })
    assert command is not None
    # Activities need a favorite or a button; a long press needs a button.
    assert command["activities"] == []
    assert command["button_leg"] == "short"
    assert command["name"] == "A name that is longer than thi"
    assert command["action"] == {"action": "perform-action"}
    placed = wifi_model.normalize_wifi_command({
        "slot": 0, "name": "", "hard_button": "red", "button_leg": "LONG", "activities": ["101", "101", "102"],
    })
    assert placed["name"] == "Command 1"
    assert placed["button_leg"] == "long"
    assert placed["activities"] == ["101", "102"]


def test_command_order_keeps_listed_slots_then_adds_missing() -> None:
    commands = [{"slot": s} for s in (0, 3, 7, 12)]
    assert wifi_model.normalize_command_order([7, 99, 0, 7, "x"], commands) == [7, 0, 3, 12]
    assert wifi_model.normalize_command_order(None, commands) == [0, 3, 7, 12]


def test_model_normalisation_caps_and_power_ids() -> None:
    raw = {
        "commands": [{"slot": s, "name": f"C{s}"} for s in range(60)] + [{"slot": 2, "name": "dup"}],
        "power_on_command_id": 3,
        "power_off_command_id": 77,
        "order": [5, 4],
    }
    model = wifi_model.normalize_wifi_model(raw)
    assert len(model["commands"]) == wifi_model.MAX_WIFI_COMMANDS
    assert model["commands"][2]["name"] == "C2"
    assert model["power_on_command_id"] == 3
    # Id 77 is not one of the device's commands.
    assert model["power_off_command_id"] is None
    assert model["order"][:3] == [5, 4, 0]


def test_allocate_slot_skips_slots_still_on_the_hub() -> None:
    model = wifi_model.normalize_wifi_model({
        "commands": [{"slot": 0, "name": "A"}, {"slot": 2, "name": "B"}],
        # Slot 1 was removed but its delete hasn't synced yet.
        "deployed_slots": [0, 1, 2],
    })
    assert wifi_model.blocked_slots(model) == {1}
    assert wifi_model.allocate_slot(model) == 3
    full = wifi_model.normalize_wifi_model({"commands": [{"slot": s} for s in range(50)]})
    assert wifi_model.allocate_slot(full) is None


def test_model_hash_follows_the_hub_not_the_actions() -> None:
    base = wifi_model.normalize_wifi_model({
        "commands": [
            {"slot": 0, "name": "A", "add_as_favorite": True, "activities": ["102", "101"]},
            {"slot": 1, "name": "B", "action": {"action": "perform-action", "perform_action": "x.y"}},
        ],
    })
    digest = wifi_model.compute_wifi_model_hash(base, device_name="Dev", roku_listen_port=8060)
    other_action = deepcopy(base)
    other_action["commands"][1]["action"] = {"action": "perform-action", "perform_action": "z.z"}
    other_action["commands"][0]["activities"] = ["101", "102"]
    assert wifi_model.compute_wifi_model_hash(other_action, device_name="Dev", roku_listen_port=8060) == digest
    reordered = deepcopy(base)
    reordered["order"] = [1, 0]
    assert wifi_model.compute_wifi_model_hash(reordered, device_name="Dev", roku_listen_port=8060) != digest
    assert wifi_model.compute_wifi_model_hash(base, device_name="Dev", roku_listen_port=0) != digest


# ── upgrade plans on real-shaped 0.7.4 records ──────────────────────


def test_upgrade_plan_http_device_with_a_long_press() -> None:
    store = _store("lights")
    plan = store.plan_device_upgrade("hub-1", _key("lights"))
    kept = [(entry["command_id"], entry["name"], entry["kind"]) for entry in plan.kept]
    assert kept == [
        (1, "Toggle light", "command"),
        (2, "Dim", "command"),
        (3, "Bright", "command"),
        (11, "Toggle light Long Press", "long_press"),
    ]
    removed_ids = [entry["command_id"] for entry in plan.removed]
    # Commands 4-10, and every long record whose long press is off: "Dim"
    # keeps a long-press Action from an earlier setup, which doesn't count.
    assert removed_ids == [4, 5, 6, 7, 8, 9, 10, 12, 13, 14, 15, 16, 17, 18, 19, 20]
    assert {"command_id": 12, "name": "Dim Long Press", "kind": "long_press"} in plan.removed
    assert plan.hub_deletes == removed_ids
    twin = next(c for c in plan.commands if c["slot"] == 10)
    assert twin["button_leg"] == "long"
    assert twin["hard_button"] == "a"
    assert twin["activities"] == ["105", "101", "102", "103", "104"]
    assert twin["action"]["perform_action"] == "select.select_next"
    assert twin["add_as_favorite"] is False
    assert plan.sensor_changes == [{
        "command_id": 11,
        "before_state": "Lights/Toggle light/longpress",
        "after_state": "Lights/Toggle light Long Press/longpress",
        "before_command": "Toggle light",
        "after_command": "Toggle light Long Press",
        "before_press_type": "long",
        "after_press_type": "long",
    }]
    assert plan.long_presses == [{
        "command_id": 11,
        "short_command_id": 1,
        "hard_button": "a",
        "activities": ["105", "101", "102", "103", "104"],
        "name": "Toggle light Long Press",
    }]
    assert plan.repeats_become_hold is True
    preview = plan.as_preview()
    assert preview["command_count"] == 4
    assert json.loads(json.dumps(preview)) == preview


def test_the_users_names_go_to_the_long_press_commands_only() -> None:
    plan = _store("lights").plan_device_upgrade("hub-1", _key("lights"))
    # JSON object keys are text; command 1 is no long press, 12 is removed.
    wifi_model.name_long_presses(plan, {"11": "  Next   Living Room Scene ", "1": "No", "12": "No", "x": "No"})

    names = {c["slot"]: c["name"] for c in plan.commands}
    assert names == {0: "Toggle light", 1: "Dim", 2: "Bright", 10: "Next Living Room Scene"}
    assert {k["command_id"]: k["name"] for k in plan.kept}[11] == "Next Living Room Scene"
    assert plan.long_presses[0]["name"] == "Next Living Room Scene"
    assert plan.sensor_changes[0]["after_state"] == "Lights/Next Living Room Scene/longpress"
    assert plan.sensor_changes[0]["after_command"] == "Next Living Room Scene"
    assert plan.sensor_changes[0]["before_command"] == "Toggle light"

    # The hub holds 30 characters; an empty name keeps the plan's.
    wifi_model.name_long_presses(plan, {"11": "x" * 40})
    assert plan.long_presses[0]["name"] == "x" * 30
    wifi_model.name_long_presses(plan, {"11": "   "})
    wifi_model.name_long_presses(plan, None)
    assert plan.long_presses[0]["name"] == "x" * 30


def test_upgrade_plan_mqtt_favorites_only() -> None:
    store = _store("streaming")
    plan = store.plan_device_upgrade("hub-1", _key("streaming"))
    assert [entry["name"] for entry in plan.kept] == ["Netflix", "Prime Video", "Disney+", "HBO Max", "SkyShowtime"]
    assert len(plan.removed) == 15
    assert plan.sensor_changes == []
    assert plan.long_presses == []
    # MQTT delivers once per press: no hold.
    assert plan.repeats_become_hold is False
    assert plan.transport == "mqtt"


def test_upgrade_plan_pre_slot_count_record() -> None:
    store = _store("old_shape")
    plan = store.plan_device_upgrade("hub-1", _key("old_shape"))
    assert [entry["name"] for entry in plan.kept] == ["Office lights", "Office lights Long Press"]
    assert plan.legacy_slot_count == 10
    assert plan.transport == "http"
    assert plan.sensor_changes[0]["before_state"] == "Test Device/Office lights/longpress"


def test_upgrade_plan_keeps_power_input_and_foreign_references() -> None:
    store = _store("receiver")
    foreign = {
        8: [{"kind": "favorite", "activity_id": "102"}],
        18: [{"kind": "macro", "activity_id": "101"}],
    }
    plan = store.plan_device_upgrade(
        "hub-1", _key("receiver"), hub_order=[6, 1, 5, 4, 999], foreign_refs=foreign
    )
    kept = {entry["command_id"]: entry for entry in plan.kept}
    # Power commands and the input stay even with default names.
    assert {1, 4, 5, 6, 8, 18} == set(kept)
    assert kept[4]["reasons"] == [] and kept[6]["reasons"] == []
    assert kept[8]["reasons"] == [{"kind": "favorite", "activity_id": "102"}]
    assert kept[18]["kind"] == "long_press"
    assert kept[18]["reasons"] == [{"kind": "macro", "activity_id": "101"}]
    assert plan.power_on_command_id == 4
    assert plan.power_off_command_id == 5
    # The hub's order first, then the rest by id.
    assert plan.order == [5, 0, 4, 3, 7, 17]
    assert [entry["command_id"] for entry in plan.kept] == [6, 1, 5, 4, 8, 18]
    # A kept long record whose long press was off reports as a plain
    # command from now on.
    change = next(c for c in plan.sensor_changes if c["command_id"] == 18)
    assert change["after_press_type"] == "short"
    assert change["after_state"] == "Receiver/Command 8 Long Press"
    twin = next(c for c in plan.commands if c["slot"] == 17)
    assert twin["hard_button"] == "" and twin["button_leg"] == "short"


def test_upgrade_plan_for_an_undeployed_device_deletes_nothing() -> None:
    store = _store("fresh")
    plan = store.plan_device_upgrade("hub-1", _key("fresh"))
    assert plan.deployed is False
    assert plan.removed and plan.hub_deletes == []
    payload = _run(store.async_apply_device_upgrade("hub-1", _key("fresh"), plan))
    assert payload["wifi"]["deployed_slots"] == []
    assert [c["name"] for c in payload["wifi_commands"]] == ["Lamp"]


def test_wifi_events_and_upgraded_devices_have_no_device_upgrade() -> None:
    store = _store("haevents", "lights")
    with pytest.raises(ValueError, match="wifi_events_device"):
        store.plan_device_upgrade("hub-1", "haevents")
    with pytest.raises(KeyError):
        store.plan_device_upgrade("hub-1", "missing")
    plan = store.plan_device_upgrade("hub-1", _key("lights"))
    _run(store.async_apply_device_upgrade("hub-1", _key("lights"), plan))
    with pytest.raises(ValueError, match="already_upgraded"):
        store.plan_device_upgrade("hub-1", _key("lights"))


# ── applying the upgrade ────────────────────────────────────────────


def test_apply_writes_the_new_model_and_keeps_the_legacy_fields() -> None:
    store = _store("lights", "haevents")
    before = deepcopy(_raw(store, "lights"))
    plan = store.plan_device_upgrade("hub-1", _key("lights"), hub_order=[3, 1, 2, 11])
    payload = _run(store.async_apply_device_upgrade(
        "hub-1", _key("lights"), plan, deployed_commands_hash="aaaabbbbccccddd", roku_listen_port=8060
    ))
    raw = _raw(store, "lights")
    assert raw["model"] == 2
    # The legacy 10-slot view is the pre-upgrade one.
    for field in ("commands", "slot_count", "power_on_command_id", "power_off_command_id", "device_name"):
        assert raw[field] == before[field]
    # An older version must read the device out of step and take its
    # replace path: no legacy snapshot, no legacy port.
    assert raw["deployed_commands"] == []
    assert raw["deployed_request_port"] is None
    assert raw["deployed_device_id"] == 10
    assert raw["deployed_commands_hash"] == "aaaabbbbccccddd"
    assert raw["wifi"]["deployed_request_port"] == 8060
    # Until the upgrade's sync deletes the removed records, the hub holds the
    # 10-slot layout: every one of its slots stays blocked, and the deployed
    # snapshot is that layout (the sync's ownership rule and edit check).
    assert raw["wifi"]["deployed_slots"] == list(range(20))
    assert raw["wifi"]["deployed"] == {
        "legacy_commands": before["deployed_commands"],
        "legacy_slot_count": 10,
        "single_record": False,
    }
    labels = raw["wifi"]["deployed_labels"]
    assert len(labels) == 20
    assert labels["1"] == "Toggle light" and labels["11"] == "Toggle light Long Press"
    assert raw["wifi"]["legacy_slot_count"] == 10
    assert payload["model"] == 2
    assert payload["upgrade_available"] is False
    assert [c["name"] for c in payload["wifi_commands"]] == ["Bright", "Toggle light", "Dim", "Toggle light Long Press"]
    assert payload["commands_hash"] == wifi_model.compute_wifi_model_hash(
        raw["wifi"], device_name="Lights", roku_listen_port=8060
    )
    assert payload["configured_slot_count"] == 4
    # The record survives the store's normalisation on the next read.
    store._data["hubs"]["hub-1"]["devices"] = deepcopy(store._hub_device_records("hub-1"))
    again = _run(store.async_get_hub_config("hub-1", device_key=_key("lights"), roku_listen_port=8060))
    assert again["wifi_commands"] == payload["wifi_commands"]
    # The Wifi Events record is untouched.
    events = _run(store.async_get_hub_config("hub-1", device_key="haevents"))
    assert events["model"] == 1 and events["upgrade_available"] is False


def test_apply_refuses_a_stale_plan() -> None:
    store = _store("lights")
    plan = store.plan_device_upgrade("hub-1", _key("lights"))
    _raw(store, "lights")["commands"][3]["name"] = "Renamed meanwhile"
    with pytest.raises(ValueError, match="stale_plan"):
        _run(store.async_apply_device_upgrade("hub-1", _key("lights"), plan))
    assert "model" not in _raw(store, "lights")


def test_relink_never_refills_the_legacy_snapshot_of_an_upgraded_device() -> None:
    store = _store("lights")
    plan = store.plan_device_upgrade("hub-1", _key("lights"))
    payload = _run(store.async_apply_device_upgrade("hub-1", _key("lights"), plan, roku_listen_port=8060))
    # A catalog read that re-links the device with the hash it carries.
    _run(store.async_reconcile_deployed_wifi_devices(
        "hub-1", [(_key("lights"), 10, payload["commands_hash"])]
    ))
    assert _raw(store, "lights")["deployed_commands"] == []
    assert store.get_deployed_wifi_commands("hub-1", hub_device_id=10) == []


def test_new_devices_start_legacy_until_the_new_ui_lands() -> None:
    store = _store()
    legacy = _run(store.async_create_hub_device("hub-1", "Old style"))
    assert legacy["model"] == 1 and legacy["upgrade_available"] is True
    new = _run(store.async_create_hub_device("hub-1", "New style", model=wifi_model.WIFI_MODEL))
    assert new["model"] == 2
    assert new["upgrade_available"] is False
    assert new["wifi_commands"] == []
    assert new["wifi"]["legacy_slot_count"] is None


def test_store_minor_version_marks_the_new_model() -> None:
    assert COMMAND_CONFIG_STORE_MINOR_VERSION == 4
