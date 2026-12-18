"""A device or activity list the hub is still sending is waited for, not
thrown away mid-reply.

PR #342 logs: an X2 paused 7.4 s between rows 5 and 6 of a 10-row device
list and then sent the rest, after the read had been discarded on the 5 s
silence window. The rows carry the list's length, so once it is known and
rows are missing the read waits up to LIST_ROW_GAP_S for the next one. The
wait for the first row stays at the scheduler's response_grace.
"""

from __future__ import annotations

import threading
import time

import pytest

from custom_components.sofabaton_x1s.lib.frame_handlers import FrameContext
from custom_components.sofabaton_x1s.lib.hub_versions import HUB_VERSION_X1S, HUB_VERSION_X2
from custom_components.sofabaton_x1s.lib.opcode_handlers import (
    CatalogActivityHandler,
    CatalogDeviceHandler,
)
from custom_components.sofabaton_x1s.lib.protocol_const import (
    OP_CATALOG_ROW_ACTIVITY,
    OP_CATALOG_ROW_DEVICE,
    OP_REQ_ACTIVITIES,
    OP_REQ_DEVICES,
)
from custom_components.sofabaton_x1s.lib.proxy_catalog import LIST_ROW_GAP_S
from custom_components.sofabaton_x1s.lib.x1_proxy import X1Proxy

T0 = 1000.0


class _Clock:
    def __init__(self) -> None:
        self.now = T0

    def __call__(self) -> float:
        return self.now


@pytest.fixture
def clock(monkeypatch) -> _Clock:
    fake = _Clock()
    monkeypatch.setattr("time.monotonic", fake)
    return fake


def _proxy(hub_version: str = HUB_VERSION_X2) -> X1Proxy:
    proxy = X1Proxy(
        "127.0.0.1",
        proxy_udp_port=0,
        proxy_enabled=False,
        diag_dump=False,
        diag_parse=False,
        hub_version=hub_version,
    )
    proxy.can_issue_commands = lambda: True  # type: ignore[assignment]
    proxy.sent = []  # type: ignore[attr-defined]

    def _send(opcode: int, payload: bytes) -> None:
        # The real sender opens the request generation as the frame goes out.
        proxy.sent.append(opcode)  # type: ignore[attr-defined]
        if opcode == OP_REQ_DEVICES:
            proxy._begin_device_request()
        elif opcode == OP_REQ_ACTIVITIES:
            proxy._begin_activity_request()

    proxy._send_cmd_frame = _send  # type: ignore[assignment]
    return proxy


def _frame(proxy: X1Proxy, opcode: int, payload: bytearray, name: str) -> FrameContext:
    raw = bytes([0xA5, 0x5A, (opcode >> 8) & 0xFF, opcode & 0xFF]) + bytes(payload) + b"\x00"
    return FrameContext(proxy=proxy, opcode=opcode, direction="H→A", payload=bytes(payload), raw=raw, name=name)


def _device_row(proxy: X1Proxy, row: int, total: int) -> None:
    payload = bytearray(218)
    payload[0] = row
    payload[3] = total
    payload[6:8] = (row + 0x10).to_bytes(2, "big")
    payload[10] = 0x01
    CatalogDeviceHandler().handle(_frame(proxy, OP_CATALOG_ROW_DEVICE, payload, "CATALOG_ROW_DEVICE"))


def _activity_row(proxy: X1Proxy, row: int, total: int) -> None:
    payload = bytearray(214)
    payload[0] = row
    payload[3] = total
    payload[6:8] = (0x64 + row).to_bytes(2, "big")
    CatalogActivityHandler().handle(_frame(proxy, OP_CATALOG_ROW_ACTIVITY, payload, "CATALOG_ROW_ACTIVITY"))


def _tick(proxy: X1Proxy, at: float) -> None:
    proxy._burst.tick(at, can_issue=proxy.can_issue_commands, sender=proxy._send_cmd_frame)


def test_a_device_list_the_hub_pauses_mid_reply_is_kept(clock) -> None:
    # The PR #342 capture: rows 1-5, 7.4 s of silence, rows 6-10.
    proxy = _proxy()
    before = proxy.devices_commit_serial
    assert proxy.request_devices()
    for row in range(1, 6):
        clock.now = T0 + 0.1 * row
        _device_row(proxy, row, 10)

    # Where the 5 s window used to discard the list.
    _tick(proxy, clock.now + 5.6)
    assert proxy._burst.active and proxy._burst.kind == "devices"
    assert proxy.catalog_read_outstanding("devices")

    clock.now += 7.4
    for row in range(6, 11):
        _device_row(proxy, row, 10)

    assert proxy.devices_commit_serial == before + 1
    assert len(proxy.state.devices) == 10
    assert not proxy._burst.active
    assert not proxy.catalog_read_outstanding("devices")


def test_an_activity_list_the_hub_pauses_mid_reply_is_kept(clock) -> None:
    proxy = _proxy()
    before = proxy.activities_commit_serial
    assert proxy.request_activities()
    clock.now = T0 + 0.2
    _activity_row(proxy, 1, 3)
    _tick(proxy, clock.now + 8.0)
    assert proxy._burst.kind == "activities"

    clock.now += 8.0
    _activity_row(proxy, 2, 3)
    _activity_row(proxy, 3, 3)

    assert proxy.activities_commit_serial == before + 1
    assert not proxy.catalog_read_outstanding("activities")


def test_a_list_that_stops_mid_reply_ends_after_the_row_gap(clock) -> None:
    proxy = _proxy(HUB_VERSION_X1S)
    before = proxy.devices_commit_serial
    assert proxy.request_devices()
    clock.now = T0 + 0.5
    _device_row(proxy, 1, 4)
    _device_row(proxy, 2, 4)
    last_row = clock.now

    _tick(proxy, last_row + LIST_ROW_GAP_S - 0.5)
    assert proxy._burst.kind == "devices"
    _tick(proxy, last_row + LIST_ROW_GAP_S + 0.2)

    assert not proxy._burst.active
    assert proxy.devices_commit_serial == before
    assert not proxy.catalog_read_outstanding("devices")


def test_the_wait_for_the_first_row_stays_at_response_grace(clock) -> None:
    proxy = _proxy(HUB_VERSION_X1S)
    assert proxy.request_devices()
    assert proxy._burst.window == proxy._burst.response_grace

    _tick(proxy, T0 + proxy._burst.response_grace + 0.2)

    assert not proxy._burst.active
    assert not proxy.catalog_read_outstanding("devices")


def test_a_list_without_a_row_count_keeps_the_default_window(clock) -> None:
    proxy = _proxy()
    assert proxy.request_devices()
    clock.now = T0 + 0.3
    _device_row(proxy, 1, 0)

    assert proxy._burst.window == proxy._burst.response_grace


def test_the_silence_report_counts_from_the_request(clock) -> None:
    proxy = _proxy(HUB_VERSION_X1S)
    reports: list[tuple[str, float, float, bool]] = []
    proxy._burst.on_silence_end(lambda *args: reports.append(args))
    assert proxy.request_devices()
    clock.now = T0 + 1.0
    _device_row(proxy, 1, 3)
    clock.now = T0 + 2.0
    _device_row(proxy, 2, 3)

    _tick(proxy, T0 + 2.0 + LIST_ROW_GAP_S + 0.2)

    [(kind, elapsed, silent, replied)] = reports
    assert kind == "devices"
    assert replied is True
    assert elapsed == pytest.approx(2.0 + LIST_ROW_GAP_S + 0.2)
    assert silent == pytest.approx(LIST_ROW_GAP_S + 0.2)


def test_a_queued_list_request_is_outstanding(clock) -> None:
    proxy = _proxy()
    proxy._burst.start("macros:5", now=T0)
    assert proxy.request_devices()

    assert proxy.sent == []  # type: ignore[attr-defined]
    assert proxy.catalog_read_outstanding("devices")
    assert not proxy.catalog_read_outstanding("activities")


@pytest.mark.parametrize(("hub_version", "retried"), [(HUB_VERSION_X2, True), (HUB_VERSION_X1S, False)])
def test_an_x2_activity_retry_keeps_the_read_outstanding(clock, hub_version, retried) -> None:
    proxy = _proxy(hub_version)
    assert proxy.request_activities()
    _tick(proxy, T0 + proxy._burst.response_grace + 0.2)

    assert not proxy._burst.active
    assert proxy.catalog_read_outstanding("activities") is retried


def test_a_doubted_empty_list_stays_outstanding_through_its_re_request(clock) -> None:
    proxy = _proxy(HUB_VERSION_X1S)
    proxy.state.devices = {0x11: {"name": "TV", "brand": "", "device_class": "ir"}}
    assert proxy.request_devices()

    assert proxy.note_catalog_status_ack(0x07) is True

    # The re-request went out as the first read ended: nothing in between
    # could see the read as over.
    assert proxy.sent == [OP_REQ_DEVICES, OP_REQ_DEVICES]  # type: ignore[attr-defined]
    assert proxy.catalog_read_outstanding("devices")


def test_wait_for_list_commit_ends_with_the_read() -> None:
    proxy = _proxy(HUB_VERSION_X1S)
    before = proxy.devices_commit_serial

    started = time.monotonic()
    assert proxy.wait_for_list_commit("devices", before, timeout=30.0) is False
    assert time.monotonic() - started < 1.0

    proxy._devices_commit_serial += 1
    assert proxy.wait_for_list_commit("devices", before, timeout=30.0) is True


def test_a_write_waits_for_a_list_still_arriving() -> None:
    proxy = _proxy()
    proxy._burst.start("devices", window=1.0)
    finisher = threading.Timer(
        0.3,
        lambda: proxy._burst.finish("devices", can_issue=proxy.can_issue_commands, sender=proxy._send_cmd_frame),
    )
    finisher.start()
    started = time.monotonic()
    try:
        proxy._claim_wire("exchange:test", timeout=0.05)
    finally:
        finisher.cancel()

    assert time.monotonic() - started >= 0.25
    assert proxy._burst.kind == "exchange:test"


def test_a_write_still_cuts_into_other_reads_after_its_timeout() -> None:
    proxy = _proxy()
    proxy._burst.start("macros:5", window=30.0)
    started = time.monotonic()

    proxy._claim_wire("exchange:test", timeout=0.05)

    assert time.monotonic() - started < 1.0
    assert proxy._burst.kind == "exchange:test"
