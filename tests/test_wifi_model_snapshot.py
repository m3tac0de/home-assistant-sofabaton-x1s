"""The desired hub state of a one-record-per-command Wifi Device (redesign
plan R3b): records, merged short / long button rows, device-page rows and
the command order, and what the in-place planner makes of them."""

import json
from copy import deepcopy
from dataclasses import replace
from pathlib import Path

from custom_components.sofabaton_x1s import wifi_model
from custom_components.sofabaton_x1s.lib.device_create import encode_command_sort_body
from custom_components.sofabaton_x1s.lib.protocol_const import ButtonName
from custom_components.sofabaton_x1s.lib.wifi_inplace_plan import (
    ManagedWifiSnapshot,
    baseline_snapshot_from_bundle,
    build_wifi_inplace_plan,
    desired_snapshot_from_config,
    desired_snapshot_from_wifi_model,
)
from custom_components.sofabaton_x1s.wifi_deploy import _HARD_BUTTON_TO_CODE

FIXTURES = json.loads(
    (Path(__file__).parent / "fixtures" / "wifi-store-0.7.4-records.json").read_text(encoding="utf-8")
)
RED, GREEN, BLUE = int(ButtonName.RED), int(ButtonName.GREEN), int(ButtonName.BLUE)


def _command(slot, name, **kw):
    return wifi_model.normalize_wifi_command({"slot": slot, "name": name, **kw})


def _model(commands, order=None, **kw):
    return wifi_model.normalize_wifi_model({"commands": commands, "order": order or [], **kw})


def _desired(model, **kw):
    return desired_snapshot_from_wifi_model(
        model, device_id=12, device_name="Lights", brand="m3-lights-x", hard_button_codes=_HARD_BUTTON_TO_CODE, **kw
    )


def test_one_record_per_command_named_as_the_command() -> None:
    snap = _desired(_model([
        _command(0, "Lights on"),
        _command(4, "Scene", hard_button="red", button_leg="long", activities=["101"]),
    ]))
    assert {cid: (s.label, s.press_type) for cid, s in snap.slots.items()} == {
        1: ("Lights on", "short"),
        5: ("Scene", "long"),
    }


def test_short_and_long_press_of_one_button_share_a_row() -> None:
    snap = _desired(_model([
        _command(0, "Lights on", hard_button="red", activities=["101", "102"]),
        _command(1, "Scene", hard_button="red", button_leg="long", activities=["101"]),
        _command(2, "Movie", hard_button="green", button_leg="long", activities=["102"]),
    ]))
    assert snap.activities[101].bindings == ((RED, 1, 2),)
    # 102: RED short only; GREEN long only (command 0 = the empty short press).
    assert snap.activities[102].bindings == ((RED, 1, None), (GREEN, 0, 3))


def test_the_first_command_in_display_order_keeps_a_contested_press() -> None:
    commands = [
        _command(0, "First", hard_button="red", activities=["101"]),
        _command(1, "Second", hard_button="red", activities=["101"]),
    ]
    assert _desired(_model(commands)).activities[101].bindings == ((RED, 1, None),)
    assert _desired(_model(commands, order=[1, 0])).activities[101].bindings == ((RED, 2, None),)


def test_favorites_inputs_and_membership() -> None:
    snap = _desired(_model([
        _command(0, "Fav", add_as_favorite=True, activities=["101"]),
        _command(3, "HDMI 1", input_activity_id="102"),
        _command(5, "HDMI 2", input_activity_id="101"),
    ]))
    assert set(snap.activities) == {101, 102}
    assert dict(snap.activities[101].favorites) == {1: 0}
    assert snap.input_command_ids == (4, 6)
    assert snap.activities[102].input_ordinal == 1
    assert snap.activities[101].input_ordinal == 2


def test_device_page_rows_and_the_x2() -> None:
    model = _model([
        _command(0, "Lights on", hard_button="red", activities=["101"]),
        _command(1, "Scene", hard_button="red", button_leg="long", activities=["101"]),
        _command(2, "Movie", hard_button="green", button_leg="long", activities=["101"]),
        _command(3, "Kitchen", hard_button="blue", activities=["101"]),
        _command(4, "Hall", hard_button="blue", activities=["102"]),  # BLUE short twice: ambiguous
    ])
    assert _desired(model).device_bindings == ((RED, 1, 2), (GREEN, 0, 3))
    # The X2's device page ignores long presses (bench_359).
    assert _desired(model, device_page_long_press=False).device_bindings == ((RED, 1, None),)


def test_power_ids_must_be_commands() -> None:
    snap = _desired(_model([_command(0, "On"), _command(1, "Off")], power_on_command_id=1, power_off_command_id=2))
    assert (snap.power_on_command_id, snap.power_off_command_id) == (1, 2)


# ── the order in the planner ────────────────────────────────────────


def _baseline(snap: ManagedWifiSnapshot, order) -> ManagedWifiSnapshot:
    return replace(snap, command_order=tuple(order))


def test_the_order_is_written_when_it_differs() -> None:
    desired = _desired(_model([_command(0, "A"), _command(1, "B"), _command(2, "C")], order=[2, 0, 1]))
    same = build_wifi_inplace_plan(_baseline(desired, (3, 1, 2)), desired)
    assert same.steps == ()
    moved = build_wifi_inplace_plan(_baseline(desired, (1, 2, 3)), desired)
    assert [(s.kind, s.payload.get("order")) for s in moved.steps] == [("command_sort_rewrite", [3, 1, 2])]


def test_adds_and_deletes_take_one_order_write() -> None:
    desired = _desired(_model([_command(0, "A"), _command(5, "F")], order=[5, 0]))
    base = replace(desired, slots={1: desired.slots[1], 3: replace(desired.slots[1], command_id=3, label="C")},
                   command_order=(1, 3))
    plan = build_wifi_inplace_plan(base, desired)
    kinds = [s.kind for s in plan.steps]
    assert kinds == ["command_add", "command_delete", "command_sort_rewrite"]
    assert plan.steps[-1].payload == {"device_id": 12, "order": [6, 1], "removed_command_ids": [3]}


def test_a_new_device_gets_everything_from_an_empty_baseline() -> None:
    desired = _desired(_model([
        _command(0, "Lights on", hard_button="red", activities=["101"], add_as_favorite=True),
        _command(1, "Scene", hard_button="red", button_leg="long", activities=["101"]),
    ]))
    empty = ManagedWifiSnapshot(device_id=12, device_name="Lights", brand="m3-lights-x", command_order=())
    kinds = [s.kind for s in build_wifi_inplace_plan(empty, desired).steps]
    assert kinds == [
        "command_add", "command_add", "command_sort_rewrite",
        "binding_write",  # device page RED
        "member_replay", "favorite_add", "binding_write",
    ]


# ── an upgraded 0.7.4 device ────────────────────────────────────────


def test_upgrading_lights_only_removes_the_unused_records() -> None:
    """The first sync after the upgrade deletes the records the preview
    listed and leaves every button, favorite and input as deployed: the
    long press of A keeps its row (A, 1, 11)."""

    record = deepcopy(FIXTURES["lights"])
    plan = wifi_model.plan_device_upgrade(record, transport="http")
    upgraded = wifi_model.apply_device_upgrade(record, plan)
    legacy = desired_snapshot_from_config(
        record, device_id=10, device_name="Lights", brand="m3-x", hard_button_codes=_HARD_BUTTON_TO_CODE
    )
    desired = desired_snapshot_from_wifi_model(
        upgraded["wifi"], device_id=10, device_name="Lights", brand="m3-x", hard_button_codes=_HARD_BUTTON_TO_CODE
    )
    a = int(ButtonName.A)
    assert sorted(desired.activities[101].bindings) == sorted(legacy.activities[101].bindings)
    assert (a, 1, 11) in desired.activities[101].bindings
    assert sorted(desired.device_bindings) == sorted(legacy.device_bindings)
    assert {act: dict(r.favorites) for act, r in desired.activities.items()} == {
        act: dict(r.favorites) for act, r in legacy.activities.items()
    }

    steps = build_wifi_inplace_plan(legacy, desired).steps
    deleted = sorted(int(s.payload["command_id"]) for s in steps if s.kind == "command_delete")
    assert deleted == sorted(plan.hub_deletes)
    assert {s.kind for s in steps} == {"command_delete", "command_sort_rewrite"}


def test_the_baseline_reads_the_order_from_key_sort() -> None:
    entry = {
        "device": {"device_id": 12, "name": "Lights", "brand": "m3"},
        "commands": [{"command_id": 1, "command_label": "A"}, {"command_id": 2, "command_label": "B"}],
        # positions: command 2 first, then 1
        "key_sort": {"device_id": 12, "msg_hex": encode_command_sort_body([(2, 1), (1, 2)]).hex()},
    }
    assert baseline_snapshot_from_bundle(entry, []).command_order == (2, 1)
    # No stored order: the hub shows id order.
    entry["key_sort"] = {"device_id": 12, "msg_hex": ""}
    assert baseline_snapshot_from_bundle(entry, []).command_order == (1, 2)
