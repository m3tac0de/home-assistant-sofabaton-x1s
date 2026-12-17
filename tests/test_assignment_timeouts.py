"""Slow acknowledgements must not turn an incomplete roster into a write."""

import pytest

from custom_components.sofabaton_x1s.lib.ack import AckOutcome
from custom_components.sofabaton_x1s.lib.macros import MacroRecord
from custom_components.sofabaton_x1s.lib.opcode_handlers import ActivityMapHandler, FrameContext
from custom_components.sofabaton_x1s.lib.protocol_const import OP_ACTIVITY_MAP_PAGE, OP_REQ_ACTIVITY_MAP
from custom_components.sofabaton_x1s.lib.x1_proxy import X1Proxy
from tests.test_restore_key_sort_finalize import _device_backup, _stub_create_sequences


def _member(proxy, row, total, device):
    payload = bytearray(96)
    payload[0], payload[3], payload[7] = row, total, device
    ActivityMapHandler().handle(FrameContext(
        proxy=proxy, opcode=OP_ACTIVITY_MAP_PAGE, direction="H→A",
        payload=bytes(payload), raw=b"", name="ACTIVITY_MAP_PAGE",
    ))


@pytest.mark.parametrize("version, device_class, expected", [
    ("X2", "wifi_mqtt", 15),
    ("X2", "IR", 5),
    ("X1S", "wifi_mqtt", 5),
])
def test_only_x2_mqtt_creation_gets_longer_command_ack(
    monkeypatch, version, device_class, expected
):
    proxy = X1Proxy("127.0.0.1", proxy_enabled=False, hub_version=version)
    monkeypatch.setattr(proxy, "can_issue_commands", lambda: True)
    monkeypatch.setattr(proxy, "_refresh_destination_catalog", lambda: None)
    backup = _device_backup(None)
    backup["device"]["device_class"] = device_class
    _stub_create_sequences(monkeypatch, [])
    timeouts = []
    original = proxy._build_restore_command_batch

    def build(**kwargs):
        timeouts.append(kwargs["ack_timeout"])
        return original(**kwargs)

    monkeypatch.setattr(proxy, "_build_restore_command_batch", build)
    assert proxy.restore_device(backup)["status"] == "success"
    assert timeouts == [expected]


@pytest.mark.parametrize("rows", [
    [],
    [(1, 3, 1)],
    [(3, 3, 3)],
    [(1, 3, 1), (3, 3, 3)],
    [(1, 3, 1), (1, 3, 1), (3, 3, 3)],
    [(1, 3, 1), (2, 2, 2)],
    [(0, 1, 1)],
    [(1, 1, 0)],
])
def test_incomplete_mapping_never_sends_membership_confirmations(monkeypatch, rows):
    proxy = X1Proxy("127.0.0.1", proxy_enabled=False)
    monkeypatch.setattr(proxy, "can_issue_commands", lambda: True)
    clock = [0.0]
    monkeypatch.setattr("time.monotonic", lambda: clock[0])

    def sleep(delay):
        clock[0] += delay
        proxy._burst.tick(clock[0], can_issue=lambda: True, sender=lambda *_: None)

    monkeypatch.setattr("time.sleep", sleep)
    # A previous completed read must not authorize this transaction.
    proxy._activity_map_complete.add(101)

    def send(opcode, payload):
        assert opcode == OP_REQ_ACTIVITY_MAP
        for row in rows:
            _member(proxy, *row)

    monkeypatch.setattr(proxy, "_send_cmd_frame", send)
    confirmations = []
    monkeypatch.setattr(proxy, "_status_exchange", lambda *a, **k: confirmations.append(a))

    assert proxy.add_device_to_activity(101, 9) is None
    assert confirmations == []
    assert 101 not in proxy._activity_map_complete
    assert 101 not in proxy._pending_activity_map_requests
    assert 101 not in proxy._activity_map_rows
    assert clock[0] < 6
    # A late final row after the silence deadline cannot resurrect the map.
    _member(proxy, 3, 3, 3)
    assert 101 not in proxy._activity_map_complete
    assert proxy.request_activity_mapping(101)


def test_complete_mapping_preserves_members_and_rejection_still_fails(monkeypatch):
    proxy = X1Proxy("127.0.0.1", proxy_enabled=False)
    monkeypatch.setattr(proxy, "can_issue_commands", lambda: True)

    def send(opcode, payload):
        assert opcode == OP_REQ_ACTIVITY_MAP
        for row in [(1, 3, 1), (3, 3, 3), (2, 3, 2)]:
            _member(proxy, *row)

    monkeypatch.setattr(proxy, "_send_cmd_frame", send)
    confirmations = []

    def confirm(_name, _opcode, payload, *, timeout):
        confirmations.append((payload[0], timeout))
        return AckOutcome.rejected if payload[0] == 9 else AckOutcome.acked

    monkeypatch.setattr(proxy, "_status_exchange", confirm)
    assert proxy.add_device_to_activity(101, 9) is None
    assert confirmations == [(1, 30), (2, 30), (3, 30), (9, 30)]


@pytest.mark.parametrize("partial", [False, True])
def test_empty_table_reply_only_completes_an_empty_mapping(monkeypatch, partial):
    proxy = X1Proxy("127.0.0.1", proxy_enabled=False)
    monkeypatch.setattr(proxy, "can_issue_commands", lambda: True)
    monkeypatch.setattr(proxy, "_send_cmd_frame", lambda *_: None)
    assert proxy.request_activity_mapping(101)
    if partial:
        _member(proxy, 1, 2, 1)

    # The 0x07 ends the read either way, so it is consumed and never left
    # for the next exchange to take as its own reply. Only a map without
    # member rows counts as complete.
    assert proxy.note_catalog_status_ack(0x07) is True
    assert proxy._burst.idle()
    assert (101 in proxy._activity_map_complete) is not partial
    assert 101 not in proxy._activity_map_rows
    assert proxy._wait_for_activity_map_burst(101) is not partial


def test_last_row_landing_between_waiter_checks_counts_as_complete(monkeypatch):
    proxy = X1Proxy("127.0.0.1", proxy_enabled=False)
    monkeypatch.setattr(proxy, "can_issue_commands", lambda: True)
    monkeypatch.setattr(proxy, "_send_cmd_frame", lambda *_: None)
    assert proxy.request_activity_mapping(101)
    _member(proxy, 1, 2, 1)

    class _LastRowAfterFirstLook(set):
        looked = False

        def __contains__(self, item):
            found = set.__contains__(self, item)
            if not self.looked:
                # The frame thread delivers the final row right after the
                # waiter's "complete?" check and before its "pending?" one.
                self.looked = True
                _member(proxy, 2, 2, 2)
            return found

    proxy._activity_map_complete = _LastRowAfterFirstLook(proxy._activity_map_complete)
    assert proxy._wait_for_activity_map_burst(101)


@pytest.mark.parametrize("ending", ["disconnect", "dropped"])
def test_interrupted_mapping_is_not_complete_and_can_be_retried(monkeypatch, ending):
    proxy = X1Proxy("127.0.0.1", proxy_enabled=False)
    monkeypatch.setattr(proxy, "can_issue_commands", lambda: True)
    monkeypatch.setattr(proxy, "_send_cmd_frame", lambda *_: None)
    assert proxy.request_activity_mapping(101)
    if ending == "disconnect":
        _member(proxy, 1, 2, 1)
        proxy._burst.abandon()
        proxy._burst.tick(100, can_issue=lambda: True, sender=lambda *_: None)
    else:
        proxy._burst.start("exchange:test")
        proxy._on_read_dropped("activity_map:101")

    assert 101 not in proxy._activity_map_complete
    assert 101 not in proxy._activity_map_rows
    assert not proxy._wait_for_activity_map_burst(101)
    assert proxy.request_activity_mapping(101)


def test_assignment_allows_slow_power_macros_by_default(monkeypatch):
    proxy = X1Proxy("127.0.0.1", proxy_enabled=False)
    clock = [0.0]
    monkeypatch.setattr("time.monotonic", lambda: clock[0])
    monkeypatch.setattr(proxy, "can_issue_commands", lambda: True)
    monkeypatch.setattr(proxy, "request_activity_mapping", lambda _: True)
    monkeypatch.setattr(proxy, "_wait_for_activity_map_burst", lambda *_, **__: True)
    monkeypatch.setattr(proxy, "_status_exchange", lambda *_, **__: AckOutcome.acked)
    monkeypatch.setattr(proxy, "_send_cmd_frame", lambda *_: None)
    monkeypatch.setattr(proxy, "_wait_for_ack_any_impl", lambda *_, **__: None)
    starts = {}

    def wait(activity, button, timeout):
        start = starts.setdefault(button, clock[0])
        clock[0] += timeout
        if clock[0] - start >= 20:
            return MacroRecord(activity_id=activity, key_id=button, label="", key_sequence=())
        return None

    monkeypatch.setattr(proxy, "wait_for_macro_record", wait)
    monkeypatch.setattr(proxy, "_build_macro_save_payload", lambda *_, **__: b"\x00\x00\x00")
    saves = []

    def save(*, payload, macro_button, ack_timeout):
        saves.append(ack_timeout)
        return (0x0112, bytes([macro_button]))

    monkeypatch.setattr(proxy, "_send_paged_macro_save", save)
    assert proxy.add_device_to_activity(101, 2)["status"] == "success"
    assert saves == [30, 30]
