#!/usr/bin/env python3
"""Write tests/fixtures/harmony_ir_vectors.json: infrared-protocols' rendering of
the corpus's built-in IR codes, the oracle for the Harmony renderer's timings.

Each corpus command with a standard protocol (expected.json gives its D, S and F)
is built as a semantic command with home-assistant-libs/infrared-protocols (MIT)
and its timings are stored beside the Logitech keycode. tests/lib/test_harmony_ir.py
renders the keycode with our own definition and compares.

The ``synthetic`` vectors cover built-in protocols the corpus does not use, from
codes chosen here. A pulse-distance keycode is read off the oracle's own frame
(a long space is a 1, complemented for the Harmony names that store the bits
complemented); biphase and Denon keycodes are packed from D and F.

infrared-protocols is not a dependency of anything in this repository. Install
the pinned version into a scratch folder (it declares Python 3.14; its code runs
on 3.13) and point --site at it:

    python -m pip install --no-deps --ignore-requires-python --target <dir> infrared-protocols==10.10.0
    python -I scripts/harmony/make_ir_vectors.py --site <dir>
"""

from __future__ import annotations

import argparse
import importlib.metadata
import json
import pathlib
import sys

REPO = pathlib.Path(__file__).resolve().parents[2]
CORPUS = REPO / "tests" / "fixtures" / "harmony"
OUT = REPO / "tests" / "fixtures" / "harmony_ir_vectors.json"
PINNED = "10.10.0"


def oracle(standard: str, d: int, s: int | None, f: int, keycode: str):
    from infrared_protocols.commands.jvc import JvcCommand
    from infrared_protocols.commands.nec import NECCommand
    from infrared_protocols.commands.rc5 import RC5Command
    from infrared_protocols.commands.samsung import Samsung32Command
    from infrared_protocols.commands.sharp import SharpCommand
    from infrared_protocols.commands.sony import SonyCommand

    if standard == "NEC1":
        return f"NECCommand(address={d}, command={f})", NECCommand(address=d, command=f)
    if standard == "NECx":
        assert s == d, "the corpus' NECx codes repeat the address"
        return f"Samsung32Command(address={d}, command={f})", Samsung32Command(address=d, command=f)
    if standard in ("Sony12", "Sony15"):
        bits = 5 if standard == "Sony12" else 8
        return f"SonyCommand(address={d}, address_bits={bits}, command={f})", SonyCommand(address=d, address_bits=bits, command=f)
    if standard == "Sony20":
        address = d | ((s or 0) << 5)
        return f"SonyCommand(address={address}, address_bits=13, command={f})", SonyCommand(address=address, address_bits=13, command=f)
    if standard == "RC5":
        return f"RC5Command(address={d}, command={f}, toggle=0)", RC5Command(address=d, command=f, toggle=0)
    if standard == "JVC":
        word = int(keycode.split("(0x", 1)[1].split(")", 1)[0], 16)  # JvcCommand takes the wire word
        return f"JvcCommand(data=0x{word:04X})", JvcCommand(data=word)
    if standard == "Denon":
        return f"SharpCommand(address={d}, command={f}, extension=0)", SharpCommand(address=d, command=f, extension=0)
    raise ValueError(standard)


def _send_order(fields: list[tuple[int, int]]) -> int:
    """``(value, width)`` fields sent least significant bit first, packed with the
    first bit sent as the most significant."""

    out = 0
    for value, width in fields:
        for i in range(width):
            out = (out << 1) | ((value >> i) & 1)
    return out


def _pd_bits(timings: list[int], start: int, count: int, long_us: int, *, complement: bool = False) -> int:
    """The bits of a pulse-distance frame in send order: pair i is (mark, space) at
    ``start + 2i``, and a space longer than ``long_us`` is a 1."""

    value = 0
    for i in range(count):
        value = (value << 1) | (abs(timings[start + 2 * i + 1]) > long_us)
    return value ^ ((1 << count) - 1) if complement else value


#: (D, F) pairs the synthetic vectors use.
_CODES = [(0x04, 0x08), (0x1A, 0x5C)]


def synthetic() -> list[dict]:
    from infrared_protocols.commands.dish import DishCommand
    from infrared_protocols.commands.kaseikyo import KaseikyoCommand
    from infrared_protocols.commands.nec import NECCommand
    from infrared_protocols.commands.pioneer import PioneerCommand
    from infrared_protocols.commands.rc5 import RC5Command
    from infrared_protocols.commands.rc6 import RC6Command
    from infrared_protocols.commands.samsung import Samsung32Command
    from infrared_protocols.commands.samsung36 import Samsung36Command
    from infrared_protocols.commands.sharp import SharpCommand
    from infrared_protocols.commands.sony import SonyCommand

    out: list[dict] = []

    def add(protocol: str, standard: str, keycode: str, label: str, cmd, timings: list[int] | None = None) -> None:
        out.append({"protocol": protocol, "standard": standard, "keycode": f"G:{protocol}:{keycode}:3",
                    "oracle": label, "modulation": cmd.modulation,
                    "timings_us": list(timings if timings is not None else cmd.get_raw_timings())})

    for d, f in _CODES:
        # NEC framing: the 32 bits after the leader.
        cmd = NECCommand(address=d, command=f)
        add("MemorexV2 32 Bit", "NEC", f"()(0x{_pd_bits(cmd.get_raw_timings(), 2, 32, 1128):08X})()",
            f"NECCommand(address={d}, command={f})", cmd)
        cmd = NECCommand(address=d, command=f, subfunction=f ^ 0x55)
        for name in ("Memorex 32 Bit", "MemorexO1 32 Bit"):
            add(name, "NEC-f16", f"()(0x{_pd_bits(cmd.get_raw_timings(), 2, 32, 1128):08X})()",
                f"NECCommand(address={d}, command={f}, subfunction={f ^ 0x55})", cmd)
        cmd = Samsung32Command(address=d, command=f)
        label = f"Samsung32Command(address={d}, command={f})"
        bits = _pd_bits(cmd.get_raw_timings(), 2, 32, 1128)
        add("GoVideoO1 32 Bit", "NECx", f"()(0x{bits:08X})()", label, cmd)
        add("GoVideo 32 Bit", "NECx", f"()(0x{bits ^ 0xFFFFFFFF:08X})()", label, cmd)
        add("SamsungO1 32 Bit", "NECx1", f"(0x{bits:08X})(Repeat)()", label, cmd)
        add("LG 32 Bit", "NECx1", f"(0x{bits:08X})(Repeat)()", label, cmd)
        cmd = PioneerCommand(address=d, command=f)
        add("Pioneer 32 Bit", "Pioneer", f"()(0x{_pd_bits(cmd.get_raw_timings(), 2, 32, 1128):08X})()",
            f"PioneerCommand(address={d}, command={f})", cmd)
        cmd = PioneerCommand(address=d, command=f, preamble_address=0xA5, preamble_command=0x5A)
        timings = cmd.get_raw_timings()
        first, second = _pd_bits(timings, 2, 32, 1128), _pd_bits(timings, 70, 32, 1128)
        add("Pioneer 32 Bit Dual", "Pioneer-2Part", f"()(0x{first:08X}_0x{second:08X})()",
            f"PioneerCommand(address={d}, command={f}, preamble_address=165, preamble_command=90)", cmd)
        # Kaseikyo: address and four payload bytes, 48 bits.
        for name, standard, address in (("Panasonic 48 Bit", "Panasonic", 0x2002),
                                        ("PanasonicV2 48 Bit", "Denon-K", 0x3254),
                                        ("Sharp 48 Bit 2", "Denon-K", 0x3254)):
            payload = bytes([(d & 0x0F) << 4, f, d ^ f, 0x3C])
            cmd = KaseikyoCommand(address=address, data=payload, modulation=37000)
            add(name, standard, f"()(0x{_pd_bits(cmd.get_raw_timings(), 2, 48, 864):012X})()",
                f"KaseikyoCommand(address={address}, data={payload.hex()}, modulation=37000)", cmd)
        # Samsung36: 16 bits, a gap, 20 bits.
        cmd = Samsung36Command(address=(d << 8) | f, command=(f << 12) | d)
        timings = cmd.get_raw_timings()
        add("Samsung 16 and 20 Bit", "Samsung36",
            f"()(0x{_pd_bits(timings, 2, 16, 1000):04X}_1x{_pd_bits(timings, 36, 20, 1000):05X})()",
            f"Samsung36Command(address={(d << 8) | f}, command={(f << 12) | d})", cmd)
        # Dish: the leader, then one 16-bit frame and its gap of the four sent.
        cmd = DishCommand(address=(d & 0x0F) + 1, command=f & 0x3F)
        timings = cmd.get_raw_timings()
        add("Bell 16 Bit", "Dish_Network", f"(Start)(0x{_pd_bits(timings, 2, 16, 2250):04X})()",
            f"DishCommand(address={(d & 0x0F) + 1}, command={f & 0x3F})", cmd, timings[:36])
        # RC5: second start bit, toggle, D, F. Magnavox stores all 13 bits complemented,
        # so its toggle written 0 sends RC5's 1.
        value = ((0 if f >= 64 else 1) << 12) | ((d & 0x1F) << 6) | (f & 0x3F)
        cmd = RC5Command(address=d & 0x1F, command=f, toggle=0)
        add("ThuleV1 13 Bit Toggle", "RC5", f"()(0x{value:04X})()", f"RC5Command(address={d & 0x1F}, command={f}, toggle=0)", cmd)
        cmd = RC5Command(address=d & 0x1F, command=f, toggle=1)
        add("Magnavox 13 Bit", "RC5", f"()(0x{(value | 1 << 11) ^ 0x1FFF:04X})()",
            f"RC5Command(address={d & 0x1F}, command={f}, toggle=1)", cmd)
        # RC6 mode 0, complemented: segment 0 holds start bit 1 and mode 000; the
        # toggle written 0 sends RC6's 1.
        cmd = RC6Command(address=d, command=f, toggle=1, mode=0)
        for name, standard in (("Philips 16 Bit LongToggle", "RC6"), ("Philips Hurd 16 Bit LongToggle", "RC6-M-16")):
            add(name, standard, f"()(0x7_1x0_2x{~((d << 8) | f) & 0xFFFF:04X})()",
                f"RC6Command(address={d}, command={f}, toggle=1, mode=0)", cmd)
        # Sony15: F:7, D:8.
        cmd = SonyCommand(address=d, address_bits=8, command=f & 0x7F)
        add("Sony 15 Bit", "Sony15", f"()(0x{_send_order([(f & 0x7F, 7), (d, 8)]):04X})()",
            f"SonyCommand(address={d}, address_bits=8, command={f & 0x7F})", cmd)
        # Denon: the frame and its complemented-F twin.
        first = _send_order([(d & 0x1F, 5), (f, 8), (0, 2)])
        second = _send_order([(d & 0x1F, 5), (~f & 0xFF, 8), (3, 2)])
        cmd = SharpCommand(address=d & 0x1F, command=f, extension=0)
        add("Sharp 15 Bit", "Denon", f"()(0x{first:04X}_0x{second:04X})()",
            f"SharpCommand(address={d & 0x1F}, command={f}, extension=0)", cmd)
    return out


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--site", type=pathlib.Path, required=True, help="folder infrared-protocols is installed in")
    args = parser.parse_args(argv)
    sys.path.insert(0, str(args.site.resolve()))
    version = importlib.metadata.distribution("infrared-protocols").version
    if version != PINNED:
        print(f"infrared-protocols {version} found, {PINNED} pinned", file=sys.stderr)
        return 2

    expected = json.loads((CORPUS / "expected.json").read_text(encoding="utf-8"))
    stock = json.loads((CORPUS / "household" / "resources" / "DeviceList.json").read_text(encoding="utf-8"))
    keycodes = {(e["Device"]["Id-"], c["Name"]): c["KeyCode"] for e in stock["DevicesWithFeatures"] for c in e["Commands"]}
    vectors, seen = [], set()
    for device in expected["scenarios"]["household"]["devices"]:
        for command in device.get("commands", []):
            if command["expect"] != "ir:builtin":
                continue
            keycode = keycodes[(device["harmony_id"], command["name"])]
            if keycode in seen:
                continue
            seen.add(keycode)
            label, cmd = oracle(command["standard"], command["D"], command.get("S"), command["F"], keycode)
            vectors.append({"protocol": command["protocol"], "standard": command["standard"], "keycode": keycode,
                            "oracle": label, "modulation": cmd.modulation, "timings_us": list(cmd.get_raw_timings())})
    extra = synthetic()
    OUT.write_text(json.dumps({
        "generator": "scripts/harmony/make_ir_vectors.py",
        "oracle": f"infrared-protocols {version} (home-assistant-libs, MIT)",
        "note": "signed microseconds, mark positive; one transmission, no repeats",
        "vectors": vectors,
        "synthetic": extra,
    }, indent=1) + "\n", encoding="utf-8", newline="\n")
    print(f"wrote {len(vectors)} corpus and {len(extra)} synthetic vectors to {OUT.relative_to(REPO)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
