"""HomeKit (homekit.py, server HomeKit plan H0-H2): a hub as an Apple Home
TV. The accessories run for real (HAP-python, a loopback port) with mDNS
off; Apple Home's writes are characteristic writes in the app's loop."""

from __future__ import annotations

import base64
import json
import socket
import time
from pathlib import Path

from fastapi.testclient import TestClient

from sofabaton import Activity, ActivityChanged, ButtonName

from sofabaton_server import API_PREFIX
from sofabaton_server.access import WRITE, operation_classes
from sofabaton_server.app import create_app
from sofabaton_server.config import Settings
from sofabaton_server import homekit as homekit_module
from sofabaton_server.homekit import HomeKitService, HomeKitStore, display_order, generate_setup_code, setup_uri
from sofabaton_server.manager import HubManager

from fakes import Factory, no_network_discovery

HUBS = f"{API_PREFIX}/hubs"
LOOPBACK = "127.0.0.1"
MAC = "E2:6A:44:86:1B:45"
HUB_ID = "e26a44861b45"


def _rig(tmp_path: Path, *, on_build=None, homekit_port: int = 0):
    factory = Factory()
    factory.on_build = on_build
    settings = Settings(data_dir=tmp_path, callback_port=0, homekit_port=homekit_port)
    manager = HubManager(settings, proxy_factory=factory)
    homekit = HomeKitService(manager, settings, advertise=False, rebuild_delay=0.05)
    app = create_app(settings, manager=manager, discovery=no_network_discovery(settings, manager), homekit=homekit)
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


def _on(client):
    r = client.put(f"{HUBS}/{HUB_ID}/homekit", json={"enabled": True})
    assert r.status_code == 200, r.text
    return r.json()


def _tv(homekit):
    return homekit._tvs[HUB_ID]


def _write(client, char, value):
    """Apple Home writes a characteristic (in the app's loop, as HAP-python does)."""
    client.portal.call(char.client_update_value, value)


# -- the pure parts ------------------------------------------------------------------------


def test_setup_codes_are_valid_and_the_qr_payload_is_hap_encoded() -> None:
    for _ in range(200):
        code = generate_setup_code()
        digits = code.replace("-", "")
        assert len(code) == 10 and code[3] == "-" and code[6] == "-" and digits.isdigit()
        assert digits not in {"12345678", "87654321"} and len(set(digits)) > 1
    # Category 31 (TV), IP flag, code 123-45-679, setup id ABCD (HAP-python's
    # own encoder gives the same string).
    assert setup_uri("123-45-679", "ABCD") == "X-HM://00UPMEYQ7ABCD"


def test_display_order_lists_the_identifiers_as_homekit_tvs_do() -> None:
    """One type-1 entry per input, separated by an empty type-0 entry (HAP-NodeJS's
    tlv.encode(1, [ids]), which Homebridge TV accessories send)."""
    assert base64.b64decode(display_order([102, 101, 103])) == bytes(
        [1, 1, 102, 0, 0, 1, 1, 101, 0, 0, 1, 1, 103])
    assert base64.b64decode(display_order([300])) == bytes([1, 2, 0x2C, 0x01])      # little-endian, minimal
    assert display_order([]) == ""


def test_the_setup_code_is_a_write_class_read(tmp_path: Path) -> None:
    """A credential: a token or the panel's session once the server is claimed."""
    client, _factory, _homekit = _rig(tmp_path)    # routes only, never started
    classes = operation_classes(client.app.routes)
    assert classes["getHomeKitSetup"] == WRITE
    assert classes["getHomeKit"] == "read" and classes["setHomeKit"] == "write" and classes["resetHomeKit"] == "write"


def test_ports_are_taken_once_per_hub_from_the_base(tmp_path: Path) -> None:
    store = HomeKitStore(tmp_path)
    store.save_meta("aaaaaaaaaaaa", {"port": 30000})
    store.save_meta("bbbbbbbbbbbb", {"port": 30001})
    settings = Settings(data_dir=tmp_path, homekit_port=30000)
    service = HomeKitService(HubManager(settings, proxy_factory=Factory()), settings, advertise=False)
    assert service.allocate_port("cccccccccccc") == 30002
    assert service.allocate_port("aaaaaaaaaaaa") == 30000          # its own port does not count against it


def _held_port() -> socket.socket:
    """A port another program listens on (the caller closes it)."""
    held = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    held.bind(("0.0.0.0", 0))
    held.listen()
    return held


def test_a_new_accessory_skips_a_port_another_program_holds(tmp_path: Path) -> None:
    """Home Assistant's HomeKit Bridge counts up from 21063 on the same host, say."""
    with _held_port() as held:
        taken = held.getsockname()[1]
        settings = Settings(data_dir=tmp_path, homekit_port=taken)
        service = HomeKitService(HubManager(settings, proxy_factory=Factory()), settings, advertise=False)
        assert service.allocate_port("aaaaaaaaaaaa") > taken


def test_a_tv_whose_port_was_taken_moves_to_a_free_one(tmp_path: Path, monkeypatch) -> None:
    """A stored port another program took since: the TV stores the next free one
    and runs there. Apple Home finds it over mDNS, so the pairing stays."""
    monkeypatch.setattr(homekit_module, "RETRY_MIN_SECONDS", 0.05)
    with _held_port() as held:
        taken = held.getsockname()[1]
        HomeKitStore(tmp_path).save_meta(HUB_ID, {"port": taken})
        client, factory, _homekit = _rig(tmp_path, homekit_port=taken)
        with client:
            _hub(client, factory)
            _on(client)
            view = _until(lambda: (lambda v: v if v["running"] else None)(client.get(f"{HUBS}/{HUB_ID}/homekit").json()))
            assert view["port"] not in (taken, None)
            assert HomeKitStore(tmp_path).load_meta(HUB_ID)["port"] == view["port"]


# -- the switch and the lifecycle ------------------------------------------------------------


def test_switch_on_makes_the_activities_the_tvs_inputs(tmp_path: Path) -> None:
    client, factory, homekit = _rig(tmp_path)
    with client:
        _hub(client, factory)
        assert client.get(f"{HUBS}/{HUB_ID}/homekit").json()["enabled"] is False
        view = _on(client)
        assert view["enabled"] and view["running"] and not view["waiting"]
        assert view["inputs"] == 2 and view["port"] > 0 and view["paired"] is False and view["controllers"] == 0
        tv = _tv(homekit)
        names = {aid: svc.get_characteristic("ConfiguredName").value for aid, svc in tv.accessory.input_services.items()}
        assert names == {101: "Watch TV", 102: "Music"}
        assert tv.accessory.char_active.value == 0
        # The switch is stored in the record; the secrets are not.
        hubs = json.loads((tmp_path / "hubs.json").read_text(encoding="utf-8"))["hubs"]
        assert hubs[0]["homekit"] == {"tv": True}
        meta = json.loads((tmp_path / "homekit" / HUB_ID / "meta.json").read_text(encoding="utf-8"))
        assert meta["setup_code"] and meta["setup_id"] and "setup_code" not in json.dumps(hubs)
        assert (tmp_path / "homekit" / HUB_ID / "accessory.state").exists()


def test_the_inputs_keep_the_hubs_display_order(tmp_path: Path) -> None:
    """The hub's order (its sort byte, as the physical remote shows it), not the ids:
    the services in that order for clients that read them so (Home Assistant), and
    DisplayOrder for Apple Home."""
    client, factory, homekit = _rig(tmp_path)
    with client:
        proxy = _hub(client, factory)
        proxy.activities_data = [Activity(activity_id=102, name="Watch a Movie", active=False, needs_confirm=False, sort=1),
                                 Activity(activity_id=101, name="Play a Game", active=False, needs_confirm=False, sort=2),
                                 Activity(activity_id=103, name="Listen", active=False, needs_confirm=False, sort=3)]
        _on(client)
        accessory = _tv(homekit).accessory
        hap = accessory.to_HAP()["services"]
        served = [next(c["value"] for c in svc["characteristics"] if c["type"] == "E6")      # Identifier
                  for svc in hap if svc["type"] == "D9"]                                     # InputSource
        assert served == [102, 101, 103]
        tv = next(svc for svc in accessory.services if svc.display_name == "Television")
        assert tv.get_characteristic("DisplayOrder").value == display_order([102, 101, 103])


def test_a_tv_waits_for_the_hubs_activities(tmp_path: Path) -> None:
    def on_build(proxy):
        proxy.activities_data = []

    client, factory, homekit = _rig(tmp_path, on_build=on_build)
    with client:
        proxy = _hub(client, factory)
        view = _on(client)
        assert view["enabled"] and view["waiting"] and not view["running"]
        proxy.activities_data = [Activity(activity_id=101, name="Watch TV", active=False, needs_confirm=False)]
        client.portal.call(proxy.emit, "activity_list_updated")
        _until(lambda: client.get(f"{HUBS}/{HUB_ID}/homekit").json()["running"])
        assert client.get(f"{HUBS}/{HUB_ID}/homekit").json()["inputs"] == 1


def test_switch_off_stops_the_tv_and_keeps_its_pairing_state(tmp_path: Path) -> None:
    client, factory, homekit = _rig(tmp_path)
    with client:
        _hub(client, factory)
        _on(client)
        meta = HomeKitStore(tmp_path).load_meta(HUB_ID)
        r = client.put(f"{HUBS}/{HUB_ID}/homekit", json={"enabled": False})
        assert r.json()["enabled"] is False and r.json()["running"] is False
        assert HUB_ID not in homekit._tvs
        assert (tmp_path / "homekit" / HUB_ID / "accessory.state").exists()
        view = _on(client)
        assert view["running"]
        again = HomeKitStore(tmp_path).load_meta(HUB_ID)
        assert again["setup_code"] == meta["setup_code"] and again["setup_id"] == meta["setup_id"]


def test_the_tv_follows_the_hub_being_disabled_and_enabled(tmp_path: Path) -> None:
    client, factory, homekit = _rig(tmp_path)
    with client:
        _hub(client, factory)
        _on(client)
        assert client.post(f"{HUBS}/{HUB_ID}/disable").status_code == 200
        _until(lambda: not client.get(f"{HUBS}/{HUB_ID}/homekit").json()["running"])
        assert client.get(f"{HUBS}/{HUB_ID}/homekit").json()["enabled"] is True     # the switch stays
        assert client.post(f"{HUBS}/{HUB_ID}/enable").status_code == 200
        proxy = factory.latest(LOOPBACK)
        client.portal.call(proxy.ready, MAC)
        _until(lambda: client.get(f"{HUBS}/{HUB_ID}/homekit").json()["running"])


def test_the_tv_survives_a_server_restart_with_the_same_identity(tmp_path: Path) -> None:
    client, factory, homekit = _rig(tmp_path)
    with client:
        _hub(client, factory)
        _on(client)
        mac = _tv(homekit).driver.state.mac
    client, factory, homekit = _rig(tmp_path, on_build=lambda proxy: setattr(proxy, "mac", MAC))
    with client:
        client.portal.call(factory.latest(LOOPBACK).ready, MAC)
        _until(lambda: client.get(f"{HUBS}/{HUB_ID}/homekit").json()["running"])
        assert _tv(homekit).driver.state.mac == mac


def test_removing_the_hub_deletes_its_homekit_state(tmp_path: Path) -> None:
    client, factory, homekit = _rig(tmp_path)
    with client:
        _hub(client, factory)
        _on(client)
        assert client.delete(f"{HUBS}/{HUB_ID}").status_code in (200, 204)
        _until(lambda: not (tmp_path / "homekit" / HUB_ID).exists())
        assert HUB_ID not in homekit._tvs


# -- Apple Home -> the hub ------------------------------------------------------------------------


def test_power_inputs_and_remote_keys_drive_the_hub(tmp_path: Path) -> None:
    client, factory, homekit = _rig(tmp_path)
    with client:
        proxy = _hub(client, factory)
        _on(client)
        acc = _tv(homekit).accessory
        _write(client, acc.char_active, 1)                    # power on: the first activity before any was used
        _until(lambda: ("start", (101,)) in proxy.sent)
        _write(client, acc.char_input, 102)                   # an input: that activity
        _until(lambda: ("start", (102,)) in proxy.sent)
        tv_char = acc.get_service("Television").get_characteristic("RemoteKey")
        _write(client, tv_char, 4)                            # ArrowUp to the running activity
        _until(lambda: ("send", (102, ButtonName.UP)) in proxy.sent)
        _write(client, tv_char, 11)                           # PlayPause
        _until(lambda: ("send", (102, ButtonName.PAUSE)) in proxy.sent)
        speaker = acc.get_service("TelevisionSpeaker")
        _write(client, speaker.get_characteristic("VolumeSelector"), 1)
        _until(lambda: ("send", (102, ButtonName.VOL_DOWN)) in proxy.sent)
        starts = sum(1 for kind, _ in proxy.sent if kind == "start")
        _write(client, acc.char_active, 1)                    # iOS repeats Active=1 with remote keys
        time.sleep(0.2)
        assert sum(1 for kind, _ in proxy.sent if kind == "start") == starts
        _write(client, acc.char_active, 0)                    # power off the running activity
        _until(lambda: ("stop", (102,)) in proxy.sent)


def test_power_on_starts_the_last_activity_used(tmp_path: Path) -> None:
    client, factory, homekit = _rig(tmp_path)
    with client:
        proxy = _hub(client, factory)
        _on(client)
        client.portal.call(proxy.emit, "activity_changed", ActivityChanged(activity_id=102, previous_activity_id=None, name="Music"))
        _until(lambda: HomeKitStore(tmp_path).load_meta(HUB_ID).get("last_activity_id") == 102)
        client.portal.call(proxy.emit, "activity_changed", ActivityChanged(activity_id=None, previous_activity_id=102, name=None))
        proxy.running = None
        _write(client, _tv(homekit).accessory.char_active, 1)
        _until(lambda: ("start", (102,)) in proxy.sent)


def test_a_refused_start_puts_the_real_state_back(tmp_path: Path) -> None:
    client, factory, homekit = _rig(tmp_path)
    with client:
        proxy = _hub(client, factory)
        _on(client)
        proxy.refuse = True
        acc = _tv(homekit).accessory
        _write(client, acc.char_active, 1)
        _until(lambda: ("start", (101,)) in proxy.sent)
        _until(lambda: acc.char_active.value == 0)


# -- the hub -> Apple Home ------------------------------------------------------------------------


def test_the_physical_remote_shows_in_apple_home(tmp_path: Path) -> None:
    client, factory, homekit = _rig(tmp_path)
    with client:
        proxy = _hub(client, factory)
        _on(client)
        acc = _tv(homekit).accessory
        client.portal.call(proxy.emit, "activity_changed", ActivityChanged(activity_id=102, previous_activity_id=None, name="Music"))
        _until(lambda: acc.char_active.value == 1 and acc.char_input.value == 102)
        client.portal.call(proxy.emit, "activity_changed", ActivityChanged(activity_id=None, previous_activity_id=102, name=None))
        _until(lambda: acc.char_active.value == 0)
        assert acc.char_input.value == 102          # the last input stays selected while off


def test_new_activities_rebuild_the_tv_and_keep_the_known_iids(tmp_path: Path) -> None:
    client, factory, homekit = _rig(tmp_path)
    with client:
        proxy = _hub(client, factory)
        _on(client)
        old = _tv(homekit).accessory
        iid = old.iid_manager.get_iid(old.input_services[101].get_characteristic("ConfiguredName"))
        tv_iid = old.iid_manager.get_iid(old.char_active)
        proxy.activities_data = [*proxy.activities_data,
                                 Activity(activity_id=103, name="Games", active=False, needs_confirm=False)]
        client.portal.call(proxy.emit, "activity_list_updated")
        _until(lambda: _tv(homekit).accessory is not None and _tv(homekit).accessory is not old)
        new = _tv(homekit).accessory
        assert set(new.input_services) == {101, 102, 103}
        assert new.iid_manager.get_iid(new.input_services[101].get_characteristic("ConfiguredName")) == iid
        assert new.iid_manager.get_iid(new.char_active) == tv_iid
        # An unchanged list does not rebuild.
        client.portal.call(proxy.emit, "snapshot_changed")
        time.sleep(0.3)
        assert _tv(homekit).accessory is new


def test_an_input_renamed_in_apple_home_keeps_its_name(tmp_path: Path) -> None:
    client, factory, homekit = _rig(tmp_path)
    with client:
        _hub(client, factory)
        _on(client)
        acc = _tv(homekit).accessory
        _write(client, acc.input_services[101].get_characteristic("ConfiguredName"), "Telly")
        assert HomeKitStore(tmp_path).load_meta(HUB_ID)["input_names"] == {"101": "Telly"}
        client.put(f"{HUBS}/{HUB_ID}/homekit", json={"enabled": False})
        _on(client)
        acc = _tv(homekit).accessory
        assert acc.input_services[101].get_characteristic("ConfiguredName").value == "Telly"


# -- pairing ------------------------------------------------------------------------------


def test_setup_code_and_reset(tmp_path: Path) -> None:
    client, factory, homekit = _rig(tmp_path)
    with client:
        _hub(client, factory)
        _on(client)
        setup = client.get(f"{HUBS}/{HUB_ID}/homekit/setup").json()
        meta = HomeKitStore(tmp_path).load_meta(HUB_ID)
        assert setup["setup_code"] == meta["setup_code"] and setup["paired"] is False
        assert setup["setup_uri"] == setup_uri(meta["setup_code"], meta["setup_id"])
        driver = _tv(homekit).driver
        old_mac = driver.state.mac
        driver.state.add_paired_client(b"6f0e1ac8-0c39-4a45-b8b4-7b1e3e1c2f00", b"\x01" * 32, b"\x01")
        driver.persist()
        view = client.get(f"{HUBS}/{HUB_ID}/homekit").json()
        assert view["paired"] is True and view["controllers"] == 1
        view = client.post(f"{HUBS}/{HUB_ID}/homekit/reset").json()
        assert view["paired"] is False and view["running"] is True
        assert _tv(homekit).driver.state.mac != old_mac                # a new identity
        assert HomeKitStore(tmp_path).load_meta(HUB_ID)["setup_code"] == meta["setup_code"]


def test_the_setup_code_never_reaches_the_console_or_the_log(tmp_path: Path, capsys, caplog) -> None:
    client, factory, homekit = _rig(tmp_path)
    with client:
        _hub(client, factory)
        _on(client)
        code = HomeKitStore(tmp_path).load_meta(HUB_ID)["setup_code"]
    assert code not in capsys.readouterr().out
    assert code not in caplog.text


def test_unknown_hub_is_a_404(tmp_path: Path) -> None:
    client, _factory, _homekit = _rig(tmp_path)
    with client:
        assert client.get(f"{HUBS}/nope/homekit").status_code == 404
        assert client.put(f"{HUBS}/nope/homekit", json={"enabled": True}).status_code == 404
        assert client.get(f"{HUBS}/nope/homekit/setup").status_code == 404
        assert client.post(f"{HUBS}/nope/homekit/reset").status_code == 404
