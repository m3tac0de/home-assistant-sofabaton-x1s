"""The Harmony device assembly (lib/harmony_import.py), phase H3.

* Every corpus scenario builds a bundle that the restore preflight and the editor's
  bundle validator accept, on X1, X1S and X2.
* Commands keep Harmony's names (plan D4), fitted to the hub; ids follow Harmony's
  order and stop below 0xC5; each blob carries the rendered press.
* Power becomes the POWER_ON / POWER_OFF device macros with 0.5 s waits; inputs
  become the direct input list; known commands are bound to the hub's keys per
  model (plan D3).
* No secret from the backup reaches the bundle or the account.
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

from custom_components.sofabaton_x1s.lib import x1_proxy  # noqa: E402
from custom_components.sofabaton_x1s.lib.blob_decoders import parse_raw_ir_blob_body  # noqa: E402
from custom_components.sofabaton_x1s.lib.bundle_validation import (  # noqa: E402
    validate_hub_bundle_for_model,
    validate_new_entity_name,
)
from custom_components.sofabaton_x1s.lib.harmony_backup import (  # noqa: E402
    HarmonyBackup,
    HarmonyCommand,
    HarmonyDevice,
    HarmonyPower,
    PowerStep,
    parse_raw,
    read_harmony_backup,
    read_harmony_files,
)
from custom_components.sofabaton_x1s.lib.harmony_import import (  # noqa: E402
    MAX_COMMAND_ID,
    build_harmony_import,
    fit_name,
    format_import,
)
from custom_components.sofabaton_x1s.lib.harmony_ir import render_backup  # noqa: E402
from custom_components.sofabaton_x1s.lib.harmony_report import harmony_main  # noqa: E402

CORPUS = ROOT / "tests" / "fixtures" / "harmony"
EXPECTED = json.loads((CORPUS / "expected.json").read_text(encoding="utf-8"))
SCENARIOS = ("household", "edge-limits", "edge-malformed", "edge-empty")
MODELS = ("X1", "X1S", "X2")


def _backup(name: str):
    return read_harmony_files({p.name: p.read_bytes() for p in (CORPUS / name / "resources").iterdir()}, source=name)


def _device(result, harmony_name: str, nth: int = 0):
    reports = [d for d in result.devices if d.harmony_name == harmony_name]
    report = reports[nth]
    payload = next((p for p in result.bundle["devices"] if p["device"]["device_id"] == report.source_device_id), None)
    return report, payload


def _macro(payload, button_id: int):
    return next(m for m in payload["macros"] if m["button_id"] == button_id)["steps"]


def answers_for(result) -> dict:
    """Answers for every need, as discovery and pairing would give them."""

    return {n.id: ({"ip": f"192.0.2.{50 + i}"} if n.kind == "device_ip" else {"app_key": f"paired-key-{i}"})
            for i, n in enumerate(result.needs)}


@pytest.mark.parametrize("answered", [False, True], ids=["unanswered", "answered"])
@pytest.mark.parametrize("model", MODELS)
@pytest.mark.parametrize("scenario", SCENARIOS)
def test_bundle_passes_restore_preflight_and_validation(scenario, model, answered):
    backup = _backup(scenario)
    result = build_harmony_import(backup, hub_version=model)
    if answered:
        result = build_harmony_import(backup, hub_version=model, answers=answers_for(result))
        assert result.needs == ()
    bundle = json.loads(json.dumps(result.bundle))
    engine = x1_proxy.X1Proxy("127.0.0.1", hub_version=model, proxy_enabled=False)
    counts = engine.preflight_restore_bundle(bundle)
    assert counts == {"devices": result.summary()["devices_imported"], "activities": 0}
    assert validate_hub_bundle_for_model(bundle, hub_version=model) == model


@pytest.mark.parametrize("model", MODELS)
def test_every_name_fits_the_hub(model):
    for scenario in SCENARIOS:
        for payload in build_harmony_import(_backup(scenario), hub_version=model).bundle["devices"]:
            validate_new_entity_name(payload["device"]["name"], hub_version=model)
            names = [row["name"] for row in payload["commands"]]
            assert len({n.casefold() for n in names}) == len(names)
            for name in names:
                validate_new_entity_name(name, hub_version=model)
            for entry in (payload["input_record"] or {}).get("entries", []):
                assert len(entry["name"].encode("utf-16-be")) <= 40
                validate_new_entity_name(entry["name"], hub_version=model)


def test_household_outcomes():
    result = build_harmony_import(_backup("household"), hub_version="X1S")
    outcomes = {d.harmony_name: (d.outcome, d.reason) for d in result.devices}
    assert outcomes["Shield"] == ("skipped", "bluetooth_only")
    assert outcomes["Garage Door"] == ("skipped", "drop:rf")
    assert outcomes["Roku Express"] == ("needs", "wifi_roku")
    assert outcomes["Sonos"] == ("needs", "wifi_sonos")
    assert outcomes["Philips Hue"] == ("needs", "wifi_hue")
    assert [n.kind for n in result.needs] == ["device_ip", "device_ip", "hue_key"]
    assert result.summary() == {"devices_imported": 10, "devices_needing_answers": 3, "devices_skipped": 2,
                                "commands_imported": 92, "commands_not_imported": 4}
    assert result.bundle["activities"] == []
    assert [p["device"]["device_id"] for p in result.bundle["devices"]] == list(range(1, 11))


def test_commands_keep_harmony_names_order_and_renderings():
    backup = _backup("household")
    rendered = render_backup(backup)
    result = build_harmony_import(backup, hub_version="X1S", rendered=rendered)
    report, payload = _device(result, "Living Room TV")
    tv = next(r for r in rendered if r.device.name == "Living Room TV")
    assert [row["name"] for row in payload["commands"]] == [c.name for c in tv.device.commands]
    assert [row["command_id"] for row in payload["commands"]] == list(range(1, 35))
    for row, rendering in zip(payload["commands"], tv.renderings, strict=True):
        assert "new" not in row["restore_data"]
        timings, carrier = parse_raw_ir_blob_body(bytes.fromhex(row["restore_data"]["data_hex"]))
        assert abs(carrier - rendering.carrier_hz) <= 100
        assert [abs(t) for t in timings][: len(rendering.timings_us)] == list(rendering.timings_us)


def test_discrete_power_with_waits_holds_and_power_on_delay():
    result = build_harmony_import(_backup("household"), hub_version="X1S")
    _report, tv = _device(result, "Living Room TV")
    ids = {row["name"]: row["command_id"] for row in tv["commands"]}
    # PowerOn, then the 6 s power-on delay (12 units of 0.5 s).
    assert _macro(tv, 0xC6) == [{"command_id": ids["PowerOn"], "duration": 0, "delay": 0xFF},
                                {"command_id": 0xFF, "duration": 0xFF, "delay": 12}]
    assert _macro(tv, 0xC7) == [{"command_id": ids["PowerOff"], "duration": 0, "delay": 0xFF}]
    assert tv["device"]["idle_behavior"] == 1
    _report, avr = _device(result, "AV Receiver")
    ids = {row["name"]: row["command_id"] for row in avr["commands"]}
    # PowerOn, a 1.5 s wait, InputTv, then the 4 s power-on delay.
    assert _macro(avr, 0xC6) == [{"command_id": ids["PowerOn"], "duration": 0, "delay": 0xFF},
                                 {"command_id": 0xFF, "duration": 0xFF, "delay": 3},
                                 {"command_id": ids["InputTv"], "duration": 0, "delay": 0xFF},
                                 {"command_id": 0xFF, "duration": 0xFF, "delay": 8}]
    # PowerOff held 500 ms: one 0.5 s unit.
    assert _macro(avr, 0xC7) == [{"command_id": ids["PowerOff"], "duration": 1, "delay": 0xFF}]


def test_toggle_always_on_and_unavailable_power():
    result = build_harmony_import(_backup("household"), hub_version="X1")
    _report, amp = _device(result, "Old Receiver")
    toggle = next(row["command_id"] for row in amp["commands"] if row["name"] == "PowerToggle")
    assert _macro(amp, 0xC6) == [{"command_id": toggle, "duration": 0, "delay": 0xFF},
                                 {"command_id": 0xFF, "duration": 0xFF, "delay": 3}]
    assert _macro(amp, 0xC7) == [{"command_id": toggle, "duration": 0, "delay": 0xFF}]
    report, soundbar = _device(result, "Soundbar")
    assert soundbar["macros"] == [] and soundbar["device"]["idle_behavior"] == 4
    assert report.power == {"style": "always_on", "imported": True}
    report, projector = _device(result, "Projector")
    assert projector["commands"] == [] and projector["macros"] == []
    assert "idle_behavior" not in projector["device"]
    assert report.power["imported"] is False
    assert {c.outcome for c in report.commands} == {"unrenderable:unknown_protocol"}


def test_direct_inputs_become_the_input_list():
    result = build_harmony_import(_backup("household"), hub_version="X1S")
    report, tv = _device(result, "Living Room TV")
    ids = {row["name"]: row["command_id"] for row in tv["commands"]}
    entries = tv["input_record"]["entries"]
    assert [e["name"] for e in entries] == ["HDMI 1", "HDMI 2", "HDMI 3", "TV", "Smart Hub"]
    assert [e["command_id"] for e in entries[:3]] == [ids["InputHdmi1"], ids["InputHdmi2"], ids["InputHdmi3"]]
    assert tv["device"]["input_mode"] == 1 and tv["input_record"]["source_id_byte"] == 1
    assert [i.outcome for i in report.inputs] == ["imported"] * 5
    # Cycle-only inputs are reported, not imported (plan U10).
    report, kitchen = _device(result, "Kitchen TV")
    assert kitchen["input_record"] is None and kitchen["device"]["input_mode"] == 0
    assert {i.outcome for i in report.inputs} == {"skip:cycle"}


def test_keys_follow_the_hub_model():
    backup = _backup("household")
    x1s = {k: v for k, v in _device(build_harmony_import(backup, hub_version="X1S"), "Living Room TV")[0].keys.items()}
    x2 = _device(build_harmony_import(backup, hub_version="X2"), "Living Room TV")[0].keys
    assert x1s["VOL_UP"] == "VolumeUp" and x1s["OK"] == "Select" and x1s["BACK"] == "Back"
    assert not {"EXIT", "GUIDE", "NUM_1"} & set(x1s)
    assert x2["EXIT"] == "Exit" and x2["GUIDE"] == "Guide" and x2["NUM_5"] == "Number5" and x2["NUM_0"] == "Number0"
    # The X1/X1S play key is play/pause: Pause first, else Play; the X2 has both.
    bluray_x1s = _device(build_harmony_import(backup, hub_version="X1S"), "Blu-ray")[0].keys
    bluray_x2 = _device(build_harmony_import(backup, hub_version="X2"), "Blu-ray")[0].keys
    assert bluray_x1s["PAUSE"] == "Pause" and "PLAY" not in bluray_x1s
    assert bluray_x2["PAUSE"] == "Pause" and bluray_x2["PLAY"] == "Play"
    assert _device(build_harmony_import(backup, hub_version="X1"), "Media Box")[0].keys["PAUSE"] == "Play"
    _report, payload = _device(build_harmony_import(backup, hub_version="X2"), "Living Room TV")
    ids = {row["command_id"] for row in payload["commands"]}
    assert all(row["command_id"] in ids for row in payload["button_bindings"])


def test_edge_limits():
    backup = _backup("edge-limits")
    x1 = build_harmony_import(backup, hub_version="X1")
    report, payload = _device(x1, "Big Universal")
    assert max(row["command_id"] for row in payload["commands"]) == MAX_COMMAND_ID
    assert report.imported_commands == MAX_COMMAND_ID
    assert {c.outcome for c in report.commands[MAX_COMMAND_ID:]} == {"over_limit"}
    tele = next(d for d in x1.devices if d.harmony_name.startswith("T"))
    assert tele.name == "Tele du Salon avec un nom beau"
    names = {c.harmony_name: c.name for c in tele.commands if c.outcome == "imported" and c.name != c.harmony_name}
    assert names["MUTE"] == "MUTE 2" and names["Netflix"] == "Netflix 2"
    assert names["Lautstärke +"] == "Lautstarke"
    x2 = build_harmony_import(backup, hub_version="X2")
    tele_x2 = next(d for d in x2.devices if d.harmony_name.startswith("T"))
    assert tele_x2.name == "Télé du Salon avec un nom beau"
    assert all(c.name == c.harmony_name for c in tele_x2.commands if c.harmony_name in ("Lautstärke +", "音量+"))
    _report, matrix = _device(x2, "Matrix Switch")
    assert len(matrix["input_record"]["entries"]) == 40


def test_duplicate_device_names_get_a_number():
    result = build_harmony_import(_backup("edge-malformed"), hub_version="X1S")
    assert [d.name for d in result.devices if d.harmony_name == "TV"] == ["TV", "TV 2"]


def _synthetic(steps):
    raw = "F9470 P157C S157C"
    commands = tuple(HarmonyCommand(name, "ir:raw", raw=raw, code=parse_raw(raw)) for name in ("A", "B"))
    device = HarmonyDevice(harmony_id=1, name="Synthetic", manufacturer="", model="", display_type="", transport=1,
                           outcome="ir", commands=commands,
                           power=HarmonyPower("discrete", on=steps, off=(PowerStep(command="B"),)))
    return build_harmony_import(HarmonyBackup(source="t", files=(), devices=(device,)), hub_version="X1S")


def test_waits_merge_round_up_cap_and_never_lead():
    result = _synthetic((PowerStep(delay_ms=700), PowerStep(command="A"), PowerStep(delay_ms=600),
                         PowerStep(delay_ms=200), PowerStep(command="B"), PowerStep(delay_ms=200_000)))
    report, payload = _device(result, "Synthetic")
    assert _macro(payload, 0xC6) == [{"command_id": 1, "duration": 0, "delay": 0xFF},
                                     {"command_id": 0xFF, "duration": 0xFF, "delay": 3},
                                     {"command_id": 2, "duration": 0, "delay": 0xFF},
                                     {"command_id": 0xFF, "duration": 0xFF, "delay": 0xFF}]
    assert any("before the first press" in n for n in report.notes)
    assert any("shortened" in n for n in report.notes)


@pytest.mark.parametrize(("text", "model", "fitted"), [
    ("Blu-ray", "X1", "Blu ray"),
    ("Blu-ray", "X1S", "Blu-ray"),
    ("  Ambient   Mode ", "X2", "Ambient Mode"),
    ("Télé", "X1", "Tele"),
    ("音量+", "X1", ""),
    ("TV \U0001F4FA", "X2", "TV"),
    ("x" * 40, "X1S", "x" * 30),
])
def test_fit_name(text, model, fitted):
    assert fit_name(text, model) == fitted


@pytest.mark.parametrize("container", sorted(p.name for p in (CORPUS / "containers").iterdir()
                                             if p.name != "malicious-traversal.tar"))
def test_no_canary_reaches_the_bundle_or_the_account(container):
    backup = read_harmony_backup((CORPUS / "containers" / container).read_bytes(), filename=container)
    for model in MODELS:
        result = build_harmony_import(backup, hub_version=model)
        text = json.dumps(result.bundle) + json.dumps(result.to_dict()) + format_import(result)
        for canary in EXPECTED["canaries"]:
            assert canary not in text, canary


def test_cli_convert_writes_a_bundle(tmp_path, capsys):
    out = tmp_path / "bundle.json"
    source = CORPUS / "containers" / "harmony-ng-stock-backup.tar.gz"
    assert harmony_main(["convert", str(source), "--hub", "x1", "--out", str(out)]) == 0
    bundle = json.loads(out.read_text(encoding="utf-8"))
    assert bundle["kind"] == "hub_bundle" and bundle["hub"] == {"version": "X1"} and len(bundle["devices"]) == 10
    printed = capsys.readouterr().out
    assert "Harmony import for an X1 hub" in printed and "Included in restore (10)" in printed
    assert "No commands will be restored for this device." in printed
    assert harmony_main(["convert", str(source), "--hub", "X2", "--json"]) == 0
    assert json.loads(capsys.readouterr().out)["summary"]["devices_imported"] == 10
