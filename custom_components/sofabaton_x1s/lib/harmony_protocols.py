"""Built-in IR protocol definitions for Harmony keycodes (Harmony import, H2).

A Harmony Hub's firmware carries the common protocols itself, so a backup's
ProtocolList.json leaves them out. These definitions stand in for them.

* **Timings** come from each protocol's public IRP notation (the JP1 / hifi-remote
  community's protocol documentation, as IrpTransmogrifier uses it), written as
  unit multiples. Nothing is copied from Logitech's definitions.
* **Segment ids** (``0``, ``Repeat``, ``Start``) and bit counts are the ones
  Harmony keycodes use for the protocol name, so a keycode finds its segments.
* **Values** in a keycode are the frame's bits in send order, so a definition
  plays them as written: no per-protocol decoding.

Where the public protocol has no repeat code but Logitech's keycodes reference
one (Samsung 32 Bit's ``Repeat``), the segment is empty and one press sends one
frame.

Provisional: add definitions as the Harmony IR archive's measurements rank
them (plan U3), each checked with ``scripts/harmony/check_ir_definitions.py``.
"""

from __future__ import annotations

from typing import Mapping

from .harmony_ir import EncodedSegment, FixedSegment, IrDefinition


def _u(unit: float, *multiples: float) -> tuple[int, ...]:
    """Unit multiples as signed microseconds (negative: space)."""

    return tuple(int(round(m * unit)) for m in multiples)


def _pulse_distance(unit: float, bits: int, *, header=(), zero=(1, -1), one=(1, -3), trailer=(1,),
                    total_ms: float = 0) -> EncodedSegment:
    return EncodedSegment(symbols=(_u(unit, *zero), _u(unit, *one)), count=bits, header=_u(unit, *header),
                          trailer=_u(unit, *trailer), total_us=int(total_ms * 1000))


def _nec(name: str, family: str, *, header=(16, -8), repeat=(16, -4, 1), carrier=38400) -> IrDefinition:
    """NEC framing: {38.4k,564}<1,-1|1,-3>(header,32 bits,1,^108m)."""

    unit = 564
    segments: dict[str, EncodedSegment | FixedSegment] = {
        "0": _pulse_distance(unit, 32, header=header, total_ms=108),
        "Repeat": FixedSegment(_u(unit, *repeat), total_us=108000) if repeat else FixedSegment(()),
    }
    return IrDefinition(name, carrier, segments, family=family)


def _sony(bits: int) -> IrDefinition:
    """Sony SIRC: {40k,600}<1,-1|2,-1>(4,-1,F:7,D:5|8,[S:8],^45m); receivers act on
    the third frame, so a press sends at least three."""

    unit = 600
    segment = EncodedSegment(symbols=(_u(unit, 1, -1), _u(unit, 2, -1)), count=bits,
                             header=_u(unit, 4, -1), total_us=45000)
    return IrDefinition(f"Sony {bits} Bit", 40000, {"0": segment}, press_floor=3, family=f"Sony{bits}")


def _rc5() -> IrDefinition:
    """Philips RC-5: {36k,889,msb}<1,-1|-1,1>(1,~F:1:6,T:1,D:5,F:6,^114m). The
    keycode's 13 bits are the second start bit, the toggle, D and F; the leading
    mark is the first start bit's audible half."""

    unit = 889
    segment = EncodedSegment(symbols=(_u(unit, 1, -1), _u(unit, -1, 1)), count=13, header=_u(unit, 1),
                             total_us=114000, toggle_symbol=1)
    return IrDefinition("Philips RC5 13 Bit Toggle", 36000, {"0": segment}, family="RC5")


def _jvc() -> IrDefinition:
    """JVC: {38k,525}<1,-1|1,-3>(16,-8,(D:8,F:8,1,^59.08m)+): the leader is the
    keycode's ``Start`` segment, each frame its repeat."""

    unit = 525
    return IrDefinition("JVC 16 Bit", 38000, {
        "Start": FixedSegment(_u(unit, 16, -8)),
        "0": _pulse_distance(unit, 16, total_ms=59.08),
    }, family="JVC")


def _denon() -> IrDefinition:
    """Denon: {38k,264}<1,-3|1,-7>(D:5,F:8,0:2,1,-165,D:5,~F:8,3:2,1,-165)*. The
    keycode holds both 15-bit frames as two tokens of segment ``0``."""

    unit = 264
    return IrDefinition("Sharp 15 Bit 2", 38000, {
        "0": _pulse_distance(unit, 15, zero=(1, -3), one=(1, -7), trailer=(1, -165)),
    }, family="Denon")


def _definitions() -> dict[str, IrDefinition]:
    defs = [
        _nec("Toshiba 32 Bit", "NEC1"),
        # NECx: a 4.5 ms leader; the public protocol repeats whole frames, not a
        # repeat code, so the keycode's Repeat is silent.
        _nec("Samsung 32 Bit", "NECx", header=(8, -8), repeat=()),
        _sony(12),
        _sony(15),
        _sony(20),
        _rc5(),
        _jvc(),
        _denon(),
    ]
    return {d.name: d for d in defs}


#: Built-in definitions by Harmony protocol name.
BUILTIN_DEFINITIONS: Mapping[str, IrDefinition] = _definitions()

__all__ = ["BUILTIN_DEFINITIONS"]
