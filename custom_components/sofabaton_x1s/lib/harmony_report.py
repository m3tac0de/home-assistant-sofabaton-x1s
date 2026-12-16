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
    """``sofabaton harmony inspect FILE [--json] [--model]``."""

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
    if args.model:
        print(json.dumps(backup.to_dict(), indent=2, ensure_ascii=False))
    elif args.json:
        print(json.dumps(build_report(backup), indent=2, ensure_ascii=False))
    else:
        sys.stdout.write(format_report(build_report(backup)))
    return 0


__all__ = ["REPORT_VERSION", "build_report", "format_report", "harmony_main"]
