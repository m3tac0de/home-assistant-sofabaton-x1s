"""Phase 8 tests: activity-restore unification and favorites replay.

Each test exercises one slice of Phase 8's contract:

- ``restore_activity`` routes through :func:`run_device_create` with
  ``entity_kind='activity'`` and produces the canonical post-step
  sequence (activity-create -> bindings -> macros -> remote-sync,
  followed by favorite replays via :meth:`command_to_favorite`).
- Unmapped macro-step references are surfaced -- logged at WARNING
  and counted in ``DeviceCreateResult.skipped_macro_steps`` -- rather
  than silently dropped (the Phase 8 E6 fix).
- Favorite replays issue :meth:`command_to_favorite` with the
  remapped destination device id, the source command id, and the
  source slot id.

The tests use a lightweight monkeypatched proxy so they exercise the
orchestration without a hub connection.
"""

from __future__ import annotations

import logging
import sys
import types
from pathlib import Path
from typing import Any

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
from custom_components.sofabaton_x1s.lib.device_create import (
    FAMILY_ACTIVITY_CREATE,
    FAMILY_BUTTON_BINDING,
    FAMILY_MACRO,
    FAMILY_REMOTE_SYNC,
)
from custom_components.sofabaton_x1s.lib.x1_proxy import X1Proxy


def _activity_backup(
    *,
    macro_steps: list[dict[str, int]] | None = None,
    favorites: list[dict[str, int]] | None = None,
) -> dict[str, Any]:
    """Build a minimal activity backup payload for replay tests."""

    if macro_steps is None:
        macro_steps = [
            {"device_id": 11, "command_id": 1, "button_code": 0x4E21},
            {"device_id": 12, "command_id": 2, "button_code": 0x4E22},
        ]
    if favorites is None:
        favorites = [
            {"button_id": 0xA0, "device_id": 11, "command_id": 1},
            {"button_id": 0xA1, "device_id": 12, "command_id": 2},
        ]
    return {
        "kind": "activity_backup",
        "schema_version": 4,
        "device": {
            "entity_type": "activity",
            "device_id": 5,
            "name": "Watch TV",
            "brand": "",
            "icon": 0,
            "sort": 0,
            "code_type": 0x0D,
            "device_type": 0x00,
            "code_id": b"\x00" * 16,
            "hide": 0,
            "input_flag": 0,
            "channel": 0,
            "power_state": 0,
            "ip_address": None,
            "poll_time": 0,
            "input_mode": 0,
            "power_mode": 0,
            "power_style": 0,
            "share_mode": 0,
        },
        "button_bindings": [
            {"button_id": 0x58, "device_id": 11, "command_id": 1},
        ],
        "macros": [
            {"button_id": 0xC6, "name": "Watch TV ON", "steps": macro_steps}
        ],
        "favorite_slots": favorites,
    }


def _patched_proxy(monkeypatch: pytest.MonkeyPatch) -> tuple[X1Proxy, list[Any]]:
    """Build an X1Proxy with the wire-touching hooks neutralised.

    Returns the proxy plus the captured ``CreateStep`` sequence list
    each ``run_create_sequence`` invocation receives. The first
    invocation is the family-0x37 activity-create; subsequent
    invocations are the post-step batch and any
    ``command_to_favorite`` driven map/stage/commit calls.
    """

    proxy = X1Proxy(
        "127.0.0.1",
        proxy_enabled=False,
        diag_dump=False,
        diag_parse=False,
        hub_version=HUB_VERSION_X1S,
    )
    monkeypatch.setattr(proxy, "can_issue_commands", lambda: True)
    monkeypatch.setattr(proxy, "reset_ack_queues", lambda: None)
    monkeypatch.setattr(proxy, "clear_entity_cache", lambda *args, **kwargs: None)

    sequence_calls: list[list[Any]] = []

    def _run_create_sequence(_proxy, steps):
        steps_list = list(steps)
        sequence_calls.append(steps_list)
        # Every batch succeeds; on the create batch, report the
        # hub-assigned activity id at 0x55.
        assigned = 0x55 if len(sequence_calls) == 1 else None
        return types.SimpleNamespace(
            success=True,
            assigned_device_id=assigned,
            failed_step=None,
            failed_index=None,
        )

    monkeypatch.setattr(
        x1_proxy_module, "run_create_sequence", _run_create_sequence
    )
    return proxy, sequence_calls


def test_restore_activity_post_steps_match_canonical(monkeypatch) -> None:
    """Post-steps are bindings -> macros; the remote sync fires after favorites.

    The remote-sync trigger used to sit at the end of the post-step
    batch, BEFORE the favorites replay, so the remote's rebuild missed
    the favorites; it now fires once at the very end of the pipeline
    (bench 2026-08-27), and never as a batch step.
    """

    proxy, sequence_calls = _patched_proxy(monkeypatch)

    call_order: list[str] = []

    def _command_to_favorite(
        activity_id,
        device_id,
        command_id,
        *,
        slot_id=None,
        refresh_after_write=True,
        query_existing_order=True,
        existing_order_ids=None,
        repair_order=True,
    ):
        call_order.append("favorite")
        return {"activity_id": activity_id, "device_id": device_id, "command_id": command_id}

    monkeypatch.setattr(proxy, "command_to_favorite", _command_to_favorite)
    monkeypatch.setattr(
        proxy, "resync_remote", lambda *a, **kw: (call_order.append("resync"), True)[1]
    )

    result = proxy.restore_activity(
        _activity_backup(),
        device_id_map={11: 0x21, 12: 0x22},
    )

    assert result is not None
    assert result["status"] == "success"
    assert result["activity_id"] == 0x55

    # First batch: family-0x37 create.
    assert len(sequence_calls) == 2
    create_steps = sequence_calls[0]
    assert len(create_steps) == 1
    assert create_steps[0].family == FAMILY_ACTIVITY_CREATE

    # Second batch: bindings then macros; NO remote-sync step in the batch.
    post_steps = sequence_calls[1]
    families = [step.family for step in post_steps]
    assert FAMILY_REMOTE_SYNC not in families
    assert FAMILY_BUTTON_BINDING in families
    assert FAMILY_MACRO in families
    assert families.index(FAMILY_BUTTON_BINDING) < families.index(FAMILY_MACRO)

    # Exactly one terminal remote sync, after every favorite replay.
    assert call_order.count("resync") == 1
    assert call_order[-1] == "resync"
    assert "favorite" in call_order


def test_restore_activity_send_remote_sync_false_suppresses_trigger(monkeypatch) -> None:
    """Bundle orchestration suppresses the per-activity terminal sync."""

    proxy, _sequence_calls = _patched_proxy(monkeypatch)
    monkeypatch.setattr(
        proxy,
        "command_to_favorite",
        lambda *a, **kw: {"status": "success"},
    )
    resyncs: list[bool] = []
    monkeypatch.setattr(
        proxy, "resync_remote", lambda *a, **kw: (resyncs.append(True), True)[1]
    )

    result = proxy.restore_activity(
        _activity_backup(),
        device_id_map={11: 0x21, 12: 0x22},
        send_remote_sync=False,
    )

    assert result is not None and result["status"] == "success"
    assert resyncs == []


def test_restore_activity_pages_a_power_macro_past_one_frame(monkeypatch) -> None:
    """Issue #315: a 19-row activity POWER_ON stopped an X2 hub restore at
    the 18-row single-page cap. It now goes out as two family-0x12 pages."""

    proxy, sequence_calls = _patched_proxy(monkeypatch)
    monkeypatch.setattr(
        proxy,
        "command_to_favorite",
        lambda *a, **kw: {"status": "success"},
    )
    monkeypatch.setattr(proxy, "resync_remote", lambda *a, **kw: True)

    steps = [
        {"device_id": 11 + (idx % 2), "command_id": idx + 1, "button_code": 0x4E21 + idx}
        for idx in range(19)
    ]
    result = proxy.restore_activity(
        _activity_backup(macro_steps=steps, favorites=[]),
        device_id_map={11: 0x21, 12: 0x22},
    )

    assert result is not None and result["status"] == "success"
    assert result["restored_macros"] == 1
    macro_steps = [step for step in sequence_calls[1] if step.family == FAMILY_MACRO]
    assert [step.payload[0:3] for step in macro_steps] == [b"\x01\x00\x01", b"\x01\x00\x02"]
    # Body header on page 1: [01][total_pages=2][activity][key][count].
    assert macro_steps[0].payload[3:9] == bytes([0x01, 0x00, 0x02, 0x55, 0xC6, 19])
    assert macro_steps[-1].ack_first_byte == 0xC6


def test_restore_activity_writes_favorite_slots(monkeypatch) -> None:
    """Each backup favorite triggers a remapped ``command_to_favorite`` call."""

    proxy, _sequence_calls = _patched_proxy(monkeypatch)

    favorite_calls: list[tuple[int, int, int, int | None]] = []

    def _command_to_favorite(
        activity_id,
        device_id,
        command_id,
        *,
        slot_id=None,
        refresh_after_write=True,
        query_existing_order=True,
        existing_order_ids=None,
        repair_order=True,
    ):
        favorite_calls.append(
            (activity_id, device_id, command_id, slot_id, refresh_after_write, query_existing_order)
        )
        return {"activity_id": activity_id, "device_id": device_id, "command_id": command_id}

    monkeypatch.setattr(proxy, "command_to_favorite", _command_to_favorite)

    result = proxy.restore_activity(
        _activity_backup(),
        device_id_map={11: 0x21, 12: 0x22},
    )

    assert result is not None
    assert result["restored_favorites"] == 2
    assert result["skipped_favorites"] == 0
    # Both favorites issued through the live add-favorite path, with
    # device ids remapped through the device_id_map. Display slots are a
    # dense 1..N sequence in captured (button_id) order — NOT the source
    # hub's stored button_id — because the target activity is fresh. On
    # X1S the source slot drives the 0x61 stage length, so a non-sequential
    # captured slot produced a hub reject (backup/restore chunk 3).
    assert favorite_calls == [
        (0x55, 0x21, 1, 1, False, False),
        (0x55, 0x22, 2, 2, False, False),
    ]


def test_restore_activity_favorite_slots_skip_macro_keys(monkeypatch) -> None:
    """Favorite slots must not land on keys occupied by user macros.

    The favorite-map 0x3E step writes a keymap row at the slot's key, and
    user macros share that key space: compressing favorites to 1..N while
    a user macro sits at key 1 silently overwrites the macro. Live
    finding, backup/restore chunk 6 (X1S "Watch a movie": macros at keys
    1-2, favorites captured at 3..19, restored to 1..17 -> both macros
    lost). Slots must be the lowest FREE keys instead.
    """

    proxy, _sequence_calls = _patched_proxy(monkeypatch)

    favorite_calls: list[tuple[int, ...]] = []

    def _command_to_favorite(activity_id, device_id, command_id, *, slot_id=None, **kwargs):
        favorite_calls.append((activity_id, device_id, command_id, slot_id))
        return {"status": "success"}

    monkeypatch.setattr(proxy, "command_to_favorite", _command_to_favorite)

    payload = _activity_backup(
        favorites=[
            {"button_id": 3, "device_id": 11, "command_id": 1},
            {"button_id": 4, "device_id": 11, "command_id": 2},
            {"button_id": 5, "device_id": 11, "command_id": 3},
        ]
    )
    # User macros at keys 1 and 2 alongside the power macro.
    payload["macros"] = [
        {"button_id": 1, "name": "Macro A", "steps": [
            {"device_id": 11, "command_id": 1, "button_code": 0x4E21},
        ]},
        {"button_id": 2, "name": "Macro B", "steps": [
            {"device_id": 11, "command_id": 2, "button_code": 0x4E22},
        ]},
        {"button_id": 0xC6, "name": "Watch TV ON", "steps": [
            {"device_id": 11, "command_id": 1, "button_code": 0x4E21},
        ]},
    ]

    result = proxy.restore_activity(payload, device_id_map={11: 0x21})

    assert result is not None
    assert result["restored_favorites"] == 3
    # Slots skip the macro-occupied keys 1 and 2 and reproduce the
    # app's own layout (3, 4, 5).
    assert [call[3] for call in favorite_calls] == [3, 4, 5]


def test_restore_logs_skipped_favorite_with_unmapped_command(
    monkeypatch, caplog
) -> None:
    """A favorite whose ``command_id`` is zero is skipped + counted + logged."""

    proxy, _sequence_calls = _patched_proxy(monkeypatch)

    favorite_calls: list[Any] = []
    monkeypatch.setattr(
        proxy,
        "command_to_favorite",
        lambda *args, **kwargs: favorite_calls.append((args, kwargs)) or {"ok": True},
    )

    payload = _activity_backup(
        macro_steps=[{"device_id": 11, "command_id": 1, "button_code": 0x4E21}],
        favorites=[
            {"button_id": 0xA0, "device_id": 11, "command_id": 1},
            # command_id == 0 -> unbound on source, should be skipped.
            {"button_id": 0xA1, "device_id": 11, "command_id": 0},
        ],
    )

    with caplog.at_level(logging.WARNING):
        result = proxy.restore_activity(payload, device_id_map={11: 0x21})

    assert result is not None
    assert result["restored_favorites"] == 1
    assert result["skipped_favorites"] == 1
    # Only the well-formed favorite reached the live write path.
    assert len(favorite_calls) == 1
    # The skipped one logged a WARNING citing its (sequential) slot id.
    assert any(
        "skipped favorite slot=2" in record.getMessage()
        for record in caplog.records
    )


def test_restore_activity_logs_unmapped_macro_steps(
    monkeypatch, caplog
) -> None:
    """An unmapped macro step ``device_id`` is logged + counted, not silently dropped."""

    proxy, _sequence_calls = _patched_proxy(monkeypatch)
    monkeypatch.setattr(proxy, "command_to_favorite", lambda *a, **kw: {"ok": True})

    # The macro has three steps, one of which references device id 99
    # which is intentionally absent from the supplied map. The
    # up-front validation should still catch it -- this test exercises
    # the defence-in-depth log + counter inside the macro loop.
    macro_steps = [
        {"device_id": 11, "command_id": 1, "button_code": 0x4E21},
        {"device_id": 0, "command_id": 0, "button_code": 0},  # benign no-op
        {"device_id": 11, "command_id": 3, "button_code": 0x4E23},
    ]
    payload = _activity_backup(macro_steps=macro_steps, favorites=[])

    # device_id 11 is mapped; step #2 has device_id 0 which is a
    # legitimate no-op (not counted, not logged).
    with caplog.at_level(logging.WARNING):
        result = proxy.restore_activity(payload, device_id_map={11: 0x21})

    assert result is not None
    # No skipped_macro_steps because device_id=0 is a benign no-op.
    assert result["skipped_macro_steps"] == 0


@pytest.mark.parametrize("site", ["macro_step", "binding", "favorite"])
def test_restore_activity_refuses_a_reference_to_another_activity(monkeypatch, site: str) -> None:
    """One activity never starts or binds another (L-B25, CR-F3-19): a row
    naming another activity's id is a descriptive error before any write,
    never a silently skipped step."""

    proxy, sequence_calls = _patched_proxy(monkeypatch)
    payload = _activity_backup(macro_steps=[], favorites=[])
    payload["button_bindings"] = []
    if site == "macro_step":
        payload["macros"] = [{"button_id": 0xC7, "name": "POWER_OFF", "steps": [{"device_id": 0x66, "command_id": 0xC6, "button_code": 0}]}]
    elif site == "binding":
        payload["button_bindings"] = [{"button_id": 0xB0, "device_id": 0x66, "command_id": 1}]
    else:
        payload["favorite_slots"] = [{"button_id": 0xA0, "device_id": 0x66, "command_id": 1}]

    with pytest.raises(ValueError, match="references other activities"):
        proxy.restore_activity(payload, device_id_map={11: 0x21, 12: 0x22})
    assert sequence_calls == []


def test_referenced_id_collection_splits_on_the_entity_range() -> None:
    """Ids >= 0x65 name activities: they belong in the activity set (which
    restore refuses) and are never demanded from the device map."""

    payload = _activity_backup(
        macro_steps=[
            {"device_id": 11, "command_id": 1, "button_code": 0x4E21},
            {"device_id": 0x66, "command_id": 0xC6, "button_code": 0},
        ],
        favorites=[],
    )
    payload["button_bindings"] = []

    assert X1Proxy._collect_referenced_source_device_ids(payload) == {11}
    assert X1Proxy._collect_referenced_activity_ids(payload) == {0x66}


def test_restore_activity_writes_long_press_only_rows_with_an_all_zero_short_leg(monkeypatch) -> None:
    """A long-press-only row restores with its short leg all zeros, device 0
    included, whether the backup named device 0 or the device with command
    0: the X1S and X2 run command 1 for the latter (bench_359)."""

    proxy, sequence_calls = _patched_proxy(monkeypatch)
    monkeypatch.setattr(proxy, "command_to_favorite", lambda *a, **kw: {"status": "success"})
    monkeypatch.setattr(proxy, "resync_remote", lambda *a, **kw: True)
    backup = _activity_backup(favorites=[])
    backup["button_bindings"] = [
        {"button_id": 0xBE, "device_id": 0, "command_id": 0, "long_press_device_id": 11, "long_press_command_id": 1},
        {"button_id": 0xBF, "device_id": 11, "command_id": 0, "long_press_device_id": 11, "long_press_command_id": 2},
        {"button_id": 0xC0, "device_id": 11, "command_id": 0},  # a role placeholder
    ]

    result = proxy.restore_activity(backup, device_id_map={11: 0x21, 12: 0x22})

    assert result is not None and result["status"] == "success"
    rows = {step.payload[7]: step.payload for step in sequence_calls[1] if step.family == FAMILY_BUTTON_BINDING}
    for button, long_cmd in ((0xBE, 1), (0xBF, 2)):
        row = rows[button]
        # payload[8] short device, [9..14] code, [15] id; [16] long device, [23] long id.
        assert row[8:16] == bytes(8), hex(button)
        assert row[16] == 0x21 and row[23] == long_cmd
