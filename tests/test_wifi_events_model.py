"""The Wifi Events device on one record per event (redesign plan R3e, 4.6):
the upgrade from the 25-slot record, the events store on the new layout,
its sync, and presses."""

from __future__ import annotations

import asyncio
import json
from copy import deepcopy
from pathlib import Path
from types import SimpleNamespace

import pytest

from custom_components.sofabaton_x1s import wifi_model
from custom_components.sofabaton_x1s.command_config import CommandConfigStore
from custom_components.sofabaton_x1s.lib.protocol_const import ButtonName
from tests.test_wifi_model_deploy import PORT, Rig

FIXTURES = json.loads(
    (Path(__file__).parent / "fixtures" / "wifi-store-0.7.4-records.json").read_text(encoding="utf-8")
)
EVENTS = "haevents"


def _hub_labels(*, two_record: bool) -> dict[int, str]:
    """The records a deployed Wifi Events device holds: the 25 single
    records, plus the long twins 26..50 of the older two-record layout."""

    record = FIXTURES[EVENTS]
    names = [str(s.get("name")) for s in record["commands"]]
    labels = {i + 1: name for i, name in enumerate(names)}
    if two_record:
        labels.update({i + 26: f"{name} Long Press" for i, name in enumerate(names)})
    return labels


@pytest.fixture
def store():
    loop = asyncio.new_event_loop()
    asyncio.set_event_loop(loop)
    s = CommandConfigStore(SimpleNamespace())
    loop.run_until_complete(s.async_load())
    s._data = {"hubs": {"entry-id": {"devices": [deepcopy(FIXTURES[EVENTS])]}}}  # type: ignore[attr-defined]
    s.run = loop.run_until_complete  # type: ignore[attr-defined]
    yield s
    loop.close()


def _raw(store):
    return store._data["hubs"]["entry-id"]["devices"][0]


def _upgrade(store, *, two_record=False):
    plan = store.plan_events_upgrade("entry-id", hub_labels=_hub_labels(two_record=two_record))
    store.run(store.async_apply_device_upgrade("entry-id", EVENTS, plan, roku_listen_port=PORT))
    return plan


# ── the upgrade ─────────────────────────────────────────────────────


def test_the_events_upgrade_keeps_the_events_and_drops_the_placeholders(store) -> None:
    plan = store.plan_events_upgrade("entry-id", hub_labels=_hub_labels(two_record=True))
    preview = plan.as_preview()

    assert preview["kind"] == "events" and preview["capacity"] == 100
    assert [(k["command_id"], k["name"]) for k in preview["kept"]] == [(1, "Movie Night"), (2, "Lights Dim")]
    removed = {e["command_id"]: e["kind"] for e in preview["removed"]}
    assert set(removed) == set(range(3, 51))
    assert removed[3] == "placeholder" and removed[26] == "long_press" and removed[50] == "long_press"
    assert preview["repeats_become_hold"] is True
    assert preview["sensor_changes"] == []


def test_applying_the_events_upgrade(store) -> None:
    _upgrade(store, two_record=True)

    raw = _raw(store)
    wifi = raw["wifi"]
    assert raw["model"] == 2
    assert wifi["capacity"] == 100 and wifi["legacy_slot_count"] == 0
    assert [c["name"] for c in wifi["commands"]] == ["Movie Night", "Lights Dim"]
    # Every record on the hub stays blocked until the upgrade's sync.
    assert wifi["deployed_slots"] == list(range(50))
    assert wifi["deployed"]["single_record"] is True
    # The legacy 25-slot list is kept as the upgrade found it.
    assert raw["commands"] == FIXTURES[EVENTS]["commands"]


# ── the events store on the new layout ──────────────────────────────


def test_list_and_state_on_the_new_layout(store) -> None:
    _upgrade(store)
    events = store.list_wifi_events("entry-id")
    assert [(e["slot_index"], e["name"], e["command_id"], e["deployed"]) for e in events] == [
        (0, "Movie Night", 1, True),
        (1, "Lights Dim", 2, True),
    ]
    state = store.wifi_events_record_state("entry-id", roku_listen_port=PORT)
    assert (state["model"], state["capacity"], state["upgrade_available"]) == (2, 100, False)
    # The legacy record offers the upgrade.
    legacy = CommandConfigStore(SimpleNamespace())
    legacy._data = {"hubs": {"entry-id": {"devices": [deepcopy(FIXTURES[EVENTS])]}}}  # type: ignore[attr-defined]
    assert legacy.wifi_events_record_state("entry-id", roku_listen_port=PORT)["upgrade_available"] is True


def test_events_past_25_and_the_pending_delete_guard(store) -> None:
    _upgrade(store)
    raw = _raw(store)
    # After the upgrade's sync only the two events are on the hub.
    raw["wifi"] = wifi_model.record_deploy(raw["wifi"], raw["wifi"])
    names = [f"E{n}" for n in range(98)]
    slots = [store.run(store.async_allocate_wifi_event("entry-id", name))["slot_index"] for name in names]
    assert slots == list(range(2, 100))
    with pytest.raises(ValueError, match="wifi_events_full"):
        store.run(store.async_allocate_wifi_event("entry-id", "One more"))
    # Deleting an event frees its slot only after the delete synced.
    assert store.run(store.async_reset_wifi_event_slot("entry-id", 40)) is True
    # (the store hands out fresh record objects after each write)
    _raw(store)["wifi"]["deployed_slots"] = list(range(100))
    with pytest.raises(ValueError, match="wifi_events_pending_delete"):
        store.run(store.async_allocate_wifi_event("entry-id", "One more"))
    with pytest.raises(ValueError, match="duplicate_name"):
        store.run(store.async_allocate_wifi_event("entry-id", "E5"))


def test_set_action_and_delete_on_the_new_layout(store) -> None:
    _upgrade(store)
    action = {"action": "perform-action", "perform_action": "light.toggle"}
    assert store.run(store.async_set_wifi_event_action("entry-id", 1, action)) is True
    assert store.list_wifi_events("entry-id")[1]["action"]["perform_action"] == "light.toggle"
    assert store.run(store.async_reset_wifi_event_slot("entry-id", 0)) is True
    assert [e["slot_index"] for e in store.list_wifi_events("entry-id")] == [1]
    assert store.run(store.async_reset_wifi_event_slot("entry-id", 7)) is False


def test_the_device_editor_reconciles_follow_on_the_new_layout(store) -> None:
    _upgrade(store)
    raw = _raw(store)
    raw["wifi"] = wifi_model.record_deploy(raw["wifi"], raw["wifi"])
    in_step = wifi_model.compute_wifi_model_hash(raw["wifi"], device_name="Wifi Events", roku_listen_port=PORT)
    raw["deployed_commands_hash"] = in_step

    expected = store.wifi_events_hash_after_device_sync(
        "entry-id", renames={1: "Film Night"}, removals=[2], roku_listen_port=PORT
    )
    store.run(store.async_reconcile_wifi_events_command_renames("entry-id", {1: "Film Night"}, roku_listen_port=PORT))
    store.run(store.async_reconcile_wifi_events_command_removals("entry-id", [2], roku_listen_port=PORT))

    raw = _raw(store)  # the store hands out fresh record objects after each write
    wifi = raw["wifi"]
    assert [c["name"] for c in wifi["commands"]] == ["Film Night"]
    assert wifi["deployed_labels"] == {"1": "Film Night"}
    assert wifi["deployed_slots"] == [0]
    assert raw["deployed_commands_hash"] == expected
    assert store.wifi_events_record_state("entry-id", roku_listen_port=PORT)["record_needs_sync"] is False


# ── the upgrade's sync ──────────────────────────────────────────────


def _events_device_entry(dev: int) -> dict:
    labels = _hub_labels(two_record=True)
    return {
        "device": {"device_id": dev, "name": "Wifi Events", "brand": "m3-haevents-x"},
        "commands": [{"command_id": cid, "command_label": label} for cid, label in sorted(labels.items())],
        "input_record": {"entries": []},
        "macros": [],
        "button_bindings": [],
    }


def test_the_events_upgrade_sync_retires_long_records_and_placeholders(monkeypatch) -> None:
    rig = Rig(monkeypatch, records=(EVENTS,))
    try:
        rig.device_entries[2] = _events_device_entry(2)
        red = int(ButtonName.RED)
        rig.activity_entries = {
            act: {
                "device": {"device_id": act},
                "referenced_source_device_ids": [2],
                "favorite_slots": [{"button_id": 1, "device_id": 2, "command_id": 5}] if act == 101 else [],
                "button_bindings": [
                    # RED: Movie Night on the short press, its old long record on the long press.
                    {"button_id": red, "device_id": 2, "command_id": 1, "long_press_device_id": 2,
                     "long_press_command_id": 26},
                ] if act == 101 else [],
                "macros": [],
            }
            for act in (101, 102, 103, 104, 105)
        }
        rig.catalog[2] = {"brand": f"m3-haevents-{FIXTURES[EVENTS]['deployed_commands_hash']}", "name": "Wifi Events"}

        result = rig.loop.run_until_complete(rig.hub.async_upgrade_wifi_device(EVENTS, request_port=PORT))

        assert result["upgraded"] is True and result["sync"]["status"] == "success"
        steps = rig.plans[0].steps
        deletes = [int(s.payload["command_id"]) for s in steps if s.kind == "command_delete"]
        assert set(deletes) == set(range(3, 51))  # the favorite on placeholder 5 does not keep it (no D5)
        first_delete = next(i for i, s in enumerate(steps) if s.kind == "command_delete")
        moved = [s for s in steps[:first_delete] if s.kind == "binding_write"]
        assert moved and moved[0].payload["long_press_command_id"] == 1
        assert result["sync"]["kept_records"] == []
        wifi = rig.record(EVENTS)["wifi"]
        assert wifi["deployed_slots"] == [0, 1]
    finally:
        rig.close()


# ── presses ─────────────────────────────────────────────────────────


def test_an_old_long_record_of_an_event_maps_to_its_event() -> None:
    model = wifi_model.normalize_wifi_model({"commands": [{"slot": 0, "name": "Movie Night"}], "legacy_slot_count": 0})
    assert wifi_model.slot_for_http_press(model, 0, "long") == 0
    assert wifi_model.slot_for_http_press(model, 0, "short") == 0


def test_deleting_an_event_on_the_new_layout_leaves_the_record_delete_to_the_sync(monkeypatch) -> None:
    import importlib

    from tests.test_wifi_events_ws import _Conn, _msg, _run, _setup

    integration = importlib.import_module("custom_components.sofabaton_x1s.__init__")
    store, hub = _setup(monkeypatch)
    record = deepcopy(FIXTURES[EVENTS])
    store._data = {"hubs": {"entry-1": {"devices": [record]}}}  # type: ignore[attr-defined]
    plan = store.plan_events_upgrade("entry-1", hub_labels=_hub_labels(two_record=False))
    _run(store.async_apply_device_upgrade("entry-1", EVENTS, plan, roku_listen_port=8060))
    monkeypatch.setattr(
        integration.runtime, "_hub_is_busy", lambda _hass, _hub: False, raising=False
    )

    async def _sync(*, command_payload, request_port, device_key, device_name):
        hub.sync_calls.append({"model": command_payload.get("model")})
        return {"status": "success", "wifi_device_id": 2}

    hub.async_sync_command_config = _sync
    conn = _Conn()
    _run(integration._ws_delete_wifi_event(None, conn, _msg(slot_index=1)))

    assert conn.error is None
    assert hub.sync_calls == [{"model": 2}]
    assert hub.record_delete_calls == []
