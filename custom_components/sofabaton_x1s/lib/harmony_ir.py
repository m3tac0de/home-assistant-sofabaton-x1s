"""Render Harmony keycodes and learned codes as IR timings (Harmony import, H2).

A Harmony keycode names its protocol and, per group (start, repeat, finish), the
segments to play with the bits to send in them, in send order
(``G:Toshiba 32 Bit:(0x20DF10EF)(Repeat)():3``). A protocol *definition* says how
each segment sounds. Definitions come from two places, rendered the same way:

* the built-in definitions in :mod:`.harmony_protocols`, written from public IRP
  specifications for the protocols a Harmony Hub's firmware carries;
* the user's own ``ProtocolList.json``, in Logitech's IrProtocol shape, for
  protocols they imported (:func:`definition_from_logitech`).

The rendering follows the stock hub's rules as harmony-explorations and harmony-ng
(MIT) document them: an encoded segment plays its header, one cell per symbol
(most significant first; the value zero-padded or cut on the left), its trailer,
then silence up to its total length; a fixed segment plays its atoms. A toggle bit
is written as 0 (a stored code cannot alternate). One press sends the frames the
stock hub sends (:func:`press_timings`). Adjacent durations of one kind are merged,
as the hub's raw blob alternates mark and space by position.

Provisional API: not exported from the package root yet.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Mapping, Optional

from .harmony_backup import HarmonyBackup, HarmonyCommand, HarmonyDevice, KeyCode, KeyToken, RawCode

#: A device's ``PressMinRepeats`` when it states none, and the most it may state.
PRESS_MIN_REPEATS_DEFAULT = 3
PRESS_MIN_REPEATS_MAX = 20


class RenderError(ValueError):
    """A keycode cannot be rendered with its definition (``code``: ``unknown_segment``,
    ``segment_kind``, ``bad_value``)."""

    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code


# --------------------------------------------------------------------------
# Definitions
# --------------------------------------------------------------------------


@dataclass(frozen=True)
class EncodedSegment:
    """A segment that carries a value. ``symbols[v]`` is the cell for symbol value
    ``v`` (signed microseconds: mark positive, space negative)."""

    symbols: tuple[tuple[int, ...], ...]
    count: int
    bits_per_symbol: int = 1
    header: tuple[int, ...] = ()
    trailer: tuple[int, ...] = ()
    total_us: int = 0
    #: The symbol replaced by the toggle state, counted from the first one sent.
    toggle_symbol: Optional[int] = None


@dataclass(frozen=True)
class FixedSegment:
    atoms: tuple[int, ...]
    total_us: int = 0


@dataclass(frozen=True)
class IrDefinition:
    name: str
    carrier_hz: int
    segments: Mapping[str, EncodedSegment | FixedSegment]
    #: Frames a press sends at least (3 for Sony, whose receivers act on a repeat).
    press_floor: int = 1
    #: ``builtin`` or ``protocol_list``.
    source: str = "builtin"
    #: The standard protocol, for information (IrpTransmogrifier's name).
    family: Optional[str] = None


def segment_id(protocol: str, segment_name: str) -> str:
    """The id a keycode uses for a definition segment, from its name."""

    if segment_name == protocol:
        return "0"
    if "KeyCode" in segment_name:
        return segment_name.split("KeyCode", 1)[1]
    prefix = f"{protocol} "
    return segment_name[len(prefix):] if segment_name.startswith(prefix) else segment_name


def _atoms(items: Any) -> tuple[int, ...]:
    out = []
    for atom in items or []:
        if isinstance(atom, Mapping):
            value = int(atom.get("Value") or 0)
            if value:
                out.append(value if int(atom.get("Type") or 0) == 1 else -value)
    return tuple(out)


_BITS_PER_SYMBOL = {0: 1, 1: 1, 2: 2, 3: 4}


def definition_from_logitech(definition: Mapping[str, Any]) -> IrDefinition:
    """An :class:`IrDefinition` from Logitech's IrProtocol JSON (a ProtocolList entry)."""

    name = str(definition.get("Name") or "")
    if not name:
        raise ValueError("an IrProtocol definition needs a Name")
    segments: dict[str, EncodedSegment | FixedSegment] = {}
    for seg in definition.get("IRSegments") or []:
        payload = seg.get("Payload") or {}
        bits_per_symbol = _BITS_PER_SYMBOL.get(int(payload.get("EncodingType") or 0))
        if bits_per_symbol is None:
            raise ValueError(f"{name}: unsupported EncodingType {payload.get('EncodingType')}")
        cells: dict[int, tuple[int, ...]] = {}
        for encoding in payload.get("Encodings") or []:
            cells[int(encoding.get("BitType") or 0)] = _atoms(encoding.get("Atoms"))
        width = 1 << bits_per_symbol
        toggle = payload.get("ToggleBit")
        segments[segment_id(name, str(seg.get("Name") or ""))] = EncodedSegment(
            symbols=tuple(cells.get(v, ()) for v in range(width)),
            count=int(payload.get("NumberOfBits") or 0),
            bits_per_symbol=bits_per_symbol,
            header=_atoms(seg.get("Header")),
            trailer=_atoms(seg.get("Trailer")),
            total_us=int(seg.get("TotalLength") or 0),
            toggle_symbol=int(toggle) if toggle is not None else None,
        )
    for seg in definition.get("CodeSegments") or []:
        segments[segment_id(name, str(seg.get("Name") or ""))] = FixedSegment(
            atoms=_atoms(seg.get("Atoms")), total_us=int(seg.get("TotalLength") or 0))
    return IrDefinition(name=name, carrier_hz=int(definition.get("CarrierFrequency") or 0),
                        segments=segments, source="protocol_list")


# --------------------------------------------------------------------------
# Rendering
# --------------------------------------------------------------------------


@dataclass(frozen=True)
class RenderedCode:
    """A keycode's three sequences, signed microseconds (not merged)."""

    carrier_hz: int
    start: tuple[int, ...]
    repeat: tuple[int, ...]
    finish: tuple[int, ...]
    toggle: bool = False


def _symbols(segment: EncodedSegment, digits: str) -> list[int]:
    """The symbol values to send, most significant first, from the hex digits."""

    stride = 4 if segment.bits_per_symbol == 2 else segment.bits_per_symbol
    nibbles = [int(d, 16) for d in reversed(digits)]  # least significant first
    out = []
    for sym in range(segment.count - 1, -1, -1):
        value = 0
        for bit in range(segment.bits_per_symbol - 1, -1, -1):
            index = sym * stride + bit
            nibble = nibbles[index // 4] if index // 4 < len(nibbles) else 0
            value = (value << 1) | ((nibble >> (index % 4)) & 1)
        out.append(value)
    return out


def _play_encoded(segment: EncodedSegment, digits: str, out: list[int]) -> bool:
    start = sum(abs(d) for d in out)
    out.extend(segment.header)
    toggled = False
    for position, value in enumerate(_symbols(segment, digits)):
        if segment.toggle_symbol is not None and position == segment.toggle_symbol:
            value, toggled = 0, True
        cell = segment.symbols[value] if value < len(segment.symbols) else ()
        if not cell:
            raise RenderError("bad_value", f"symbol {value} has no cell")
        out.extend(cell)
    out.extend(segment.trailer)
    elapsed = sum(abs(d) for d in out) - start
    if segment.total_us and elapsed < segment.total_us:
        out.append(-(segment.total_us - elapsed))
    return toggled


def _play_group(definition: IrDefinition, tokens: tuple[KeyToken, ...]) -> tuple[tuple[int, ...], bool]:
    out: list[int] = []
    toggled = False
    for token in tokens:
        segment = definition.segments.get(token.segment)
        if token.value is not None:
            if not isinstance(segment, EncodedSegment):
                raise RenderError("unknown_segment" if segment is None else "segment_kind",
                                  f"{definition.name} has no encoded segment {token.segment!r}")
            toggled |= _play_encoded(segment, token.value, out)
        else:
            if not isinstance(segment, FixedSegment):
                raise RenderError("unknown_segment" if segment is None else "segment_kind",
                                  f"{definition.name} has no fixed segment {token.segment!r}")
            start = sum(abs(d) for d in out)
            out.extend(segment.atoms)
            elapsed = sum(abs(d) for d in out) - start
            if segment.total_us and segment.atoms and elapsed < segment.total_us:
                out.append(-(segment.total_us - elapsed))
    return tuple(out), toggled


def render_keycode(code: KeyCode, definition: IrDefinition) -> RenderedCode:
    """Render a parsed keycode with its protocol's definition."""

    start, t1 = _play_group(definition, code.start)
    repeat, t2 = _play_group(definition, code.repeat)
    finish, t3 = _play_group(definition, code.finish)
    return RenderedCode(definition.carrier_hz, start, repeat, finish, t1 or t2 or t3)


def merge(durations: Any) -> tuple[int, ...]:
    """Alternating mark/space microseconds, mark first: adjacent durations of one
    kind summed, a leading space dropped (the emitter is idle before it)."""

    merged: list[int] = []
    for value in durations:
        if not value:
            continue
        if merged and (merged[-1] > 0) == (value > 0):
            merged[-1] += value
        else:
            merged.append(value)
    while merged and merged[0] < 0:
        merged.pop(0)
    return tuple(abs(v) for v in merged)


def press_count(press_min_repeats: Optional[int]) -> int:
    """The device's repeat count: ``PressMinRepeats``, 3 when unset, at most 20."""

    if press_min_repeats is None or press_min_repeats < 0:
        return PRESS_MIN_REPEATS_DEFAULT
    return min(press_min_repeats, PRESS_MIN_REPEATS_MAX)


def press_timings(rendered: RenderedCode, press_min_repeats: Optional[int], press_floor: int = 1) -> tuple[int, ...]:
    """What one press sends, as the stock hub plays it (harmony-ng's documented rule,
    with ``N`` the device's repeat count and ``floor`` the protocol's):

    * start and a separate repeat sequence (NEC's frame, then its repeat code):
      the start, then the repeat ``max(N, floor - 1)`` times;
    * a repeat sequence only (most protocols): the frame ``max(N, floor)`` times;
    * a start only: the frame once, or ``floor`` times;

    then the finish sequence once.
    """

    n = press_count(press_min_repeats)
    start, repeat, finish = list(rendered.start), list(rendered.repeat), list(rendered.finish)
    if start and repeat:
        sequence = start + repeat * max(n, press_floor - 1)
    elif repeat:
        sequence = repeat * max(n, press_floor)
    else:
        sequence = start * max(1, press_floor)
    return merge(sequence + finish)


# --------------------------------------------------------------------------
# Stage 2: an outcome and a press for every IR command
# --------------------------------------------------------------------------


@dataclass(frozen=True)
class IrRendering:
    """``outcome``: ``ir:builtin``, ``ir:protocol_list``, ``ir:raw``,
    ``unrenderable:unknown_protocol`` or ``malformed:keycode``. ``timings_us`` is one
    press, alternating mark/space, mark first (empty when nothing renders)."""

    outcome: str
    carrier_hz: int = 0
    timings_us: tuple[int, ...] = ()
    toggle: bool = False
    protocol: Optional[str] = None
    problem: Optional[str] = None

    @property
    def renders(self) -> bool:
        return bool(self.timings_us)


def _name_key(name: str) -> str:
    return " ".join(name.split()).casefold()


def find_definition(definitions: Mapping[str, IrDefinition], protocol: str) -> Optional[IrDefinition]:
    """The definition for a keycode's protocol name. Keycodes sometimes spell a
    name in another case or spacing (``toshiba 32 Bit``), so that is ignored."""

    found = definitions.get(protocol)
    if found is not None:
        return found
    key = _name_key(protocol)
    return next((d for name, d in definitions.items() if _name_key(name) == key), None)


def user_definitions(backup: HarmonyBackup) -> dict[str, IrDefinition]:
    """The backup's ProtocolList definitions that this renderer can read."""

    out = {}
    for name, raw in backup.protocol_definitions.items():
        try:
            out[name] = definition_from_logitech(raw)
        except (ValueError, TypeError, KeyError):
            continue
    return out


def render_command(command: HarmonyCommand, *, press_min_repeats: Optional[int] = None,
                   definitions: Optional[Mapping[str, IrDefinition]] = None,
                   builtin: Optional[Mapping[str, IrDefinition]] = None) -> Optional[IrRendering]:
    """Render an IR command (H1 outcome ``ir:keycode``, ``ir:protocol_list`` or
    ``ir:raw``); ``None`` for every other command. A user definition wins over a
    built-in one of the same name, as on the hub."""

    if builtin is None:
        from .harmony_protocols import BUILTIN_DEFINITIONS as builtin
    if command.outcome == "ir:raw" and isinstance(command.code, RawCode):
        # Already alternating mark/space; a learned code is one run, sent once.
        return IrRendering("ir:raw", command.code.carrier_hz, command.code.timings_us)
    if command.outcome not in ("ir:keycode", "ir:protocol_list") or not isinstance(command.code, KeyCode):
        return None
    protocol = command.code.protocol
    definition = find_definition(definitions or {}, protocol) or find_definition(builtin, protocol)
    if definition is None:
        return IrRendering("unrenderable:unknown_protocol", protocol=protocol,
                           problem="no definition for this protocol: learn this button")
    try:
        rendered = render_keycode(command.code, definition)
    except RenderError as err:
        return IrRendering("malformed:keycode", protocol=protocol, problem=str(err))
    timings = press_timings(rendered, press_min_repeats, definition.press_floor)
    if not timings:
        return IrRendering("malformed:keycode", protocol=protocol, problem="the keycode renders to nothing")
    outcome = "ir:protocol_list" if definition.source == "protocol_list" else "ir:builtin"
    return IrRendering(outcome, rendered.carrier_hz, timings, rendered.toggle, protocol)


@dataclass(frozen=True)
class RenderedDevice:
    """A device's renderings (aligned with ``device.commands``; ``None`` for non-IR
    commands) and whether its power sequences can be sent."""

    device: HarmonyDevice
    renderings: tuple[Optional[IrRendering], ...]
    power_available: bool


def render_device(device: HarmonyDevice, *, definitions: Optional[Mapping[str, IrDefinition]] = None,
                  builtin: Optional[Mapping[str, IrDefinition]] = None) -> RenderedDevice:
    renderings = tuple(render_command(c, press_min_repeats=device.press_min_repeats,
                                      definitions=definitions, builtin=builtin) for c in device.commands)
    sendable = {c.name for c, r in zip(device.commands, renderings, strict=True) if r is not None and r.renders}
    sendable |= {c.name for c in device.commands if c.outcome.startswith("network:")}
    power = device.power
    steps = [s for s in power.on + power.off + power.toggle if s.command]
    available = power.style in ("always_on", "none") or (bool(steps) and all(s.command in sendable for s in steps))
    return RenderedDevice(device, renderings, available)


def render_backup(backup: HarmonyBackup, *, builtin: Optional[Mapping[str, IrDefinition]] = None) -> tuple[RenderedDevice, ...]:
    """Render every device of a backup with its own ProtocolList and the built-ins."""

    definitions = user_definitions(backup)
    return tuple(render_device(d, definitions=definitions, builtin=builtin) for d in backup.devices)


__all__ = [
    "EncodedSegment",
    "FixedSegment",
    "IrDefinition",
    "IrRendering",
    "PRESS_MIN_REPEATS_DEFAULT",
    "RenderError",
    "RenderedCode",
    "RenderedDevice",
    "definition_from_logitech",
    "merge",
    "press_count",
    "press_timings",
    "render_backup",
    "render_command",
    "render_device",
    "render_keycode",
    "segment_id",
    "user_definitions",
]
