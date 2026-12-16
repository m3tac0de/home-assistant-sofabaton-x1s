#!/usr/bin/env python3
"""Compare harmony-ng's reading of the Harmony corpus with expected.json (plan H0).

harmony-ng (iranl/harmony-ng, MIT) migrates stock Logitech hub files to its own
firmware, and its authors work from real hubs. Where its reading of the synthetic
corpus agrees with ``tests/fixtures/harmony/expected.json``, the corpus is shaped
like real data. Where the two differ, the difference must be one we chose, listed in
``KNOWN_DIFFERENCES`` with its reason. A listed difference that no longer occurs is
reported too, so the list stays honest.

The comparison reads device structure, not import outcomes: device kind, the
commands read on the device's transport and their code text, power, power timing,
inputs, repeat count and name. Aspects after ``kind`` are compared only when both
sides agree on the kind.

The tool is fetched at a pinned commit and must match a pinned SHA-256 before it
runs, in isolated mode, from a temporary directory. Dev-only: it needs network (or
``--tool``) and Python 3.13, which harmony-ng requires.

Usage:
    python scripts/harmony/harmony_ng_diff.py [--tool PATH] [--out DIR] [--verbose]

Exit status: 0 when every difference is known and every known difference occurs,
1 otherwise, 2 when the tool cannot be fetched, verified or run.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import pathlib
import subprocess
import sys
import tempfile
import urllib.request
from dataclasses import dataclass, fields
from typing import Any, Optional

REPO = pathlib.Path(__file__).resolve().parents[2]
CORPUS = REPO / "tests" / "fixtures" / "harmony"

HARMONY_NG_COMMIT = "fef4c2156f3c39be3437d7f293e4bbfbaf8421c7"
HARMONY_NG_SHA256 = "24634456450919279ac3a537e64a4630342d063255ecc05259f13b6a3ce61bb2"
TOOL_URL = f"https://raw.githubusercontent.com/iranl/harmony-ng/{HARMONY_NG_COMMIT}/tools/migrate_hub_configs.py"

SCENARIOS = ("household", "edge-limits", "edge-malformed", "edge-empty")
#: Containers harmony-ng's CLI can read, and the scenario each must reproduce.
#: (It reads .tar.gz only, and its JSON bundles, not Melodious owner bundles.)
CONTAINER_PARITY = (("containers/harmony-ng-stock-backup.tar.gz", "household"),)

#: Outcomes that mean "not read on the device's transport" (harmony-ng drops those
#: commands too); every other outcome is a command both sides read.
TRANSPORT_DROPS = {"drop:bluetooth", "drop:unsupported_transport"}

_NETWORK_REASON = ("harmony-ng knows transports 1 (IR) and 32 (Bluetooth) only: transport 64 "
                   "becomes an IR device with every command dropped")

#: (scenario, harmony_id, aspect) -> why we deliberately read it differently.
KNOWN_DIFFERENCES: dict[tuple[str, int, str], str] = {
    ("household", 70000002, "power_timing"):
        "AV Receiver: harmony-ng drops IRDelayAction and reads IRPressAction.Duration as a delay (plan U9)",
    ("household", 70000008, "power"):
        "Projector: no standard mapping and no definition, so its power commands cannot be rendered; "
        "harmony-ng bundles Logitech's 684 definitions (plan D1)",
    ("household", 70000011, "kind"): "Roku Express: " + _NETWORK_REASON,
    ("household", 70000012, "kind"): "Sonos: " + _NETWORK_REASON,
    ("household", 70000013, "kind"):
        "Garage Door: 433 MHz RF only, nothing a Sofabaton hub sends; harmony-ng keeps it as an IR device",
    ("edge-limits", 71000003, "input_count"):
        "Matrix Switch: harmony-ng caps inputs at 32; the hub's input limit is still a policy decision",
    ("edge-malformed", 72000001, "power"):
        "Corrupt Codes: a power step naming no command is dropped; harmony-ng keeps it and warns",
    ("edge-malformed", 72000002, "kind"):
        "HDMI-CEC Only: transport 4 cannot be sent; harmony-ng migrates it as IR",
    ("edge-malformed", 72000003, "press_min"):
        "Stringly Typed: numbers stored as text are read; harmony-ng keeps only real integers",
    ("edge-malformed", 72000005, "kind"):
        "No Commands Key: nothing importable; harmony-ng creates an empty IR device",
}


# --------------------------------------------------------------------------
# Views
# --------------------------------------------------------------------------


@dataclass
class DeviceView:
    """One device as either side reads it. ``None`` means "not specified": the
    expectation does not pin that aspect, so it is not compared."""

    harmony_id: int
    name: Optional[str]
    kind: Optional[str]
    commands: Optional[tuple[str, ...]] = None
    codes: Optional[tuple[str, ...]] = None
    power: Optional[tuple] = None
    power_on_delay_ms: Optional[int] = None
    power_timing: Optional[tuple] = None
    inputs: Optional[tuple] = None
    input_count: Optional[int] = None
    press_min: Optional[int] = None


ASPECTS = [f.name for f in fields(DeviceView) if f.name not in ("harmony_id",)]


def _code_text(keycode: Any, raw: Any) -> str:
    return str(keycode or "") or str(raw or "")


def expected_views(scenario: str, expected: dict[str, Any]) -> list[DeviceView]:
    stock = json.loads((CORPUS / scenario / "resources" / "DeviceList.json").read_text(encoding="utf-8"))
    entries = stock["DevicesWithFeatures"]
    views = []
    for entry, exp in zip(entries, expected["scenarios"][scenario]["devices"], strict=True):
        outcome = exp["expect"]
        kind = ("ir" if outcome == "ir" else "network" if outcome.startswith("network:")
                else "bt" if outcome == "skip:bluetooth_only" else "none")
        stock_cmds = entry.get("Commands") or []
        outcomes = [c["expect"] for c in exp.get("commands", [])] or [None] * len(stock_cmds)
        if kind == "bt":
            # A Bluetooth device's HID commands are on its own transport: both sides read
            # them (we then skip the device, an import decision, not a reading). Their
            # code text is not compared: harmony-ng rewrites HID codes to HID:pp:uuuu.
            read = list(stock_cmds)
        else:
            read = [c for c, o in zip(stock_cmds, outcomes, strict=True) if o not in TRANSPORT_DROPS]
        view = DeviceView(
            harmony_id=exp["harmony_id"],
            name=exp.get("name_used") or exp["name"],
            kind=kind,
            commands=tuple(c["Name"] for c in read),
            codes=None if kind == "bt" else tuple(_code_text(c.get("KeyCode"), c.get("Raw")) for c in read),
        )
        power = exp.get("power")
        if power:
            style = power["style"]
            if style == "discrete":
                view.power = ("discrete",
                              tuple(s["command"] for s in power["on"] if "command" in s),
                              tuple(s["command"] for s in power["off"] if "command" in s))
            else:
                view.power = (style,)
            view.power_on_delay_ms = power.get("power_on_delay_ms")
            steps = list(power.get("on", [])) + list(power.get("off", []))
            view.power_timing = tuple(
                ("delay", s["delay_ms"]) if "delay_ms" in s else ("press", s["command"], s["press_ms"])
                for s in steps if "delay_ms" in s or "press_ms" in s
            ) if style == "discrete" else None
        if "inputs" in exp:
            view.inputs = tuple((i["name"], i["command"]) for i in exp["inputs"] if i["expect"] in ("direct", "last_command"))
        if "input_count" in exp:
            view.input_count = exp["input_count"]
        if "press_min_repeats" in exp:
            view.press_min = exp["press_min_repeats"]
        views.append(view)
    return views


def harmony_ng_views(scenario: str, devices: list[dict[str, Any]]) -> list[DeviceView]:
    stock = json.loads((CORPUS / scenario / "resources" / "DeviceList.json").read_text(encoding="utf-8"))
    ids = [e["Device"]["Id-"] for e in stock["DevicesWithFeatures"]]
    if len(ids) != len(devices):
        raise ValueError(f"{scenario}: harmony-ng produced {len(devices)} devices for {len(ids)} stock devices")
    views = []
    for hid, dev in zip(ids, devices, strict=True):
        kind = {"IR": "ir", "BT": "bt", "MQTT": "network"}.get(str(dev.get("type")), str(dev.get("type")).lower())
        cmds = [c for c in dev.get("commands", []) if c.get("id") not in (9001, 9002)]
        names = {str(c.get("name", "")).lower() for c in cmds}
        on = tuple(s["command"] for s in dev.get("powerOnSequence") or [])
        off = tuple(s["command"] for s in dev.get("powerOffSequence") or [])
        if dev.get("isPowerAlwaysOn"):
            power: tuple = ("always_on",)
        elif on or off:
            power = ("discrete", on, off)
        else:
            power = ("toggle",) if names & {"powertoggle", "power"} else ("none",)
        timing = tuple(("after", s["command"], s["delay"])
                       for s in list(dev.get("powerOnSequence") or []) + list(dev.get("powerOffSequence") or [])
                       if s.get("delay"))
        inputs = tuple((i["name"], i["command"]) for i in dev.get("inputs") or [])
        views.append(DeviceView(
            harmony_id=hid,
            name=dev.get("name"),
            kind=kind,
            commands=tuple(c.get("name") for c in cmds),
            codes=tuple(_code_text(c.get("keyCode"), c.get("raw")) for c in cmds),
            power=power,
            power_on_delay_ms=dev.get("powerOnDelay"),
            power_timing=timing,
            inputs=inputs,
            input_count=len(inputs),
            press_min=dev.get("pressMinRepeats"),
        ))
    return views


# --------------------------------------------------------------------------
# Comparison
# --------------------------------------------------------------------------


@dataclass
class Difference:
    scenario: str
    harmony_id: int
    name: str
    aspect: str
    ours: Any
    theirs: Any

    @property
    def key(self) -> tuple[str, int, str]:
        return (self.scenario, self.harmony_id, self.aspect)


def compare(scenario: str, ours: list[DeviceView], theirs: list[DeviceView]) -> tuple[int, list[Difference]]:
    agreed = 0
    diffs: list[Difference] = []
    for mine, other in zip(ours, theirs, strict=True):
        for aspect in ASPECTS:
            expected_value = getattr(mine, aspect)
            if expected_value is None:
                continue
            if aspect != "kind" and mine.kind != other.kind:
                continue
            if aspect == "power_timing" and mine.power != other.power:
                continue
            actual = getattr(other, aspect)
            if expected_value == actual:
                agreed += 1
            else:
                diffs.append(Difference(scenario, mine.harmony_id, mine.name or "", aspect, expected_value, actual))
    return agreed, diffs


# --------------------------------------------------------------------------
# Running harmony-ng
# --------------------------------------------------------------------------


def fetch_tool(workdir: pathlib.Path, tool: Optional[pathlib.Path]) -> pathlib.Path:
    if tool is None:
        tool = workdir / "migrate_hub_configs.py"
        with urllib.request.urlopen(TOOL_URL, timeout=30) as response:  # a pinned https URL
            tool.write_bytes(response.read())
    digest = hashlib.sha256(tool.read_bytes()).hexdigest()
    if digest != HARMONY_NG_SHA256:
        raise RuntimeError(f"{tool} has sha256 {digest}, expected {HARMONY_NG_SHA256} "
                           f"(harmony-ng {HARMONY_NG_COMMIT[:12]}); update both pins deliberately to move on")
    return tool


def run_tool(tool: pathlib.Path, src: pathlib.Path, dest: pathlib.Path) -> tuple[list[dict[str, Any]], list[str]]:
    result = subprocess.run(
        [sys.executable, "-I", "-X", "utf8", str(tool), "--src", str(src), "--dest", str(dest)],
        capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=120, cwd=dest.parent,
        check=False,
    )
    if result.returncode != 0:
        raise RuntimeError(f"harmony-ng failed on {src}:\n{result.stderr or result.stdout}")
    warnings = [line[4:] for line in result.stdout.splitlines() if line.startswith("[!] ")]
    devices_path = dest / "config" / "devices.json"
    devices = json.loads(devices_path.read_text(encoding="utf-8")).get("devices", []) if devices_path.exists() else []
    return devices, warnings


# --------------------------------------------------------------------------
# Main
# --------------------------------------------------------------------------


def _fmt(value: Any) -> str:
    text = json.dumps(value, ensure_ascii=False, default=str)
    return text if len(text) <= 160 else text[:157] + "..."


def main(argv: Optional[list[str]] = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--tool", type=pathlib.Path, help="a local copy of migrate_hub_configs.py (still hash-checked)")
    parser.add_argument("--out", type=pathlib.Path, help="keep harmony-ng's output and warnings here")
    parser.add_argument("--verbose", action="store_true", help="also list the known differences")
    args = parser.parse_args(argv)

    if sys.version_info < (3, 13):
        print(f"harmony-ng needs Python 3.13 or newer (this is {sys.version.split()[0]})", file=sys.stderr)
        return 2
    expected = json.loads((CORPUS / "expected.json").read_text(encoding="utf-8"))

    with tempfile.TemporaryDirectory(prefix="harmony-ng-diff-") as tmp:
        work = pathlib.Path(args.out).resolve() if args.out else pathlib.Path(tmp)
        work.mkdir(parents=True, exist_ok=True)
        try:
            tool = fetch_tool(pathlib.Path(tmp), args.tool)
            runs = {s: run_tool(tool, CORPUS / s, work / f"out-{s}") for s in SCENARIOS}
            parity = {c: run_tool(tool, CORPUS / c, work / f"out-{pathlib.Path(c).name}") for c, _ in CONTAINER_PARITY}
        except Exception as err:  # fetch, verify or run failed: not a verdict on the corpus
            print(f"error: {err}", file=sys.stderr)
            return 2
        if args.out:
            for name, (_devices, warnings) in {**runs, **parity}.items():
                (work / f"warnings-{pathlib.Path(name).name}.txt").write_text("\n".join(warnings) + "\n", encoding="utf-8")

    print(f"harmony-ng {HARMONY_NG_COMMIT[:12]} (sha256 verified)")
    unexpected: list[Difference] = []
    known: list[Difference] = []
    for scenario in SCENARIOS:
        devices, _warnings = runs[scenario]
        agreed, diffs = compare(scenario, expected_views(scenario, expected), harmony_ng_views(scenario, devices))
        k = [d for d in diffs if d.key in KNOWN_DIFFERENCES]
        u = [d for d in diffs if d.key not in KNOWN_DIFFERENCES]
        known += k
        unexpected += u
        print(f"  {scenario:<15} {len(devices):>3} devices  agree {agreed:>4}  known {len(k):>2}  unexpected {len(u):>2}")

    parity_failures = []
    for container, scenario in CONTAINER_PARITY:
        same = parity[container][0] == runs[scenario][0]
        print(f"  {container} reads as {scenario}: {'same' if same else 'DIFFERENT'}")
        if not same:
            parity_failures.append(container)

    seen = {d.key for d in known}
    stale = [key for key in KNOWN_DIFFERENCES if key not in seen]

    if args.verbose and known:
        print("\nKnown differences:")
        for d in known:
            print(f"  [{d.scenario}] {d.name} / {d.aspect}: {KNOWN_DIFFERENCES[d.key]}")
    if unexpected:
        print("\nUnexpected differences:")
        for d in unexpected:
            print(f"  [{d.scenario}] {d.name} ({d.harmony_id}) / {d.aspect}\n    ours:   {_fmt(d.ours)}\n    theirs: {_fmt(d.theirs)}")
    if stale:
        print("\nKnown differences that no longer occur (remove them):")
        for key in stale:
            print(f"  {key}: {KNOWN_DIFFERENCES[key]}")
    ok = not unexpected and not stale and not parity_failures
    print("\nOK" if ok else "\nFAILED")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
