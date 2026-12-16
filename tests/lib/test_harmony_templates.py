"""HTTP templates for the Harmony import (lib/harmony_templates.py), phase H4b.

* A template is offered for a receiver of its maker on X1S and X2 (never on the
  X1, which has no HTTP class), and only when enough commands match.
* An answered offer turns the device into a Wifi device: each matched command
  as its protocol's GET request, discrete power from the template, the input
  list and keys as before; the restore preflight and validator accept it.
* The template data itself builds valid hub records.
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

from custom_components.sofabaton_x1s.lib import harmony_network, x1_proxy  # noqa: E402
from custom_components.sofabaton_x1s.lib.blob_decoders import try_decode_blob  # noqa: E402
from custom_components.sofabaton_x1s.lib.bundle_validation import validate_hub_bundle_for_model  # noqa: E402
from custom_components.sofabaton_x1s.lib.harmony_backup import (  # noqa: E402
    HarmonyBackup,
    HarmonyCommand,
    HarmonyDevice,
    HarmonyInput,
    HarmonyPower,
    PowerStep,
    parse_raw,
    read_harmony_files,
)
from custom_components.sofabaton_x1s.lib.harmony_import import build_harmony_import, format_import  # noqa: E402
from custom_components.sofabaton_x1s.lib.harmony_network import SsdpDevice  # noqa: E402
from custom_components.sofabaton_x1s.lib.harmony_report import harmony_main  # noqa: E402
from custom_components.sofabaton_x1s.lib.harmony_templates import TEMPLATES, template_for  # noqa: E402
from custom_components.sofabaton_x1s.lib.payloads import NetworkCommand  # noqa: E402

CORPUS = ROOT / "tests" / "fixtures" / "harmony"
RAW = "F9470 P157C S157C"


def _household():
    return read_harmony_files({p.name: p.read_bytes() for p in (CORPUS / "household" / "resources").iterdir()},
                              source="household")


def _requests(payload) -> dict[str, tuple[str, int, str, str]]:
    out = {}
    for row in payload["commands"]:
        fields = try_decode_blob("wifi_ip", row["restore_data"]["data_hex"])["fields"]
        out[row["name"]] = (fields["host"], fields["port"], fields["method"], fields["path"])
    return out


def _device_payload(result, name: str):
    report = next(d for d in result.devices if d.harmony_name == name)
    return report, next(p for p in result.bundle["devices"] if p["device"]["device_id"] == report.source_device_id)


def _synthetic(name, manufacturer, model, display_type, commands, *, outcome="ir", power=None, inputs=()):
    rows = tuple(HarmonyCommand(n, "ir:raw" if outcome == "ir" else "drop:unsupported_transport", type_id=n,
                                raw=RAW, code=parse_raw(RAW)) for n in commands)
    device = HarmonyDevice(harmony_id=900, name=name, manufacturer=manufacturer, model=model, display_type=display_type,
                           transport=1 if outcome == "ir" else 64, outcome=outcome, commands=rows,
                           power=power or HarmonyPower("toggle", toggle=(PowerStep(command="PowerToggle"),)),
                           inputs=inputs)
    return HarmonyBackup(source="t", files=(), devices=(device,))


def test_offers_follow_maker_type_and_hub_model():
    backup = _household()
    assert build_harmony_import(backup, hub_version="X1").offers == ()
    for model in ("X1S", "X2"):
        offers = build_harmony_import(backup, hub_version=model).offers
        assert [(o.device, o.family, o.matched, o.total) for o in offers] == [("AV Receiver", "denon_marantz", 9, 9)]
    # The Yamaha sound bar is no MusicCast receiver.
    soundbar = next(d for d in backup.devices if d.name == "Soundbar")
    assert template_for(soundbar) is None


@pytest.mark.parametrize("model", ["X1S", "X2"])
def test_an_answered_offer_becomes_a_wifi_device(model):
    backup = _household()
    offer = build_harmony_import(backup, hub_version=model).offers[0]
    result = build_harmony_import(backup, hub_version=model, answers={offer.id: {"ip": "192.0.2.40"}})
    assert result.offers == ()
    report, payload = _device_payload(result, "AV Receiver")
    assert payload["device"]["device_class"] == "wifi_ip" and "ip_address" not in payload["device"]
    requests = _requests(payload)
    base = "/goform/formiPhoneAppDirect.xml?"
    assert requests["PowerOn"] == ("192.0.2.40", 80, "GET", base + "PWON")
    assert requests["Mute"][3] == base + "MUON" and requests["Mute Off"][3] == base + "MUOFF"
    assert requests["InputCbl"][3] == base + "SISAT%2FCBL"
    ids = {row["name"]: row["command_id"] for row in payload["commands"]}
    assert payload["macros"] == [
        {"button_id": 0xC6, "name": "POWER_ON", "steps": [{"command_id": ids["PowerOn"], "duration": 0, "delay": 0xFF},
                                                          {"command_id": 0xFF, "duration": 0xFF, "delay": 8}]},
        {"button_id": 0xC7, "name": "POWER_OFF", "steps": [{"command_id": ids["PowerOff"], "duration": 0, "delay": 0xFF}]},
    ]
    assert [e["name"] for e in payload["input_record"]["entries"]] == ["Game", "Media Player", "TV Audio", "Cable"]
    assert report.keys["VOL_UP"] == "VolumeUp"
    assert any("Denon / Marantz" in n for n in report.notes)
    bundle = json.loads(json.dumps(result.bundle))
    engine = x1_proxy.X1Proxy("127.0.0.1", hub_version=model, proxy_enabled=False)
    assert engine.preflight_restore_bundle(bundle)["devices"] == len(bundle["devices"])
    assert validate_hub_bundle_for_model(bundle, hub_version=model) == model


def test_the_answer_may_name_the_port():
    backup = _household()
    offer = build_harmony_import(backup, hub_version="X1S").offers[0]
    result = build_harmony_import(backup, hub_version="X1S", answers={offer.id: {"ip": "192.0.2.40", "port": 8080}})
    assert {r[1] for r in _requests(_device_payload(result, "AV Receiver")[1]).values()} == {8080}


def test_a_toggle_only_receiver_gets_discrete_power_from_the_template():
    backup = _synthetic("Denon Amp", "Denon", "AVR-2113", "AV Receiver",
                        ["PowerToggle", "VolumeUp", "VolumeDown", "InputTuner", "InputFm", "Sleep"],
                        power=HarmonyPower("toggle", toggle=(PowerStep(command="PowerToggle"),), power_on_delay_ms=1000))
    offer = build_harmony_import(backup, hub_version="X2").offers[0]
    result = build_harmony_import(backup, hub_version="X2", answers={offer.id: {"ip": "192.0.2.41"}})
    report, payload = _device_payload(result, "Denon Amp")
    requests = _requests(payload)
    assert "PowerToggle" not in requests and "Sleep" not in requests
    assert {"PowerOn", "PowerOff"} <= set(requests)
    # InputFm shares InputTuner's request rather than storing it twice.
    assert sum(1 for r in requests.values() if r[3].endswith("SITUNER")) == 1
    outcomes = {c.harmony_name: c.outcome for c in report.commands}
    assert outcomes["PowerToggle"] == outcomes["Sleep"] == "skip:not_in_template" and outcomes["InputFm"] == "imported"
    assert report.power == {"style": "discrete", "imported": True, "from": "template"}
    assert payload["macros"][0]["steps"][-1] == {"command_id": 0xFF, "duration": 0xFF, "delay": 2}
    assert any("added PowerOn" in n for n in report.notes)


def test_yamaha_musiccast_receiver():
    backup = _synthetic("Yamaha AVR", "Yamaha", "RX-V685", "AV Receiver",
                        ["PowerOn", "PowerOff", "VolumeUp", "VolumeDown", "Mute", "InputHdmi1", "InputTuner"],
                        power=HarmonyPower("discrete", on=(PowerStep(command="PowerOn"),), off=(PowerStep(command="PowerOff"),)),
                        inputs=(HarmonyInput("HDMI 1", "direct", "InputHdmi1"),))
    offer = build_harmony_import(backup, hub_version="X1S").offers[0]
    assert offer.family == "yamaha_musiccast" and "2016" in offer.note
    result = build_harmony_import(backup, hub_version="X1S", answers={offer.id: {"ip": "192.0.2.42"}})
    _report, payload = _device_payload(result, "Yamaha AVR")
    requests = _requests(payload)
    assert requests["PowerOff"][3] == "/YamahaExtendedControl/v1/main/setPower?power=standby"
    assert requests["Mute Off"][3] == "/YamahaExtendedControl/v1/main/setMute?enable=false"
    assert requests["InputHdmi1"][3] == "/YamahaExtendedControl/v1/main/setInput?input=hdmi1"
    hdmi1 = next(row["command_id"] for row in payload["commands"] if row["name"] == "InputHdmi1")
    assert payload["input_record"]["entries"] == [{"command_id": hdmi1, "name": "HDMI 1"}]


def test_an_ip_only_harmony_device_is_offered_and_importable():
    backup = _synthetic("Network AVR", "Marantz", "SR6015", "AV Receiver",
                        ["PowerOn", "PowerOff", "VolumeUp", "VolumeDown"], outcome="skip:unsupported_transport")
    plain = build_harmony_import(backup, hub_version="X2")
    assert [d.outcome for d in plain.devices] == ["needs"] and len(plain.offers) == 1
    assert plain.devices[0].offer and not plain.devices[0].offer.has_ir
    assert plain.summary()["devices_skipped"] == 0
    result = build_harmony_import(backup, hub_version="X2", answers={plain.offers[0].id: {"ip": "192.0.2.43"}})
    assert [d.outcome for d in result.devices] == ["imported"]
    assert "Network control available" in format_import(plain)


def test_a_device_with_too_few_matches_is_not_offered():
    backup = _synthetic("Denon Tuner", "Denon", "TU-1500", "AV Receiver", ["VolumeUp", "Foo", "Bar"])
    assert build_harmony_import(backup, hub_version="X2").offers == ()


@pytest.mark.parametrize("family", sorted(TEMPLATES))
def test_template_data_builds_valid_records(family):
    template = TEMPLATES[family]
    seen: set[str] = set()
    for command in template.commands:
        keys = {"".join(c for c in n.casefold() if c.isalnum()) for n in command.names}
        assert not keys & seen, f"{family}: a name stands for two commands"
        seen |= keys
        for path in (command.path, *(p for _label, p in command.also)):
            NetworkCommand.http(host="192.0.2.1", port=template.port, method="GET", path=path)
    assert template.command(template.power_on) and template.command(template.power_off)


def test_cli_lists_candidates_for_offers(monkeypatch, capsys):
    monkeypatch.setattr(harmony_network, "ssdp_search",
                        lambda target, timeout: [SsdpDevice("uuid:x", "192.0.2.70", server="Denon AVR")])
    source = CORPUS / "containers" / "harmony-ng-stock-backup.tar.gz"
    assert harmony_main(["convert", str(source), "--hub", "X1S", "--discover"]) == 0
    printed = capsys.readouterr().out
    assert "AV Receiver can use Denon / Marantz receiver (HTTP)" in printed and "192.0.2.70 (Denon AVR)" in printed


@pytest.mark.parametrize("port", [0, -1, 65536, 1.5, True, "auto", ""])
def test_invalid_receiver_port_cannot_silently_select_a_default(port):
    backup = _synthetic("Network AVR", "Marantz", "SR6015", "AV Receiver",
                        ["PowerOn", "PowerOff", "VolumeUp", "VolumeDown"])
    offer = build_harmony_import(backup, hub_version="X2").offers[0]
    with pytest.raises(ValueError, match="port"):
        build_harmony_import(backup, hub_version="X2", answers={offer.id: {"ip": "192.0.2.43", "port": port}})


def _receiver_answer(answer):
    backup = _synthetic("Network AVR", "Marantz", "SR6015", "AV Receiver",
                        ["PowerOn", "PowerOff", "VolumeUp", "VolumeDown"])
    offer = build_harmony_import(backup, hub_version="X2").offers[0]
    return offer, build_harmony_import(backup, hub_version="X2", answers={offer.id: answer})


def test_a_null_receiver_port_means_the_template_port():
    offer, result = _receiver_answer({"ip": "192.0.2.43", "port": None})
    assert result.devices[0].outcome == "imported" and result.devices[0].port == offer.port == 80


@pytest.mark.parametrize("ip", ["192.0.2.300", "receiver.local", "192.168.01.2", 42])
def test_an_unusable_receiver_address_is_refused_like_a_bad_port(ip):
    with pytest.raises(ValueError, match="address"):
        _receiver_answer({"ip": ip})


@pytest.mark.parametrize("answer", [{}, {"ip": ""}, {"ip": "  ", "port": 8080}, {"ip": None}])
def test_a_receiver_answer_without_an_address_keeps_ir(answer):
    _offer, result = _receiver_answer(answer)
    assert result.offers and result.devices[0].ip is None and result.devices[0].offer
