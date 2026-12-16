"""A shareable report of a Harmony backup, and the ``sofabaton harmony`` CLI.

The report says what an import would find, so a user can paste it into an issue
without sharing the backup. It holds structure only: counts, outcomes and skip
reasons, transports, protocol names, and each device's manufacturer, model and
type (catalogue data). It never holds what the user typed or what identifies
their home: device, input, command, light or scene names, codes, USNs, IP or
Bluetooth addresses.

Provisional API: not exported from the package root yet.
"""

from __future__ import annotations

import argparse
import collections
import json
import pathlib
import sys
from typing import Any, Optional

from .harmony_backup import HarmonyBackup, HarmonyBackupError, HarmonyDevice, read_harmony_backup

REPORT_VERSION = 1


def _counts(values) -> dict[str, int]:
    return dict(collections.Counter(values).most_common())


def _device_report(index: int, device: HarmonyDevice) -> dict[str, Any]:
    entry: dict[str, Any] = {
        "index": index,
        "manufacturer": device.manufacturer,
        "model": device.model,
        "type": device.display_type,
        "transport": device.transport,
        "outcome": device.outcome,
        "commands": len(device.commands),
        "command_outcomes": _counts(c.outcome for c in device.commands),
        "protocols": _counts(c.protocol for c in device.commands if c.protocol),
        "learned": sum(1 for c in device.commands if c.learned),
        "power": device.power.style,
    }
    if device.power.style in ("discrete", "toggle"):
        entry["power_steps"] = len(device.power.on) + len(device.power.off) + len(device.power.toggle)
    if device.inputs:
        entry["inputs"] = len(device.inputs)
        entry["input_outcomes"] = _counts(i.outcome for i in device.inputs)
    if device.input_cycle:
        entry["input_cycle"] = True
    if device.usn:
        entry["identified_by_usn"] = True
    if device.problems:
        entry["problems"] = _counts(device.problems)
    return entry


def build_report(backup: HarmonyBackup) -> dict[str, Any]:
    """The shareable report as JSON types."""

    commands = [c for d in backup.devices for c in d.commands]
    report: dict[str, Any] = {
        "report_version": REPORT_VERSION,
        "source": backup.source,
        "files": list(backup.files),
        "protocol_list_definitions": len(backup.protocol_definitions),
        "devices": len(backup.devices),
        "device_outcomes": _counts(d.outcome for d in backup.devices),
        "commands": len(commands),
        "command_outcomes": _counts(c.outcome for c in commands),
        "protocols": _counts(c.protocol for c in commands if c.protocol),
        "device_list": [_device_report(i, d) for i, d in enumerate(backup.devices, start=1)],
    }
    if backup.hue_bridges or backup.ignored_automation:
        report["hue"] = {
            "bridges": len(backup.hue_bridges),
            "lights": sum(len(b.lights) for b in backup.hue_bridges),
            "scenes": sum(len(b.scenes) for b in backup.hue_bridges),
            "ignored_automation_devices": _counts(i.reason for i in backup.ignored_automation),
        }
    if backup.problems:
        report["problems"] = _counts(backup.problems)
    return report


def format_report(report: dict[str, Any]) -> str:
    """The report as text, for pasting."""

    def counts(mapping: dict[str, int]) -> str:
        return ", ".join(f"{k} {v}" for k, v in mapping.items()) or "none"

    lines = [
        f"Harmony backup report v{report['report_version']}",
        f"source: {report['source']}; files: {', '.join(report['files'])}; "
        f"ProtocolList definitions: {report['protocol_list_definitions']}",
        f"devices: {report['devices']} ({counts(report['device_outcomes'])})",
        f"commands: {report['commands']} ({counts(report['command_outcomes'])})",
        f"protocols: {counts(report['protocols'])}",
    ]
    if "hue" in report:
        hue = report["hue"]
        lines.append(f"hue: {hue['bridges']} bridge(s), {hue['lights']} light(s), {hue['scenes']} scene(s); "
                     f"ignored: {counts(hue['ignored_automation_devices'])}")
    if "problems" in report:
        lines.append(f"problems: {counts(report['problems'])}")
    lines.append("")
    for device in report["device_list"]:
        head = (f"{device['index']:>3}. {device['manufacturer'] or '?'} {device['model'] or '?'} "
                f"[{device['type'] or '?'}, transport {device['transport']}] -> {device['outcome']}")
        detail = [f"commands {device['commands']} ({counts(device['command_outcomes'])})"]
        if device["protocols"]:
            detail.append(f"protocols {counts(device['protocols'])}")
        if device["learned"]:
            detail.append(f"learned {device['learned']}")
        steps = device.get("power_steps")
        power = device["power"] + (f" ({steps} step{'' if steps == 1 else 's'})" if steps is not None else "")
        detail.append(f"power {power}")
        if "inputs" in device:
            detail.append(f"inputs {device['inputs']} ({counts(device['input_outcomes'])})")
        if device.get("input_cycle"):
            detail.append("inputs cycle with one key")
        if device.get("identified_by_usn"):
            detail.append("found on the network by its USN")
        if "problems" in device:
            detail.append(f"problems {counts(device['problems'])}")
        lines.append(head)
        lines.append("     " + "; ".join(detail))
    return "\n".join(lines) + "\n"


def harmony_main(argv: Optional[list[str]] = None) -> int:
    """``sofabaton harmony inspect FILE [--json] [--model]`` and
    ``sofabaton harmony convert FILE --hub MODEL [--out BUNDLE] [--json]``."""

    parser = argparse.ArgumentParser(prog="sofabaton harmony", description="Read a Logitech Harmony Hub backup")
    sub = parser.add_subparsers(dest="action", required=True)
    inspect = sub.add_parser(
        "inspect",
        help="report what an import would find",
        description="Report what an import would find in a Harmony backup (a Melodious owner bundle, a "
                    "harmony-ng stock tar, or DeviceList.json). The report holds no names, codes or "
                    "addresses, so it can be shared; --model prints everything, for your eyes only.",
    )
    inspect.add_argument("file", type=pathlib.Path)
    mode = inspect.add_mutually_exclusive_group()
    mode.add_argument("--json", action="store_true", help="the report as JSON")
    mode.add_argument("--model", action="store_true", help="the full model as JSON (holds names and codes)")
    convert = sub.add_parser(
        "convert",
        help="build a restorable devices-only backup",
        description="Convert a Harmony backup's devices into a Sofabaton hub_bundle for a hub model, to "
                    "restore next to what the hub holds. Touches no hub. The account it prints names your "
                    "devices and commands: it is for you, not for sharing.",
    )
    convert.add_argument("file", type=pathlib.Path)
    convert.add_argument("--hub", required=True, type=str.upper, choices=("X1", "X1S", "X2"), help="the target hub model")
    convert.add_argument("--out", type=pathlib.Path, help="write the hub_bundle JSON here")
    convert.add_argument("--json", action="store_true", help="print the account as JSON")
    convert.add_argument("--answers", type=pathlib.Path,
                         help="a JSON object of answers by need id: {\"ip:...\": {\"ip\": ...}, \"hue:...\": {\"app_key\": ...}}")
    convert.add_argument("--discover", action="store_true",
                         help="find Rokus and Sonos speakers on this network (SSDP) by the unit the backup names")
    convert.add_argument("--pair-hue", action="store_true",
                         help="pair with each Hue bridge (asks you to press its link button)")
    args = parser.parse_args(argv)

    try:
        data = args.file.read_bytes()
        backup = read_harmony_backup(data, filename=args.file.name)
    except OSError as err:
        print(f"error: cannot read {args.file}: {err.strerror or err}", file=sys.stderr)
        return 2
    except HarmonyBackupError as err:
        print(f"error ({err.code}): {err}", file=sys.stderr)
        return 1
    if args.action == "convert":
        from .harmony_import import build_harmony_import, format_import

        answers: dict[str, Any] = {}
        if args.answers:
            try:
                loaded = json.loads(args.answers.read_text(encoding="utf-8"))
            except (OSError, ValueError) as err:
                print(f"error: cannot read answers from {args.answers}: {err}", file=sys.stderr)
                return 2
            if not isinstance(loaded, dict):
                print("error: the answers file must hold a JSON object", file=sys.stderr)
                return 2
            answers.update(loaded)
        result = build_harmony_import(backup, hub_version=args.hub, answers=answers)
        if (args.discover or args.pair_hue) and result.needs:
            _answer_needs(result.needs, answers, discover=args.discover, pair_hue=args.pair_hue)
            result = build_harmony_import(backup, hub_version=args.hub, answers=answers)
        if args.discover and result.offers:
            _list_offer_candidates(result.offers)
        if args.out:
            try:
                args.out.write_text(json.dumps(result.bundle, indent=1, ensure_ascii=False) + "\n", encoding="utf-8")
            except OSError as err:
                print(f"error: cannot write {args.out}: {err.strerror or err}", file=sys.stderr)
                return 2
        if args.json:
            print(json.dumps(result.to_dict(), indent=2, ensure_ascii=False))
        else:
            sys.stdout.write(format_import(result))
            if args.out:
                sys.stdout.write(f"\nwrote {args.out}\n")
        return 0
    if args.model:
        print(json.dumps(backup.to_dict(), indent=2, ensure_ascii=False))
    elif args.json:
        print(json.dumps(build_report(backup), indent=2, ensure_ascii=False))
    else:
        sys.stdout.write(format_report(build_report(backup)))
    return 0


def _answer_needs(needs: Any, answers: dict[str, Any], *, discover: bool, pair_hue: bool) -> None:
    """Fill ``answers`` from this network: SSDP for addresses, the link button for
    Hue keys. Prints what it found; never prints a key."""

    from .harmony_network import HuePairingError, match_usn, pair_hue as pair, ssdp_search

    found: dict[str, list[Any]] = {}
    for need in needs:
        if need.id in answers:
            continue
        if need.kind == "device_ip" and discover and need.ssdp_target:
            if need.ssdp_target not in found:
                found[need.ssdp_target] = ssdp_search(need.ssdp_target, timeout=3.0)
            match = match_usn(need.usn, found[need.ssdp_target])
            if match:
                answers[need.id] = {"ip": match.ip}
                print(f"found {need.device} at {match.ip}")
            else:
                others = ", ".join(d.ip for d in found[need.ssdp_target]) or "none"
                print(f"did not find {need.device} (other devices of its kind: {others}); "
                      f"give its address with --answers [{need.id}]")
        elif need.kind == "hue_key" and pair_hue:
            if not need.ip:
                print(f"{need.device}: the backup has no usable bridge address; give it with --answers [{need.id}]")
                continue
            for _attempt in range(2):
                reply = input(f"Press the link button on the Hue bridge at {need.ip}, then press Enter (s to skip): ")
                if reply.strip().lower() == "s":
                    break
                try:
                    answers[need.id] = {"app_key": pair(need.ip)}
                    print(f"paired with the Hue bridge at {need.ip}")
                    break
                except HuePairingError as err:
                    print(f"pairing failed: {err}")


def _list_offer_candidates(offers: Any) -> None:
    """Print the network devices that could take each template offer. An IR
    device names no unit, so the user picks and answers with its address."""

    from .harmony_network import ssdp_search

    found: dict[str, list[Any]] = {}
    for offer in offers:
        if offer.ssdp_target not in found:
            found[offer.ssdp_target] = ssdp_search(offer.ssdp_target, timeout=3.0)
        candidates = ", ".join(f"{d.ip} ({d.server})" if d.server else d.ip for d in found[offer.ssdp_target]) or "none found"
        print(f"{offer.device} can use {offer.title}; devices on the network: {candidates}. "
              f"To use it, answer [{offer.id}] with its address")


__all__ = ["REPORT_VERSION", "build_report", "format_report", "harmony_main"]
