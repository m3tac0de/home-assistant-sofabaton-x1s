"""The Harmony backup reader (lib/harmony_backup.py, lib/harmony_report.py) against
the synthetic corpus in tests/fixtures/harmony (Harmony import plan, phase H1).

expected.json states the import's final outcomes. The reader is stage 1: it
decides transports, network keycodes, raw codes and keycode syntax. Which IR
renderer sends a keycode, and segment checks that need a protocol's layout, are
stage 2 (H2). STAGE1 and DEFERRED_TO_H2 below project the final outcomes onto
what stage 1 can know; everything else must match exactly.
"""

from __future__ import annotations

import gzip
import io
import json
import sys
import tarfile
from pathlib import Path

import pytest
from tests._stub_packages import ensure_stub_package

ROOT = Path(__file__).resolve().parents[2]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

ensure_stub_package("custom_components", ROOT / "custom_components")
ensure_stub_package("custom_components.sofabaton_x1s", ROOT / "custom_components" / "sofabaton_x1s")
ensure_stub_package("custom_components.sofabaton_x1s.lib", ROOT / "custom_components" / "sofabaton_x1s" / "lib")

from custom_components.sofabaton_x1s.lib.harmony_backup import (  # noqa: E402
    HarmonyBackupError,
    KeyCode,
    RawCode,
    parse_keycode,
    parse_raw,
    read_harmony_backup,
    read_harmony_files,
)
from custom_components.sofabaton_x1s.lib.harmony_report import build_report, format_report, harmony_main  # noqa: E402

CORPUS = ROOT / "tests" / "fixtures" / "harmony"
EXPECTED = json.loads((CORPUS / "expected.json").read_text(encoding="utf-8"))
SCENARIOS = ("household", "edge-limits", "edge-malformed", "edge-empty")

#: Final outcomes stage 1 reports as an IR keycode for the renderer to resolve.
STAGE1 = {"ir:encoder": "ir:keycode", "unrenderable:unknown_protocol": "ir:keycode"}
#: Keycodes whose notation is valid but name a segment the protocol lacks: only the
#: renderer, which knows the layout, can call them malformed.
DEFERRED_TO_H2 = {("Corrupt Codes", "Missing Digit"), ("Corrupt Codes", "Unknown Segment")}


def _scenario(name: str):
    files = {p.name: p.read_bytes() for p in (CORPUS / name / "resources").iterdir()}
    return read_harmony_files(files, source=name)


def _token_value(code: KeyCode) -> str:
    return next(t.value for t in code.start + code.repeat if t.value)


def _check_command(device_name: str, command, expected: dict) -> None:
    outcome = expected["expect"]
    if (device_name, command.name) in DEFERRED_TO_H2:
        assert outcome == "malformed:keycode" and command.outcome == "ir:keycode"
        return
    assert command.outcome == STAGE1.get(outcome, outcome), (device_name, command.name)
    if outcome in ("ir:encoder", "ir:protocol_list", "unrenderable:unknown_protocol"):
        assert isinstance(command.code, KeyCode) and command.code.protocol == expected["protocol"]
    if outcome == "ir:protocol_list":
        assert _token_value(command.code) == expected["value"]
    if outcome == "ir:raw":
        assert command.code == RawCode(expected["carrier_hz"], tuple(expected["timings_us"]))
    if outcome == "network:roku":
        assert expected["ecp_path"] == "keypress/" + command.code.repeat[0].segment
    if outcome == "network:sonos":
        assert expected["action"] == command.code.repeat[0].segment


def _check_power(device, expected: dict) -> None:
    style = expected["style"]
    if style == "unavailable":  # the renderer decides that its commands cannot be sent
        assert device.power.style == "discrete"
        return
    assert device.power.style == style
    if style == "discrete":
        assert [s.to_dict() for s in device.power.on] == expected["on"]
        assert [s.to_dict() for s in device.power.off] == expected["off"]
    if style == "toggle":
        assert [s.to_dict() for s in device.power.toggle] == expected["toggle"]
    if "power_on_delay_ms" in expected:
        assert device.power.power_on_delay_ms == expected["power_on_delay_ms"]


@pytest.mark.parametrize("scenario", SCENARIOS)
def test_scenario_matches_expected(scenario):
    backup = _scenario(scenario)
    expected_devices = EXPECTED["scenarios"][scenario]["devices"]
    assert [d.harmony_id for d in backup.devices] == [d["harmony_id"] for d in expected_devices]
    for device, exp in zip(backup.devices, expected_devices, strict=True):
        where = f"{scenario}: {exp['name'] or exp['harmony_id']}"
        assert device.outcome == exp["expect"], where
        assert device.name == (exp.get("name_used") or exp["name"]), where
        if "press_min_repeats" in exp:
            assert device.press_min_repeats == exp["press_min_repeats"], where
        if "usn" in exp:
            assert device.usn == exp["usn"], where
        if "commands" in exp:
            assert [c.name for c in device.commands] == [c["name"] for c in exp["commands"]], where
            for command, exp_command in zip(device.commands, exp["commands"], strict=True):
                _check_command(device.name, command, exp_command)
        if "command_count" in exp:
            assert len(device.commands) == exp["command_count"], where
            assert {c.outcome for c in device.commands} == {"ir:keycode"}, where
        if "power" in exp:
            _check_power(device, exp["power"])
        if "inputs" in exp:
            got = [{"name": i.name, "expect": i.outcome, "command": i.command, "dropped": list(i.dropped)}
                   for i in device.inputs]
            want = [{"name": i["name"], "expect": i["expect"], "command": i.get("command"),
                     "dropped": i.get("dropped", [])} for i in exp["inputs"]]
            assert got == want, where
        if "input_count" in exp:
            assert len(device.inputs) == exp["input_count"], where
        if "input_cycle" in exp:
            assert list(device.input_cycle) == exp["input_cycle"]["next"], where


def test_household_hue_matches_expected():
    backup = _scenario("household")
    expected = EXPECTED["scenarios"]["household"]["hue"]
    (bridge,) = backup.hue_bridges
    assert bridge.udn == expected["gateway_udn"]
    assert bridge.url_base == expected["url_base"]
    assert [{"bridge_light_id": li.bridge_light_id, "name": li.name} for li in bridge.lights] == expected["lights"]
    assert [{"scene_id": s.scene_id, "name": s.name, "fallback_cmds": len(s.cmds)} for s in bridge.scenes] == expected["scenes"]
    assert [{"name": i.name, "reason": i.reason} for i in backup.ignored_automation] == expected["ignored"]


def test_edge_empty_has_no_devices_and_no_hue():
    backup = _scenario("edge-empty")
    assert backup.devices == () and backup.hue_bridges == ()


@pytest.mark.parametrize("container", [name for name, spec in EXPECTED["containers"].items() if "scenario" in spec])
def test_container_reads_as_its_scenario(container):
    spec = EXPECTED["containers"][container]
    backup = read_harmony_backup((CORPUS / "containers" / container).read_bytes(), filename=container)
    reference = _scenario(spec["scenario"])
    assert backup.source == spec["format"]
    assert backup.devices == reference.devices
    assert backup.hue_bridges == reference.hue_bridges
    assert backup.protocol_definitions == reference.protocol_definitions


def test_malicious_tar_yields_no_device_list():
    spec = EXPECTED["containers"]["malicious-traversal.tar"]
    with pytest.raises(HarmonyBackupError) as err:
        read_harmony_backup((CORPUS / "containers" / "malicious-traversal.tar").read_bytes())
    assert f"error:{err.value.code}" == spec["expect"]


def test_bare_device_list_is_read():
    data = (CORPUS / "household" / "resources" / "DeviceList.json").read_bytes()
    backup = read_harmony_backup(data, filename="DeviceList.json")
    assert backup.source == "device_list"
    assert len(backup.devices) == 14
    # Without ProtocolList.json the imported protocols are plain keycodes.
    media_box = next(d for d in backup.devices if d.name == "Media Box")
    assert {c.outcome for c in media_box.commands} == {"ir:keycode"}


@pytest.mark.parametrize(
    ("data", "code"),
    [
        (b"\x00\x01binary", "unrecognized_format"),
        (b"[1, 2, 3]", "unrecognized_format"),
        (json.dumps({"devices": []}).encode(), "unsupported_format"),
        (gzip.compress(b"not a tar"), "unrecognized_format"),
        (gzip.compress(b"x" * 1000)[:20], "corrupt_archive"),
        (json.dumps({"format": "harmony-owner-bundle-v3", "files": {"DeviceList.json": "{oops"}}).encode(), "invalid_json"),
        (json.dumps({"format": "harmony-owner-bundle-v3", "files": {}}).encode(), "no_device_list"),
    ],
)
def test_bad_inputs_raise_coded_errors(data, code):
    with pytest.raises(HarmonyBackupError) as err:
        read_harmony_backup(data)
    assert err.value.code == code


def test_size_limits():
    data = (CORPUS / "containers" / "harmony-ng-stock-backup.tar.gz").read_bytes()
    with pytest.raises(HarmonyBackupError) as err:
        read_harmony_backup(data, max_unpacked_bytes=10_000)
    assert err.value.code == "too_large"
    with pytest.raises(HarmonyBackupError) as err:
        read_harmony_backup(data, max_input_bytes=100)
    assert err.value.code == "too_large"
    with pytest.raises(HarmonyBackupError) as err:
        read_harmony_backup((CORPUS / "containers" / "harmony-ng-stock-backup.tar").read_bytes(), max_member_bytes=1000)
    assert err.value.code == "too_large"


def test_tar_prefers_the_hub_resource_folder():
    house = (CORPUS / "household" / "resources" / "DeviceList.json").read_bytes()
    empty = b'{"DevicesWithFeatures": []}'
    buf = io.BytesIO()
    with tarfile.open(fileobj=buf, mode="w", format=tarfile.USTAR_FORMAT) as tar:
        for name, payload in (("DeviceList.json", empty), ("data/resources/DeviceList.json", house),
                              ("resources/DeviceList.json", empty)):
            info = tarfile.TarInfo(name)
            info.size = len(payload)
            tar.addfile(info, io.BytesIO(payload))
    assert len(read_harmony_backup(buf.getvalue()).devices) == 14


# --------------------------------------------------------------------------
# Privacy: the model never holds a secret; the report holds nothing personal.
# --------------------------------------------------------------------------

_PERSONAL = [
    # device names, learned-command names, input names, Hue light and scene names
    "Living Room TV", "AV Receiver", "Old Receiver", "Kitchen TV", "Bedroom TV", "Garage Door",
    "Ambient Mode", "Night Mode", "Late Night", "Pure Audio", "Smart Hub", "TV Audio", "Cable",
    "Living Room 1", "Kitchen Strip", "Living room: Relax", "Hallway: Nightlight", "Lamp Plug",
    # addresses, identifiers and code text
    "192.0.2.", "uuid:", "RINCON", "02:00:00", "00:17:88", "G:", "0x", "E0E040BF",
]


@pytest.mark.parametrize("container", sorted(EXPECTED["containers"]))
def test_no_canary_reaches_the_model_or_the_report(container):
    data = (CORPUS / "containers" / container).read_bytes()
    try:
        backup = read_harmony_backup(data)
    except HarmonyBackupError:
        return
    outputs = [json.dumps(backup.to_dict(), ensure_ascii=False), repr(backup),
               json.dumps(build_report(backup), ensure_ascii=False), format_report(build_report(backup))]
    for canary in EXPECTED["canaries"]:
        for text in outputs:
            assert canary not in text, canary


def test_report_holds_nothing_personal():
    backup = read_harmony_backup((CORPUS / "containers" / "melodious-owner-bundle-v3.json").read_bytes())
    for text in (json.dumps(build_report(backup), ensure_ascii=False), format_report(build_report(backup))):
        for needle in _PERSONAL:
            assert needle not in text, needle
    report = build_report(backup)
    assert report["devices"] == 14
    assert report["device_outcomes"]["network:roku"] == 1
    assert report["hue"] == {"bridges": 1, "lights": 4, "scenes": 2,
                             "ignored_automation_devices": {"not a Hue gateway (smartthings)": 1}}


# --------------------------------------------------------------------------
# Notation
# --------------------------------------------------------------------------


def test_parse_keycode_forms():
    ir = parse_keycode("G:Samsung 32 Bit:(0xE0E040BF)(Repeat)():3")
    assert ir is not None and ir.protocol == "Samsung 32 Bit"
    assert [(t.segment, t.value) for t in ir.start] == [("0", "E0E040BF")]
    assert [t.segment for t in ir.repeat] == ["Repeat"] and ir.finish == ()
    two_frames = parse_keycode("G:Sharp 15 Bit 2:()(0x1234_0x5678)():3")
    assert two_frames is not None and [t.value for t in two_frames.repeat] == ["1234", "5678"]
    network = parse_keycode("G:Roku IP:(Key)(Home):3")
    assert network is not None and network.repeat[0].segment == "Home" and network.finish == ()
    for broken in ("G:Toshiba 32 Bit:(0x0x0CF30AF5)(Repeat)():3", "G:Toshiba 32 Bit:(0x0CF30AF5v)(Repeat)():3",
                   "G:X:()()():3", "Toshiba 32 Bit:(0x1)", "G:X:(0x)(Repeat)():3", "G:X:(a b)()():3"):
        assert parse_keycode(broken) is None, broken


def test_parse_raw_forms():
    expected = RawCode(38000, (9000, 4500, 560, 1690))
    assert parse_raw("F9470P2328S1194P230S69A") == expected
    assert parse_raw("F9470-P2328-S1194-P230-S69A") == expected
    assert parse_raw("F9470P2328S1194P230S69a") == expected  # digits in either case
    # P and S are upper case only: a lower-case "s" separates, and "1194" then breaks the pattern.
    assert parse_raw("F9470P2328s1194") is None
    # Values are hex microseconds; two marks in a row are one mark.
    assert parse_raw("F9470P3E8P3E8S1F4") == RawCode(38000, (2000, 500))
    for broken in ("P2328S1194", "F9470S100P200", "F9470P2328 1194", "F9470"):
        assert parse_raw(broken) is None, broken


# --------------------------------------------------------------------------
# CLI
# --------------------------------------------------------------------------


def test_inspect_cli(capsys):
    path = str(CORPUS / "containers" / "harmony-ng-stock-backup.tar")
    assert harmony_main(["inspect", path]) == 0
    text = capsys.readouterr().out
    assert "devices: 14" in text and "Living Room TV" not in text
    assert harmony_main(["inspect", path, "--json"]) == 0
    assert json.loads(capsys.readouterr().out)["devices"] == 14
    assert harmony_main(["inspect", path, "--model"]) == 0
    assert "Living Room TV" in capsys.readouterr().out
    assert harmony_main(["inspect", str(CORPUS / "containers" / "malicious-traversal.tar")]) == 1
    assert "no_device_list" in capsys.readouterr().err
