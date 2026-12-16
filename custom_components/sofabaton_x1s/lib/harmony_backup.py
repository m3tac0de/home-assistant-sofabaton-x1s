"""Read a Logitech Harmony Hub backup into a plain model (Harmony import, H1).

A Harmony Hub keeps its setup in a few JSON resource files (``DeviceList.json``,
``ProtocolList.json``, ``AutomationConfig.json``). Users hold them in one of these
containers, all of which this module reads in memory, without extracting anything
to disk:

* a Melodious owner bundle (JSON, ``"format": "harmony-owner-bundle-v2|v3"``,
  the stock files as text under ``files``);
* a stock hub tar from harmony-ng's root tools (``data/resources/...``), plain or
  gzip-compressed, with relative or absolute member names;
* a bare ``DeviceList.json``.

Only the resource files are read. A backup also holds the Wi-Fi passphrase,
account tokens and keys; none of those is opened, and the Hue gateway's
``secret`` is never copied into the model.

The model keeps what a Sofabaton import needs per device: its commands with
their codes parsed, power, inputs, repeat count, and for network devices the
UPnP USN that identifies them (the backup holds no IP address). Each device and
command carries an *outcome*. Outcomes decided here are final for transports,
network keycodes, raw codes and keycode syntax; which IR renderer sends a
keycode (``ir:keycode``) is decided by the rendering stage.

Provisional API: not exported from the package root yet.
"""

from __future__ import annotations

import io
import json
import re
import tarfile
import zlib
from dataclasses import dataclass, field
from typing import Any, Mapping, Optional

# Files read from a backup, by the name the hub gives them.
DEVICE_LIST = "DeviceList.json"
PROTOCOL_LIST = "ProtocolList.json"
AUTOMATION_CONFIG = "AutomationConfig.json"
RESOURCE_FILES = (DEVICE_LIST, PROTOCOL_LIST, AUTOMATION_CONFIG)

# Where a tar keeps them, best first.
_TAR_RESOURCE_DIRS = ("data/resources/", "resources/", "")

MAX_INPUT_BYTES = 64 * 1024 * 1024
MAX_UNPACKED_BYTES = 256 * 1024 * 1024
MAX_MEMBER_BYTES = 32 * 1024 * 1024
MAX_TAR_MEMBERS = 200_000

# Logitech's TransportType bits (harmony-explorations' data model).
TRANSPORT_IR = 1
TRANSPORT_BT_HID = 32
TRANSPORT_IP = 64
TRANSPORT_TCP = 128

# Protocols that are not infrared, by keycode protocol name.
_NETWORK_PROTOCOLS = {"Roku IP": "network:roku", "Sonos IP": "network:sonos"}
_DROPPED_PROTOCOLS = {"HID 16 Bit": "drop:bluetooth", "ATI 21 Bit": "drop:rf"}

# Steps an input may send before the command that selects it.
_MENU_CLOSERS = {"exit"}
_NAVIGATION = {"directionup", "directiondown", "directionleft", "directionright", "select", "ok", "enter",
               "inputnext", "inputprevious", "inputprev", "input", "source", "menu", "back"}

# Three groups for IR (start, repeat, finish); network keycodes write two
# (``G:Roku IP:(Key)(Home):3``), so the finish group is optional.
_KEYCODE_RE = re.compile(
    r"^G:(?P<protocol>[^:()]+):\((?P<a>[^()]*)\)\((?P<b>[^()]*)\)(?:\((?P<c>[^()]*)\))?:(?P<trailer>[^:()]*)$"
)
_HEX_RE = re.compile(r"^[0-9A-Fa-f]+$")
_BARE_TOKEN_RE = re.compile(r"^[A-Za-z0-9*]+$")
_RAW_TOKEN_RE = re.compile(r"[PS]?[0-9A-Fa-f]+")


class HarmonyBackupError(ValueError):
    """The input is not a Harmony backup this reader can use.

    ``code`` is one of ``unrecognized_format``, ``unsupported_format``,
    ``invalid_json``, ``no_device_list``, ``corrupt_archive``, ``too_large``.
    """

    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code


# --------------------------------------------------------------------------
# Model
# --------------------------------------------------------------------------


@dataclass(frozen=True)
class KeyToken:
    """One item of a keycode group: a segment id, and the hex value sent in it
    (``0x20DF10EF`` is segment ``0`` with value ``20DF10EF``; ``Repeat`` is a bare
    segment id)."""

    segment: str
    value: Optional[str] = None


@dataclass(frozen=True)
class KeyCode:
    """``G:<protocol>:(<start>)(<repeat>)(<finish>):<trailer>``, parsed."""

    protocol: str
    start: tuple[KeyToken, ...]
    repeat: tuple[KeyToken, ...]
    finish: tuple[KeyToken, ...]
    trailer: str


@dataclass(frozen=True)
class RawCode:
    """A learned code: carrier and alternating mark/space durations, mark first."""

    carrier_hz: int
    timings_us: tuple[int, ...]


@dataclass(frozen=True)
class HarmonyCommand:
    name: str
    outcome: str
    type_id: str = ""
    transport: Optional[int] = None
    learned: bool = False
    keycode: Optional[str] = None
    raw: Optional[str] = None
    code: KeyCode | RawCode | None = None
    problem: Optional[str] = None

    @property
    def protocol(self) -> Optional[str]:
        return self.code.protocol if isinstance(self.code, KeyCode) else None


@dataclass(frozen=True)
class PowerStep:
    """A press (``command``, optionally held ``press_ms``) or a wait (``delay_ms``)."""

    command: Optional[str] = None
    press_ms: Optional[int] = None
    delay_ms: Optional[int] = None

    def to_dict(self) -> dict[str, Any]:
        return {k: v for k, v in (("command", self.command), ("press_ms", self.press_ms), ("delay_ms", self.delay_ms)) if v is not None}


@dataclass(frozen=True)
class HarmonyPower:
    """``style``: ``discrete``, ``toggle``, ``always_on`` or ``none``."""

    style: str
    on: tuple[PowerStep, ...] = ()
    off: tuple[PowerStep, ...] = ()
    toggle: tuple[PowerStep, ...] = ()
    power_on_delay_ms: Optional[int] = None


@dataclass(frozen=True)
class HarmonyInput:
    """``outcome``: ``direct``, ``last_command`` (``dropped`` lists the steps
    before it), or a ``skip:`` reason."""

    name: str
    outcome: str
    command: Optional[str] = None
    dropped: tuple[str, ...] = ()


@dataclass(frozen=True)
class HarmonyDevice:
    harmony_id: Any
    name: str
    manufacturer: str
    model: str
    display_type: str
    transport: Optional[int]
    outcome: str
    commands: tuple[HarmonyCommand, ...]
    power: HarmonyPower
    inputs: tuple[HarmonyInput, ...] = ()
    input_cycle: tuple[str, ...] = ()
    press_min_repeats: Optional[int] = None
    usn: Optional[str] = None
    problems: tuple[str, ...] = ()


@dataclass(frozen=True)
class HueLight:
    bridge_light_id: str
    name: str
    model: str = ""
    colour: bool = False


@dataclass(frozen=True)
class HueScene:
    scene_id: str
    name: str
    #: The scene as REST calls (``{"uri": "lights/1/state", "body": {...}}``).
    cmds: tuple[Mapping[str, Any], ...] = ()


@dataclass(frozen=True)
class HueBridge:
    udn: str
    url_base: str
    lights: tuple[HueLight, ...] = ()
    scenes: tuple[HueScene, ...] = ()


@dataclass(frozen=True)
class IgnoredAutomationDevice:
    name: str
    reason: str


@dataclass(frozen=True)
class HarmonyBackup:
    source: str
    files: tuple[str, ...]
    devices: tuple[HarmonyDevice, ...]
    #: Definitions from the user's ProtocolList.json, by protocol name.
    protocol_definitions: Mapping[str, Mapping[str, Any]] = field(default_factory=dict)
    hue_bridges: tuple[HueBridge, ...] = ()
    ignored_automation: tuple[IgnoredAutomationDevice, ...] = ()
    problems: tuple[str, ...] = ()

    def to_dict(self) -> dict[str, Any]:
        """The model as plain JSON types (it holds names and codes: keep it local)."""

        return _plain(self)


def _plain(value: Any) -> Any:
    if isinstance(value, PowerStep):
        return value.to_dict()
    if hasattr(value, "__dataclass_fields__"):
        out = {name: _plain(getattr(value, name)) for name in value.__dataclass_fields__}
        if isinstance(value, (KeyCode, RawCode)):
            out["type"] = "keycode" if isinstance(value, KeyCode) else "raw"
        return out
    if isinstance(value, Mapping):
        return {str(k): _plain(v) for k, v in value.items()}
    if isinstance(value, (list, tuple)):
        return [_plain(v) for v in value]
    return value


# --------------------------------------------------------------------------
# Containers
# --------------------------------------------------------------------------


def read_harmony_backup(
    data: bytes,
    *,
    filename: Optional[str] = None,
    max_input_bytes: int = MAX_INPUT_BYTES,
    max_unpacked_bytes: int = MAX_UNPACKED_BYTES,
    max_member_bytes: int = MAX_MEMBER_BYTES,
) -> HarmonyBackup:
    """Read a backup file's bytes. Raises :class:`HarmonyBackupError`."""

    label = filename or "the file"
    if len(data) > max_input_bytes:
        raise HarmonyBackupError("too_large", f"{label} is larger than {max_input_bytes} bytes")
    source_suffix = ""
    if data[:2] == b"\x1f\x8b":
        data = _gunzip(data, max_unpacked_bytes)
        source_suffix = "_gz"
    if len(data) > 262 and data[257:262] == b"ustar":
        files = _tar_resources(data, max_member_bytes)
        return read_harmony_files(files, source="stock_tar" + source_suffix)
    if source_suffix:
        raise HarmonyBackupError("unrecognized_format", f"{label} is gzip-compressed but holds no tar archive")
    try:
        document = json.loads(data.decode("utf-8-sig"))
    except (UnicodeDecodeError, json.JSONDecodeError) as err:
        raise HarmonyBackupError("unrecognized_format", f"{label} is neither a Harmony bundle, a tar nor JSON") from err
    if not isinstance(document, dict):
        raise HarmonyBackupError("unrecognized_format", f"{label} is JSON but not a Harmony backup")
    fmt = str(document.get("format") or "")
    if fmt.startswith("harmony-owner-bundle-v"):
        bundle_files = document.get("files")
        if not isinstance(bundle_files, dict):
            raise HarmonyBackupError("unrecognized_format", "the Melodious bundle has no files")
        picked: dict[str, Any] = {}
        for name in RESOURCE_FILES:
            text = bundle_files.get(name, bundle_files.get(f"resources/{name}"))
            if isinstance(text, str):
                picked[name] = text
        version = fmt.rsplit("-v", 1)[-1]
        return read_harmony_files(picked, source=f"melodious_owner_bundle_v{version}")
    if "DevicesWithFeatures" in document:
        return read_harmony_files({DEVICE_LIST: document}, source="device_list")
    if isinstance(document.get("devices"), list):
        raise HarmonyBackupError("unsupported_format", "this looks like harmony-ng's own format, which is not read yet")
    raise HarmonyBackupError("unrecognized_format", f"{label} is JSON but not a Harmony backup")


def _gunzip(data: bytes, limit: int) -> bytes:
    inflater = zlib.decompressobj(16 + zlib.MAX_WBITS)
    out = bytearray()
    pending = data
    try:
        while pending:
            out += inflater.decompress(pending, limit + 1 - len(out))
            if len(out) > limit:
                raise HarmonyBackupError("too_large", f"the archive unpacks to more than {limit} bytes")
            pending = inflater.unconsumed_tail
            if inflater.eof:
                break
    except zlib.error as err:
        raise HarmonyBackupError("corrupt_archive", "the gzip data is damaged") from err
    if not inflater.eof:
        raise HarmonyBackupError("corrupt_archive", "the gzip data ends early")
    return bytes(out)


def _tar_resources(data: bytes, max_member_bytes: int) -> dict[str, bytes]:
    """The resource files of a tar, read in memory. Only regular members count:
    a link is never followed, and a name that climbs (``..``) is never read."""

    found: dict[str, tuple[int, bytes]] = {}
    try:
        with tarfile.open(fileobj=io.BytesIO(data), mode="r:") as tar:
            for count, member in enumerate(tar):
                if count >= MAX_TAR_MEMBERS:
                    raise HarmonyBackupError("too_large", f"the archive has more than {MAX_TAR_MEMBERS} members")
                if not member.isreg():
                    continue
                name = member.name.lstrip("/")
                while name.startswith("./"):
                    name = name[2:]
                if any(part in ("..", "") for part in name.split("/")):
                    continue
                for rank, directory in enumerate(_TAR_RESOURCE_DIRS):
                    base = name[len(directory):] if name.startswith(directory) else None
                    if base in RESOURCE_FILES and (base not in found or rank < found[base][0]):
                        if member.size > max_member_bytes:
                            raise HarmonyBackupError("too_large", f"{name} is larger than {max_member_bytes} bytes")
                        handle = tar.extractfile(member)
                        if handle is not None:
                            found[base] = (rank, handle.read())
                        break
    except tarfile.TarError as err:
        raise HarmonyBackupError("corrupt_archive", "the tar archive is damaged") from err
    return {name: payload for name, (_rank, payload) in found.items()}


# --------------------------------------------------------------------------
# Stock files
# --------------------------------------------------------------------------


def read_harmony_files(files: Mapping[str, Any], *, source: str = "files") -> HarmonyBackup:
    """Read the stock resource files, given by name as bytes, text or parsed JSON."""

    problems: list[str] = []

    def document(name: str, required: bool) -> Any:
        value = files.get(name)
        if value is None:
            if required:
                raise HarmonyBackupError("no_device_list", f"no readable {name} in the backup")
            return None
        if isinstance(value, (bytes, bytearray)):
            value = bytes(value).decode("utf-8-sig", errors="replace")
        if isinstance(value, str):
            try:
                return json.loads(value)
            except json.JSONDecodeError as err:
                if required:
                    raise HarmonyBackupError("invalid_json", f"{name} is not valid JSON") from err
                problems.append(f"invalid_json:{name}")
                return None
        return value

    device_list = document(DEVICE_LIST, required=True)
    if not isinstance(device_list, dict) or not isinstance(device_list.get("DevicesWithFeatures", []), list):
        raise HarmonyBackupError("invalid_json", f"{DEVICE_LIST} has no DevicesWithFeatures list")
    definitions = _protocol_definitions(document(PROTOCOL_LIST, required=False), problems)
    automation = document(AUTOMATION_CONFIG, required=False)

    devices = tuple(
        _device(entry, definitions)
        for entry in device_list.get("DevicesWithFeatures") or []
        if isinstance(entry, dict) and isinstance(entry.get("Device"), dict)
    )
    bridges, ignored = _automation(automation) if isinstance(automation, dict) else ((), ())
    present = tuple(name for name in RESOURCE_FILES if files.get(name) is not None)
    return HarmonyBackup(
        source=source,
        files=present,
        devices=devices,
        protocol_definitions=definitions,
        hue_bridges=bridges,
        ignored_automation=ignored,
        problems=tuple(problems),
    )


def _protocol_definitions(doc: Any, problems: list[str]) -> dict[str, Mapping[str, Any]]:
    if doc is None:
        return {}
    entries = doc.get("Protocols") if isinstance(doc, dict) else None
    if not isinstance(entries, list):
        problems.append(f"invalid_json:{PROTOCOL_LIST}")
        return {}
    return {str(p["Name"]): p for p in entries if isinstance(p, dict) and p.get("Name")}


def _int(value: Any) -> Optional[int]:
    if isinstance(value, bool) or value is None:
        return None
    if isinstance(value, int):
        return value
    try:
        return int(float(str(value).strip()))
    except ValueError:
        return None


def _text(value: Any) -> str:
    return "" if value is None else str(value)


def parse_keycode(text: str) -> Optional[KeyCode]:
    """Parse a keycode, or ``None`` when it breaks the notation."""

    match = _KEYCODE_RE.match(text.strip())
    if not match:
        return None
    groups = []
    for group in (match["a"], match["b"], match["c"] or ""):
        tokens = []
        for item in group.split("_") if group else []:
            if len(item) >= 2 and item[1] == "x":
                if len(item) < 3 or not _HEX_RE.match(item[2:]):
                    return None
                tokens.append(KeyToken(item[0], item[2:].upper()))
            elif _BARE_TOKEN_RE.match(item):
                tokens.append(KeyToken(item))
            else:
                return None
        groups.append(tuple(tokens))
    if not any(groups):
        return None
    return KeyCode(match["protocol"].strip(), groups[0], groups[1], groups[2], match["trailer"])


def parse_raw(text: str) -> Optional[RawCode]:
    """Parse a learned code (``F<carrier hex>`` then ``P``/``S`` hex microseconds;
    any other character separates tokens), or ``None`` when it breaks off."""

    tokens = _RAW_TOKEN_RE.findall(text)
    if not tokens or tokens[0][0] != "F" or len(tokens[0]) < 2:
        return None
    carrier = int(tokens[0][1:], 16)
    signed: list[int] = []
    for token in tokens[1:]:
        if token[0] not in "PS" or len(token) < 2:
            return None
        duration = int(token[1:], 16)
        if duration <= 0:
            return None
        value = duration if token[0] == "P" else -duration
        if signed and (signed[-1] > 0) == (value > 0):
            signed[-1] += value
        else:
            signed.append(value)
    if not signed or signed[0] < 0:
        return None
    return RawCode(carrier, tuple(abs(v) for v in signed))


def _command(entry: dict[str, Any], device_transport: Optional[int], definitions: Mapping[str, Any]) -> HarmonyCommand:
    name = _text(entry.get("Name")).strip()
    keycode = _text(entry.get("KeyCode")).strip() or None
    raw = _text(entry.get("Raw")).strip() or None
    transport = _int(entry.get("TransportType"))
    type_id = _text(entry.get("CommandTypeId"))
    learned = bool(entry.get("IsLearned"))

    def made(outcome: str, code: KeyCode | RawCode | None = None, problem: Optional[str] = None) -> HarmonyCommand:
        return HarmonyCommand(name=name, outcome=outcome, type_id=type_id, transport=transport, learned=learned,
                              keycode=keycode, raw=raw, code=code, problem=problem)

    protocol = keycode.split(":", 2)[1].strip() if keycode and keycode.startswith("G:") and keycode.count(":") >= 2 else None

    if protocol in _DROPPED_PROTOCOLS:
        return made(_DROPPED_PROTOCOLS[protocol], parse_keycode(keycode or ""))
    if protocol in _NETWORK_PROTOCOLS:
        code = parse_keycode(keycode or "")
        if code is None:
            return made("malformed:keycode", problem="keycode breaks the notation")
        return made(_NETWORK_PROTOCOLS[protocol], code)
    effective = transport if transport else device_transport
    if effective is not None and not effective & TRANSPORT_IR:
        return made("drop:bluetooth" if effective & TRANSPORT_BT_HID else "drop:unsupported_transport")
    if keycode:
        code = parse_keycode(keycode)
        if code is None:
            return made("malformed:keycode", problem="keycode breaks the notation")
        return made("ir:protocol_list" if code.protocol in definitions else "ir:keycode", code)
    if raw:
        parsed = parse_raw(raw)
        if parsed is None:
            return made("malformed:raw", problem="raw code breaks off")
        return made("ir:raw", parsed)
    return made("skip:no_code")


def _feature(entry: dict[str, Any], kind: str) -> dict[str, Any]:
    features = entry.get("DeviceFeatures")
    for feature in features if isinstance(features, list) else []:
        if isinstance(feature, dict) and feature.get("__type") == kind:
            return feature
    return {}


def _ordered(steps: Any) -> list[dict[str, Any]]:
    items = [s for s in steps if isinstance(s, dict)] if isinstance(steps, list) else []
    return sorted(items, key=lambda s: _int(s.get("Order")) or 0)


def _steps(raw_steps: Any, lookup: Mapping[str, str], problems: list[str], where: str) -> tuple[PowerStep, ...]:
    out = []
    for step in _ordered(raw_steps):
        name = _text(step.get("IRCommandName") or step.get("CommandName")).strip()
        if name:
            resolved = lookup.get(name.lower())
            if resolved is None:
                problems.append(f"{where}_step_missing_command")
                continue
            duration = _int(step.get("Duration"))
            out.append(PowerStep(command=resolved, press_ms=duration if duration and duration > 0 else None))
        elif _int(step.get("Delay")):
            out.append(PowerStep(delay_ms=_int(step.get("Delay"))))
    return tuple(out)


def _power(entry: dict[str, Any], lookup: Mapping[str, str], problems: list[str]) -> HarmonyPower:
    feature = _feature(entry, "PowerFeature")
    if not feature:
        return HarmonyPower("none")
    delay = _int(feature.get("PowerOnDelay"))
    if feature.get("IsPowerAlwaysOn") is True or str(feature.get("IsPowerAlwaysOn")).lower() == "true":
        return HarmonyPower("always_on", power_on_delay_ms=delay)
    on_raw, off_raw = feature.get("PowerOnActions"), feature.get("PowerOffActions")
    if _ordered(on_raw) or _ordered(off_raw):
        return HarmonyPower("discrete", on=_steps(on_raw, lookup, problems, "power_on"),
                            off=_steps(off_raw, lookup, problems, "power_off"), power_on_delay_ms=delay)
    toggle = _steps(feature.get("PowerToggleActions"), lookup, problems, "power_toggle")
    if toggle:
        return HarmonyPower("toggle", toggle=toggle, power_on_delay_ms=delay)
    return HarmonyPower("none", power_on_delay_ms=delay)


def _inputs(entry: dict[str, Any], lookup: Mapping[str, str]) -> tuple[tuple[HarmonyInput, ...], tuple[str, ...]]:
    feature = _feature(entry, "InputFeature")
    raw_inputs = [i for i in feature.get("Inputs") or [] if isinstance(i, dict)] if feature else []
    if not raw_inputs:
        return (), ()
    steps_per_input = []
    for item in raw_inputs:
        steps = []
        for step in _ordered(item.get("Actions")):
            name = _text(step.get("IRCommandName") or step.get("CommandName")).strip()
            if name:
                steps.append(("command", name))
            elif _int(step.get("Delay")):
                steps.append(("delay", _int(step.get("Delay"))))
        steps_per_input.append(steps)
    next_steps = tuple(_text(s.get("IRCommandName") or s.get("CommandName")).strip()
                       for s in _ordered(feature.get("NextActions")) if s.get("IRCommandName") or s.get("CommandName"))

    if not any(any(kind == "command" for kind, _ in steps) for steps in steps_per_input):
        outcome = "skip:cycle" if next_steps else "skip:no_command"
        names = tuple(_text(i.get("InputName")).strip() for i in raw_inputs)
        return tuple(HarmonyInput(n, outcome) for n in names), next_steps if next_steps else ()

    results: list[HarmonyInput] = []
    for item, steps in zip(raw_inputs, steps_per_input, strict=True):
        name = _text(item.get("InputName")).strip()
        commands = [value for kind, value in steps if kind == "command"]
        if not commands:
            results.append(HarmonyInput(name, "skip:no_command"))
            continue
        folded = [c.lower() for c in commands]
        if any(c not in lookup for c in folded):
            results.append(HarmonyInput(name, "skip:command_missing"))
            continue
        final = lookup[folded[-1]]
        before = steps[:max(i for i, (kind, _) in enumerate(steps) if kind == "command")]
        if len(set(folded)) == 1:
            results.append(HarmonyInput(name, "direct", final))
        elif folded[-1] not in _NAVIGATION and all(
                kind == "delay" or str(value).lower() in _MENU_CLOSERS for kind, value in before):
            dropped = tuple(lookup[str(v).lower()] if k == "command" else f"delay {v} ms" for k, v in before)
            results.append(HarmonyInput(name, "last_command", final, dropped))
        else:
            results.append(HarmonyInput(name, "skip:navigated"))
    # One command cannot select two inputs: inputs that end on the same command are left out.
    finals: dict[str, list[int]] = {}
    for index, result in enumerate(results):
        if result.command:
            finals.setdefault(result.command.lower(), []).append(index)
    for indexes in finals.values():
        if len(indexes) > 1:
            for index in indexes:
                results[index] = HarmonyInput(results[index].name, "skip:shared_command")
    return tuple(results), ()


def _device(entry: dict[str, Any], definitions: Mapping[str, Any]) -> HarmonyDevice:
    device = entry["Device"]
    transport = _int(device.get("Transport"))
    commands = tuple(_command(c, transport, definitions) for c in entry.get("Commands") or [] if isinstance(c, dict))
    lookup = {c.name.lower(): c.name for c in commands if c.name}
    problems: list[str] = []
    power = _power(entry, lookup, problems)
    inputs, cycle = _inputs(entry, lookup)
    outcomes = {c.outcome for c in commands}

    if "network:roku" in outcomes:
        outcome = "network:roku"
    elif "network:sonos" in outcomes:
        outcome = "network:sonos"
    elif transport is None or transport & TRANSPORT_IR:
        outcome = "ir" if any(o.startswith("ir:") for o in outcomes) else "skip:no_importable_commands"
    elif transport & TRANSPORT_BT_HID:
        outcome = "skip:bluetooth_only"
    else:
        outcome = "skip:unsupported_transport"

    auto = device.get("AutoDetectedDevice")
    usn = _text(auto.get("USN")).strip() or None if isinstance(auto, dict) else None
    return HarmonyDevice(
        harmony_id=device.get("Id-", device.get("Id")),
        name=(_text(device.get("Name")).strip() or _text(device.get("FriendlyName")).strip()),
        manufacturer=_text(device.get("Manufacturer")).strip(),
        model=_text(device.get("Model")).strip(),
        display_type=_text(device.get("DeviceTypeDisplayName")).strip(),
        transport=transport,
        outcome=outcome,
        commands=commands,
        power=power,
        inputs=inputs,
        input_cycle=cycle,
        press_min_repeats=_int(device.get("PressMinRepeats")),
        usn=usn,
        problems=tuple(problems),
    )


# --------------------------------------------------------------------------
# AutomationConfig.json (Hue)
# --------------------------------------------------------------------------


def _dict(value: Any) -> dict[str, Any]:
    return value if isinstance(value, dict) else {}


def _automation(doc: dict[str, Any]) -> tuple[tuple[HueBridge, ...], tuple[IgnoredAutomationDevice, ...]]:
    gateways = {str(gid): gw for gid, gw in _dict(doc.get("gateways")).items() if isinstance(gw, dict)}
    devices = _dict(doc.get("devices"))
    hue_ids = [gid for gid, gw in gateways.items() if gw.get("type") == "hue"]
    lights: dict[str, list[HueLight]] = {gid: [] for gid in hue_ids}
    scenes: dict[str, list[HueScene]] = {gid: [] for gid in hue_ids}
    ignored: list[IgnoredAutomationDevice] = []
    for key, dev in devices.items():
        if not isinstance(dev, dict):
            continue
        gateway = _text(dev.get("gatewayId"))
        name = _text(dev.get("name")).strip()
        if gateway not in lights:
            kind = _text(_dict(gateways.get(gateway)).get("type"))
            ignored.append(IgnoredAutomationDevice(name, f"not a Hue gateway ({kind or 'unknown'})"))
            continue
        if dev.get("type") == "extScene":
            cmds = tuple(c for c in _dict(dev.get("data")).get("cmds") or [] if isinstance(c, dict))
            scenes[gateway].append(HueScene(str(key).removeprefix("hueScene-"), name, cmds))
        elif dev.get("type") == "lamp":
            caps = _dict(dev.get("capabilities"))
            colour = str(caps.get("hueSat")).lower() == "true" or str(caps.get("xy")).lower() == "true"
            lights[gateway].append(HueLight(_text(dev.get("gatewayDeviceId")), name, _text(dev.get("model")), colour))
        else:
            ignored.append(IgnoredAutomationDevice(name, f"unsupported Hue device type ({_text(dev.get('type'))})"))
    bridges = tuple(
        HueBridge(udn=_text(gateways[gid].get("udn")) or gid, url_base=_text(gateways[gid].get("urlBase")),
                  lights=tuple(lights[gid]), scenes=tuple(scenes[gid]))
        for gid in hue_ids
    )
    return bridges, tuple(ignored)


__all__ = [
    "HarmonyBackup",
    "HarmonyBackupError",
    "HarmonyCommand",
    "HarmonyDevice",
    "HarmonyInput",
    "HarmonyPower",
    "HueBridge",
    "HueLight",
    "HueScene",
    "IgnoredAutomationDevice",
    "KeyCode",
    "KeyToken",
    "PowerStep",
    "RawCode",
    "parse_keycode",
    "parse_raw",
    "read_harmony_backup",
    "read_harmony_files",
]
