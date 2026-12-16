"""Assemble a Harmony backup's devices into a devices-only hub_bundle (Harmony import, H3).

:func:`build_harmony_import` takes a read :class:`~.harmony_backup.HarmonyBackup`
and the target hub's model and returns a :class:`HarmonyImport`: a ``hub_bundle``
whose devices are ordinary ``device_backup`` payloads for a merge restore, and a
conversion summary for each device and command.

Per IR device:

* **device**: :func:`~.device_class_profiles.build_empty_device_block` (the Add
  device shape), named after the Harmony device and branded with its maker;
* **commands**: every command that renders (H2) as a raw IR payload, in Harmony's
  order, ids from 1 up to :data:`MAX_COMMAND_ID`, Harmony's names kept (plan D4)
  and only fitted to the hub's limits;
* **power**: discrete or toggle sequences as the hub's ``POWER_ON`` / ``POWER_OFF``
  device macros (both always written), Harmony's waits as delay rows and its
  power-on delay as the trailing delay of ``POWER_ON``; idle mode 1 ("turn off
  when idle"), or 4 ("don't control power") for an always-on device;
* **inputs**: direct-select inputs as the input list (direct mode), in Harmony's
  order;
* **keys**: known command types bound to the hub's device-mode keys, per model
  (plan D3).

Network devices (:mod:`.harmony_network`):

* **Roku** (``wifi_roku``): each command's ECP key, as the keycode names it;
* **Sonos** (``wifi_sonos``): the UPnP action for each Harmony action (``Mute``
  becomes a mute and an unmute; repeat, shuffle, crossfade and off are skipped);
* **Hue** (``wifi_hue``, one device per bridge in the automation config): all
  lights on and off, each scene, and per light on, off, brighter and dimmer.

They need what a backup cannot hold: a Roku's or Sonos's current address, a Hue
app key from pairing. :attr:`HarmonyImport.needs` lists them; the device joins
the bundle once the ``answers`` give it.

Bluetooth is not imported, activities never are. The bundle holds device data
only: nothing from the backup's secrets (a Hue key comes from pairing).

Provisional API: not exported from the package root yet.
"""

from __future__ import annotations

import ipaddress
import math
import unicodedata
from dataclasses import dataclass, field, replace
from typing import Any, Mapping, Optional

from .bundle_validation import validate_new_entity_name
from .device_class_profiles import MAX_DEVICE_NAME_LEN, build_empty_device_block, supported_create_classes
from .harmony_backup import HarmonyBackup, HarmonyDevice, HarmonyPower, HueBridge, PowerStep
from .harmony_ir import RenderedDevice, render_backup
from .harmony_network import (
    SSDP_TARGET_ROKU,
    SSDP_TARGET_SONOS,
    hue_bridge_commands,
    hue_bridge_host,
    network_action,
    roku_command,
    sonos_commands,
    usn_key,
)
from .harmony_templates import HttpTemplate, template_for
from .backup_export import PAYLOAD_PROFILE_FULL
from .hub_versions import (
    DEVICE_BACKUP_SCHEMA_VERSION,
    HUB_BUNDLE_SCHEMA_VERSION,
    HUB_VERSION_X1,
    HUB_VERSION_X1S,
    HUB_VERSION_X2,
)
from .payloads import IrPayload, NetworkCommand
from .protocol_const import (
    DEVICE_CLASS_IR,
    DEVICE_CLASS_WIFI_HUE,
    DEVICE_CLASS_WIFI_IP,
    DEVICE_CLASS_WIFI_ROKU,
    DEVICE_CLASS_WIFI_SONOS,
    X2_NUMPAD_BUTTON_CODES,
    ButtonName,
)

#: Highest command id an import assigns: 0xC5-0xC7 name a device's input and
#: power sequences in activity steps, so ids stop below them. No hub device seen
#: on our benches goes past 122.
MAX_COMMAND_ID = 0xC4
#: Input labels: 20 ASCII bytes on X1, 20 UTF-16 units on X1S/X2.
MAX_INPUT_NAME_LEN = 20
#: Macro waits and holds are counted in 0.5 s units, one byte each.
STEP_UNIT_MS = 500
MAX_STEP_UNITS = 0xFF
#: A press held at least this long becomes a hold (``duration``); shorter is a tap.
MIN_HOLD_MS = 250

POWER_ON_BUTTON = ButtonName.POWER_ON
POWER_OFF_BUTTON = ButtonName.POWER_OFF
DELAY_COMMAND_ID = 0xFF
#: Idle-behaviour bytes (the device editor's "Automatic power control").
IDLE_AUTO_OFF = 1
IDLE_DISABLED = 4

_MODELS = (HUB_VERSION_X1, HUB_VERSION_X1S, HUB_VERSION_X2)
#: H1 device outcomes with a network class, and how to find the device.
_NETWORK_CLASSES = {
    "network:roku": (DEVICE_CLASS_WIFI_ROKU, SSDP_TARGET_ROKU),
    "network:sonos": (DEVICE_CLASS_WIFI_SONOS, SSDP_TARGET_SONOS),
}
#: Device outcomes a template may turn into a Wifi device (IR, or IP-only in Harmony).
_TEMPLATE_OUTCOMES = ("ir", "skip:unsupported_transport", "skip:no_importable_commands")
#: The name a Hue bridge's device gets (a number added for a second bridge).
HUE_BRIDGE_NAME = "Philips Hue"
_X2_ONLY_KEYS = {ButtonName.EXIT, ButtonName.DVR, ButtonName.PLAY, ButtonName.GUIDE, *X2_NUMPAD_BUTTON_CODES}

#: Device-mode keys and the Harmony command types that fill them, best first. A
#: type is matched case- and punctuation-insensitively against ``CommandTypeId``,
#: then against the command's name.
KEY_COMMANDS: dict[int, tuple[str, ...]] = {
    ButtonName.UP: ("DirectionUp",),
    ButtonName.DOWN: ("DirectionDown",),
    ButtonName.LEFT: ("DirectionLeft",),
    ButtonName.RIGHT: ("DirectionRight",),
    ButtonName.OK: ("Select", "OK", "Enter"),
    ButtonName.HOME: ("Home",),
    ButtonName.BACK: ("Back", "Return", "PreviousChannel"),
    ButtonName.MENU: ("Menu", "SmartHub", "Setup"),
    ButtonName.VOL_UP: ("VolumeUp",),
    ButtonName.VOL_DOWN: ("VolumeDown",),
    ButtonName.MUTE: ("Mute",),
    ButtonName.CH_UP: ("ChannelUp", "PageUp"),
    ButtonName.CH_DOWN: ("ChannelDown", "PageDown"),
    ButtonName.REW: ("Rewind", "SkipBackward", "SkipBack"),
    ButtonName.FWD: ("FastForward", "SkipForward"),
    ButtonName.RED: ("Red",),
    ButtonName.GREEN: ("Green",),
    ButtonName.YELLOW: ("Yellow",),
    ButtonName.BLUE: ("Blue",),
    # X2 only.
    ButtonName.EXIT: ("Exit",),
    ButtonName.GUIDE: ("Guide",),
    ButtonName.DVR: ("DVR", "Recordings", "Record"),
    ButtonName.PLAY: ("Play", "PlayPause"),
    ButtonName.NUM_ENTER: ("NumberEnter", "Enter"),
    ButtonName.NUM_DASH: ("Dash", "Hyphen", "NumberDash"),
    **{code: (f"Number{n}",) for n, code in zip((1, 2, 3, 4, 5, 6, 7, 8, 9, 0), X2_NUMPAD_BUTTON_CODES[:10], strict=True)},
}
#: The X1/X1S play key is play/pause; the X2 has both.
_PAUSE_X1 = ("PlayPause", "Pause", "Play")
_PAUSE_X2 = ("Pause", "PlayPause")


# --------------------------------------------------------------------------
# Report
# --------------------------------------------------------------------------


@dataclass(frozen=True)
class CommandReport:
    """``outcome``: ``imported``, ``over_limit`` (past :data:`MAX_COMMAND_ID`), or the
    renderer's or reader's reason it is not (``unrenderable:unknown_protocol``,
    ``drop:bluetooth``, ``malformed:keycode`` ...)."""

    harmony_name: str
    outcome: str
    command_id: Optional[int] = None
    name: Optional[str] = None

    def to_dict(self) -> dict[str, Any]:
        out: dict[str, Any] = {"harmony_name": self.harmony_name, "outcome": self.outcome}
        if self.command_id is not None:
            out["command_id"] = self.command_id
        if self.name is not None and self.name != self.harmony_name:
            out["name"] = self.name
        return out


@dataclass(frozen=True)
class InputReport:
    """``outcome``: ``imported``, or why not (the reader's ``skip:`` reasons,
    ``skip:command_not_imported``)."""

    harmony_name: str
    outcome: str
    name: Optional[str] = None
    command: Optional[str] = None
    dropped: tuple[str, ...] = ()

    def to_dict(self) -> dict[str, Any]:
        out: dict[str, Any] = {"harmony_name": self.harmony_name, "outcome": self.outcome}
        if self.name is not None and self.name != self.harmony_name:
            out["name"] = self.name
        if self.command:
            out["command"] = self.command
        if self.dropped:
            out["dropped"] = list(self.dropped)
        return out


@dataclass(frozen=True)
class DeviceReport:
    """``outcome``: ``imported`` (in the bundle), ``needs`` (a network device waiting
    for an answer, see :class:`Need`) or ``skipped``; ``reason`` is the device class
    or why it was skipped."""

    harmony_name: str
    outcome: str
    reason: str
    name: Optional[str] = None
    source_device_id: Optional[int] = None
    commands: tuple[CommandReport, ...] = ()
    power: Mapping[str, Any] = field(default_factory=dict)
    inputs: tuple[InputReport, ...] = ()
    keys: Mapping[str, str] = field(default_factory=dict)
    notes: tuple[str, ...] = ()
    # Keep a receiver's setup attached to its row even after applying HTTP.
    offer: Optional[Offer] = None
    ip: Optional[str] = None
    port: Optional[int] = None

    @property
    def imported_commands(self) -> int:
        return sum(1 for c in self.commands if c.outcome == "imported")

    def to_dict(self) -> dict[str, Any]:
        out: dict[str, Any] = {"harmony_name": self.harmony_name, "outcome": self.outcome, "reason": self.reason}
        if self.name is not None:
            out["name"] = self.name
        if self.source_device_id is not None:
            out["source_device_id"] = self.source_device_id
        if self.commands:
            out["commands"] = [c.to_dict() for c in self.commands]
        if self.power:
            out["power"] = dict(self.power)
        if self.inputs:
            out["inputs"] = [i.to_dict() for i in self.inputs]
        if self.keys:
            out["keys"] = dict(self.keys)
        if self.offer:
            out["offer"] = self.offer.to_dict()
        if self.ip:
            out["ip"] = self.ip
        if self.port:
            out["port"] = self.port
        if self.notes:
            out["notes"] = list(self.notes)
        return out


@dataclass(frozen=True)
class Need:
    """Something only the user's network can tell, keyed by ``id`` in the answers:

    * ``device_ip``: a Roku's or Sonos's address. ``usn`` names the unit and
      ``ssdp_target`` finds it (:func:`~.harmony_network.ssdp_search` then
      :func:`~.harmony_network.match_usn`); otherwise the user picks or types it.
      Answer ``{"ip": "192.0.2.5"}``.
    * ``hue_key``: a Hue bridge's app key, from
      :func:`~.harmony_network.pair_hue` after the link button. ``ip`` is the
      bridge's address from the backup (None when unusable). Answer
      ``{"app_key": ..., "ip": ...}`` (``ip`` optional when known).
    """

    id: str
    kind: str
    device: str
    device_class: str
    usn: Optional[str] = None
    ssdp_target: Optional[str] = None
    ip: Optional[str] = None

    def to_dict(self) -> dict[str, Any]:
        return {k: v for k, v in self.__dict__.items() if v is not None}


@dataclass(frozen=True)
class Offer:
    """Network control a template offers for a device Harmony drove by IR (or by
    IP). A receiver with importable IR commands defaults to IR. A receiver
    without them (a network-only model, or one whose IR codes the importer
    cannot send) needs an address before import. An answer by ``id`` (``{"ip": ..., "port": ...}``,
    port optional) selects HTTP. The user chooses an address from the
    candidates found with ``ssdp_target`` or supplies it manually."""

    id: str
    device: str
    family: str
    title: str
    port: int
    matched: int
    total: int
    ssdp_target: str
    note: str = ""
    has_ir: bool = True

    def to_dict(self) -> dict[str, Any]:
        return {k: v for k, v in self.__dict__.items() if v not in (None, "")}


@dataclass(frozen=True)
class HarmonyImport:
    """The devices-only ``hub_bundle``, what became of every Harmony device, and
    what the network devices still need."""

    hub_version: str
    bundle: Mapping[str, Any]
    devices: tuple[DeviceReport, ...]
    needs: tuple[Need, ...] = ()
    offers: tuple[Offer, ...] = ()

    def summary(self) -> dict[str, int]:
        imported = [d for d in self.devices if d.outcome == "imported"]
        return {
            "devices_imported": len(imported),
            "devices_needing_answers": sum(1 for d in self.devices if d.outcome == "needs"),
            "devices_skipped": sum(1 for d in self.devices if d.outcome == "skipped"),
            "commands_imported": sum(d.imported_commands for d in imported),
            "commands_not_imported": sum(1 for d in imported for c in d.commands if c.outcome != "imported"),
        }

    def to_dict(self) -> dict[str, Any]:
        return {"hub_version": self.hub_version, "summary": self.summary(),
                "devices": [d.to_dict() for d in self.devices], "needs": [n.to_dict() for n in self.needs],
                "offers": [o.to_dict() for o in self.offers]}


# --------------------------------------------------------------------------
# Names
# --------------------------------------------------------------------------

_PUNCTUATION = set(" !\"#$%&'()*+,-./:;<=>?@[\\]^_`{|}~")


def _allowed(char: str, model: str) -> bool:
    if model == HUB_VERSION_X1:
        return char.isascii() and (char.isalnum() or char == " ")
    return char in _PUNCTUATION or unicodedata.category(char)[:1] in {"L", "N", "M"}


def _cut_units(text: str, limit: int) -> str:
    """At most ``limit`` UTF-16 units, never splitting a surrogate pair."""

    out, units = [], 0
    for char in text:
        width = 2 if ord(char) > 0xFFFF else 1
        if units + width > limit:
            break
        out.append(char)
        units += width
    return "".join(out)


def fit_name(text: str, model: str, limit: int = MAX_DEVICE_NAME_LEN) -> str:
    """A name the hub stores as given: characters it cannot store become spaces
    (X1 first folds accents to ASCII), runs of spaces collapse, and the result is
    cut to ``limit`` UTF-16 units. Empty when nothing is left."""

    value = unicodedata.normalize("NFC", str(text or ""))
    if model == HUB_VERSION_X1:
        value = unicodedata.normalize("NFKD", value).encode("ascii", "ignore").decode("ascii")
    value = "".join(c if _allowed(c, model) else " " for c in value)
    value = " ".join(value.split())
    return _cut_units(value, limit).rstrip()


def _unique(name: str, taken: set[str], model: str, limit: int) -> str:
    """``name``, or ``name 2``, ``name 3`` ... cut to fit, unique case-insensitively."""

    if name.casefold() not in taken:
        taken.add(name.casefold())
        return name
    n = 2
    while True:
        suffix = f" {n}"
        candidate = _cut_units(name, limit - len(suffix)).rstrip() + suffix
        if candidate.casefold() not in taken:
            taken.add(candidate.casefold())
            return candidate
        n += 1


# --------------------------------------------------------------------------
# Assembly
# --------------------------------------------------------------------------


def _key(text: str) -> str:
    return "".join(c for c in str(text or "").casefold() if c.isalnum())


def _units_up(ms: int) -> int:
    return math.ceil(ms / STEP_UNIT_MS)


class _Device:
    """Builds one device's payload and report: an IR device from its renderings,
    a Roku or Sonos from its network keycodes, a Hue bridge from its lights and
    scenes."""

    def __init__(self, device: HarmonyDevice, model: str, source_id: int, name: str, device_class: str, *,
                 rendered: Optional[RenderedDevice] = None, ip: Optional[str] = None,
                 bridge: Optional[HueBridge] = None, app_key: Optional[str] = None,
                 template: Optional[HttpTemplate] = None, port: Optional[int] = None) -> None:
        self.device = device
        self.model = model
        self.source_id = source_id
        self.name = name
        self.device_class = device_class
        self.rendered = rendered
        self.ip = ip
        self.bridge = bridge
        self.app_key = app_key
        self.template = template
        self.port = port
        self.paths: dict[str, int] = {}  # template request path -> command id
        self.notes: list[str] = []
        self.rows: list[dict[str, Any]] = []
        self.ids: dict[str, int] = {}  # Harmony command name -> command id
        self.labels: dict[int, str] = {}
        self._taken: set[str] = set()

    # -- commands ----------------------------------------------------------

    def _add(self, reports: list[CommandReport], harmony_name: str, label: str, row_for) -> None:
        """Add one hub command (``row_for(command_id, label)`` builds its row)."""

        next_id = len(self.rows) + 1
        if next_id > MAX_COMMAND_ID:
            reports.append(CommandReport(harmony_name, "over_limit"))
            return
        label = _unique(fit_name(label, self.model) or f"Command {next_id}", self._taken, self.model,
                        MAX_DEVICE_NAME_LEN)
        row = row_for(next_id, label)
        row["restore_data"].pop("new", None)  # a restore bundle, not an editor add
        self.rows.append(row)
        self.ids.setdefault(harmony_name, next_id)
        self.labels[next_id] = label
        reports.append(CommandReport(harmony_name, "imported", next_id, label))

    def commands(self) -> list[CommandReport]:
        reports: list[CommandReport] = []
        if self.device_class == DEVICE_CLASS_IR:
            assert self.rendered is not None
            for command, rendering in zip(self.device.commands, self.rendered.renderings, strict=True):
                if rendering is None or not rendering.renders:
                    reports.append(CommandReport(command.name, rendering.outcome if rendering is not None else command.outcome))
                    continue
                payload = IrPayload.from_raw_timings(rendering.timings_us, rendering.carrier_hz)
                self._add(reports, command.name, command.name, payload.to_command_row)
        elif self.template is not None:
            self._template_commands(reports)
        elif self.device_class == DEVICE_CLASS_WIFI_HUE:
            assert self.bridge is not None and self.app_key
            for name, network_command in hue_bridge_commands(self.bridge, self.app_key):
                self._add(reports, name, name, network_command.to_command_row)
        else:
            sonos = self.device_class == DEVICE_CLASS_WIFI_SONOS
            for command in self.device.commands:
                action = network_action(command) if command.outcome.startswith("network:") else None
                if action is None:
                    reports.append(CommandReport(command.name, command.outcome if not command.outcome.startswith(
                        "network:") else "malformed:keycode"))
                    continue
                if not sonos:
                    self._add(reports, command.name, command.name, roku_command(action).to_command_row)
                    continue
                built, reason = sonos_commands(action, command.name, usn=self.device.usn)
                if reason:
                    reports.append(CommandReport(command.name, f"skip:{reason}"))
                for label, network_command in built:
                    self._add(reports, command.name, label, network_command.to_command_row)
        return reports

    def _http(self, reports: list[CommandReport], harmony_name: str, label: str, path: str) -> None:
        assert self.ip and self.port
        if path in self.paths:
            self.ids.setdefault(harmony_name, self.paths[path])
            reports.append(CommandReport(harmony_name, "imported", self.paths[path], self.labels[self.paths[path]]))
            return
        command = NetworkCommand.http(host=self.ip, port=self.port, method="GET", path=path)
        before = len(self.rows)
        self._add(reports, harmony_name, label, command.to_command_row)
        if len(self.rows) > before:
            self.paths[path] = len(self.rows)

    def _template_commands(self, reports: list[CommandReport]) -> None:
        """Each Harmony command the template knows, with Harmony's name; then the
        template's power commands, so power works for a toggle-only device too."""

        assert self.template is not None
        for command in self.device.commands:
            template_command = self.template.match(command)
            if template_command is None:
                reports.append(CommandReport(command.name, "skip:not_in_template"))
                continue
            self._http(reports, command.name, command.name, template_command.path)
            for label, path in template_command.also:
                self._http(reports, command.name, label, path)
        for name in (self.template.power_on, self.template.power_off):
            template_command = self.template.command(name)
            if template_command is not None and template_command.path not in self.paths:
                self._http([], name, name, template_command.path)
                if template_command.path in self.paths:
                    self.notes.append(f"added {name} from the network template")

    def _id(self, name: Optional[str]) -> Optional[int]:
        if not name:
            return None
        if name in self.ids:
            return self.ids[name]
        folded = name.casefold()
        return next((cid for n, cid in self.ids.items() if n.casefold() == folded), None)

    # -- power -------------------------------------------------------------

    def _steps(self, steps: tuple[PowerStep, ...], where: str) -> Optional[list[dict[str, Any]]]:
        """Macro steps for a Harmony sequence; None when a press cannot be sent."""

        out: list[dict[str, Any]] = []
        for step in steps:
            if step.command:
                command_id = self._id(step.command)
                if command_id is None:
                    return None
                hold = 0
                if step.press_ms and step.press_ms >= MIN_HOLD_MS:
                    hold = min(MAX_STEP_UNITS, round(step.press_ms / STEP_UNIT_MS))
                out.append({"command_id": command_id, "duration": hold, "delay": 0xFF})
            elif step.delay_ms:
                self._wait(out, step.delay_ms, where)
        return out

    def _wait(self, out: list[dict[str, Any]], delay_ms: int, where: str) -> None:
        """Append a wait: merged into a wait right before it, dropped (and noted)
        when nothing precedes it, capped at one byte of 0.5 s units."""

        if not out:
            self.notes.append(f"{where}: a {delay_ms} ms wait before the first press was left out")
            return
        if out[-1]["command_id"] == DELAY_COMMAND_ID:
            units = out[-1]["delay"] + _units_up(delay_ms)
            out.pop()
        else:
            units = _units_up(delay_ms)
        if units > MAX_STEP_UNITS:
            self.notes.append(f"{where}: a wait was shortened to {MAX_STEP_UNITS * STEP_UNIT_MS / 1000:g} s")
            units = MAX_STEP_UNITS
        out.append({"command_id": DELAY_COMMAND_ID, "duration": 0xFF, "delay": units})

    def power(self) -> tuple[list[dict[str, Any]], Optional[int], dict[str, Any]]:
        """``(macros, idle_behavior, report)``."""

        power = self.device.power
        if self.template is not None:
            on_command = self.template.command(self.template.power_on)
            off_command = self.template.command(self.template.power_off)
            if on_command and off_command and on_command.path in self.paths and off_command.path in self.paths:
                on = [{"command_id": self.paths[on_command.path], "duration": 0, "delay": 0xFF}]
                if power.power_on_delay_ms:
                    self._wait(on, power.power_on_delay_ms, "power on")
                off = [{"command_id": self.paths[off_command.path], "duration": 0, "delay": 0xFF}]
                macros = [{"button_id": POWER_ON_BUTTON, "name": "POWER_ON", "steps": on},
                          {"button_id": POWER_OFF_BUTTON, "name": "POWER_OFF", "steps": off}]
                return macros, IDLE_AUTO_OFF, {"style": "discrete", "imported": True, "from": "template"}
        report: dict[str, Any] = {"style": power.style}
        if power.style == "always_on":
            report["imported"] = True
            return [], IDLE_DISABLED, report
        if power.style == "none":
            report["imported"] = False
            report["reason"] = "no power commands"
            return [], None, report
        on_steps, off_steps = (power.on, power.off) if power.style == "discrete" else (power.toggle, power.toggle)
        on = self._steps(on_steps, "power on")
        off = self._steps(off_steps, "power off")
        if on is None or off is None:
            report["imported"] = False
            report["reason"] = "a power command is not imported"
            return [], None, report
        if power.power_on_delay_ms:
            if on:
                self._wait(on, power.power_on_delay_ms, "power on")
            else:
                self.notes.append("power on: the power-on delay has no press to follow and was left out")
        for where, steps in (("power on", on), ("power off", off)):
            if not steps:
                self.notes.append(f"{where}: Harmony's sequence has no press, so it sends nothing")
        report["imported"] = True
        macros = [
            {"button_id": POWER_ON_BUTTON, "name": "POWER_ON", "steps": on},
            {"button_id": POWER_OFF_BUTTON, "name": "POWER_OFF", "steps": off},
        ]
        return macros, IDLE_AUTO_OFF, report

    # -- inputs ------------------------------------------------------------

    def inputs(self) -> tuple[list[dict[str, Any]], list[InputReport]]:
        entries: list[dict[str, Any]] = []
        reports: list[InputReport] = []
        taken: set[str] = set()
        for item in self.device.inputs:
            if item.outcome not in ("direct", "last_command"):
                reports.append(InputReport(item.name, item.outcome))
                continue
            command_id = self._id(item.command)
            if command_id is None:
                reports.append(InputReport(item.name, "skip:command_not_imported", command=item.command))
                continue
            label = fit_name(item.name, self.model, MAX_INPUT_NAME_LEN) or self.labels[command_id][:MAX_INPUT_NAME_LEN]
            label = _unique(label, taken, self.model, MAX_INPUT_NAME_LEN)
            entries.append({"command_id": command_id, "name": label})
            reports.append(InputReport(item.name, "imported", label, item.command, item.dropped))
        return entries, reports

    # -- keys --------------------------------------------------------------

    def keys(self) -> tuple[list[dict[str, Any]], dict[str, str]]:
        by_type: dict[str, int] = {}
        by_name: dict[str, int] = {}
        for command in self.device.commands:
            command_id = self.ids.get(command.name)
            if command_id is None:
                continue
            if command.type_id:
                by_type.setdefault(_key(command.type_id), command_id)
            by_name.setdefault(_key(command.name), command_id)
        wanted = dict(KEY_COMMANDS)
        wanted[ButtonName.PAUSE] = _PAUSE_X2 if self.model == HUB_VERSION_X2 else _PAUSE_X1
        rows: list[dict[str, Any]] = []
        report: dict[str, str] = {}
        for button, types in sorted(wanted.items()):
            if button in _X2_ONLY_KEYS and self.model != HUB_VERSION_X2:
                continue
            command_id = next((by_type[_key(t)] for t in types if _key(t) in by_type), None)
            if command_id is None:
                command_id = next((by_name[_key(t)] for t in types if _key(t) in by_name), None)
            if command_id is None:
                continue
            button_name = _button_name(button)
            rows.append({"button_id": button, "button_name": button_name, "command_id": command_id,
                         "command_name": self.labels[command_id], "long_press_command_id": None})
            report[button_name] = self.labels[command_id]
        return rows, report

    # -- payload -----------------------------------------------------------

    def build(self) -> tuple[dict[str, Any], DeviceReport]:
        command_reports = self.commands()
        macros, idle, power_report = self.power()
        entries, input_reports = self.inputs()
        bindings, key_report = self.keys()
        block = build_empty_device_block(self.name, self.device_class, hub_version=self.model)
        block["device_id"] = self.source_id
        block["brand"] = fit_name(self.device.manufacturer, self.model)
        if self.template is not None:
            self.notes.append(f"network control: {self.template.title}"
                              + (f" ({self.template.note})" if self.template.note else ""))
        if self.ip and self.device_class != DEVICE_CLASS_WIFI_IP:
            block["ip_address"] = self.ip
            block["channel"] = int(self.ip.rsplit(".", 1)[-1])  # as the app keeps it
        if idle is not None:
            block["idle_behavior"] = idle
        input_record = None
        if entries:
            block["input_mode"] = 1  # direct: each input is its own command
            block["input_flag"] = 1
            input_record = {"source_id_byte": 1, "flag_a": 0, "flag_b": 0, "state_byte": 0, "entries": entries}
        payload = {
            "kind": "device_backup",
            "schema_version": DEVICE_BACKUP_SCHEMA_VERSION,
            "complete": True,
            "payload_profile": PAYLOAD_PROFILE_FULL,
            "device": block,
            "commands": self.rows,
            "key_sort": None,
            "input_record": input_record,
            "button_bindings": bindings,
            "macros": macros,
        }
        if self.name != self.device.name:
            self.notes.insert(0, "the name was fitted to the hub")
        report = DeviceReport(
            harmony_name=self.device.name, outcome="imported", reason=self.device_class, name=self.name,
            source_device_id=self.source_id, commands=tuple(command_reports), power=power_report,
            inputs=tuple(input_reports), keys=key_report, notes=tuple(self.notes), ip=self.ip, port=self.port,
        )
        return payload, report


def _button_name(code: int) -> str:
    return next(k for k, v in vars(ButtonName).items() if v == code and k.isupper())



def _ipv4(value: Any) -> Optional[str]:
    try:
        return str(ipaddress.IPv4Address(str(value or "").strip()))
    except ValueError:
        return None


def _receiver_address(answer: Mapping[str, Any], default_port: int) -> Optional[tuple[str, int]]:
    """The address and port an ``http:`` answer selects, or None when it gives no
    address (the receiver keeps IR, or keeps waiting). An address or port that is
    given but unusable raises ValueError. A missing or null port means the
    template's port; an empty string does not."""

    raw_ip = answer.get("ip")
    if raw_ip is None or not str(raw_ip).strip():
        return None
    ip = _ipv4(raw_ip)
    if ip is None:
        raise ValueError("Receiver address must be an IPv4 address such as 192.168.1.20")
    port = answer.get("port")
    if port is None:
        return ip, default_port
    if isinstance(port, str) and port.isascii() and port.isdigit() and len(port) <= 5:
        port = int(port)
    if not isinstance(port, int) or isinstance(port, bool) or not 1 <= port <= 65535:
        raise ValueError("Receiver port must be an integer from 1 to 65535")
    return ip, port


def need_id_for(device: HarmonyDevice) -> str:
    """The id of a Roku's or Sonos's address need: by the backup's USN when it has
    one (stable across backups), else by the Harmony device id."""

    return f"ip:{usn_key(device.usn)}" if device.usn else f"ip:device:{device.harmony_id}"


def build_harmony_import(backup: HarmonyBackup, *, hub_version: str,
                         rendered: Optional[tuple[RenderedDevice, ...]] = None,
                         answers: Optional[Mapping[str, Mapping[str, Any]]] = None) -> HarmonyImport:
    """Assemble ``backup``'s importable devices for a hub of model ``hub_version``
    (``X1``, ``X1S`` or ``X2``). ``rendered`` reuses a :func:`~.harmony_ir.render_backup`
    result. Touches no hub.

    A network device needs what the backup cannot give: a Roku's or Sonos's
    address, a Hue bridge's app key (and its address when the backup's is not
    usable). Until ``answers`` (by :class:`Need` id: ``{"ip": ...}``,
    ``{"app_key": ..., "ip": ...}``) supply it, the device stays out of the bundle
    and :attr:`HarmonyImport.needs` lists what to ask. Receiver settings
    use :attr:`HarmonyImport.offers`. An offer with ``has_ir=False`` requires
    an address before the receiver can be included."""

    model = str(hub_version or "").upper()
    if model not in _MODELS:
        raise ValueError(f"hub_version must be one of {', '.join(_MODELS)}")
    answers = answers or {}
    rendered = rendered if rendered is not None else render_backup(backup)
    payloads: list[dict[str, Any]] = []
    reports: list[DeviceReport] = []
    needs: list[Need] = []
    offers: list[Offer] = []
    taken: set[str] = set()
    templates_allowed = DEVICE_CLASS_WIFI_IP in supported_create_classes(model)

    def place(device: HarmonyDevice, device_class: str, *, offer: Optional[Offer] = None, **kwargs: Any) -> None:
        name = fit_name(device.name, model) or fit_name(device.model, model) or f"Device {len(payloads) + 1}"
        name = _unique(name, taken, model, MAX_DEVICE_NAME_LEN)
        validate_new_entity_name(name, hub_version=model)
        payload, report = _Device(device, model, len(payloads) + 1, name, device_class, **kwargs).build()
        payloads.append(payload)
        reports.append(replace(report, offer=offer))

    for item in rendered:
        device = item.device
        template = template_for(device) if templates_allowed and device.outcome in _TEMPLATE_OUTCOMES else None
        if template is not None:
            offer = Offer(f"http:{device.harmony_id}", device.name, template.family, template.title, template.port,
                          sum(1 for c in device.commands if template.match(c)), len(device.commands),
                          template.ssdp_target, template.note, has_ir=device.outcome == "ir")
            address = _receiver_address(answers.get(offer.id) or {}, template.port)
            if address:
                ip, port = address
                place(device, DEVICE_CLASS_WIFI_IP, ip=ip, template=template, port=port, offer=offer)
                continue
            offers.append(offer)
            if not offer.has_ir:
                reports.append(DeviceReport(device.name, "needs", DEVICE_CLASS_WIFI_IP, offer=offer,
                                            notes=("enter the receiver's IP address for HTTP control",)))
                continue
            place(device, DEVICE_CLASS_IR, rendered=item, offer=offer)
            continue
        if device.outcome == "ir":
            place(device, DEVICE_CLASS_IR, rendered=item)
            continue
        if device.outcome in _NETWORK_CLASSES:
            device_class, target = _NETWORK_CLASSES[device.outcome]
            need = Need(need_id_for(device), "device_ip", device.name, device_class, usn=device.usn, ssdp_target=target)
            ip = _ipv4((answers.get(need.id) or {}).get("ip"))
            if ip:
                place(device, device_class, ip=ip)
            else:
                needs.append(need)
                reports.append(DeviceReport(device.name, "needs", device_class, notes=("needs its IP address",)))
            continue
        reason = device.outcome.removeprefix("skip:")
        reasons = {command.outcome for command in device.commands}
        if reason == "no_importable_commands" and len(reasons) == 1:
            reason = reasons.pop()
        reports.append(DeviceReport(device.name, "skipped", reason))

    for bridge in backup.hue_bridges:
        known_ip = hue_bridge_host(bridge.url_base)
        need = Need(f"hue:{bridge.udn}", "hue_key", HUE_BRIDGE_NAME, DEVICE_CLASS_WIFI_HUE, ip=known_ip)
        answer = answers.get(need.id) or {}
        ip = _ipv4(answer.get("ip")) or known_ip
        app_key = str(answer.get("app_key") or "").strip()
        if ip and app_key:
            device = HarmonyDevice(harmony_id=bridge.udn, name=HUE_BRIDGE_NAME, manufacturer="Philips",
                                   model="Hue Bridge", display_type="Lighting", transport=None,
                                   outcome="hue_bridge", commands=(), power=HarmonyPower("none"))
            place(device, DEVICE_CLASS_WIFI_HUE, ip=ip, bridge=bridge, app_key=app_key)
        else:
            needs.append(need)
            reports.append(DeviceReport(HUE_BRIDGE_NAME, "needs", DEVICE_CLASS_WIFI_HUE,
                                        notes=("needs pairing: press the bridge's link button",)))

    bundle = {
        "kind": "hub_bundle",
        "schema_version": HUB_BUNDLE_SCHEMA_VERSION,
        "complete": True,
        "payload_profile": PAYLOAD_PROFILE_FULL,
        "origin": "harmony_import",
        "hub": {"version": model},
        "devices": payloads,
        "activities": [],
    }
    return HarmonyImport(model, bundle, tuple(reports), tuple(needs), tuple(offers))


def format_import(result: HarmonyImport) -> str:
    """A plain-text conversion summary, for the person who made it (it names
    their devices and commands, so it is not for sharing)."""

    summary = result.summary()
    lines = [
        f"Harmony import for an {result.hub_version} hub",
        f"Included in restore ({summary['devices_imported']}) · Setup required ({summary['devices_needing_answers']}) "
        f"· Skipped ({summary['devices_skipped']})",
        f"Commands imported ({summary['commands_imported']}) · Commands omitted ({summary['commands_not_imported']})",
        "",
    ]
    if not result.devices:
        lines.append("No devices found in this backup. Choose another file.")
    for device in result.devices:
        if device.outcome == "needs":
            lines.append(f"- {device.harmony_name}: waiting ({'; '.join(device.notes)})")
            continue
        if device.outcome != "imported":
            lines.append(f"- {device.harmony_name}: not imported ({device.reason})")
            continue
        renamed = f" as \"{device.name}\"" if device.name != device.harmony_name else ""
        lines.append(f"- {device.harmony_name}{renamed}: Commands ({device.imported_commands}/{len(device.commands)})")
        if device.offer:
            method = f"HTTP · {device.ip}:{device.port}" if device.ip else "IR"
            lines.append(f"    {method}")
        if not device.imported_commands:
            lines.append("    No commands will be restored for this device.")
        missing: dict[str, list[str]] = {}
        seen: set[str] = set()
        for command in device.commands:
            if command.outcome != "imported":
                missing.setdefault(command.outcome, []).append(command.harmony_name)
            elif command.harmony_name in seen:
                lines.append(f"    {command.harmony_name} also gives \"{command.name}\"")
            elif command.name != command.harmony_name and device.reason != DEVICE_CLASS_WIFI_HUE:
                lines.append(f"    command {command.harmony_name} is \"{command.name}\"")
            seen.add(command.harmony_name)
        for outcome, names in missing.items():
            lines.append(f"    not imported ({outcome}): {', '.join(names)}")
        power = device.power
        if power:
            state = "imported" if power.get("imported") else f"not imported ({power.get('reason')})"
            lines.append(f"    power ({power.get('style')}): {state}")
        if device.inputs:
            done = [i.name or i.harmony_name for i in device.inputs if i.outcome == "imported"]
            skipped = [f"{i.harmony_name} ({i.outcome})" for i in device.inputs if i.outcome != "imported"]
            lines.append(f"    inputs: {', '.join(done) or 'none imported'}"
                         + (f"; not imported: {', '.join(skipped)}" if skipped else ""))
        if device.keys:
            lines.append(f"    button assignments: {', '.join(f'{k} = {v}' for k, v in device.keys.items())}")
        for note in device.notes:
            lines.append(f"    note: {note}")
    if result.offers:
        lines += ["", "Network control available (supply the receiver IP address to use HTTP):"]
        for offer in result.offers:
            note = f". {offer.note}" if offer.note else ""
            lines.append(f"- {offer.device}: {offer.title}, HTTP command matches ({offer.matched}/{offer.total})"
                         f"{note} [{offer.id}]")
    if result.needs:
        lines += ["", "Still needed:"]
        for need in result.needs:
            what = "its IP address" if need.kind == "device_ip" else "pairing (press the bridge's link button)"
            lines.append(f"- {need.device}: {what} [{need.id}]")
    return "\n".join(lines) + "\n"


__all__ = [
    "CommandReport",
    "DeviceReport",
    "HarmonyImport",
    "InputReport",
    "KEY_COMMANDS",
    "MAX_COMMAND_ID",
    "Need",
    "Offer",
    "build_harmony_import",
    "fit_name",
    "format_import",
    "need_id_for",
]
