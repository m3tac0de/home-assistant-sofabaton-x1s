#!/usr/bin/env python3
"""Build the synthetic Logitech Harmony stock corpus (Harmony import plan, phase H0).

Writes ``tests/fixtures/harmony/``: stock hub resource files for several scenarios,
the backup containers users hold (Melodious owner bundles, harmony-ng stock tars),
and ``expected.json``, the outcome the importer should reach for every device,
command, power sequence and input.

Nothing here comes from a user backup, the Harmony IR archive or Melodious. Every
code is derived from public protocol facts (device / subdevice / function numbers)
with the convention the Logitech definitions state: a keycode value holds the
frame's bits in send order, most significant digit first (IRP ``msb``). The known
codes in ``tests/test_harmony_corpus.py`` anchor that convention. Addresses use the
documentation range 192.0.2.0/24; secrets are labelled ``CANARY-`` strings that an
importer must never echo.

Usage:  python scripts/harmony/build_mock_corpus.py [--out DIR]
"""

from __future__ import annotations

import argparse
import base64
import gzip
import io
import json
import pathlib
import tarfile
from typing import Any, Iterable

REPO = pathlib.Path(__file__).resolve().parents[2]
DEFAULT_OUT = REPO / "tests" / "fixtures" / "harmony"

#: Secrets planted in the containers. An importer's output (bundle, report, logs)
#: must contain none of them.
CANARIES = {
    "wifi_psk": "CANARY-wifi-psk-7c1e",
    "mqtt_password": "CANARY-mqtt-password-3b9a",
    "account_token": "CANARY-account-token-55d0",
    "hue_app_key": "CANARY-hue-app-key-a41f",
    "smartthings_secret": "CANARY-smartthings-secret-0e2c",
    "bt_link_key": "CANARY-bt-link-key-91f3",
    "ssh_private_key": "CANARY-ssh-private-key-d7aa",
}

# --------------------------------------------------------------------------
# Bits and keycodes
# --------------------------------------------------------------------------


def _mask(width: int) -> int:
    return (1 << width) - 1


def _reverse(value: int, width: int) -> int:
    out = 0
    for _ in range(width):
        out = (out << 1) | (value & 1)
        value >>= 1
    return out


def send_order(fields: Iterable[tuple[int, int]]) -> tuple[int, int]:
    """Pack ``(value, width)`` fields that go on air least significant bit first
    into one number whose most significant bit is the first bit sent."""

    out = 0
    total = 0
    for value, width in fields:
        out = (out << width) | _reverse(value & _mask(width), width)
        total += width
    return out, total


def hexw(value: int, bits: int) -> str:
    return f"{value:0{(bits + 3) // 4}X}"


def nec1(d: int, f: int) -> tuple[str, dict[str, Any]]:
    value, bits = send_order([(d, 8), (~d & 0xFF, 8), (f, 8), (~f & 0xFF, 8)])
    return (
        f"G:Toshiba 32 Bit:(0x{hexw(value, bits)})(Repeat)():3",
        {"expect": "ir:builtin", "protocol": "Toshiba 32 Bit", "standard": "NEC1", "D": d, "F": f},
    )


def samsung32(d: int, s: int, f: int) -> tuple[str, dict[str, Any]]:
    value, bits = send_order([(d, 8), (s, 8), (f, 8), (~f & 0xFF, 8)])
    return (
        f"G:Samsung 32 Bit:(0x{hexw(value, bits)})(Repeat)():3",
        {"expect": "ir:builtin", "protocol": "Samsung 32 Bit", "standard": "NECx", "D": d, "S": s, "F": f},
    )


def sony(bits: int, d: int, f: int, s: int | None = None) -> tuple[str, dict[str, Any]]:
    fields = [(f, 7), (d, 8 if bits == 15 else 5)]
    if bits == 20:
        fields.append((s or 0, 8))
    value, width = send_order(fields)
    assert width == bits
    expect: dict[str, Any] = {"expect": "ir:builtin", "protocol": f"Sony {bits} Bit", "standard": f"Sony{bits}", "D": d, "F": f}
    if bits == 20:
        expect["S"] = s or 0
    return f"G:Sony {bits} Bit:()(0x{hexw(value, bits)})():3", expect


def rc5(d: int, f: int) -> tuple[str, dict[str, Any]]:
    # 13 bits, MSB first: second start bit (inverted F6), toggle (written 0), D:5, F:6.
    value = ((0 if f >= 64 else 1) << 12) | ((d & 0x1F) << 6) | (f & 0x3F)
    return (
        f"G:Philips RC5 13 Bit Toggle:()(0x{value:04X})():3",
        {"expect": "ir:builtin", "protocol": "Philips RC5 13 Bit Toggle", "standard": "RC5", "D": d, "F": f, "toggle_bit": True},
    )


def jvc(d: int, f: int) -> tuple[str, dict[str, Any]]:
    value, bits = send_order([(d, 8), (f, 8)])
    return (
        f"G:JVC 16 Bit:(Start)(0x{hexw(value, bits)})():3",
        {"expect": "ir:builtin", "protocol": "JVC 16 Bit", "standard": "JVC", "D": d, "F": f},
    )


def denon(d: int, f: int) -> tuple[str, dict[str, Any]]:
    first, _ = send_order([(d, 5), (f, 8), (0, 2)])
    second, _ = send_order([(d, 5), (~f & 0xFF, 8), (3, 2)])
    return (
        f"G:Sharp 15 Bit 2:()(0x{hexw(first, 15)}_0x{hexw(second, 15)})():3",
        {"expect": "ir:builtin", "protocol": "Sharp 15 Bit 2", "standard": "Denon", "D": d, "F": f},
    )


def ati_rf(code: int) -> tuple[str, dict[str, Any]]:
    return f"G:ATI 21 Bit:()(0x{hexw(code, 21)})():3", {"expect": "drop:rf", "protocol": "ATI 21 Bit"}


def threeb(code: int) -> tuple[str, dict[str, Any]]:
    v = hexw(code, 27)
    return (
        f"G:3B Technology 27 Bit:(0x{v})(0x{v})():3",
        {"expect": "unrenderable:unknown_protocol", "protocol": "3B Technology 27 Bit"},
    )


def mock16(d: int, f: int) -> tuple[str, dict[str, Any]]:
    value = ((d & 0xFF) << 8) | (f & 0xFF)
    return (
        f"G:Mock 16 Bit:(0x{value:04X})(Repeat)():3",
        {"expect": "ir:protocol_list", "protocol": "Mock 16 Bit", "value": f"{value:04X}"},
    )


def mock12_toggle(value: int) -> tuple[str, dict[str, Any]]:
    return (
        f"G:Mock 12 Bit Toggle:()(0x{value:03X})():3",
        {"expect": "ir:protocol_list", "protocol": "Mock 12 Bit Toggle", "value": f"{value:03X}", "toggle_bit": True},
    )


def roku(key: str) -> tuple[str, dict[str, Any]]:
    return f"G:Roku IP:(Key)({key}):3", {"expect": "network:roku", "ecp_path": f"keypress/{key}"}


def sonos(key: str) -> tuple[str, dict[str, Any]]:
    # Shape as in the archive's only Sonos IP code set (plan U4): like Roku IP.
    return f"G:Sonos IP:(Key)({key}):3", {"expect": "network:sonos", "action": key}


def hid(code: str) -> tuple[str, dict[str, Any]]:
    return f"G:HID 16 Bit:()({code})():1", {"expect": "drop:bluetooth", "protocol": "HID 16 Bit"}


# --------------------------------------------------------------------------
# Learned raw codes
# --------------------------------------------------------------------------


def learned_nec_timings(d: int, f: int, seed: int) -> list[int]:
    """A learned-looking NEC1 frame: nominal timings with deterministic jitter."""

    value, bits = send_order([(d, 8), (~d & 0xFF, 8), (f, 8), (~f & 0xFF, 8)])
    nominal = [9000, 4500]
    for i in range(bits - 1, -1, -1):
        nominal += [560, 1690 if (value >> i) & 1 else 560]
    nominal += [560, 40000]
    out = []
    for i, t in enumerate(nominal):
        out.append(t if t >= 20000 else t + ((i * 7919 + seed) % 37) - 18)
    return out


def raw_text(carrier_hz: int, timings: list[int], style: str) -> str:
    tokens = [f"F{carrier_hz:X}"] + [("P" if i % 2 == 0 else "S") + f"{t:X}" for i, t in enumerate(timings)]
    if style == "compact":
        return "".join(tokens)
    if style == "dashes":
        return "-".join(tokens)
    if style == "lowercase":
        return tokens[0] + "".join(tok[0] + tok[1:].lower() for tok in tokens[1:])
    raise ValueError(style)


def raw(carrier_hz: int, timings: list[int], style: str) -> tuple[str, dict[str, Any]]:
    return raw_text(carrier_hz, timings, style), {"expect": "ir:raw", "carrier_hz": carrier_hz, "timings_us": timings}


# --------------------------------------------------------------------------
# Stock records
# --------------------------------------------------------------------------


class Cmd:
    """One stock command plus the outcome the importer should reach for it."""

    def __init__(self, cid: int, name: str, code: tuple[str, dict[str, Any]] | None = None, *,
                 raw_code: tuple[str, dict[str, Any]] | None = None, transport: int = 1,
                 type_id: str = "", learned: bool = False, keycode_text: str | None = None,
                 raw_text_value: str | None = None, expect: dict[str, Any] | None = None):
        self.cid = cid
        self.name = name
        self.transport = transport
        self.type_id = type_id
        self.learned = learned
        self.keycode = keycode_text if keycode_text is not None else (code[0] if code else None)
        self.raw = raw_text_value if raw_text_value is not None else (raw_code[0] if raw_code else None)
        self.expect = dict(expect or (code[1] if code else raw_code[1] if raw_code else {}))

    def stock(self) -> dict[str, Any]:
        return {
            "Id-": self.cid,
            "Name": self.name,
            "KeyCode": self.keycode,
            "Raw": self.raw,
            "TransportType": self.transport,
            "CommandTypeId": self.type_id,
            "IsLearned": self.learned,
            "ProtocolId": None,
            "FunctionGroupId": 0,
            "FunctionId-": None,
            "DateTaught": None,
            "Parameters": None,
        }

    def expected(self) -> dict[str, Any]:
        out = {"name": self.name}
        if self.type_id:
            out["type_id"] = self.type_id
        out.update(self.expect)
        return out


def press(name: str, order: int, duration: int | None = None) -> dict[str, Any]:
    return {"__type": "IRPressAction", "IRCommandName": name, "Order": order, "Duration": duration, "ActionId": 0}


def delay(ms: int, order: int) -> dict[str, Any]:
    return {"__type": "IRDelayAction", "Delay": ms, "Order": order, "ActionId": 0}


def actions(steps: list[Any]) -> list[dict[str, Any]]:
    out = []
    for order, step in enumerate(steps):
        if isinstance(step, tuple) and step[0] == "delay":
            out.append(delay(step[1], order))
        elif isinstance(step, tuple) and step[0] == "hold":
            out.append(press(step[1], order, step[2]))
        else:
            out.append(press(step, order))
    return out


def power_feature(*, on: list[Any] = (), off: list[Any] = (), toggle: list[Any] = (),
                  on_delay: int = 1500, always_on: bool = False) -> dict[str, Any]:
    return {
        "__type": "PowerFeature",
        "Id": 0,
        "PowerOnDelay": on_delay,
        "DefaultPowerOnDelay": on_delay,
        "ConnectedAppPowerOnDelay": 0,
        "IsPowerAlwaysOn": always_on,
        "IsPoweredOnBetweenActivities": False,
        "HasAdditionalActions": False,
        "PowerOnActions": actions(list(on)),
        "PowerOffActions": actions(list(off)),
        "PowerToggleActions": actions(list(toggle)),
    }


def input_feature(input_type: int, inputs: list[tuple[str, list[Any]]], *, next_steps: list[Any] = ()) -> dict[str, Any]:
    return {
        "__type": "InputFeature",
        "Id": 0,
        "InputType": input_type,
        "CanSkipInputs": False,
        "InputDelay": 300,
        "DefaultInputDelay": 300,
        "HasAdditionalActions": False,
        "NextActions": actions(list(next_steps)),
        "PreviousActions": [],
        "FinishActions": [],
        "Inputs": [
            {
                "Id": order,
                "InputName": name,
                "InputOrder": order,
                "Actions": actions(steps),
                "ActionSetTypeId": 1,
                "ActionName": None,
                "StateName": None,
                "StateValue": None,
                "Attributes": None,
                "IsOnline": False,
                "ActionId": 0,
                "HasAdditionalActions": False,
            }
            for order, (name, steps) in enumerate(inputs)
        ],
    }


def channel_feature() -> dict[str, Any]:
    return {"__type": "ChannelTuningFeature", "FixedDigits": 0, "StartActions": [], "FinishActions": [press("Select", 0)],
            "GreaterTenActions": [], "GreaterHundredActions": [], "State": 0}


class Dev:
    def __init__(self, hid_: int, name: str, manufacturer: str, model: str, display: str, transport: Any,
                 commands: list[Cmd], *, features: list[dict[str, Any]] | None = None,
                 press_min: Any = None, bt: str | None = None, auto: dict[str, Any] | None = None,
                 keyboard: bool = False, expect: dict[str, Any], order: int = 0,
                 omit: tuple[str, ...] = (), overrides: dict[str, Any] | None = None,
                 features_raw: Any = "unset", commands_raw: Any = "unset"):
        self.hid = hid_
        self.name = name
        self.manufacturer = manufacturer
        self.model = model
        self.display = display
        self.transport = transport
        self.commands = commands
        self.features = features or []
        self.press_min = press_min
        self.bt = bt
        self.auto = auto
        self.keyboard = keyboard
        self.expect = expect
        self.order = order
        self.omit = omit
        self.overrides = overrides or {}
        self.features_raw = features_raw
        self.commands_raw = commands_raw

    def stock(self) -> dict[str, Any]:
        device = {
            "Id-": self.hid,
            "Name": self.name,
            "FriendlyName": self.name,
            "Manufacturer": self.manufacturer,
            "Model": self.model,
            "DeviceTypeDisplayName": self.display,
            "DeviceType": 1,
            "Transport": self.transport,
            "ControlPort": 7,
            "InterDeviceDelay": 500,
            "InterKeyDelay": 100,
            "HoldInterKeyDelay": 200,
            "HoldInterDeviceDelay": 0,
            "DefaultInterDeviceDelay": 500,
            "DefaultInterKeyDelay": 100,
            "PressMinRepeats": self.press_min,
            "DefaultPressMinRepeats": self.press_min,
            "HoldMinRepeats": 0,
            "IsInterKeyDelayOptimized": False,
            "IsKeyboardAssociated": self.keyboard,
            "IsMultiCode": False,
            "IsScartCableSupported": False,
            "BTAddress": self.bt,
            "AutoDetectedDevice": self.auto,
            "Characterization": -1,
            "DeviceOrder": self.order,
            "Icon": 1,
            "DeviceCapabilitiesWithPriority": [],
            "ActivityIds": [],
            "AppLaunchConfigs": None,
            "DeviceAddedDate": "/Date(1767225600000+0000)/",
        }
        for key in self.omit:
            device.pop(key, None)
        device.update(self.overrides)
        entry: dict[str, Any] = {"Device": device}
        entry["Commands"] = [c.stock() for c in self.commands] if self.commands_raw == "unset" else self.commands_raw
        if self.commands_raw is None:
            entry.pop("Commands")
        entry["DeviceFeatures"] = self.features if self.features_raw == "unset" else self.features_raw
        return entry

    def expected(self) -> dict[str, Any]:
        out = {"harmony_id": self.hid, "name": self.name, "manufacturer": self.manufacturer, "transport": self.transport}
        out.update(self.expect)
        if self.commands and "command_count" not in self.expect:
            out["commands"] = [c.expected() for c in self.commands]
        return out


def device_list(devices: list[Dev]) -> dict[str, Any]:
    return {"DevicesWithFeatures": [d.stock() for d in devices]}


def function_list(devices: list[Dev]) -> dict[str, Any]:
    names = sorted({c.type_id for d in devices for c in d.commands if c.type_id})
    return {"Function": [{"Id-": 100 + i, "Name": n} for i, n in enumerate(names)]}


# --------------------------------------------------------------------------
# Imported protocol definitions (ProtocolList.json)
# --------------------------------------------------------------------------


def atom(kind: int, value: int) -> dict[str, Any]:
    return {"MaxValue": None, "MinValue": None, "Type": kind, "Value": value}


def mark(us: int) -> dict[str, Any]:
    return atom(1, us)


def space(us: int) -> dict[str, Any]:
    return atom(0, us)


def protocol_list() -> dict[str, Any]:
    """Two invented protocols in Logitech's IrProtocol shape: what a user's
    ProtocolList holds after importing a code set the firmware lacks."""

    mock16 = {
        "__type": "IrProtocol",
        "Id-": 900001,
        "Name": "Mock 16 Bit",
        "CarrierFrequency": 38000,
        "Attributes": [],
        "Flags": [],
        "IRSegments": [{
            "Name": "Mock 16 Bit",
            "Header": [mark(9000), space(4500)],
            "Payload": {"EncodingType": 0, "NumberOfBits": 16, "ToggleBit": None,
                        "Encodings": [{"BitType": 0, "Atoms": [mark(560), space(560)]},
                                      {"BitType": 1, "Atoms": [mark(560), space(1690)]}]},
            "Trailer": [mark(560)],
            "TotalLength": 70000,
        }],
        "CodeSegments": [{
            "Name": "Mock 16 Bit KeyCodeRepeat",
            "Atoms": [mark(9000), space(2250), mark(560), space(60000)],
            "Header": [mark(9000), space(2250)],
            "Trailer": [mark(560), space(60000)],
            "Payload": None,
            "TotalLength": 0,
        }],
        "KeyCode": {"Start": [{"SegmentName": "Mock 16 Bit", "SegmentType": 1}],
                    "Repeat": [{"SegmentName": "Mock 16 Bit KeyCodeRepeat", "SegmentType": 0}],
                    "Finish": None},
        "PressMinimumRepeats": 1,
        "HoldMinimumRepeats": None,
        "HoldDelay": None,
        "IsFullSequence": True,
        "IsPadded": True,
        "IsPublic": False,
        "SendingType": 0,
        "RelatedProtocols": [],
        "NumberOfLinkedLanguage": 0,
        "Rating": None,
        "Status": None,
        "ControlSection": None,
    }
    mock12 = {
        "__type": "IrProtocol",
        "Id-": 900002,
        "Name": "Mock 12 Bit Toggle",
        "CarrierFrequency": 36000,
        "Attributes": [],
        "Flags": [],
        "IRSegments": [{
            "Name": "Mock 12 Bit Toggle",
            "Header": [mark(2400), space(600)],
            "Payload": {"EncodingType": 1, "NumberOfBits": 12, "ToggleBit": 0,
                        "Encodings": [{"BitType": 0, "Atoms": [mark(600), space(600)]},
                                      {"BitType": 1, "Atoms": [space(600), mark(600)]}]},
            "Trailer": [],
            "TotalLength": 45000,
        }],
        "CodeSegments": [],
        "KeyCode": {"Start": None, "Repeat": [{"SegmentName": "Mock 12 Bit Toggle", "SegmentType": 1}], "Finish": None},
        "PressMinimumRepeats": None,
        "HoldMinimumRepeats": None,
        "HoldDelay": None,
        "IsFullSequence": True,
        "IsPadded": True,
        "IsPublic": False,
        "SendingType": 0,
        "RelatedProtocols": [],
        "NumberOfLinkedLanguage": 0,
        "Rating": None,
        "Status": None,
        "ControlSection": None,
    }
    return {"Protocols": [mock16, mock12]}


# --------------------------------------------------------------------------
# Scenario: household
# --------------------------------------------------------------------------

SAMSUNG = {
    "PowerToggle": 0x02, "PowerOn": 0x99, "PowerOff": 0x98, "VolumeUp": 0x07, "VolumeDown": 0x0B,
    "Mute": 0x0F, "ChannelUp": 0x12, "ChannelDown": 0x10, "DirectionUp": 0x60, "DirectionDown": 0x61,
    "DirectionLeft": 0x65, "DirectionRight": 0x62, "Select": 0x68, "Menu": 0x1A, "Exit": 0x2D,
    "Back": 0x58, "Home": 0x79, "Guide": 0x4F, "Info": 0x1F, "InputHdmi1": 0xE9, "InputHdmi2": 0xBE,
    "InputHdmi3": 0xC2, "InputTv": 0x1B, "Number1": 0x04, "Number2": 0x05, "Number3": 0x06,
    "Number4": 0x08, "Number5": 0x09, "Number6": 0x0A, "Number7": 0x0C, "Number8": 0x0D,
    "Number9": 0x0E, "Number0": 0x11,
}


def household() -> tuple[list[Dev], dict[str, Any]]:
    devices: list[Dev] = []
    cid = iter(range(1000, 100000))

    # 1. Discrete power, direct + multi-step inputs, a learned-and-recognised code.
    tv_cmds = [Cmd(next(cid), n, samsung32(7, 7, f), type_id=n) for n, f in SAMSUNG.items()]
    tv_cmds.append(Cmd(next(cid), "Ambient Mode", samsung32(7, 7, 0xC8), learned=True))
    devices.append(Dev(
        70000001, "Living Room TV", "Samsung", "QE55S95", "Television", 1, tv_cmds, press_min=2, order=0,
        features=[
            power_feature(on=["PowerOn"], off=["PowerOff"], on_delay=6000),
            input_feature(1, [
                ("HDMI 1", ["InputHdmi1"]),
                ("HDMI 2", ["InputHdmi2"]),
                ("HDMI 3", ["InputHdmi3", "InputHdmi3"]),
                ("TV", ["Exit", "Exit", "InputTv"]),
                ("Smart Hub", ["Exit", ("delay", 500), "Home"]),
            ]),
            channel_feature(),
        ],
        expect={
            "expect": "ir",
            "press_min_repeats": 2,
            "power": {"style": "discrete", "on": [{"command": "PowerOn"}], "off": [{"command": "PowerOff"}], "power_on_delay_ms": 6000},
            "inputs": [
                {"name": "HDMI 1", "expect": "direct", "command": "InputHdmi1"},
                {"name": "HDMI 2", "expect": "direct", "command": "InputHdmi2"},
                {"name": "HDMI 3", "expect": "direct", "command": "InputHdmi3", "note": "same command twice"},
                {"name": "TV", "expect": "last_command", "command": "InputTv", "dropped": ["Exit", "Exit"]},
                {"name": "Smart Hub", "expect": "last_command", "command": "Home", "dropped": ["Exit", "delay 500 ms"]},
            ],
        },
    ))

    # 2. Denon receiver: power-on sequence with a delay and an input; HTTP template candidate.
    denon_codes = {"PowerOn": 0xE1, "PowerOff": 0xE2, "VolumeUp": 0xF1, "VolumeDown": 0xF2, "Mute": 0xF0,
                   "InputGame": 0xC4, "InputMediaPlayer": 0xC6, "InputTv": 0xC9, "InputCbl": 0xC1}
    devices.append(Dev(
        70000002, "AV Receiver", "Denon", "AVR-X1600H", "Amplifier", 1,
        [Cmd(next(cid), n, denon(2, f), type_id=n) for n, f in denon_codes.items()], press_min=3, order=1,
        features=[
            power_feature(on=["PowerOn", ("delay", 1500), "InputTv"], off=[("hold", "PowerOff", 500)], on_delay=4000),
            input_feature(1, [("Game", ["InputGame"]), ("Media Player", ["InputMediaPlayer"]), ("TV Audio", ["InputTv"]), ("Cable", ["InputCbl"])]),
        ],
        expect={
            "expect": "ir",
            "press_min_repeats": 3,
            "template_candidate": "denon_http",
            "power": {"style": "discrete",
                      "on": [{"command": "PowerOn"}, {"delay_ms": 1500}, {"command": "InputTv"}],
                      "off": [{"command": "PowerOff", "press_ms": 500}],
                      "power_on_delay_ms": 4000},
            "inputs": [
                {"name": "Game", "expect": "direct", "command": "InputGame"},
                {"name": "Media Player", "expect": "direct", "command": "InputMediaPlayer"},
                {"name": "TV Audio", "expect": "direct", "command": "InputTv"},
                {"name": "Cable", "expect": "direct", "command": "InputCbl"},
            ],
        },
    ))

    # 3. Toggle-only power, learned raw codes in three spellings.
    onkyo = [Cmd(next(cid), "PowerToggle", nec1(0xD2, 0x04), type_id="PowerToggle"),
             Cmd(next(cid), "VolumeUp", nec1(0xD2, 0x02), type_id="VolumeUp"),
             Cmd(next(cid), "VolumeDown", nec1(0xD2, 0x03), type_id="VolumeDown")]
    for name, f, style, seed in (("Night Mode", 0x56, "compact", 11), ("Late Night", 0x57, "dashes", 23), ("Pure Audio", 0x58, "lowercase", 37)):
        onkyo.append(Cmd(next(cid), name, raw_code=raw(38000, learned_nec_timings(0xD2, f, seed), style), learned=True))
    devices.append(Dev(
        70000003, "Old Receiver", "Onkyo", "TX-SR508", "Amplifier", 1, onkyo, order=2,
        features=[power_feature(toggle=["PowerToggle"], on_delay=1500)],
        expect={"expect": "ir", "press_min_repeats": None,
                "power": {"style": "toggle", "toggle": [{"command": "PowerToggle"}], "power_on_delay_ms": 1500}},
    ))

    # 4. Sony 20 bit Blu-ray, discrete power.
    bd = {"PowerToggle": 21, "PowerOn": 46, "PowerOff": 47, "Play": 26, "Pause": 25, "Stop": 24, "FastForward": 28,
          "Rewind": 27, "SkipForward": 86, "SkipBack": 87, "Eject": 22, "Menu": 41, "DirectionUp": 57,
          "DirectionDown": 58, "DirectionLeft": 59, "DirectionRight": 60, "Select": 61}
    devices.append(Dev(
        70000004, "Blu-ray", "Sony", "BDP-S6700", "Blu-ray Player", 1,
        [Cmd(next(cid), n, sony(20, 26, f, 226), type_id=n) for n, f in bd.items()], press_min=3, order=3,
        features=[power_feature(on=["PowerOn"], off=["PowerOff"], on_delay=8000)],
        expect={"expect": "ir", "press_min_repeats": 3,
                "power": {"style": "discrete", "on": [{"command": "PowerOn"}], "off": [{"command": "PowerOff"}], "power_on_delay_ms": 8000}},
    ))

    # 5. Sony 12 bit TV that only cycles its inputs: named inputs without commands plus a
    #    "next" action, as 38% of the archive's devices with inputs do (plan U8; type 2).
    devices.append(Dev(
        70000005, "Kitchen TV", "Sony", "KDL-32W600", "Television", 1,
        [Cmd(next(cid), n, sony(12, 1, f), type_id=n) for n, f in
         {"PowerToggle": 21, "VolumeUp": 18, "VolumeDown": 19, "Mute": 20, "ChannelUp": 16, "ChannelDown": 17, "Input": 37}.items()],
        press_min=3, order=4,
        features=[power_feature(toggle=["PowerToggle"], on_delay=3000),
                  input_feature(2, [("TV", []), ("HDMI 1", []), ("HDMI 2", [])], next_steps=["Input"])],
        expect={"expect": "ir", "press_min_repeats": 3,
                "power": {"style": "toggle", "toggle": [{"command": "PowerToggle"}], "power_on_delay_ms": 3000},
                "inputs": [{"name": n, "expect": "skip:cycle"} for n in ("TV", "HDMI 1", "HDMI 2")],
                "input_cycle": {"next": ["Input"], "note": "cycle-only inputs: mapping onto the hub's source-cycling page is plan U10"}},
    ))

    # 6. RC5 amplifier: toggle-bit protocol.
    devices.append(Dev(
        70000006, "Philips Amp", "Philips", "FA960", "Amplifier", 1,
        [Cmd(next(cid), n, rc5(16, f), type_id=n) for n, f in {"PowerToggle": 12, "VolumeUp": 16, "VolumeDown": 17, "Mute": 13}.items()],
        order=5, features=[power_feature(toggle=["PowerToggle"])],
        expect={"expect": "ir", "press_min_repeats": None,
                "power": {"style": "toggle", "toggle": [{"command": "PowerToggle"}], "power_on_delay_ms": 1500}},
    ))

    # 7. Codes in protocols the user imported (ProtocolList.json).
    devices.append(Dev(
        70000007, "Media Box", "Acme", "MB-1", "Media Player", 1,
        [Cmd(next(cid), "PowerOn", mock16(0x5A, 0x01), type_id="PowerOn"),
         Cmd(next(cid), "PowerOff", mock16(0x5A, 0x02), type_id="PowerOff"),
         Cmd(next(cid), "Play", mock16(0x5A, 0x10), type_id="Play"),
         Cmd(next(cid), "Turbo", mock12_toggle(0x2C3))],
        order=6, features=[power_feature(on=["PowerOn"], off=["PowerOff"])],
        expect={"expect": "ir", "press_min_repeats": None,
                "power": {"style": "discrete", "on": [{"command": "PowerOn"}], "off": [{"command": "PowerOff"}], "power_on_delay_ms": 1500}},
    ))

    # 8. A protocol with no standard mapping and no definition: nothing renders.
    devices.append(Dev(
        70000008, "Projector", "3B Technology", "PJ-27", "Projector", 1,
        [Cmd(next(cid), n, threeb(c), type_id=n) for n, c in {"PowerOn": 0x1A2B3C4, "PowerOff": 0x1A2B3C5, "Source": 0x1A2B3D0}.items()],
        order=7, features=[power_feature(on=["PowerOn"], off=["PowerOff"], on_delay=20000)],
        expect={"expect": "ir", "note": "device created, every command reported as 'learn this button'",
                "power": {"style": "unavailable", "reason": "power commands not renderable"}},
    ))

    # 9. Bluetooth only.
    devices.append(Dev(
        70000009, "Shield", "NVIDIA", "SHIELD TV", "Game Console", 32,
        [Cmd(next(cid), "Home", hid("0C000223"), transport=32, type_id="Home"),
         Cmd(next(cid), "Back", hid("0C000224"), transport=32, type_id="Back")],
        bt="02:00:00:00:00:09", order=8,
        expect={"expect": "skip:bluetooth_only"},
    ))

    # 10. IR + Bluetooth keyboard: IR kept, the HID command dropped.
    devices.append(Dev(
        70000010, "Bedroom TV", "LG", "OLED55C1", "Television", 33,
        [Cmd(next(cid), n, nec1(0x04, f), type_id=n) for n, f in
         {"PowerToggle": 0x08, "VolumeUp": 0x02, "VolumeDown": 0x03, "Mute": 0x09, "InputHdmi1": 0xCE, "InputHdmi2": 0xCC}.items()]
        + [Cmd(next(cid), "KeyboardText", hid("07000004"), transport=32)],
        bt="02:00:00:00:00:10", keyboard=True, order=9,
        features=[power_feature(toggle=["PowerToggle"], on_delay=3000),
                  input_feature(1, [("HDMI 1", ["InputHdmi1"]), ("HDMI 2", ["InputHdmi2"])])],
        expect={"expect": "ir", "press_min_repeats": None,
                "power": {"style": "toggle", "toggle": [{"command": "PowerToggle"}], "power_on_delay_ms": 3000},
                "inputs": [{"name": "HDMI 1", "expect": "direct", "command": "InputHdmi1"},
                           {"name": "HDMI 2", "expect": "direct", "command": "InputHdmi2"}]},
    ))

    # 11. Roku over the network, found by its USN (no IP in the backup). Command names
    #     differ from the ECP key they send, as in the archive's code set (plan U4):
    #     OK = Select, Exit = Home, Pause = Play, Sleep = PowerOff.
    roku_keys = {"Home": "Home", "Exit": "Home", "Back": "Back", "DirectionUp": "Up", "DirectionDown": "Down",
                 "DirectionLeft": "Left", "DirectionRight": "Right", "OK": "Select", "Play": "Play", "Pause": "Play",
                 "Rewind": "Rev", "FastForward": "Fwd", "InstantReplay": "InstantReplay", "Info": "Info",
                 "Search": "Search", "Sleep": "PowerOff"}
    devices.append(Dev(
        70000011, "Roku Express", "Roku", "Express 4K", "Media Player", 64,
        [Cmd(next(cid), n, roku(k), transport=64, type_id=n) for n, k in roku_keys.items()],
        auto={"Class": "roku", "Id": "MOCK00000011", "Manufacturer": "Roku", "Model": "3940X",
              "Name": "Roku Express 4K", "USN": "uuid:roku:ecp:MOCK00000011"},
        order=10,
        expect={"expect": "network:roku", "usn": "uuid:roku:ecp:MOCK00000011", "power": {"style": "none"}},
    ))

    # 12. Sonos over the network, keycodes shaped as the archive's Sonos IP code set
    #     (plan U4), including two names that differ from their action.
    sonos_keys = {"Play": "Play", "Pause": "Pause", "Stop": "Pause", "SkipForward": "SkipForward",
                  "SkipBack": "SkipBack", "VolumeUp": "VolumeUp", "VolumeDown": "VolumeDown", "Mute": "Mute",
                  "InputOptical": "localInput"}
    devices.append(Dev(
        70000012, "Sonos", "Sonos", "Port", "Sound Bar", 64,
        [Cmd(next(cid), n, sonos(k), transport=64, type_id=n) for n, k in sonos_keys.items()],
        auto={"Class": "sonos", "Id": "RINCON_MOCK000000001400", "Manufacturer": "Sonos", "Model": "Port",
              "Name": "Living Room", "USN": "uuid:RINCON_MOCK000000001400"},
        order=11,
        expect={"expect": "network:sonos", "usn": "uuid:RINCON_MOCK000000001400", "power": {"style": "none"}},
    ))

    # 13. RF only (433 MHz): nothing importable.
    devices.append(Dev(
        70000013, "Garage Door", "ATI", "RF-21", "Home Appliance", 1,
        [Cmd(next(cid), "Open", ati_rf(0x1F0A01)), Cmd(next(cid), "Close", ati_rf(0x1F0A02))],
        order=12,
        expect={"expect": "skip:no_importable_commands"},
    ))

    # 14. Always-on soundbar; HTTP template candidate.
    devices.append(Dev(
        70000014, "Soundbar", "Yamaha", "YAS-209", "Sound Bar", 1,
        [Cmd(next(cid), n, nec1(0x78, f), type_id=n) for n, f in {"PowerToggle": 0xCC, "VolumeUp": 0x1E, "VolumeDown": 0x1F, "Mute": 0x9C}.items()]
        + [Cmd(next(cid), "Clear Voice", jvc(0x7A, 0x11))],
        order=13, features=[power_feature(always_on=True)],
        expect={"expect": "ir", "template_candidate": "yamaha_yxc", "power": {"style": "always_on"}},
    ))

    hue = hue_expectation()
    return devices, hue


# --------------------------------------------------------------------------
# AutomationConfig.json (Hue)
# --------------------------------------------------------------------------

HUE_GATEWAY = "2f402f80-da50-11e1-9b23-001788000001"
HUE_LIGHTS = [
    ("00:17:88:01:00:00:00:01-0b", "1", "Living Room 1", "LCA007", True),
    ("00:17:88:01:00:00:00:02-0b", "2", "Living Room 2", "LCA007", True),
    ("00:17:88:01:00:00:00:03-0b", "3", "Hallway", "LWA002", False),
    ("00:17:88:01:00:00:00:07-0b", "7", "Kitchen Strip", "LCL001", True),
]
HUE_SCENES = [
    ("MockSceneRelax1", "Living room: Relax",
     [("lights/1/state", {"on": True, "bri": 144, "ct": 447}), ("lights/2/state", {"on": True, "bri": 144, "ct": 447})]),
    ("MockSceneNight2", "Hallway: Nightlight", [("lights/3/state", {"on": True, "bri": 1})]),
]


def automation_config() -> dict[str, Any]:
    devices: dict[str, Any] = {}
    for uid, light_id, name, model, colour in HUE_LIGHTS:
        devices[f"hue-{uid}"] = {
            "capabilities": {"battery": "False", "class": "bulb", "dimLevel": "True", "dimUpDown": "False", "edit": "0",
                             "hueSat": str(colour), "temp": str(colour), "xy": str(colour)},
            "gatewayDeviceId": light_id,
            "gatewayId": HUE_GATEWAY,
            "manufacturer": "Philips",
            "model": model,
            "name": name,
            "type": "lamp",
        }
    for scene_id, name, cmds in HUE_SCENES:
        devices[f"hueScene-{scene_id}"] = {
            "capabilities": {"battery": "False", "edit": "0"},
            "data": {"cmds": [{"uri": uri, "body": body} for uri, body in cmds], "hueAppVersion": "2"},
            "gatewayDeviceId": f"hueScene-{scene_id}",
            "gatewayId": HUE_GATEWAY,
            "manufacturer": "Philips",
            "model": "hue",
            "name": name,
            "type": "extScene",
        }
    devices["smartthings-plug-0001"] = {
        "capabilities": {"battery": "False", "class": "plug", "edit": "0"},
        "gatewayDeviceId": "0001",
        "gatewayId": "smartthings/MOCK-GATEWAY",
        "manufacturer": "SmartThings",
        "model": "Outlet",
        "name": "Lamp Plug",
        "type": "plug",
    }
    return {
        "account_uri": "svcs.myharmony.com/res/account/MOCK",
        "devices": devices,
        "enableXMPP": "1",
        "gateways": {
            HUE_GATEWAY: {"name": "Philips hue (192.0.2.20:80)", "product": "hue Bridge", "secret": [CANARIES["hue_app_key"]],
                          "status": "ok", "type": "hue", "udn": HUE_GATEWAY, "urlBase": "http://192.0.2.20:80/"},
            "smartthings/MOCK-GATEWAY": {"callbackUrl": "http://192.0.2.30:8222/api/harmony.automation?smartthingscb",
                                         "manufacturer": "SmartThings", "model": "SmartThings", "name": "SmartThings",
                                         "secret": CANARIES["smartthings_secret"], "status": "ok", "type": "smartthings",
                                         "udn": "smartthings/MOCK-GATEWAY", "urlBase": "https://192.0.2.31:443"},
        },
        "groups": {
            "all-lamps-group": {"all": "True", "auto": "True", "deviceIds": [f"hue-{light[0]}" for light in HUE_LIGHTS],
                                "groupType": "lamp", "name": "LIGHTS", "sceneIds": [], "type": "lamp"},
            "all-extScenes-group": {"all": "True", "auto": "True", "deviceIds": [f"hueScene-{s[0]}" for s in HUE_SCENES],
                                    "groupType": "extScene", "name": "SCENES", "sceneIds": [], "type": "extScene"},
        },
        "id": "mock0automation0config",
        "maps": [],
        "programs": {f"hueScene-{s[0]}": {"activityId": f"hueScene-{s[0]}", "devices": [], "disabled": "False"} for s in HUE_SCENES},
        "scenes": [],
        "scenes2": {f"hueScene-{s[0]}": {"name": s[1], "sceneDeviceType": "lamp", "type": "external"} for s in HUE_SCENES},
        "unknownDevices": [],
    }


def hue_expectation() -> dict[str, Any]:
    return {
        "expect": "hue_bridge",
        "gateway_udn": HUE_GATEWAY,
        "url_base": "http://192.0.2.20:80/",
        "app_key": "pair (never read gateways.*.secret)",
        "lights": [{"bridge_light_id": light[1], "name": light[2]} for light in HUE_LIGHTS],
        "scenes": [{"scene_id": s[0], "name": s[1], "fallback_cmds": len(s[2])} for s in HUE_SCENES],
        "ignored": [{"name": "Lamp Plug", "reason": "not a Hue gateway (smartthings)"}],
    }


# --------------------------------------------------------------------------
# Scenario: edge-limits
# --------------------------------------------------------------------------


def edge_limits() -> list[Dev]:
    cid = iter(range(5000, 100000))
    big = [Cmd(next(cid), f"Function {i:03d}", nec1(0x20, i % 256)) for i in range(1, 301)]
    names = [
        Cmd(next(cid), "Picture Mode Cycle Through All Presets Quickly", nec1(0x21, 0x01)),
        Cmd(next(cid), "Lautstärke +", nec1(0x21, 0x02)),
        Cmd(next(cid), "音量+", nec1(0x21, 0x03)),
        Cmd(next(cid), "Mute", nec1(0x21, 0x04), type_id="Mute"),
        Cmd(next(cid), "MUTE", nec1(0x21, 0x05)),
        Cmd(next(cid), "Netflix", nec1(0x21, 0x06)),
        Cmd(next(cid), "Netflix", nec1(0x21, 0x07)),
    ]
    many_inputs = [Cmd(next(cid), f"InputPort{i:02d}", nec1(0x22, i), type_id=f"InputPort{i:02d}") for i in range(1, 41)]
    return [
        Dev(71000001, "Big Universal", "Acme", "U-300", "Default", 1, big, order=0,
            expect={"expect": "ir", "command_count": 300, "command_names": "Function 001 .. Function 300, NEC1 D=0x20 F=i%256",
                    "note": "ids stop at 0xC4 (196), below the hub's 0xC5-0xC7 sequence references: the first 196 in order kept, the rest reported (H3)"}),
        Dev(71000002, "Télé du Salon avec un nom beaucoup trop long", "Thomson", "T-1", "Television", 1, names, order=1,
            expect={"expect": "ir", "note": "device name over 30 characters is fitted; command labels fitted per hub "
                                         "(X1 30 ASCII bytes, X1S/X2 30 UTF-16 units); case collision Mute/MUTE and duplicate "
                                         "Netflix both kept with distinct names (MUTE 2, Netflix 2); on X1 accents fold to "
                                         "ASCII and a name with nothing left becomes Command N (H3)"}),
        Dev(71000003, "Matrix Switch", "Acme", "MX-40", "Audio Video Switch", 1, many_inputs, order=2,
            features=[input_feature(1, [(f"Port {i}", [f"InputPort{i:02d}"]) for i in range(1, 41)])],
            expect={"expect": "ir", "note": "40 direct inputs, all kept: no hub input limit is known yet (bench)",
                    "input_count": 40, "command_count": 40, "command_names": "InputPort01 .. InputPort40, NEC1 D=0x22 F=i"}),
    ]


# --------------------------------------------------------------------------
# Scenario: edge-malformed
# --------------------------------------------------------------------------


def edge_malformed() -> list[Dev]:
    cid = iter(range(8000, 100000))
    good = nec1(0x30, 0x01)
    bad_codes = [
        Cmd(next(cid), "Doubled Prefix", keycode_text="G:Toshiba 32 Bit:(0x0x0CF30AF5)(Repeat)():3", expect={"expect": "malformed:keycode"}),
        Cmd(next(cid), "Stray Character", keycode_text="G:Toshiba 32 Bit:(0x0CF30AF5v)(Repeat)():3", expect={"expect": "malformed:keycode"}),
        Cmd(next(cid), "Missing Digit", keycode_text="G:Toshiba 32 Bit:(xCF30AF5)(Repeat)():3", expect={"expect": "malformed:keycode"}),
        Cmd(next(cid), "Unknown Segment", keycode_text="G:Toshiba 32 Bit:(0x0CF30AF5)(Bogus)():3", expect={"expect": "malformed:keycode"}),
        Cmd(next(cid), "Broken Raw", raw_text_value="F9470P2328S1194P0230 0230S0230", learned=True, expect={"expect": "malformed:raw"}),
        Cmd(next(cid), "No Code", expect={"expect": "skip:no_code"}),
        Cmd(next(cid), "Empty Code", keycode_text="", raw_text_value="", expect={"expect": "skip:no_code"}),
        Cmd(next(cid), "Good One", good),
    ]
    return [
        Dev(72000001, "Corrupt Codes", "Acme", "C-1", "Default", 1, bad_codes, order=0,
            features=[power_feature(on=["PowerOnMissing"], off=["Good One"])],
            expect={"expect": "ir", "power": {"style": "discrete", "on": [], "off": [{"command": "Good One"}],
                                               "power_on_delay_ms": 1500, "note": "PowerOnMissing names no command: reported, step dropped"}}),
        Dev(72000002, "HDMI-CEC Only", "Acme", "CEC-1", "Default", 4,
            [Cmd(next(cid), "Standby", keycode_text="G:CEC:()(0x36)():3", transport=4, expect={"expect": "drop:unsupported_transport"})],
            order=1, expect={"expect": "skip:unsupported_transport"}),
        Dev(72000003, "Stringly Typed", "Acme", "S-1", "Default", "1",
            [Cmd(next(cid), "PowerToggle", nec1(0x31, 0x01), transport="1", type_id="PowerToggle")],
            order=2, press_min="3",
            expect={"expect": "ir", "note": "numbers as strings are read as numbers", "press_min_repeats": 3}),
        Dev(72000004, "", "Acme", "F-1", "Default", 1, [Cmd(next(cid), "PowerToggle", nec1(0x32, 0x01))], order=3,
            overrides={"Name": None, "FriendlyName": "Friendly Fallback"},
            expect={"expect": "ir", "name_used": "Friendly Fallback"}),
        Dev(72000005, "No Commands Key", "Acme", "N-1", "Default", 1, [], order=4, commands_raw=None, features_raw=None,
            expect={"expect": "skip:no_importable_commands"}),
        Dev(72000006, "TV", "Acme", "D-1", "Television", 1, [Cmd(next(cid), "PowerToggle", nec1(0x33, 0x01))], order=5,
            expect={"expect": "ir", "note": "first of two devices named TV"}),
        Dev(72000007, "TV", "Acme", "D-2", "Television", 1, [Cmd(next(cid), "PowerToggle", nec1(0x34, 0x01))], order=6,
            expect={"expect": "ir", "note": "second device named TV gets a distinct name"}),
    ]


# --------------------------------------------------------------------------
# Containers
# --------------------------------------------------------------------------

TINY_PNG = base64.b64decode(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="
)


def secret_files() -> dict[str, str]:
    return {
        "wpa_supplicant.conf": f'network={{\n  ssid="MockHome"\n  psk="{CANARIES["wifi_psk"]}"\n}}\n',
        "mqtt-config.json": json.dumps({"enabled": True, "broker": {"host": "192.0.2.40", "port": 1883, "username": "hub",
                                        "password": CANARIES["mqtt_password"]}, "baseTopic": "harmony/hub"}),
        "bt-devices.json": json.dumps({"version": 1, "devices": [{"address": "02:00:00:00:00:09", "link_key": CANARIES["bt_link_key"]}]}),
        "account/preferences": json.dumps({"mode": 3, "remoteId": 90000001, "authToken": CANARIES["account_token"]}),
        "account/Context.json": json.dumps({"AccountId-": 0}),
    }


def tar_bytes(files: list[tuple[str, bytes]], *, dirs: Iterable[str] = (), symlinks: Iterable[tuple[str, str]] = ()) -> bytes:
    buf = io.BytesIO()
    with tarfile.open(fileobj=buf, mode="w", format=tarfile.USTAR_FORMAT) as tar:
        def info(name: str) -> tarfile.TarInfo:
            ti = tarfile.TarInfo(name)
            ti.mtime = 0
            ti.uid = ti.gid = 0
            ti.uname = ti.gname = ""
            return ti
        for name in dirs:
            ti = info(name)
            ti.type = tarfile.DIRTYPE
            ti.mode = 0o755
            tar.addfile(ti)
        for name, data in files:
            ti = info(name)
            ti.size = len(data)
            ti.mode = 0o600
            tar.addfile(ti, io.BytesIO(data))
        for name, target in symlinks:
            ti = info(name)
            ti.type = tarfile.SYMTYPE
            ti.linkname = target
            ti.mode = 0o777
            tar.addfile(ti)
    return buf.getvalue()


def gzip_bytes(data: bytes) -> bytes:
    out = io.BytesIO()
    with gzip.GzipFile(filename="", mode="wb", fileobj=out, mtime=0) as gz:
        gz.write(data)
    return out.getvalue()


# --------------------------------------------------------------------------
# Writing
# --------------------------------------------------------------------------


def dump(obj: Any) -> str:
    return json.dumps(obj, indent=2, ensure_ascii=False) + "\n"


def build(out: pathlib.Path) -> dict[str, bytes]:
    """Return {relative path: bytes} for the whole corpus and write it under ``out``."""

    files: dict[str, bytes] = {}

    def put(rel: str, data: str | bytes) -> None:
        files[rel] = data.encode("utf-8") if isinstance(data, str) else data

    # Household
    house, hue = household()
    house_resources = {
        "DeviceList.json": dump(device_list(house)),
        "FunctionList.json": dump(function_list(house)),
        "ProtocolList.json": dump(protocol_list()),
        "ActivityList.json": dump({"Activities": []}),
        "MapList.json": dump({"ButtonMaps": []}),
        "AutomationConfig.json": dump(automation_config()),
    }
    for name, text in house_resources.items():
        put(f"household/resources/{name}", text)

    limits = edge_limits()
    put("edge-limits/resources/DeviceList.json", dump(device_list(limits)))
    put("edge-limits/resources/ProtocolList.json", dump({"Protocols": []}))

    malformed = edge_malformed()
    put("edge-malformed/resources/DeviceList.json", dump(device_list(malformed)))
    put("edge-malformed/resources/ProtocolList.json", dump({"Protocols": []}))

    put("edge-empty/resources/DeviceList.json", dump({"DevicesWithFeatures": []}))
    put("edge-empty/resources/ProtocolList.json", dump({"Protocols": []}))
    put("edge-empty/resources/FunctionList.json", dump({"Function": []}))

    # Melodious owner bundles: the stock files as text, plus the hub's other files.
    secrets = secret_files()
    v2_files = {name: house_resources[name] for name in ("DeviceList.json", "FunctionList.json", "ProtocolList.json",
                                                          "ActivityList.json", "MapList.json", "AutomationConfig.json")}
    v2_files.update({k: secrets[k] for k in ("mqtt-config.json", "wpa_supplicant.conf", "bt-devices.json")})
    v2_files["cloud-blocker.conf"] = "1\n"
    put("containers/melodious-owner-bundle-v2.json",
        json.dumps({"format": "harmony-owner-bundle-v2", "files": v2_files}, ensure_ascii=False, separators=(",", ":")) + "\n")

    v3_files = dict(v2_files)
    v3_files.update({k: secrets[k] for k in ("account/preferences", "account/Context.json")})
    v3_files["resources/Settings.json"] = dump({"Settings": {"Locale": "en-GB"}})
    v3_files["resources/index.json"] = "{}"
    v3_files["resources/70000001_TV.png"] = base64.b64encode(TINY_PNG).decode("ascii")
    v3_files["timezone.conf"] = "Europe/Amsterdam\n"
    put("containers/melodious-owner-bundle-v3.json",
        json.dumps({"format": "harmony-owner-bundle-v3", "formatVersion": 3, "source": {"hubId": "90000001"}, "files": v3_files},
                   ensure_ascii=False, separators=(",", ":")) + "\n")

    # harmony-ng stock backups: /data and /cache as found on the hub.
    def stock_members(prefix: str) -> list[tuple[str, bytes]]:
        members = [(f"{prefix}data/resources/{n}", t.encode("utf-8")) for n, t in house_resources.items()]
        members += [
            (f"{prefix}data/resources/70000001_TV.png", TINY_PNG),
            (f"{prefix}data/wpa_supplicant.conf", secrets["wpa_supplicant.conf"].encode("utf-8")),
            (f"{prefix}data/codex/mqtt-config.json", secrets["mqtt-config.json"].encode("utf-8")),
            (f"{prefix}data/codex/bt-devices.json", secrets["bt-devices.json"].encode("utf-8")),
            (f"{prefix}data/dropbear/dropbear_ed25519_host_key", CANARIES["ssh_private_key"].encode("utf-8")),
            (f"{prefix}cache/account/preferences", secrets["account/preferences"].encode("utf-8")),
        ]
        return members

    stock_dirs = ["data/", "data/resources/", "data/codex/", "data/dropbear/", "cache/", "cache/account/"]
    put("containers/harmony-ng-stock-backup.tar", tar_bytes(stock_members(""), dirs=stock_dirs))
    put("containers/harmony-ng-stock-backup.tar.gz",
        gzip_bytes(tar_bytes(stock_members("/"), dirs=["/" + d for d in stock_dirs])))

    # Hostile archive: traversal names and a symlinked DeviceList.json.
    put("containers/malicious-traversal.tar", tar_bytes(
        [("../../escape.txt", b"outside the extraction root\n"),
         ("data/../../../etc/harmony-escape.txt", b"outside again\n"),
         ("data/resources/ProtocolList.json", dump({"Protocols": []}).encode("utf-8"))],
        dirs=["data/", "data/resources/"],
        symlinks=[("data/resources/DeviceList.json", "/etc/passwd")],
    ))

    expected = {
        "schema": 1,
        "generator": "scripts/harmony/build_mock_corpus.py",
        "canaries": sorted(CANARIES.values()),
        "scenarios": {
            "household": {"devices": [d.expected() for d in house], "hue": hue},
            "edge-limits": {"devices": [d.expected() for d in limits]},
            "edge-malformed": {"devices": [d.expected() for d in malformed]},
            "edge-empty": {"devices": [], "hue": None},
        },
        "containers": {
            "melodious-owner-bundle-v2.json": {"format": "melodious_owner_bundle_v2", "scenario": "household"},
            "melodious-owner-bundle-v3.json": {"format": "melodious_owner_bundle_v3", "scenario": "household",
                                               "note": "carries a base64 PNG and secret files to ignore"},
            "harmony-ng-stock-backup.tar": {"format": "stock_tar", "scenario": "household", "resource_root": "data/resources"},
            "harmony-ng-stock-backup.tar.gz": {"format": "stock_tar_gz", "scenario": "household", "resource_root": "/data/resources",
                                               "note": "absolute member names, as a hub writes them"},
            "malicious-traversal.tar": {"format": "stock_tar", "expect": "error:no_device_list",
                                        "note": "DeviceList.json is a symlink (never followed); traversal members never read or written"},
        },
    }
    put("expected.json", dump(expected))

    for rel, data in files.items():
        path = out / rel
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)
    return files


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--out", type=pathlib.Path, default=DEFAULT_OUT)
    args = parser.parse_args()
    files = build(args.out)
    print(f"wrote {len(files)} files under {args.out}")


if __name__ == "__main__":
    main()
