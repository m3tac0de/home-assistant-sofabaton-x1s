"""Wifi Commands as Apple Home buttons (homekit_buttons.py, server HomeKit
plan H5): a Wifi Device of kind ``homekit`` is a 10-button switch on one
shared bridge, which runs while any enabled hub has one; presses from the
callback listener fire the matching button. HAP runs for real on loopback
with mDNS off."""

from __future__ import annotations

import json
import socket
import time
from pathlib import Path

from fastapi.testclient import TestClient

from sofabaton_server import API_PREFIX
from sofabaton_server.access import WRITE, operation_classes
from sofabaton_server.app import create_app
from sofabaton_server.callbacks import CallbackService
from sofabaton_server.config import Settings
from sofabaton_server.homekit import HomeKitService, HomeKitStore, setup_uri
from sofabaton_server.homekit_buttons import BRIDGE_ID, LONG_PRESS, SINGLE_PRESS
from sofabaton_server.manager import HubManager

from fakes import Factory, no_network_discovery

HUBS = f"{API_PREFIX}/hubs"
BRIDGE = f"{API_PREFIX}/server/homekit"
LOOPBACK = "127.0.0.1"
MAC = "E2:6A:44:86:1B:45"
HUB_ID = "e26a44861b45"


def _rig(tmp_path: Path):
    factory = Factory()
    settings = Settings(data_dir=tmp_path, callback_port=0, homekit_port=0)
    manager = HubManager(settings, proxy_factory=factory)
    callbacks = CallbackService(manager, settings)
    homekit = HomeKitService(manager, settings, advertise=False, rebuild_delay=0.05, callbacks=callbacks)
    app = create_app(settings, manager=manager, discovery=no_network_discovery(settings, manager),
                     callbacks=callbacks, homekit=homekit)
    return TestClient(app), factory, homekit


def _until(predicate, timeout=5.0):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        value = predicate()
        if value:
            return value
        time.sleep(0.01)
    raise AssertionError("condition not met in time")


def _hub(client, factory):
    client.post(HUBS, json={"host": LOOPBACK})
    proxy = factory.latest(LOOPBACK)
    client.portal.call(proxy.ready, MAC)
    _until(lambda: client.get(f"{HUBS}/{HUB_ID}").status_code == 200)
    return proxy


def _job(client, response):
    assert response.status_code == 202, response.text
    job_id = response.json()["job_id"]
    return _until(lambda: (lambda j: j if j["status"] in ("done", "failed") else None)(
        client.get(f"{HUBS}/{HUB_ID}/jobs/{job_id}").json()))


def _create(client, name="Lights", kind="homekit", slots=None):
    body = {"name": name, "slots": slots or [{"label": "Lights"}, {"label": "Movie"}], "kind": kind}
    job = _job(client, client.post(f"{HUBS}/{HUB_ID}/wifi-devices", json=body))
    assert job["status"] == "done", job
    return job["result"]


def _post(port: int, path: str) -> int:
    with socket.create_connection((LOOPBACK, port), timeout=3) as sock:
        sock.sendall(f"POST {path} HTTP/1.1\r\nHost: x\r\nContent-Length: 0\r\n\r\n".encode("ascii"))
        data = b""
        while chunk := sock.recv(4096):
            data += chunk
    return int(data.split(b" ", 2)[1])


def _listener_port(client) -> int:
    return client.get(f"{API_PREFIX}/server/callback-listener").json()["bound_port"]


def _bridge(client):
    return client.get(BRIDGE).json()


# -- kinds and the record ------------------------------------------------------------------


def test_the_list_offers_the_homekit_kind_and_the_record_keeps_it(tmp_path: Path) -> None:
    client, factory, _homekit = _rig(tmp_path)
    with client:
        _hub(client, factory)
        listing = client.get(f"{HUBS}/{HUB_ID}/wifi-devices").json()
        assert listing["kinds"] == ["commands", "homekit"] and listing["transports"] == ["http"]
        record = _create(client)
        assert record["kind"] == "homekit" and record["transport"] == "http"
        rows = json.loads((tmp_path / "hubs.json").read_text(encoding="utf-8"))["hubs"][0]["wifi_devices"]
        assert rows[record["key"]]["kind"] == "homekit"
        devices = client.get(f"{HUBS}/{HUB_ID}/wifi-devices").json()["devices"]
        assert [d["kind"] for d in devices] == ["homekit"]


def test_the_setup_code_is_a_write_class_read(tmp_path: Path) -> None:
    client, _factory, _homekit = _rig(tmp_path)
    classes = operation_classes(client.app.routes)
    assert classes["getHomeKitBridgeSetup"] == WRITE
    assert classes["getHomeKitBridge"] == "read" and classes["resetHomeKitBridge"] == "write"


# -- the bridge follows the devices ------------------------------------------------------------


def test_no_apple_home_device_no_bridge(tmp_path: Path) -> None:
    client, factory, homekit = _rig(tmp_path)
    with client:
        _hub(client, factory)
        _create(client, kind="commands")
        time.sleep(0.2)
        view = _bridge(client)
        assert view["wanted"] is False and view["running"] is False and view["devices"] == 0


def test_an_apple_home_device_is_a_ten_button_switch_on_the_bridge(tmp_path: Path) -> None:
    client, factory, homekit = _rig(tmp_path)
    with client:
        _hub(client, factory)
        record = _create(client)
        view = _until(lambda: (lambda v: v if v["running"] else None)(_bridge(client)))
        assert view["wanted"] and view["devices"] == 1 and view["port"] > 0 and view["paired"] is False
        accessory = homekit.bridge.accessories[(HUB_ID, record["key"])]
        assert accessory.display_name == "Lights" and len(accessory.events) == 10
        names = [svc.get_characteristic("Name").value for svc in accessory.services
                 if svc.display_name == "StatelessProgrammableSwitch"]
        assert names[:3] == ["Lights", "Movie", "Button 3"]
        assert accessory.aid == 2
        # Every switch links the ServiceLabel: that is how a controller groups them (HA's
        # HomeKit Controller makes event entities only for linked, labelled switches).
        hap = accessory.to_HAP()["services"]
        label_iid = next(s["iid"] for s in hap if s["type"] == "CC")
        switches = [s for s in hap if s["type"] == "89"]
        assert len(switches) == 10 and all(s.get("linked") == [label_iid] for s in switches)


def test_presses_fire_their_button(tmp_path: Path) -> None:
    client, factory, homekit = _rig(tmp_path)
    with client:
        _hub(client, factory)
        record = _create(client)
        _until(lambda: _bridge(client)["running"])
        accessory = homekit.bridge.accessories[(HUB_ID, record["key"])]
        # A stateless switch reads null by design (HAP), so watch what the
        # driver sends to Apple Home instead: (aid, button, value) per event.
        slot_of = {accessory.iid_manager.get_iid(char): n for n, char in enumerate(accessory.events, start=1)}
        sent: list[tuple[int, int, int]] = []
        driver = homekit.bridge.driver
        publish = driver.publish
        driver.publish = lambda data, *args, **kw: (sent.append((data["aid"], slot_of.get(data["iid"]), data["value"])),
                                                    publish(data, *args, **kw))
        port = _listener_port(client)
        device = record["device_id"]
        assert _post(port, f"/launch/{HUB_ID}/{device}/0/short") == 200
        assert _post(port, f"/launch/{HUB_ID}/{device}/1/long") == 200
        _until(lambda: len(sent) == 2)
        assert sent == [(accessory.aid, 1, SINGLE_PRESS), (accessory.aid, 2, LONG_PRESS)]
        # A press of a plain Wifi Commands device fires nothing.
        plain = _create(client, name="Plain", kind="commands")
        assert _post(port, f"/launch/{HUB_ID}/{plain['device_id']}/0/short") == 200
        time.sleep(0.2)
        assert len(sent) == 2


def test_a_rename_rebuilds_the_bridge_under_the_same_accessory_id(tmp_path: Path) -> None:
    client, factory, homekit = _rig(tmp_path)
    with client:
        _hub(client, factory)
        record = _create(client)
        _until(lambda: _bridge(client)["running"])
        old = homekit.bridge.accessories[(HUB_ID, record["key"])]
        body = {**record["spec"], "name": "Lamps", "kind": "homekit"}
        body.pop("brand", None)
        assert _job(client, client.put(f"{HUBS}/{HUB_ID}/wifi-devices/{record['key']}", json=body))["status"] == "done"
        new = _until(lambda: (lambda a: a if a is not None and a is not old else None)(
            homekit.bridge.accessories.get((HUB_ID, record["key"]))))
        assert new.display_name == "Lamps" and new.aid == old.aid
        devices = client.get(f"{HUBS}/{HUB_ID}/wifi-devices").json()["devices"]
        assert devices[0]["kind"] == "homekit"       # an update keeps the kind


def test_removing_the_last_apple_home_device_stops_the_bridge_and_keeps_its_pairing(tmp_path: Path) -> None:
    client, factory, homekit = _rig(tmp_path)
    with client:
        _hub(client, factory)
        record = _create(client)
        _until(lambda: _bridge(client)["running"])
        meta = HomeKitStore(tmp_path).load_meta(BRIDGE_ID)
        job = _job(client, client.delete(f"{HUBS}/{HUB_ID}/wifi-devices/{record['key']}", params={"force": "true"}))
        assert job["status"] == "done"
        _until(lambda: not _bridge(client)["running"])
        assert (tmp_path / "homekit" / BRIDGE_ID / "accessory.state").exists()
        # A new device comes back on the same bridge identity and code.
        _create(client, name="Scenes")
        _until(lambda: _bridge(client)["running"])
        again = HomeKitStore(tmp_path).load_meta(BRIDGE_ID)
        assert again["setup_code"] == meta["setup_code"] and again["aids"][f"{HUB_ID}/{record['key']}"] == 2
        assert 2 not in [a for ref, a in again["aids"].items() if not ref.endswith(record["key"])]   # never reused


def test_the_bridge_follows_its_hub_being_disabled_and_enabled(tmp_path: Path) -> None:
    client, factory, homekit = _rig(tmp_path)
    with client:
        _hub(client, factory)
        _create(client)
        _until(lambda: _bridge(client)["running"])
        assert client.post(f"{HUBS}/{HUB_ID}/disable").status_code == 200
        _until(lambda: not _bridge(client)["running"])
        assert client.post(f"{HUBS}/{HUB_ID}/enable").status_code == 200
        _until(lambda: _bridge(client)["running"])


def test_a_disabled_hub_keeps_its_switches_on_a_running_bridge(tmp_path: Path) -> None:
    """Dropping a switch from a running bridge would remove it, and its automations,
    from Apple Home; a disabled hub's switches stay until the hub is removed."""

    client, factory, homekit = _rig(tmp_path)
    with client:
        _hub(client, factory)
        first = _create(client, name="Lights")
        other_host, other_id = "127.0.0.2", "e26a44861b46"
        client.post(HUBS, json={"host": other_host})
        client.portal.call(factory.latest(other_host).ready, "E2:6A:44:86:1B:46")
        _until(lambda: client.get(f"{HUBS}/{other_id}").status_code == 200)
        started = client.post(f"{HUBS}/{other_id}/wifi-devices",
                              json={"name": "Scenes", "slots": [{"label": "Movie"}], "kind": "homekit"})
        assert started.status_code == 202, started.text
        job_id = started.json()["job_id"]
        _until(lambda: client.get(f"{HUBS}/{other_id}/jobs/{job_id}").json()["status"] == "done")
        _until(lambda: (lambda v: v["running"] and v["devices"] == 2)(_bridge(client)))
        driver = homekit.bridge.driver
        keys = set(homekit.bridge.accessories)
        assert len(keys) == 2

        assert client.post(f"{HUBS}/{other_id}/disable").status_code == 200
        time.sleep(0.3)                                   # past the debounced re-check
        view = _bridge(client)
        assert view["running"] and view["wanted"] and view["devices"] == 2
        assert homekit.bridge.driver is driver and set(homekit.bridge.accessories) == keys

        # The last enabled hub's device goes: nothing enabled is left, so the bridge stops.
        assert client.post(f"{HUBS}/{HUB_ID}/disable").status_code == 200
        _until(lambda: not _bridge(client)["running"])
        assert _bridge(client)["wanted"] is False
        assert client.post(f"{HUBS}/{other_id}/enable").status_code == 200
        _until(lambda: _bridge(client)["running"])
        assert set(homekit.bridge.accessories) == keys      # both again, the disabled one's included
        assert homekit.bridge.accessories[(HUB_ID, first["key"])].aid == 2


# -- pairing ------------------------------------------------------------------------------


def test_setup_code_and_reset(tmp_path: Path) -> None:
    client, factory, homekit = _rig(tmp_path)
    with client:
        _hub(client, factory)
        _create(client)
        _until(lambda: _bridge(client)["running"])
        setup = client.get(f"{BRIDGE}/setup").json()
        meta = HomeKitStore(tmp_path).load_meta(BRIDGE_ID)
        assert setup["setup_code"] == meta["setup_code"] and setup["paired"] is False
        assert setup["setup_uri"] == setup_uri(meta["setup_code"], meta["setup_id"], 2)     # category bridge
        driver = homekit.bridge.driver
        old_mac = driver.state.mac
        driver.state.add_paired_client(b"6f0e1ac8-0c39-4a45-b8b4-7b1e3e1c2f00", b"\x01" * 32, b"\x01")
        driver.persist()
        assert _bridge(client)["paired"] is True and _bridge(client)["controllers"] == 1
        view = client.post(f"{BRIDGE}/reset").json()
        assert view["paired"] is False and view["running"] is True
        assert homekit.bridge.driver.state.mac != old_mac
        assert HomeKitStore(tmp_path).load_meta(BRIDGE_ID)["setup_code"] == meta["setup_code"]


def test_a_bridge_waits_for_nothing_on_a_server_without_callbacks(tmp_path: Path) -> None:
    """The service without a callback service (the TV tests' rig) has no bridge."""
    settings = Settings(data_dir=tmp_path, callback_port=0, homekit_port=0)
    manager = HubManager(settings, proxy_factory=Factory())
    homekit = HomeKitService(manager, settings, advertise=False)
    assert homekit.desired_buttons() == ()
