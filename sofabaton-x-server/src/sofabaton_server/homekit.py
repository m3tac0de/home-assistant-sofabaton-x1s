"""HomeKit (HAP): each hub as an Apple Home Television.

Plan: docs/internal/server-homekit-plan.md (H0 to H2). A hub whose
"Apple Home TV" switch is on (``HubRecord.homekit["tv"]``) gets one
standalone HAP accessory, run in this process by HAP-python:

* the Television service's ``Active`` is the system's power: on starts
  the last activity used (the first one before any), off powers the
  running activity off;
* every activity is an InputSource (``Identifier`` = the activity id),
  and ``ActiveIdentifier`` switches between them;
* the iPhone's Control Center Remote (``RemoteKey``) and the speaker's
  volume keys send the hub's buttons to the running activity;
* the hub's activity events keep ``Active`` and ``ActiveIdentifier`` in
  step, so the physical remote shows in Apple Home.

The lifecycle mirrors the HTTP callback listener (callbacks.py): what
runs is derived from the records, nothing has a switch of its own. A
hub's TV runs while its record is enabled and its switch is on; every
event that can change that (switch, enable, disable, remove, re-key,
boot) re-runs ``ensure``. A port that cannot be bound retries with a
backoff and says so in the view.

Pairing state lives under ``<data_dir>/homekit/<hub_id>/``: HAP-python's
own file (the accessory's Ed25519 keys and the paired controllers) and
``meta.json`` (setup code, setup id, port, the stable IIDs, the last
activity, names Apple Home gave the inputs). It holds private keys, so
nothing in it is served except the setup code, on an admin-only route.
Stopping a TV keeps it: switching back on needs no new pairing.

The service is a facade client like the web remote: it starts and stops
activities and sends buttons through the hub's running proxy, and reads
only what the cache holds.

The setup code is never logged or printed (HAP-python's console message is
replaced); ``GET /hubs/{id}/homekit/setup`` serves it, write class.
"""

from __future__ import annotations

import asyncio
import base64
import json
import logging
import os
import secrets
import shutil
import socket
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Callable, Iterable, Optional

from sofabaton import AsyncXProxy, ButtonName, HubEvent

from . import __version__
from .config import Settings
from .manager import HubManager, HubNotFound

log = logging.getLogger(__name__)

try:  # HAP-python is optional (the homekit extra); without it Apple Home is unavailable.
    from pyhap.accessory import Accessory
    from pyhap.accessory_driver import AccessoryDriver
    from pyhap.const import CATEGORY_TELEVISION, STANDALONE_AID
    from pyhap.iid_manager import IIDManager

    HOMEKIT_AVAILABLE = True
except ImportError:  # pragma: no cover - only without the dependency
    HOMEKIT_AVAILABLE = False
    Accessory = object  # type: ignore[assignment,misc]
    IIDManager = object  # type: ignore[assignment,misc]
    CATEGORY_TELEVISION = 31
    STANDALONE_AID = 1

HOMEKIT_DIR = "homekit"
STATE_FILE = "accessory.state"
META_FILE = "meta.json"
RETRY_MIN_SECONDS = 5.0
RETRY_MAX_SECONDS = 300.0
# A burst of snapshot events (a refresh, an edit) rebuilds once.
REBUILD_DELAY_SECONDS = 1.0
# iOS sends Active=1 along with every Control Center key; a start that was
# just issued has not reported back yet, so another Active=1 in this window
# is the same intent, not a second power-on.
START_SETTLE_SECONDS = 5.0
# Apple Home shows at most this many inputs; activities past it are left out.
MAX_INPUTS = 90
# Setup codes HomeKit refuses (HAP spec, Pair Setup).
_FORBIDDEN_CODES = {f"{d}" * 8 for d in "0123456789"} | {"12345678", "87654321"}
_BASE36 = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ"

# RemoteKey values (HAP) to the hub's button codes.
REMOTE_KEYS: dict[int, int] = {
    0: ButtonName.REW,        # Rewind
    1: ButtonName.FWD,        # FastForward
    4: ButtonName.UP,         # ArrowUp
    5: ButtonName.DOWN,       # ArrowDown
    6: ButtonName.LEFT,       # ArrowLeft
    7: ButtonName.RIGHT,      # ArrowRight
    8: ButtonName.OK,         # Select
    9: ButtonName.BACK,       # Back
    10: ButtonName.HOME,      # Exit
    # The X1 and X1S have one play/pause key, which the hub stores as PAUSE
    # (the sidebar remote shows it as play-pause); the X2 has both, and its
    # PAUSE is what a single toggle key sends there too.
    11: ButtonName.PAUSE,     # PlayPause
    15: ButtonName.MENU,      # Information
}
# NextTrack (2) and PreviousTrack (3) have no hub equivalent and are ignored.


def generate_setup_code() -> str:
    """A random ``XXX-XX-XXX`` code that HomeKit accepts."""

    while True:
        digits = f"{secrets.randbelow(10 ** 8):08d}"
        if digits not in _FORBIDDEN_CODES:
            return f"{digits[:3]}-{digits[3:5]}-{digits[5:]}"


def generate_setup_id() -> str:
    return "".join(secrets.choice(_BASE36) for _ in range(4))


def setup_uri(setup_code: str, setup_id: str, category: int = CATEGORY_TELEVISION) -> str:
    """The ``X-HM://`` payload Apple Home reads from the setup QR code.

    HAP-python builds the same string but needs an optional package for
    the base 36 step; it is short enough to do here.
    """

    payload = 0                                      # version 0, reserved 0
    payload = (payload << 8) | (category & 0xFF)
    payload = (payload << 4) | 2                     # flags: IP
    payload = (payload << 27) | (int(setup_code.replace("-", ""), 10) & 0x7FFFFFF)
    encoded = ""
    while payload:
        payload, digit = divmod(payload, 36)
        encoded = _BASE36[digit] + encoded
    return "X-HM://" + encoded.rjust(9, "0") + setup_id


# -- pairing state on disk ---------------------------------------------------------


class HomeKitStore:
    """``<data_dir>/homekit/<hub_id>/``: the HAP state file and ``meta.json``."""

    def __init__(self, data_dir: Path) -> None:
        self._root = Path(data_dir) / HOMEKIT_DIR

    def hub_dir(self, hub_id: str) -> Path:
        return self._root / hub_id

    def state_file(self, hub_id: str) -> Path:
        return self.hub_dir(hub_id) / STATE_FILE

    def load_meta(self, hub_id: str) -> dict[str, Any]:
        path = self.hub_dir(hub_id) / META_FILE
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
        except FileNotFoundError:
            return {}
        except (OSError, ValueError):
            log.warning("homekit: %s unreadable; starting it afresh", path)
            return {}
        return data if isinstance(data, dict) else {}

    def save_meta(self, hub_id: str, meta: dict[str, Any]) -> None:
        directory = self.hub_dir(hub_id)
        directory.mkdir(parents=True, exist_ok=True)
        path = directory / META_FILE
        tmp = path.with_suffix(".tmp")
        tmp.write_text(json.dumps(meta, indent=2, sort_keys=True), encoding="utf-8")
        os.replace(tmp, path)

    def owners(self) -> list[str]:
        """Every stored accessory: the hub ids with a TV's state, and the bridge's id."""

        if not self._root.is_dir():
            return []
        return sorted(child.name for child in self._root.iterdir() if child.is_dir())

    def ports_in_use(self, *, except_hub: str) -> set[int]:
        used: set[int] = set()
        if not self._root.is_dir():
            return used
        for child in self._root.iterdir():
            if child.name == except_hub or not child.is_dir():
                continue
            port = self.load_meta(child.name).get("port")
            if isinstance(port, int) and port > 0:
                used.add(port)
        return used

    def forget_pairings(self, hub_id: str) -> None:
        """Delete the HAP state (keys, controllers); the setup code stays."""

        try:
            self.state_file(hub_id).unlink()
        except FileNotFoundError:
            pass

    def delete(self, hub_id: str) -> None:
        shutil.rmtree(self.hub_dir(hub_id), ignore_errors=True)

    def rename(self, old: str, new: str) -> None:
        source, target = self.hub_dir(old), self.hub_dir(new)
        if source.is_dir() and not target.exists():
            source.rename(target)


class _SharedZeroconf:
    """The server's one Zeroconf (discovery.py) as the advertiser HAP-python
    expects. That Zeroconf runs on its own thread, so its async methods may
    not be called from the server's loop; its sync ones are thread-safe and
    run in the executor here. HAP-python closes its advertiser when a TV
    stops: here that close leaves the shared instance (hub browser, proxies,
    the server's own record) running."""

    def __init__(self, zc: Any) -> None:
        self.zeroconf = zc

    async def _run(self, call: Callable[..., Any], *args: Any, **kwargs: Any) -> Any:
        return await asyncio.get_running_loop().run_in_executor(None, lambda: call(*args, **kwargs))

    async def async_register_service(self, info: Any, **kwargs: Any) -> None:
        await self._run(self.zeroconf.register_service, info, **kwargs)

    async def async_update_service(self, info: Any) -> None:
        await self._run(self.zeroconf.update_service, info)

    async def async_unregister_service(self, info: Any) -> None:
        await self._run(self.zeroconf.unregister_service, info)

    async def async_close(self) -> None:  # noqa: D401 - deliberately a no-op
        return None


class _StableIIDs(IIDManager):  # type: ignore[misc,valid-type]
    """IIDs that survive a rebuild: an input added or removed must not move
    the IIDs Apple Home already knows. Keyed by service unique id and
    characteristic type; new keys get the next number, retired ones are
    never handed out again."""

    def __init__(self, table: dict[str, int], next_iid: int) -> None:
        super().__init__()
        self.table = table
        self.next_iid = max(next_iid, max(table.values(), default=0) + 1)

    def _key(self, obj: Any) -> str:
        service = getattr(obj, "service", None)
        if service is not None:          # a characteristic
            return f"c/{service.type_id}/{service.unique_id}/{obj.type_id}"
        return f"s/{obj.type_id}/{obj.unique_id}"

    def get_iid_for_obj(self, obj: Any) -> int:
        key = self._key(obj)
        iid = self.table.get(key)
        if iid is None:
            iid = self.next_iid
            self.next_iid += 1
            self.table[key] = iid
        return iid


# -- the accessory -------------------------------------------------------------------


@dataclass(frozen=True)
class TvInput:
    activity_id: int
    name: str


def port_free(port: int) -> bool:
    """Whether a TCP listener could bind ``port`` on every interface now, as
    HAP-python's server binds it (address reuse on POSIX, not on Windows)."""

    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as probe:
        if os.name != "nt":
            probe.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        try:
            probe.bind(("0.0.0.0", port))
        except OSError:
            return False
    return True


def display_order(identifiers: Iterable[int]) -> str:
    """The Television's ``DisplayOrder`` (TLV8, base64): the inputs'
    ``Identifier`` values in the order Apple Home should list them. One
    type-1 entry per input, its value little-endian in as few bytes as it
    needs, entries separated by an empty type-0 entry; the encoding HomeKit
    TV accessories use (HAP-NodeJS ``tlv.encode(1, [ids])``)."""

    out = bytearray()
    for index, identifier in enumerate(identifiers):
        if index:
            out += b"\x00\x00"
        value = int(identifier).to_bytes(max(1, (int(identifier).bit_length() + 7) // 8), "little")
        out += bytes((1, len(value))) + value
    return base64.b64encode(bytes(out)).decode("ascii")


class HubTelevision(Accessory):  # type: ignore[misc,valid-type]
    """One hub as a HomeKit Television. Pure HAP plumbing: the runtime owns
    every decision and passes its handlers in."""

    category = CATEGORY_TELEVISION

    def __init__(self, driver: Any, name: str, inputs: list[TvInput], *, iid_manager: Any,
                 model: str, serial: str, input_names: dict[str, str],
                 on_active: Callable[[int], None], on_input: Callable[[int], None],
                 on_remote_key: Callable[[int], None], on_volume: Callable[[int], None],
                 on_mute: Callable[[bool], None], on_input_renamed: Callable[[int, str], None]) -> None:
        super().__init__(driver, name, aid=STANDALONE_AID, iid_manager=iid_manager)
        self.set_info_service(firmware_revision=__version__, manufacturer="Sofabaton",
                              model=model or "Sofabaton hub", serial_number=serial)
        tv = self.add_preload_service("Television", ["RemoteKey", "PowerModeSelection", "DisplayOrder"],
                                      unique_id="tv")
        self.set_primary_service(tv)
        tv.configure_char("ConfiguredName", value=name)
        tv.configure_char("SleepDiscoveryMode", value=1)
        self.char_active = tv.configure_char("Active", value=0, setter_callback=on_active)
        first = inputs[0].activity_id if inputs else 0
        self.char_input = tv.configure_char("ActiveIdentifier", value=first, setter_callback=on_input)
        tv.configure_char("RemoteKey", setter_callback=on_remote_key)
        tv.configure_char("PowerModeSelection", setter_callback=lambda _value: None)
        # The inputs come in the hub's display order (activities() lists by the
        # hub's sort byte, as the physical remote shows them). Clients that read
        # the service order (Home Assistant) follow the order they are added in;
        # Apple Home follows DisplayOrder.
        tv.configure_char("DisplayOrder", value=display_order(entry.activity_id for entry in inputs))
        self.input_services: dict[int, Any] = {}
        for entry in inputs:
            source = self.add_preload_service("InputSource", ["Identifier", "Name", "TargetVisibilityState"],
                                              unique_id=f"activity-{entry.activity_id}")
            shown = input_names.get(str(entry.activity_id)) or entry.name
            source.configure_char("ConfiguredName", value=shown,
                                  setter_callback=lambda value, aid=entry.activity_id: on_input_renamed(aid, value))
            source.configure_char("Name", value=entry.name)
            source.configure_char("Identifier", value=entry.activity_id)
            source.configure_char("InputSourceType", value=10)        # Application
            source.configure_char("IsConfigured", value=1)
            current = source.configure_char("CurrentVisibilityState", value=0)
            source.configure_char("TargetVisibilityState", value=0,
                                  setter_callback=lambda value, char=current: char.set_value(value))
            tv.add_linked_service(source)
            self.input_services[entry.activity_id] = source
        speaker = self.add_preload_service("TelevisionSpeaker", ["Active", "VolumeControlType", "VolumeSelector"],
                                           unique_id="speaker")
        speaker.configure_char("Active", value=1)
        speaker.configure_char("VolumeControlType", value=1)          # Relative
        speaker.configure_char("VolumeSelector", setter_callback=on_volume)
        speaker.configure_char("Mute", value=False, setter_callback=lambda value: on_mute(bool(value)))
        tv.add_linked_service(speaker)

    def setup_message(self) -> None:
        """HAP-python prints the setup code to stdout for an unpaired accessory;
        a server must not put a pairing credential in its logs. The control
        panel shows it (``GET /hubs/{id}/homekit/setup``)."""

        log.info("homekit: %s is not paired yet; its setup code is in the control panel", self.display_name)

    def show_state(self, *, power: bool, activity_id: Optional[int]) -> None:
        """Mirror the hub: notifies paired controllers only on a change."""

        if self.char_active.value != (1 if power else 0):
            self.char_active.set_value(1 if power else 0)
        if activity_id is not None and activity_id in self.input_services and self.char_input.value != activity_id:
            self.char_input.set_value(activity_id)


# -- one hub's runtime -------------------------------------------------------------------


@dataclass(frozen=True)
class HomeKitView:
    """``GET /hubs/{id}/homekit``: the TV switch and what runs for it.

    ``enabled`` is the switch. ``running`` once the accessory is bound and
    advertised; ``waiting`` while it is wanted but the hub has not shown
    its activities yet (it starts on its own then). ``paired`` and
    ``controllers`` count the Apple Home pairings, which survive the
    switch going off. ``port`` is the TCP port the accessory listens on;
    ``last_error`` and ``next_retry_at`` describe a start that failed."""

    hub_id: str
    enabled: bool
    running: bool
    waiting: bool
    paired: bool
    controllers: int
    name: Optional[str]
    inputs: int
    port: Optional[int]
    last_error: Optional[str]
    next_retry_at: Optional[str]


@dataclass(frozen=True)
class HomeKitSetup:
    """``GET /hubs/{id}/homekit/setup``: what Apple Home asks for when adding
    the TV (the code, or the QR code built from ``setup_uri``)."""

    hub_id: str
    setup_code: str
    setup_uri: str
    paired: bool


class _HubTv:
    """The running accessory of one hub, rebuilt when its activities change."""

    def __init__(self, service: "HomeKitService", hub_id: str) -> None:
        self.service = service
        self.hub_id = hub_id
        self.driver: Any = None
        self.accessory: Optional[HubTelevision] = None
        self.inputs: list[TvInput] = []
        self.name: Optional[str] = None
        self.port: Optional[int] = None
        self.waiting = False
        self.last_error: Optional[str] = None
        self.next_retry_at: Optional[str] = None
        self.retry_delay = RETRY_MIN_SECONDS
        self.retry_task: Optional[asyncio.Task] = None
        self.rebuild_task: Optional[asyncio.Task] = None
        self.start_issued_at = 0.0
        self.tasks: set[asyncio.Task] = set()

    # -- state ---------------------------------------------------------------

    @property
    def running(self) -> bool:
        return self.driver is not None

    def controllers(self) -> int:
        if self.driver is not None:
            return len(self.driver.state.paired_clients)
        return self.service.stored_controllers(self.hub_id)

    # -- start / stop --------------------------------------------------------

    async def start(self) -> bool:
        """Build and start the accessory from the cached activities; False
        when the hub has none yet (``waiting``) or the start failed."""

        manager = self.service.manager
        proxy = manager.running_proxy(self.hub_id)
        if proxy is None:
            self.waiting = True
            return False
        inputs = await self.service.read_inputs(proxy)
        if not inputs:
            self.waiting = True
            return False
        self.waiting = False
        record = manager.record(self.hub_id)
        name = _display_name(record)
        store = self.service.store
        meta = store.load_meta(self.hub_id)
        changed = False
        if not meta.get("setup_code"):
            meta["setup_code"], changed = generate_setup_code(), True
        if not meta.get("setup_id"):
            meta["setup_id"], changed = generate_setup_id(), True
        port = meta.get("port")
        if not isinstance(port, int) or (port <= 0 and self.service.port_base > 0):
            port, changed = self.service.allocate_port(self.hub_id), True
            meta["port"] = port
        if changed:
            store.save_meta(self.hub_id, meta)
        iids = _StableIIDs(dict(meta.get("iids") or {}), int(meta.get("next_iid") or 1))
        store.hub_dir(self.hub_id).mkdir(parents=True, exist_ok=True)
        try:
            driver = self.service.make_driver(port=port, persist_file=str(store.state_file(self.hub_id)),
                                              pincode=meta["setup_code"].encode("ascii"))
            driver.state.setup_id = meta["setup_id"]
            accessory = HubTelevision(
                driver, name, inputs[:MAX_INPUTS], iid_manager=iids,
                model=str(record.config.hub_version or ""), serial=self.hub_id,
                input_names=dict(meta.get("input_names") or {}),
                on_active=self._on_active, on_input=self._on_input, on_remote_key=self._on_remote_key,
                on_volume=self._on_volume, on_mute=self._on_mute, on_input_renamed=self._on_input_renamed)
            driver.add_accessory(accessory)
            await driver.async_start()
        except Exception as err:  # noqa: BLE001 - a bind error, a bad state file
            self.last_error = str(err) or repr(err)
            log.warning("homekit: hub %s could not start on port %s: %s", self.hub_id, port, self.last_error)
            if isinstance(err, OSError):
                self.service.move_port(self.hub_id, port)       # the retry binds the new one
            self._schedule_retry()
            return False
        meta = store.load_meta(self.hub_id)
        meta["iids"], meta["next_iid"] = iids.table, iids.next_iid
        store.save_meta(self.hub_id, meta)
        self.driver, self.accessory, self.inputs, self.name = driver, accessory, inputs[:MAX_INPUTS], name
        self.port = _bound_port(driver) or port
        self.last_error, self.next_retry_at, self.retry_delay = None, None, RETRY_MIN_SECONDS
        self._cancel_retry()
        st = await proxy.status()
        running = st.running_activity.activity_id if st.running_activity else None
        accessory.show_state(power=running is not None, activity_id=running)
        log.info("homekit: hub %s is an Apple Home TV on port %s (%d inputs, %s)", self.hub_id, self.port,
                 len(self.inputs), "paired" if driver.state.paired else "not paired")
        return True

    async def stop(self) -> None:
        self._cancel_retry()
        if self.rebuild_task is not None:
            self.rebuild_task.cancel()
            self.rebuild_task = None
        for task in list(self.tasks):
            task.cancel()
        driver, self.driver, self.accessory = self.driver, None, None
        self.waiting = False
        if driver is not None:
            try:
                await driver.async_stop()
            except Exception:  # noqa: BLE001
                log.exception("homekit: hub %s did not stop cleanly", self.hub_id)
            log.info("homekit: hub %s stopped", self.hub_id)

    def _schedule_retry(self) -> None:
        self._cancel_retry()
        delay = self.retry_delay
        self.retry_delay = min(self.retry_delay * 2, RETRY_MAX_SECONDS)
        self.next_retry_at = now_iso_in(delay)

        async def _retry() -> None:
            await asyncio.sleep(delay)
            self.retry_task = None
            await self.service.ensure(self.hub_id)

        self.retry_task = asyncio.get_running_loop().create_task(_retry(), name=f"homekit-retry:{self.hub_id}")

    def _cancel_retry(self) -> None:
        if self.retry_task is not None:
            self.retry_task.cancel()
            self.retry_task = None

    def schedule_rebuild(self) -> None:
        """Re-read the activities after a burst of changes; restart the
        accessory only when the inputs differ (or start a waiting one)."""

        if self.rebuild_task is not None:
            return

        async def _rebuild() -> None:
            await asyncio.sleep(self.service.rebuild_delay)
            self.rebuild_task = None
            await self.service.rebuild(self.hub_id)

        self.rebuild_task = asyncio.get_running_loop().create_task(_rebuild(), name=f"homekit-rebuild:{self.hub_id}")

    # -- the hub -> Apple Home ----------------------------------------------------

    def show_activity(self, activity_id: Optional[int]) -> None:
        if self.accessory is not None:
            self.accessory.show_state(power=activity_id is not None, activity_id=activity_id)
        if activity_id is not None:
            self.service.remember_activity(self.hub_id, activity_id)

    # -- Apple Home -> the hub ----------------------------------------------------

    def _spawn(self, coro: Any) -> None:
        task = asyncio.get_running_loop().create_task(coro)
        self.tasks.add(task)
        task.add_done_callback(self.tasks.discard)

    def _on_active(self, value: int) -> None:
        self._spawn(self._power(bool(value)))

    def _on_input(self, value: int) -> None:
        self._spawn(self._switch(int(value)))

    def _on_remote_key(self, value: int) -> None:
        code = REMOTE_KEYS.get(int(value))
        if code is None:
            log.debug("homekit: hub %s: remote key %s has no hub button", self.hub_id, value)
            return
        self._spawn(self._press(code, f"remote key {value}"))

    def _on_volume(self, value: int) -> None:
        self._spawn(self._press(ButtonName.VOL_UP if int(value) == 0 else ButtonName.VOL_DOWN, "volume"))

    def _on_mute(self, _value: bool) -> None:
        # The hub has no mute state to set, only the key, which toggles.
        self._spawn(self._press(ButtonName.MUTE, "mute"))

    def _on_input_renamed(self, activity_id: int, name: str) -> None:
        self.service.remember_input_name(self.hub_id, activity_id, str(name))

    async def _running(self, proxy: AsyncXProxy) -> Optional[int]:
        st = await proxy.status()
        return st.running_activity.activity_id if st.running_activity else None

    async def _power(self, on: bool) -> None:
        proxy = self.service.manager.running_proxy(self.hub_id)
        if proxy is None:
            return
        running = await self._running(proxy)
        if on:
            if running is not None or time.monotonic() - self.start_issued_at < START_SETTLE_SECONDS:
                return      # already on: iOS repeats Active=1 with every remote key
            target = self.service.power_on_activity(self.hub_id, [entry.activity_id for entry in self.inputs])
            if target is None:
                return
            await self._start(proxy, target)
            return
        if running is None:
            return
        ok = await proxy.stop_activity(running)
        log.info("homekit: hub %s power off (activity %s) accepted=%s", self.hub_id, running, ok)
        if not ok:
            self.show_activity(await self._running(proxy))

    async def _switch(self, activity_id: int) -> None:
        proxy = self.service.manager.running_proxy(self.hub_id)
        if proxy is None or activity_id not in {entry.activity_id for entry in self.inputs}:
            return
        if await self._running(proxy) == activity_id:
            return
        await self._start(proxy, activity_id)

    async def _start(self, proxy: AsyncXProxy, activity_id: int) -> None:
        self.start_issued_at = time.monotonic()
        ok = await proxy.start_activity(activity_id)
        log.info("homekit: hub %s start activity %s accepted=%s", self.hub_id, activity_id, ok)
        if ok:
            self.service.remember_activity(self.hub_id, activity_id)
        else:
            self.start_issued_at = 0.0
            self.show_activity(await self._running(proxy))

    async def _press(self, code: int, what: str) -> None:
        proxy = self.service.manager.running_proxy(self.hub_id)
        if proxy is None:
            return
        running = await self._running(proxy)
        if running is None:
            log.debug("homekit: hub %s: %s ignored, no activity running", self.hub_id, what)
            return
        ok = await proxy.send(running, code)
        log.info("homekit: hub %s: %s -> button 0x%02X on activity %s accepted=%s", self.hub_id, what, code, running, ok)


def _display_name(record: Any) -> str:
    name = (record.config.name or record.hub_name or "").strip()
    if not name:
        model = str(record.config.hub_version or "").strip()
        name = f"Sofabaton {model}".strip() if model else "Sofabaton"
    return name[:64]


def _bound_port(driver: Any) -> Optional[int]:
    server = getattr(getattr(driver, "http_server", None), "server", None)
    sockets = getattr(server, "sockets", None) or ()
    for sock in sockets:
        try:
            return int(sock.getsockname()[1])
        except (OSError, IndexError, TypeError, ValueError):
            continue
    return None


def now_iso_in(seconds: float) -> str:
    from datetime import datetime, timedelta, timezone

    return (datetime.now(timezone.utc) + timedelta(seconds=seconds)).replace(microsecond=0).isoformat()


# -- the service ---------------------------------------------------------------------


class HomeKitService:
    """Every hub's Apple Home TV, brought in line with the records."""

    def __init__(self, manager: HubManager, settings: Settings, *, advertise: bool = True,
                 driver_factory: Optional[Callable[..., Any]] = None,
                 rebuild_delay: float = REBUILD_DELAY_SECONDS,
                 callbacks: Any = None) -> None:
        from .homekit_buttons import ButtonBridge   # it imports this module

        self.manager = manager
        self.settings = settings
        self.store = HomeKitStore(settings.data_dir)
        self.advertise = advertise
        self.rebuild_delay = rebuild_delay
        self._driver_factory = driver_factory
        self._tvs: dict[str, _HubTv] = {}
        self._lock = asyncio.Lock()
        self._zeroconf: Any = None
        self._started = False
        self._tasks: set[asyncio.Task] = set()
        # The Wifi Commands bridge (homekit_buttons.py): fed by the callback
        # service's records and presses; without one there is no bridge.
        self.callbacks = callbacks
        self.bridge = ButtonBridge(self)
        self._bridge_task: Optional[asyncio.Task] = None
        manager.on_server_event(self._on_server_event)
        manager.on_hub_event(self._on_hub_event)
        manager.on_rekey(self._on_rekey)
        if callbacks is not None:
            callbacks.on_press(self._on_press)
            callbacks.on_records_changed(self._on_records_changed)

    @property
    def available(self) -> bool:
        return HOMEKIT_AVAILABLE

    @property
    def port_base(self) -> int:
        return int(self.settings.homekit_port)

    # -- lifecycle -----------------------------------------------------------

    async def start(self) -> None:
        self._started = True
        for hub_id in self.manager.ids():
            await self.ensure(hub_id)
        await self.ensure_bridge()

    async def stop(self) -> None:
        self._started = False
        for task in list(self._tasks):
            task.cancel()
        if self._bridge_task is not None:
            self._bridge_task.cancel()
            self._bridge_task = None
        async with self._lock:
            for tv in list(self._tvs.values()):
                await tv.stop()
            self._tvs.clear()
            await self.bridge.stop()

    # -- the Wifi Commands bridge (homekit_buttons.py) ------------------------

    def _button_devices(self) -> list[tuple[bool, Any]]:
        """Every Apple Home Wifi Device of every registered hub, in a stable
        order, with whether its hub is enabled."""

        from .callbacks import KIND_HOMEKIT
        from .homekit_buttons import button_device

        if not self.available or self.callbacks is None:
            return []
        devices = []
        for hub_id in sorted(self.manager.ids()):
            try:
                enabled = self.manager.record(hub_id).enabled
            except HubNotFound:
                continue
            for record in self.callbacks.records(hub_id):
                if record.kind == KIND_HOMEKIT and record.device_id is not None:
                    devices.append((enabled, button_device(hub_id, record)))
        return devices

    def desired_buttons(self) -> tuple[Any, ...]:
        """What the bridge carries: the Apple Home Wifi Devices of every
        registered hub, a disabled one's included. Dropping a switch from a
        running bridge removes it from Apple Home, and the automations that
        use its buttons with it; a disabled hub's presses cannot arrive
        anyway, so its switches stay and come back to life with the hub."""

        return tuple(device for _enabled, device in self._button_devices())

    def bridge_wanted(self) -> bool:
        """The bridge runs while any enabled hub has an Apple Home Wifi Device.
        With only disabled ones it stops: Apple Home shows their switches as
        not responding and keeps them, and their automations."""

        return any(enabled for enabled, _device in self._button_devices())

    async def ensure_bridge(self) -> None:
        """Run the bridge while it has devices; rebuild it when they changed."""

        if not self._started:
            return
        async with self._lock:
            desired = self.desired_buttons() if self.bridge_wanted() else ()
            bridge = self.bridge
            if not desired:
                if bridge.running or bridge.retry_task is not None:
                    await bridge.stop()
                return
            if bridge.running and desired == bridge.built:
                return
            if bridge.retry_task is not None and not bridge.running:
                return          # its retry runs this again
            if bridge.running:
                log.info("homekit: the Apple Home buttons changed; rebuilding the Wifi Commands bridge")
                await bridge.stop()
            await bridge.start(desired)

    def _schedule_bridge(self) -> None:
        if not self._started or self._bridge_task is not None:
            return

        async def _later() -> None:
            await asyncio.sleep(self.rebuild_delay)
            self._bridge_task = None
            await self.ensure_bridge()

        try:
            self._bridge_task = asyncio.get_running_loop().create_task(_later(), name="homekit-bridge")
        except RuntimeError:
            self._bridge_task = None

    def _on_records_changed(self, _hub_id: str) -> None:
        self._schedule_bridge()

    def _on_press(self, press: Any) -> None:
        if not self.bridge.running or press.resolution != "deployed" or not press.device_key or not press.slot:
            return
        if self.bridge.press(press.hub_id, press.device_key, int(press.slot), press.press_type == "long"):
            log.info("homekit: hub %s Wifi Device %s button %s %s press to Apple Home", press.hub_id,
                     press.device_key, press.slot, press.press_type)

    def bridge_view(self) -> Any:
        from .homekit_buttons import BRIDGE_ID, BRIDGE_NAME, HomeKitBridgeView

        bridge = self.bridge
        controllers = bridge.controllers()
        return HomeKitBridgeView(
            wanted=self.bridge_wanted(),
            running=bridge.running,
            paired=controllers > 0,
            controllers=controllers,
            name=BRIDGE_NAME,
            devices=len(bridge.built) if bridge.running else len(self.desired_buttons()),
            port=bridge.port if bridge.running else self.store.load_meta(BRIDGE_ID).get("port"),
            last_error=bridge.last_error,
            next_retry_at=bridge.next_retry_at,
        )

    def bridge_setup(self) -> Any:
        from .homekit_buttons import bridge_setup

        return bridge_setup(self.bridge)

    async def reset_bridge(self) -> None:
        """Forget every pairing of the bridge: a new identity, the same setup code."""

        from .homekit_buttons import BRIDGE_ID

        async with self._lock:
            await self.bridge.stop()
            self.store.forget_pairings(BRIDGE_ID)
        log.info("homekit: Wifi Commands bridge pairings reset")
        self.manager.emit_server_event("homekit_bridge_reset", "")
        await self.ensure_bridge()

    # -- what is wanted ------------------------------------------------------

    def wanted(self, hub_id: str) -> bool:
        if not self.available:
            return False
        try:
            record = self.manager.record(hub_id)
        except HubNotFound:
            return False
        return bool(record.enabled and (record.homekit or {}).get("tv"))

    async def ensure(self, hub_id: str) -> None:
        """Bring one hub's TV in line with its record."""

        if not self._started:
            return
        async with self._lock:
            tv = self._tvs.get(hub_id)
            if not self.wanted(hub_id):
                if tv is not None:
                    await tv.stop()
                    self._tvs.pop(hub_id, None)
                return
            if tv is None:
                tv = self._tvs[hub_id] = _HubTv(self, hub_id)
            if not tv.running and tv.retry_task is None:
                await tv.start()

    async def rebuild(self, hub_id: str) -> None:
        """The activities may have changed: restart the TV when its inputs differ."""

        if not self._started:
            return
        async with self._lock:
            tv = self._tvs.get(hub_id)
            if tv is None or not self.wanted(hub_id):
                return
            if not tv.running:
                if tv.retry_task is None:
                    await tv.start()
                return
            proxy = self.manager.running_proxy(hub_id)
            if proxy is None:
                return
            inputs = (await self.read_inputs(proxy))[:MAX_INPUTS]
            if not inputs or inputs == tv.inputs:
                return
            log.info("homekit: hub %s activities changed; rebuilding its Apple Home TV", hub_id)
            await tv.stop()
            await tv.start()

    # -- switch and pairings ---------------------------------------------------

    async def set_enabled(self, hub_id: str, enabled: bool) -> None:
        record = self.manager.record(hub_id)
        settings = dict(record.homekit or {})
        if bool(settings.get("tv")) != enabled:
            settings["tv"] = enabled
            record.homekit = settings
            self.manager.persist()
            self.manager.emit_server_event("homekit_enabled" if enabled else "homekit_disabled", hub_id)
        await self.ensure(hub_id)

    async def reset(self, hub_id: str) -> None:
        """Forget every Apple Home pairing: a new identity, the same setup code."""

        self.manager.record(hub_id)          # 404 for an unknown hub
        async with self._lock:
            tv = self._tvs.pop(hub_id, None)
            if tv is not None:
                await tv.stop()
            self.store.forget_pairings(hub_id)
        log.info("homekit: hub %s pairings reset", hub_id)
        self.manager.emit_server_event("homekit_reset", hub_id)
        await self.ensure(hub_id)

    # -- views ---------------------------------------------------------------

    def view(self, hub_id: str) -> HomeKitView:
        record = self.manager.record(hub_id)
        tv = self._tvs.get(hub_id)
        controllers = tv.controllers() if tv is not None else self.stored_controllers(hub_id)
        return HomeKitView(
            hub_id=hub_id,
            enabled=bool((record.homekit or {}).get("tv")),
            running=bool(tv and tv.running),
            waiting=bool(tv and tv.waiting),
            paired=controllers > 0,
            controllers=controllers,
            name=(tv.name if tv is not None and tv.running else None) or _display_name(record),
            inputs=len(tv.inputs) if tv is not None and tv.running else 0,
            port=tv.port if tv is not None and tv.running else self.store.load_meta(hub_id).get("port"),
            last_error=tv.last_error if tv is not None else None,
            next_retry_at=tv.next_retry_at if tv is not None else None,
        )

    def setup(self, hub_id: str) -> HomeKitSetup:
        """The setup code (made now when the TV never ran)."""

        self.manager.record(hub_id)
        meta = self.store.load_meta(hub_id)
        changed = False
        if not meta.get("setup_code"):
            meta["setup_code"], changed = generate_setup_code(), True
        if not meta.get("setup_id"):
            meta["setup_id"], changed = generate_setup_id(), True
        if changed:
            self.store.save_meta(hub_id, meta)
        return HomeKitSetup(hub_id=hub_id, setup_code=meta["setup_code"],
                            setup_uri=setup_uri(meta["setup_code"], meta["setup_id"]),
                            paired=self.view(hub_id).paired)

    def stored_controllers(self, hub_id: str) -> int:
        try:
            data = json.loads(self.store.state_file(hub_id).read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return 0
        clients = data.get("paired_clients") if isinstance(data, dict) else None
        return len(clients) if isinstance(clients, dict) else 0

    # -- helpers the runtimes use -----------------------------------------------

    def make_driver(self, *, port: int, persist_file: str, pincode: bytes) -> Any:
        if self._driver_factory is not None:
            return self._driver_factory(port=port, persist_file=persist_file, pincode=pincode)
        zeroconf = self._shared_zeroconf() if self.advertise else None
        return AccessoryDriver(loop=asyncio.get_running_loop(), port=port, persist_file=persist_file,
                               pincode=pincode, listen_address="0.0.0.0", advertise=self.advertise,
                               async_zeroconf_instance=zeroconf)

    def _shared_zeroconf(self) -> Any:
        """The server's Zeroconf; None (HAP-python makes its own) when the
        discovery service could not create one."""

        if self._zeroconf is None and self.manager.zeroconf is not None:
            self._zeroconf = _SharedZeroconf(self.manager.zeroconf)
        return self._zeroconf

    def allocate_port(self, hub_id: str, *, avoid: Iterable[int] = ()) -> int:
        """The first port from the base that no other accessory has stored and
        that nothing else holds right now (another HomeKit bridge on the same
        host, Home Assistant's included, counts up from 21063)."""

        base = self.port_base
        if base <= 0:
            return 0
        used = self.store.ports_in_use(except_hub=hub_id) | set(avoid)
        port = base
        while port in used or not port_free(port):
            port += 1
            if port > 65535:
                raise OSError(f"no free TCP port from {base} up")
        return port

    def move_port(self, owner: str, port: int) -> Optional[int]:
        """``owner``'s stored port is taken by something else: store the next
        free one and return it (None when the port is free after all, or
        ports are ephemeral). Apple Home finds an accessory over mDNS, so a
        pairing survives the move."""

        if self.port_base <= 0 or port <= 0 or port_free(port):
            return None
        new = self.allocate_port(owner, avoid={port})
        meta = self.store.load_meta(owner)
        meta["port"] = new
        self.store.save_meta(owner, meta)
        log.warning("homekit: port %s is taken by another program; %s moves to port %s", port, owner, new)
        return new

    def accessory_ports(self) -> list[dict[str, Any]]:
        """Which Apple Home accessory holds which port: each hub's TV and the
        Wifi Commands bridge, running or kept for when they run again."""

        from .homekit_buttons import BRIDGE_ID, BRIDGE_NAME

        out: list[dict[str, Any]] = []
        for owner in self.store.owners():
            stored = self.store.load_meta(owner).get("port")
            if owner == BRIDGE_ID:
                running = self.bridge is not None and self.bridge.running
                port = self.bridge.port if running else stored
                entry = {"kind": "bridge", "hub_id": None, "name": BRIDGE_NAME}
            else:
                tv = self._tvs.get(owner)
                running = tv is not None and tv.running
                port = tv.port if running and tv is not None else stored
                try:
                    name = _display_name(self.manager.record(owner))
                except HubNotFound:
                    continue
                entry = {"kind": "tv", "hub_id": owner, "name": name}
            if isinstance(port, int) and port > 0:
                out.append({**entry, "port": port, "running": running})
        return sorted(out, key=lambda e: e["port"])

    async def read_inputs(self, proxy: AsyncXProxy) -> list[TvInput]:
        st = await proxy.status()
        if not st.activities_cached:
            return []
        try:
            activities = await proxy.activities()
        except Exception:  # noqa: BLE001 - not connected yet, a refused read
            log.debug("homekit: activities not readable yet", exc_info=True)
            return []
        return [TvInput(activity_id=a.activity_id, name=str(a.name or f"Activity {a.activity_id}"))
                for a in activities]

    def power_on_activity(self, hub_id: str, choices: list[int]) -> Optional[int]:
        last = self.store.load_meta(hub_id).get("last_activity_id")
        if isinstance(last, int) and last in choices:
            return last
        return choices[0] if choices else None

    def remember_activity(self, hub_id: str, activity_id: int) -> None:
        meta = self.store.load_meta(hub_id)
        if meta.get("last_activity_id") != activity_id:
            meta["last_activity_id"] = activity_id
            self.store.save_meta(hub_id, meta)

    def remember_input_name(self, hub_id: str, activity_id: int, name: str) -> None:
        meta = self.store.load_meta(hub_id)
        names = dict(meta.get("input_names") or {})
        names[str(activity_id)] = name[:64]
        meta["input_names"] = names
        self.store.save_meta(hub_id, meta)

    # -- events --------------------------------------------------------------

    def _spawn(self, coro: Any, name: str) -> None:
        try:
            loop = asyncio.get_running_loop()
        except RuntimeError:
            coro.close()
            return
        task = loop.create_task(coro, name=name)
        self._tasks.add(task)
        task.add_done_callback(self._task_done)

    def _task_done(self, task: asyncio.Task) -> None:
        self._tasks.discard(task)
        if not task.cancelled() and task.exception() is not None:
            log.error("homekit: bringing a TV in line failed", exc_info=task.exception())

    def _on_server_event(self, hub_id: str, kind: str) -> None:
        if not self._started:
            return
        if kind == "hub_removed":
            self._spawn(self._removed(hub_id), f"homekit-removed:{hub_id}")
            self._schedule_bridge()
        elif kind in ("hub_added", "hub_enabled", "hub_disabled", "hub_rekeyed"):
            self._spawn(self.ensure(hub_id), f"homekit-ensure:{hub_id}")
            self._schedule_bridge()

    async def _removed(self, hub_id: str) -> None:
        async with self._lock:
            tv = self._tvs.pop(hub_id, None)
            if tv is not None:
                await tv.stop()
            self.store.delete(hub_id)

    def _on_rekey(self, old: str, new: str) -> None:
        # The record moved from its host id to its MAC id. A TV only runs
        # once the activities are known, which is after the first ready
        # sync, so one under the old id is rare; stop it, move the files,
        # and hub_rekeyed starts it again under the new id.
        tv = self._tvs.pop(old, None)
        self.store.rename(old, new)
        if tv is not None:
            self._spawn(tv.stop(), f"homekit-rekey:{old}")

    def _on_hub_event(self, hub_id: str, event: HubEvent) -> None:
        if not self._started:
            return
        tv = self._tvs.get(hub_id)
        if tv is None:
            return
        if event.kind == "activity_changed":
            tv.show_activity(getattr(event.payload, "activity_id", None))
        elif event.kind in ("catalog_ready", "activity_list_updated", "snapshot_changed"):
            tv.schedule_rebuild()


__all__ = [
    "HOMEKIT_AVAILABLE",
    "HomeKitService",
    "HomeKitSetup",
    "HomeKitStore",
    "HomeKitView",
    "HubTelevision",
    "REMOTE_KEYS",
    "display_order",
    "port_free",
    "generate_setup_code",
    "setup_uri",
]
