"""Wifi Commands as Apple Home buttons (server HomeKit plan, H5).

A Wifi Device of kind ``homekit`` (callbacks.py) is also a 10-button
switch in Apple Home: slot N is button N, a short press is a single
press and a long press a long press (the hub has no double press, so
Apple Home is not offered one). Every such device of every enabled hub
sits on one shared HAP bridge, "Sofabaton Wifi Commands", with its own
port, pairing and setup code; the per-hub TVs (homekit.py) stay separate.

The bridge mirrors the HTTP callback listener: it runs while any enabled
hub has a ``homekit`` device, is rebuilt (restarted, so Apple Home re-reads
it) only when that set or a device's names change, and keeps its pairing
when it stops. The presses come from the press pipeline every transport
already feeds (``CallbackService.on_press``), so nothing new runs on the hub.

State under ``<data_dir>/homekit/_bridge/``: HAP-python's file and
``meta.json`` (setup code, setup id, port, and the accessory id each
device was given, never handed out again).
"""

from __future__ import annotations

import asyncio
import logging
from dataclasses import dataclass
from typing import TYPE_CHECKING, Any, Optional

from sofabaton import WifiDeviceSpec

from . import __version__
from .homekit import (
    HOMEKIT_AVAILABLE,
    RETRY_MAX_SECONDS,
    RETRY_MIN_SECONDS,
    _bound_port,
    generate_setup_code,
    generate_setup_id,
    now_iso_in,
    setup_uri,
)

if TYPE_CHECKING:  # pragma: no cover
    from .homekit import HomeKitService

log = logging.getLogger(__name__)

try:
    from pyhap.accessory import Accessory, Bridge
    from pyhap.const import CATEGORY_BRIDGE, CATEGORY_PROGRAMMABLE_SWITCH
except ImportError:  # pragma: no cover - only without the dependency
    Accessory = object  # type: ignore[assignment,misc]
    Bridge = object  # type: ignore[assignment,misc]
    CATEGORY_BRIDGE = 2
    CATEGORY_PROGRAMMABLE_SWITCH = 15

BRIDGE_ID = "_bridge"
BRIDGE_NAME = "Sofabaton Wifi Commands"
BUTTONS = 10
SINGLE_PRESS = 0
LONG_PRESS = 2
# iOS refuses accessory id 7 on a bridge (HAP-python skips it the same way).
_AID_SKIPPED = {1, 7}


@dataclass(frozen=True)
class ButtonDevice:
    """One ``homekit`` Wifi Device as the bridge shows it."""

    hub_id: str
    key: str
    name: str
    labels: tuple[str, ...]

    @property
    def ref(self) -> str:
        return f"{self.hub_id}/{self.key}"


def button_device(hub_id: str, record: Any) -> ButtonDevice:
    spec = WifiDeviceSpec.from_dict(record.spec).normalized()
    labels = [str(slot.label) for slot in spec.slots][:BUTTONS]
    labels += [f"Button {n}" for n in range(len(labels) + 1, BUTTONS + 1)]
    return ButtonDevice(hub_id=hub_id, key=record.key, name=str(spec.name)[:64], labels=tuple(labels))


class WifiButtons(Accessory):  # type: ignore[misc,valid-type]
    """A Wifi Device as a stateless 10-button switch."""

    category = CATEGORY_PROGRAMMABLE_SWITCH

    def __init__(self, driver: Any, device: ButtonDevice, *, aid: int) -> None:
        super().__init__(driver, device.name, aid=aid)
        self.set_info_service(firmware_revision=__version__, manufacturer="Sofabaton", model="Wifi Commands",
                              serial_number=device.ref)
        label = self.add_preload_service("ServiceLabel", unique_id="labels")
        label.configure_char("ServiceLabelNamespace", value=1)           # Arabic numerals
        self.events: list[Any] = []
        for index, name in enumerate(device.labels, start=1):
            button = self.add_preload_service("StatelessProgrammableSwitch", ["Name", "ServiceLabelIndex"],
                                              unique_id=f"slot-{index}")
            button.configure_char("Name", value=name[:64])
            button.configure_char("ServiceLabelIndex", value=index)
            # Controllers group the buttons through this link (HA's HomeKit Controller makes no
            # event entities for unlinked labelled switches); HA's own HomeKit Bridge links them too.
            button.add_linked_service(label)
            self.events.append(button.configure_char(
                "ProgrammableSwitchEvent", value=SINGLE_PRESS,
                valid_values={"SinglePress": SINGLE_PRESS, "LongPress": LONG_PRESS}))

    def press(self, slot: int, long: bool) -> bool:
        if not 1 <= slot <= len(self.events):
            return False
        self.events[slot - 1].set_value(LONG_PRESS if long else SINGLE_PRESS)
        return True


class _SofabatonBridge(Bridge):  # type: ignore[misc,valid-type]
    def setup_message(self) -> None:
        """No setup code on stdout (see HubTelevision.setup_message)."""

        log.info("homekit: %s is not paired yet; its setup code is in the control panel", self.display_name)


@dataclass(frozen=True)
class HomeKitBridgeView:
    """``GET /server/homekit``: the shared bridge of Apple Home buttons.

    ``wanted`` while any enabled hub has an Apple Home Wifi Device;
    ``running`` once it is bound and advertised. ``devices`` counts the
    Wifi Devices on it. The pairing survives the bridge stopping."""

    wanted: bool
    running: bool
    paired: bool
    controllers: int
    name: str
    devices: int
    port: Optional[int]
    last_error: Optional[str]
    next_retry_at: Optional[str]


@dataclass(frozen=True)
class HomeKitBridgeSetup:
    """``GET /server/homekit/setup``: the bridge's setup code and QR payload."""

    setup_code: str
    setup_uri: str
    paired: bool


class ButtonBridge:
    """The running bridge; built from ``HomeKitService.desired_buttons()``."""

    def __init__(self, service: "HomeKitService") -> None:
        self.service = service
        self.driver: Any = None
        self.bridge: Any = None
        self.built: tuple[ButtonDevice, ...] = ()
        self.accessories: dict[tuple[str, str], WifiButtons] = {}
        self.port: Optional[int] = None
        self.last_error: Optional[str] = None
        self.next_retry_at: Optional[str] = None
        self.retry_delay = RETRY_MIN_SECONDS
        self.retry_task: Optional[asyncio.Task] = None

    @property
    def running(self) -> bool:
        return self.driver is not None

    def controllers(self) -> int:
        if self.driver is not None:
            return len(self.driver.state.paired_clients)
        return self.service.stored_controllers(BRIDGE_ID)

    def ensure_meta(self) -> dict[str, Any]:
        store = self.service.store
        meta = store.load_meta(BRIDGE_ID)
        changed = False
        if not meta.get("setup_code"):
            meta["setup_code"], changed = generate_setup_code(), True
        if not meta.get("setup_id"):
            meta["setup_id"], changed = generate_setup_id(), True
        if changed:
            store.save_meta(BRIDGE_ID, meta)
        return meta

    async def start(self, devices: tuple[ButtonDevice, ...]) -> bool:
        store = self.service.store
        meta = self.ensure_meta()
        port = meta.get("port")
        if not isinstance(port, int) or (port <= 0 and self.service.port_base > 0):
            port = meta["port"] = self.service.allocate_port(BRIDGE_ID)
        aids: dict[str, int] = {str(k): int(v) for k, v in (meta.get("aids") or {}).items()}
        next_aid = int(meta.get("next_aid") or 2)
        store.hub_dir(BRIDGE_ID).mkdir(parents=True, exist_ok=True)
        try:
            driver = self.service.make_driver(port=port, persist_file=str(store.state_file(BRIDGE_ID)),
                                              pincode=meta["setup_code"].encode("ascii"))
            driver.state.setup_id = meta["setup_id"]
            bridge = _SofabatonBridge(driver, BRIDGE_NAME)
            bridge.set_info_service(firmware_revision=__version__, manufacturer="Sofabaton",
                                    model="sofabaton-x-server", serial_number="wifi-commands")
            accessories: dict[tuple[str, str], WifiButtons] = {}
            for device in devices:
                aid = aids.get(device.ref)
                if aid is None:
                    while next_aid in _AID_SKIPPED or next_aid in aids.values():
                        next_aid += 1
                    aid = aids[device.ref] = next_aid
                    next_aid += 1
                accessory = WifiButtons(driver, device, aid=aid)
                bridge.add_accessory(accessory)
                accessories[(device.hub_id, device.key)] = accessory
            driver.add_accessory(bridge)
            await driver.async_start()
        except Exception as err:  # noqa: BLE001 - a bind error, a bad state file
            self.last_error = str(err) or repr(err)
            log.warning("homekit: the Wifi Commands bridge could not start on port %s: %s", port, self.last_error)
            if isinstance(err, OSError):
                self.service.move_port(BRIDGE_ID, port)          # the retry binds the new one
            self._schedule_retry()
            return False
        meta = store.load_meta(BRIDGE_ID)
        meta["port"], meta["aids"], meta["next_aid"] = port, aids, next_aid
        store.save_meta(BRIDGE_ID, meta)
        self.driver, self.bridge, self.built, self.accessories = driver, bridge, devices, accessories
        self.port = _bound_port(driver) or port
        self.last_error, self.next_retry_at, self.retry_delay = None, None, RETRY_MIN_SECONDS
        self._cancel_retry()
        log.info("homekit: Wifi Commands bridge on port %s with %d device(s) (%s)", self.port, len(devices),
                 "paired" if driver.state.paired else "not paired")
        return True

    async def stop(self) -> None:
        self._cancel_retry()
        driver, self.driver, self.bridge, self.accessories, self.built = self.driver, None, None, {}, ()
        if driver is not None:
            try:
                await driver.async_stop()
            except Exception:  # noqa: BLE001
                log.exception("homekit: the Wifi Commands bridge did not stop cleanly")
            log.info("homekit: Wifi Commands bridge stopped")

    def press(self, hub_id: str, key: str, slot: int, long: bool) -> bool:
        accessory = self.accessories.get((hub_id, key))
        return bool(accessory and accessory.press(slot, long))

    def _schedule_retry(self) -> None:
        self._cancel_retry()
        delay = self.retry_delay
        self.retry_delay = min(self.retry_delay * 2, RETRY_MAX_SECONDS)
        self.next_retry_at = now_iso_in(delay)

        async def _retry() -> None:
            await asyncio.sleep(delay)
            self.retry_task = None
            await self.service.ensure_bridge()

        self.retry_task = asyncio.get_running_loop().create_task(_retry(), name="homekit-bridge-retry")

    def _cancel_retry(self) -> None:
        if self.retry_task is not None:
            self.retry_task.cancel()
            self.retry_task = None


def bridge_setup(bridge: ButtonBridge) -> HomeKitBridgeSetup:
    meta = bridge.ensure_meta()
    return HomeKitBridgeSetup(setup_code=meta["setup_code"],
                              setup_uri=setup_uri(meta["setup_code"], meta["setup_id"], CATEGORY_BRIDGE),
                              paired=bridge.controllers() > 0)


__all__ = [
    "BRIDGE_ID",
    "BRIDGE_NAME",
    "HOMEKIT_AVAILABLE",
    "ButtonBridge",
    "ButtonDevice",
    "HomeKitBridgeSetup",
    "HomeKitBridgeView",
    "WifiButtons",
    "bridge_setup",
    "button_device",
]
