"""Device command dumps that come back short (#339, #331 item 1).

- A dump page that arrives without its command's first page is dropped,
  not filed under its response index as if that were a command id.
- ``request_device_command_dump`` reads every command the whole-device dump
  missed again on its own, and says what it still could not get.
- A record too short to hold a body next to its tail byte is flagged, not
  fatal: the normalizer and a device backup carry on without it and name it.
"""

from __future__ import annotations

import asyncio
import threading
from typing import Any

from custom_components.sofabaton_x1s.hub import SofabatonHub
from custom_components.sofabaton_x1s.lib.backup_export import (
    assemble_hub_bundle,
    normalize_dump_to_blobs,
)
from custom_components.sofabaton_x1s.lib.frame_handlers import FrameContext
from custom_components.sofabaton_x1s.lib.hub_versions import HUB_VERSION_X1S
from custom_components.sofabaton_x1s.lib.opcode_handlers import DeviceButtonFamilyHandler
from custom_components.sofabaton_x1s.lib.x1_proxy import X1Proxy
from tests.hub_fakes import FakeHass

DEV = 7


def _proxy() -> X1Proxy:
    return X1Proxy(
        "127.0.0.1",
        proxy_enabled=False,
        diag_dump=False,
        diag_parse=False,
        hub_version=HUB_VERSION_X1S,
    )


def _command(cmd_id: int, blob_hex: str | None, *, complete: bool = True) -> dict[str, Any]:
    return {
        "command_id": cmd_id,
        "device_id": DEV,
        "label": None,
        "complete": complete,
        "ir_blob_hex": blob_hex,
        "ir_blob_byte_count": len(bytes.fromhex(blob_hex)) if blob_hex else 0,
        "pages": [],
    }


def _dump(*commands: dict[str, Any], total: int | None = None, complete: bool = False,
          requested: int | None = None) -> dict[str, Any]:
    return {
        "device_id": DEV,
        "requested_command_id": requested,
        "total_commands": total,
        "received_command_count": len(commands),
        "complete": complete,
        "commands": list(commands),
    }


class _FakeDumps:
    """Stands in for ``request_ir_command_dump``: one answer per command id."""

    def __init__(self, whole: dict[str, Any] | None, singles: dict[int, dict[str, Any] | None]):
        self.whole = whole
        self.singles = singles
        self.calls: list[int | None] = []

    def __call__(self, device_id: int, command_id: int | None = None, *, timeout: float = 10.0):
        self.calls.append(command_id)
        if command_id is None:
            return self.whole
        return self.singles.get(command_id)


def _with_dumps(proxy: X1Proxy, monkeypatch, fake: _FakeDumps, commands: dict[int, str] | None) -> None:
    monkeypatch.setattr(proxy, "request_ir_command_dump", fake)
    monkeypatch.setattr(proxy, "can_issue_commands", lambda: True)
    if commands is not None:
        proxy.state.commands[DEV] = dict(commands)
        proxy._commands_complete.add(DEV)


# ---------------------------------------------------------------------------
# a page without its first page
# ---------------------------------------------------------------------------


def _frame(opcode: int, payload: bytes) -> FrameContext:
    raw = bytes([0xA5, 0x5A, opcode >> 8, opcode & 0xFF]) + payload
    raw += bytes([sum(raw) & 0xFF])
    return FrameContext(
        proxy=None,  # type: ignore[arg-type]
        opcode=opcode,
        direction="H->A",
        payload=payload,
        raw=raw,
        name=f"OP_{opcode:04X}",
    )


def test_a_dump_page_without_its_first_page_is_dropped() -> None:
    proxy = _proxy()
    handler = DeviceButtonFamilyHandler()
    proxy._burst.start("ir_dump:11:255", now=0.0)
    proxy._ir_dump_pending[(0x0B, 0xFF)] = {
        "event": threading.Event(),
        "device_id": 0x0B,
        "requested_command_id": None,
        "total_commands": None,
        "commands": {},
        "burst_finished": False,
    }

    # Response 1 is command 3, in two pages.
    page_one = bytes.fromhex(
        "01 00 01 3a 00 02 0b 03 0d 00 00 00 00 17 18 00 50 00 6f 00 77 00 65 00 72 00 20 00 6f 00 66 00 66"
    ) + (b"\x00" * 40) + bytes.fromhex("01 20 00 10 01 00 94 70 00 00 23 6a")
    page_two = bytes.fromhex("01 00 02 3a 00 00 02 7f 00 00 02 00")
    # Response 3 lost its first page; its last page holds the tail byte only.
    orphan = bytes.fromhex("03 00 02 3a 00 00 99")

    for opcode, payload in ((0xFA0D, page_one), (0x910D, page_two), (0x910D, orphan)):
        context = _frame(opcode, payload)
        context.proxy = proxy
        handler.handle(context)

    proxy._on_ir_dump_burst_end("ir_dump:11:255")
    result = proxy._build_ir_dump_result(proxy._ir_dump_pending[(0x0B, 0xFF)])

    # Before: the orphan was filed as command 3 and replaced its page 2.
    assert [command["command_id"] for command in result["commands"]] == [3]
    assert result["commands"][0]["ir_blob_hex"].endswith("3a 00 00 02 7f 00 00 02 00")
    assert result["commands"][0]["complete"] is True
    assert result["orphan_pages"] == 1


# ---------------------------------------------------------------------------
# request_device_command_dump
# ---------------------------------------------------------------------------


def test_commands_the_dump_missed_are_read_one_at_a_time(monkeypatch) -> None:
    proxy = _proxy()
    fake = _FakeDumps(
        _dump(_command(1, "aa bb cc"), total=3),
        {
            2: _dump(_command(2, "dd ee"), total=1, complete=True, requested=2),
            3: _dump(_command(3, "ff 11 22"), total=1, complete=True, requested=3),
        },
    )
    _with_dumps(proxy, monkeypatch, fake, {1: "Power", 2: "Mute", 3: "Input"})

    result = proxy.request_device_command_dump(DEV, timeout=0.1)

    assert fake.calls == [None, 2, 3]
    assert [command["command_id"] for command in result["commands"]] == [1, 2, 3]
    assert result["refetched_command_ids"] == [2, 3]
    assert result["missing_command_ids"] == []
    assert result["complete"] is True
    assert result["received_command_count"] == 3


def test_a_one_byte_record_is_read_again(monkeypatch) -> None:
    proxy = _proxy()
    fake = _FakeDumps(
        _dump(_command(1, "aa bb"), _command(2, "5a"), total=2, complete=True),
        {2: _dump(_command(2, "10 20 30"), total=1, complete=True, requested=2)},
    )
    _with_dumps(proxy, monkeypatch, fake, {1: "Power", 2: "Mute"})

    result = proxy.request_device_command_dump(DEV, timeout=0.1)

    assert fake.calls == [None, 2]
    assert result["commands"][1]["ir_blob_hex"] == "10 20 30"
    assert result["missing_command_ids"] == []
    assert result["complete"] is True


def test_a_record_still_short_on_its_own_stays_missing(monkeypatch) -> None:
    proxy = _proxy()
    fake = _FakeDumps(
        _dump(_command(1, "aa bb"), _command(2, "5a"), total=2, complete=True),
        {2: _dump(_command(2, "5a"), total=1, complete=True, requested=2)},
    )
    _with_dumps(proxy, monkeypatch, fake, {1: "Power", 2: "Mute"})

    result = proxy.request_device_command_dump(DEV, timeout=0.1)

    assert result["refetched_command_ids"] == []
    assert result["missing_command_ids"] == [2]
    assert result["complete"] is False


def test_two_silent_single_reads_end_the_fill(monkeypatch) -> None:
    proxy = _proxy()
    fake = _FakeDumps(_dump(_command(1, "aa bb"), total=5), {})
    _with_dumps(proxy, monkeypatch, fake, {1: "A", 2: "B", 3: "C", 4: "D", 5: "E"})

    result = proxy.request_device_command_dump(DEV, timeout=0.1)

    assert fake.calls == [None, 2, 3]
    assert result["missing_command_ids"] == [2, 3, 4, 5]
    assert result["complete"] is False


def test_without_a_command_list_only_started_commands_are_read_again(monkeypatch) -> None:
    proxy = _proxy()
    fake = _FakeDumps(
        _dump(_command(1, "aa bb"), _command(2, "cc", complete=False), total=2),
        {2: _dump(_command(2, "cc dd ee"), total=1, complete=True, requested=2)},
    )
    _with_dumps(proxy, monkeypatch, fake, None)

    result = proxy.request_device_command_dump(DEV, timeout=0.1)

    assert fake.calls == [None, 2]
    assert result["missing_command_ids"] == []
    # The dump's own count says both commands are there.
    assert result["complete"] is True


def test_without_a_command_list_a_short_count_stays_incomplete(monkeypatch) -> None:
    proxy = _proxy()
    fake = _FakeDumps(_dump(_command(1, "aa bb"), total=3), {})
    _with_dumps(proxy, monkeypatch, fake, None)

    result = proxy.request_device_command_dump(DEV, timeout=0.1)

    assert fake.calls == [None]
    assert result["missing_command_ids"] == []
    assert result["complete"] is False


def test_a_dump_that_could_not_be_sent_reads_nothing_else(monkeypatch) -> None:
    proxy = _proxy()
    fake = _FakeDumps(None, {})
    _with_dumps(proxy, monkeypatch, fake, {1: "Power"})

    assert proxy.request_device_command_dump(DEV, timeout=0.1) is None
    assert fake.calls == [None]


# ---------------------------------------------------------------------------
# normalizer and device backup
# ---------------------------------------------------------------------------


def test_the_normalizer_flags_a_one_byte_record_instead_of_raising() -> None:
    result = normalize_dump_to_blobs(
        {**_dump(_command(1, "aa bb cc"), _command(2, "5a"), total=2, complete=True),
         "missing_command_ids": [2], "refetched_command_ids": []},
        resolve_device_class=lambda _dev: "ir",
        fallback_device_id=DEV,
    )

    by_id = {command["command_id"]: command for command in result["commands"]}
    assert by_id[1]["command_blob"] == "aa bb"
    assert by_id[1]["replay_tail_checksum"] == 0xCC
    assert by_id[1]["complete"] is True
    assert by_id[2]["command_blob"] is None
    assert by_id[2]["replay_tail_checksum"] is None
    assert by_id[2]["complete"] is False
    assert result["missing_command_ids"] == [2]
    assert result["refetched_command_ids"] == []


def _backup_ready(proxy: X1Proxy, monkeypatch) -> None:
    proxy.state.devices[DEV] = {
        "name": "TV",
        "device_class": "ir",
        "raw_body": b"\x01\x02\x03",
        "idle_behavior": 3,
    }
    proxy.state.buttons[DEV] = {0x10}
    proxy.state.button_details[DEV] = {0x10: {"command_id": 1}}
    proxy._macros_complete.add(DEV)
    monkeypatch.setattr(proxy, "clear_entity_cache", lambda *args, **kwargs: None)
    monkeypatch.setattr(proxy, "fetch_idle_behavior", lambda *args, **kwargs: 3)
    monkeypatch.setattr(proxy, "fetch_device_input_record", lambda *args, **kwargs: None)
    monkeypatch.setattr(
        proxy, "fetch_device_key_sort", lambda *args, **kwargs: {"device_id": DEV, "msg_hex": ""}
    )
    proxy._input_records_absent.add(DEV)


def test_a_backup_survives_a_one_byte_record_and_names_it(monkeypatch) -> None:
    proxy = _proxy()
    _backup_ready(proxy, monkeypatch)
    fake = _FakeDumps(
        _dump(_command(1, "aa bb cc"), _command(2, "5a"), total=2, complete=True),
        {2: _dump(_command(2, "5a"), total=1, complete=True, requested=2)},
    )
    _with_dumps(proxy, monkeypatch, fake, {1: "Power", 2: "Mute"})

    payload = proxy.backup_device(DEV, wait_timeout=0.1, refresh_catalog=False, reuse_commands=True)

    assert payload is not None
    assert payload["complete"] is False
    assert payload["missing_commands"] == [{"command_id": 2, "name": "Mute"}]
    rows = {row["command_id"]: row for row in payload["commands"]}
    assert rows[1]["restore_data"]["data_hex"] == "aa bb"
    assert rows[2] == {"command_id": 2, "name": "Mute"}


def test_a_backup_is_complete_once_the_single_read_brings_the_command(monkeypatch) -> None:
    proxy = _proxy()
    _backup_ready(proxy, monkeypatch)
    fake = _FakeDumps(
        _dump(_command(1, "aa bb cc"), total=2),
        {2: _dump(_command(2, "dd ee ff"), total=1, complete=True, requested=2)},
    )
    _with_dumps(proxy, monkeypatch, fake, {1: "Power", 2: "Mute"})

    payload = proxy.backup_device(DEV, wait_timeout=0.1, refresh_catalog=False, reuse_commands=True)

    assert payload["complete"] is True
    assert "missing_commands" not in payload
    rows = {row["command_id"]: row for row in payload["commands"]}
    assert rows[2]["restore_data"]["data_hex"] == "dd ee"


def test_a_record_missing_pages_is_left_out_of_the_backup() -> None:
    proxy = _proxy()
    proxy.state.devices[DEV] = {"name": "TV", "device_class": "ir", "idle_behavior": 3}
    proxy.state.commands[DEV] = {1: "Power", 2: "Mute"}
    proxy._commands_complete.add(DEV)

    payload = proxy.assemble_device_backup_from_state(
        DEV,
        blob_source={
            "complete": False,
            "commands": [
                {"command_id": 1, "command_blob": "aa bb", "complete": True},
                {"command_id": 2, "command_blob": "cc", "complete": False},
            ],
        },
        include_blobs=True,
    )

    rows = {row["command_id"]: row for row in payload["commands"]}
    assert "restore_data" in rows[1]
    assert "restore_data" not in rows[2]
    assert payload["missing_commands"] == [{"command_id": 2, "name": "Mute"}]


def test_the_bundle_lists_missing_commands_by_device() -> None:
    bundle = assemble_hub_bundle(
        device_payloads=[
            {"complete": True, "device": {"device_id": 3, "name": "Amp"}},
            {
                "complete": False,
                "device": {"device_id": 7, "name": "TV"},
                "missing_commands": [{"command_id": 2, "name": "Mute"}],
            },
        ],
        activity_payloads=[],
        hub_info={},
    )

    assert bundle["complete"] is False
    assert bundle["missing_commands"] == [
        {"device_id": 7, "device_name": "TV", "command_id": 2, "name": "Mute"}
    ]


def test_a_bundle_without_gaps_has_no_missing_list() -> None:
    bundle = assemble_hub_bundle(
        device_payloads=[{"complete": True, "device": {"device_id": 3, "name": "Amp"}}],
        activity_payloads=[],
        hub_info={},
    )

    assert "missing_commands" not in bundle


# ---------------------------------------------------------------------------
# Home Assistant fetch_blob
# ---------------------------------------------------------------------------


def _hub() -> tuple[asyncio.AbstractEventLoop, SofabatonHub]:
    loop = asyncio.new_event_loop()
    asyncio.set_event_loop(loop)
    hub = SofabatonHub(
        FakeHass(loop), "entry-id", "hub-name", "127.0.0.1", 1234, {}, 9999, 10000, True, False
    )
    return loop, hub


def _close(loop: asyncio.AbstractEventLoop) -> None:
    pending = asyncio.all_tasks(loop)
    for task in pending:
        task.cancel()
    loop.run_until_complete(asyncio.gather(*pending, return_exceptions=True))
    loop.close()


def test_fetch_blob_for_a_whole_device_fills_in_and_flags(monkeypatch) -> None:
    loop, hub = _hub()
    try:
        hub._proxy.state.devices[DEV] = {"device_class": "IR"}
        fake = _FakeDumps(
            _dump(_command(1, "aa bb cc"), _command(2, "5a"), total=3),
            {
                2: _dump(_command(2, "5a"), total=1, complete=True, requested=2),
                3: _dump(_command(3, "dd ee ff"), total=1, complete=True, requested=3),
            },
        )
        _with_dumps(hub._proxy, monkeypatch, fake, {1: "Power", 2: "Mute", 3: "Input"})

        result = loop.run_until_complete(hub.async_fetch_blob(device_id=DEV))
    finally:
        _close(loop)

    assert fake.calls == [None, 2, 3]
    by_id = {command["command_id"]: command for command in result["commands"]}
    assert by_id[3]["command_blob"] == "dd ee"
    assert by_id[2]["command_blob"] is None
    assert by_id[2]["complete"] is False
    assert result["refetched_command_ids"] == [3]
    assert result["missing_command_ids"] == [2]
    assert result["complete"] is False


def test_fetch_blob_for_one_command_reads_only_that_command(monkeypatch) -> None:
    loop, hub = _hub()
    try:
        fake = _FakeDumps(None, {2: _dump(_command(2, "dd ee"), total=1, complete=True, requested=2)})
        _with_dumps(hub._proxy, monkeypatch, fake, {1: "Power", 2: "Mute"})

        result = loop.run_until_complete(hub.async_fetch_blob(device_id=DEV, command_id=2))
    finally:
        _close(loop)

    assert fake.calls == [2]
    assert result["commands"][0]["command_blob"] == "dd"
    assert "missing_command_ids" not in result
