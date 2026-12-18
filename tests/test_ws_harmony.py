"""The Harmony import's HA backend (ws_harmony.py), plan H5a: the upload view keeps
only the parsed model in a short-lived session, and the WebSocket commands convert
it and look up its Roku and Sonos devices by USN."""

from __future__ import annotations

import asyncio
import importlib
import json
from pathlib import Path
from types import SimpleNamespace

import pytest

ws_harmony = importlib.import_module("custom_components.sofabaton_x1s.ws_harmony")
runtime_module = importlib.import_module("custom_components.sofabaton_x1s.runtime")
network = importlib.import_module("custom_components.sofabaton_x1s.lib.harmony_network")
session_module = importlib.import_module("custom_components.sofabaton_x1s.lib.harmony_session")

ROOT = Path(__file__).resolve().parents[1]
STOCK = ROOT / "tests" / "fixtures" / "harmony" / "containers" / "harmony-ng-stock-backup.tar.gz"
CANARIES = json.loads((ROOT / "tests" / "fixtures" / "harmony" / "expected.json").read_text(encoding="utf-8"))["canaries"]


class _Conn:
    def __init__(self):
        self.result = None
        self.error = None

    def send_result(self, msg_id, payload=None):
        self.result = (msg_id, payload)

    def send_error(self, msg_id, code, message):
        self.error = (msg_id, code, message)


class _Hass:
    def __init__(self):
        self.data = {}

    async def async_add_executor_job(self, func, *args):
        return func(*args)


class _Request:
    def __init__(self, body: bytes, filename: str):
        self._body = body
        self.query = {"filename": filename}

    async def read(self):
        return self._body


def _run(coro):
    loop = asyncio.new_event_loop()
    try:
        return loop.run_until_complete(coro)
    finally:
        loop.close()


@pytest.fixture
def hass(monkeypatch):
    hass = _Hass()

    async def resolve(_hass, data):
        return SimpleNamespace(entry_id=data["entry_id"], version={"x1": "X1", "x1s": "X1S", "x2": "X2"}.get(data["entry_id"]))

    monkeypatch.setattr(runtime_module, "_async_resolve_hub_from_data", resolve)
    return hass


def _has_session(hass, session_id) -> bool:
    try:
        ws_harmony.sessions(hass).get(session_id)
    except session_module.HarmonySessionError:
        return False
    return True


def _upload(hass, body: bytes, filename: str = "stock.tar.gz"):
    response = _run(ws_harmony.SofabatonHarmonyUploadView(hass).post(_Request(body, filename)))
    return response.status, json.loads(response.text)


def _ws(handler, hass, **msg):
    conn = _Conn()
    _run(handler(hass, conn, {"id": 7, **msg}))
    return conn


def _convert(hass, session_id, entry_id="x1s", answers=None):
    conn = _ws(ws_harmony._ws_harmony_convert, hass, session_id=session_id, entry_id=entry_id, answers=answers or {})
    assert conn.error is None, conn.error
    return conn.result[1]


def test_upload_keeps_only_the_model(hass):
    status, body = _upload(hass, STOCK.read_bytes())
    assert status == 200 and body["devices"] == 14 and body["filename"] == "stock.tar.gz"
    session = ws_harmony.sessions(hass).get(body["session_id"])
    assert not any(isinstance(v, (bytes, bytearray)) for v in vars(session).values())


def test_upload_refuses_what_is_no_backup(hass):
    status, body = _upload(hass, b"not a backup", "notes.txt")
    assert status == 400 and body["code"]


def test_invalid_address_reports_the_setup_id(hass):
    session_id = _upload(hass, STOCK.read_bytes())[1]["session_id"]
    need_id = _convert(hass, session_id)["account"]["needs"][0]["id"]
    conn = _ws(ws_harmony._ws_harmony_convert, hass, session_id=session_id, entry_id="x1s",
               answers={need_id: {"ip": "192.0.2.999"}})
    assert conn.error[1] == "invalid"
    assert need_id in conn.error[2] and "IPv4" in conn.error[2]


def test_convert_returns_bundle_account_needs_and_report(hass):
    session_id = _upload(hass, STOCK.read_bytes())[1]["session_id"]
    result = _convert(hass, session_id)
    assert result["hub_version"] == "X1S" and result["bundle"]["kind"] == "hub_bundle"
    account = result["account"]
    assert {n["device"] for n in account["needs"]} == {"Roku Express", "Sonos"}
    assert set(result) == {"filename", "hub_version", "bundle", "account", "report"}
    assert result["report"]["devices"] == 14
    text = json.dumps(result)
    for canary in CANARIES:
        assert canary not in text
    # The model follows the hub.
    assert _convert(hass, session_id, entry_id="x1")["hub_version"] == "X1"


def test_convert_needs_a_live_session_and_a_known_hub(hass):
    assert _ws(ws_harmony._ws_harmony_convert, hass, session_id="gone", entry_id="x1s", answers={}).error[1] == "expired"
    session_id = _upload(hass, STOCK.read_bytes())[1]["session_id"]
    assert _ws(ws_harmony._ws_harmony_convert, hass, session_id=session_id, entry_id="unknown", answers={}).error[1] == "not_found"


def test_sessions_expire_and_stay_few(hass):
    first = _upload(hass, STOCK.read_bytes())[1]["session_id"]
    for _ in range(session_module.MAX_SESSIONS):
        _upload(hass, STOCK.read_bytes())
    assert not _has_session(hass, first)
    newest = _upload(hass, STOCK.read_bytes())[1]["session_id"]
    store = ws_harmony.sessions(hass)
    real = store._clock
    store._clock = lambda: real() + session_module.SESSION_TTL_S + 1
    assert not _has_session(hass, newest)


def test_discover_matches_the_backup_unit(hass, monkeypatch):
    session_id = _upload(hass, STOCK.read_bytes())[1]["session_id"]
    account = _convert(hass, session_id)["account"]
    roku = next(n for n in account["needs"] if n["device_class"] == "wifi_roku")
    monkeypatch.setattr(network, "ssdp_search", lambda target, timeout: [
        network.SsdpDevice("uuid:roku:ecp:MOCK00000011", "192.0.2.61"),
        network.SsdpDevice("uuid:roku:ecp:OTHER", "192.0.2.62")])
    conn = _ws(ws_harmony._ws_harmony_discover, hass, session_id=session_id, target_id=roku["id"])
    assert conn.result[1] == {"target_id": roku["id"], "match": "192.0.2.61"}
    monkeypatch.setattr(network, "ssdp_search", lambda target, timeout: [network.SsdpDevice("uuid:roku:ecp:OTHER", "192.0.2.62")])
    conn = _ws(ws_harmony._ws_harmony_discover, hass, session_id=session_id, target_id=roku["id"])
    assert conn.result[1] == {"target_id": roku["id"], "match": None}
    assert _ws(ws_harmony._ws_harmony_discover, hass, session_id=session_id, target_id="nope").error[1] == "not_found"


def test_answers_join_network_devices(hass):
    session_id = _upload(hass, STOCK.read_bytes())[1]["session_id"]
    account = _convert(hass, session_id)["account"]
    roku = next(n for n in account["needs"] if n["device_class"] == "wifi_roku")
    result = _convert(hass, session_id, answers={roku["id"]: {"ip": "192.0.2.61"}})
    classes = [d["device"]["device_class"] for d in result["bundle"]["devices"]]
    assert "wifi_roku" in classes and roku["id"] not in {n["id"] for n in result["account"]["needs"]}


def test_forget_drops_the_session(hass):
    session_id = _upload(hass, STOCK.read_bytes())[1]["session_id"]
    assert _ws(ws_harmony._ws_harmony_forget, hass, session_id=session_id).result[1] == {"forgotten": True}
    assert not _has_session(hass, session_id)
