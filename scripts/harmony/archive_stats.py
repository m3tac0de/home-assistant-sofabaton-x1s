#!/usr/bin/env python3
"""Answer the Harmony import plan's archive questions (U3, U4, U8) from a local
checkout of the Harmony IR archive (pickysysadmin/logitech-harmony-ir-archive).

    git clone --depth 1 https://github.com/pickysysadmin/logitech-harmony-ir-archive.git <dir>
    python -I scripts/harmony/archive_stats.py <dir> [--json OUT]

U3: how often each IR protocol occurs, which standard protocol it is, and how much
    of Logitech's catalogue the infrared-protocols encoders cover (per command and
    per device).
U4: the network keycodes (Sonos IP, Roku IP) and the devices that use them.
U8: how a device selects its inputs: direct, a menu then a command, navigated,
    cycle-only, and how Logitech's opaque inputs.type lines up with that.

The archive is Logitech's catalogue, not user setups: counts are per catalogue
device and code set, not per household. It reads JSON only and prints no codes.
"""

from __future__ import annotations

import argparse
import collections
import json
import pathlib
import sys
from typing import Any

#: Standard protocols (IrpTransmogrifier names, the archive's ``standardProtocol``)
#: an infrared-protocols 10.10.0 encoder can send, with the class that does it.
#: Checked against each module: NECCommand takes 8/16-bit addresses and the f16
#: sub-function; Samsung32Command is the NECx framing; RC6Command is mode 0 only;
#: SharpCommand with extension 0 sends Denon's 00/11 extension bits; KaseikyoCommand
#: takes a raw 16-bit address and payload bytes (Panasonic, Denon-K, JVC-48).
ENCODER_COVERAGE = {
    "NEC": "NECCommand", "NEC1": "NECCommand", "NEC2": "NECCommand", "NEC-f16": "NECCommand",
    "NEC1-f16": "NECCommand", "NEC2-f16": "NECCommand", "NEC1-rnc": "NECCommand",
    "NECx": "Samsung32Command", "NECx1": "Samsung32Command", "NECx2": "Samsung32Command",
    "NECx-f16": "Samsung32Command",
    "Samsung36": "Samsung36Command",
    "Sony12": "SonyCommand", "Sony15": "SonyCommand", "Sony20": "SonyCommand",
    "RC5": "RC5Command",
    "RC6": "RC6Command", "RC6-0-16": "RC6Command",
    "JVC": "JvcCommand",
    "Denon": "SharpCommand", "Sharp": "SharpCommand",
    "Denon-K": "KaseikyoCommand", "Panasonic": "KaseikyoCommand", "Panasonic2": "KaseikyoCommand",
    "JVC-48": "KaseikyoCommand", "Kaseikyo": "KaseikyoCommand",
    "Dish_Network": "DishCommand",
    "Pioneer": "PioneerCommand",
    "Proton": "ProtonCommand",
}

#: Protocols that are not infrared at all.
NOT_IR = {"HID 16 Bit": "bluetooth", "ATI 21 Bit": "rf_433", "Roku IP": "network", "Sonos IP": "network"}

MENU_CLOSERS = {"exit"}
NAVIGATION = {"directionup", "directiondown", "directionleft", "directionright", "select", "ok", "enter",
              "inputnext", "inputprevious", "inputprev", "input", "source", "menu", "back"}


def load_json(path: pathlib.Path) -> Any:
    return json.loads(path.read_text(encoding="utf-8"))


def step_commands(steps: Any) -> list[str]:
    """The command names an action list sends, in order (delays and states left out)."""

    out = []
    for step in steps or []:
        if isinstance(step, str):
            out.append(step)
        elif isinstance(step, dict) and ("command" in step or "hold" in step):
            out.append(step.get("command") or step.get("hold"))
    return out


def classify_inputs(inputs: dict[str, Any]) -> str:
    items = inputs.get("list") or []
    has_next = bool(inputs.get("next"))
    sends = [step_commands(i.get("commands")) for i in items]
    if not items:
        return "cycle_only" if has_next else "empty"
    if not any(sends):
        return "cycle_only" if has_next else "no_commands"
    if not all(sends):
        return "mixed_some_without_commands"
    kinds = set()
    finals = []
    for cmds in sends:
        folded = [c.lower() for c in cmds]
        finals.append(folded[-1])
        if len(set(folded)) == 1:
            kinds.add("direct")
        elif all(c in MENU_CLOSERS for c in folded[:-1]) and folded[-1] not in NAVIGATION:
            kinds.add("menu_then_select")
        else:
            kinds.add("navigated")
    if len(set(finals)) < len(finals):
        return "shared_final_command"
    if kinds == {"direct"}:
        return "direct"
    if kinds <= {"direct", "menu_then_select"}:
        return "menu_then_select"
    return "navigated"


def _builtin_names() -> set[str]:
    """The Harmony protocol names lib/harmony_protocols.py defines (normalized)."""

    import importlib.util

    lib = pathlib.Path(__file__).resolve().parents[2] / "custom_components" / "sofabaton_x1s" / "lib"
    spec = importlib.util.spec_from_file_location("sofabaton", lib / "__init__.py", submodule_search_locations=[str(lib)])
    module = importlib.util.module_from_spec(spec)
    sys.modules["sofabaton"] = module
    spec.loader.exec_module(module)
    from sofabaton.harmony_protocols import BUILTIN_DEFINITIONS

    return {" ".join(name.split()).casefold() for name in BUILTIN_DEFINITIONS}


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("archive", type=pathlib.Path)
    parser.add_argument("--json", type=pathlib.Path, help="also write the numbers as JSON")
    args = parser.parse_args(argv)
    root: pathlib.Path = args.archive

    standard = {p["n"]: p.get("standardProtocol") for p in load_json(root / "protocols" / "index.json")}

    # Code sets: protocol of every command.
    codesets: dict[str, collections.Counter] = {}
    network_keycodes: dict[str, set] = collections.defaultdict(set)
    network_sets: dict[str, set] = collections.defaultdict(set)
    for path in (root / "codesets").rglob("*.json"):
        rel = path.relative_to(root).as_posix()
        counter: collections.Counter = collections.Counter()
        for cmd in load_json(path).get("commands", []):
            proto = cmd.get("protocol") or "?"
            counter[proto] += 1
            if NOT_IR.get(proto) == "network":
                network_keycodes[proto].add((cmd.get("name"), cmd.get("keycode")))
                network_sets[proto].add(rel)
        codesets[rel] = counter

    # Devices: code set, inputs.
    devices = 0
    with_codes = 0
    device_weighted: collections.Counter = collections.Counter()
    full_cover = partial_cover = no_cover = 0
    cover_fraction_bins: collections.Counter = collections.Counter()
    network_devices: dict[str, list] = collections.defaultdict(list)
    input_classes: collections.Counter = collections.Counter()
    type_by_class: dict[Any, collections.Counter] = collections.defaultdict(collections.Counter)
    for path in (root / "devices").rglob("*.json"):
        if path.name == "index.json":
            continue
        device = load_json(path)
        devices += 1
        cs = device.get("codeset")
        if cs and cs in codesets:
            with_codes += 1
            counter = codesets[cs]
            device_weighted.update(counter)
            ir = {p: n for p, n in counter.items() if p not in NOT_IR}
            covered = sum(n for p, n in ir.items() if ENCODER_COVERAGE.get(standard.get(p) or ""))
            total = sum(ir.values())
            if total:
                if covered == total:
                    full_cover += 1
                elif covered:
                    partial_cover += 1
                else:
                    no_cover += 1
                cover_fraction_bins[min(int(covered / total * 10), 9)] += 1
            for proto in network_sets:
                if cs in network_sets[proto]:
                    network_devices[proto].append(f"{device.get('manufacturer')} / {device.get('model')}")
        inputs = device.get("inputs")
        if inputs:
            cls = classify_inputs(inputs)
            input_classes[cls] += 1
            type_by_class[inputs.get("type")][cls] += 1

    def table(counter: collections.Counter) -> list[dict[str, Any]]:
        total = sum(counter.values())
        rows, running = [], 0
        for proto, n in counter.most_common():
            running += n
            std = standard.get(proto)
            rows.append({"protocol": proto, "standard": std, "commands": n, "share": n / total,
                         "cumulative": running / total, "encoder": ENCODER_COVERAGE.get(std or ""),
                         "not_ir": NOT_IR.get(proto)})
        return rows

    builtin = _builtin_names()

    def coverage(counter: collections.Counter) -> dict[str, float]:
        ir_total = sum(n for p, n in counter.items() if p not in NOT_IR)
        covered = sum(n for p, n in counter.items() if p not in NOT_IR and ENCODER_COVERAGE.get(standard.get(p) or ""))
        standard_any = sum(n for p, n in counter.items() if p not in NOT_IR and standard.get(p))
        ours = sum(n for p, n in counter.items() if " ".join(p.split()).casefold() in builtin)
        return {"ir_commands": ir_total, "encoder_covered": covered / ir_total,
                "has_standard_mapping": standard_any / ir_total, "builtin_definitions_cover": ours / ir_total}

    per_codeset: collections.Counter = collections.Counter()
    for counter in codesets.values():
        per_codeset.update(counter)

    result = {
        "archive": {"devices": devices, "devices_with_codes": with_codes, "codesets": len(codesets)},
        "u3": {
            "per_codeset": coverage(per_codeset),
            "per_device": coverage(device_weighted),
            "devices_fully_covered": full_cover, "devices_partly_covered": partial_cover,
            "devices_not_covered": no_cover,
            "device_cover_deciles": {f"{b * 10}-{b * 10 + 10}%": cover_fraction_bins[b] for b in range(10)},
            "top_protocols_per_device": table(device_weighted)[:40],
            "uncovered_standards_per_device": sorted(
                ((std, n) for std, n in collections.Counter(
                    {s: sum(n for p, n in device_weighted.items() if standard.get(p) == s)
                     for s in {standard.get(p) for p in device_weighted} if s}).items()
                 if not ENCODER_COVERAGE.get(std)), key=lambda x: -x[1])[:25],
        },
        "u4": {proto: {"codesets": sorted(network_sets[proto]), "devices": sorted(network_devices[proto]),
                       "keycodes": sorted(f"{name} = {kc}" for name, kc in network_keycodes[proto])}
               for proto in sorted(network_sets)},
        "u8": {"devices_with_inputs": sum(input_classes.values()), "classes": dict(input_classes.most_common()),
               "type_by_class": {str(t): dict(c.most_common()) for t, c in sorted(type_by_class.items(), key=lambda x: str(x[0]))}},
    }

    out = result
    print(f"archive: {out['archive']}")
    u3 = out["u3"]
    print("\nU3 coverage, per code set:", {k: round(v, 4) if isinstance(v, float) else v for k, v in u3["per_codeset"].items()})
    print("U3 coverage, per device:  ", {k: round(v, 4) if isinstance(v, float) else v for k, v in u3["per_device"].items()})
    print(f"U3 devices fully / partly / not covered: {u3['devices_fully_covered']} / {u3['devices_partly_covered']} / {u3['devices_not_covered']}")
    print("U3 device cover deciles:", u3["device_cover_deciles"])
    print("\nU3 top protocols (device-weighted commands):")
    for row in u3["top_protocols_per_device"][:30]:
        print(f"  {row['share']*100:6.2f}%  cum {row['cumulative']*100:6.2f}%  {row['protocol']:<34} std={row['standard']!s:<14} "
              f"{row['encoder'] or row['not_ir'] or '-'}")
    print("\nU3 largest standards with no encoder (device-weighted commands):")
    for std, n in u3["uncovered_standards_per_device"][:15]:
        print(f"  {n:>9}  {std}")
    print("\nU4:")
    for proto, info in out["u4"].items():
        print(f"  {proto}: {len(info['codesets'])} code set(s), {len(info['devices'])} device(s): {info['devices'][:8]}")
        for kc in info["keycodes"]:
            print(f"    {kc}")
    print(f"\nU8: {out['u8']['devices_with_inputs']} devices with inputs")
    for cls, n in out["u8"]["classes"].items():
        print(f"  {n:>7}  {cls}")
    print("U8 inputs.type x class:")
    for t, c in out["u8"]["type_by_class"].items():
        print(f"  type {t}: {c}")
    if args.json:
        args.json.write_text(json.dumps(out, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    return 0


if __name__ == "__main__":
    sys.exit(main())
