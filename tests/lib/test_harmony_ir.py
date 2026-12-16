"""The Harmony IR renderer (lib/harmony_ir.py, lib/harmony_protocols.py), phase H2.

* Every corpus command reaches its final outcome from expected.json, and power
  is unavailable exactly where expected.json says so.
* The user's imported protocols render to timings computed here by hand.
* The built-in definitions agree with infrared-protocols (the oracle in
  tests/fixtures/harmony_ir_vectors.json, made by scripts/harmony/make_ir_vectors.py)
  on every corpus code. scripts/harmony/check_ir_definitions.py checks them against
  the Harmony IR archive at scale, offline.
* One press follows the stock hub's rule, and every rendering builds a hub payload.
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

import pytest
from tests._stub_packages import ensure_stub_package

ROOT = Path(__file__).resolve().parents[2]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

ensure_stub_package("custom_components", ROOT / "custom_components")
ensure_stub_package("custom_components.sofabaton_x1s", ROOT / "custom_components" / "sofabaton_x1s")
ensure_stub_package("custom_components.sofabaton_x1s.lib", ROOT / "custom_components" / "sofabaton_x1s" / "lib")

from custom_components.sofabaton_x1s.lib.harmony_backup import parse_keycode, read_harmony_files  # noqa: E402
from custom_components.sofabaton_x1s.lib.harmony_ir import (  # noqa: E402
    RenderedCode,
    definition_from_logitech,
    find_definition,
    merge,
    press_timings,
    render_backup,
    render_keycode,
    segment_id,
)
from custom_components.sofabaton_x1s.lib.harmony_protocols import BUILTIN_DEFINITIONS  # noqa: E402
from custom_components.sofabaton_x1s.lib.payloads import IrPayload  # noqa: E402

CORPUS = ROOT / "tests" / "fixtures" / "harmony"
EXPECTED = json.loads((CORPUS / "expected.json").read_text(encoding="utf-8"))
VECTORS = json.loads((ROOT / "tests" / "fixtures" / "harmony_ir_vectors.json").read_text(encoding="utf-8"))
SCENARIOS = ("household", "edge-limits", "edge-malformed", "edge-empty")


def _scenario(name: str):
    return read_harmony_files({p.name: p.read_bytes() for p in (CORPUS / name / "resources").iterdir()}, source=name)


@pytest.mark.parametrize("scenario", SCENARIOS)
def test_every_command_reaches_its_final_outcome(scenario):
    backup = _scenario(scenario)
    for rendered, exp in zip(render_backup(backup), EXPECTED["scenarios"][scenario]["devices"], strict=True):
        device = rendered.device
        if "commands" in exp:
            for command, rendering, exp_command in zip(device.commands, rendered.renderings, exp["commands"], strict=True):
                final = exp_command["expect"]
                got = rendering.outcome if rendering is not None else command.outcome
                assert got == final, (device.name, command.name)
                if final == "ir:raw":
                    assert rendering.timings_us == tuple(exp_command["timings_us"])
                    assert rendering.carrier_hz == exp_command["carrier_hz"]
        if "command_count" in exp:
            assert {r.outcome for r in rendered.renderings} == {"ir:builtin"}, device.name
        if "power" in exp:
            assert rendered.power_available is (exp["power"]["style"] != "unavailable"), device.name


def test_every_rendering_builds_a_hub_payload():
    for rendered in render_backup(_scenario("household")) + render_backup(_scenario("edge-limits")):
        for rendering in rendered.renderings:
            if rendering is not None and rendering.renders:
                payload = IrPayload.from_raw_timings(rendering.timings_us, rendering.carrier_hz)
                assert payload.kind == "raw"


# --------------------------------------------------------------------------
# The user's imported protocols, rendered by hand from their definitions
# --------------------------------------------------------------------------


def _alternate(signed: list[int]) -> tuple[int, ...]:
    out: list[int] = []
    for v in signed:
        if out and (out[-1] > 0) == (v > 0):
            out[-1] += v
        else:
            out.append(v)
    return tuple(abs(v) for v in out)


def _media_box():
    backup = _scenario("household")
    rendered = next(r for r in render_backup(backup) if r.device.name == "Media Box")
    return {c.name: r for c, r in zip(rendered.device.commands, rendered.renderings, strict=True)}


def test_mock_16_bit_renders_by_hand():
    # Mock 16 Bit: header 9000/-4500, 0 = 560/-560, 1 = 560/-1690, trailer 560, frame
    # padded to 70 ms; Repeat = 9000/-2250/560/-60000. PowerOn sends 0x5A01 with the
    # device's default 3 repeats.
    frame = [9000, -4500]
    for bit in f"{0x5A01:016b}":
        frame += [560, -1690] if bit == "1" else [560, -560]
    frame += [560]
    frame.append(-(70000 - sum(abs(d) for d in frame)))
    repeat = [9000, -2250, 560, -60000]
    rendering = _media_box()["PowerOn"]
    assert rendering.outcome == "ir:protocol_list"
    assert rendering.carrier_hz == 38000
    assert rendering.timings_us == _alternate(frame + repeat * 3)


def test_mock_12_bit_toggle_renders_by_hand():
    # Mock 12 Bit Toggle: header 2400/-600, biphase 0 = 600/-600, 1 = -600/600, frame
    # padded to 45 ms, toggle = the first bit, written as 0; repeat group only, so a
    # press sends the frame 3 times.
    value = 0x2C3 & ~(1 << 11)
    frame = [2400, -600]
    for bit in f"{value:012b}":
        frame += [-600, 600] if bit == "1" else [600, -600]
    frame.append(-(45000 - sum(abs(d) for d in frame)))
    rendering = _media_box()["Turbo"]
    assert rendering.outcome == "ir:protocol_list" and rendering.toggle
    assert rendering.carrier_hz == 36000
    assert rendering.timings_us == _alternate(frame * 3)


def test_logitech_segment_ids():
    assert segment_id("Mock 16 Bit", "Mock 16 Bit") == "0"
    assert segment_id("Mock 16 Bit", "Mock 16 Bit KeyCodeRepeat") == "Repeat"
    assert segment_id("JVC 16 Bit", "JVC 16 Bit KeyCodeStart") == "Start"
    assert segment_id("Sharp 15 Bit 2", "Sharp 15 Bit 2 KeyCodeSpace") == "Space"
    assert segment_id("Foo", "Foo Lead") == "Lead"


def test_definition_from_logitech_reads_quad_and_toggle():
    definition = definition_from_logitech({
        "Name": "Quad 4", "CarrierFrequency": 40000,
        "IRSegments": [{"Name": "Quad 4", "Header": [{"Type": 1, "Value": 1000}], "Trailer": [], "TotalLength": 0,
                        "Payload": {"EncodingType": 2, "NumberOfBits": 2, "ToggleBit": None, "Encodings": [
                            {"BitType": b, "Atoms": [{"Type": 1, "Value": 100 * (b + 1)}, {"Type": 0, "Value": 50}]}
                            for b in range(4)]}}],
        "CodeSegments": [],
    })
    code = parse_keycode("G:Quad 4:()(0x23)():3")
    rendered = render_keycode(code, definition)
    # One hex digit per symbol, its low two bits: 2 then 3.
    assert rendered.repeat == (1000, 300, -50, 400, -50)


# --------------------------------------------------------------------------
# Built-in definitions against infrared-protocols
# --------------------------------------------------------------------------


def _close(ours: tuple[int, ...], theirs: tuple[int, ...]) -> str | None:
    if len(ours) < len(theirs):
        return f"ours has {len(ours)} durations, the oracle {len(theirs)}"
    for i, b in enumerate(theirs):
        if i == len(theirs) - 1 and i % 2 == 1:
            continue  # the oracle's lead-out gap
        if abs(ours[i] - b) > max(0.25 * b, 120):
            return f"duration {i}: ours {ours[i]}, oracle {b}"
    return None


@pytest.mark.parametrize("vector", VECTORS["vectors"], ids=lambda v: v["oracle"])
def test_builtin_definitions_match_infrared_protocols(vector):
    code = parse_keycode(vector["keycode"])
    definition = find_definition(BUILTIN_DEFINITIONS, code.protocol)
    rendered = render_keycode(code, definition)
    # One transmission: the start group (a leader or a frame) and the first repeat
    # group, cut to the oracle's length (NEC's repeat code comes after it).
    ours = merge(rendered.start + rendered.repeat)
    theirs = merge(vector["timings_us"])
    assert _close(ours, theirs) is None, _close(ours, theirs)
    assert abs(rendered.carrier_hz - vector["modulation"]) <= 0.02 * vector["modulation"]


def test_vectors_cover_every_builtin_family_in_the_corpus():
    assert {v["standard"] for v in VECTORS["vectors"]} == {"NEC1", "NECx", "Sony12", "Sony20", "RC5", "JVC", "Denon"}


def test_protocol_lookup_ignores_case_and_spacing():
    assert find_definition(BUILTIN_DEFINITIONS, "toshiba 32 Bit") is BUILTIN_DEFINITIONS["Toshiba 32 Bit"]
    assert find_definition(BUILTIN_DEFINITIONS, "Sony  12 bit") is BUILTIN_DEFINITIONS["Sony 12 Bit"]
    assert find_definition(BUILTIN_DEFINITIONS, "Unknown 9 Bit") is None


# --------------------------------------------------------------------------
# One press
# --------------------------------------------------------------------------

_START, _REPEAT, _FINISH = (100, -100), (200, -200), (300, -300)


@pytest.mark.parametrize(
    ("start", "repeat", "n", "floor", "frames"),
    [
        (_START, _REPEAT, None, 1, [_START] + [_REPEAT] * 3),   # unset: 3 repeats
        (_START, _REPEAT, 1, 1, [_START, _REPEAT]),
        (_START, _REPEAT, 0, 1, [_START]),                     # 0: no repeat after a start
        ((), _REPEAT, 0, 1, [_REPEAT]),                         # 0: one frame without a start
        ((), _REPEAT, 2, 1, [_REPEAT] * 2),
        ((), _REPEAT, 1, 3, [_REPEAT] * 3),                     # Sony: at least 3 frames
        (_START, (), 5, 1, [_START]),                           # no repeat sequence: once
        (_START, (), 5, 3, [_START] * 3),
        ((), _REPEAT, 99, 1, [_REPEAT] * 20),                   # at most 20
    ],
)
def test_press_rule(start, repeat, n, floor, frames):
    rendered = RenderedCode(38000, start, repeat, ())
    expected = [d for frame in frames for d in frame]
    assert press_timings(rendered, n, floor) == merge(expected)


def test_press_ends_with_the_finish_sequence():
    rendered = RenderedCode(38000, (), _REPEAT, _FINISH)
    assert press_timings(rendered, 1) == merge(list(_REPEAT) + list(_FINISH))


def test_merge_joins_kinds_and_drops_a_leading_space():
    assert merge([-50, 100, 200, -10, -20, 30]) == (300, 30, 30)
