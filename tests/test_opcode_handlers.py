"""Unit tests for opcode handlers."""

from __future__ import annotations
from pathlib import Path
import sys
import types

import pytest

# Minimal stubs to import the integration without Home Assistant installed
if "homeassistant" not in sys.modules:
    ha = types.ModuleType("homeassistant")
    ha.config_entries = types.ModuleType("homeassistant.config_entries")
    ha.config_entries.ConfigEntry = object
    ha.core = types.ModuleType("homeassistant.core")
    ha.core.HomeAssistant = object
    ha.core.ServiceCall = object
    ha.helpers = types.ModuleType("homeassistant.helpers")
    ha.helpers.device_registry = types.ModuleType("homeassistant.helpers.device_registry")
    ha.helpers.entity_registry = types.ModuleType("homeassistant.helpers.entity_registry")
    ha.helpers.dispatcher = types.ModuleType("homeassistant.helpers.dispatcher")
    ha.helpers.dispatcher.async_dispatcher_send = lambda *args, **kwargs: None
    ha.helpers.dispatcher.async_dispatcher_connect = lambda *args, **kwargs: None
    ha.exceptions = types.ModuleType("homeassistant.exceptions")
    ha.exceptions.HomeAssistantError = Exception

    sys.modules["homeassistant"] = ha
    sys.modules["homeassistant.config_entries"] = ha.config_entries
    sys.modules["homeassistant.core"] = ha.core
    sys.modules["homeassistant.helpers"] = ha.helpers
    sys.modules["homeassistant.helpers.device_registry"] = ha.helpers.device_registry
    sys.modules["homeassistant.helpers.entity_registry"] = ha.helpers.entity_registry
    sys.modules["homeassistant.helpers.dispatcher"] = ha.helpers.dispatcher
    sys.modules["homeassistant.exceptions"] = ha.exceptions

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from custom_components.sofabaton_x1s.lib.frame_handlers import FrameContext
from custom_components.sofabaton_x1s.lib import opcode_handlers
from custom_components.sofabaton_x1s.lib.opcode_handlers import (
    ActivityMapHandler,
    AckReadyHandler,
    CatalogActivityHandler,
    CatalogDeviceHandler,
    IdleBehaviorHandler,
    KeymapHandler,
    MacroHandler,
    RemoteStatusReplyHandler,
    RequestIdleBehaviorHandler,
    SetIdleBehaviorHandler,
    X1CatalogActivityHandler,
    X1CatalogDeviceHandler,
    X2RemoteListRowHandler,
    _decode_x1s_activity_label,
    _decode_x1s_needs_confirm_flag,
)
from custom_components.sofabaton_x1s.lib.protocol_const import (
    ButtonName,
    OP_ACTIVITY_MAP_PAGE,
    OP_KEYMAP_EXTRA,
    OP_KEYMAP_CONT,
    OP_CATALOG_ROW_DEVICE,
    OP_KEYMAP_TBL_B,
    OP_KEYMAP_TBL_D,
    OP_KEYMAP_TBL_E,
    OP_KEYMAP_TBL_F,
    OP_KEYMAP_TBL_G,
    OP_CATALOG_ROW_ACTIVITY,
    OP_ACK_READY,
    OP_IDLE_BEHAVIOR,
    OP_REQ_ACTIVITIES,
    OP_REQ_BUTTONS,
    OP_REQ_COMMANDS,
    OP_REQ_IDLE_BEHAVIOR,
    OP_SET_IDLE_BEHAVIOR,
    OP_MACROS_A1,
    OP_MACROS_B1,
    OP_KEYMAP_ROW_TAIL,
    OP_X1_ACTIVITY,
    OP_X1_DEVICE,
    OP_X2_REMOTE_LIST_ROW,
)
from custom_components.sofabaton_x1s.lib.hub_versions import HUB_VERSION_X2
from custom_components.sofabaton_x1s.lib.x1_proxy import X1Proxy
from custom_components.sofabaton_x1s.const import HUB_VERSION_X1, HUB_VERSION_X1S


def _build_context(proxy: X1Proxy, raw_hex: str, opcode: int, name: str) -> FrameContext:
    raw = bytes.fromhex(raw_hex)
    payload = raw[4:-1]
    return FrameContext(
        proxy=proxy,
        opcode=opcode,
        direction="H→A",
        payload=payload,
        raw=raw,
        name=name,
    )


def _build_payload_context(proxy: X1Proxy, opcode: int, payload: bytes, name: str) -> FrameContext:
    raw = bytes([0xA5, 0x5A, (opcode >> 8) & 0xFF, opcode & 0xFF]) + payload + b"\x00"
    return FrameContext(
        proxy=proxy,
        opcode=opcode,
        direction="H→A",
        payload=payload,
        raw=raw,
        name=name,
    )


def test_record_banner_payload_parses_all_hub_lines() -> None:
    x1_proxy = X1Proxy("127.0.0.1", hub_version=HUB_VERSION_X1)
    x1 = x1_proxy.record_banner_payload(
        0x1A02,
        bytes.fromhex("cb383539684b6401202106091100005831204855422074657374"),
    )
    assert x1 == {
        "model": "X1",
        "production_batch": "20210609",
        "firmware_version": 17,
        "name": "X1 HUB test",
        # payload[0:6] is the hub's own MAC. Note the multicast AND
        # locally-administered bits are set on this real X1 — banner MACs
        # must never be filtered by OUI-plausibility rules.
        "mac": "CB383539684B",
    }

    x1s_proxy = X1Proxy("127.0.0.1", hub_version=HUB_VERSION_X1S)
    x1s = x1s_proxy.record_banner_payload(
        0x1D02,
        bytes.fromhex("e26a44861b45000220221120050100536f757465727261696e20687562"),
    )
    assert x1s == {
        "model": "X1S",
        "production_batch": "20221120",
        "firmware_version": 5,
        "name": "Souterrain hub",
        "mac": "E26A44861B45",
    }

    x2_proxy = X1Proxy("127.0.0.1", hub_version=HUB_VERSION_X1S)
    x2 = x2_proxy.record_banner_payload(
        0x1502,
        bytes.fromhex("fc012c39d390000320221120080100583220485542"),
    )
    assert x2 == {
        "model": "X2",
        "production_batch": "20221120",
        "firmware_version": 8,
        "name": "X2 HUB",
        "mac": "FC012C39D390",
    }
    assert x2_proxy.hub_version == "X2"


def test_record_banner_payload_accepts_nonzero_flag_bytes() -> None:
    # Bytes 13/14 are hub/firmware-dependent flag bytes whose values vary across
    # hub models and revisions. They must not gate acceptance -- earlier builds
    # required byte 14 == 0x00, which silently dropped the banner (and left the
    # hub unidentified) on hubs that report it nonzero. This is the X1S capture
    # with those two bytes forced to 0x07 / 0x03.
    proxy = X1Proxy("127.0.0.1", hub_version=HUB_VERSION_X1S)
    parsed = proxy.record_banner_payload(
        0x1D02,
        bytes.fromhex("e26a44861b45000220221120050703536f757465727261696e20687562"),
    )
    assert parsed == {
        "model": "X1S",
        "production_batch": "20221120",
        "firmware_version": 5,
        "name": "Souterrain hub",
        "mac": "E26A44861B45",
    }


def test_record_banner_payload_zero_mac_reads_as_absent() -> None:
    # An all-zero payload[0:6] means the firmware did not populate the
    # MAC field; consumers must treat it as unknown, not as a topic.
    proxy = X1Proxy("127.0.0.1", hub_version=HUB_VERSION_X1S)
    parsed = proxy.record_banner_payload(
        0x1D02,
        bytes.fromhex("000000000000000220221120050100536f757465727261696e20687562"),
    )
    assert parsed is not None
    assert parsed["mac"] is None


def test_record_banner_payload_rejects_unknown_model_code() -> None:
    # A family-0x02 frame that is not an identity banner (e.g. an unrelated H->A
    # reply) carries an unrecognised value at byte 7, which keeps this handler
    # from misparsing it.
    proxy = X1Proxy("127.0.0.1", hub_version=HUB_VERSION_X1S)
    assert (
        proxy.record_banner_payload(
            0x1D02,
            bytes.fromhex("e26a44861b45007f20221120050000536f757465727261696e20687562"),
        )
        is None
    )


def test_record_banner_payload_rejects_non_banner_family02_frame() -> None:
    # The handler matches on the opcode low byte (family 0x02), so unrelated
    # H->A frames such as a 0x4102 save-transaction reply also reach it. Even
    # when such a frame's byte 7 coincidentally lands on a known model code, its
    # bytes 8:12 are not a valid production date, so it must be rejected. This
    # frame has model byte 0x02 (X1S) but a non-date batch (ff ff ff ff).
    proxy = X1Proxy("127.0.0.1", hub_version=HUB_VERSION_X1S)
    assert (
        proxy.record_banner_payload(
            0x4102,
            bytes.fromhex("0001020304050002ffffffff050000"),
        )
        is None
    )


def test_banner_info_roundtrips_through_cache_export() -> None:
    proxy = X1Proxy("127.0.0.1", hub_version=HUB_VERSION_X1S)
    proxy.record_banner_payload(
        0x1D02,
        bytes.fromhex("e26a44861b45000220221120050100536f757465727261696e20687562"),
    )

    payload = proxy.export_cache_state()

    restored = X1Proxy("127.0.0.1", hub_version=HUB_VERSION_X1)
    restored.import_cache_state(payload)

    assert restored.get_banner_info() == {
        "model": "X1S",
        "production_batch": "20221120",
        "firmware_version": 5,
        "name": "Souterrain hub",
        "mac": "E26A44861B45",
    }
    assert restored.hub_version == "X1S"


def _start_activity_request(proxy: X1Proxy, *, allow_noninitial_rows: bool = False) -> None:
    proxy._begin_activity_request()
    if allow_noninitial_rows:
        proxy._activity_pending_generation = proxy._activity_request_inflight


def _start_device_request(proxy: X1Proxy) -> None:
    proxy._begin_device_request()


def _build_macro_raw(op_hi: int, frag_index: int, total_frags: int, act: int, payload: bytes) -> str:
    header = bytes(
        [0xA5, 0x5A, op_hi, 0x13, frag_index, 0x00, 0x01, total_frags, 0x00, 0x01, act]
    )
    raw = header + payload + b"\x00"
    return raw.hex(" ")


def _opcode_from_raw(raw_hex: str) -> int:
    raw = bytes.fromhex(raw_hex)
    return (raw[2] << 8) | raw[3]


def test_keymap_table_b_parses_buttons_response() -> None:
    proxy = X1Proxy(
        "127.0.0.1", proxy_udp_port=0, proxy_enabled=False, diag_dump=False, diag_parse=False
    )
    handler = KeymapHandler()

    frames = (
        (
            "a5 5a fa 3d 01 00 01 01 00 02 12 68 ae 07 00 00 00 00 00 2e 34 00 00 00 00 00 00 00 00 68 af 07"
            " 00 00 00 00 00 30 32 00 00 00 00 00 00 00 00 68 b1 07 00 00 00 00 00 31 33 00 00 00 00 00 00 00 00"
            " 68 b2 07 00 00 00 00 00 2f 31 00 00 00 00 00 00 00 00 68 b3 07 00 00 00 00 00 74 29 00 00 00 00 00 00"
            " 00 00 68 b5 07 00 00 00 00 00 2d 2f 00 00 00 00 00 00 00 00 68 b6 03 00 00 00 00 2e 77 79 00 00 00 00"
            " 00 00 00 00 68 b7 07 00 00 00 00 2e 78 2c 00 00 00 00 00 00 00 00 68 b8 03 00 00 00 00 00 6a 71 00 00"
            " 00 00 00 00 00 00 68 b9 03 00 00 00 00 00 33 78 00 00 00 00 00 00 00 00 68 ba 07 00 00 00 00 00 2c 2b"
            " 00 00 00 00 00 00 00 00 68 bb 07 00 00 00 00 00 8d 37 00 00 00 00 00 00 00 00 68 bc 07 00 00 00 00 27"
            " 78 35 00 00 00 00 00 00 00 00 68 bd 07 00 00 00 00 00 97 c4",
            OP_KEYMAP_TBL_B,
            "KEYMAP_TABLE_B",
        ),
        (
            "a5 5a 54 3d 01 00 02 2d 00 00 00 00 00 00 00 00 68 be 07 00 00 00 00 00 e7 36 00 00 00 00 00 00 00 00"
            " 68 bf 07 00 00 00 00 00 ec 2e 00 00 00 00 00 00 00 00 68 c0 07 00 00 00 00 00 f6 3a 00 00 00 00 00 00"
            " 00 00 68 c1 07 00 00 00 00 00 f1 2a 00 00 00 00 00 00 00 00 fc",
            OP_KEYMAP_CONT,
            "KEYMAP_CONT",
        ),
    )

    for raw_hex, opcode, name in frames:
        frame = _build_context(proxy, raw_hex, opcode, name)
        handler.handle(frame)

    assert proxy.state.buttons.get(0x68) == {
        ButtonName.UP,
        ButtonName.LEFT,
        ButtonName.RIGHT,
        ButtonName.DOWN,
        ButtonName.BACK,
        ButtonName.MENU,
        ButtonName.VOL_UP,
        ButtonName.CH_UP,
        ButtonName.MUTE,
        ButtonName.VOL_DOWN,
        ButtonName.CH_DOWN,
        ButtonName.REW,
        ButtonName.PAUSE,
        ButtonName.FWD,
        ButtonName.RED,
        ButtonName.GREEN,
        ButtonName.YELLOW,
        ButtonName.BLUE,
    }


def test_keymap_table_b_parses_x2_buttons_response() -> None:
    proxy = X1Proxy(
        "127.0.0.1", proxy_udp_port=0, proxy_enabled=False, diag_dump=False, diag_parse=False
    )
    handler = KeymapHandler()

    first_raw = (
        "a5 5a fa 3d 01 00 01 01 00 02 19 66 01 03 00 00 00 00 00 01 01 00 00 00 00"
        " 00 00 00 00 66 97 02 00 00 00 00 00 00 03 02 00 00 00 00 00 00 05 66 98 02"
        " 00 00 00 00 00 00 04 02 00 00 00 00 00 00 06 66 99 02 00 00 00 00 00 00 01"
        " 02 00 00 00 00 00 00 02 66 9c 05 00 00 00 00 00 92 0d 00 00 00 00 00 00 00"
        " 00 66 ae 05 00 00 00 00 01 13 12 00 00 00 00 00 00 00 00 66 af 05 00 00 00"
        " 00 03 28 10 00 00 00 00 00 00 00 00 66 b0 05 00 00 00 00 00 2a 1a 00 00 00"
        " 00 00 00 00 00 66 b1 05 00 00 00 00 03 29 11 00 00 00 00 00 00 00 00 66 b2"
        " 05 00 00 00 00 01 15 0f 00 00 00 00 00 00 00 00 66 b3 05 00 00 00 00 00 74"
        " 13 00 00 00 00 00 00 00 00 66 b4 05 00 00 00 00 00 88 17 00 00 00 00 00 00"
        " 00 00 66 b5 05 00 00 00 00 00 2d 18 00 00 00 00 00 00 00 00 66 b6 01 00 00"
        " 00 00 2e 77 99"
    )
    second_raw = (
        "a5 5a d2 3d 01 00 02 7a 00 00 00 00 00 00 00 00 66 b7 02 00 00 00 00 00 00"
        " 03 00 00 00 00 00 00 00 00 66 b8 01 00 00 00 00 00 6a 71 00 00 00 00 00 00"
        " 00 00 66 b9 01 00 00 00 00 00 33 79 00 00 00 00 00 00 00 00 66 ba 02 00 00"
        " 00 00 00 00 04 00 00 00 00 00 00 00 00 66 bb 05 00 00 00 00 01 d2 1d 00 00"
        " 00 00 00 00 00 00 66 bc 05 00 00 00 00 00 a6 1b 00 00 00 00 00 00 00 00 66"
        " bd 05 00 00 00 00 1b 46 15 00 00 00 00 00 00 00 00 66 be 05 00 00 00 00 00"
        " e7 1c 00 00 00 00 00 00 00 00 66 bf 05 00 00 00 00 00 ec 16 00 00 00 00 00"
        " 00 00 00 66 c0 05 00 00 00 00 00 f6 20 00 00 00 00 00 00 00 00 66 c1 05 00"
        " 00 00 00 00 f1 14 00 00 00 00 00 00 00 00 ff"
    )
    frames = (
        (first_raw, OP_KEYMAP_TBL_B, "KEYMAP_TABLE_B"),
        (second_raw, _opcode_from_raw(second_raw), "KEYMAP_TABLE_X2"),
    )

    for raw_hex, opcode, name in frames:
        frame = _build_context(proxy, raw_hex, opcode, name)
        handler.handle(frame)

    assert proxy.state.buttons.get(0x66) == {
        ButtonName.C,
        ButtonName.B,
        ButtonName.A,
        ButtonName.PLAY,
        ButtonName.UP,
        ButtonName.LEFT,
        ButtonName.OK,
        ButtonName.RIGHT,
        ButtonName.DOWN,
        ButtonName.BACK,
        ButtonName.HOME,
        ButtonName.MENU,
        ButtonName.VOL_UP,
        ButtonName.CH_UP,
        ButtonName.MUTE,
        ButtonName.VOL_DOWN,
        ButtonName.CH_DOWN,
        ButtonName.REW,
        ButtonName.PAUSE,
        ButtonName.FWD,
        ButtonName.RED,
        ButtonName.GREEN,
        ButtonName.YELLOW,
        ButtonName.BLUE,
    }




def _x2_paired_row(*, index: int, count: int, row_type: int, slot: int, name: str) -> bytes:
    """A 51-byte family-0x2F row (layout in remote_sync_frames)."""

    slots = bytearray(3)
    slots[{2: 0, 1: 1}.get(row_type, 2)] = slot
    head = bytes([index, count]) + bytes(slots) + bytes([59, 0x03]) + bytes.fromhex("20250601")
    head += bytes([0x0B, row_type, 1, 0]) + bytes.fromhex("aabbccddeeff")
    return (head + name.encode("utf-8")).ljust(0x33, b"\x00")


def _x2_proxy(hub_version: str = "X2") -> X1Proxy:
    return X1Proxy(
        "127.0.0.1", hub_version=hub_version, proxy_udp_port=0, proxy_enabled=False,
        diag_dump=False, diag_parse=False,
    )


# Live X2 capture (bench_333 C0, 2026-10-23): one paired remote, "Remote 1".
_X2_REMOTE_ROW = bytes.fromhex(
    "01 01 00 00 08 3b 04 20 25 06 10 08 00 01 00 fa ba 25 00 14 d5 52 65 6d 6f 74 65 20 31"
).ljust(0x33, b"\x00")


def test_x2_remote_list_row_caches_the_remote_target() -> None:
    proxy = _x2_proxy()
    X2RemoteListRowHandler().handle(
        _build_payload_context(proxy, OP_X2_REMOTE_LIST_ROW, _X2_REMOTE_ROW, "X2_REMOTE_LIST_ROW")
    )

    # The slot sits in byte 2 for a remote; p[1:4] (count first) gave 01 00 00.
    assert proxy.wait_for_x2_remote_sync_id(timeout=0.01) == bytes.fromhex("00 00 08")
    [row] = proxy.x2_paired_devices()
    assert (row.index, row.count, row.row_type, row.slot) == (1, 1, 0, 8)
    assert (row.battery, row.hardware, row.firmware, row.online, row.name) == (59, 4, 8, True, "Remote 1")
    assert row.mac == "faba250014d5" and row.batch == "20250610"


def test_x2_remote_list_rows_restart_on_row_one_and_skip_non_remote_targets() -> None:
    proxy = _x2_proxy()
    handler = X2RemoteListRowHandler()
    for row in (
        _x2_paired_row(index=1, count=2, row_type=2, slot=3, name="Button"),
        _x2_paired_row(index=2, count=2, row_type=0, slot=8, name="Remote"),
    ):
        handler.handle(_build_payload_context(proxy, OP_X2_REMOTE_LIST_ROW, row, "X2_REMOTE_LIST_ROW"))
    button, remote = proxy.x2_paired_devices()
    # Type 2 (a single-button RF device) carries its bit in target byte 0.
    assert button.target == bytes.fromhex("03 00 00") and not button.is_remote
    assert proxy.wait_for_x2_remote_sync_id(timeout=0.01) == remote.target == bytes.fromhex("00 00 08")

    # A new list starts at row 1: the button is gone from it.
    handler.handle(_build_payload_context(proxy, OP_X2_REMOTE_LIST_ROW, _X2_REMOTE_ROW, "X2_REMOTE_LIST_ROW"))
    assert [row.name for row in proxy.x2_paired_devices()] == ["Remote 1"]


def test_x2_remote_list_row_ignores_other_models_and_short_rows() -> None:
    row = _X2_REMOTE_ROW
    x1s = _x2_proxy("X1S")
    X2RemoteListRowHandler().handle(_build_payload_context(x1s, 0x332F, row, "REMOTE_STATUS"))
    assert x1s.x2_paired_devices() == []

    x2 = _x2_proxy()
    X2RemoteListRowHandler().handle(_build_payload_context(x2, 0x082F, bytes(8), "REMOTE_STATUS"))
    assert x2.x2_paired_devices() == [] and x2.wait_for_x2_remote_sync_id(timeout=0.01) is None

def test_req_buttons_parses_partial_final_record_example_one() -> None:
    proxy = X1Proxy(
        "127.0.0.1", proxy_udp_port=0, proxy_enabled=False, diag_dump=False, diag_parse=False
    )
    handler = KeymapHandler()

    first_raw = (
        "a5 5a fa 3d 01 00 01 01 00 02 0e 68 97 02 00 00 00 00 00 00 03 02 00 00 00 00"
        " 00 00 05 68 98 02 00 00 00 00 00 00 04 02 00 00 00 00 00 00 06 68 99 02 00"
        " 00 00 00 00 00 01 02 00 00 00 00 00 00 02 68 ae 04 00 00 00 00 01 13 11 00"
        " 00 00 00 00 00 00 00 68 af 04 00 00 00 00 03 28 0f 00 00 00 00 00 00 00 00"
        " 68 b0 04 00 00 00 00 00 2a 16 00 00 00 00 00 00 00 00 68 b1 04 00 00 00 00"
        " 03 29 10 00 00 00 00 00 00 00 00 68 b2 04 00 00 00 00 01 15 0e 00 00 00 00"
        " 00 00 00 00 68 b3 04 00 00 00 00 00 74 12 00 00 00 00 00 00 00 00 68 b4 04"
        " 00 00 00 00 07 c7 13 00 00 00 00 00 00 00 00 68 b5 04 00 00 00 00 00 2d 14"
        " 00 00 00 00 00 00 00 00 68 b6 01 00 00 00 00 2e 77 7a 00 00 00 00 00 00 00"
        " 00 68 b8 01 00 00 00 00 00 6a 71 00 00 00 00 00 00 00 00 68 b9 01 00 00 00"
        " 00 00 33 8c"
    )
    second_raw = "a5 5a 0c 3d 01 00 02 79 00 00 00 00 00 00 00 00 c4"
    frames = (
        (first_raw, OP_KEYMAP_TBL_B, "KEYMAP_TABLE_B"),
        (second_raw, _opcode_from_raw(second_raw), "KEYMAP_ROW_TAIL"),
    )

    for raw_hex, opcode, name in frames:
        frame = _build_context(proxy, raw_hex, opcode, name)
        handler.handle(frame)

    # The last row is split over the two pages: its command id is on page 2.
    assert proxy.state.button_details[0x68][ButtonName.VOL_DOWN] == {"device_id": 0x01, "command_id": 0x79}
    assert proxy.state.buttons.get(0x68) == {
        ButtonName.C,
        ButtonName.B,
        ButtonName.A,
        ButtonName.UP,
        ButtonName.LEFT,
        ButtonName.OK,
        ButtonName.RIGHT,
        ButtonName.DOWN,
        ButtonName.BACK,
        ButtonName.HOME,
        ButtonName.MENU,
        ButtonName.VOL_UP,
        ButtonName.MUTE,
        ButtonName.VOL_DOWN,
    }


def test_req_buttons_parses_partial_final_record_example_two() -> None:
    proxy = X1Proxy(
        "127.0.0.1", proxy_udp_port=0, proxy_enabled=False, diag_dump=False, diag_parse=False
    )
    handler = KeymapHandler()

    first_raw = (
        "a5 5a fa 3d 01 00 01 01 00 02 0e 67 97 02 00 00 00 00 00 00 03 02 00 00 00 00"
        " 00 00 05 67 98 02 00 00 00 00 00 00 04 02 00 00 00 00 00 00 06 67 99 02 00"
        " 00 00 00 00 00 01 02 00 00 00 00 00 00 02 67 ae 04 00 00 00 00 01 13 11 00"
        " 00 00 00 00 00 00 00 67 af 04 00 00 00 00 03 28 0f 00 00 00 00 00 00 00 00"
        " 67 b0 04 00 00 00 00 00 2a 16 00 00 00 00 00 00 00 00 67 b1 04 00 00 00 00"
        " 03 29 10 00 00 00 00 00 00 00 00 67 b2 04 00 00 00 00 01 15 0e 00 00 00 00"
        " 00 00 00 00 67 b3 04 00 00 00 00 00 74 12 00 00 00 00 00 00 00 00 67 b4 04"
        " 00 00 00 00 07 c7 13 00 00 00 00 00 00 00 00 67 b5 04 00 00 00 00 00 2d 14"
        " 00 00 00 00 00 00 00 00 67 b6 01 00 00 00 00 2e 77 7a 00 00 00 00 00 00 00"
        " 00 67 b8 01 00 00 00 00 00 6a 71 00 00 00 00 00 00 00 00 67 b9 01 00 00 00"
        " 00 00 33 7e"
    )
    second_raw = "a5 5a 0c 3d 01 00 02 79 00 00 00 00 00 00 00 00 c4"
    frames = (
        (first_raw, OP_KEYMAP_TBL_B, "KEYMAP_TABLE_B"),
        (second_raw, _opcode_from_raw(second_raw), "KEYMAP_ROW_TAIL"),
    )

    for raw_hex, opcode, name in frames:
        frame = _build_context(proxy, raw_hex, opcode, name)
        handler.handle(frame)

    # The last row is split over the two pages: its command id is on page 2.
    assert proxy.state.button_details[0x67][ButtonName.VOL_DOWN] == {"device_id": 0x01, "command_id": 0x79}
    assert proxy.state.buttons.get(0x67) == {
        ButtonName.C,
        ButtonName.B,
        ButtonName.A,
        ButtonName.UP,
        ButtonName.LEFT,
        ButtonName.OK,
        ButtonName.RIGHT,
        ButtonName.DOWN,
        ButtonName.BACK,
        ButtonName.HOME,
        ButtonName.MENU,
        ButtonName.VOL_UP,
        ButtonName.MUTE,
        ButtonName.VOL_DOWN,
    }


def test_keymap_handler_accepts_favorite_only_payload() -> None:
    proxy = X1Proxy(
        "127.0.0.1", proxy_udp_port=0, proxy_enabled=False, diag_dump=False, diag_parse=False
    )
    handler = KeymapHandler()

    favorite_records = bytes.fromhex(
        "66 01 03 00 00 00 00 00 38 03 00 00 00 00 00 00 00 00"
        " 66 02 03 00 00 00 00 00 4c 07 00 00 00 00 00 00 00 00"
    )
    # Exercise the structured keymap parser with a realistic single-frame
    # header layout whose row stream contains only favorite-style records.
    payload = bytes.fromhex("01 00 01 01 00 01 02") + favorite_records

    frame = _build_payload_context(proxy, OP_KEYMAP_TBL_B, payload, "KEYMAP_TABLE_B")

    handler.handle(frame)

    favorites = proxy.state.get_activity_favorite_slots(0x66)
    assert any(
        slot["button_id"] == 0x01
        and slot["device_id"] == 0x03
        and slot["command_id"] == 0x03
        for slot in favorites
    )
    assert any(
        slot["button_id"] == 0x02
        and slot["device_id"] == 0x03
        and slot["command_id"] == 0x07
        for slot in favorites
    )

    refs = proxy.state.get_activity_command_refs(0x66)
    assert (0x03, 0x03) in refs
    assert (0x03, 0x07) in refs
    assert 0x01 not in proxy.state.buttons.get(0x66, set())


def test_keymap_handler_parses_favorites_from_complete_response() -> None:
    proxy = X1Proxy(
        "127.0.0.1", proxy_udp_port=0, proxy_enabled=False, diag_dump=False, diag_parse=False
    )
    handler = KeymapHandler()

    frames = (
        (
            "a5 5a fa 3d 01 00 01 01 00 02 0f 66 01 03 00 00 00 00 00 38 03 00 00 00 00"
            " 00 00 00 00 66 02 03 00 00 00 00 00 4c 07 00 00 00 00 00 00 00 00 66 ae 01"
            " 00 00 00 00 00 2e 16 00 00 00 00 00 00 00 00 66 af 01 00 00 00 00 00 30 14"
            " 00 00 00 00 00 00 00 00 66 b0 01 00 00 00 00 01 88 17 00 00 00 00 00 00 00"
            " 00 66 b1 01 00 00 00 00 00 31 15 00 00 00 00 00 00 00 00 66 b2 01 00 00 00"
            " 00 00 2f 13 00 00 00 00 00 00 00 00 66 b3 01 00 00 00 00 00 74 0d 00 00 00"
            " 00 00 00 00 00 66 b4 01 00 00 00 00 07 c7 10 00 00 00 00 00 00 00 00 66 b5"
            " 01 00 00 00 00 00 2d 11 00 00 00 00 00 00 00 00 66 b6 03 00 00 00 00 2e 77"
            " 79 00 00 00 00 00 00 00 00 66 b7 01 00 00 00 00 2e 78 0f 00 00 00 00 00 00"
            " 00 00 66 b8 03 00 00 00 00 00 6a 71 00 00 00 00 00 00 00 00 66 b9 03 00 00"
            " 00 00 00 33 1f",
            OP_KEYMAP_TBL_B,
            "KEYMAP_TABLE_B",
        ),
        (
            "a5 5a 1e 3d 01 00 02 78 00 00 00 00 00 00 00 00 66 ba 01 00 00 00 00 00 2c"
            " 0e 00 00 00 00 00 00 00 00 30",
            OP_KEYMAP_CONT,
            "KEYMAP_CONT",
        ),
    )

    for raw_hex, opcode, name in frames:
        frame = _build_context(proxy, raw_hex, opcode, name)
        handler.handle(frame)

    favorites = proxy.state.get_activity_favorite_slots(0x66)
    assert any(
        slot["button_id"] == 0x01
        and slot["device_id"] == 0x03
        and slot["command_id"] == 0x03
        for slot in favorites
    )
    assert any(
        slot["button_id"] == 0x02
        and slot["device_id"] == 0x03
        and slot["command_id"] == 0x07
        for slot in favorites
    )


def test_keymap_handler_parses_additional_favorites_from_response() -> None:
    proxy = X1Proxy(
        "127.0.0.1", proxy_udp_port=0, proxy_enabled=False, diag_dump=False, diag_parse=False
    )
    handler = KeymapHandler()

    frames = (
        (
            "a5 5a fa 3d 01 00 01 01 00 02 0f 67 02 01 00 00 00 00 00 79 02 00 00 00 00"
            " 00 00 00 00 67 03 03 00 00 00 00 00 38 03 00 00 00 00 00 00 00 00 67 ae 01"
            " 00 00 00 00 00 2e 16 00 00 00 00 00 00 00 00 67 af 01 00 00 00 00 00 30 14"
            " 00 00 00 00 00 00 00 00 67 b0 01 00 00 00 00 01 88 17 00 00 00 00 00 00 00"
            " 00 67 b1 01 00 00 00 00 00 31 15 00 00 00 00 00 00 00 00 67 b2 01 00 00 00"
            " 00 00 2f 13 00 00 00 00 00 00 00 00 67 b3 01 00 00 00 00 00 74 0d 00 00 00"
            " 00 00 00 00 00 67 b4 01 00 00 00 00 07 c7 10 00 00 00 00 00 00 00 00 67 b5"
            " 01 00 00 00 00 00 2d 11 00 00 00 00 00 00 00 00 67 b6 03 00 00 00 00 2e 77"
            " 79 00 00 00 00 00 00 00 00 67 b7 01 00 00 00 00 2e 78 0f 00 00 00 00 00 00"
            " 00 00 67 b8 03 00 00 00 00 00 6a 71 00 00 00 00 00 00 00 00 67 b9 03 00 00"
            " 00 00 00 33 55",
            OP_KEYMAP_TBL_B,
            "KEYMAP_TABLE_B",
        ),
        (
            "a5 5a 1e 3d 01 00 02 78 00 00 00 00 00 00 00 00 67 ba 01 00 00 00 00 00 2c"
            " 0e 00 00 00 00 00 00 00 00 31",
            OP_KEYMAP_CONT,
            "KEYMAP_CONT",
        ),
    )

    for raw_hex, opcode, name in frames:
        frame = _build_context(proxy, raw_hex, opcode, name)
        handler.handle(frame)

    favorites = proxy.state.get_activity_favorite_slots(0x67)
    assert any(
        slot["button_id"] == 0x02
        and slot["device_id"] == 0x01
        and slot["command_id"] == 0x02
        for slot in favorites
    )
    assert any(
        slot["button_id"] == 0x03
        and slot["device_id"] == 0x03
        and slot["command_id"] == 0x03
        for slot in favorites
    )


def test_keymap_handler_finishes_burst_immediately_on_row_tail_final_frame() -> None:
    proxy = X1Proxy(
        "127.0.0.1", proxy_udp_port=0, proxy_enabled=False, diag_dump=False, diag_parse=False
    )
    handler = KeymapHandler()
    proxy._burst.start("buttons:104", now=0.0)

    first_raw = (
        "a5 5a fa 3d 01 00 01 01 00 02 0e 68 97 02 00 00 00 00 00 00 03 02 00 00 00 00"
        " 00 00 05 68 98 02 00 00 00 00 00 00 04 02 00 00 00 00 00 00 06 68 99 02 00"
        " 00 00 00 00 00 01 02 00 00 00 00 00 00 02 68 ae 04 00 00 00 00 01 13 11 00"
        " 00 00 00 00 00 00 00 68 af 04 00 00 00 00 03 28 0f 00 00 00 00 00 00 00 00"
        " 68 b0 04 00 00 00 00 00 2a 16 00 00 00 00 00 00 00 00 68 b1 04 00 00 00 00"
        " 03 29 10 00 00 00 00 00 00 00 00 68 b2 04 00 00 00 00 01 15 0e 00 00 00 00"
        " 00 00 00 00 68 b3 04 00 00 00 00 00 74 12 00 00 00 00 00 00 00 00 68 b4 04"
        " 00 00 00 00 07 c7 13 00 00 00 00 00 00 00 00 68 b5 04 00 00 00 00 00 2d 14"
        " 00 00 00 00 00 00 00 00 68 b6 01 00 00 00 00 2e 77 7a 00 00 00 00 00 00 00"
        " 00 68 b8 01 00 00 00 00 00 6a 71 00 00 00 00 00 00 00 00 68 b9 01 00 00 00"
        " 00 00 33 8c"
    )
    tail_raw = "a5 5a 0c 3d 01 00 02 79 00 00 00 00 00 00 00 00 c4"

    handler.handle(_build_context(proxy, first_raw, OP_KEYMAP_TBL_B, "KEYMAP_TABLE_B"))
    assert proxy._burst.active is True

    handler.handle(_build_context(proxy, tail_raw, OP_KEYMAP_ROW_TAIL, "KEYMAP_ROW_TAIL"))

    assert proxy._burst.active is False


def test_activity_map_handler_finishes_burst_immediately_on_last_page() -> None:
    proxy = X1Proxy(
        "127.0.0.1", proxy_udp_port=0, proxy_enabled=False, diag_dump=False, diag_parse=False
    )
    handler = ActivityMapHandler()
    proxy._pending_activity_map_requests.add(0x65)
    proxy._burst.start("activity_map:101", now=0.0)

    payload = bytearray(96)
    payload[0] = 1
    payload[3] = 1
    payload[6:8] = (0x0001).to_bytes(2, "big")
    payload[92:96] = bytes([0x01, 0x02, 0x03, 0x00])

    handler.handle(_build_payload_context(proxy, OP_ACTIVITY_MAP_PAGE, bytes(payload), "ACTIVITY_MAP_PAGE"))

    assert proxy._burst.active is False
    assert 0x65 in proxy._activity_map_complete


def test_keymap_table_d_includes_pause() -> None:
    proxy = X1Proxy(
        "127.0.0.1", proxy_udp_port=0, proxy_enabled=False, diag_dump=False, diag_parse=False
    )
    handler = KeymapHandler()

    payload = bytes.fromhex(
        "01 00 01 01 00 01 01"
        " 65 bc 02 00 00 00 00 00 a6 0e 00 00 00 00 00 00 00 00"
    )
    frame = _build_payload_context(proxy, OP_KEYMAP_TBL_D, payload, "KEYMAP_TABLE_D")

    handler.handle(frame)

    assert proxy.state.buttons.get(0x65) == {ButtonName.PAUSE}


def test_keymap_table_e_adds_volume_and_transport() -> None:
    proxy = X1Proxy(
        "127.0.0.1", proxy_udp_port=0, proxy_enabled=False, diag_dump=False, diag_parse=False
    )
    handler = KeymapHandler()

    frame = _build_context(
        proxy,
        "a5 5a bb 3d 01 00 01 01 00 01 0a 68 01 04 00 00 00 00 00 33 13 00 00 00 00 00 00 00 00 68 02 04 00 00 00 00 2e 77 14 00 00 00 00 00 00 00 00 68 03 04 00 00 00 00 00 6a 0f 00 00 00 00 00 00 00 00 68 04 04 00 00 00 00 ea 60 0e 00 00 00 00 00 00 00 00 68 b6 04 00 00 00 00 2e 77 14 00 00 00 00 00 00 00 00 68 b8 04 00 00 00 00 00 6a 0f 00 00 00 00 00 00 00 00 68 b9 04 00 00 00 00 00 33 13 00 00 00 00 00 00 00 00 68 bb 04 00 00 00 00 00 c9 12 00 00 00 00 00 00 00 00 68 bc 04 00 00 00 00 00 92 11 00 00 00 00 00 00 00 00 68 bd 04 00 00 00 00 00 ce 10 00 00 00 00 00 00 00 00 46",
        OP_KEYMAP_TBL_E,
        "KEYMAP_TABLE_E",
    )

    handler.handle(frame)

    assert proxy.state.buttons.get(0x68) == {
        ButtonName.VOL_UP,
        ButtonName.MUTE,
        ButtonName.VOL_DOWN,
        ButtonName.REW,
        ButtonName.PAUSE,
        ButtonName.FWD,
    }


def test_keymap_table_f_adds_color_buttons() -> None:
    proxy = X1Proxy(
        "127.0.0.1", proxy_udp_port=0, proxy_enabled=False, diag_dump=False, diag_parse=False
    )
    handler = KeymapHandler()

    payload = bytes.fromhex(
        "01 00 01 01 00 01 06"
        " 67 bc 01 00 00 00 00 00 a6 1f 00 00 00 00 00 00 00 00"
        " 67 bd 01 00 00 00 00 1b 46 31 00 00 00 00 00 00 00 00"
        " 67 be 01 00 00 00 00 00 e7 3b 00 00 00 00 00 00 00 00"
        " 67 bf 01 00 00 00 00 00 ec 32 00 00 00 00 00 00 00 00"
        " 67 c0 01 00 00 00 00 00 f6 3f 00 00 00 00 00 00 00 00"
        " 67 c1 01 00 00 00 00 00 f1 2e 00 00 00 00 00 00 00 00"
    )
    frame = _build_payload_context(proxy, OP_KEYMAP_TBL_F, payload, "KEYMAP_TABLE_F")

    handler.handle(frame)

    assert proxy.state.buttons.get(0x67) == {
        ButtonName.PAUSE,
        ButtonName.FWD,
        ButtonName.RED,
        ButtonName.GREEN,
        ButtonName.YELLOW,
        ButtonName.BLUE,
    }


def test_keymap_table_g_adds_volume_transport_and_red() -> None:
    proxy = X1Proxy(
        "127.0.0.1", proxy_udp_port=0, proxy_enabled=False, diag_dump=False, diag_parse=False
    )
    handler = KeymapHandler()

    frame = _build_context(
        proxy,
        "a5 5a cd 3d 01 00 01 01 00 01 0b 68 01 04 00 00 00 00 00 33 13 00 00 00 00 00 00 00 00 68 02 04 00 00 00 00 2e 77 14 00 00 00 00 00 00 00 00 68 03 04 00 00 00 00 00 6a 0f 00 00 00 00 00 00 00 00 68 04 04 00 00 00 00 ea 60 0e 00 00 00 00 00 00 00 00 68 b6 04 00 00 00 00 2e 77 14 04 00 00 00 00 2e 77 14 68 b8 04 00 00 00 00 00 6a 0f 04 00 00 00 00 ea 60 0e 68 b9 04 00 00 00 00 00 33 13 04 00 00 00 00 00 33 13 68 bb 04 00 00 00 00 00 c9 12 00 00 00 00 00 00 00 00 68 bc 04 00 00 00 00 00 92 11 00 00 00 00 00 00 00 00 68 bd 04 00 00 00 00 00 ce 10 00 00 00 00 00 00 00 00 68 be 04 00 00 00 00 ea 60 0e 00 00 00 00 00 00 00 00 4a",
        OP_KEYMAP_TBL_G,
        "KEYMAP_TABLE_G",
    )

    handler.handle(frame)

    assert proxy.state.buttons.get(0x68) == {
        ButtonName.VOL_UP,
        ButtonName.MUTE,
        ButtonName.VOL_DOWN,
        ButtonName.REW,
        ButtonName.PAUSE,
        ButtonName.FWD,
        ButtonName.RED,
    }


def test_devbtn_extra_contains_pause_and_red() -> None:
    proxy = X1Proxy(
        "127.0.0.1", proxy_udp_port=0, proxy_enabled=False, diag_dump=False, diag_parse=False
    )
    handler = KeymapHandler()

    payload = bytes.fromhex(
        "01 00 01 01 00 01 02"
        " 65 bc 02 00 00 00 00 00 a6 0e 00 00 00 00 00 00 00 00"
        " 65 be 02 00 00 00 00 00 00 20 00 00 00 00 00 00 00 00"
    )
    frame = _build_payload_context(proxy, OP_KEYMAP_EXTRA, payload, "KEYMAP_EXTRA")

    handler.handle(frame)

    assert proxy.state.buttons.get(0x65) == {ButtonName.PAUSE, ButtonName.RED}


def test_remote_status_probe_reply_queues_family_2f_payload() -> None:
    proxy = X1Proxy(
        "127.0.0.1", proxy_udp_port=0, proxy_enabled=False, diag_dump=False, diag_parse=False
    )
    handler = RemoteStatusReplyHandler()
    payload = bytes(range(20))
    frame = _build_payload_context(proxy, 0x142F, payload, "REMOTE_STATUS")

    handler.handle(frame)

    assert proxy.wait_for_ack_family_low(0x2F, timeout=0.01) == (0x142F, payload)


def test_macro_handler_drains_completed_burst_immediately(monkeypatch) -> None:
    proxy = X1Proxy(
        "127.0.0.1", proxy_udp_port=0, proxy_enabled=False, diag_dump=False, diag_parse=False
    )
    handler = MacroHandler()

    act = 0x34
    record_one = bytes([0x01]) + "Power On".encode("utf-16le") + b"\x00\x00"
    record_two = bytes([0x02]) + "Watch TV".encode("utf-16le") + b"\x00\x00"
    combined = record_one + record_two

    payload_one = combined[: len(combined) // 2]
    payload_two = combined[len(combined) // 2 :]

    raw_one = _build_macro_raw((OP_MACROS_A1 >> 8) & 0xFF, 1, 2, act, payload_one)
    raw_two = _build_macro_raw((OP_MACROS_B1 >> 8) & 0xFF, 2, 2, act, payload_two)

    opcode_one = (OP_MACROS_A1 >> 8) << 8 | (OP_MACROS_A1 & 0xFF)
    opcode_two = (OP_MACROS_B1 >> 8) << 8 | (OP_MACROS_B1 & 0xFF)

    proxy._pending_macro_requests.add(act)
    proxy._burst.queue.append((0x025C, b"\x01\x03", True, "commands:1:3"))

    sent: list[tuple[int, bytes]] = []

    monkeypatch.setattr(proxy, "can_issue_commands", lambda: True)
    monkeypatch.setattr(proxy, "_send_cmd_frame", lambda opcode, payload: sent.append((opcode, payload)))
    monkeypatch.setattr(opcode_handlers.time, "monotonic", lambda: 100.0)

    handler.handle(_build_context(proxy, raw_one, opcode_one, "MACROS_A1"))

    assert sent == []
    assert proxy._burst.active is True
    assert proxy._burst.kind == f"macros:{act}"

    handler.handle(_build_context(proxy, raw_two, opcode_two, "MACROS_B1"))

    assert sent == [(0x025C, b"\x01\x03")]
    assert proxy._burst.active is True
    assert proxy._burst.kind == "commands:1:3"
    assert proxy._burst.last_ts == 100.0 + proxy._burst.response_grace
    assert act in proxy._macros_complete
    assert act not in proxy._pending_macro_requests


def test_macro_handler_parses_sample_activity_67() -> None:
    proxy = X1Proxy(
        "127.0.0.1",
        proxy_udp_port=0,
        proxy_enabled=False,
        diag_dump=False,
        diag_parse=False,
        hub_version=HUB_VERSION_X1S,
    )
    handler = MacroHandler()

    fragments = [
        "a5 5a 64 13 01 00 01 03 00 01 67 01 03 03 01 00 00 00 00 17 18 00 00 00 ff ff ff ff ff 00 00 00 01 01 02 00 00 00 00 00 79 00 00 00 54 00 65 00 73 00 74 00 31 00 32 00 33 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 4d 15",
        "a5 5a 6e 13 02 00 01 03 00 01 67 04 03 03 01 00 00 00 00 00 00 01 ff 03 00 00 00 00 00 00 00 01 ff ff ff ff ff ff ff ff ff ff 01 01 02 00 00 00 00 00 c8 00 ff 00 74 00 65 00 73 00 74 00 32 00 33 00 34 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00",
        "a5 5a 5a 13 03 00 01 03 00 01 67 c7 02 01 c7 00 00 00 00 00 00 01 ff 03 c7 00 00 00 00 00 00 01 ff 00 50 00 4f 00 57 00 45 00 52 00 5f 00 4f 00 46 00 46 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 fd",
    ]

    for raw_hex in fragments:
        handler.handle(_build_context(proxy, raw_hex, _opcode_from_raw(raw_hex), "MACROS_SAMPLE"))

    macros = proxy.state.get_activity_macros(0x67)
    assert {entry["command_id"] for entry in macros} == {0x01, 0x04}
    assert any(entry["command_id"] == 0x01 and entry["label"] == "Test123" for entry in macros)
    assert any(entry["command_id"] == 0x04 and entry["label"] == "test234" for entry in macros)


def test_macro_handler_parses_sample_activity_67_long_label() -> None:
    proxy = X1Proxy(
        "127.0.0.1",
        proxy_udp_port=0,
        proxy_enabled=False,
        diag_dump=False,
        diag_parse=False,
        hub_version=HUB_VERSION_X1S,
    )
    handler = MacroHandler()

    fragments = [
        "a5 5a 64 13 01 00 01 05 00 01 67 01 03 03 01 00 00 00 00 17 18 00 00 00 ff ff ff ff ff 00 00 00 01 01 02 00 00 00 00 00 79 00 00 00 54 00 65 00 73 00 74 00 31 00 32 00 33 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 4d 17",
        "a5 5a 78 13 02 00 01 05 00 01 67 04 05 03 05 00 00 00 00 00 42 00 ff ff ff ff ff ff ff ff ff ff 01 01 09 00 00 00 00 04 31 00 ff ff ff ff ff ff ff ff ff ff 01 01 17 00 00 00 00 01 88 00 ff 00 74 00 65 00 73 00 74 00 32 00 33 00 34 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 de 51",
        "a5 5a 50 13 03 00 01 05 00 01 67 06 01 03 30 00 00 00 00 00 d3 00 ff 00 6d 00 61 00 63 00 72 00 6f 00 20 00 77 00 69 00 74 00 68 00 20 00 61 00 6e 00 20 00 61 00 63 00 74 00 75 00 61 00 6c 00 20 00 6c 00 6f 00 6e 00 67 00 20 00 6e 00 61 00 6d 00 65 77 5e",
        "a5 5a 6e 13 04 00 01 05 00 01 67 c6 04 01 c6 00 00 00 00 00 00 01 ff 03 c6 00 00 00 00 00 00 01 ff 01 c5 00 00 00 00 00 00 00 ff 03 c5 00 00 00 00 00 00 04 ff 00 50 00 4f 00 57 00 45 00 52 00 5f 00 4f 00 4e 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 67 cc",
        "a5 5a 5a 13 05 00 01 05 00 01 67 c7 02 01 c7 00 00 00 00 00 00 01 ff 03 c7 00 00 00 00 00 00 01 ff 00 50 00 4f 00 57 00 45 00 52 00 5f 00 4f 00 46 00 46 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 01",
    ]

    for raw_hex in fragments:
        handler.handle(_build_context(proxy, raw_hex, _opcode_from_raw(raw_hex), "MACROS_SAMPLE"))

    macros = proxy.state.get_activity_macros(0x67)
    assert {entry["command_id"] for entry in macros} == {0x01, 0x04, 0x06}
    assert any(entry["command_id"] == 0x01 and entry["label"] == "Test123" for entry in macros)
    assert any(entry["command_id"] == 0x04 and entry["label"] == "test234" for entry in macros)
    assert any(
        entry["command_id"] == 0x06 and entry["label"] == "macro with an actual long name"
        for entry in macros
    )


def test_macro_handler_parses_sample_activity_67_additional_long_label() -> None:
    proxy = X1Proxy(
        "127.0.0.1",
        proxy_udp_port=0,
        proxy_enabled=False,
        diag_dump=False,
        diag_parse=False,
        hub_version=HUB_VERSION_X1S,
    )
    handler = MacroHandler()

    fragments = [
        "a5 5a 64 13 01 00 01 06 00 01 67 01 03 03 01 00 00 00 00 17 18 00 00 00 ff ff ff ff ff 00 00 00 01 01 02 00 00 00 00 00 79 00 00 00 54 00 65 00 73 00 74 00 31 00 32 00 33 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 4d 18",
        "a5 5a 78 13 02 00 01 06 00 01 67 04 05 03 05 00 00 00 00 00 42 00 ff ff ff ff ff ff ff ff ff ff 01 01 09 00 00 00 00 04 31 00 ff ff ff ff ff ff ff ff ff ff 01 01 17 00 00 00 00 01 88 00 ff 00 74 00 65 00 73 00 74 00 32 00 33 00 34 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 de 52",
        "a5 5a 50 13 03 00 01 06 00 01 67 06 01 03 30 00 00 00 00 00 d3 00 ff 00 6d 00 61 00 63 00 72 00 6f 00 20 00 77 00 69 00 74 00 68 00 20 00 61 00 6e 00 20 00 61 00 63 00 74 00 75 00 61 00 6c 00 20 00 6c 00 6f 00 6e 00 67 00 20 00 6e 00 61 00 6d 00 65 77 5f",
        "a5 5a b4 13 04 00 01 06 00 01 67 07 0b 01 01 00 00 00 00 00 39 00 ff ff ff ff ff ff ff ff ff ff 01 01 03 00 00 00 00 01 4b 00 ff ff ff ff ff ff ff ff ff ff 01 01 06 00 00 00 00 00 92 00 ff ff ff ff ff ff ff ff ff ff 01 01 17 00 00 00 00 01 88 00 ff ff ff ff ff ff ff ff ff ff 01 01 18 00 00 00 00 00 33 00 ff ff ff ff ff ff ff ff ff ff 01 01 18 00 00 00 00 00 33 00 ff 00 61 00 6e 00 6f 00 74 00 68 00 65 00 72 00 20 00 6c 00 6f 00 6e 00 67 00 20 00 6e 00 61 00 6d 00 65 00 20 00 6e 00 6f 00 77 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 99 09",
        "a5 5a 6e 13 05 00 01 06 00 01 67 c6 04 01 c6 00 00 00 00 00 00 01 ff 03 c6 00 00 00 00 00 00 01 ff 01 c5 00 00 00 00 00 00 00 ff 03 c5 00 00 00 00 00 00 04 ff 00 50 00 4f 00 57 00 45 00 52 00 5f 00 4f 00 4e 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 67 ce",
        "a5 5a 5a 13 06 00 01 06 00 01 67 c7 02 01 c7 00 00 00 00 00 00 01 ff 03 c7 00 00 00 00 00 00 01 ff 00 50 00 4f 00 57 00 45 00 52 00 5f 00 4f 00 46 00 46 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 03",
    ]

    for raw_hex in fragments:
        handler.handle(_build_context(proxy, raw_hex, _opcode_from_raw(raw_hex), "MACROS_SAMPLE"))

    macros = proxy.state.get_activity_macros(0x67)
    assert {entry["command_id"] for entry in macros} == {0x01, 0x04, 0x06, 0x07}
    assert any(entry["command_id"] == 0x01 and entry["label"] == "Test123" for entry in macros)
    assert any(entry["command_id"] == 0x04 and entry["label"] == "test234" for entry in macros)
    assert any(
        entry["command_id"] == 0x06 and entry["label"] == "macro with an actual long name"
        for entry in macros
    )
    assert any(
        entry["command_id"] == 0x07 and entry["label"] == "another long name now" for entry in macros
    )


def test_macro_handler_parses_sample_activity_69() -> None:
    proxy = X1Proxy(
        "127.0.0.1",
        proxy_udp_port=0,
        proxy_enabled=False,
        diag_dump=False,
        diag_parse=False,
        hub_version=HUB_VERSION_X1S,
    )
    handler = MacroHandler()

    fragments = [
        "a5 5a 64 13 01 00 01 05 00 01 69 03 03 05 07 00 00 00 00 00 56 00 ff ff ff ff ff ff ff ff ff ff 01 01 09 00 00 00 00 04 31 00 ff 00 68 00 6f 00 69 00 31 00 32 00 33 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 db 35",
        "a5 5a 64 13 02 00 01 05 00 01 69 04 03 05 36 00 00 00 00 3e bb 00 ff ff ff ff ff ff ff ff ff ff 01 05 41 00 00 00 00 ae 91 00 ff 00 68 00 65 00 79 00 31 00 32 00 33 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 f9 73",
        "a5 5a 64 13 03 00 01 05 00 01 69 05 03 01 06 00 00 00 00 00 92 00 ff ff ff ff ff ff ff ff ff ff 01 01 04 00 00 00 00 00 d3 00 ff 00 62 00 6c 00 61 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 04 8b",
        "a5 5a 82 13 04 00 01 05 00 01 69 c6 06 01 c6 00 00 00 00 00 00 01 ff 03 c6 00 00 00 00 00 00 01 ff 05 c6 00 00 00 00 00 00 00 ff 01 c5 00 00 00 00 00 00 00 ff 03 c5 00 00 00 00 00 00 0a ff 05 c5 00 00 00 00 00 00 00 ff 00 50 00 4f 00 57 00 45 00 52 00 5f 00 4f 00 4e 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 69 b5 05 39",
        "a5 5a 64 13 05 00 01 05 00 01 69 c7 03 01 c7 00 00 00 00 00 00 01 ff 03 c7 00 00 00 00 00 00 01 ff 05 c7 00 00 00 00 00 00 00 ff 00 50 00 4f 00 57 00 45 00 52 00 5f 00 4f 00 46 00 46 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 d9",
    ]

    for raw_hex in fragments:
        handler.handle(_build_context(proxy, raw_hex, _opcode_from_raw(raw_hex), "MACROS_SAMPLE"))

    macros = proxy.state.get_activity_macros(0x69)
    assert {entry["command_id"] for entry in macros} == {0x03, 0x04, 0x05}
    assert any(entry["command_id"] == 0x03 and entry["label"] == "hoi123" for entry in macros)
    assert any(entry["command_id"] == 0x04 and entry["label"] == "hey123" for entry in macros)
    assert any(entry["command_id"] == 0x05 and entry["label"] == "bla" for entry in macros)


def test_macro_handler_marks_activity_complete_when_only_power_macros_exist() -> None:
    proxy = X1Proxy(
        "127.0.0.1", proxy_udp_port=0, proxy_enabled=False, diag_dump=False, diag_parse=False
    )
    handler = MacroHandler()

    proxy._pending_macro_requests.add(0x65)

    fragments = [
        "a5 5a 78 13 01 00 01 02 00 01 65 c6 08 01 c6 00 00 00 00 00 00 01 ff 02 c6 00 00 00 00 00 00 01 ff 01 c5 00 00 00 00 00 00 1a ff 02 c5 00 00 00 00 00 00 00 ff 05 c6 00 00 00 00 00 00 00 ff 05 c5 00 00 00 00 00 00 00 ff 04 c6 00 00 00 00 00 00 00 ff 04 c5 00 00 00 00 00 00 00 ff 50 4f 57 45 52 5f 4f 4e 00 00 00 00 00 00 00 00 00 00 00 00 00 00 02 00 00 00 00 00 2d 76 bb 03",
        "a5 5a 50 13 02 00 01 02 00 01 65 c7 04 01 c7 00 00 00 00 00 00 01 ff 02 c7 00 00 00 00 00 00 01 ff 05 c7 00 00 00 00 00 00 00 ff 04 c7 00 00 00 00 00 00 00 ff 50 4f 57 45 52 5f 4f 46 46 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 ff 1e a2",
    ]

    for raw_hex in fragments:
        handler.handle(_build_context(proxy, raw_hex, _opcode_from_raw(raw_hex), "MACROS_SAMPLE"))

    assert proxy.state.get_activity_macros(0x65) == []
    assert 0x65 in proxy._macros_complete
    assert 0x65 not in proxy._pending_macro_requests


def test_x1_device_row_updates_state_and_burst() -> None:
    proxy = X1Proxy(
        "127.0.0.1", proxy_udp_port=0, proxy_enabled=False, diag_dump=False, diag_parse=False
    )
    handler = X1CatalogDeviceHandler()
    _start_device_request(proxy)

    frame = _build_context(
        proxy,
        "a5 5a 7b 0b 09 00 01 09 00 01 00 01 0f 01 0a 10 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 80 00 52 6f 6b 75 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 53 74 72 65 61 6d 69 6e 67 20 53 74 69 63 6b 20 34 4b 00 00 00 00 00 00 00 00 00 00 00 00 fc 55 c0 a8 01 80 fc 00 00 fc 01 01 02 00 fc 01 fc 01 00 00 00 00 00 00 00 00 00 00 00 00 e0 5c",
        OP_X1_DEVICE,
        "X1_DEVICE",
    )

    handler.handle(frame)

    expected_raw_body = bytes(frame.payload[3:])
    assert proxy._device_pending_rows[0x09] == {
        "id": 0x01,
        "brand": "Streaming Stick 4K",
        "name": "Roku",
        "device_class": "wifi_roku",
        "device_class_code": 0x0A,
        "raw_body": expected_raw_body,
    }
    assert proxy._burst.kind == "devices"


def test_catalog_device_handler_decodes_shared_device_class_code() -> None:
    proxy = X1Proxy(
        "127.0.0.1", proxy_udp_port=0, proxy_enabled=False, diag_dump=False, diag_parse=False
    )
    handler = CatalogDeviceHandler()
    proxy._begin_device_request()

    payload = bytearray(218)
    payload[0] = 0x01
    payload[3] = 0x01
    payload[6:8] = (0x0007).to_bytes(2, "big")
    payload[10] = 0x1A
    raw = bytearray([0xA5, 0x5A, 0xD5, 0x0B]) + payload + bytearray([0x00])
    raw[36 : 36 + len("Philips hue".encode("utf-16be"))] = "Philips hue".encode("utf-16be")
    raw[96 : 96 + len("Philips hue".encode("utf-16be"))] = "Philips hue".encode("utf-16be")

    handler.handle(
        FrameContext(
            proxy=proxy,
            opcode=OP_CATALOG_ROW_DEVICE,
            direction="H→A",
            payload=bytes(payload),
            raw=bytes(raw),
            name="CATALOG_ROW_DEVICE",
        )
    )

    assert proxy.state.devices[0x07] == {
        "brand": "Philips hue",
        "name": "Philips hue",
        "device_class": "wifi_hue",
        "device_class_code": 0x1A,
        "raw_body": bytes(payload[3:]),
    }


@pytest.mark.parametrize(("code", "device_class"), [(0x1D, "rf_433mhz"), (0x1E, "rf_315mhz")])
def test_catalog_device_handler_classifies_rf_devices(code: int, device_class: str) -> None:
    proxy = X1Proxy(
        "127.0.0.1", proxy_udp_port=0, proxy_enabled=False, diag_dump=False, diag_parse=False
    )
    proxy._begin_device_request()

    payload = bytearray(218)
    payload[0] = 0x01
    payload[3] = 0x01
    payload[6:8] = (0x0009).to_bytes(2, "big")
    payload[10] = code
    payload[11] = 0x11  # RF device type
    raw = bytearray([0xA5, 0x5A, 0xD5, 0x0B]) + payload + bytearray([0x00])

    CatalogDeviceHandler().handle(
        FrameContext(
            proxy=proxy,
            opcode=OP_CATALOG_ROW_DEVICE,
            direction="H→A",
            payload=bytes(payload),
            raw=bytes(raw),
            name="CATALOG_ROW_DEVICE",
        )
    )

    assert proxy.state.devices[0x09]["device_class"] == device_class
    assert proxy.state.devices[0x09]["device_class_code"] == code


def test_catalog_device_handler_ingests_a_name_with_a_lone_surrogate() -> None:
    proxy = X1Proxy(
        "127.0.0.1", proxy_udp_port=0, proxy_enabled=False, diag_dump=False, diag_parse=False
    )
    proxy._begin_device_request()

    payload = bytearray(218)
    payload[0] = 0x01
    payload[3] = 0x01
    payload[6:8] = (0x0007).to_bytes(2, "big")
    payload[10] = 0x0D
    raw = bytearray([0xA5, 0x5A, 0xD5, 0x0B]) + payload + bytearray([0x00])
    # "TV" followed by the high half of an emoji the slot cut off.
    name = "TV".encode("utf-16be") + b"\xd8\x3d"
    raw[36 : 36 + len(name)] = name

    CatalogDeviceHandler().handle(
        FrameContext(
            proxy=proxy,
            opcode=OP_CATALOG_ROW_DEVICE,
            direction="H→A",
            payload=bytes(payload),
            raw=bytes(raw),
            name="CATALOG_ROW_DEVICE",
        )
    )
    proxy._on_devices_burst_end("devices")

    assert proxy.state.devices[0x07]["name"] == "TV"


def test_x1_activity_row_updates_state_and_trims_label() -> None:
    proxy = X1Proxy(
        "127.0.0.1", proxy_udp_port=0, proxy_enabled=False, diag_dump=False, diag_parse=False
    )
    handler = X1CatalogActivityHandler()
    _start_activity_request(proxy)

    frame = _build_context(
        proxy,
        "a5 5a 7b 3b 01 00 01 0a 00 01 00 65 02 02 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 4a 65 6c 6c 79 66 69 6e 20 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 fc 00 fc 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 3c 9c",
        OP_X1_ACTIVITY,
        "X1_ACTIVITY",
    )

    handler.handle(frame)

    assert proxy._activity_pending_rows[0x01] == {
        "id": 0x65,
        "name": "Jellyfin",
        "active": False,
        "needs_confirm": False,
    }
    assert proxy._activity_pending_hint is None
    assert proxy._burst.kind == "activities"


def test_x1_activity_active_flag_uses_correct_offset() -> None:
    proxy = X1Proxy(
        "127.0.0.1", proxy_udp_port=0, proxy_enabled=False, diag_dump=False, diag_parse=False
    )
    handler = X1CatalogActivityHandler()
    _start_activity_request(proxy)

    frame = _build_context(
        proxy,
        "a5 5a 7b 3b 01 00 01 0a 00 01 00 66 02 02 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 01 52 6f 6f 6d 20 43 6f 6e 74 72 6f 6c 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 fc 00 fc 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 3c 9c",
        OP_X1_ACTIVITY,
        "X1_ACTIVITY",
    )

    handler.handle(frame)

    assert proxy._activity_pending_rows[0x01] == {
        "id": 0x66,
        "name": "Room Control",
        "active": True,
        "needs_confirm": False,
    }
    assert proxy._activity_pending_hint == 0x66


def test_x1_activity_row_sets_needs_confirm_flag() -> None:
    proxy = X1Proxy(
        "127.0.0.1", proxy_udp_port=0, proxy_enabled=False, diag_dump=False, diag_parse=False
    )
    handler = X1CatalogActivityHandler()
    _start_activity_request(proxy, allow_noninitial_rows=True)

    frame = _build_context(
        proxy,
        "a5 5a 7b 3b 02 00 01 02 00 01 00 66 01 02 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 68 65 79 6f 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 fc 00 fc 01 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 9a 6c",
        OP_X1_ACTIVITY,
        "X1_ACTIVITY",
    )

    handler.handle(frame)

    assert proxy._activity_pending_rows[0x02] == {
        "id": 0x66,
        "name": "heyo",
        "active": False,
        "needs_confirm": True,
    }




def test_catalog_activity_handler_sets_needs_confirm_from_tail_marker() -> None:
    proxy = X1Proxy(
        "127.0.0.1", proxy_udp_port=0, proxy_enabled=False, diag_dump=False, diag_parse=False
    )
    handler = CatalogActivityHandler()
    _start_activity_request(proxy)

    payload = bytearray(214)
    payload[0] = 1
    payload[3] = 1
    payload[6:8] = (0x0065).to_bytes(2, "big")
    payload[32] = 0x01
    payload[33] = 0x00
    payload[170:174] = bytes([0xFC, 0x01, 0xFC, 0x01])

    frame = _build_payload_context(proxy, OP_CATALOG_ROW_ACTIVITY, bytes(payload), "CATALOG_ROW_ACTIVITY")
    handler.handle(frame)
    proxy._on_activities_burst_end("activities")

    assert proxy.state.activities[0x65]["needs_confirm"] is True
    assert len(proxy._activity_row_payloads[0x65]) == 214


def test_catalog_activity_handler_clears_needs_confirm_when_tail_marker_unset() -> None:
    proxy = X1Proxy(
        "127.0.0.1", proxy_udp_port=0, proxy_enabled=False, diag_dump=False, diag_parse=False
    )
    handler = CatalogActivityHandler()
    _start_activity_request(proxy, allow_noninitial_rows=True)

    payload = bytearray(214)
    payload[0] = 2
    payload[6:8] = (0x0066).to_bytes(2, "big")
    payload[170:174] = bytes([0xFC, 0x00, 0xFC, 0x00])

    frame = _build_payload_context(proxy, OP_CATALOG_ROW_ACTIVITY, bytes(payload), "CATALOG_ROW_ACTIVITY")
    handler.handle(frame)

    assert proxy._activity_pending_rows[0x02]["needs_confirm"] is False
    assert len(proxy._activity_pending_payloads[0x66]) == 214


def test_catalog_activity_handler_finishes_burst_immediately_on_final_row() -> None:
    proxy = X1Proxy(
        "127.0.0.1", proxy_udp_port=0, proxy_enabled=False, diag_dump=False, diag_parse=False
    )
    handler = CatalogActivityHandler()
    _start_activity_request(proxy)

    first = (
        "a5 5a d5 3b 01 00 01 02 00 01 00 65 01 01 00 00 00 00 00 00 00 00 00 00 "
        "00 00 00 00 00 00 00 00 00 00 00 00 00 57 00 61 00 74 00 63 00 68 00 20 "
        "00 54 00 56 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 "
        "00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 "
        "00 00 00 00 00 00 57 00 61 00 74 00 63 00 68 00 20 00 54 00 56 00 00 00 "
        "00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 "
        "00 00 00 00 00 00 00 00 00 00 00 00 fc 00 00 00 00 00 00 00 00 00 00 00 "
        "00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 "
        "00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 58"
    )
    second = (
        "a5 5a d5 3b 02 00 01 02 00 01 00 66 0d 02 00 00 00 00 00 00 00 00 00 00 "
        "00 00 00 00 00 00 00 00 00 00 00 01 00 50 00 6c 00 61 00 79 00 20 00 58 "
        "00 62 00 6f 00 78 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 "
        "00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 "
        "00 00 00 00 00 00 50 00 6c 00 61 00 79 00 20 00 58 00 62 00 6f 00 78 00 "
        "00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 "
        "00 00 00 00 00 00 00 00 00 00 00 00 fc 00 00 00 00 00 00 00 00 00 00 00 "
        "00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 "
        "00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 2e"
    )

    handler.handle(_build_context(proxy, first, OP_CATALOG_ROW_ACTIVITY, "CATALOG_ROW_ACTIVITY"))
    assert proxy._burst.active is True

    handler.handle(_build_context(proxy, second, OP_CATALOG_ROW_ACTIVITY, "CATALOG_ROW_ACTIVITY"))

    assert proxy._burst.active is False
    # state.activities also carries raw_body bytes for downstream
    # schema parsing (e.g. backup); strip it here to keep the
    # assertion focused on the catalog-row decode.
    activities_view = {
        act_id: {k: v for k, v in entry.items() if k != "raw_body"}
        for act_id, entry in proxy.state.activities.items()
    }
    assert activities_view == {
        0x65: {"name": "Watch TV", "active": False, "needs_confirm": False},
        0x66: {"name": "Play Xbox", "active": True, "needs_confirm": False},
    }
    for entry in proxy.state.activities.values():
        assert isinstance(entry.get("raw_body"), (bytes, bytearray))
        assert len(entry["raw_body"]) >= 1
    assert proxy.state.current_activity_hint == 0x66

def test_catalog_activity_handler_decodes_utf16_labels() -> None:
    proxy = X1Proxy(
        "127.0.0.1", proxy_udp_port=0, proxy_enabled=False, diag_dump=False, diag_parse=False
    )
    handler = CatalogActivityHandler()
    _start_activity_request(proxy)

    samples = [
        (
            "a5 5a d5 3b 01 00 01 03 00 01 00 65 01 01 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 57 00 61 00 74 00 63 00 68 00 20 00 53 00 68 00 69 00 65 00 6c 00 64 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 57 00 61 00 74 00 63 00 68 00 20 00 53 00 68 00 69 00 65 00 6c 00 64 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 fc 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 58",
            0x65,
            "Watch Shield",
        ),
        (
            "a5 5a d5 3b 02 00 01 03 00 01 00 66 0d 02 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 01 00 57 00 61 00 74 00 63 00 68 00 20 00 41 00 70 00 70 00 6c 00 65 00 20 00 54 00 56 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 57 00 61 00 74 00 63 00 68 00 20 00 41 00 70 00 70 00 6c 00 65 00 20 00 54 00 56 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 fc 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 2e",
            0x66,
            "Watch Apple TV",
        ),
        (
            "a5 5a d5 3b 03 00 01 03 00 01 00 67 07 03 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 50 00 43 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 50 00 43 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 fc 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 aa",
            0x67,
            "PC",
        ),
        (
            "a5 5a d5 3b 01 00 01 05 00 01 00 65 0a 01 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 57 00 61 00 74 00 63 00 68 00 20 00 61 00 20 00 6d 00 6f 00 76 00 69 00 65 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 fc 01 fc 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 a0 d8",
            0x65,
            "Watch a movie",
        ),
        (
            "a5 5a d5 3b 02 00 01 05 00 01 00 66 06 02 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 50 00 6c 00 61 00 79 00 20 00 53 00 74 00 65 00 61 00 6d 00 64 00 65 00 63 00 6b 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 fc 00 fc 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 a0 65",
            0x66,
            "Play Steamdeck",
        ),
        (
            "a5 5a d5 3b 03 00 01 05 00 01 00 67 06 03 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 50 00 6c 00 61 00 79 00 20 00 53 00 77 00 69 00 74 00 63 00 68 00 20 00 32 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 fc 01 fc 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 a0 9c",
            0x67,
            "Play Switch 2",
        ),
        (
            "a5 5a d5 3b 04 00 01 05 00 01 00 68 07 05 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 50 00 6c 00 61 00 79 00 20 00 58 00 62 00 6f 00 78 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 fc 00 fc 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 a0 7d",
            0x68,
            "Play Xbox",
        ),
        (
            "a5 5a d5 3b 05 00 01 05 00 01 00 69 07 04 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 50 00 6c 00 61 00 79 00 20 00 50 00 6c 00 61 00 79 00 73 00 74 00 61 00 74 00 69 00 6f 00 6e 00 20 00 35 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 fc 01 fc 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 a0 cb",
            0x69,
            "Play Playstation 5",
        ),
    ]

    latest_by_id: dict[int, str] = {}
    for raw_hex, act_id, expected_label in samples:
        row_idx = bytes.fromhex(raw_hex)[4]
        if row_idx == 1 and latest_by_id:
            latest_by_id = {}
            _start_activity_request(proxy)
        elif row_idx != 1 and proxy._activity_pending_generation != proxy._activity_request_inflight:
            proxy._activity_pending_generation = proxy._activity_request_inflight

        handler.handle(
            _build_context(proxy, raw_hex, _opcode_from_raw(raw_hex), "CATALOG_ROW_ACTIVITY")
        )
        latest_by_id[act_id & 0xFF] = expected_label
        if proxy._activity_request_inflight is None:
            assert proxy.state.activities[act_id & 0xFF]["name"] == expected_label
        else:
            row = next(
                value
                for value in proxy._activity_pending_rows.values()
                if int(value["id"]) == (act_id & 0xFF)
            )
            assert row["name"] == expected_label


def test_decode_x1s_activity_label_decodes_utf16be_slot() -> None:
    slot = "Watch TV".encode("utf-16-be").ljust(60, b"\x00")
    assert _decode_x1s_activity_label(slot) == "Watch TV"


def test_decode_x1s_activity_label_truncates_at_first_null_codepoint() -> None:
    # Slot is filled with two UTF-16BE strings separated by NUL; only the first wins.
    first = "Watch Apple TV".encode("utf-16-be")
    second = "Stale".encode("utf-16-be")
    slot = (first + b"\x00\x00" + second).ljust(60, b"\x00")
    assert _decode_x1s_activity_label(slot) == "Watch Apple TV"


def test_decode_x1s_activity_label_returns_empty_for_zeroed_slot() -> None:
    assert _decode_x1s_activity_label(b"\x00" * 60) == ""


def test_decode_x1s_activity_label_handles_odd_length_safely() -> None:
    # Defensive: short / odd-length input must not raise; the schema slot is 60B
    # but a malformed frame might be shorter.
    assert _decode_x1s_activity_label(b"\x00\x57\x00") == "W"


def test_decode_x1s_needs_confirm_flag_true_at_tail_marker() -> None:
    payload = bytearray(214)
    # Tail region: payload[152..212). Place fc XX fc YY near the end of it.
    payload[170:174] = bytes([0xFC, 0x01, 0xFC, 0x01])
    assert _decode_x1s_needs_confirm_flag(bytes(payload)) is True


def test_decode_x1s_needs_confirm_flag_false_when_cleared() -> None:
    payload = bytearray(214)
    payload[170:174] = bytes([0xFC, 0x00, 0xFC, 0x00])
    assert _decode_x1s_needs_confirm_flag(bytes(payload)) is False


def test_decode_x1s_needs_confirm_flag_ignores_markers_outside_tail() -> None:
    # An fc XX fc YY pattern that lands BEFORE the tail region must not be
    # interpreted as the confirm flag, even though the legacy "last 80 bytes"
    # window would have caught it.
    payload = bytearray(214)
    payload[100:104] = bytes([0xFC, 0x01, 0xFC, 0x01])  # noise before tail
    assert _decode_x1s_needs_confirm_flag(bytes(payload)) is False


def test_decode_x1s_needs_confirm_flag_handles_short_payload() -> None:
    # A truncated frame with no tail region should not raise; return False.
    assert _decode_x1s_needs_confirm_flag(b"\x00" * 80) is False


def test_clear_x1s_confirm_flag_zeroes_the_flag_only() -> None:
    proxy = X1Proxy(
        "127.0.0.1", proxy_udp_port=0, proxy_enabled=False, diag_dump=False, diag_parse=False
    )
    payload = bytearray(214)
    payload[170:174] = bytes([0xFC, 0x01, 0xFC, 0x01])
    payload[42] = 0xAB  # canary inside label slot — must be preserved

    cleared = proxy._clear_x1s_confirm_flag(bytes(payload))

    assert cleared[173] == 0x00  # flag byte
    assert cleared[170:173] == bytes([0xFC, 0x01, 0xFC])  # surrounding marker intact
    assert cleared[42] == 0xAB
    assert _decode_x1s_needs_confirm_flag(cleared) is False


def test_clear_x1s_confirm_flag_leaves_markers_outside_tail_alone() -> None:
    proxy = X1Proxy(
        "127.0.0.1", proxy_udp_port=0, proxy_enabled=False, diag_dump=False, diag_parse=False
    )
    payload = bytearray(214)
    payload[100:104] = bytes([0xFC, 0x01, 0xFC, 0x01])  # outside the tail window

    cleared = proxy._clear_x1s_confirm_flag(bytes(payload))

    # Nothing in the tail to clear, and the out-of-region marker is untouched.
    assert cleared[100:104] == bytes([0xFC, 0x01, 0xFC, 0x01])


def test_activity_map_ignores_control_tuples_from_x1_tail() -> None:
    proxy = X1Proxy(
        "127.0.0.1", proxy_udp_port=0, proxy_enabled=False, diag_dump=False, diag_parse=False
    )
    handler = ActivityMapHandler()

    act = 0x66
    proxy._pending_activity_map_requests.add(act)

    frames = (
        "a5 5a 7b 6d 01 00 01 03 00 01 00 01 13 01 0d 07 fc f4 7a 6f 97 eb 45 a4 a5 35 a3 b6 57 b1 f4 25 00 1d 00 01 44 65 6e 6f 6e 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 44 65 6e 6f 6e 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 fc 00 00 fc 01 01 03 00 fc 01 fc 01 00 00 00 00 00 00 00 00 00 00 00 00 9a 45",
        "a5 5a 7b 6d 02 00 01 03 00 01 00 02 01 02 0d 02 6f 77 c5 1b b1 22 43 25 90 64 5c f8 86 a9 83 ee 00 00 00 01 53 6f 6e 79 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 53 6f 6e 79 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 fc 00 00 fc 02 01 03 00 fc 00 fc 01 00 00 00 00 00 00 00 00 00 00 00 00 3e 73",
    )

    for raw_hex in frames:
        raw = bytes.fromhex(raw_hex)
        frame = FrameContext(
            proxy=proxy,
            opcode=0x7B6D,
            direction="H→A",
            payload=raw[4:-1],
            raw=raw,
            name="ACTIVITY_MAP_PAGE",
        )
        handler.handle(frame)

    assert proxy.state.get_activity_command_refs(act) == set()
    assert proxy.state.get_activity_members(act) == [0x01, 0x02]


def test_activity_map_x1s_tracks_members_without_creating_favorite_refs() -> None:
    proxy = X1Proxy(
        "127.0.0.1",
        proxy_udp_port=0,
        proxy_enabled=False,
        diag_dump=False,
        diag_parse=False,
        hub_version=HUB_VERSION_X1S,
    )
    handler = ActivityMapHandler()

    act = 0x65
    proxy._pending_activity_map_requests.add(act)

    frames = (
        "a5 5a d5 6d 01 00 01 02 00 01 00 03 0b 02 0d 07 fc f4 7a 6f 97 eb 45 a4 a5 35 a3 b6 57 b1 f4 25 00 05 00 01 00 44 00 65 00 6e 00 6f 00 6e 00 20 00 41 00 56 00 43 00 2d 00 58 00 33 00 38 00 30 00 30 00 48 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 44 00 65 00 6e 00 6f 00 6e 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 fc 00 00 fc 01 01 03 00 fc 01 fc 01 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 92 0b",
        "a5 5a d5 6d 02 00 01 02 00 01 00 07 07 04 0d 03 35 d8 9f 8f bb fb 4c 69 89 76 a6 42 5a d3 95 b9 00 00 00 00 00 58 00 62 00 6f 00 78 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 58 00 62 00 6f 00 78 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 fc 00 00 fc 02 01 02 00 fc 01 fc 01 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 56 00",
    )

    for raw_hex in frames:
        raw = bytes.fromhex(raw_hex)
        frame = FrameContext(
            proxy=proxy,
            opcode=0xD56D,
            direction="H→A",
            payload=raw[4:-1],
            raw=raw,
            name="ACTIVITY_MAP_PAGE_X1S",
        )
        handler.handle(frame)

    assert proxy.state.get_activity_members(act) == [0x03, 0x07]
    assert proxy.state.get_activity_command_refs(act) == set()
    assert proxy.state.get_activity_favorite_slots(act) == []


def test_catalog_device_handler_keeps_mdns_hub_version() -> None:
    proxy = X1Proxy(
        "127.0.0.1", proxy_udp_port=0, proxy_enabled=False, diag_dump=False, diag_parse=False, hub_version=HUB_VERSION_X1
    )
    handler = CatalogDeviceHandler()
    proxy._begin_device_request()

    payload = bytes([0x01, 0x00, 0x01, 0x06, 0x00, 0x01, 0x00, 0x06]) + (b"\x00" * 210)
    frame = _build_payload_context(proxy, 0xD50B, payload, "CATALOG_ROW_DEVICE")
    handler.handle(frame)

    assert proxy.hub_version == HUB_VERSION_X1


def test_x1_catalog_device_handler_keeps_mdns_hub_version() -> None:
    proxy = X1Proxy(
        "127.0.0.1", proxy_udp_port=0, proxy_enabled=False, diag_dump=False, diag_parse=False, hub_version=HUB_VERSION_X1S
    )
    handler = X1CatalogDeviceHandler()
    proxy._begin_device_request()

    payload = bytes([0x01, 0x00, 0x01, 0x06, 0x00, 0x01, 0x00, 0x06]) + (b"\x00" * 80)
    frame = _build_payload_context(proxy, OP_X1_DEVICE, payload, "X1_DEVICE")
    handler.handle(frame)

    assert proxy.hub_version == HUB_VERSION_X1S


def test_idle_behavior_reply_updates_device_cache() -> None:
    proxy = X1Proxy(
        "127.0.0.1", proxy_udp_port=0, proxy_enabled=False, diag_dump=False, diag_parse=False
    )
    handler = IdleBehaviorHandler()
    proxy.state.devices[0x0C] = {
        "name": "TV",
        "device_class": "ir",
        "device_class_code": 0x0D,
    }

    frame = _build_payload_context(proxy, OP_IDLE_BEHAVIOR, bytes([0x0C, 0x03]), "IDLE_BEHAVIOR")
    handler.handle(frame)

    assert proxy.state.devices[0x0C]["idle_behavior"] == 3
    assert "power_mode" not in proxy.state.devices[0x0C]


def test_set_idle_behavior_handler_updates_cache_from_app_command() -> None:
    proxy = X1Proxy(
        "127.0.0.1", proxy_udp_port=0, proxy_enabled=False, diag_dump=False, diag_parse=False
    )
    handler = SetIdleBehaviorHandler()
    proxy.state.devices[0x0C] = {"name": "TV"}

    frame = _build_payload_context(
        proxy,
        OP_SET_IDLE_BEHAVIOR,
        bytes([0x0C, 0x02]),
        "SET_IDLE_BEHAVIOR",
    )
    handler.handle(frame)

    assert proxy.state.devices[0x0C]["idle_behavior"] == 2


def test_request_idle_behavior_handler_is_non_mutating() -> None:
    proxy = X1Proxy(
        "127.0.0.1", proxy_udp_port=0, proxy_enabled=False, diag_dump=False, diag_parse=False
    )
    handler = RequestIdleBehaviorHandler()

    frame = _build_payload_context(
        proxy,
        OP_REQ_IDLE_BEHAVIOR,
        bytes([0x0C]),
        "REQ_IDLE_BEHAVIOR",
    )
    handler.handle(frame)

    assert proxy.state.devices == {}


def test_device_snapshot_commit_preserves_cached_idle_behavior() -> None:
    proxy = X1Proxy(
        "127.0.0.1", proxy_udp_port=0, proxy_enabled=False, diag_dump=False, diag_parse=False
    )
    proxy.state.devices[0x0C] = {
        "name": "TV",
        "brand": "Sony",
        "idle_behavior": 3,
    }
    proxy.record_idle_behavior_value(0x0C, 3)
    proxy._begin_device_request()

    accepted = proxy.ingest_device_row(
        row_idx=1,
        expected_rows=1,
        dev_id=0x0C,
        device={
            "brand": "Sony",
            "name": "TV",
            "device_class": "ir",
            "device_class_code": 0x0D,
        },
    )
    assert accepted is True

    proxy._on_devices_burst_end("devices")

    assert proxy.state.devices[0x0C]["idle_behavior"] == 3


def test_keymap_handler_parses_x2_followup_d73d_page_buttons() -> None:
    proxy = X1Proxy(
        "127.0.0.1", proxy_udp_port=0, proxy_enabled=False, diag_dump=False, diag_parse=False
    )
    handler = KeymapHandler()

    frames = (
        (
            "a5 5a fa 3d 01 00 01 01 00 03 27 65 05 03 00 00 00 00 00 01 01 00 00 00 00 00 00 00 00 65 06 03 00 00 00 00 2f 24 1d 00 00 00 00 00 00 00 00 65 07 03 00 00 00 00 31 f6 1f 00 00 00 00 00 00 00 00 65 97 03 00 00 00 00 31 f6 1f 03 00 00 00 00 31 f6 1f 65 99 03 00 00 00 00 2f 24 1d 03 00 00 00 00 2f 24 1d 65 9a 01 00 00 00 00 07 c7 19 00 00 00 00 00 00 00 00 65 9c 01 00 00 00 00 00 92 01 00 00 00 00 00 00 00 00 65 9d 01 00 00 00 00 07 c7 19 00 00 00 00 00 00 00 00 65 9f 03 00 00 00 00 00 38 04 00 00 00 00 00 00 00 00 65 a0 03 00 00 00 00 04 28 11 00 00 00 00 00 00 00 00 65 a1 03 00 00 00 00 00 65 0d 00 00 00 00 00 00 00 00 65 a2 03 00 00 00 00 00 60 0c 00 00 00 00 00 00 00 00 65 a3 03 00 00 00 00 00 5b 0b 00 00 00 00 00 00 00 00 65 a4 03 00 00 00 00 00 56 89",
            OP_KEYMAP_TBL_B,
            "KEYMAP_TABLE_B",
        ),
        (
            "a5 5a fa 3d 01 00 02 0a 00 00 00 00 00 00 00 00 65 a5 03 00 00 00 00 00 51 09 00 00 00 00 00 00 00 00 65 a6 03 00 00 00 00 00 4c 08 00 00 00 00 00 00 00 00 65 a7 03 00 00 00 00 00 47 07 00 00 00 00 00 00 00 00 65 a8 03 00 00 00 00 00 42 06 00 00 00 00 00 00 00 00 65 a9 03 00 00 00 00 00 3d 05 00 00 00 00 00 00 00 00 65 ae 01 00 00 00 00 01 13 20 00 00 00 00 00 00 00 00 65 af 01 00 00 00 00 03 28 1f 00 00 00 00 00 00 00 00 65 b0 01 00 00 00 00 00 2a 1e 00 00 00 00 00 00 00 00 65 b1 01 00 00 00 00 03 29 1d 00 00 00 00 00 00 00 00 65 b2 01 00 00 00 00 01 15 1c 00 00 00 00 00 00 00 00 65 b3 01 00 00 00 00 00 74 1b 00 00 00 00 00 00 00 00 65 b4 01 00 00 00 00 07 c7 19 00 00 00 00 00 00 00 00 65 b5 01 00 00 00 00 00 2d 18 00 00 00 00 00 00 00 00 65 b6 03 00 ea",
            OP_KEYMAP_TBL_B,
            "KEYMAP_TABLE_B",
        ),
        (
            "a5 5a d7 3d 01 00 03 00 00 00 2e 77 42 03 00 00 00 00 2e 77 42 65 b7 01 00 00 00 00 2e 78 16 00 00 00 00 00 00 00 00 65 b8 03 00 00 00 00 00 6a 38 00 00 00 00 00 00 00 00 65 b9 03 00 00 00 00 00 33 41 00 00 00 00 00 00 00 00 65 ba 01 00 00 00 00 00 2c 13 00 00 00 00 00 00 00 00 65 bb 01 00 00 00 00 01 d2 12 00 00 00 00 00 00 00 00 65 bc 01 00 00 00 00 00 a6 02 00 00 00 00 00 00 00 00 65 bd 01 00 00 00 00 1b 46 11 00 00 00 00 00 00 00 00 65 be 03 00 00 00 00 2f 24 1d 03 00 00 00 00 2f 24 1d 65 bf 03 00 00 00 00 31 f6 1f 03 00 00 00 00 31 f6 1f 65 c0 01 00 00 00 00 00 f6 0e 00 00 00 00 00 00 00 00 65 c1 01 00 00 00 00 00 f1 0d 00 00 00 00 00 00 00 00 ea",
            _opcode_from_raw(
                "a5 5a d7 3d 01 00 03 00 00 00 2e 77 42 03 00 00 00 00 2e 77 42 65 b7 01 00 00 00 00 2e 78 16 00 00 00 00 00 00 00 00 65 b8 03 00 00 00 00 00 6a 38 00 00 00 00 00 00 00 00 65 b9 03 00 00 00 00 00 33 41 00 00 00 00 00 00 00 00 65 ba 01 00 00 00 00 00 2c 13 00 00 00 00 00 00 00 00 65 bb 01 00 00 00 00 01 d2 12 00 00 00 00 00 00 00 00 65 bc 01 00 00 00 00 00 a6 02 00 00 00 00 00 00 00 00 65 bd 01 00 00 00 00 1b 46 11 00 00 00 00 00 00 00 00 65 be 03 00 00 00 00 2f 24 1d 03 00 00 00 00 2f 24 1d 65 bf 03 00 00 00 00 31 f6 1f 03 00 00 00 00 31 f6 1f 65 c0 01 00 00 00 00 00 f6 0e 00 00 00 00 00 00 00 00 65 c1 01 00 00 00 00 00 f1 0d 00 00 00 00 00 00 00 00 ea"
            ),
            "KEYMAP_TABLE_X2",
        ),
    )

    for raw_hex, opcode, name in frames:
        handler.handle(_build_context(proxy, raw_hex, opcode, name))

    expected = {
        ButtonName.UP,
        ButtonName.DOWN,
        ButtonName.LEFT,
        ButtonName.RIGHT,
        ButtonName.HOME,
        ButtonName.BACK,
        ButtonName.MENU,
        ButtonName.VOL_UP,
    }
    assert expected.issubset(proxy.state.buttons.get(0x65, set()))


def test_ack_ready_skips_button_and_command_prefetch_when_cached() -> None:
    proxy = X1Proxy(
        "127.0.0.1", proxy_udp_port=0, proxy_enabled=False, diag_dump=False, diag_parse=False
    )
    handler = AckReadyHandler()

    proxy.state.current_activity_hint = 0x68
    proxy.hub_version = HUB_VERSION_X1S
    proxy.state.buttons[0x68] = {174, 176}
    proxy.state.commands[0x68] = {1: "Power"}
    proxy._commands_complete.add(0x68)

    captured: list[tuple[int, bytes, dict]] = []

    def _enqueue(opcode: int, payload: bytes = b"", **kwargs):
        captured.append((opcode, payload, kwargs))
        return True

    proxy.enqueue_cmd = _enqueue  # type: ignore[assignment]
    proxy.can_issue_commands = lambda: True  # type: ignore[assignment]

    frame = _build_payload_context(proxy, OP_ACK_READY, b"\x00", "ACK_READY")
    handler.handle(frame)

    assert [row[0] for row in captured] == [OP_REQ_ACTIVITIES]


def test_ack_ready_prefetches_when_cache_missing() -> None:
    proxy = X1Proxy(
        "127.0.0.1", proxy_udp_port=0, proxy_enabled=False, diag_dump=False, diag_parse=False
    )
    handler = AckReadyHandler()

    proxy.state.current_activity_hint = 0x68
    proxy.hub_version = HUB_VERSION_X1S

    captured: list[tuple[int, bytes, dict]] = []

    def _enqueue(opcode: int, payload: bytes = b"", **kwargs):
        captured.append((opcode, payload, kwargs))
        return True

    proxy.enqueue_cmd = _enqueue  # type: ignore[assignment]
    proxy.can_issue_commands = lambda: True  # type: ignore[assignment]

    frame = _build_payload_context(proxy, OP_ACK_READY, b"\x00", "ACK_READY")
    handler.handle(frame)

    opcodes = [row[0] for row in captured]
    assert OP_REQ_ACTIVITIES in opcodes
    assert OP_REQ_BUTTONS in opcodes
    assert OP_REQ_COMMANDS not in opcodes


def _redundant_off_proxy() -> tuple[X1Proxy, list[str]]:
    proxy = X1Proxy(
        "127.0.0.1", proxy_udp_port=0, proxy_enabled=False, diag_dump=False, diag_parse=False
    )
    proxy.enqueue_cmd = lambda *args, **kwargs: True  # type: ignore[assignment]
    fired: list[str] = []
    proxy.on_redundant_off_press(lambda: fired.append("off"))
    return proxy, fired


def test_ack_ready_while_off_fires_redundant_off_after_state_stays_off() -> None:
    proxy, fired = _redundant_off_proxy()
    proxy.can_issue_commands = lambda: True  # type: ignore[assignment]
    proxy._activities_catalog_ready = True
    assert proxy.state.current_activity is None

    handler = AckReadyHandler()
    handler.handle(_build_payload_context(proxy, OP_ACK_READY, b"\x00", "ACK_READY"))
    assert fired == []  # armed, not fired yet

    # The auto REQ_ACTIVITIES burst completes and the hub is still off.
    proxy.handle_active_state("activities")
    assert fired == ["off"]

    # A later burst without a fresh ACK_READY must not fire again.
    proxy.handle_active_state("activities")
    assert fired == ["off"]


def test_ack_ready_while_off_does_not_fire_when_an_activity_started() -> None:
    proxy, fired = _redundant_off_proxy()
    proxy.can_issue_commands = lambda: True  # type: ignore[assignment]
    proxy._activities_catalog_ready = True

    changes: list[tuple] = []
    proxy.on_activity_change(lambda new_id, old_id, name: changes.append((new_id, old_id)))

    handler = AckReadyHandler()
    handler.handle(_build_payload_context(proxy, OP_ACK_READY, b"\x00", "ACK_READY"))

    # The refresh reveals an activity actually started.
    proxy.state.set_hint(0x68)
    proxy.handle_active_state("activities")
    assert fired == []
    assert changes == [(0x68, None)]


def test_ack_ready_while_off_requires_known_catalog() -> None:
    # At session start the state is None because it was never fetched;
    # that must not arm the redundant-OFF check.
    proxy, fired = _redundant_off_proxy()
    proxy.can_issue_commands = lambda: True  # type: ignore[assignment]
    assert proxy._activities_catalog_ready is False

    handler = AckReadyHandler()
    handler.handle(_build_payload_context(proxy, OP_ACK_READY, b"\x00", "ACK_READY"))
    proxy.handle_active_state("activities")
    assert fired == []


def test_ack_ready_with_proxy_client_fires_redundant_off_directly() -> None:
    proxy, fired = _redundant_off_proxy()
    proxy.can_issue_commands = lambda: False  # type: ignore[assignment]
    proxy._activities_catalog_ready = True

    handler = AckReadyHandler()
    handler.handle(_build_payload_context(proxy, OP_ACK_READY, b"\x00", "ACK_READY"))
    assert fired == ["off"]


# ---------------------------------------------------------------------------
# External activity state (MQTT fast path) + settling gate
# ---------------------------------------------------------------------------


def _external_state_proxy() -> tuple[X1Proxy, list[tuple]]:
    proxy = X1Proxy(
        "127.0.0.1", proxy_udp_port=0, proxy_enabled=False, diag_dump=False, diag_parse=False
    )
    proxy.enqueue_cmd = lambda *args, **kwargs: True  # type: ignore[assignment]
    proxy._activities_catalog_ready = True
    proxy.state.activities = {0x67: {"name": "Music"}, 0x68: {"name": "Movie"}}
    changes: list[tuple] = []
    proxy.on_activity_change(lambda new_id, old_id, name: changes.append((new_id, old_id, name)))
    return proxy, changes


def test_external_state_flips_and_arms_gate() -> None:
    proxy, changes = _external_state_proxy()
    assert proxy._external_settle_event.is_set()

    assert proxy.apply_external_activity_state(0x68) is True
    assert proxy.state.current_activity == 0x68
    assert changes == [(0x68, None, "Movie")]
    # The settling gate is armed until ACK_READY.
    assert not proxy._external_settle_event.is_set()

    # The verify path (ACK_READY -> REQ_ACTIVITIES burst) re-derives the
    # same hint: no duplicate notification.
    proxy.handle_active_state("activities")
    assert changes == [(0x68, None, "Movie")]


def test_external_state_requires_catalog() -> None:
    proxy, changes = _external_state_proxy()
    proxy._activities_catalog_ready = False

    assert proxy.apply_external_activity_state(0x68) is False
    assert proxy.state.current_activity is None
    assert changes == []
    assert proxy._external_settle_event.is_set()


def test_external_state_unknown_id_ignored() -> None:
    proxy, changes = _external_state_proxy()

    assert proxy.apply_external_activity_state(0x99) is False
    assert proxy.state.current_activity is None
    assert changes == []
    assert proxy._external_settle_event.is_set()


def test_external_state_noop_when_ack_ready_won() -> None:
    # ACK_READY -> REQ_ACTIVITIES landed first; the late MQTT push must
    # not re-notify or re-arm the gate.
    proxy, changes = _external_state_proxy()
    proxy.state.set_hint(0x68)
    proxy.handle_active_state("activities")
    assert changes == [(0x68, None, "Movie")]

    assert proxy.apply_external_activity_state(0x68) is False
    assert changes == [(0x68, None, "Movie")]
    assert proxy._external_settle_event.is_set()


def test_external_state_off_and_stale_push_correction() -> None:
    proxy, changes = _external_state_proxy()
    proxy.apply_external_activity_state(0x67)
    assert changes[-1] == (0x67, None, "Music")

    # OFF push (hub publishes activity_id 255 -> caller maps to None).
    assert proxy.apply_external_activity_state(None) is True
    assert proxy.state.current_activity is None
    assert changes[-1] == (None, 0x67, None)

    # A wrong push is corrected by the next activities burst (the
    # verify-anyway path): state follows the hub rows, not the push.
    proxy.apply_external_activity_state(0x67)
    proxy.state.set_hint(0x68)
    proxy.handle_active_state("activities")
    assert proxy.state.current_activity == 0x68
    assert changes[-1] == (0x68, 0x67, "Movie")


def test_ack_ready_releases_settle_gate() -> None:
    proxy, _changes = _external_state_proxy()
    proxy.can_issue_commands = lambda: True  # type: ignore[assignment]
    proxy.apply_external_activity_state(0x68)
    assert not proxy._external_settle_event.is_set()

    handler = AckReadyHandler()
    handler.handle(_build_payload_context(proxy, OP_ACK_READY, b"\x00", "ACK_READY"))
    assert proxy._external_settle_event.is_set()


def test_hub_disconnect_releases_settle_gate() -> None:
    proxy, _changes = _external_state_proxy()
    proxy.apply_external_activity_state(0x68)
    assert not proxy._external_settle_event.is_set()

    proxy._notify_hub_state(False)
    assert proxy._external_settle_event.is_set()


def test_external_state_skips_gate_while_ack_ready_refresh_in_flight() -> None:
    # ACK_READY beat the MQTT push (instant macro plus broker latency) and
    # its REQ_ACTIVITIES burst has not landed yet: the push still flips
    # state, but no later ACK_READY exists to release a gate armed now, so
    # the gate must stay open instead of holding commands for the timeout.
    proxy, changes = _external_state_proxy()
    proxy.can_issue_commands = lambda: True  # type: ignore[assignment]

    handler = AckReadyHandler()
    handler.handle(_build_payload_context(proxy, OP_ACK_READY, b"\x00", "ACK_READY"))
    assert proxy._ack_ready_refresh_pending

    assert proxy.apply_external_activity_state(0x68) is True
    assert proxy.state.current_activity == 0x68
    assert changes == [(0x68, None, "Movie")]
    assert proxy._external_settle_event.is_set()

    # The in-flight burst lands, agrees with the push, and clears the
    # window: no duplicate notification.
    proxy.handle_active_state("activities")
    assert changes == [(0x68, None, "Movie")]
    assert not proxy._ack_ready_refresh_pending

    # The next transition's push (arriving before its ACK_READY, the
    # normal order) arms the gate again.
    assert proxy.apply_external_activity_state(0x67) is True
    assert not proxy._external_settle_event.is_set()


def test_hub_disconnect_clears_ack_ready_refresh_window() -> None:
    proxy, _changes = _external_state_proxy()
    proxy.can_issue_commands = lambda: True  # type: ignore[assignment]
    AckReadyHandler().handle(
        _build_payload_context(proxy, OP_ACK_READY, b"\x00", "ACK_READY")
    )
    assert proxy._ack_ready_refresh_pending

    proxy._notify_hub_state(False)
    assert not proxy._ack_ready_refresh_pending


def _queued_refresh_proxy() -> X1Proxy:
    """X2 proxy on the real request queue; only transport I/O is stubbed."""

    proxy = X1Proxy(
        "127.0.0.1",
        proxy_udp_port=0,
        proxy_enabled=False,
        diag_dump=False,
        diag_parse=False,
        hub_version=HUB_VERSION_X2,
    )
    proxy.transport.can_issue_commands = lambda: True  # type: ignore[assignment]
    proxy.transport.send_local = lambda frame: None  # type: ignore[assignment]
    proxy.state.activities = {
        0x65: {"id": 0x65, "name": "Watch TV", "active": True, "needs_confirm": False},
        0x66: {"id": 0x66, "name": "Music", "active": False, "needs_confirm": False},
    }
    proxy.state.set_hint(0x65)
    proxy.state.update_activity_state()
    proxy._activities_catalog_ready = True
    proxy.state.buttons[0x65] = {}
    return proxy


def _expire_current_burst(proxy: X1Proxy) -> None:
    assert proxy._burst.active
    proxy._burst.tick(
        proxy._burst.last_ts + proxy._burst.idle_s + 0.01,
        can_issue=proxy.can_issue_commands,
        sender=proxy._send_cmd_frame,
    )


def _complete_activities_burst(proxy: X1Proxy, *, active: int) -> None:
    for row, act_id in enumerate((0x65, 0x66), 1):
        proxy.ingest_activity_row(
            row_idx=row,
            expected_rows=2,
            act_id=act_id,
            activity={
                "id": act_id,
                "name": "Activity",
                "active": act_id == active,
                "needs_confirm": False,
            },
        )
    if proxy._burst.active:
        assert proxy._burst.finish(
            "activities", can_issue=proxy.can_issue_commands, sender=proxy._send_cmd_frame
        )
    assert proxy.last_activities_burst_committed


def test_older_read_completion_keeps_queued_ack_ready_refresh_window() -> None:
    # Issue #282: ordinary read A is in flight when ACK_READY arrives, so
    # the ACK refresh B queues behind it. A's completion must not clear
    # the window that belongs to B: the MQTT push for the acknowledged
    # transition landing before B commits would otherwise arm a settle
    # gate that no later ACK_READY releases (a full-timeout command hold).
    proxy = _queued_refresh_proxy()
    assert proxy.request_activities()  # read A
    AckReadyHandler().handle(
        _build_payload_context(proxy, OP_ACK_READY, b"\x00", "ACK_READY")
    )
    assert proxy._ack_ready_refresh_pending
    assert [kind for *_, kind in proxy._burst.queue] == ["activities"]

    _expire_current_burst(proxy)  # A unanswered; scheduler starts B
    assert proxy._burst.active and not proxy._burst.queue
    assert proxy._ack_ready_refresh_pending

    assert proxy.apply_external_activity_state(0x66) is True
    assert proxy.state.current_activity == 0x66
    assert proxy._external_settle_event.is_set()

    # B lands and agrees with the push: window closed, gate still open.
    _complete_activities_burst(proxy, active=0x66)
    assert not proxy._ack_ready_refresh_pending
    assert proxy._external_settle_event.is_set()

    # The next transition's push (normal MQTT-before-ACK order) arms again.
    assert proxy.apply_external_activity_state(0x65) is True
    assert not proxy._external_settle_event.is_set()


def test_ack_ready_refresh_window_closes_after_last_queued_read() -> None:
    # The window may outlive the ACK refresh by one read when another
    # REQ_ACTIVITIES was queued behind it (accepted trade-off), but it must
    # close when that read ends rather than stick and disable the gate.
    proxy = _queued_refresh_proxy()
    assert proxy.request_activities()  # read A
    AckReadyHandler().handle(
        _build_payload_context(proxy, OP_ACK_READY, b"\x00", "ACK_READY")
    )
    _expire_current_burst(proxy)  # B starts
    assert proxy.request_activities()  # ordinary read C queued behind B
    assert proxy._ack_ready_refresh_pending

    _complete_activities_burst(proxy, active=0x65)  # B ends, C starts
    assert proxy._burst.active and not proxy._burst.queue
    assert proxy._ack_ready_refresh_pending

    _complete_activities_burst(proxy, active=0x65)  # C ends
    assert not proxy._burst.active
    assert not proxy._ack_ready_refresh_pending

    assert proxy.apply_external_activity_state(0x66) is True
    assert not proxy._external_settle_event.is_set()


def test_ack_ready_after_external_off_does_not_fire_redundant_off() -> None:
    # A real A -> OFF transition whose MQTT push beat the ACK_READY: the
    # companion ACK_READY sees current_activity None, but that is the
    # already-applied transition, not a redundant OFF press.
    proxy, _changes = _external_state_proxy()
    fired: list[str] = []
    proxy.on_redundant_off_press(lambda: fired.append("off"))
    proxy.can_issue_commands = lambda: True  # type: ignore[assignment]

    proxy.apply_external_activity_state(0x68)
    proxy.notify_hub_ready()  # settle the switch-on transition
    proxy.apply_external_activity_state(None)

    handler = AckReadyHandler()
    handler.handle(_build_payload_context(proxy, OP_ACK_READY, b"\x00", "ACK_READY"))
    # The verify burst confirms off with no change: still no false fire.
    proxy.handle_active_state("activities")
    assert fired == []

    # A LATER genuine redundant OFF press (gate settled) still fires.
    handler.handle(_build_payload_context(proxy, OP_ACK_READY, b"\x00", "ACK_READY"))
    proxy.handle_active_state("activities")
    assert fired == ["off"]


def test_ack_ready_after_external_off_with_proxy_client_does_not_fire() -> None:
    # Same race on the hint path (proxy client connected).
    proxy, _changes = _external_state_proxy()
    fired: list[str] = []
    proxy.on_redundant_off_press(lambda: fired.append("off"))
    proxy.can_issue_commands = lambda: False  # type: ignore[assignment]

    proxy.apply_external_activity_state(0x68)
    proxy.notify_hub_ready()
    proxy.apply_external_activity_state(None)

    handler = AckReadyHandler()
    handler.handle(_build_payload_context(proxy, OP_ACK_READY, b"\x00", "ACK_READY"))
    assert fired == []

    # A later ACK_READY with the gate settled is a genuine redundant OFF.
    handler.handle(_build_payload_context(proxy, OP_ACK_READY, b"\x00", "ACK_READY"))
    assert fired == ["off"]


def test_send_command_waits_out_settle_gate() -> None:
    import time as _time

    proxy, _changes = _external_state_proxy()
    proxy.can_issue_commands = lambda: True  # type: ignore[assignment]
    sent: list[tuple] = []
    proxy.enqueue_cmd = lambda opcode, payload=b"", **kw: sent.append((opcode, payload)) or True  # type: ignore[assignment]

    proxy.apply_external_activity_state(0x68)
    # Shrink the deadline so the timeout path is fast in tests.
    proxy._external_settle_deadline = _time.monotonic() + 0.05

    started = _time.monotonic()
    assert proxy.send_command(0x68, 0x10) is True
    waited = _time.monotonic() - started

    assert sent, "command must be sent after the gate times out"
    assert waited >= 0.04
    assert proxy._external_settle_event.is_set()

    # Once settled, later commands pass straight through.
    started = _time.monotonic()
    proxy.send_command(0x68, 0x10)
    assert _time.monotonic() - started < 0.04


def test_presses_held_by_the_settle_gate_leave_in_arrival_order() -> None:
    import threading
    import time as _time

    proxy, _changes = _external_state_proxy()
    proxy.can_issue_commands = lambda: True  # type: ignore[assignment]
    sent: list[int] = []
    proxy.enqueue_cmd = lambda opcode, payload=b"", **kw: sent.append(payload[1]) or True  # type: ignore[assignment]
    proxy.apply_external_activity_state(0x68)

    # Digit 1 is pressed first but its thread wakes last from the release.
    real_wait = proxy._wait_external_settle

    def _wait() -> None:
        real_wait()
        if threading.current_thread().name == "digit-1":
            _time.sleep(0.05)

    proxy._wait_external_settle = _wait  # type: ignore[assignment]
    threads = []
    for key in (1, 2, 3):
        t = threading.Thread(target=proxy.send_command, args=(0x68, key), name=f"digit-{key}")
        t.start()
        threads.append(t)
        while proxy._press_next_ticket < key:
            _time.sleep(0.001)

    proxy.notify_hub_ready()
    for t in threads:
        t.join(timeout=2)

    assert sent == [1, 2, 3]


def _favorites_order_frame(proxy, act_lo: int, pairs: list[tuple[int, int]]) -> FrameContext:
    payload = bytes([0x01, 0x00, 0x01, 0x01, 0x00, 0x01, act_lo]) + bytes(b for pair in pairs for b in pair)
    return FrameContext(proxy=proxy, opcode=0x0063, direction="H→A", payload=payload, raw=b"", name="FAV_ORDER_RESP")


def test_favorites_order_keeps_one_slot_per_id() -> None:
    """The X1 keeps the order slot of an entry a cascade removed and hands the
    id out again, so one id can come back holding several slots (found live
    2026-09-21: one favorite, order fav1 fav2 fav2). The last slot is the one
    the add that reused the id wrote."""

    proxy = X1Proxy("127.0.0.1", proxy_enabled=False, diag_dump=False)
    handler = opcode_handlers.FavoritesOrderHandler()

    handler.handle(_favorites_order_frame(proxy, 0x6B, [(1, 1), (2, 2), (2, 3)]))
    assert proxy.state.activity_favorites_order[0x6B] == [(1, 1), (2, 3)]

    # A stale slot ahead of the live entries: the reused id sits where it was added, at the tail.
    handler.handle(_favorites_order_frame(proxy, 0x6B, [(3, 1), (1, 2), (2, 3), (3, 4)]))
    assert proxy.state.activity_favorites_order[0x6B] == [(1, 2), (2, 3), (3, 4)]

    # A clean table is stored as read.
    handler.handle(_favorites_order_frame(proxy, 0x6B, [(2, 1), (1, 2)]))
    assert proxy.state.activity_favorites_order[0x6B] == [(2, 1), (1, 2)]


def test_hub_no_idle_record_answer_beats_a_stale_cached_value() -> None:
    proxy = X1Proxy(
        "127.0.0.1", proxy_udp_port=0, proxy_enabled=False, diag_dump=False, diag_parse=False
    )
    proxy.state.devices[0x05] = {"name": "Old", "brand": "Sony"}
    proxy.record_idle_behavior_value(0x05, 3)

    proxy.record_idle_behavior_absent(0x05)

    assert "idle_behavior" not in proxy.state.devices[0x05]
    assert proxy.get_idle_behavior(0x05, fetch_if_missing=False) == (None, True)


def test_idle_behavior_is_forgotten_for_ids_a_devices_snapshot_drops() -> None:
    proxy = X1Proxy(
        "127.0.0.1", proxy_udp_port=0, proxy_enabled=False, diag_dump=False, diag_parse=False
    )
    proxy.record_idle_behavior_value(0x05, 3)
    proxy.record_idle_behavior_absent(0x06)
    proxy._begin_device_request()
    proxy.ingest_device_row(
        row_idx=1,
        expected_rows=1,
        dev_id=0x0C,
        device={"brand": "Sony", "name": "TV", "device_class": "ir", "device_class_code": 0x0D},
    )
    proxy._on_devices_burst_end("devices")

    # The hub reuses freed ids; a device created at 0x05 later must not
    # inherit mode 3, and 0x06 must be asked again.
    proxy.state.devices[0x05] = {"name": "New", "brand": "LG"}
    assert proxy.get_idle_behavior(0x05, fetch_if_missing=False) == (None, False)
    assert proxy.get_idle_behavior(0x06, fetch_if_missing=False) == (None, False)


def test_a_devices_commit_drops_captures_of_devices_the_hub_no_longer_lists() -> None:
    proxy = X1Proxy(
        "127.0.0.1", proxy_udp_port=0, proxy_enabled=False, diag_dump=False, diag_parse=False
    )
    # The vendor app synced Wifi device 9 through the proxy, then deleted it.
    proxy.state.record_virtual_device(9, name="Lamp", button_id=1, method="GET", url="/x")
    proxy._begin_device_request()
    proxy.ingest_device_row(
        row_idx=1,
        expected_rows=1,
        dev_id=0x01,
        device={"brand": "Sony", "name": "TV", "device_class": "ir", "device_class_code": 0x0D},
    )
    proxy._on_devices_burst_end("devices")

    assert proxy.get_known_device_ids() == {0x01}
    assert 9 not in proxy.state.ip_buttons


def test_record_banner_payload_reads_the_gb2312_name_the_hub_stores() -> None:
    # Bench 2026-09-30 (X1S, bench_281): set_hub_name writes GB2312 and the
    # banner carries those bytes back verbatim; a UTF-8 read dropped them.
    header = bytes.fromhex("e26a44861b45000220221120050100")
    for name_hex, want in (("bfcdccfc20487562", "客厅 Hub"), ("4ba8b963686520487562", "Küche Hub")):
        payload = header + bytes.fromhex(name_hex)
        proxy = X1Proxy("127.0.0.1", hub_version=HUB_VERSION_X1S)
        info = proxy.record_banner_payload((len(payload) << 8) | 0x02, payload)
        assert info["name"] == want


# The X2's linked reply to REQ_MATTER_DEVICE (0x0072), captured through the
# proxy on 2026-11-06 (fw 9): one paged row in the device-row layout.
_MATTER_DEVICE_ROW_HEX = (
    "a55ad57201000101000100332e001f000000000000000000000000000000000000000000"
    "004d00610074007400650072000000000000000000000000000000000000000000000000"
    "000000000000000000000000000000000000000000000000004d00610074007400650072"
    "000000000000000000000000000000000000000000000000000000000000000000000000"
    "000000000000000000000000000000000000000000000000000000000000fc0000000800"
    "000000000000000000000000000000000000000000000000000000000000000000000000"
    "00a8"
)


def test_matter_device_row_joins_the_catalog_as_the_hubs_own_device() -> None:
    from custom_components.sofabaton_x1s.lib.frame_handlers import frame_handler_registry
    from custom_components.sofabaton_x1s.lib.opcode_handlers import MatterDeviceRowHandler
    from custom_components.sofabaton_x1s.lib.protocol_const import (
        OP_MATTER_DEVICE_ROW,
        is_hub_owned_device,
    )

    proxy = _x2_proxy()
    assert proxy.matter_device is None
    handlers = list(frame_handler_registry.iter_for(OP_MATTER_DEVICE_ROW, "H→A"))
    assert [type(h) for h in handlers] == [MatterDeviceRowHandler]
    # The app's request (A→H 0x0072) shares the family but not the handler.
    assert not any(
        isinstance(h, MatterDeviceRowHandler)
        for h in frame_handler_registry.iter_for(0x0072, "A→H")
    )

    ctx = _build_context(proxy, _MATTER_DEVICE_ROW_HEX, OP_MATTER_DEVICE_ROW, "MATTER_DEVICE_ROW")
    for handler in handlers:
        handler.handle(ctx)

    row = proxy.matter_device
    assert row is not None
    assert row.pop("seen_at") > 0
    assert row.pop("raw_body") == ctx.payload[3:]
    assert row == {
        "device_id": 51,
        "name": "Matter",
        "brand": "Matter",
        "icon": 0x2E,
        "device_class": "matter",
        "device_class_code": 0x1F,
    }
    # REQ_DEVICES never lists it, so the row puts it in the catalog itself,
    # as the hub's own device (read-only by its class).
    entry = proxy.state.devices[51]
    assert entry["name"] == "Matter" and entry["device_class"] == "matter"
    assert entry["raw_body"] == ctx.payload[3:]
    assert is_hub_owned_device(entry)
    # Queued for refresh_matter_device, which waits on the same exchange.
    assert any(op == OP_MATTER_DEVICE_ROW for op, _payload, _ts in proxy._ack_queue)
