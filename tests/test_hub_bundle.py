"""Bundle backup/restore tests (Phase A + Phase B of the bundle-backup plan).

The bundle is the *only* backup unit -- per the plan the standalone
``backup_device`` / ``backup_activity`` / ``restore_device`` /
``restore_activity`` services no longer exist. These tests exercise
both halves of the new surface:

- ``async_backup_hub`` builds a ``hub_bundle`` envelope, wrapping
  either a list of device payloads (when ``device_ids`` is supplied)
  or every device + every activity (when ``device_ids`` is omitted).
- ``restore_hub_bundle`` drives ``restore_device`` per bundled
  device, builds an auto ``source_device_id -> new_device_id`` map,
  then drives ``restore_activity`` per bundled activity with that
  map plus the per-device ``command_id_map`` and the bundle's
  device payloads so 0xC5 ("set input on device") macro rows can
  be re-resolved against the freshly-restored devices.
- ``async_erase_configuration`` is a ``NotImplementedError`` stub
  until per-hub-version erase opcodes are researched and
  implemented; replace-mode bundle restores fail fast on it.
"""

from __future__ import annotations

import asyncio
import logging
import sys
import types
from pathlib import Path
from typing import Any
from unittest.mock import AsyncMock, MagicMock

import pytest
from tests._stub_packages import ensure_stub_package

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))


ensure_stub_package("custom_components", ROOT / "custom_components")
ensure_stub_package(
    "custom_components.sofabaton_x1s",
    ROOT / "custom_components" / "sofabaton_x1s",
)
ensure_stub_package(
    "custom_components.sofabaton_x1s.lib",
    ROOT / "custom_components" / "sofabaton_x1s" / "lib",
)


# conftest installs the homeassistant stubs that X1Proxy needs.
import conftest  # noqa: F401

from custom_components.sofabaton_x1s.const import HUB_VERSION_X1S
from custom_components.sofabaton_x1s.lib import x1_proxy as x1_proxy_module
from custom_components.sofabaton_x1s.lib.device_create import FAMILY_REMOTE_SYNC
from custom_components.sofabaton_x1s.lib.macros import MacroRecord
from custom_components.sofabaton_x1s.lib.protocol_const import (
    FAMILY_ACTIVITY_SORT,
    FAMILY_DEVICE_SORT,
    OP_REMOTE_SYNC,
)
from custom_components.sofabaton_x1s.lib.proxy_activity_ops import ActivityOpsMixin
from custom_components.sofabaton_x1s.lib.proxy_restore import RestoreMixin, _bundle_display_order
from custom_components.sofabaton_x1s.lib.x1_proxy import X1Proxy

# The conftest stubs the display-order steps for every test that is not
# about them; the tests below put these (captured at import) back.
_REAL_RESTORE_DISPLAY_ORDER = RestoreMixin._restore_display_order
_REAL_SETTLE_ORDER = ActivityOpsMixin._settle_order


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------



def _stub_device_restore(monkeypatch, proxy, fn) -> None:
    """Stub a bundle restore's device phase, catalog read included; ``fn``
    has restore_device's signature (the bundle calls
    _restore_device_outcome, which also reports a half-made device)."""

    monkeypatch.setattr(proxy, "_restore_device_outcome", lambda payload: (fn(payload=payload), None))
    # The bundle's one catalog read belongs to the device phase too.
    monkeypatch.setattr(proxy, "_refresh_destination_catalog", lambda timeout=5.0: None)

def _device_payload(
    *,
    source_device_id: int,
    name: str = "TV",
    inputs: list[dict[str, int]] | None = None,
    sort: int | None = None,
) -> dict[str, Any]:
    """Build a minimal device-backup dict suitable for bundle restore.

    Only the fields the bundle orchestrator and the 0xC5 resolver
    actually read are populated. The proxy-level ``restore_device``
    is stubbed in these tests, so the rest of the device-restore
    surface doesn't need to validate.
    """

    return {
        "kind": "device_backup",
        "schema_version": 4,
        "device": {
            "device_id": source_device_id,
            "name": name,
            "device_class": "ir",
            **({} if sort is None else {"sort": sort}),
        },
        "commands": [],
        "button_bindings": [],
        "macros": [],
        "favorite_slots": [],
        # Real device backups carry the input list under
        # ``input_record.entries`` — NOT a top-level ``inputs`` key. The
        # 0xC5 ordinal resolver reads this shape; an earlier fixture faked
        # an ``inputs`` key and hid that the resolver never matched real
        # backups (backup/restore chunk 4).
        "input_record": {
            "device_id": source_device_id,
            "entries": inputs or [],
        },
    }


def _activity_payload(
    *,
    source_activity_id: int,
    macro_steps: list[dict[str, int]] | None = None,
    sort: int | None = None,
) -> dict[str, Any]:
    """Build a minimal activity-backup dict suitable for bundle restore."""

    return {
        "kind": "activity_backup",
        "schema_version": 4,
        "device": {
            "entity_type": "activity",
            "device_id": source_activity_id,
            "name": f"Activity {source_activity_id}",
            **({} if sort is None else {"sort": sort}),
        },
        "button_bindings": [],
        "favorite_slots": [],
        "macros": [
            {
                "button_id": 0xC6,
                "name": "POWER_ON",
                "steps": macro_steps or [],
            }
        ],
        "referenced_source_device_ids": sorted(
            {int(step.get("device_id", 0)) & 0xFF for step in (macro_steps or [])}
            - {0}
        ),
    }


def _proxy(monkeypatch: pytest.MonkeyPatch) -> X1Proxy:
    """Build an X1Proxy with the wire path neutralised."""

    proxy = X1Proxy(
        "127.0.0.1",
        proxy_enabled=False,
        diag_dump=False,
        diag_parse=False,
        hub_version=HUB_VERSION_X1S,
    )
    monkeypatch.setattr(proxy, "can_issue_commands", lambda: True)
    monkeypatch.setattr(proxy, "reset_ack_queues", lambda: None)
    monkeypatch.setattr(proxy, "clear_entity_cache", lambda *a, **kw: None)
    return proxy


# ---------------------------------------------------------------------------
# Phase A: backup_bundle
# ---------------------------------------------------------------------------


def _run(coro):
    """Drive an async function on a fresh event loop (Python 3.13-safe)."""

    return asyncio.run(coro)


def test_backup_hub_wraps_single_device_in_bundle(monkeypatch) -> None:
    """``device_ids=[N]`` produces a hub_bundle with one device, no activities."""

    proxy = _proxy(monkeypatch)
    backed_up: list[int] = []

    def _backup_device(device_id, *, wait_timeout: float = 10.0, include_blobs: bool = True, refresh_catalog: bool = True):
        assert refresh_catalog is False  # the bundle read the catalog once itself
        backed_up.append(device_id)
        return {
            "kind": "device_backup",
            "complete": True,
            "device": {"device_id": device_id, "name": f"Device {device_id}"},
        }

    def _backup_activity(activity_id, *, wait_timeout: float = 10.0, refresh_catalog: bool = True):
        raise AssertionError("activities must not be backed up in subset mode")

    monkeypatch.setattr(proxy, "backup_device", _backup_device)
    monkeypatch.setattr(proxy, "backup_activity", _backup_activity)

    result = proxy.backup_hub_bundle(
        device_ids=[7],
        hub_info={"entry_id": "entry-1", "name": "Sofabaton", "version": HUB_VERSION_X1S},
    )

    assert result["kind"] == "hub_bundle"
    assert result["schema_version"] == 5
    assert len(result["devices"]) == 1
    assert result["activities"] == []
    assert backed_up == [7]


def test_backup_hub_bundle_refuses_activity_ids_before_any_read(monkeypatch) -> None:
    """An activity id in ``device_ids`` fails at once, naming it, with no
    device read sent for it (#331: it waited out every timeout)."""

    proxy = _proxy(monkeypatch)
    proxy.state.activities[101] = {"name": "Watch TV"}

    def _backup_device(*_args, **_kwargs):
        raise AssertionError("no device read may start for an activity id")

    monkeypatch.setattr(proxy, "backup_device", _backup_device)

    with pytest.raises(ValueError, match=r"device ids only; 101 is an activity"):
        proxy.backup_hub_bundle(
            device_ids=[7, 101],
            hub_info={"entry_id": "e", "name": "S", "version": HUB_VERSION_X1S},
        )


def test_backup_hub_bundle_structural_propagates_include_blobs(monkeypatch) -> None:
    """``include_blobs=False`` threads through to every per-device backup."""

    proxy = _proxy(monkeypatch)
    seen: list[bool] = []

    def _backup_device(device_id, *, wait_timeout: float = 10.0, include_blobs: bool = True, refresh_catalog: bool = True):
        seen.append(include_blobs)
        return {"kind": "device_backup", "complete": True, "device": {"device_id": device_id, "name": "D"}}

    monkeypatch.setattr(proxy, "backup_device", _backup_device)

    proxy.backup_hub_bundle(
        device_ids=[7, 8],
        hub_info={"entry_id": "e", "name": "S", "version": HUB_VERSION_X1S},
        include_blobs=False,
    )
    assert seen == [False, False]


def _backup_device_fetch_harness(monkeypatch, proxy: X1Proxy, dev_lo: int) -> list[str]:
    """Neutralise backup_device's wire fetches, recording _fetch_and_wait
    names. clear_entity_cache stays REAL so command-cache retention is
    observable."""

    meta = {"name": "Wifi Device", "brand": "sbx-test"}
    proxy.state.devices[dev_lo] = dict(meta)

    def _snapshot(*, timeout: float):
        return {dev_lo: dict(meta)}

    fetched: list[str] = []

    def _fetch_and_wait(name, _trigger, _predicate, *, timeout: float = 10.0):
        fetched.append(name)

    monkeypatch.setattr(proxy, "_refresh_devices_snapshot", _snapshot)
    monkeypatch.setattr(proxy, "_fetch_and_wait", _fetch_and_wait)
    monkeypatch.setattr(proxy, "fetch_device_input_record", lambda *_a, **_k: None)
    monkeypatch.setattr(proxy, "fetch_device_key_sort", lambda *_a, **_k: None)
    monkeypatch.setattr(proxy, "fetch_idle_behavior", lambda *_a, **_k: None)
    return fetched


def test_backup_device_reuse_commands_keeps_verified_table(monkeypatch) -> None:
    """``reuse_commands=True`` with a complete command table skips the
    commands refetch and keeps the table through the structural clear — the
    wifi deploy epilogue reuses its readback-verified fetch this way."""

    proxy = X1Proxy(
        "127.0.0.1", proxy_enabled=False, diag_dump=False, diag_parse=False,
        hub_version=HUB_VERSION_X1S,
    )
    dev_lo = 0x09
    fetched = _backup_device_fetch_harness(monkeypatch, proxy, dev_lo)

    proxy.state.commands[dev_lo] = {1: "Lights On"}
    proxy._commands_complete.add(dev_lo)

    proxy.backup_device(dev_lo, include_blobs=False, reuse_commands=True)

    assert f"commands:{dev_lo}" not in fetched
    assert f"buttons:{dev_lo}" in fetched
    assert proxy.state.commands[dev_lo] == {1: "Lights On"}
    assert dev_lo in proxy._commands_complete
    assert dev_lo in proxy.state.detail_fetched_at["device"]


def test_backup_device_reuse_commands_requires_complete_table(monkeypatch) -> None:
    """Without a complete table, ``reuse_commands=True`` is ignored: the
    unverified create-time echo is dropped and a real fetch is issued."""

    proxy = X1Proxy(
        "127.0.0.1", proxy_enabled=False, diag_dump=False, diag_parse=False,
        hub_version=HUB_VERSION_X1S,
    )
    dev_lo = 0x09
    fetched = _backup_device_fetch_harness(monkeypatch, proxy, dev_lo)

    # Create-time seed: labels present but never readback-verified.
    proxy.state.commands[dev_lo] = {1: "Lights On"}

    proxy.backup_device(dev_lo, include_blobs=False, reuse_commands=True)

    assert f"commands:{dev_lo}" in fetched
    assert dev_lo not in proxy.state.commands


def test_backup_hub_bundle_stamps_payload_profile(monkeypatch) -> None:
    """Bundles declare full_backup vs structural via ``payload_profile``."""

    proxy = _proxy(monkeypatch)

    def _backup_device(device_id, *, wait_timeout: float = 10.0, include_blobs: bool = True, refresh_catalog: bool = True):
        return {"kind": "device_backup", "complete": True, "device": {"device_id": device_id, "name": "D"}}

    monkeypatch.setattr(proxy, "backup_device", _backup_device)
    hub_info = {"entry_id": "e", "name": "S", "version": HUB_VERSION_X1S}

    full = proxy.backup_hub_bundle(device_ids=[7], hub_info=hub_info)
    assert full["payload_profile"] == "full_backup"

    structural = proxy.backup_hub_bundle(
        device_ids=[7], hub_info=hub_info, include_blobs=False
    )
    assert structural["payload_profile"] == "structural"


def test_backup_activity_resolves_favorite_labels_before_return(monkeypatch) -> None:
    """The post-editor structural refresh must rebuild labels after clearing
    the activity cache, or the remote entity filters every favorite out."""

    proxy = _proxy(monkeypatch)
    act_lo = 0x65
    proxy.state.activities[act_lo] = {"name": "Watch TV"}
    calls: list[bool] = []

    monkeypatch.setattr(proxy, "_refresh_catalog", lambda *_a, **_k: None)
    monkeypatch.setattr(proxy, "_fetch_and_wait", lambda *_a, **_k: True)
    monkeypatch.setattr(proxy, "request_favorites_order", lambda *_a, **_k: [])

    def _ensure(_act_id: int, *, fetch_if_missing: bool = True):
        calls.append(fetch_if_missing)
        return ({}, len(calls) > 1)

    monkeypatch.setattr(proxy, "ensure_commands_for_activity", _ensure)
    monkeypatch.setattr(
        proxy,
        "assemble_activity_backup_from_state",
        lambda _act_id: {"kind": "activity_backup", "complete": True},
    )

    result = proxy.backup_activity(act_lo, wait_timeout=0.1)

    assert result == {"kind": "activity_backup", "complete": True}
    assert calls == [True, False]


def test_assemble_device_backup_payload_profile_defaults_to_full() -> None:
    """Device payload assembly stamps the profile; the default is full."""

    from custom_components.sofabaton_x1s.lib.backup_export import (
        PAYLOAD_PROFILE_STRUCTURAL,
        assemble_device_backup,
    )

    kwargs = dict(
        device_block={"device_id": 7, "name": "D"},
        command_rows=[],
        button_rows=[],
        macro_rows=[],
        key_sort_row=None,
        input_record=None,
        complete=True,
    )
    assert assemble_device_backup(**kwargs)["payload_profile"] == "full_backup"
    assert (
        assemble_device_backup(**kwargs, payload_profile=PAYLOAD_PROFILE_STRUCTURAL)[
            "payload_profile"
        ]
        == "structural"
    )


def test_backup_hub_rejects_empty_after_validation(monkeypatch) -> None:
    """Empty ``device_ids`` list raises (caller should pass ``None`` for whole-hub)."""

    proxy = _proxy(monkeypatch)
    with pytest.raises(ValueError, match="must contain at least one device id"):
        proxy.backup_hub_bundle(device_ids=[])


def test_backup_hub_rejects_out_of_range_device_id(monkeypatch) -> None:
    """Each entry must be in 1..255."""

    proxy = _proxy(monkeypatch)
    with pytest.raises(ValueError, match="must be in 1..255"):
        proxy.backup_hub_bundle(device_ids=[0])
    with pytest.raises(ValueError, match="must be in 1..255"):
        proxy.backup_hub_bundle(device_ids=[300])


# ---------------------------------------------------------------------------
# Phase B: restore_hub_bundle orchestration
# ---------------------------------------------------------------------------


def test_restore_bundle_schema_version_rejects_older() -> None:
    """schema_version != 5 is rejected with no side effects."""

    proxy = X1Proxy(
        "127.0.0.1",
        proxy_enabled=False,
        diag_dump=False,
        diag_parse=False,
        hub_version=HUB_VERSION_X1S,
    )
    with pytest.raises(ValueError, match="schema_version must be 5"):
        proxy.restore_hub_bundle({"kind": "hub_bundle", "schema_version": 4})


def test_restore_bundle_rejects_non_bundle_kind() -> None:
    """``kind != 'hub_bundle'`` is rejected."""

    proxy = X1Proxy(
        "127.0.0.1",
        proxy_enabled=False,
        diag_dump=False,
        diag_parse=False,
        hub_version=HUB_VERSION_X1S,
    )
    with pytest.raises(ValueError, match="kind == 'hub_bundle'"):
        proxy.restore_hub_bundle({"kind": "device_backup", "schema_version": 4})


def test_restore_bundle_rejects_structural_profile() -> None:
    """A structural (blob-free) bundle must never be replayed onto a hub."""

    proxy = X1Proxy(
        "127.0.0.1",
        proxy_enabled=False,
        diag_dump=False,
        diag_parse=False,
        hub_version=HUB_VERSION_X1S,
    )
    with pytest.raises(ValueError, match="structural cache bundles"):
        proxy.restore_hub_bundle(
            {
                "kind": "hub_bundle",
                "schema_version": 5,
                "payload_profile": "structural",
                "devices": [],
                "activities": [],
            }
        )
    # Legacy bundles carry no payload_profile and must keep restoring; the
    # existing success-path tests in this file all omit the field, so their
    # continued passing is the compatibility proof.


def test_restore_bundle_devices_only_succeeds_and_returns_map(monkeypatch) -> None:
    """Append-mode bundle (no activities) drives restore_device per bundled device."""

    proxy = _proxy(monkeypatch)

    restored_devices: list[dict[str, Any]] = []

    def _restore_device(*, payload, wifi_commands_request_port=8060):
        restored_devices.append(payload)
        src_id = payload["device"]["device_id"]
        return {
            "status": "success",
            "device_id": src_id + 0x10,  # destination assigns +0x10
            "restored_commands": 3,
            "command_id_map": {"1": 11, "2": 12},
        }

    _stub_device_restore(monkeypatch, proxy, _restore_device)

    bundle = {
        "kind": "hub_bundle",
        "schema_version": 5,
        "devices": [
            _device_payload(source_device_id=7),
            _device_payload(source_device_id=8, name="AVR"),
        ],
        "activities": [],
    }

    result = proxy.restore_hub_bundle(bundle)

    assert result["status"] == "success"
    assert result["device_id_map"] == {"7": 0x17, "8": 0x18}
    assert len(result["restored_devices"]) == 2
    assert result["restored_activities"] == []
    assert [d["device"]["device_id"] for d in restored_devices] == [7, 8]


def test_restore_bundle_sends_single_terminal_remote_sync(monkeypatch) -> None:
    """One remote-sync trigger for the whole bundle, none per activity.

    Bench 2026-08-27: every accepted mid-batch trigger aborts and
    restarts the remote's multi-minute full sync, so a bundle restore
    suppresses the per-activity trigger and fires exactly one after
    every write has landed.
    """

    proxy = _proxy(monkeypatch)

    _stub_device_restore(
        monkeypatch,
        proxy,
        lambda *, payload, wifi_commands_request_port=8060: {
            "status": "success",
            "device_id": payload["device"]["device_id"] + 0x10,
            "command_id_map": {},
        },
    )

    activity_sync_flags: list[bool] = []

    def _restore_activity(*, payload, **kwargs):
        activity_sync_flags.append(kwargs.get("send_remote_sync", True))
        return {
            "status": "success",
            "activity_id": payload["device"]["device_id"] + 0x10,
        }

    monkeypatch.setattr(proxy, "restore_activity", _restore_activity)

    resyncs: list[bool] = []
    monkeypatch.setattr(
        proxy, "resync_remote", lambda *a, **kw: (resyncs.append(True), True)[1]
    )

    bundle = {
        "kind": "hub_bundle",
        "schema_version": 5,
        "devices": [_device_payload(source_device_id=7)],
        "activities": [
            _activity_payload(source_activity_id=0x55),
            _activity_payload(source_activity_id=0x56),
        ],
    }

    result = proxy.restore_hub_bundle(bundle)

    assert result["status"] == "success"
    # Both activities were told NOT to send their own trigger…
    assert activity_sync_flags == [False, False]
    # …and the bundle sent exactly one terminal trigger.
    assert resyncs == [True]


# ── display order (issue #307) ──────────────────────────────────────────


def _sort_row(sort: int) -> dict[str, Any]:
    body = bytearray(120)
    body[6] = sort & 0xFF
    return {"name": "row", "raw_body": bytes(body)}


def _order_restore(monkeypatch, *, hub_extra_device_ids=(), sort_step_ok=True):
    """A bundle restore against a fake hub that, like the X1 (bench_323,
    2026-10-11), numbers whatever the restore creates in creation order,
    whatever sort byte the create carried. New ids are the source id +
    0x10. Returns the proxy and a log of the wire events, in order:
    ``("step", family, payload)`` for every acked step and
    ``("enqueue", opcode, payload)`` for every queued frame."""

    proxy = _proxy(monkeypatch)
    monkeypatch.setattr(RestoreMixin, "_restore_display_order", _REAL_RESTORE_DISPLAY_ORDER)
    monkeypatch.setattr(ActivityOpsMixin, "_settle_order", _REAL_SETTLE_ORDER)
    created: dict[str, list[int]] = {"devices": list(hub_extra_device_ids), "activities": []}

    def _restore_device(*, payload, wifi_commands_request_port=8060):
        new_id = payload["device"]["device_id"] + 0x10
        created["devices"].append(new_id)
        return {"status": "success", "device_id": new_id, "command_id_map": {}}

    def _restore_activity(*, payload, **kwargs):
        new_id = payload["device"]["device_id"] + 0x10
        created["activities"].append(new_id)
        return {"status": "success", "activity_id": new_id}

    _stub_device_restore(monkeypatch, proxy, _restore_device)
    monkeypatch.setattr(proxy, "restore_activity", _restore_activity)

    def _read_back(kind: str):
        def _wait(*, timeout: float = 15.0) -> bool:
            table = proxy.state.devices if kind == "devices" else proxy.state.activities
            table.clear()
            table.update({entity_id: _sort_row(pos) for pos, entity_id in enumerate(created[kind], start=1)})
            setattr(proxy, f"_{kind}_catalog_ready", True)
            return True

        return _wait

    monkeypatch.setattr(proxy, "_request_devices_and_wait", _read_back("devices"))
    monkeypatch.setattr(proxy, "_request_activities_and_wait", _read_back("activities"))

    wire: list[tuple[str, int, bytes]] = []

    def _send_step(*, step_name, family, payload, ack_opcode, ack_first_byte=None, **_kw):
        wire.append(("step", family, payload))
        ok = sort_step_ok or family not in (FAMILY_DEVICE_SORT, FAMILY_ACTIVITY_SORT)
        return types.SimpleNamespace(ok=ok)

    monkeypatch.setattr(proxy, "_send_step", _send_step)
    monkeypatch.setattr(
        proxy, "enqueue_cmd", lambda opcode, payload=b"", **_kw: wire.append(("enqueue", opcode, payload)) or True
    )
    return proxy, wire


def _sort_order(wire, family: int) -> list[int]:
    """Entity ids of the one sort write of ``family`` (rows are
    ``(marker, id, position)`` after the 6-byte wrappers)."""

    payloads = [payload for kind, fam, payload in wire if kind == "step" and fam == family]
    assert len(payloads) == 1, payloads
    rows = payloads[0][6:-1]
    return [rows[i + 1] for i in range(0, len(rows), 3)]


def _order_bundle(device_sorts: dict[int, int], activity_sorts: dict[int, int]) -> dict[str, Any]:
    return {
        "kind": "hub_bundle",
        "schema_version": 5,
        "devices": [_device_payload(source_device_id=i, name=f"Dev {i}", sort=s) for i, s in device_sorts.items()],
        "activities": [_activity_payload(source_activity_id=i, sort=s) for i, s in activity_sorts.items()],
    }


def test_bundle_display_order_is_sort_then_id() -> None:
    entries = [
        _device_payload(source_device_id=1, sort=3),
        _device_payload(source_device_id=2, sort=1),
        _device_payload(source_device_id=3),
        _device_payload(source_device_id=4, sort=2),
        _device_payload(source_device_id=5, sort=0),
    ]

    # Sorted rows first; rows without a sort after them, by id.
    assert _bundle_display_order(entries) == [2, 4, 1, 3, 5]


def test_restore_writes_the_bundles_display_order(monkeypatch) -> None:
    """The hub numbers the restored entities in creation (id) order; the
    restore then writes the bundle's order, and the remotes get one
    trigger after it (the reorders' own are coalesced)."""

    proxy, wire = _order_restore(monkeypatch)
    bundle = _order_bundle({1: 2, 2: 3, 3: 1}, {0x65: 2, 0x66: 1})

    result = proxy.restore_hub_bundle(bundle)

    assert result["status"] == "success"
    assert result["display_order"] == {"devices": "written", "activities": "written"}
    assert _sort_order(wire, FAMILY_DEVICE_SORT) == [0x13, 0x11, 0x12]
    assert _sort_order(wire, FAMILY_ACTIVITY_SORT) == [0x76, 0x75]
    # No remote sync went out mid-restore, one went out after everything.
    assert [event for event in wire if event[0] == "step" and event[1] == FAMILY_REMOTE_SYNC] == []
    assert [event for event in wire if event[0] == "enqueue"] == [("enqueue", OP_REMOTE_SYNC, b"")]
    assert wire[-1] == ("enqueue", OP_REMOTE_SYNC, b"")


def test_restore_keeps_an_order_the_hub_already_has(monkeypatch) -> None:
    proxy, wire = _order_restore(monkeypatch)
    bundle = _order_bundle({1: 1, 2: 2, 3: 3}, {0x65: 1, 0x66: 2})

    result = proxy.restore_hub_bundle(bundle)

    assert result["display_order"] == {"devices": "kept", "activities": "kept"}
    assert [event for event in wire if event[0] == "step"] == []
    assert [event for event in wire if event[0] == "enqueue"] == [("enqueue", OP_REMOTE_SYNC, b"")]


def test_restore_puts_restored_entities_after_the_existing_ones(monkeypatch) -> None:
    """A merge onto a hub that already holds a device: it keeps its place,
    the restored ones follow in the bundle's order (as any create does)."""

    proxy, wire = _order_restore(monkeypatch, hub_extra_device_ids=(0x01,))
    bundle = _order_bundle({1: 2, 2: 1}, {})

    result = proxy.restore_hub_bundle(bundle)

    assert result["status"] == "success"
    assert result["display_order"] == {"devices": "written", "activities": "skipped"}
    assert _sort_order(wire, FAMILY_DEVICE_SORT) == [0x01, 0x12, 0x11]


def test_restore_order_write_failure_only_warns(monkeypatch, caplog) -> None:
    proxy, wire = _order_restore(monkeypatch, sort_step_ok=False)
    bundle = _order_bundle({1: 2, 2: 1}, {})

    with caplog.at_level(logging.WARNING):
        result = proxy.restore_hub_bundle(bundle)

    assert result["status"] == "success"
    assert result["display_order"]["devices"] == "failed"
    assert "display order could not be written" in caplog.text
    # Everything else landed: the remotes still get their one trigger.
    assert [event for event in wire if event[0] == "enqueue"] == [("enqueue", OP_REMOTE_SYNC, b"")]


def test_restore_inside_a_caller_batch_leaves_the_trigger_to_it(monkeypatch) -> None:
    """A caller with more to write after the bundle (HA's hub name) holds
    the batch: the restore sends nothing, the caller's close sends one."""

    proxy, wire = _order_restore(monkeypatch)
    bundle = _order_bundle({1: 2, 2: 1}, {0x65: 2, 0x66: 1})
    progress: list[str] = []

    proxy.begin_write_batch()
    result = proxy.restore_hub_bundle(bundle, progress_callback=lambda **p: progress.append(p.get("phase")))

    assert result["status"] == "success"
    assert [event for event in wire if event[0] == "enqueue"] == []
    assert "remote_sync" not in progress
    summary = proxy.end_write_batch()
    assert summary["remote_sync"] == "sent"
    assert [event for event in wire if event[0] == "enqueue"] == [("enqueue", OP_REMOTE_SYNC, b"")]


def test_restore_bundle_partial_device_failure_returns_failed_at(monkeypatch) -> None:
    """Mid-bundle device failure leaves earlier devices in place and skips the rest."""

    proxy = _proxy(monkeypatch)

    seen: list[int] = []

    def _restore_device(*, payload, wifi_commands_request_port=8060):
        src_id = payload["device"]["device_id"]
        seen.append(src_id)
        if src_id == 8:
            return {"status": "failed"}
        return {
            "status": "success",
            "device_id": src_id + 0x10,
            "command_id_map": {},
        }

    _stub_device_restore(monkeypatch, proxy, _restore_device)
    # restore_activity must never be reached when devices phase fails.
    monkeypatch.setattr(
        proxy,
        "restore_activity",
        lambda *a, **kw: pytest.fail("activities phase reached despite device failure"),
    )

    bundle = {
        "kind": "hub_bundle",
        "schema_version": 5,
        "devices": [
            _device_payload(source_device_id=7),
            _device_payload(source_device_id=8),
            _device_payload(source_device_id=9),
        ],
        "activities": [_activity_payload(source_activity_id=0x55)],
    }

    result = proxy.restore_hub_bundle(bundle)

    assert result["status"] == "failed"
    assert result["failed_at"] == ["device", 8]
    assert seen == [7, 8]  # device 9 not attempted (no rollback either)
    assert result["device_id_map"] == {"7": 0x17}


@pytest.mark.parametrize(
    "input_bytes",
    [(1, 2, 3), (5, 1, 2)],
    ids=["positional", "trimmed_list_issue_340"],
)
def test_restore_bundle_resolves_input_ordinals(monkeypatch, input_bytes) -> None:
    """A 0xC5 macro row is re-resolved through bundle input tables.

    Source layout:
      - device 7 has inputs [cmd=5, cmd=6, cmd=7] in that order, with the
        entries' own ordinal bytes ``input_bytes``
      - macro step references device 7 with duration=2 (source position 2,
        source command_id 6). The bytes never decide it (issue #340: the
        vendor app keeps them when other inputs are removed).

    Destination layout:
      - device 7's restore returns command_id_map {6 -> 0x46}.
      - query_device_input_index(new_dev=0x17, new_cmd=0x46) returns 9.

    Expected: the macro step that lands in build_macro_step_record has
    duration=9, not 2.
    """

    proxy = _proxy(monkeypatch)

    def _restore_device(*, payload, wifi_commands_request_port=8060):
        src_id = payload["device"]["device_id"]
        return {
            "status": "success",
            "device_id": src_id + 0x10,
            # The source's input row cmd=6 maps to dest cmd=0x46.
            "command_id_map": {"5": 0x45, "6": 0x46, "7": 0x47},
        }

    _stub_device_restore(monkeypatch, proxy, _restore_device)

    # The 0xC5 resolver calls query_device_input_index on the proxy
    # for the freshly-restored device with the mapped command id.
    query_calls: list[tuple[int, int]] = []

    def _query(new_dev: int, new_cmd: int, *, timeout: float = 5.0) -> int | None:
        query_calls.append((new_dev, new_cmd))
        if (new_dev, new_cmd) == (0x17, 0x46):
            return 9
        return None

    monkeypatch.setattr(proxy, "query_device_input_index", _query)

    # Capture the duration byte the macro step record builder receives.
    build_records: list[dict[str, int]] = []

    def _build_macro_step_record(*, device_id, command_id, fid, duration, delay):
        build_records.append(
            {
                "device_id": device_id,
                "command_id": command_id,
                "duration": duration,
                "delay": delay,
            }
        )
        return b""

    import custom_components.sofabaton_x1s.lib.proxy_restore as proxy_restore_module

    monkeypatch.setattr(
        proxy_restore_module,
        "build_macro_step_record",
        _build_macro_step_record,
    )

    # Stub out the entire restore_activity-internal create sequence so
    # we exercise the macro builder path without doing wire writes.
    monkeypatch.setattr(
        x1_proxy_module,
        "run_create_sequence",
        lambda _proxy, steps: types.SimpleNamespace(
            success=True,
            assigned_device_id=0x55,
            failed_step=None,
            failed_index=None,
        ),
    )

    bundle = {
        "kind": "hub_bundle",
        "schema_version": 5,
        "devices": [
            _device_payload(
                source_device_id=7,
                inputs=[
                    {"command_id": 5, "input_index": input_bytes[0], "name": "HDMI1"},
                    {"command_id": 6, "input_index": input_bytes[1], "name": "HDMI2"},
                    {"command_id": 7, "input_index": input_bytes[2], "name": "HDMI3"},
                ],
            )
        ],
        "activities": [
            _activity_payload(
                source_activity_id=0x55,
                macro_steps=[
                    # POWER_ON button row (0xC6) -- duration is opaque timing.
                    {
                        "device_id": 7,
                        "command_id": 0xC6,
                        "button_code": 0,
                        "duration": 1,
                        "delay": 0xFF,
                    },
                    # 0xC5 input-switch row -- duration=2 is source ordinal 2
                    # which should be re-resolved to destination ordinal 9.
                    {
                        "device_id": 7,
                        "command_id": 0xC5,
                        "button_code": 0,
                        "duration": 2,
                        "delay": 0xFF,
                    },
                ],
            )
        ],
    }

    result = proxy.restore_hub_bundle(bundle)

    assert result["status"] == "success"
    # 0xC5 step should land with duration=9 after resolution; 0xC6 stays 1.
    durations_by_cmd = {
        rec["command_id"]: rec["duration"]
        for rec in build_records
        if rec["command_id"] in (0xC5, 0xC6)
    }
    assert durations_by_cmd == {0xC6: 1, 0xC5: 9}
    # Resolver actually called the live query with the mapped command id.
    assert query_calls == [(0x17, 0x46)]


def test_restore_input_page_keeps_the_captured_order_and_bytes(monkeypatch) -> None:
    """Issue #340: the restored inputs page lists the entries in the order
    the backup captured (the positions activities select), each with its
    own ordinal byte. Sorting by the byte would re-point every activity's
    input step on a list the vendor app trimmed."""

    proxy = _proxy(monkeypatch)
    import custom_components.sofabaton_x1s.lib.proxy_restore as proxy_restore_module

    captured: dict[str, Any] = {}

    def _build_inputs_write(**kwargs):
        captured.update(kwargs)
        return b"page"

    monkeypatch.setattr(proxy_restore_module, "build_inputs_write", _build_inputs_write)
    record = {
        "device_id": 1,
        "source_id_byte": 1,
        "entries": [
            {"command_id": 34, "input_index": 5, "name": "WiiM Pro Plus"},
            {"command_id": 36, "input_index": 7, "name": "Blu-ray"},
            {"command_id": 38, "input_index": 9, "name": "KPN TV+ Box"},
            {"command_id": 41, "input_index": 1, "name": "XBOX Series X"},
            {"command_id": 42, "input_index": 13, "name": "HEOS"},
        ],
    }

    page, count = proxy._restore_input_payload(
        device_id=0x21,
        input_record=record,
        inputs=[],
        map_command_id=lambda value: int(value) + 100,
    )

    assert (page, count) == (b"page", 5)
    assert [(e.key_id, e.ordinal, e.label) for e in captured["entries"]] == [
        (134, 5, "WiiM Pro Plus"),
        (136, 7, "Blu-ray"),
        (138, 9, "KPN TV+ Box"),
        (141, 1, "XBOX Series X"),
        (142, 13, "HEOS"),
    ]


def test_restore_bundle_logs_skipped_input_ordinal(monkeypatch, caplog) -> None:
    """An unresolvable 0xC5 ordinal preserves the raw byte and logs a warning."""

    proxy = _proxy(monkeypatch)

    def _restore_device(*, payload, wifi_commands_request_port=8060):
        src_id = payload["device"]["device_id"]
        return {
            "status": "success",
            "device_id": src_id + 0x10,
            "command_id_map": {"5": 0x45},  # no entry for cmd 6
        }

    _stub_device_restore(monkeypatch, proxy, _restore_device)
    monkeypatch.setattr(proxy, "query_device_input_index", lambda *a, **kw: None)

    build_records: list[dict[str, int]] = []

    def _build_macro_step_record(*, device_id, command_id, fid, duration, delay):
        build_records.append({"command_id": command_id, "duration": duration})
        return b""

    import custom_components.sofabaton_x1s.lib.proxy_restore as proxy_restore_module

    monkeypatch.setattr(
        proxy_restore_module,
        "build_macro_step_record",
        _build_macro_step_record,
    )
    monkeypatch.setattr(
        x1_proxy_module,
        "run_create_sequence",
        lambda _proxy, steps: types.SimpleNamespace(
            success=True,
            assigned_device_id=0x55,
            failed_step=None,
            failed_index=None,
        ),
    )

    bundle = {
        "kind": "hub_bundle",
        "schema_version": 5,
        "devices": [
            _device_payload(
                source_device_id=7,
                inputs=[
                    {"command_id": 6, "input_index": 2, "name": "HDMI2"},
                ],
            )
        ],
        "activities": [
            _activity_payload(
                source_activity_id=0x55,
                macro_steps=[
                    {
                        "device_id": 7,
                        "command_id": 0xC5,
                        "button_code": 0,
                        "duration": 2,
                        "delay": 0xFF,
                    },
                ],
            )
        ],
    }

    with caplog.at_level(logging.WARNING):
        result = proxy.restore_hub_bundle(bundle)

    assert result["status"] == "success"
    # No mapping for source cmd 6 -> raw duration preserved.
    assert build_records[0]["duration"] == 2
    assert any(
        "has no destination command_id" in record.getMessage()
        or "no input at that position" in record.getMessage()
        or "preserving raw duration" in record.getMessage()
        for record in caplog.records
    )
    assert result["restored_activities"][0]["skipped_input_ordinals"] == 1


def test_restore_activity_without_bundle_context_preserves_raw_duration(
    monkeypatch,
) -> None:
    """Calling restore_activity directly (no bundle context) keeps 0xC5 duration as-is.

    This is the legitimate "same hub round-trip" path: when nothing
    has changed on the source hub, the raw ordinal is still correct.
    The resolver only kicks in when bundle context is supplied.
    """

    proxy = _proxy(monkeypatch)

    build_records: list[dict[str, int]] = []

    def _build_macro_step_record(*, device_id, command_id, fid, duration, delay):
        build_records.append({"command_id": command_id, "duration": duration})
        return b""

    import custom_components.sofabaton_x1s.lib.proxy_restore as proxy_restore_module

    monkeypatch.setattr(
        proxy_restore_module,
        "build_macro_step_record",
        _build_macro_step_record,
    )
    monkeypatch.setattr(
        x1_proxy_module,
        "run_create_sequence",
        lambda _proxy, steps: types.SimpleNamespace(
            success=True,
            assigned_device_id=0x55,
            failed_step=None,
            failed_index=None,
        ),
    )
    # Resolver must NOT be called without bundle context.
    monkeypatch.setattr(
        proxy,
        "query_device_input_index",
        lambda *a, **kw: pytest.fail("resolver should not run outside bundle context"),
    )

    activity = _activity_payload(
        source_activity_id=0x55,
        macro_steps=[
            {
                "device_id": 7,
                "command_id": 0xC5,
                "button_code": 0,
                "duration": 5,
                "delay": 0xFF,
            },
        ],
    )

    result = proxy.restore_activity(activity, device_id_map={7: 0x17})

    assert result is not None and result["status"] == "success"
    # Raw duration preserved verbatim (5 -> 5).
    c5 = [rec for rec in build_records if rec["command_id"] == 0xC5]
    assert c5 and c5[0]["duration"] == 5
    assert result["skipped_input_ordinals"] == 0


# ---------------------------------------------------------------------------
# Phase E: erase_configuration
# ---------------------------------------------------------------------------


def _erase_proxy(monkeypatch: pytest.MonkeyPatch) -> X1Proxy:
    """X1Proxy variant configured for erase tests.

    ``can_issue_commands`` returns True (no proxy client attached),
    the cache state is initialised non-empty so we can prove the
    wipe happens, and ``time.sleep`` is patched out so the
    settle delay doesn't slow the suite.
    """

    proxy = X1Proxy(
        "127.0.0.1",
        proxy_enabled=False,
        diag_dump=False,
        diag_parse=False,
        hub_version=HUB_VERSION_X1S,
    )
    monkeypatch.setattr(proxy, "can_issue_commands", lambda: True)
    # Seed something in every cache surface so we can verify the wipe
    # actually touched all of them.
    proxy.state.devices[0x01] = {"name": "TV"}
    proxy.state.activities[0x65] = {"name": "Watch TV"}
    proxy.state.commands[0x01] = {1: "POWER"}
    proxy.state.buttons[0x01] = {0xC6}
    proxy.state.ip_devices[0x02] = {"name": "Hue"}
    proxy.state.ip_buttons[0x02] = {0xB0: {"name": "On"}}
    proxy.state.activity_macros[0x65] = [{"button_id": 0xC6}]
    proxy.state.activity_members[0x65] = {0x01, 0x02}
    proxy.state.activity_favorite_slots[0x65] = [{"button_id": 0xA0}]
    proxy.state.activity_favorite_labels[0x65] = {(0x01, 1): "POWER"}
    proxy.state.activity_command_refs[0x65] = {(0x01, 1)}
    proxy.state.activity_favorites_order[0x65] = [(1, 1)]
    proxy.cache_macro_record(
        MacroRecord(activity_id=0x65, key_id=5, label="Movie", key_sequence=())
    )
    proxy._idle_behavior_values[0x01] = 3
    proxy._commands_complete.add(0x01)
    proxy._macros_complete.add(0x65)
    proxy._activity_map_complete.add(0x65)
    proxy._hub_connected = True

    # Skip the settle sleep so tests aren't slow.
    import custom_components.sofabaton_x1s.lib.proxy_backup as proxy_backup_module

    monkeypatch.setattr(proxy_backup_module.time, "sleep", lambda _s: None)
    return proxy


def test_erase_configuration_success_wipes_state_and_returns_true(
    monkeypatch,
) -> None:
    """Happy path: hub answers, all per-entity caches drop, returns True."""

    proxy = _erase_proxy(monkeypatch)

    sent: list[tuple[int, bytes]] = []

    def _send(opcode: int, payload: bytes) -> None:
        sent.append((opcode, payload))
        # Simulate the hub's reply landing on the ack queue right
        # after the send. Any opcode/payload will do -- the resolver
        # is fire-and-forget.
        proxy.notify_ack(0x0103, b"\x00")

    monkeypatch.setattr(proxy, "_send_cmd_frame", _send)

    ok = proxy.erase_configuration(timeout=5.0, settle_seconds=0.0)

    assert ok is True
    assert sent == [(0x001D, b"")]
    # Every seeded cache is now empty.
    assert proxy.state.devices == {}
    assert proxy.state.activities == {}
    assert proxy.state.commands == {}
    assert proxy.state.buttons == {}
    assert proxy.state.ip_devices == {}
    assert proxy.state.ip_buttons == {}
    assert proxy.state.activity_macros == {}
    assert proxy.state.activity_members == {}
    assert proxy.state.activity_favorite_slots == {}
    assert proxy.state.activity_favorite_labels == {}
    assert proxy.state.activity_command_refs == {}
    # The hub reuses ids after an erase: nothing may project onto them.
    assert proxy.state.activity_favorites_order == {}
    assert proxy._macro_records_cache == {}
    assert proxy.get_idle_behavior(0x01, fetch_if_missing=False) == (None, False)
    assert proxy._commands_complete == set()
    assert proxy._macros_complete == set()
    assert proxy._activity_map_complete == set()


def test_erase_configuration_disconnect_before_ack_returns_false(
    monkeypatch,
) -> None:
    """Hub drops the link before any frame comes back -- treated as failure."""

    proxy = _erase_proxy(monkeypatch)

    def _send(opcode: int, payload: bytes) -> None:
        # Simulate the transport noticing a drop immediately after
        # send, before any response arrived.
        proxy._hub_connected = False

    monkeypatch.setattr(proxy, "_send_cmd_frame", _send)

    ok = proxy.erase_configuration(timeout=1.0, settle_seconds=0.0)

    assert ok is False
    # Caches NOT wiped on failure (the hub may or may not have wiped
    # its own; the safe default is to keep ours until a successful
    # erase).
    assert proxy.state.devices == {0x01: {"name": "TV"}}
    assert proxy.state.activities == {0x65: {"name": "Watch TV"}}


def test_erase_configuration_timeout_returns_false(monkeypatch) -> None:
    """No response within timeout -- returns False, caches preserved."""

    proxy = _erase_proxy(monkeypatch)
    # _send does nothing; no ack ever arrives; no disconnect either.
    monkeypatch.setattr(proxy, "_send_cmd_frame", lambda *a, **kw: None)

    ok = proxy.erase_configuration(timeout=0.25, settle_seconds=0.0)

    assert ok is False
    assert proxy.state.devices == {0x01: {"name": "TV"}}


def test_erase_configuration_post_ack_disconnect_is_tolerated(
    monkeypatch,
) -> None:
    """A disconnect arriving AFTER the ack is the expected post-erase state.

    The hub commonly cycles the session after acking the erase. As
    long as the ack landed first, that disconnect must not be
    misclassified as failure.
    """

    proxy = _erase_proxy(monkeypatch)

    def _send(opcode: int, payload: bytes) -> None:
        # Ack first...
        proxy.notify_ack(0x0103, b"\x00")
        # ...then the hub drops the session.
        proxy._hub_connected = False

    monkeypatch.setattr(proxy, "_send_cmd_frame", _send)

    ok = proxy.erase_configuration(timeout=5.0, settle_seconds=0.0)

    assert ok is True
    assert proxy.state.devices == {}


def test_erase_configuration_rejected_by_the_hub_wipes_nothing(monkeypatch) -> None:
    """A non-zero STATUS_ACK is a rejection: the hub kept its configuration,
    so nothing local is wiped and a replace restore must not go on."""

    proxy = _erase_proxy(monkeypatch)

    def _send(opcode: int, payload: bytes) -> None:
        proxy.notify_ack(0x0103, b"\x04")

    monkeypatch.setattr(proxy, "_send_cmd_frame", _send)

    assert proxy.erase_configuration(timeout=5.0, settle_seconds=0.0) is False
    assert proxy.state.devices == {0x01: {"name": "TV"}}
    assert proxy.state.activity_favorites_order == {0x65: [(1, 1)]}


def test_erase_configuration_ignored_when_proxy_client_connected(
    monkeypatch,
) -> None:
    """The mirrored-app guard prevents fighting an active client."""

    proxy = _erase_proxy(monkeypatch)
    monkeypatch.setattr(proxy, "can_issue_commands", lambda: False)
    monkeypatch.setattr(
        proxy,
        "_send_cmd_frame",
        lambda *a, **kw: pytest.fail("send must not run when client is connected"),
    )

    ok = proxy.erase_configuration(timeout=5.0, settle_seconds=0.0)

    assert ok is False
    # Caches untouched.
    assert proxy.state.devices == {0x01: {"name": "TV"}}


def test_async_restore_backup_replace_mode_aborts_on_erase_failure() -> None:
    """If erase fails (timeout/disconnect), restore_hub_bundle is never reached."""

    from custom_components.sofabaton_x1s.hub import SofabatonHub

    hub = SofabatonHub.__new__(SofabatonHub)
    hub.entry_id = "entry-1"
    hub.name = "Sofabaton"
    hub.version = HUB_VERSION_X1S
    hub._proxy = MagicMock()
    hub._proxy.restore_hub_bundle = MagicMock(
        side_effect=AssertionError(
            "restore_hub_bundle must not be reached when erase fails"
        )
    )

    # Replace the executor-job call with a direct fail.
    class _FakeHass:
        async def async_add_executor_job(self, func, *args, **kwargs):
            # async_erase_configuration uses partial() so func is the
            # partial; calling it returns False (simulated erase failure).
            return func(*args, **kwargs)

    hub.hass = _FakeHass()
    hub._proxy.erase_configuration = MagicMock(return_value=False)

    bundle = {
        "kind": "hub_bundle",
        "schema_version": 5,
        "devices": [],
        "activities": [{"kind": "activity_backup"}],
    }

    from homeassistant.exceptions import HomeAssistantError

    with pytest.raises(HomeAssistantError, match="Hub erase failed"):
        _run(hub.async_restore_backup(bundle))

    hub._proxy.restore_hub_bundle.assert_not_called()
    hub._proxy.erase_configuration.assert_called_once()


def test_async_restore_backup_rejects_structural_before_erase() -> None:
    """A structural bundle must fail validation before the replace-mode erase
    wipes the destination hub."""

    from custom_components.sofabaton_x1s.hub import SofabatonHub

    hub = SofabatonHub.__new__(SofabatonHub)
    hub.entry_id = "entry-1"
    hub.name = "Sofabaton"
    hub.version = HUB_VERSION_X1S

    class _FakeHass:
        async def async_add_executor_job(self, func, *args, **kwargs):
            return func(*args, **kwargs)

    hub.hass = _FakeHass()
    hub._proxy = MagicMock()
    hub._proxy.erase_configuration = MagicMock(
        side_effect=AssertionError("erase must not run for a structural bundle")
    )
    hub._proxy.restore_hub_bundle = MagicMock(
        side_effect=AssertionError("restore must not run for a structural bundle")
    )

    bundle = {
        "kind": "hub_bundle",
        "schema_version": 5,
        "payload_profile": "structural",
        "devices": [],
        "activities": [{"kind": "activity_backup"}],
    }

    with pytest.raises(ValueError, match="structural cache bundles"):
        _run(hub.async_restore_backup(bundle))

    hub._proxy.erase_configuration.assert_not_called()
    hub._proxy.restore_hub_bundle.assert_not_called()


def test_async_restore_backup_runs_the_bundle_preflight_before_erase() -> None:
    """CR-L4a-1: a bundle the restore would refuse (a chain to a missing
    activity, an unknown class, ...) fails before the replace-mode erase."""

    from custom_components.sofabaton_x1s.hub import SofabatonHub

    hub = SofabatonHub.__new__(SofabatonHub)
    hub.entry_id = "entry-1"
    hub.name = "Sofabaton"
    hub.version = HUB_VERSION_X1S

    class _FakeHass:
        async def async_add_executor_job(self, func, *args, **kwargs):
            return func(*args, **kwargs)

    hub.hass = _FakeHass()
    hub._proxy = MagicMock()
    hub._proxy.preflight_restore_bundle = MagicMock(
        side_effect=ValueError("activity 0x66 chains to an activity missing from the bundle")
    )
    hub._proxy.erase_configuration = MagicMock(
        side_effect=AssertionError("erase must not run for a bundle the preflight refuses")
    )
    hub._proxy.restore_hub_bundle = MagicMock(
        side_effect=AssertionError("restore must not run for a bundle the preflight refuses")
    )

    bundle = {
        "kind": "hub_bundle",
        "schema_version": 5,
        "devices": [],
        "activities": [{"kind": "activity_backup"}],
    }

    with pytest.raises(ValueError, match="missing from the bundle"):
        _run(hub.async_restore_backup(bundle))

    hub._proxy.preflight_restore_bundle.assert_called_once_with(bundle)
    hub._proxy.erase_configuration.assert_not_called()
    hub._proxy.restore_hub_bundle.assert_not_called()


def test_async_restore_backup_replace_mode_proceeds_when_erase_succeeds() -> None:
    """Successful erase unblocks the bundle orchestrator."""

    from custom_components.sofabaton_x1s.hub import SofabatonHub

    hub = SofabatonHub.__new__(SofabatonHub)
    hub.entry_id = "entry-1"
    hub.name = "Sofabaton"
    hub.version = HUB_VERSION_X1S

    class _FakeHass:
        async def async_add_executor_job(self, func, *args, **kwargs):
            return func(*args, **kwargs)

    hub.hass = _FakeHass()
    hub._proxy = MagicMock()
    hub._proxy.erase_configuration = MagicMock(return_value=True)
    hub._proxy.restore_hub_bundle = MagicMock(
        return_value={
            "status": "success",
            "device_id_map": {},
            "restored_devices": [],
            "restored_activities": [],
        }
    )

    hub.async_refresh_hub_cache = AsyncMock(return_value={})
    hub._async_persist_cache_if_enabled = AsyncMock(return_value=True)

    bundle = {
        "kind": "hub_bundle",
        "schema_version": 5,
        "devices": [],
        "activities": [{"kind": "activity_backup"}],
    }

    result = _run(hub.async_restore_backup(bundle))

    assert result["status"] == "success"
    assert result["cache_warmed"] is True
    hub._proxy.erase_configuration.assert_called_once()
    hub._proxy.restore_hub_bundle.assert_called_once()
    hub.async_refresh_hub_cache.assert_awaited_once()
    hub._async_persist_cache_if_enabled.assert_awaited_once()


def test_async_restore_backup_replace_mode_restores_hub_name_from_bundle() -> None:
    from custom_components.sofabaton_x1s.hub import SofabatonHub

    hub = SofabatonHub.__new__(SofabatonHub)
    hub.entry_id = "entry-1"
    hub.name = "Factory Default"
    hub.version = HUB_VERSION_X1S
    hub.async_set_hub_name = AsyncMock(return_value=True)

    class _FakeHass:
        async def async_add_executor_job(self, func, *args, **kwargs):
            return func(*args, **kwargs)

    hub.hass = _FakeHass()
    hub._proxy = MagicMock()
    hub._proxy.erase_configuration = MagicMock(return_value=True)
    hub._proxy.restore_hub_bundle = MagicMock(
        return_value={
            "status": "success",
            "device_id_map": {},
            "restored_devices": [],
            "restored_activities": [],
        }
    )

    hub.async_refresh_hub_cache = AsyncMock(return_value={})
    hub._async_persist_cache_if_enabled = AsyncMock(return_value=True)

    bundle = {
        "kind": "hub_bundle",
        "schema_version": 5,
        "hub": {"name": "Living Room Hub"},
        "devices": [],
        "activities": [{"kind": "activity_backup"}],
    }

    result = _run(hub.async_restore_backup(bundle))

    assert result["status"] == "success"
    assert result["hub_name"] == "Living Room Hub"
    assert result["hub_name_restored"] is True
    hub.async_set_hub_name.assert_awaited_once_with("Living Room Hub")


def test_async_restore_backup_replace_mode_restores_same_hub_name_without_identity_sync() -> None:
    from custom_components.sofabaton_x1s.hub import SofabatonHub

    hub = SofabatonHub.__new__(SofabatonHub)
    hub.entry_id = "entry-1"
    hub.name = "X1 - test"
    hub.version = HUB_VERSION_X1S
    hub.async_set_hub_name = AsyncMock(return_value=True)

    class _FakeHass:
        async def async_add_executor_job(self, func, *args, **kwargs):
            return func(*args, **kwargs)

    hub.hass = _FakeHass()
    hub._proxy = MagicMock()
    hub._proxy.get_banner_info = MagicMock(return_value={"name": "X1 - test"})
    hub._proxy.erase_configuration = MagicMock(return_value=True)
    hub._proxy.restore_hub_bundle = MagicMock(
        return_value={
            "status": "success",
            "device_id_map": {},
            "restored_devices": [],
            "restored_activities": [],
        }
    )

    hub.async_refresh_hub_cache = AsyncMock(return_value={})
    hub._async_persist_cache_if_enabled = AsyncMock(return_value=True)

    bundle = {
        "kind": "hub_bundle",
        "schema_version": 5,
        "hub": {"name": "X1 - test"},
        "devices": [],
        "activities": [{"kind": "activity_backup"}],
    }
    progress_events: list[dict[str, Any]] = []

    result = _run(
        hub.async_restore_backup(
            bundle,
            replace_mode=True,
            progress_callback=lambda **payload: progress_events.append(dict(payload)),
        )
    )

    assert result["status"] == "success"
    assert result["_progress_completed_steps"] == 4
    assert result["_progress_total_steps"] == 4
    assert result["hub_name"] == "X1 - test"
    assert result["hub_name_restored"] is True
    hub.async_set_hub_name.assert_awaited_once_with("X1 - test", sync_identity=False)


def test_async_restore_backup_replace_mode_progress_counts_include_restored_steps() -> None:
    from custom_components.sofabaton_x1s.hub import SofabatonHub

    hub = SofabatonHub.__new__(SofabatonHub)
    hub.entry_id = "entry-1"
    hub.name = "Factory Default"
    hub.version = HUB_VERSION_X1S
    hub.async_set_hub_name = AsyncMock(return_value=True)

    class _FakeHass:
        async def async_add_executor_job(self, func, *args, **kwargs):
            return func(*args, **kwargs)

    hub.hass = _FakeHass()
    hub._proxy = MagicMock()
    hub._proxy.erase_configuration = MagicMock(return_value=True)
    hub._proxy.restore_hub_bundle = MagicMock(
        return_value={
            "status": "success",
            "device_id_map": {"1": 11},
            "restored_devices": [{"source_device_id": 1, "device_id": 11}],
            "restored_activities": [],
        }
    )

    hub.async_refresh_hub_cache = AsyncMock(return_value={})
    hub._async_persist_cache_if_enabled = AsyncMock(return_value=True)

    bundle = {
        "kind": "hub_bundle",
        "schema_version": 5,
        "hub": {"name": "Living Room Hub"},
        "devices": [{"device": {"device_id": 1}}],
        "activities": [],
    }
    progress_events: list[dict[str, Any]] = []

    result = _run(
        hub.async_restore_backup(
            bundle,
            replace_mode=True,
            progress_callback=lambda **payload: progress_events.append(dict(payload)),
        )
    )

    assert result["status"] == "success"
    assert result["_progress_completed_steps"] == 5
    assert result["_progress_total_steps"] == 5
    rename_event = next(
        event for event in progress_events if event["message"] == "Restored hub name."
    )
    assert rename_event["completed_steps"] == 4
    warmed_event = next(event for event in progress_events if event["message"] == "Hub cache warmed.")
    assert warmed_event["completed_steps"] == 5
    assert warmed_event["total_steps"] == 5
    # The remotes are told last, after the hub name and the cache warm.
    assert progress_events[-1]["phase"] == "remote_sync"
    assert progress_events[-1]["completed_steps"] == 5
    assert progress_events[-1]["total_steps"] == 5


def test_async_restore_backup_syncs_the_remotes_once_after_everything() -> None:
    """Issue #307: the remote used to start syncing at the end of the
    bundle, while HA still wrote the hub name and warmed the cache. The
    restore now holds one write batch from before the erase to after the
    warm, so the one trigger (end_write_batch) is the last thing it sends."""

    from custom_components.sofabaton_x1s.hub import SofabatonHub

    hub = SofabatonHub.__new__(SofabatonHub)
    hub.entry_id = "entry-1"
    hub.name = "Factory Default"
    hub.version = HUB_VERSION_X1S
    calls: list[str] = []

    class _FakeHass:
        async def async_add_executor_job(self, func, *args, **kwargs):
            return func(*args, **kwargs)

    async def _set_hub_name(*_a, **_kw):
        calls.append("set_hub_name")
        return True

    async def _refresh_hub_cache(*_a, **_kw):
        calls.append("cache_warm")
        return {}

    hub.hass = _FakeHass()
    hub._proxy = MagicMock()
    hub._proxy.begin_write_batch = MagicMock(side_effect=lambda: calls.append("begin_write_batch"))
    hub._proxy.erase_configuration = MagicMock(side_effect=lambda **_kw: calls.append("erase") or True)
    hub._proxy.restore_hub_bundle = MagicMock(
        side_effect=lambda **_kw: calls.append("restore_hub_bundle")
        or {"status": "success", "device_id_map": {"1": 11}, "restored_devices": [{"device_id": 11}], "restored_activities": []}
    )
    hub._proxy.end_write_batch = MagicMock(
        side_effect=lambda: calls.append("end_write_batch") or {"remote_sync": "sent", "remote_sync_requests": 1, "origins": []}
    )
    hub.async_set_hub_name = _set_hub_name
    hub.async_refresh_hub_cache = _refresh_hub_cache
    hub._async_persist_cache_if_enabled = AsyncMock(return_value=True)
    bundle = {
        "kind": "hub_bundle",
        "schema_version": 5,
        "hub": {"name": "Living Room Hub"},
        "devices": [{"device": {"device_id": 1}}],
        "activities": [],
    }

    result = _run(hub.async_restore_backup(bundle, replace_mode=True))

    assert result["status"] == "success"
    assert calls == ["begin_write_batch", "erase", "restore_hub_bundle", "set_hub_name", "cache_warm", "end_write_batch"]


def test_async_restore_backup_closes_the_batch_when_the_erase_fails() -> None:
    from homeassistant.exceptions import HomeAssistantError

    from custom_components.sofabaton_x1s.hub import SofabatonHub

    hub = SofabatonHub.__new__(SofabatonHub)
    hub.entry_id = "entry-1"
    hub.name = "Factory Default"
    hub.version = HUB_VERSION_X1S

    class _FakeHass:
        async def async_add_executor_job(self, func, *args, **kwargs):
            return func(*args, **kwargs)

    hub.hass = _FakeHass()
    hub._proxy = MagicMock()
    hub._proxy.erase_configuration = MagicMock(return_value=False)
    hub._proxy.end_write_batch = MagicMock(return_value={"remote_sync": "not_needed"})
    bundle = {"kind": "hub_bundle", "schema_version": 5, "devices": [{"device": {"device_id": 1}}], "activities": []}

    with pytest.raises(HomeAssistantError):
        _run(hub.async_restore_backup(bundle, replace_mode=True))

    hub._proxy.begin_write_batch.assert_called_once()
    hub._proxy.end_write_batch.assert_called_once()
    hub._proxy.restore_hub_bundle.assert_not_called()


def test_async_restore_backup_cache_warm_failure_keeps_restore_success() -> None:
    """A failed post-restore cache warm must not fail the restore itself."""

    from custom_components.sofabaton_x1s.hub import SofabatonHub

    hub = SofabatonHub.__new__(SofabatonHub)
    hub.entry_id = "entry-1"
    hub.name = "Sofabaton"
    hub.version = HUB_VERSION_X1S
    hub._log = MagicMock()

    class _FakeHass:
        async def async_add_executor_job(self, func, *args, **kwargs):
            return func(*args, **kwargs)

    hub.hass = _FakeHass()
    hub._proxy = MagicMock()
    hub._proxy.restore_hub_bundle = MagicMock(
        return_value={
            "status": "success",
            "device_id_map": {},
            "restored_devices": [],
            "restored_activities": [],
        }
    )
    hub.async_refresh_hub_cache = AsyncMock(side_effect=RuntimeError("hub went away"))
    hub._async_persist_cache_if_enabled = AsyncMock(return_value=True)

    bundle = {
        "kind": "hub_bundle",
        "schema_version": 5,
        "devices": [],
        "activities": [],
    }

    result = _run(hub.async_restore_backup(bundle, replace_mode=False))

    assert result["status"] == "success"
    assert result["cache_warmed"] is False
    hub._async_persist_cache_if_enabled.assert_not_awaited()


def test_async_restore_backup_merge_mode_skips_hub_name_restore() -> None:
    from custom_components.sofabaton_x1s.hub import SofabatonHub

    hub = SofabatonHub.__new__(SofabatonHub)
    hub.entry_id = "entry-1"
    hub.name = "Factory Default"
    hub.version = HUB_VERSION_X1S
    hub.async_set_hub_name = AsyncMock(return_value=True)

    class _FakeHass:
        async def async_add_executor_job(self, func, *args, **kwargs):
            return func(*args, **kwargs)

    hub.hass = _FakeHass()
    hub._proxy = MagicMock()
    hub._proxy.erase_configuration = MagicMock(return_value=True)
    hub._proxy.restore_hub_bundle = MagicMock(
        return_value={
            "status": "success",
            "device_id_map": {},
            "restored_devices": [],
            "restored_activities": [],
        }
    )
    hub.async_refresh_hub_cache = AsyncMock(return_value={})
    hub._async_persist_cache_if_enabled = AsyncMock(return_value=True)

    bundle = {
        "kind": "hub_bundle",
        "schema_version": 5,
        "hub": {"name": "Living Room Hub"},
        "devices": [],
        "activities": [{"kind": "activity_backup"}],
    }

    result = _run(hub.async_restore_backup(bundle, replace_mode=False))

    assert result["status"] == "success"
    assert result["cache_warmed"] is True
    assert "hub_name_restored" not in result
    hub.async_set_hub_name.assert_not_awaited()


def test_async_restore_backup_merge_mode_skips_erase_even_with_activities() -> None:
    """Explicit merge mode bypasses erase and restores the bundle additively."""

    from custom_components.sofabaton_x1s.hub import SofabatonHub

    hub = SofabatonHub.__new__(SofabatonHub)
    hub.entry_id = "entry-1"
    hub.name = "Sofabaton"
    hub.version = HUB_VERSION_X1S

    class _FakeHass:
        async def async_add_executor_job(self, func, *args, **kwargs):
            return func(*args, **kwargs)

    hub.hass = _FakeHass()
    hub._proxy = MagicMock()
    hub._proxy.erase_configuration = MagicMock(return_value=True)
    hub._proxy.restore_hub_bundle = MagicMock(
        return_value={"status": "success", "device_id_map": {}, "restored_devices": [], "restored_activities": []}
    )
    hub.async_refresh_hub_cache = AsyncMock(return_value={})
    hub._async_persist_cache_if_enabled = AsyncMock(return_value=True)

    bundle = {
        "kind": "hub_bundle",
        "schema_version": 5,
        "devices": [],
        "activities": [{"kind": "activity_backup"}],
    }

    result = _run(hub.async_restore_backup(bundle, replace_mode=False))

    assert result["status"] == "success"
    hub._proxy.erase_configuration.assert_not_called()
    hub._proxy.restore_hub_bundle.assert_called_once()


# ---------------------------------------------------------------------------
# Preflight covers activities (review of ce9f205, P1)
# ---------------------------------------------------------------------------


def _bundle_with_activity(activity: dict[str, Any], *, devices=None) -> dict[str, Any]:
    return {
        "kind": "hub_bundle",
        "schema_version": 5,
        "devices": list(devices if devices is not None else [_device_payload(source_device_id=7)]),
        "activities": [activity],
    }


@pytest.mark.parametrize(
    ("mutate", "match"),
    [
        (lambda a: a.update(schema_version=999), "schema_version must be"),
        (lambda a: a.update(kind="device_backup"), "kind == 'activity_backup'"),
        (lambda a: a.__setitem__("device", "not a dict"), "'device' block"),
        (lambda a: a["device"].pop("entity_type"), "entity_type='activity'"),
        # A macro step on a device that is not in the bundle can never resolve.
        (lambda a: a["macros"][0]["steps"].append({"device_id": 0x20, "command_id": 1}),
         "missing the following source device ids"),
        # A power-off step chaining to an activity that is not in the bundle.
        (lambda a: a["macros"][0]["steps"].append({"device_id": 0x70, "command_id": 1}),
         "references other activities"),
    ],
    ids=["schema", "kind", "device_block", "entity_type", "device_ref", "activity_ref"],
)
def test_preflight_rejects_bad_activities_before_any_write(monkeypatch, mutate, match) -> None:
    """Every activity check restore_activity makes runs in the preflight.

    Before this, an activity the restore would refuse passed the preflight
    and failed only after a replacing restore had erased the hub.
    """

    proxy = _proxy(monkeypatch)
    writes: list[str] = []
    _stub_device_restore(monkeypatch, proxy, lambda **kw: writes.append("device") or {"status": "success", "device_id": 0x17})
    monkeypatch.setattr(proxy, "restore_activity", lambda **kw: writes.append("activity") or {"status": "success", "activity_id": 0x66})
    activity = _activity_payload(source_activity_id=0x65, macro_steps=[{"device_id": 7, "command_id": 1}])
    mutate(activity)
    bundle = _bundle_with_activity(activity)

    with pytest.raises(ValueError, match=match):
        proxy.preflight_restore_bundle(bundle)
    with pytest.raises(ValueError, match=match):
        proxy.restore_hub_bundle(bundle)
    assert writes == []


def test_preflight_resolves_references_against_the_bundle(monkeypatch) -> None:
    """References to bundle devices are fine; a reference to another
    activity is refused even when the bundle carries it (L-B25, CR-F3-19);
    a device with source id 0 is skipped by the restore and so does not
    count as a reference target."""

    proxy = _proxy(monkeypatch)
    plain = _activity_payload(source_activity_id=0x66, macro_steps=[{"device_id": 7, "command_id": 1}])
    assert proxy.preflight_restore_bundle(_bundle_with_activity(plain)) == {"devices": 1, "activities": 1}

    caller = _activity_payload(source_activity_id=0x65, macro_steps=[{"device_id": 0x66, "command_id": 1}])
    chained = _bundle_with_activity(caller)
    chained["activities"].append(plain)
    with pytest.raises(ValueError, match="references other activities"):
        proxy.preflight_restore_bundle(chained)

    zero = _bundle_with_activity(plain, devices=[_device_payload(source_device_id=0)])
    with pytest.raises(ValueError, match="missing the following source device ids"):
        proxy.preflight_restore_bundle(zero)


def test_restore_activity_still_validates_standalone(monkeypatch) -> None:
    """The extracted checks keep guarding the standalone entry point."""

    proxy = _proxy(monkeypatch)
    activity = _activity_payload(source_activity_id=0x65, macro_steps=[{"device_id": 7, "command_id": 1}])
    with pytest.raises(ValueError, match="missing the following source device ids"):
        proxy.restore_activity(payload=activity, device_id_map={})
    chained = _activity_payload(source_activity_id=0x65, macro_steps=[{"device_id": 0x66, "command_id": 1}])
    with pytest.raises(ValueError, match="references other activities"):
        proxy.restore_activity(payload=chained, device_id_map={})


def test_a_failed_bundle_restore_still_syncs_the_remotes_when_something_landed(monkeypatch) -> None:
    proxy = _proxy(monkeypatch)
    monkeypatch.setattr(proxy, "_refresh_destination_catalog", lambda timeout=5.0: None)
    syncs: list[int] = []
    monkeypatch.setattr(proxy, "resync_remote", lambda *a, **kw: syncs.append(1) or True)
    bundle = {
        "kind": "hub_bundle",
        "schema_version": 5,
        "devices": [_device_payload(source_device_id=7), _device_payload(source_device_id=8)],
        "activities": [],
    }

    # Device 7 lands, device 8 fails: the remotes must learn about 7.
    outcomes = iter([({"status": "success", "device_id": 0x17}, None), (None, None)])
    monkeypatch.setattr(proxy, "_restore_device_outcome", lambda payload: next(outcomes))
    result = proxy.restore_hub_bundle(bundle)
    assert result["failed_at"] == ["device", 8] and syncs == [1]

    # The first device fails and nothing landed: no trigger.
    syncs.clear()
    monkeypatch.setattr(proxy, "_restore_device_outcome", lambda payload: (None, None))
    result = proxy.restore_hub_bundle(bundle)
    assert result["failed_at"] == ["device", 7] and syncs == []


def test_restore_catalog_refreshes_add_no_listeners_and_run_once_per_bundle(monkeypatch) -> None:
    proxy = _proxy(monkeypatch)
    reads: list[str] = []
    monkeypatch.setattr(proxy, "request_devices", lambda: reads.append("devices") or False)
    monkeypatch.setattr(proxy, "request_activities", lambda: reads.append("activities") or False)
    before = sum(len(v) for v in proxy._burst.listeners.values())

    for _ in range(5):
        proxy._refresh_destination_catalog(timeout=0.01)
    assert sum(len(v) for v in proxy._burst.listeners.values()) - before <= 2

    reads.clear()
    calls: list[int] = []

    def _outcome(payload):
        proxy._refresh_destination_catalog(timeout=0.01)  # what each device create does
        calls.append(1)
        return {"status": "success", "device_id": 0x10 + len(calls)}, None

    monkeypatch.setattr(proxy, "_restore_device_outcome", _outcome)
    monkeypatch.setattr(proxy, "resync_remote", lambda *a, **kw: True)
    proxy.restore_hub_bundle({
        "kind": "hub_bundle",
        "schema_version": 5,
        "devices": [_device_payload(source_device_id=7), _device_payload(source_device_id=8)],
        "activities": [],
    })
    assert len(calls) == 2 and reads == ["devices", "activities"]
    assert not proxy._bundle_catalog_fresh


def test_a_full_backup_drops_steps_into_devices_the_hub_no_longer_has() -> None:
    from custom_components.sofabaton_x1s.lib import backup_export as bx

    def _activity_with_steps() -> dict:
        return {
            "kind": "activity_backup",
            "device": {"device_id": 101, "name": "Watch TV"},
            "macros": [{"button_id": 198, "steps": [
                {"device_id": 1, "command_id": 5},
                {"device_id": 9, "command_id": 5},    # device 9 is gone
                {"device_id": 0xFF, "command_id": 0xFF, "delay": 3},
            ]}],
        }

    devices = [{"kind": "device_backup", "device": {"device_id": 1}, "complete": True}]
    full = bx.assemble_hub_bundle(
        device_payloads=devices, activity_payloads=[_activity_with_steps()], hub_info={},
    )
    assert [s["device_id"] for s in full["activities"][0]["macros"][0]["steps"]] == [1, 0xFF]
    assert full["skipped_macro_steps"] == 1

    # The structural projection is the editor's baseline: hub truth, untouched.
    structural = bx.assemble_hub_bundle(
        device_payloads=devices, activity_payloads=[_activity_with_steps()], hub_info={},
        payload_profile=bx.PAYLOAD_PROFILE_STRUCTURAL,
    )
    assert len(structural["activities"][0]["macros"][0]["steps"]) == 3
    assert "skipped_macro_steps" not in structural


def test_a_device_whose_power_is_set_up_by_idle_behaviour_keeps_its_macros() -> None:
    # Bench 2026-09-30 (CR-L2-5): a device created through Add device keeps
    # the record-tail power byte 0 after its power is set up; the idle byte
    # (modes 1-3) is what says so.
    from custom_components.sofabaton_x1s.lib.devices import DeviceConfig

    proxy = X1Proxy("127.0.0.1", proxy_enabled=False, diag_dump=False, diag_parse=False,
                    hub_version=HUB_VERSION_X1S)
    tail_zero = DeviceConfig(name="Lamp", brand="", device_id=5, power_mode=0)
    tail_one = DeviceConfig(name="TV", brand="", device_id=6, power_mode=1)

    proxy._idle_behavior_values[5] = 1
    assert proxy._device_power_set_up(5, tail_zero) is True     # set up via the idle byte
    proxy._idle_behavior_values[5] = 0
    assert proxy._device_power_set_up(5, tail_zero) is False    # never set up: placeholders
    assert proxy._device_power_set_up(6, tail_one) is True      # existing hub devices, as before


def _rf_device_payload(*, with_signal_data: bool) -> dict[str, Any]:
    """An RF device as exported before RF codes were mapped (no class
    name, code 0x1D), with or without its command records."""

    payload = _device_payload(source_device_id=9, name="Screen")
    payload["device"] = {"device_id": 9, "name": "Screen", "device_class": None, "device_class_code": 0x1D}
    row: dict[str, Any] = {"command_id": 1, "name": "Down"}
    if with_signal_data:
        row["restore_data"] = {
            "transport": "hub_code_record",
            "library_type": 0x1D,
            "command_code": "00 00 00 00 00 00",
            "data_hex": "aa bb cc",
        }
    payload["commands"] = [row]
    return payload


def test_preflight_accepts_an_rf_device_with_its_command_records(monkeypatch) -> None:
    """An RF device used to come out class-less, which refused the whole
    hub restore in the preflight."""

    proxy = _proxy(monkeypatch)
    plain = _activity_payload(source_activity_id=0x66, macro_steps=[{"device_id": 7, "command_id": 1}])
    devices = [_device_payload(source_device_id=7), _rf_device_payload(with_signal_data=True)]

    assert proxy.preflight_restore_bundle(_bundle_with_activity(plain, devices=devices)) == {
        "devices": 2,
        "activities": 1,
    }


def test_preflight_refuses_an_rf_device_backed_up_without_its_signal_data(monkeypatch) -> None:
    """Backups taken before RF was classified hold only command labels for
    an RF device; nothing can rebuild those commands, so the refusal names
    what is missing instead of an unknown class."""

    proxy = _proxy(monkeypatch)
    plain = _activity_payload(source_activity_id=0x66, macro_steps=[{"device_id": 7, "command_id": 1}])
    devices = [_device_payload(source_device_id=7), _rf_device_payload(with_signal_data=False)]

    with pytest.raises(ValueError, match="rf_433mhz devices needs command restore metadata"):
        proxy.preflight_restore_bundle(_bundle_with_activity(plain, devices=devices))
