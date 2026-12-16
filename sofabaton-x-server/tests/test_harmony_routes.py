"""Harmony import routes (plan H5c): upload into a session, convert for the hub's model,
discover and pair on the session; pairing needs write access, the rest is free."""

from __future__ import annotations

import json
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

import sofabaton.harmony_network as network
from sofabaton_server import API_PREFIX
from sofabaton_server.app import create_app
from sofabaton_server.config import Settings
from sofabaton_server.manager import HubManager

from fakes import Factory, no_network_discovery

API = API_PREFIX
HOST = "192.168.1.50"
LAN = ("192.168.1.20", 50000)
PASSWORD = "correct horse battery"
REPO = Path(__file__).resolve().parents[2]
STOCK = REPO / "tests" / "fixtures" / "harmony" / "containers" / "harmony-ng-stock-backup.tar.gz"
CANARIES = json.loads((REPO / "tests" / "fixtures" / "harmony" / "expected.json").read_text(encoding="utf-8"))["canaries"]


def _rig(tmp_path: Path):
    factory = Factory()
    settings = Settings(data_dir=tmp_path)
    manager = HubManager(settings, proxy_factory=factory)
    client = TestClient(create_app(settings, manager=manager, discovery=no_network_discovery(settings, manager)), client=LAN)
    return client, factory


def _upload(client: TestClient) -> str:
    r = client.post(f"{API}/harmony/upload", params={"filename": "stock.tar.gz"}, content=STOCK.read_bytes(),
                    headers={"Content-Type": "application/octet-stream"})
    assert r.status_code == 200, r.text
    assert r.json()["devices"] == 14 and r.json()["filename"] == "stock.tar.gz"
    return r.json()["session_id"]


def _convert(client: TestClient, session_id: str, answers=None):
    return client.post(f"{API}/hubs/{HOST}/harmony/convert", json={"session_id": session_id, "answers": answers or {}})


def test_upload_convert_and_follow_the_hub_model(tmp_path: Path) -> None:
    client, factory = _rig(tmp_path)
    with client:
        client.post(f"{API}/hubs", json={"host": HOST})
        session_id = _upload(client)
        r = _convert(client, session_id)
        assert r.status_code == 200, r.text
        body = r.json()
        assert body["hub_version"] == "X1S" and body["bundle"]["kind"] == "hub_bundle"
        assert [o["family"] for o in body["account"]["offers"]] == ["denon_marantz"]
        assert {n["kind"] for n in body["account"]["needs"]} == {"device_ip", "hue_key"}
        for canary in CANARIES:
            assert canary not in r.text
        receiver = body["account"]["offers"][0]["id"]
        assert _convert(client, session_id, {receiver: {"ip": "192.0.2.1", "port": 65536}}).status_code == 422
        assert _convert(client, session_id, {receiver: {"ip": "192.0.2.300"}}).status_code == 422
        assert _convert(client, session_id, {receiver: {"ip": "192.0.2.1", "port": None}}).status_code == 200
        converted = _convert(client, session_id, {receiver: {"ip": "192.0.2.1", "port": 8080}}).json()
        row = next(d for d in converted["account"]["devices"] if d.get("offer"))
        assert row["offer"]["has_ir"] and row["ip"] == "192.0.2.1" and row["port"] == 8080
        factory.latest(HOST).model = "X1"
        assert _convert(client, session_id).json()["account"]["offers"] == []


def test_a_bad_upload_and_an_unknown_session_are_problems(tmp_path: Path) -> None:
    client, _factory = _rig(tmp_path)
    with client:
        client.post(f"{API}/hubs", json={"host": HOST})
        r = client.post(f"{API}/harmony/upload", content=b"not a backup")
        assert r.status_code == 422 and r.json()["type"] == "harmony_unrecognized_format"
        r = _convert(client, "gone")
        assert r.status_code == 404 and r.json()["type"] == "harmony_session_expired"


def test_discover_and_pair_on_the_session(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    client, _factory = _rig(tmp_path)
    with client:
        client.post(f"{API}/hubs", json={"host": HOST})
        session_id = _upload(client)
        account = _convert(client, session_id).json()["account"]
        roku = next(n for n in account["needs"] if n["device_class"] == "wifi_roku")
        hue = next(n for n in account["needs"] if n["kind"] == "hue_key")
        monkeypatch.setattr(network, "ssdp_search", lambda target, timeout: [
            network.SsdpDevice("uuid:roku:ecp:MOCK00000011", "192.168.1.61", server="Roku/9")])
        r = client.post(f"{API}/harmony/discover", json={"session_id": session_id, "target_id": roku["id"]})
        assert r.json() == {"target_id": roku["id"], "match": "192.168.1.61",
                            "candidates": [{"ip": "192.168.1.61", "server": "Roku/9"}]}

        def refuse(ip):
            raise network.HuePairingError("link_button", "press the link button")

        monkeypatch.setattr(network, "pair_hue", refuse)
        r = client.post(f"{API}/harmony/pair-hue", json={"session_id": session_id, "need_id": hue["id"]})
        assert r.status_code == 409 and r.json()["type"] == "hue_link_button"
        monkeypatch.setattr(network, "pair_hue", lambda ip: "secretKey42")
        r = client.post(f"{API}/harmony/pair-hue", json={"session_id": session_id, "need_id": hue["id"]})
        assert r.status_code == 200 and r.json() == {"need_id": hue["id"], "paired": True, "ip": "192.0.2.20"}
        body = _convert(client, session_id, {roku["id"]: {"ip": "192.168.1.61"}}).json()
        assert "secretKey42" in json.dumps(body["bundle"]) and "secretKey42" not in json.dumps(body["account"])
        assert "secretKey42" not in json.dumps(body["report"])
        assert "192.168.1.61" not in json.dumps(body["report"])
        classes = [d["device"]["device_class"] for d in body["bundle"]["devices"]]
        assert "wifi_roku" in classes and "wifi_hue" in classes


def test_forget_drops_the_session(tmp_path: Path) -> None:
    client, _factory = _rig(tmp_path)
    with client:
        client.post(f"{API}/hubs", json={"host": HOST})
        session_id = _upload(client)
        assert client.delete(f"{API}/harmony/sessions/{session_id}").status_code == 204
        assert _convert(client, session_id).status_code == 404


def test_only_pairing_needs_write_access(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    client, _factory = _rig(tmp_path)
    with client:
        client.post(f"{API}/hubs", json={"host": HOST})
        assert client.post(f"{API}/auth/setup", json={"username": "admin", "password": PASSWORD}).status_code == 200
        token = client.post(f"{API}/auth/tokens", json={"name": "test"}).json()["token"]
        client.cookies.clear()  # drop the panel session: only free routes or the token remain
        session_id = _upload(client)
        account = _convert(client, session_id).json()["account"]
        hue = next(n for n in account["needs"] if n["kind"] == "hue_key")
        monkeypatch.setattr(network, "pair_hue", lambda ip: "secretKey42")
        r = client.post(f"{API}/harmony/pair-hue", json={"session_id": session_id, "need_id": hue["id"]})
        assert r.status_code == 401
        r = client.post(f"{API}/harmony/pair-hue", json={"session_id": session_id, "need_id": hue["id"]},
                        headers={"Authorization": f"Bearer {token}"})
        assert r.status_code == 200
        assert client.delete(f"{API}/harmony/sessions/{session_id}").status_code == 204
