"""Unit tests for the pure-function macro record parser.

These tests exercise :func:`macros.parse_macro_record_from_region` and
:func:`macros.parse_macro_records_from_burst` directly, against synthetic
regions built to the documented layout. Real-capture validation is layered on
top by :mod:`tests.test_phase3_real_capture` when captures are available.
"""

from __future__ import annotations

import pytest

from custom_components.sofabaton_x1s.const import (
    HUB_VERSION_X1,
    HUB_VERSION_X1S,
    HUB_VERSION_X2,
)
from custom_components.sofabaton_x1s.lib.macros import (
    MACRO_LABEL_LEN_X1,
    MACRO_LABEL_LEN_X1S_X2,
    MACRO_WRITE_PAGE_BODY_CHUNK,
    MacroAssembler,
    MacroKeyEntry,
    MacroRecord,
    build_macro_save_payload,
    parse_macro_record_from_region,
    parse_macro_records_from_burst,
)


# ---------------------------------------------------------------------------
# Region-construction helpers
# ---------------------------------------------------------------------------


def _key_entry(
    *,
    device_id: int = 0x05,
    key_id: int = 0xC6,
    fid: int = 0x0001020304,
    duration: int = 0,
    delay: int = 100,
) -> bytes:
    return (
        bytes([device_id, key_id])
        + fid.to_bytes(6, "big")
        + bytes([duration, delay])
    )


def _delay_only_entry(delay_ms: int) -> bytes:
    """A delay-only entry uses ``key_id=0xFF``."""

    return bytes([0x00, 0xFF, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, delay_ms])


#: The label slot starts at ``length - (label_len + 1)``; the
#: final byte of each macro region is a record terminator (consistently
#: 0xFF on real captures, but the parser doesn't depend on the value).
_MACRO_REGION_TERMINATOR = 0xFF


def _x1_region(
    *,
    key_id: int,
    label: str,
    key_entries: list[bytes],
) -> bytes:
    """Build a macro region matching the X1 ASCII schema."""

    if len(key_entries) > 255:
        raise ValueError("max 255 key entries (1-byte count)")
    if len(label.encode("ascii")) > MACRO_LABEL_LEN_X1:
        raise ValueError(f"label too long for {MACRO_LABEL_LEN_X1}-byte ASCII slot")

    label_bytes = label.encode("ascii").ljust(MACRO_LABEL_LEN_X1, b"\x00")
    return (
        bytes([key_id, len(key_entries)])
        + b"".join(key_entries)
        + label_bytes
        + bytes([_MACRO_REGION_TERMINATOR])
    )


def _x1s_x2_region(
    *,
    key_id: int,
    label: str,
    key_entries: list[bytes],
) -> bytes:
    """Build a macro region matching the X1S/X2 UTF-16BE schema."""

    if len(key_entries) > 255:
        raise ValueError("max 255 key entries (1-byte count)")
    encoded = label.encode("utf-16-be")
    if len(encoded) > MACRO_LABEL_LEN_X1S_X2:
        raise ValueError(
            f"label too long for {MACRO_LABEL_LEN_X1S_X2}-byte UTF-16BE slot"
        )

    label_bytes = encoded.ljust(MACRO_LABEL_LEN_X1S_X2, b"\x00")
    return (
        bytes([key_id, len(key_entries)])
        + b"".join(key_entries)
        + label_bytes
        + bytes([_MACRO_REGION_TERMINATOR])
    )


# ---------------------------------------------------------------------------
# X1 (ASCII) tests
# ---------------------------------------------------------------------------


def test_x1_parses_key_id_label_and_inner_sequence() -> None:
    region = _x1_region(
        key_id=0xC6,
        label="WATCH_TV",
        key_entries=[
            _key_entry(device_id=0x03, key_id=0xC6, duration=0, delay=200),
            _delay_only_entry(delay_ms=150),
            _key_entry(device_id=0x05, key_id=0xAE, duration=0, delay=50),
        ],
    )

    record = parse_macro_record_from_region(
        region, activity_id=0x65, hub_version=HUB_VERSION_X1
    )

    assert isinstance(record, MacroRecord)
    assert record.activity_id == 0x65
    assert record.key_id == 0xC6
    assert record.label == "WATCH_TV"
    assert len(record.key_sequence) == 3
    assert record.key_sequence[0].device_id == 0x03
    assert record.key_sequence[0].key_id == 0xC6
    assert record.key_sequence[0].delay == 200
    assert record.key_sequence[0].is_delay_only is False
    assert record.key_sequence[0].entry_type == 1

    assert record.key_sequence[1].is_delay_only is True
    assert record.key_sequence[1].entry_type == 0
    assert record.key_sequence[1].delay == 150

    assert record.key_sequence[2].device_id == 0x05
    assert record.key_sequence[2].key_id == 0xAE


def test_x1_empty_sequence_still_yields_label() -> None:
    region = _x1_region(key_id=0xC7, label="PowerOff", key_entries=[])

    record = parse_macro_record_from_region(
        region, activity_id=0x65, hub_version=HUB_VERSION_X1
    )

    assert record is not None
    assert record.key_id == 0xC7
    assert record.label == "PowerOff"
    assert record.key_sequence == ()


def test_x1_label_trailing_nulls_and_whitespace_stripped() -> None:
    region = _x1_region(key_id=0xAE, label="  hello world  ", key_entries=[])

    record = parse_macro_record_from_region(
        region, activity_id=0x65, hub_version=HUB_VERSION_X1
    )

    assert record is not None
    assert record.label == "hello world"


# ---------------------------------------------------------------------------
# X1S/X2 (UTF-16BE) tests
# ---------------------------------------------------------------------------


@pytest.mark.parametrize("hub_version", [HUB_VERSION_X1S, HUB_VERSION_X2])
def test_x1s_x2_parses_utf16be_label_and_sequence(hub_version: str) -> None:
    region = _x1s_x2_region(
        key_id=0xC6,
        label="Watch a movie",
        key_entries=[
            _key_entry(device_id=0x03, key_id=0xC6, duration=0, delay=250),
            _key_entry(device_id=0x05, key_id=0xAE, duration=0, delay=100),
        ],
    )

    record = parse_macro_record_from_region(
        region, activity_id=0x65, hub_version=hub_version
    )

    assert record is not None
    assert record.label == "Watch a movie"
    assert len(record.key_sequence) == 2
    assert record.key_sequence[0].device_id == 0x03


def test_x1s_x2_utf16be_label_with_non_ascii_codepoints() -> None:
    region = _x1s_x2_region(key_id=0xC6, label="évoquer", key_entries=[])

    record = parse_macro_record_from_region(
        region, activity_id=0x65, hub_version=HUB_VERSION_X1S
    )

    assert record is not None
    assert record.label == "évoquer"


def test_x1s_x2_utf16be_label_with_0xff_in_codepoint() -> None:
    # U+00FF encodes to 0x00 0xFF in UTF-16BE. The schema parser reads the
    # full slot, so this byte should be preserved in the decoded label.
    region = _x1s_x2_region(key_id=0xC6, label="AÿB", key_entries=[])

    record = parse_macro_record_from_region(
        region, activity_id=0x65, hub_version=HUB_VERSION_X1S
    )

    assert record is not None
    assert record.label == "AÿB"


def test_x1s_x2_non_power_label_ignores_metadata_after_first_nul() -> None:
    # Real hubs keep non-zero metadata bytes in the label slot's tail (e.g.
    # ``37 37 00 00 35 35``). For POWER_* labels the decoder rebases on the
    # marker; a non-POWER label (e.g. the #263 "Macro 198" corruption) must
    # equally stop at the first NUL instead of surfacing the metadata as
    # mojibake.
    encoded = "Macro 198".encode("utf-16-be") + b"\x00\x00" + bytes.fromhex("37 37 00 00 35 35")
    label_bytes = encoded.ljust(MACRO_LABEL_LEN_X1S_X2, b"\x00")
    region = (
        bytes([0xC6, 0]) + label_bytes + bytes([_MACRO_REGION_TERMINATOR])
    )

    record = parse_macro_record_from_region(
        region, activity_id=0x65, hub_version=HUB_VERSION_X1S
    )

    assert record is not None
    assert record.label == "Macro 198"


def test_x1_non_power_label_ignores_metadata_after_first_nul() -> None:
    encoded = b"Macro 198\x00" + bytes.fromhex("37 37")
    label_bytes = encoded.ljust(MACRO_LABEL_LEN_X1, b"\x00")
    region = bytes([0xC6, 0]) + label_bytes + bytes([_MACRO_REGION_TERMINATOR])

    record = parse_macro_record_from_region(
        region, activity_id=0x65, hub_version=HUB_VERSION_X1
    )

    assert record is not None
    assert record.label == "Macro 198"


# ---------------------------------------------------------------------------
# Edge cases
# ---------------------------------------------------------------------------


def test_too_short_region_returns_none() -> None:
    # Smaller than 2 (header) + 30 (X1 label slot) + 1 (terminator) = 33 bytes
    assert parse_macro_record_from_region(
        b"\x00" * 32, activity_id=0x65, hub_version=HUB_VERSION_X1
    ) is None


def test_unknown_hub_version_raises() -> None:
    region = _x1_region(key_id=0xC6, label="x", key_entries=[])
    with pytest.raises(ValueError, match="unknown hub_version"):
        parse_macro_record_from_region(
            region, activity_id=0x65, hub_version="unknown"
        )


def test_count_clamped_when_it_would_overlap_label_slot() -> None:
    # Build a region where the declared count would overlap the label slot.
    # Sequence is honest about its size (1 bean), but we'll lie in the
    # count byte to claim 50 beans (which would extend into the label).
    region = bytearray(
        _x1_region(
            key_id=0xC6,
            label="real label",
            key_entries=[_key_entry(device_id=0x03, key_id=0xC6)],
        )
    )
    # Lie: claim 50 beans in the header even though only 1 fits.
    region[1] = 50

    record = parse_macro_record_from_region(
        bytes(region), activity_id=0x65, hub_version=HUB_VERSION_X1
    )

    assert record is not None
    # Defensive: only beans that fit between the header and label slot
    # should be returned. Region layout: 2 (header) + 10 (one bean)
    # + 30 (label) + 1 (terminator) = 43 bytes; label_start = 43 - 31 = 12;
    # usable bean bytes = 12 - 2 = 10, so 1 bean fits.
    assert len(record.key_sequence) == 1
    assert record.label == "real label"


# ---------------------------------------------------------------------------
# parse_macro_records_from_burst
# ---------------------------------------------------------------------------


def test_parse_macro_records_from_burst_walks_boundaries() -> None:
    r1 = _x1_region(
        key_id=0xC6, label="WATCH_TV", key_entries=[_key_entry()]
    )
    r2 = _x1_region(
        key_id=0xC7, label="POWER_OFF", key_entries=[_delay_only_entry(100)]
    )
    payload = r1 + r2
    boundaries = [0, len(r1)]

    records = parse_macro_records_from_burst(
        payload,
        activity_id=0x65,
        record_boundaries=boundaries,
        hub_version=HUB_VERSION_X1,
    )

    assert len(records) == 2
    assert records[0].key_id == 0xC6
    assert records[0].label == "WATCH_TV"
    assert records[1].key_id == 0xC7
    assert records[1].label == "POWER_OFF"


def test_parse_macro_records_from_burst_skips_out_of_range_boundary() -> None:
    region = _x1_region(key_id=0xC6, label="x", key_entries=[])
    boundaries = [0, len(region) + 100]  # second boundary past EOF

    records = parse_macro_records_from_burst(
        region,
        activity_id=0x65,
        record_boundaries=boundaries,
        hub_version=HUB_VERSION_X1,
    )

    assert len(records) == 1
    assert records[0].key_id == 0xC6


def test_macro_key_entry_fid_round_trips_through_6_byte_be() -> None:
    fid = 0x0102030405
    entry = _key_entry(fid=fid)
    region = _x1_region(key_id=0xC6, label="x", key_entries=[entry])

    record = parse_macro_record_from_region(
        region, activity_id=0x65, hub_version=HUB_VERSION_X1
    )

    assert record is not None
    assert len(record.key_sequence) == 1
    assert record.key_sequence[0].fid == fid


# ---------------------------------------------------------------------------
# build_macro_save_payload — body invariants the hub enforces
# ---------------------------------------------------------------------------


def test_build_payload_multi_page_inner_body_checksum_is_consistent() -> None:
    """Phase 3.6 regression: total_pages and the inner-body checksum must
    agree with the final body bytes.

    The earlier bug computed the checksum with ``total_pages=1`` baked in,
    then the paged splitter overwrote ``body[1:3]`` to ``00 02`` without
    recomputing — producing a one-off checksum the hub rejected with
    ``STATUS_ACK payload=0c``.
    """

    # 20 rows on X1S → inner_body = 20*10 + 67 = 267 bytes → 2 pages.
    key_sequence = [
        MacroKeyEntry(device_id=d, key_id=0xC6, fid=0, duration=0, delay=0xFF)
        for d in range(1, 21)
    ]
    payload = build_macro_save_payload(
        activity_id=0x65,
        key_id=0xC6,
        key_sequence=key_sequence,
        label="POWER_ON",
        hub_version=HUB_VERSION_X1S,
    )
    inner_body = payload[3:]  # strip [0x01][outer_seq_be]

    assert len(inner_body) == 20 * 10 + 67 == 267
    # total_pages must reflect the actual chunk count.
    expected_pages = (len(inner_body) + MACRO_WRITE_PAGE_BODY_CHUNK - 1) // MACRO_WRITE_PAGE_BODY_CHUNK
    assert expected_pages == 2
    assert inner_body[1:3] == expected_pages.to_bytes(2, "big")
    # Checksum is sum of the body bytes excluding the checksum slot itself.
    assert inner_body[-1] == sum(inner_body[:-1]) & 0xFF


def test_build_payload_single_page_inner_body_checksum_is_consistent() -> None:
    """Single-page macros must also have a self-consistent checksum.

    Cross-checks that the same builder invariant holds in the common case
    that doesn't hit the paging path.
    """

    key_sequence = [
        MacroKeyEntry(device_id=d, key_id=0xC7, fid=0, duration=0, delay=0xFF)
        for d in range(1, 6)
    ]
    payload = build_macro_save_payload(
        activity_id=0x65,
        key_id=0xC7,
        key_sequence=key_sequence,
        label="POWER_OFF",
        hub_version=HUB_VERSION_X1S,
    )
    inner_body = payload[3:]

    assert inner_body[1:3] == b"\x00\x01"
    assert inner_body[-1] == sum(inner_body[:-1]) & 0xFF


def test_label_slot_bytes_round_trip_through_parse_build_parse() -> None:
    """Phase 3.5 regression: the raw label-slot bytes must survive
    parse → build → parse byte-for-byte.

    Real X1S/X2 hubs put non-zero metadata in the trailing portion of the
    label slot (e.g. ``37 37 00 00 35 35`` after ``POWER_ON``). The old
    builder re-encoded the slot from the decoded label string, wiping
    those bytes and triggering a hub rejection on the next save.
    """

    label_slot = bytearray(MACRO_LABEL_LEN_X1S_X2)
    encoded_label = "POWER_ON".encode("utf-16-be")
    label_slot[: len(encoded_label)] = encoded_label
    label_slot[-6:] = bytes.fromhex("37 37 00 00 35 35")

    key_entries = [_key_entry(device_id=0x01, key_id=0xC6, fid=0, duration=0, delay=0xFF)]
    region = (
        bytes([0xC6, len(key_entries)])
        + b"".join(key_entries)
        + bytes(label_slot)
        + bytes([_MACRO_REGION_TERMINATOR])
    )

    record = parse_macro_record_from_region(
        region, activity_id=0x65, hub_version=HUB_VERSION_X1S
    )
    assert record is not None
    assert record.raw_label_slot == bytes(label_slot)

    rebuilt_payload = build_macro_save_payload(
        activity_id=record.activity_id,
        key_id=record.key_id,
        key_sequence=record.key_sequence,
        label=record.label,
        hub_version=HUB_VERSION_X1S,
        label_slot=record.raw_label_slot,
    )

    # The rebuilt inner body's last 61 bytes are [label_slot(60)][checksum(1)].
    rebuilt_body = rebuilt_payload[3:]
    assert rebuilt_body[-(MACRO_LABEL_LEN_X1S_X2 + 1) : -1] == bytes(label_slot)


# ---------------------------------------------------------------------------
# MacroAssembler — multi-page records and label-prefix metadata
# ---------------------------------------------------------------------------


def _frame_for(opcode_lo: int, payload: bytes) -> tuple[int, bytes, bytes]:
    """Build (opcode, payload, raw_frame) for the assembler's ``feed``."""

    opcode_hi = len(payload) & 0xFF
    opcode = (opcode_hi << 8) | (opcode_lo & 0xFF)
    raw = bytes([0xA5, 0x5A, opcode_hi, opcode_lo]) + payload + b"\x00"
    return opcode, payload, raw


def test_assembler_handles_record_that_spans_two_frames() -> None:
    """A single-record fetch whose body needs two frames must be assembled.

    The first frame's preamble advertises ``record_pages=2`` at
    payload[4..5] big-endian; the assembler must wait for the continuation
    frame before reporting the burst as complete, otherwise the parsed
    region is truncated and any subsequent round-trip save corrupts the
    on-hub macro.
    """

    # Build a 20-row macro: 6-byte preamble + 200 row bytes + 60 label slot
    # + 1 checksum = 267-byte body. Page 1 carries body[0..246] (247 bytes);
    # page 2 carries body[247..266] (20 bytes).
    rows = b"".join(
        bytes([d, 0xC6, 0, 0, 0, 0, 0, 0, 0, 0xFF]) for d in range(1, 21)
    )
    label_slot = "POWER_ON".encode("utf-16-be").ljust(MACRO_LABEL_LEN_X1S_X2, b"\x00")
    body = (
        bytes([0x01, 0x00, 0x02, 0x65, 0xC6, 0x14])  # preamble (act=0x65, count=20)
        + rows
        + label_slot
        + b"\x00"  # checksum placeholder
    )
    body = body[:-1] + bytes([sum(body[:-1]) & 0xFF])
    assert len(body) == 267

    # Page 1: outer wrap [01][seq=0001] + body[0:247].
    page1_payload = bytes([0x01, 0x00, 0x01]) + body[:247]
    # Page 2: outer wrap [01][seq=0002] + body[247:267].
    page2_payload = bytes([0x01, 0x00, 0x02]) + body[247:]

    op1, _, raw1 = _frame_for(0x13, page1_payload)
    op2, _, raw2 = _frame_for(0x13, page2_payload)

    assembler = MacroAssembler()
    assert assembler.feed(op1, page1_payload, raw1) == []  # not yet complete
    completed = assembler.feed(op2, page2_payload, raw2)

    assert len(completed) == 1
    activity_id, region, boundaries = completed[0]
    assert activity_id == 0x65
    # The assembler strips the 7-byte preamble of frame 1 and the 3-byte
    # outer wrap of frame 2. Combined region = body[4..end] = 263 bytes.
    assert len(region) == 263
    assert region[0] == 0xC6  # key_id
    assert region[1] == 0x14  # count = 20


def _burst_payloads(records: list[tuple[int, str, int]]) -> list[bytes]:
    """The H->A payloads of one activity's macros, split as an X2 sends them.

    ``records`` holds ``(key_id, label, row_count)``. A record's first frame
    carries 244 bytes of its body, each later frame 247 (seen in a capture of
    an activity with macros of 1, 3 and 6 frames).
    """

    payloads = []
    for index, (key_id, label, row_count) in enumerate(records, 1):
        rows = bytes([0x01, 0x05, 0, 0, 0, 0, 0, 0, 0, 0xFF]) * row_count
        slot = label.encode("utf-16-be").ljust(MACRO_LABEL_LEN_X1S_X2, b"\x00")
        body = bytes([0x65, key_id, row_count]) + rows + slot + b"\x00"
        pages = [body[:244]] + [body[i : i + 247] for i in range(244, len(body), 247)]
        payloads.append(
            bytes([index, 0x00, 0x01, len(records)])
            + len(pages).to_bytes(2, "big")
            + pages[0]
        )
        payloads += [bytes([index, 0x00, n]) + page for n, page in enumerate(pages[1:], 2)]
    return payloads


@pytest.mark.parametrize(
    ("row_count", "frame_count"), [(42, 2), (43, 3), (64, 3), (121, 6)]
)
def test_assembler_reads_a_long_record_next_to_short_ones(
    row_count: int, frame_count: int
) -> None:
    """A record of three or more frames is read, and so are its neighbours."""

    records = [(1, "Movie", 4), (0xC6, "POWER_ON", row_count), (0xC7, "POWER_OFF", 6)]
    payloads = _burst_payloads(records)
    assert len(payloads) == frame_count + 2

    assembler = MacroAssembler()
    completed = []
    for payload in payloads:
        completed += assembler.feed(*_frame_for(0x13, payload))

    assert len(completed) == 1
    activity_id, region, boundaries = completed[0]
    parsed = parse_macro_records_from_burst(
        region,
        activity_id=activity_id,
        record_boundaries=boundaries,
        hub_version=HUB_VERSION_X2,
    )
    assert [(r.key_id, r.label, len(r.key_sequence)) for r in parsed] == records


def test_label_decoder_rebases_on_power_marker_prefix() -> None:
    """When a POWER_* label is prefixed with extra binding bytes, the
    decoder returns the label text from the marker onwards."""

    # 60-byte slot: 20 bytes of row-shaped bytes the hub occasionally
    # stores in the label slot prefix, then POWER_ON UTF-16BE, then nulls.
    prefix = bytes.fromhex("0a c6 00 00 00 00 00 00 01 ff 0a c5 00 00 00 00 00 00 01 ff")
    encoded_label = "POWER_ON".encode("utf-16-be")
    label_slot = (prefix + encoded_label).ljust(MACRO_LABEL_LEN_X1S_X2, b"\x00")

    key_entries = [_key_entry(device_id=0x01, key_id=0xC6, fid=0, duration=0, delay=0xFF)]
    region = (
        bytes([0xC6, len(key_entries)])
        + b"".join(key_entries)
        + label_slot
        + bytes([_MACRO_REGION_TERMINATOR])
    )

    record = parse_macro_record_from_region(
        region, activity_id=0x65, hub_version=HUB_VERSION_X1S
    )
    assert record is not None
    assert record.label == "POWER_ON"
    # The raw slot bytes are preserved verbatim for the save round-trip.
    assert record.raw_label_slot == bytes(label_slot)
