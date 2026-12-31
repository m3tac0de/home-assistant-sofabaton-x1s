"""Deploying a one-record-per-command Wifi Device (redesign plan R3c).

A real store holds the anonymized 0.7.4 records; the hub side is faked at
the proxy: reads return prepared device and activity entries, plans are
recorded instead of written.
"""

from __future__ import annotations

import asyncio
import json
from copy import deepcopy
from pathlib import Path
from types import SimpleNamespace

import pytest

import custom_components.sofabaton_x1s.wifi_deploy as wifi_deploy_module
from custom_components.sofabaton_x1s import wifi_model
from custom_components.sofabaton_x1s.command_config import CommandConfigStore
from custom_components.sofabaton_x1s.hub import SofabatonHub
from custom_components.sofabaton_x1s.lib.protocol_const import ButtonName
from custom_components.sofabaton_x1s.lib.wifi_inplace_plan import desired_snapshot_from_config
from custom_components.sofabaton_x1s.wifi_deploy import _HARD_BUTTON_TO_CODE
from tests.hub_fakes import FakeHass

FIXTURES = json.loads(
    (Path(__file__).parent / "fixtures" / "wifi-store-0.7.4-records.json").read_text(encoding="utf-8")
)
PORT = 8060
LIGHTS_KEY = FIXTURES["lights"]["device_key"]
NEW_ID = 13
ACTS = (101, 102, 103, 104, 105)


def _tail(device_id: int, index: int, press: str) -> str:
    return f"/launch/act/{device_id}/{index}/{press}"


def _legacy_entries(record: dict, dev: int) -> tuple[dict, list[dict]]:
    """The live reads of a device deployed from a 10-slot record: its 20
    records and the favorites and buttons of every activity."""

    legacy = desired_snapshot_from_config(
        record, device_id=dev, device_name="Lights", brand="b", hard_button_codes=_HARD_BUTTON_TO_CODE
    )
    device_entry = {
        "device": {"device_id": dev, "name": "Lights", "brand": f"m3-{LIGHTS_KEY}-x", "idle_behavior": 4},
        "commands": [{"command_id": cid, "command_label": s.label} for cid, s in sorted(legacy.slots.items())],
        "input_record": {"entries": []},
        "macros": [],
        "button_bindings": [
            {"button_id": b, "command_id": c, "long_press_command_id": lp} for b, c, lp in legacy.device_bindings
        ],
    }
    activities = []
    for act_id in ACTS:
        refs = legacy.activities.get(act_id)
        activities.append({
            "device": {"device_id": act_id},
            "referenced_source_device_ids": [dev, 99],
            "favorite_slots": [
                {"button_id": n + 1, "device_id": dev, "command_id": cid}
                for n, cid in enumerate(sorted(refs.favorites if refs else {}))
            ],
            "button_bindings": [
                {"button_id": b, "device_id": dev, "command_id": c,
                 "long_press_device_id": dev if lp else None, "long_press_command_id": lp}
                for b, c, lp in (refs.bindings if refs else ())
            ],
            "macros": [],
        })
    return device_entry, activities


class Rig:
    def __init__(self, monkeypatch, *, version="X1S", records=("lights",)):
        self.loop = asyncio.new_event_loop()
        asyncio.set_event_loop(self.loop)
        self.store = CommandConfigStore(SimpleNamespace())
        self.loop.run_until_complete(self.store.async_load())
        self.store._data = {"hubs": {"entry-id": {"devices": [deepcopy(FIXTURES[n]) for n in records]}}}  # type: ignore[attr-defined]
        hass = FakeHass(self.loop)
        hub = SofabatonHub(hass, "entry-id", "hub-name", "127.0.0.1", 1234, {}, 9999, 10000, True, False)
        hub.version = version
        hub.roku_server_enabled = True
        hub.activities = {act: {"name": f"A{act}"} for act in ACTS}
        self.hub = hub
        self.catalog: dict[int, dict] = {}
        self.device_entries: dict[int, dict] = {}
        self.activity_entries: dict[int, dict] = {}
        self.plans: list = []
        self.calls: list[str] = []
        self.probes: list = []
        monkeypatch.setattr(wifi_deploy_module, "async_get_command_config_store", self._ret(self.store))
        monkeypatch.setattr(hub, "_async_refresh_devices_snapshot", self._catalog)
        monkeypatch.setattr(hub._proxy, "can_issue_commands", lambda: False)
        monkeypatch.setattr(hub._proxy, "backup_device", lambda dev, **_k: deepcopy(self.device_entries.get(int(dev))))
        monkeypatch.setattr(
            hub._proxy, "backup_activity", lambda act, **_k: deepcopy(self.activity_entries.get(int(act), {}))
        )
        monkeypatch.setattr(hub._proxy, "_refresh_catalog", lambda *_a, **_k: None)
        monkeypatch.setattr(hub._proxy, "activities_referencing_device", lambda dev: [])
        monkeypatch.setattr(hub._proxy, "_build_launch_action_path", lambda **k: _tail(
            k["device_id"], k["command_index"], k["press_type"]))
        monkeypatch.setattr(hub._proxy, "run_wifi_inplace_plan", self._run_plan)
        for name in ("async_fetch_device_commands", "_async_fetch_activity_commands", "async_request_favorites_order",
                     "_async_warm_devices_snapshot", "_async_persist_cache_if_enabled", "async_update_wifi_mqtt_ingress"):
            monkeypatch.setattr(hub, name, self._ret(None))
        monkeypatch.setattr(hub, "_async_repair_x1_quick_access", self._ret(False))
        monkeypatch.setattr(hub, "async_sync_remotes_after_write", self._ret(True))
        monkeypatch.setattr(hub, "async_create_wifi_device", self._create)
        monkeypatch.setattr(hub, "async_delete_device", self._delete)
        monkeypatch.setattr(hub, "async_fetch_blob", self._blob)
        monkeypatch.setattr(hub, "async_probe_wifi_delivery", self._probe)

    @staticmethod
    def _ret(value):
        async def _inner(*_a, **_k):
            return value
        return _inner

    async def _catalog(self, *_a, **_k):
        return dict(self.catalog)

    def _run_plan(self, plan, progress_callback=None):
        self.plans.append(plan)
        self.calls.append("plan")
        return {"status": "success", "completed_steps": len(plan.steps), "item_synced": ()}

    async def _create(self, **kwargs):
        self.calls.append("create")
        self.created = kwargs
        self.catalog[NEW_ID] = {"brand": kwargs["brand_name"], "name": kwargs["device_name"]}
        self.device_entries[NEW_ID] = {
            "device": {"device_id": NEW_ID, "name": kwargs["device_name"], "brand": kwargs["brand_name"]},
            "commands": [
                {"command_id": n + 1, "command_label": c["display_name"]} for n, c in enumerate(kwargs["commands"])
            ],
            "input_record": {"entries": []},
            "macros": [],
            "button_bindings": [],
        }
        return {"device_id": NEW_ID, "status": "success"}

    async def _delete(self, dev, *_a, **_k):
        self.calls.append(f"delete:{dev}")
        return {"status": "success", "impacted_activities": []}

    async def _blob(self, dev, cid):
        # Records created with command_index = slot call back /<slot>/short.
        return {"commands": [{"command_id": cid, "decoded": {"fields": {"path": "http://h:8060" + _tail(dev, cid - 1, "short")}}}]}

    async def _probe(self, **kwargs):
        self.probes.append(kwargs.get("probe"))
        return {"status": "delivered"}

    def upgrade(self, name="lights"):
        key = FIXTURES[name]["device_key"]
        plan = self.store.plan_device_upgrade("entry-id", key)
        self.loop.run_until_complete(self.store.async_apply_device_upgrade("entry-id", key, plan))
        return plan

    def payload(self, key=LIGHTS_KEY):
        return self.loop.run_until_complete(
            self.store.async_get_hub_config("entry-id", device_key=key, roku_listen_port=PORT)
        )

    def sync(self, key=LIGHTS_KEY):
        payload = self.payload(key)
        return self.loop.run_until_complete(self.hub.async_sync_command_config(
            command_payload=payload, request_port=PORT, device_key=key, device_name=payload["device_name"]
        ))

    def record(self, key=LIGHTS_KEY):
        return next(d for d in self.store._data["hubs"]["entry-id"]["devices"] if d["device_key"] == key)  # type: ignore[attr-defined]

    def set_model(self, commands, key=LIGHTS_KEY, **kw):
        raw = self.record(key)
        raw["model"] = 2
        raw["wifi"] = wifi_model.normalize_wifi_model({**raw.get("wifi", {}), "commands": commands, **kw})

    def close(self):
        self.loop.close()


@pytest.fixture
def rig(monkeypatch):
    r = Rig(monkeypatch)
    yield r
    r.close()


def _kinds(plan):
    return [s.kind for s in plan.steps]


def test_the_upgrade_sync_only_removes_the_unused_records(rig) -> None:
    record = deepcopy(FIXTURES["lights"])
    device_entry, activities = _legacy_entries(record, 10)
    rig.device_entries[10] = device_entry
    rig.activity_entries = {e["device"]["device_id"]: e for e in activities}
    rig.catalog[10] = {"brand": f"m3-{LIGHTS_KEY}-{record['deployed_commands_hash']}", "name": "Lights"}
    plan = rig.upgrade()

    result = rig.sync()

    assert result["status"] == "success" and result["inplace"] is True
    assert "create" not in rig.calls and not any(c.startswith("delete:") for c in rig.calls)
    steps = rig.plans[0].steps
    deleted = sorted(int(s.payload["command_id"]) for s in steps if s.kind == "command_delete")
    assert deleted == sorted(plan.hub_deletes)
    assert {s.kind for s in steps} <= {"command_delete", "command_sort_rewrite", "wifi_head_commit"}
    wifi = rig.record()["wifi"]
    assert wifi["deployed_slots"] == [0, 1, 2, 10]
    assert wifi["deployed"]["commands"] == wifi["commands"]
    assert wifi["deployed_request_port"] == PORT
    assert rig.record()["deployed_commands_hash"] == result["commands_hash"]
    assert rig.probes == [(1, {(0, "short")})]
    assert result["kept_records"] == []


def test_a_record_the_app_points_at_is_kept(rig) -> None:
    record = deepcopy(FIXTURES["lights"])
    device_entry, activities = _legacy_entries(record, 10)
    # A favorite added in the Sofabaton app on unused record 4.
    activities[0]["favorite_slots"].append({"button_id": 9, "device_id": 10, "command_id": 4})
    rig.device_entries[10] = device_entry
    rig.activity_entries = {e["device"]["device_id"]: e for e in activities}
    rig.catalog[10] = {"brand": f"m3-{LIGHTS_KEY}-{record['deployed_commands_hash']}", "name": "Lights"}
    rig.upgrade()

    result = rig.sync()

    deleted = {int(s.payload["command_id"]) for s in rig.plans[0].steps if s.kind == "command_delete"}
    assert 4 not in deleted
    assert result["kept_records"] == [
        {"command_id": 4, "name": "Command 4", "reasons": [{"kind": "favorite", "activity_id": 101}]}
    ]
    wifi = rig.record()["wifi"]
    assert wifi["deployed_labels"]["4"] == "Command 4"
    assert 3 in wifi["deployed_slots"]  # slot 3 stays blocked


def test_records_edited_in_the_app_rebuild_the_device(rig) -> None:
    record = deepcopy(FIXTURES["lights"])
    device_entry, activities = _legacy_entries(record, 10)
    device_entry["commands"][1]["command_label"] = "Renamed in the app"
    rig.device_entries[10] = device_entry
    rig.activity_entries = {e["device"]["device_id"]: e for e in activities}
    rig.catalog[10] = {"brand": f"m3-{LIGHTS_KEY}-{record['deployed_commands_hash']}", "name": "Lights"}
    rig.upgrade()

    result = rig.sync()

    assert result["wifi_device_id"] == NEW_ID
    assert rig.calls.index("create") < rig.calls.index("delete:10")
    # Created with the leading run of records (slots 0, 1, 2), the rest added.
    assert [c["command_index"] for c in rig.created["commands"]] == [0, 1, 2]
    added = [s for s in rig.plans[0].steps if s.kind == "command_add"]
    assert [int(s.payload["command_id"]) for s in added] == [11]
    assert added[0].payload["restore_data"]["decoded"]["fields"]["path"].endswith(_tail(NEW_ID, 10, "short"))
    # The new device joins every activity the old one was in.
    joined = {int(s.payload["activity_id"]) for p in rig.plans for s in p.steps if s.kind == "member_replay"}
    assert joined == set(ACTS)
    assert rig.record()["deployed_device_id"] == NEW_ID


def test_a_first_deploy_without_slot_zero_uses_a_placeholder(rig) -> None:
    rig.set_model([
        {"slot": 2, "name": "Lights on", "hard_button": "red", "activities": ["101"]},
        {"slot": 5, "name": "Scene", "hard_button": "red", "button_leg": "long", "activities": ["101"]},
    ], order=[5, 2])
    raw = rig.record()
    raw.update(deployed_device_id=None, deployed_commands_hash="", deployed_transport=None)

    result = rig.sync()

    assert result["wifi_device_id"] == NEW_ID
    assert [c["display_name"] for c in rig.created["commands"]] == ["Command 1"]
    first = rig.plans[0]
    assert _kinds(first)[:4] == ["command_add", "command_add", "command_delete", "command_sort_rewrite"]
    assert first.steps[3].payload == {"device_id": NEW_ID, "order": [6, 3], "removed_command_ids": [1]}
    # Activity buttons go last: the long press alone writes command 0.
    rows = [s.payload for p in rig.plans[1:] for s in p.steps if s.kind == "binding_write"]
    assert rows == [{
        "activity_id": 101, "device_id": NEW_ID, "button_id": int(ButtonName.RED),
        "command_id": 3, "long_press_device_id": NEW_ID, "long_press_command_id": 6,
    }]
    assert rig.probes == [(3, {(2, "short")})]


def test_no_commands_removes_the_device(rig) -> None:
    rig.set_model([])
    rig.catalog[10] = {"brand": f"m3-{LIGHTS_KEY}-x", "name": "Lights"}

    result = rig.sync()

    assert result["wifi_device_id"] is None
    assert "delete:10" in rig.calls
    raw = rig.record()
    assert raw["deployed_device_id"] is None and raw["wifi"]["deployed"] is None


def test_the_x2_device_page_gets_no_long_press(monkeypatch) -> None:
    rig = Rig(monkeypatch, version="X2")
    try:
        rig.set_model([
            {"slot": 0, "name": "Lights on", "hard_button": "red", "activities": ["101"]},
            {"slot": 1, "name": "Scene", "hard_button": "red", "button_leg": "long", "activities": ["101"]},
        ])
        rig.record().update(deployed_device_id=None, deployed_commands_hash="", deployed_transport=None)
        rig.sync()
        page = [s.payload for s in rig.plans[0].steps if s.kind == "binding_write" and s.payload["activity_id"] == NEW_ID]
        assert page == [{
            "activity_id": NEW_ID, "device_id": NEW_ID, "button_id": int(ButtonName.RED),
            "command_id": 1, "long_press_device_id": None, "long_press_command_id": None,
        }]
    finally:
        rig.close()


def test_the_probe_claims_the_record_it_named(rig) -> None:
    hub = rig.hub
    future = rig.loop.create_future()
    hub._wifi_probes = {13: future}
    hub._wifi_probe_expect = {13: {(2, "short")}}
    assert hub._claim_wifi_probe(13, 0, "short", transport="http", source_ip="") is False
    assert hub._claim_wifi_probe(13, 2, "short", transport="http", source_ip="") is True
    assert future.done()


def test_probe_target_prefers_a_record_with_a_short_callback() -> None:
    model = wifi_model.normalize_wifi_model({
        "commands": [{"slot": 10, "name": "Long"}, {"slot": 12, "name": "X"}],
        "legacy_slot_count": 10,
        "deployed_labels": {"11": "Long", "13": "X"},
    })
    # Both records sit above the old 10-slot range: the first may be a kept
    # long-press twin that calls back /0/long.
    assert wifi_model.probe_target(model) == (11, {(10, "short"), (0, "long")})
    model["deployed_labels"]["2"] = "Two"
    assert wifi_model.probe_target(model) == (2, {(1, "short")})


# ── the upgrade over WS (R3d) ───────────────────────────────────────


def _deployed_lights(rig, *, app_favorite_on=None):
    record = deepcopy(FIXTURES["lights"])
    device_entry, activities = _legacy_entries(record, 10)
    if app_favorite_on is not None:
        activities[0]["favorite_slots"].append({"button_id": 9, "device_id": 10, "command_id": app_favorite_on})
    rig.device_entries[10] = device_entry
    rig.activity_entries = {e["device"]["device_id"]: e for e in activities}
    rig.catalog[10] = {"brand": f"m3-{LIGHTS_KEY}-{record['deployed_commands_hash']}", "name": "Lights"}
    return record


def test_the_preview_reads_the_hub_for_kept_records(rig) -> None:
    _deployed_lights(rig, app_favorite_on=5)

    preview = rig.loop.run_until_complete(rig.hub.async_plan_wifi_upgrade(LIGHTS_KEY))

    assert preview["deployed"] is True
    removed = {entry["command_id"] for entry in preview["removed"]}
    assert 5 not in removed and 4 in removed
    kept = {entry["command_id"]: entry["reasons"] for entry in preview["kept"]}
    assert kept[5] == [{"kind": "favorite", "activity_id": 101}]
    assert rig.record().get("model") != 2  # a preview writes nothing


def test_upgrade_of_a_cleared_deployed_device_shows_zero_then_removes_it(rig) -> None:
    _deployed_lights(rig)
    run = rig.loop.run_until_complete
    run(rig.store.async_set_hub_commands("entry-id", [], device_key=LIGHTS_KEY))
    preview = run(rig.hub.async_plan_wifi_upgrade(LIGHTS_KEY))
    assert preview["deployed"] and preview["command_count"] == 0
    assert len(preview["removed"]) == 20
    assert "delete:10" not in rig.calls
    result = run(rig.hub.async_upgrade_wifi_device(
        LIGHTS_KEY, request_port=PORT, source_fingerprint=preview["source_fingerprint"]
    ))
    assert result["sync"]["status"] == "success"
    assert "delete:10" in rig.calls
    assert rig.record()["deployed_device_id"] is None


def test_outside_reference_disappearing_cannot_silently_change_upgrade_to_deletion(rig) -> None:
    _deployed_lights(rig, app_favorite_on=5)
    run = rig.loop.run_until_complete
    run(rig.store.async_set_hub_commands("entry-id", [], device_key=LIGHTS_KEY))
    preview = run(rig.hub.async_plan_wifi_upgrade(LIGHTS_KEY))
    assert preview["command_count"] == 1
    _deployed_lights(rig)
    with pytest.raises(wifi_deploy_module.WifiSyncError) as err:
        run(rig.hub.async_upgrade_wifi_device(
            LIGHTS_KEY, request_port=PORT, source_fingerprint=preview["source_fingerprint"]
        ))
    assert err.value.code == "upgrade_changed"
    assert "delete:10" not in rig.calls
    assert rig.record().get("model") != 2


def test_the_upgrade_applies_and_syncs(rig) -> None:
    _deployed_lights(rig)
    preview = rig.loop.run_until_complete(rig.hub.async_plan_wifi_upgrade(LIGHTS_KEY))

    result = rig.loop.run_until_complete(rig.hub.async_upgrade_wifi_device(
        LIGHTS_KEY, request_port=PORT, source_fingerprint=preview["source_fingerprint"]
    ))

    assert result["upgraded"] is True and result["sync"]["status"] == "success"
    assert rig.record()["model"] == 2
    deleted = sorted(int(s.payload["command_id"]) for s in rig.plans[0].steps if s.kind == "command_delete")
    assert deleted == sorted(e["command_id"] for e in preview["removed"])
    assert rig.record()["wifi"]["deployed_slots"] == [0, 1, 2, 10]


def test_the_upgrades_sync_writes_the_name_of_a_long_press(rig) -> None:
    _deployed_lights(rig)

    result = rig.loop.run_until_complete(rig.hub.async_upgrade_wifi_device(
        LIGHTS_KEY, request_port=PORT, names={"11": "Next Living Room Scene"}
    ))

    assert result["sync"]["status"] == "success"
    renames = [s.payload for s in rig.plans[0].steps if s.kind == "command_rename"]
    assert [(r["command_id"], r["name"]) for r in renames] == [(11, "Next Living Room Scene")]
    wifi = rig.record()["wifi"]
    assert next(c["name"] for c in wifi["commands"] if c["slot"] == 10) == "Next Living Room Scene"
    assert wifi["deployed_labels"]["11"] == "Next Living Room Scene"


def test_a_changed_device_refuses_the_old_preview(rig) -> None:
    _deployed_lights(rig)
    preview = rig.loop.run_until_complete(rig.hub.async_plan_wifi_upgrade(LIGHTS_KEY))
    rig.record()["commands"][3]["name"] = "Edited after the preview"

    with pytest.raises(wifi_deploy_module.WifiSyncError) as err:
        rig.loop.run_until_complete(rig.hub.async_upgrade_wifi_device(
            LIGHTS_KEY, request_port=PORT, source_fingerprint=preview["source_fingerprint"]
        ))
    assert err.value.code == "upgrade_changed"
    assert rig.record().get("model") != 2


def test_the_upgrade_stands_when_its_sync_stops(rig, monkeypatch) -> None:
    _deployed_lights(rig)
    monkeypatch.setattr(rig.hub._proxy, "run_wifi_inplace_plan", lambda plan, progress_callback=None: {
        "status": "failed", "message": "refused"})

    result = rig.loop.run_until_complete(rig.hub.async_upgrade_wifi_device(LIGHTS_KEY, request_port=PORT))

    assert result["upgraded"] is True
    assert result["sync"] == {
        "status": "failed", "error_code": "inplace_failed",
        "message": wifi_deploy_module.WIFI_SYNC_FAILURE_MESSAGES["inplace_failed"],
    }
    raw = rig.record()
    assert raw["model"] == 2
    # The hub still holds the old layout: its slots stay blocked, the next Sync finishes.
    assert raw["wifi"]["deployed_slots"] == list(range(20))


def _statuses(rig, monkeypatch) -> list[tuple[str, str | None]]:
    """Each status the control panel can see from here on, in order."""

    seen: list[tuple[str, str | None]] = []

    def _look(*_a):
        progress = rig.hub.get_command_sync_progress(LIGHTS_KEY)
        entry = (progress["status"], progress.get("phase"))
        if not seen or seen[-1] != entry:
            seen.append(entry)

    monkeypatch.setattr(wifi_deploy_module, "async_dispatcher_send", _look)
    return seen


def test_the_upgrade_reads_as_running_from_its_first_hub_read(rig, monkeypatch) -> None:
    _deployed_lights(rig)
    preview = rig.loop.run_until_complete(rig.hub.async_plan_wifi_upgrade(LIGHTS_KEY))
    # The preview is no run: the page behind its dialog stays as it is.
    assert rig.hub.get_command_sync_progress(LIGHTS_KEY)["status"] == "idle"

    read = rig.hub._proxy.backup_device
    during: list[tuple[str, str | None]] = []

    def _read(dev, **kwargs):
        progress = rig.hub.get_command_sync_progress(LIGHTS_KEY)
        during.append((progress["status"], progress.get("phase")))
        return read(dev, **kwargs)

    monkeypatch.setattr(rig.hub._proxy, "backup_device", _read)
    seen = _statuses(rig, monkeypatch)
    rig.loop.run_until_complete(rig.hub.async_upgrade_wifi_device(
        LIGHTS_KEY, request_port=PORT, source_fingerprint=preview["source_fingerprint"]
    ))

    assert during[0] == ("running", "reading_device")
    assert seen[0] == ("running", "reading_device")
    # Never back to idle between the plan and its sync.
    assert list(dict.fromkeys(status for status, _phase in seen)) == ["running", "success"]
    assert ("success", "updated_in_place") in seen


def test_a_refused_upgrade_reads_as_idle_not_as_the_run_before_it(rig, monkeypatch) -> None:
    _deployed_lights(rig)
    preview = rig.loop.run_until_complete(rig.hub.async_plan_wifi_upgrade(LIGHTS_KEY))
    rig.record()["commands"][3]["name"] = "Edited after the preview"
    rig.hub._set_command_sync_progress(device_key=LIGHTS_KEY, status="success", phase="complete")
    seen = _statuses(rig, monkeypatch)

    with pytest.raises(wifi_deploy_module.WifiSyncError):
        rig.loop.run_until_complete(rig.hub.async_upgrade_wifi_device(
            LIGHTS_KEY, request_port=PORT, source_fingerprint=preview["source_fingerprint"]
        ))

    # Open control panels announce a run that ends in "success" as a deploy.
    assert seen == [("running", "reading_device"), ("idle", None)]


def test_an_upgrade_whose_sync_never_starts_does_not_stay_running(rig, monkeypatch) -> None:
    _deployed_lights(rig)

    async def _refuse(**_kwargs):
        raise wifi_deploy_module.WifiSyncError("sync_in_progress", "sync_in_progress")

    monkeypatch.setattr(rig.hub, "async_sync_command_config", _refuse)
    result = rig.loop.run_until_complete(rig.hub.async_upgrade_wifi_device(LIGHTS_KEY, request_port=PORT))

    assert result["upgraded"] is True and result["sync"]["status"] == "failed"
    assert rig.hub.get_command_sync_progress(LIGHTS_KEY)["status"] == "idle"


def test_an_undeployed_device_upgrades_without_the_hub(monkeypatch) -> None:
    rig = Rig(monkeypatch, records=("fresh",))
    try:
        key = FIXTURES["fresh"]["device_key"]
        result = rig.loop.run_until_complete(rig.hub.async_upgrade_wifi_device(key, request_port=PORT))
        assert result["upgraded"] is True and result["sync"] is None
        assert rig.calls == [] and rig.record(key)["model"] == 2
    finally:
        rig.close()


def test_the_ws_commands_answer_with_the_preview_and_the_result(monkeypatch) -> None:
    import importlib

    from tests.test_wifi_events_ws import _Conn, _msg

    integration = importlib.import_module("custom_components.sofabaton_x1s.__init__")
    runtime_module = importlib.import_module("custom_components.sofabaton_x1s.runtime")

    class _Hub:
        entry_id = "entry-id"

        async def async_plan_wifi_upgrade(self, device_key):
            if device_key == "missing":
                raise KeyError(device_key)
            return {"device_key": device_key, "removed": []}

        async def async_upgrade_wifi_device(self, device_key, *, request_port, source_fingerprint=None, names=None):
            if source_fingerprint == "old":
                raise wifi_deploy_module.WifiSyncError("upgrade_changed", "changed")
            return {"upgraded": True, "port": request_port, "names": names}

    hub = _Hub()

    async def _resolve(_hass, _data):
        return hub

    monkeypatch.setattr(runtime_module, "_async_resolve_hub_from_data", _resolve)
    monkeypatch.setattr(runtime_module, "_resolve_roku_listen_port", lambda _hass, _entry: PORT)
    monkeypatch.setattr(runtime_module, "_hub_is_busy", lambda _hass, _hub: False)

    def _call(handler, **kw):
        conn = _Conn()
        asyncio.new_event_loop().run_until_complete(handler(None, conn, _msg(**kw)))
        return conn

    conn = _call(integration._ws_plan_command_device_upgrade, device_key="abc")
    assert conn.result[1] == {"device_key": "abc", "removed": []}
    assert _call(integration._ws_plan_command_device_upgrade, device_key="missing").error[1] == "not_found"
    conn = _call(integration._ws_upgrade_command_device, device_key="abc")
    assert conn.result[1] == {"upgraded": True, "port": PORT, "names": None}
    conn = _call(integration._ws_upgrade_command_device, device_key="abc", names={"11": "Next scene"})
    assert conn.result[1]["names"] == {"11": "Next scene"}
    err = _call(integration._ws_upgrade_command_device, device_key="abc", source_fingerprint="old").error
    assert err[1] == "upgrade_changed"


# ── Inputs belong to the activity editor ────────────────────────────


def _on_hub(rig, *, inputs=(), selected=None, commands=None, stored_input=""):
    """A deployed two-command device on the hub. ``inputs`` is its live input
    list; ``selected`` maps an activity to the position it selects there."""

    commands = commands or [
        {"slot": 0, "name": "Lights on", "add_as_favorite": True, "activities": ["101"],
         "input_activity_id": stored_input},
        {"slot": 1, "name": "HDMI 1"},
    ]
    rig.set_model(commands, order=[c["slot"] for c in commands])
    raw = rig.record()
    wifi = raw["wifi"]
    wifi.update(
        deployed={k: deepcopy(wifi[k]) for k in ("commands", "order", "power_on_command_id", "power_off_command_id")},
        deployed_slots=[c["slot"] for c in commands],
        deployed_labels={str(c["slot"] + 1): c["name"] for c in commands},
        deployed_request_port=PORT,
    )
    raw.update(deployed_device_id=10, deployed_commands_hash="old", deployed_transport="http")
    rig.catalog[10] = {"brand": f"m3-{LIGHTS_KEY}-old", "name": raw["device_name"]}
    rig.device_entries[10] = {
        "device": {"device_id": 10, "name": raw["device_name"], "brand": f"m3-{LIGHTS_KEY}-old", "idle_behavior": 4},
        "commands": [{"command_id": c["slot"] + 1, "command_label": c["name"]} for c in commands],
        "input_record": {"entries": [{"command_id": cid, "input_index": n} for n, cid in enumerate(inputs)]},
        "macros": [],
        "button_bindings": [],
    }
    selected = selected or {}
    for act in ACTS:
        member = act == 101 or act in selected
        rig.activity_entries[act] = {
            "device": {"device_id": act},
            "referenced_source_device_ids": [10, 99] if member else [99],
            "favorite_slots": [{"button_id": 1, "device_id": 10, "command_id": 1}] if act == 101 else [],
            "button_bindings": [],
            "macros": [{"button_id": 0xC6, "steps": [
                {"device_id": 10, "command_id": 0xC5, "duration": selected.get(act, 0)}
            ]}] if member else [],
        }


INPUT_KINDS = {"wifi_input_config", "member_replay", "membership_remove"}


def test_an_input_set_in_the_activity_editor_survives_a_sync(rig) -> None:
    _on_hub(rig, inputs=(2,), selected={102: 1})
    rig.record()["wifi"]["commands"].append(wifi_model.normalize_wifi_model(
        {"commands": [{"slot": 2, "name": "New one"}]})["commands"][0])

    result = rig.sync()

    assert result["inplace"] is True
    assert "command_add" in _kinds(rig.plans[0])
    assert not INPUT_KINDS & set(_kinds(rig.plans[0]))


def test_an_input_from_before_0_7_5_stays_on_the_hub(rig) -> None:
    """The input a command still names in the store is not written, not
    cleaned up, and does not make the device ask for a sync."""

    _on_hub(rig, inputs=(1,), selected={103: 1}, stored_input="103")
    before = wifi_model.compute_wifi_model_hash(rig.record()["wifi"], device_name="Lights", roku_listen_port=PORT)

    result = rig.sync()

    assert result["inplace"] is True
    assert not INPUT_KINDS & set(_kinds(rig.plans[0]))
    wifi = rig.record()["wifi"]
    assert wifi["commands"][0]["input_activity_id"] == "103"
    assert wifi_model.compute_wifi_model_hash(wifi, device_name="Lights", roku_listen_port=PORT) == before


def test_a_stored_input_is_not_written_again(rig) -> None:
    """Cleared or never set on the hub: the activity editor's word stands."""

    _on_hub(rig, stored_input="103")

    rig.sync()

    assert not INPUT_KINDS & set(_kinds(rig.plans[0]))


def test_a_removed_command_an_activity_selects_as_input_is_kept(rig) -> None:
    _on_hub(rig, inputs=(2,), selected={102: 1})
    rig.record()["wifi"]["commands"].pop()
    rig.record()["wifi"]["order"] = [0]

    result = rig.sync()

    assert "command_delete" not in _kinds(rig.plans[0])
    assert result["kept_records"] == [
        {"command_id": 2, "name": "HDMI 1", "reasons": [{"kind": "input", "activity_id": 102}]}
    ]


def test_a_listed_input_no_activity_selects_goes_without_moving_the_others(rig) -> None:
    _on_hub(
        rig,
        inputs=(2, 3),
        selected={102: 2},
        commands=[
            {"slot": 0, "name": "Lights on", "add_as_favorite": True, "activities": ["101"]},
            {"slot": 1, "name": "HDMI 1"},
            {"slot": 2, "name": "HDMI 2"},
        ],
    )
    wifi = rig.record()["wifi"]
    wifi["commands"] = [c for c in wifi["commands"] if c["slot"] != 1]
    wifi["order"] = [0, 2]

    result = rig.sync()

    assert [s.payload["command_id"] for s in rig.plans[0].steps if s.kind == "command_delete"] == [2]
    assert not INPUT_KINDS & set(_kinds(rig.plans[0]))
    assert result["kept_records"] == []


def test_a_rebuild_brings_the_inputs(rig) -> None:
    _on_hub(rig, inputs=(1, 2), selected={102: 2})
    rig.device_entries[10]["commands"][0]["command_label"] = "Renamed in the app"

    result = rig.sync()

    assert result["wifi_device_id"] == NEW_ID
    steps = [s for p in rig.plans for s in p.steps]
    assert [s.payload["input_command_ids"] for s in steps if s.kind == "wifi_input_config"] == [[1, 2]]
    joined = {s.payload["activity_id"]: s.payload["input_cmd_id"] for s in steps if s.kind == "member_replay"}
    assert joined == {101: None, 102: 2}


# A button's row on the hub holds a short and a long press, each with its own
# device: the config takes one, the other may be another device's (bench_372).

SPEAKER = 40
VOL_UP, VOL_DOWN = ButtonName.VOL_UP, ButtonName.VOL_DOWN


def _row(button, short=None, long=None) -> dict:
    return {
        "button_id": button,
        "device_id": short[0] if short else 0,
        "command_id": short[1] if short else 0,
        "long_press_device_id": long[0] if long else 0,
        "long_press_command_id": long[1] if long else 0,
    }


def _button_writes(plan, act_id=101) -> dict:
    """button -> (short, long) as written; a cleared button is None."""

    out = {}
    for step in plan.steps:
        p = step.payload
        if p.get("activity_id") != act_id:
            continue
        if step.kind == "binding_delete":
            out[p["button_id"]] = None
        elif step.kind == "binding_write":
            out[p["button_id"]] = (
                (p["device_id"], p["command_id"]) if p["command_id"] else None,
                (p["long_press_device_id"], p["long_press_command_id"]) if p["long_press_command_id"] else None,
            )
    return out


def _bound(rig, commands, rows) -> None:
    """A deployed Wifi Device 10 with *commands*, activity 101 with *rows*."""

    _on_hub(rig, commands=commands)
    rig.activity_entries[101]["button_bindings"] = rows
    if 10 not in rig.activity_entries[101]["referenced_source_device_ids"]:
        rig.activity_entries[101]["referenced_source_device_ids"].append(10)


LONG_UP = {"slot": 0, "name": "Scene", "hard_button": "volup", "button_leg": "long", "activities": ["101"]}
SHORT_DOWN = {"slot": 1, "name": "Dim", "hard_button": "voldn", "button_leg": "short", "activities": ["101"]}
PLAIN = [{"slot": 0, "name": "Scene"}, {"slot": 1, "name": "Dim"}]
SPEAKER_ROWS = [_row(VOL_UP, (SPEAKER, 1)), _row(VOL_DOWN, (SPEAKER, 2), (SPEAKER, 3))]


def test_a_command_leaves_the_other_press_to_the_device_that_has_it(rig) -> None:
    _bound(rig, PLAIN, SPEAKER_ROWS)
    rig.record()["wifi"]["commands"] = wifi_model.normalize_wifi_model({"commands": [LONG_UP, SHORT_DOWN]})["commands"]

    rig.sync()

    assert _button_writes(rig.plans[0]) == {
        VOL_UP: ((SPEAKER, 1), (10, 1)),
        VOL_DOWN: ((10, 2), (SPEAKER, 3)),
    }


def test_a_shared_button_is_not_written_again(rig) -> None:
    _bound(rig, [LONG_UP, SHORT_DOWN], [_row(VOL_UP, (SPEAKER, 1), (10, 1)), _row(VOL_DOWN, (10, 2), (SPEAKER, 3))])
    rig.record()["wifi"]["commands"][0]["name"] = "Scene 2"

    rig.sync()

    assert "command_rename" in _kinds(rig.plans[0])
    assert _button_writes(rig.plans[0]) == {}


def test_a_command_taken_off_a_shared_button_hands_it_back(rig) -> None:
    fav = {"slot": 2, "name": "Fav", "add_as_favorite": True, "activities": ["101"]}
    _bound(
        rig, [LONG_UP, SHORT_DOWN, fav],
        [_row(VOL_UP, (SPEAKER, 1), (10, 1)), _row(VOL_DOWN, (10, 2), (SPEAKER, 3)), _row(ButtonName.MUTE, (SPEAKER, 4))],
    )
    rig.record()["wifi"]["commands"] = wifi_model.normalize_wifi_model({"commands": [*PLAIN, fav]})["commands"]

    rig.sync()

    assert _button_writes(rig.plans[0]) == {VOL_UP: ((SPEAKER, 1), None), VOL_DOWN: (None, (SPEAKER, 3))}


def test_leaving_an_activity_hands_its_shared_buttons_back_first(rig) -> None:
    _bound(rig, [LONG_UP, SHORT_DOWN], [_row(VOL_UP, (SPEAKER, 1), (10, 1)), _row(VOL_DOWN, (10, 2))])
    rig.record()["wifi"]["commands"] = wifi_model.normalize_wifi_model({"commands": PLAIN})["commands"]

    rig.sync()

    plan = rig.plans[0]
    assert _button_writes(plan) == {VOL_UP: ((SPEAKER, 1), None)}
    kinds = _kinds(plan)
    assert kinds.index("binding_write") < kinds.index("membership_remove")


def test_a_press_set_in_the_activity_editor_stays_next_to_the_configs(rig) -> None:
    # Command 2 was put on a short press by hand; the config wants the long one.
    _bound(rig, PLAIN, [_row(VOL_UP, (10, 2))])
    rig.record()["wifi"]["commands"] = wifi_model.normalize_wifi_model({"commands": [LONG_UP, PLAIN[1]]})["commands"]

    rig.sync()

    assert _button_writes(rig.plans[0]) == {VOL_UP: ((10, 2), (10, 1))}


def test_a_first_deploy_reads_the_buttons_it_shares(rig) -> None:
    rig.set_model([LONG_UP, SHORT_DOWN])
    rig.record().update(deployed_device_id=None, deployed_commands_hash="")
    rig.activity_entries = {101: {"device": {"device_id": 101}, "referenced_source_device_ids": [SPEAKER],
                                  "favorite_slots": [], "macros": [], "button_bindings": SPEAKER_ROWS}}

    rig.sync()

    writes: dict = {}
    for plan in rig.plans:
        writes.update(_button_writes(plan))
    assert writes == {VOL_UP: ((SPEAKER, 1), (NEW_ID, 1)), VOL_DOWN: ((NEW_ID, 2), (SPEAKER, 3))}


def test_a_first_deploy_without_an_answer_creates_nothing(rig, monkeypatch) -> None:
    rig.set_model([LONG_UP])
    rig.record().update(deployed_device_id=None, deployed_commands_hash="")
    monkeypatch.setattr(rig.hub._proxy, "backup_activity", lambda act, **_k: None)

    with pytest.raises(wifi_deploy_module.WifiSyncError):
        rig.sync()

    assert "create" not in rig.calls


def test_a_rebuild_keeps_the_shared_buttons(rig) -> None:
    _bound(rig, [LONG_UP, SHORT_DOWN], [_row(VOL_UP, (SPEAKER, 1), (10, 1)), _row(VOL_DOWN, (10, 2), (SPEAKER, 3))])
    rig.device_entries[10]["commands"][0]["command_label"] = "Changed elsewhere"

    rig.sync()

    assert "create" in rig.calls
    writes: dict = {}
    for plan in rig.plans:
        writes.update(_button_writes(plan))
    assert writes[VOL_UP] == ((SPEAKER, 1), (NEW_ID, 1))
    assert writes.get(VOL_DOWN) in (None, ((NEW_ID, 2), (SPEAKER, 3)))
