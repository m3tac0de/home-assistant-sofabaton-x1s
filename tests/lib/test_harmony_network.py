"""Harmony network devices (lib/harmony_network.py and the import's needs), phase H4.

* Roku commands follow the key in the keycode; Hue records match the app-written
  shape byte for byte; Sonos actions become their UPnP SOAP calls.
* A network device waits for its answers (an address, a Hue key) and then joins
  the bundle with its head IP; the key never comes from the backup.
* The host helpers (SSDP search, Hue pairing) and the CLI's --answers,
  --discover and --pair-hue work against stand-ins for the network.
"""

from __future__ import annotations

import io
import json
import socket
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

from custom_components.sofabaton_x1s.lib import harmony_network  # noqa: E402
from custom_components.sofabaton_x1s.lib.blob_decoders import try_decode_blob  # noqa: E402
from custom_components.sofabaton_x1s.lib.harmony_backup import read_harmony_backup, read_harmony_files  # noqa: E402
from custom_components.sofabaton_x1s.lib.harmony_import import build_harmony_import, format_import  # noqa: E402
from custom_components.sofabaton_x1s.lib.harmony_network import (  # noqa: E402
    HuePairingError,
    SsdpDevice,
    hue_bridge_host,
    match_usn,
    pair_hue,
    rincon_id,
    sonos_commands,
    ssdp_search,
)
from custom_components.sofabaton_x1s.lib.harmony_report import harmony_main  # noqa: E402

CORPUS = ROOT / "tests" / "fixtures" / "harmony"
EXPECTED = json.loads((CORPUS / "expected.json").read_text(encoding="utf-8"))
HOUSEHOLD = next(d for d in EXPECTED["scenarios"]["household"]["devices"])
KEY = "pairedKey0123456789"


def _household():
    return read_harmony_files({p.name: p.read_bytes() for p in (CORPUS / "household" / "resources").iterdir()},
                              source="household")


def _answered(model: str = "X1S"):
    backup = _household()
    needs = build_harmony_import(backup, hub_version=model).needs
    answers = {n.id: {"ip": "192.0.2.31"} if n.device_class == "wifi_roku" else
               {"ip": "192.0.2.32"} if n.device_class == "wifi_sonos" else {"app_key": KEY} for n in needs}
    return build_harmony_import(backup, hub_version=model, answers=answers)


def _payload(result, name: str):
    report = next(d for d in result.devices if d.harmony_name == name)
    return report, next(p for p in result.bundle["devices"] if p["device"]["device_id"] == report.source_device_id)


def _fields(row) -> dict:
    decoded = try_decode_blob(row["restore_data"]["decoded"]["class"], row["restore_data"]["data_hex"])
    assert decoded is not None
    return decoded["fields"]


# --------------------------------------------------------------------------
# Commands
# --------------------------------------------------------------------------


def test_roku_follows_the_key_not_the_name():
    roku = next(d for d in EXPECTED["scenarios"]["household"]["devices"] if d["name"] == "Roku Express")
    want = {c["name"]: c["ecp_path"] for c in roku["commands"]}
    _report, payload = _payload(_answered(), "Roku Express")
    got = {row["name"]: _fields(row)["path"] for row in payload["commands"]}
    assert got == want
    assert got["OK"] == "keypress/Select" and got["Exit"] == "keypress/Home" and got["Pause"] == "keypress/Play"


def test_hue_records_match_the_app_written_shape():
    _report, payload = _payload(_answered(), "Philips Hue")
    rows = {row["name"]: _fields(row) for row in payload["commands"]}
    # The app's own record (tests/test_wifi_hue_backup_roundtrip.py) holds exactly this block.
    assert rows["All On"] == {"path": f"api/{KEY}/groups/0/action", "body_block": 'Content-Length:16\n\n{\n"on": true\n}'}
    assert rows["All Off"]["body_block"] == 'Content-Length:17\n\n{\n"on": false\n}'
    assert rows["Living room: Relax"] == {"path": f"api/{KEY}/groups/0/action",
                                          "body_block": 'Content-Length:32\n\n{\n"scene": "MockSceneRelax1"\n}'}
    assert rows["Kitchen Strip Dimmer"]["path"] == f"api/{KEY}/lights/7/state"
    assert rows["Kitchen Strip Dimmer"]["body_block"].endswith('{\n"bri_inc": -25\n}')
    hue = EXPECTED["scenarios"]["household"]["hue"]
    assert len(rows) == 2 + len(hue["scenes"]) + 4 * len(hue["lights"])


def test_sonos_actions_become_soap():
    built, reason = sonos_commands("Play", "Play", usn="uuid:RINCON_ABC123")
    assert reason is None and len(built) == 1
    fields = built[0][1].fields
    assert fields["path"] == "MediaRenderer/AVTransport/Control"
    head, _, body = fields["body_block"].partition("\n\n")
    assert 'SOAPACTION:"urn:schemas-upnp-org:service:AVTransport:1#Play"' in head.split("\n")
    assert f"Content-Length:{len(body)}" in head.split("\n")
    assert "<u:Play " in body and "<Speed>1</Speed>" in body
    mute, _ = sonos_commands("Mute", "Mute", usn=None)
    assert [name for name, _ in mute] == ["Mute", "Mute Off"]
    assert "<DesiredMute>1</DesiredMute>" in mute[0][1].fields["body_block"]
    assert mute[0][1].fields["path"] == "MediaRenderer/RenderingControl/Control"
    line_in, _ = sonos_commands("localInput", "InputOptical", usn="uuid:RINCON_ABC123::urn:schemas-upnp-org:device:ZonePlayer:1")
    assert "x-sonos-htastream:RINCON_ABC123:spdif" in line_in[0][1].fields["body_block"]
    assert sonos_commands("localInput", "InputOptical", usn=None) == ([], "no_rincon_id")
    for action, why in (("Repeat", "needs_state"), ("Shuffle", "needs_state"), ("Crossfade", "needs_state"), ("Off", "no_off")):
        assert sonos_commands(action, action, usn=None) == ([], why)


def test_sonos_device_reports_the_split_mute():
    report, payload = _payload(_answered(), "Sonos")
    names = [row["name"] for row in payload["commands"]]
    assert "Mute" in names and "Mute Off" in names and "InputOptical" in names
    assert report.keys["MUTE"] == "Mute" and report.keys["FWD"] == "SkipForward"


# --------------------------------------------------------------------------
# Needs and answers
# --------------------------------------------------------------------------


def test_network_devices_wait_for_their_answers():
    result = build_harmony_import(_household(), hub_version="X1")
    assert {d["device"]["device_class"] for d in result.bundle["devices"]} == {"ir"}
    needs = {n.device: n for n in result.needs}
    assert needs["Roku Express"].id == "ip:uuid:roku:ecp:mock00000011"
    assert needs["Roku Express"].ssdp_target == "roku:ecp"
    assert needs["Sonos"].ssdp_target == "urn:schemas-upnp-org:device:ZonePlayer:1"
    assert needs["Philips Hue"].kind == "hue_key" and needs["Philips Hue"].ip == "192.0.2.20"
    assert "Still needed:" in format_import(result)


@pytest.mark.parametrize("model", ["X1", "X1S", "X2"])
def test_answered_devices_carry_their_head_ip(model):
    result = _answered(model)
    assert result.needs == ()
    for name, device_class, ip in (("Roku Express", "wifi_roku", "192.0.2.31"), ("Sonos", "wifi_sonos", "192.0.2.32"),
                                   ("Philips Hue", "wifi_hue", "192.0.2.20")):
        _report, payload = _payload(result, name)
        block = payload["device"]
        assert (block["device_class"], block["ip_address"], block["channel"]) == (device_class, ip, int(ip.rsplit(".", 1)[1]))


def test_a_bad_answer_keeps_the_device_waiting():
    backup = _household()
    need = build_harmony_import(backup, hub_version="X1S").needs[0]
    result = build_harmony_import(backup, hub_version="X1S", answers={need.id: {"ip": "roku.local"}})
    assert need.id in {n.id for n in result.needs}


def test_the_hue_key_comes_only_from_the_answers():
    backup = read_harmony_backup((CORPUS / "containers" / "harmony-ng-stock-backup.tar.gz").read_bytes())
    result = _answered()
    text = json.dumps(result.bundle)
    assert KEY in text
    assert KEY not in json.dumps(result.to_dict()) + format_import(result)
    for canary in EXPECTED["canaries"]:
        assert canary not in text
    assert backup.hue_bridges  # the stock tar carries the bridge too


def test_usn_and_host_helpers():
    assert rincon_id("uuid:RINCON_000E58A1B2C301400::urn:schemas-upnp-org:device:ZonePlayer:1") == "RINCON_000E58A1B2C301400"
    devices = [SsdpDevice("uuid:RINCON_X1::urn:schemas-upnp-org:device:ZonePlayer:1", "192.0.2.9")]
    assert match_usn("uuid:rincon_x1", devices) == devices[0]
    assert match_usn("uuid:RINCON_OTHER", devices) is None
    assert hue_bridge_host("http://192.0.2.20:80/") == "192.0.2.20"
    assert hue_bridge_host("http://bridge.local/") is None


# --------------------------------------------------------------------------
# Host helpers against stand-ins
# --------------------------------------------------------------------------


class _FakeSocket:
    replies: list[tuple[bytes, tuple[str, int]]] = []

    def __init__(self, *_args):
        self.sent = []
        self._replies = list(self.replies)

    def __enter__(self):
        return self

    def __exit__(self, *_exc):
        return False

    def setsockopt(self, *_args):
        pass

    def bind(self, *_args):
        pass

    def settimeout(self, _value):
        pass

    def sendto(self, data, address):
        self.sent.append((data, address))

    def recvfrom(self, _size):
        if not self._replies:
            raise socket.timeout()
        return self._replies.pop(0)


def test_ssdp_search_collects_each_device_once(monkeypatch):
    reply = (b"HTTP/1.1 200 OK\r\nST: roku:ecp\r\nUSN: uuid:roku:ecp:ABC\r\n"
             b"LOCATION: http://192.0.2.44:8060/\r\n\r\n")
    _FakeSocket.replies = [(reply, ("192.0.2.44", 1900)), (reply, ("192.0.2.44", 1900)),
                           (b"HTTP/1.1 200 OK\r\nST: roku:ecp\r\n\r\n", ("192.0.2.45", 1900))]
    monkeypatch.setattr(harmony_network.socket, "socket", _FakeSocket)
    assert ssdp_search("roku:ecp", timeout=0.2) == [SsdpDevice("uuid:roku:ecp:ABC", "192.0.2.44", "http://192.0.2.44:8060/")]


class _Response(io.BytesIO):
    def __enter__(self):
        return self

    def __exit__(self, *_exc):
        return False


@pytest.mark.parametrize(("answer", "outcome"), [
    ([{"success": {"username": "abc123"}}], "abc123"),
    ([{"error": {"type": 101, "description": "link button not pressed"}}], "link_button"),
    ([{"error": {"type": 7}}], "refused"),
    (OSError("no route"), "unreachable"),
])
def test_pair_hue(monkeypatch, answer, outcome):
    seen = {}

    def urlopen(request, timeout):
        seen["url"], seen["body"] = request.full_url, json.loads(request.data)
        if isinstance(answer, Exception):
            raise answer
        return _Response(json.dumps(answer).encode())

    monkeypatch.setattr(harmony_network.urllib.request, "urlopen", urlopen)
    if outcome == "abc123":
        assert pair_hue("192.0.2.20") == "abc123"
        assert seen == {"url": "http://192.0.2.20/api", "body": {"devicetype": "sofabaton_x#harmony_import"}}
    else:
        with pytest.raises(HuePairingError) as err:
            pair_hue("192.0.2.20")
        assert err.value.code == outcome


# --------------------------------------------------------------------------
# CLI
# --------------------------------------------------------------------------

SOURCE = CORPUS / "containers" / "harmony-ng-stock-backup.tar.gz"


def test_cli_answers_file(tmp_path, capsys):
    needs = build_harmony_import(read_harmony_backup(SOURCE.read_bytes()), hub_version="X1S").needs
    answers = tmp_path / "answers.json"
    answers.write_text(json.dumps({needs[0].id: {"ip": "192.0.2.31"}}), encoding="utf-8")
    out = tmp_path / "bundle.json"
    assert harmony_main(["convert", str(SOURCE), "--hub", "X1S", "--answers", str(answers), "--out", str(out)]) == 0
    classes = [d["device"]["device_class"] for d in json.loads(out.read_text(encoding="utf-8"))["devices"]]
    assert classes.count("wifi_roku") == 1 and "wifi_sonos" not in classes
    assert "Still needed:" in capsys.readouterr().out


def test_cli_discover_and_pair(monkeypatch, tmp_path, capsys):
    def search(target, timeout):
        if target == "roku:ecp":
            return [SsdpDevice("uuid:roku:ecp:MOCK00000011", "192.0.2.61")]
        return [SsdpDevice("uuid:RINCON_SOMEONE_ELSE", "192.0.2.99")]

    monkeypatch.setattr(harmony_network, "ssdp_search", search)
    monkeypatch.setattr(harmony_network, "pair_hue", lambda ip: KEY)
    monkeypatch.setattr("builtins.input", lambda _prompt: "")
    out = tmp_path / "bundle.json"
    assert harmony_main(["convert", str(SOURCE), "--hub", "X2", "--discover", "--pair-hue", "--out", str(out)]) == 0
    printed = capsys.readouterr().out
    assert "found Roku Express at 192.0.2.61" in printed and "did not find Sonos" in printed
    assert "paired with the Hue bridge at 192.0.2.20" in printed and KEY not in printed
    devices = {d["device"]["device_class"]: d for d in json.loads(out.read_text(encoding="utf-8"))["devices"]}
    assert devices["wifi_roku"]["device"]["ip_address"] == "192.0.2.61"
    assert "wifi_hue" in devices and "wifi_sonos" not in devices


def test_cli_json_with_discovery_and_a_supplied_bridge_address(monkeypatch, tmp_path, capsys):
    assert harmony_main(["inspect", str(SOURCE)]) == 0
    assert "network identifier (USN) present in backup" in capsys.readouterr().out
    needs = build_harmony_import(read_harmony_backup(SOURCE.read_bytes()), hub_version="X1S").needs
    hue = next(n for n in needs if n.kind == "hue_key")
    answers = tmp_path / "answers.json"
    answers.write_text(json.dumps({hue.id: {"ip": "192.0.2.90"}}), encoding="utf-8")
    monkeypatch.setattr(harmony_network, "ssdp_search", lambda target, timeout: [])
    monkeypatch.setattr(harmony_network, "pair_hue", lambda ip: KEY if ip == "192.0.2.90" else pytest.fail(ip))
    monkeypatch.setattr("builtins.input", lambda _prompt: "")
    assert harmony_main(["convert", str(SOURCE), "--hub", "X1S", "--json", "--answers", str(answers),
                         "--discover", "--pair-hue"]) == 0
    captured = capsys.readouterr()
    assert "paired with the Hue bridge at 192.0.2.90" in captured.err
    assert KEY not in captured.out + captured.err
    assert hue.id not in {n["id"] for n in json.loads(captured.out)["needs"]}
