"""Family-0x61 display-sort table maintenance around command add/delete.

The hub keeps a deleted command's slot in the device's sort table (X2 bench
2026-09-16), and the command-list record reports never-positioned commands
with the 0xFF sentinel. These tests pin the add-side registration (0xFF is
unpositioned, not a position) and the delete-side rewrite step (prune the
removed ids, fold survivors in, renumber 1..n, leave a table that orders
nothing alone, never fail the sync).
"""

from __future__ import annotations

import copy
import logging
from types import SimpleNamespace

import pytest

from custom_components.sofabaton_x1s.lib import proxy_activity_sync, proxy_ir_blob
from custom_components.sofabaton_x1s.lib.activity_sync import build_device_sync_plan
from custom_components.sofabaton_x1s.lib.device_create import encode_command_sort_body, sort_pairs_from_hex
from custom_components.sofabaton_x1s.lib.proxy_ack_waiters import AckWaitersMixin
from custom_components.sofabaton_x1s.lib.proxy_activity_sync import ActivitySyncMixin
from custom_components.sofabaton_x1s.lib.activity_sync import command_order_of
from test_device_sync_plan import DEVICE_ID, _device, _kinds, base_bundle

_IR_BLOB_CLASS = next(
    cls for cls in vars(proxy_ir_blob).values()
    if isinstance(cls, type) and "_register_command_in_device_sort" in vars(cls)
)


def _pairs_written(steps) -> list[tuple[int, int]]:
    """Recover the (command_id, position) pairs from a one-page 0x61 write."""
    assert len(steps) == 1
    payload = bytes(steps[0].payload)
    # payload = 0x01 + page_no(2) + sealed body; body = 0x01 + pages(2) + dev + pairs + seal
    body = payload[3:]
    pairs_bytes = body[4:]
    # Strip the seal by matching the longest even prefix that re-encodes.
    for cut in range(len(pairs_bytes), -1, -1):
        chunk = pairs_bytes[:cut]
        if len(chunk) % 2 == 0:
            pairs = [(chunk[i], chunk[i + 1]) for i in range(0, len(chunk), 2)]
            if encode_command_sort_body(pairs) == chunk and cut <= len(pairs_bytes) - 1:
                return pairs
    raise AssertionError(f"could not decode pairs from {payload.hex(' ')}")


class _Fake:
    def __init__(self, *, commands, metadata, table_hex=""):
        self.state = SimpleNamespace(commands=commands, command_metadata=metadata, device_key_sorts={})
        self._log = logging.getLogger("test")
        self.table_hex = table_hex
        self.fetched = []

    def record_written_key_sort(self, device_id, pairs):
        AckWaitersMixin.record_written_key_sort(self, device_id, pairs)

    def cached_pairs(self, device_id):
        return sort_pairs_from_hex(self.state.device_key_sorts[device_id]["msg_hex"])

    def clear_ack_queue(self):
        pass

    def reset_ack_queues(self):
        pass

    def fetch_device_key_sort(self, device_id):
        self.fetched.append(device_id)
        return {"device_id": device_id, "msg_hex": self.table_hex}


# ── add side ────────────────────────────────────────────────────────────


def test_add_registration_treats_0xff_sort_id_as_unpositioned(monkeypatch):
    captured = {}

    def fake_run(_proxy, steps):
        captured["steps"] = list(steps)
        return SimpleNamespace(success=True, rejected=False, failed_index=None)

    monkeypatch.setattr(proxy_ir_blob, "_run_create_sequence", fake_run)
    fake = _Fake(
        commands={1: {2: {}, 3: {}, 4: {}}},
        # What the command-list read stores for never-positioned commands.
        metadata={1: {2: {"sort_id": 0xFF}, 3: {"sort_id": 0xFF}, 4: {"sort_id": 0}}},
    )
    _IR_BLOB_CLASS._register_command_in_device_sort(fake, dev_lo=1, new_command_id=5, ack_timeout=5.0)
    assert _pairs_written(captured["steps"]) == [(2, 1), (3, 2), (4, 3), (5, 4)]
    assert fake.state.command_metadata[1][5]["sort_id"] == 4


def test_add_registration_keeps_real_positions_and_appends(monkeypatch):
    captured = {}
    monkeypatch.setattr(
        proxy_ir_blob, "_run_create_sequence",
        lambda _p, steps: captured.setdefault("steps", list(steps)) and SimpleNamespace(success=True, rejected=False, failed_index=None),
    )
    # The hub's live table wins over the cached positions (a vendor-app
    # reorder can leave the cache stale): 7 first, then 8.
    fake = _Fake(
        commands={1: {7: {}, 8: {}}},
        metadata={1: {7: {"sort_id": 2}, 8: {"sort_id": 1}}},
        table_hex=_table([(7, 1), (8, 2)]),
    )
    _IR_BLOB_CLASS._register_command_in_device_sort(fake, dev_lo=1, new_command_id=9, ack_timeout=5.0)
    assert fake.fetched == [1]
    assert _pairs_written(captured["steps"]) == [(7, 1), (8, 2), (9, 3)]
    # The cache holds the table just written, not the one read before it.
    assert fake.cached_pairs(1) == [(7, 1), (8, 2), (9, 3)]


def test_add_registration_falls_back_to_cached_positions_when_the_table_is_unreadable(monkeypatch):
    captured = {}
    monkeypatch.setattr(
        proxy_ir_blob, "_run_create_sequence",
        lambda _p, steps: captured.setdefault("steps", list(steps)) and SimpleNamespace(success=True, rejected=False, failed_index=None),
    )
    fake = _Fake(commands={1: {7: {}, 8: {}}}, metadata={1: {7: {"sort_id": 2}, 8: {"sort_id": 1}}})
    fake.fetch_device_key_sort = lambda device_id: None
    _IR_BLOB_CLASS._register_command_in_device_sort(fake, dev_lo=1, new_command_id=9, ack_timeout=5.0)
    assert _pairs_written(captured["steps"]) == [(8, 1), (7, 2), (9, 3)]


# ── delete side: planner ────────────────────────────────────────────────


def test_plan_appends_one_sort_rewrite_after_all_deletes():
    base = base_bundle()
    _device(base)["commands"].append({"command_id": 12, "name": "Extra"})
    edited = copy.deepcopy(base)
    _device(edited)["commands"] = [c for c in _device(edited)["commands"] if c["command_id"] not in (11, 12)]
    plan = build_device_sync_plan(base, edited, DEVICE_ID, allow_command_removal=True)
    assert _kinds(plan) == ["command_delete", "command_delete", "command_sort_rewrite"]
    rewrite = plan[-1]
    assert rewrite.target_device_id == DEVICE_ID
    assert rewrite.payload == {"device_id": DEVICE_ID, "removed_command_ids": [11, 12]}


def test_plan_has_no_sort_rewrite_without_deletes():
    base = base_bundle()
    edited = copy.deepcopy(base)
    _device(edited)["commands"][0]["name"] = "Renamed"
    plan = build_device_sync_plan(base, edited, DEVICE_ID, allow_command_removal=True)
    assert "command_sort_rewrite" not in _kinds(plan)


# ── delete side: executor ───────────────────────────────────────────────


def _table(pairs) -> str:
    return encode_command_sort_body(pairs).hex()


def test_rewrite_prunes_removed_ids_folds_survivors_and_renumbers(monkeypatch):
    captured = {}

    def fake_run(_proxy, steps):
        captured["steps"] = list(steps)
        return SimpleNamespace(success=True, rejected=False, failed_index=None)

    monkeypatch.setattr(proxy_activity_sync, "run_create_sequence", fake_run)
    fake = _Fake(
        # 6 is on the device but never positioned; 3 is being removed and
        # (as in the real engine) still sits in state until the re-warm.
        commands={1: {2: {}, 3: {}, 4: {}, 5: {}, 6: {}}},
        metadata={1: {2: {"sort_id": 1}, 3: {"sort_id": 2}, 4: {"sort_id": 3}, 5: {"sort_id": 4}, 6: {"sort_id": 0xFF}}},
        table_hex=_table([(2, 1), (3, 2), (4, 3), (5, 4), (6, 0xFF)]),
    )
    ok = ActivitySyncMixin._sync_step_command_sort_rewrite(
        fake, {"device_id": 1, "removed_command_ids": [3]}
    )
    assert ok is True
    assert fake.fetched == [1]
    assert _pairs_written(captured["steps"]) == [(2, 1), (4, 2), (5, 3), (6, 4)]
    assert fake.state.command_metadata[1][6]["sort_id"] == 4
    assert fake.state.command_metadata[1][4]["sort_id"] == 2
    # The cache holds the rewritten table, not the one read before it.
    assert fake.cached_pairs(1) == [(2, 1), (4, 2), (5, 3), (6, 4)]


def test_rewrite_keeps_existing_order_not_id_order(monkeypatch):
    captured = {}
    monkeypatch.setattr(
        proxy_activity_sync, "run_create_sequence",
        lambda _p, steps: captured.setdefault("steps", list(steps)) and SimpleNamespace(success=True, rejected=False, failed_index=None),
    )
    fake = _Fake(
        commands={1: {1: {}, 2: {}, 27: {}, 28: {}}},
        metadata={1: {}},
        table_hex=_table([(27, 1), (28, 2), (1, 3), (2, 4)]),
    )
    ActivitySyncMixin._sync_step_command_sort_rewrite(fake, {"device_id": 1, "removed_command_ids": [28]})
    assert _pairs_written(captured["steps"]) == [(27, 1), (1, 2), (2, 3)]


@pytest.mark.parametrize("table_hex", ["", _table([(2, 0xFF), (3, 0xFF), (4, 0)])])
def test_rewrite_leaves_a_table_that_orders_nothing_alone(monkeypatch, table_hex):
    monkeypatch.setattr(
        proxy_activity_sync, "run_create_sequence",
        lambda *_a: (_ for _ in ()).throw(AssertionError("must not write")),
    )
    fake = _Fake(commands={1: {2: {}, 3: {}, 4: {}}}, metadata={1: {}}, table_hex=table_hex)
    assert ActivitySyncMixin._sync_step_command_sort_rewrite(fake, {"device_id": 1, "removed_command_ids": [2]}) is True


def test_rewrite_is_best_effort_when_the_hub_rejects(monkeypatch):
    monkeypatch.setattr(
        proxy_activity_sync, "run_create_sequence",
        lambda _p, steps: SimpleNamespace(success=False, rejected=True, failed_index=0),
    )
    fake = _Fake(commands={1: {2: {}, 3: {}}}, metadata={1: {2: {"sort_id": 1}, 3: {"sort_id": 2}}},
                 table_hex=_table([(2, 1), (3, 2)]))
    assert ActivitySyncMixin._sync_step_command_sort_rewrite(fake, {"device_id": 1, "removed_command_ids": [3]}) is True
    # Metadata is not touched when the write did not land.
    assert fake.state.command_metadata[1][2]["sort_id"] == 1


def test_rewrite_refuses_a_missing_device_id():
    fake = _Fake(commands={}, metadata={})
    assert ActivitySyncMixin._sync_step_command_sort_rewrite(fake, {"removed_command_ids": [1]}) is False


# ── user reorder (command sort) ─────────────────────────────────────────


def _with_order(bundle, order):
    _device(bundle)["key_sort"] = {"device_id": DEVICE_ID, "msg_hex": _table([(c, i + 1) for i, c in enumerate(order)])}
    return bundle


def _command_ids(bundle):
    return [c["command_id"] for c in _device(bundle)["commands"]]


def test_command_order_of_positions_first_then_ids():
    base = base_bundle()
    ids = _command_ids(base)
    assert command_order_of(_device(base)) == sorted(ids)
    _device(base)["key_sort"] = {"device_id": DEVICE_ID, "msg_hex": _table([(ids[-1], 1), (99, 2)])}
    assert command_order_of(_device(base)) == [ids[-1]] + sorted(ids[:-1])


def test_plan_writes_a_reorder_as_one_step():
    base = base_bundle()
    order = list(reversed(_command_ids(base)))
    edited = _with_order(copy.deepcopy(base), order)
    plan = build_device_sync_plan(base, edited, DEVICE_ID)
    assert _kinds(plan) == ["command_sort_rewrite"]
    assert plan[0].payload == {"device_id": DEVICE_ID, "order": order}


def test_plan_ignores_an_equal_table_written_differently():
    base = _with_order(base_bundle(), [11, 10])
    edited = copy.deepcopy(base)
    _device(edited)["key_sort"]["msg_hex"] = _device(base)["key_sort"]["msg_hex"].upper()
    assert build_device_sync_plan(base, edited, DEVICE_ID) == []


def test_plan_merges_a_reorder_with_deletes():
    base = base_bundle()
    _device(base)["commands"].append({"command_id": 12, "name": "Extra"})
    edited = copy.deepcopy(base)
    _device(edited)["commands"] = [c for c in _device(edited)["commands"] if c["command_id"] != 11]
    order = list(reversed(_command_ids(edited)))
    _with_order(edited, order + [11])  # a stale entry for the deleted id is dropped
    plan = build_device_sync_plan(base, edited, DEVICE_ID, allow_command_removal=True)
    assert _kinds(plan) == ["command_delete", "command_sort_rewrite"]
    assert plan[-1].payload == {"device_id": DEVICE_ID, "order": order, "removed_command_ids": [11]}


def test_plan_leaves_the_order_alone_when_only_commands_change():
    base = base_bundle()
    edited = copy.deepcopy(base)
    _device(edited)["commands"].append({"command_id": 30, "name": "New", "restore_data": {"new": True, "data_hex": "00"}})
    assert "command_sort_rewrite" not in _kinds(build_device_sync_plan(base, edited, DEVICE_ID))


def test_rewrite_with_an_order_writes_it_and_keeps_every_command(monkeypatch):
    captured = {}

    def fake_run(_proxy, steps):
        captured["steps"] = list(steps)
        return SimpleNamespace(success=True, rejected=False, failed_index=None)

    monkeypatch.setattr(proxy_activity_sync, "run_create_sequence", fake_run)
    fake = _Fake(commands={1: {2: {}, 3: {}, 4: {}, 5: {}}}, metadata={1: {3: {"sort_id": 1}}}, table_hex="")
    fake.fetch_device_key_sort = lambda device_id: (_ for _ in ()).throw(AssertionError("no read needed"))
    fake._write_command_order = lambda *a: ActivitySyncMixin._write_command_order(fake, *a)
    # 5 is on the device but missing from the order: it follows, by id.
    ok = ActivitySyncMixin._sync_step_command_sort_rewrite(fake, {"device_id": 1, "order": [4, 2, 3]})
    assert ok is True
    assert _pairs_written(captured["steps"]) == [(4, 1), (2, 2), (3, 3), (5, 4)]
    assert fake.cached_pairs(1) == [(4, 1), (2, 2), (3, 3), (5, 4)]
    assert fake.state.command_metadata[1][3]["sort_id"] == 3


def test_rewrite_with_an_order_drops_removed_ids(monkeypatch):
    captured = {}
    monkeypatch.setattr(
        proxy_activity_sync, "run_create_sequence",
        lambda _p, steps: captured.setdefault("steps", list(steps)) and SimpleNamespace(success=True, rejected=False, failed_index=None),
    )
    fake = _Fake(commands={1: {2: {}, 3: {}, 4: {}}}, metadata={1: {}})
    fake._write_command_order = lambda *a: ActivitySyncMixin._write_command_order(fake, *a)
    ActivitySyncMixin._sync_step_command_sort_rewrite(
        fake, {"device_id": 1, "order": [4, 2], "removed_command_ids": [3]}
    )
    assert _pairs_written(captured["steps"]) == [(4, 1), (2, 2)]


def test_rewrite_with_an_order_fails_the_step_when_the_hub_refuses(monkeypatch):
    monkeypatch.setattr(
        proxy_activity_sync, "run_create_sequence",
        lambda _p, steps: SimpleNamespace(success=False, rejected=True, failed_index=0),
    )
    fake = _Fake(commands={1: {2: {}, 3: {}}}, metadata={1: {2: {"sort_id": 1}}})
    fake._write_command_order = lambda *a: ActivitySyncMixin._write_command_order(fake, *a)
    assert ActivitySyncMixin._sync_step_command_sort_rewrite(fake, {"device_id": 1, "order": [3, 2]}) is False
    assert fake.state.command_metadata[1][2]["sort_id"] == 1
