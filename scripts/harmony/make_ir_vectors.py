#!/usr/bin/env python3
"""Write tests/fixtures/harmony_ir_vectors.json: infrared-protocols' rendering of
the corpus's built-in IR codes, the oracle for the Harmony renderer's timings.

Each corpus command with a standard protocol (expected.json gives its D, S and F)
is built as a semantic command with home-assistant-libs/infrared-protocols (MIT)
and its timings are stored beside the Logitech keycode. tests/lib/test_harmony_ir.py
renders the keycode with our own definition and compares.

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
    OUT.write_text(json.dumps({
        "generator": "scripts/harmony/make_ir_vectors.py",
        "oracle": f"infrared-protocols {version} (home-assistant-libs, MIT)",
        "note": "signed microseconds, mark positive; one transmission, no repeats",
        "vectors": vectors,
    }, indent=1) + "\n", encoding="utf-8", newline="\n")
    print(f"wrote {len(vectors)} vectors to {OUT.relative_to(REPO)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
