"""Built-in IR protocol definitions for Harmony keycodes (Harmony import, H2).

A Harmony Hub's firmware carries the common protocols itself, so a backup's
ProtocolList.json leaves them out. These definitions stand in for them.

* **Timings** come from each protocol's public IRP notation (the JP1 / hifi-remote
  community's protocol documentation, as IrpTransmogrifier's protocol database
  gives it), written as unit multiples. Nothing is copied from Logitech's
  definitions.
* **Segment ids** (``0``, ``1``, ``Repeat``, ``Start``), bit counts and toggle
  positions are the ones Harmony keycodes use for the protocol name, so a
  keycode finds its segments.
* **Values** in a keycode are the frame's bits in send order, so a definition
  plays them as written: no per-protocol decoding. Some Harmony names store
  the frame's bits complemented (``inverted``); their definitions swap the
  cells instead of touching the value.

Where a public IRP pads a whole frame of several segments to a total length
(``^107m``), the last segment carries the padding less what comes before it:
exact for RC6's fixed-length frames, within a few milliseconds of the frame gap
for Samsung36 and Nokia32.

Provisional: add definitions as the Harmony IR archive's measurements rank
them (plan U3), each checked with ``scripts/harmony/check_ir_definitions.py``.
"""

from __future__ import annotations

from typing import Mapping

from .harmony_ir import EncodedSegment, FixedSegment, IrDefinition

Segments = dict[str, EncodedSegment | FixedSegment]


def _u(unit: float, *multiples: float) -> tuple[int, ...]:
    """Unit multiples as signed microseconds (negative: space)."""

    return tuple(int(round(m * unit)) for m in multiples)


def _pulse_distance(unit: float, bits: int, *, header=(), zero=(1, -1), one=(1, -3), trailer=(1,),
                    gap_us: int = 0, total_ms: float = 0, inverted: bool = False,
                    toggle_symbol: int | None = None) -> EncodedSegment:
    """A pulse-distance segment. ``inverted``: the keycode stores the frame's bits
    complemented, so symbol 0 plays the public ``one`` cell."""

    cells = (_u(unit, *zero), _u(unit, *one))
    return EncodedSegment(symbols=cells[::-1] if inverted else cells, count=bits, header=_u(unit, *header),
                          trailer=_u(unit, *trailer) + ((-gap_us,) if gap_us else ()),
                          total_us=int(total_ms * 1000), toggle_symbol=toggle_symbol)


def _biphase(unit: float, bits: int, *, inverted: bool = False, **kwargs) -> EncodedSegment:
    """A biphase segment, symbol 0 = mark then space (RC5's 0, RC6's 1)."""

    cells = (_u(unit, 1, -1), _u(unit, -1, 1))
    return EncodedSegment(symbols=cells[::-1] if inverted else cells, count=bits, **kwargs)


#: A pause some keycodes of these protocols name between frames (``Space``): no
#: IR, so not a protocol timing; the length is the one those keycodes expect.
_PAUSE = {
    "JerroldO1 16 Bit": FixedSegment((-268000,)),
    "Sharp 15 Bit 2": FixedSegment((-100000,)),
}


# --------------------------------------------------------------------------
# NEC family: {38.4k,564}<1,-1|1,-3>(16,-8,D:8,S:8,F:8,~F:8,1,^108m)
# --------------------------------------------------------------------------

#: NEC1's repeat code: (16,-4,1,^108m).
_NEC1_REPEAT = (16, -4, 1)


def _necx1_repeat(bit: int) -> tuple[int, ...]:
    """NECx1's repeat code, (8,-8,~D:1,1,^108m). ``~D:1`` depends on the code; a
    Harmony keycode names a fixed ``Repeat`` segment instead, so each protocol
    name sends the bit its codes have."""

    return (8, -8) + ((1, -3) if bit else (1, -1)) + (1,)


def _nec(name: str, family: str, *, header=(16, -8), repeat: tuple | None = None, total_ms: float = 108,
         carrier: int = 38400, inverted: bool = False) -> IrDefinition:
    """The NEC framing. ``repeat``: the fixed ``Repeat`` segment the keycodes name
    (padded to the frame length), or None when they repeat the whole frame."""

    unit = 564
    segments: Segments = {"0": _pulse_distance(unit, 32, header=header, total_ms=total_ms, inverted=inverted)}
    if repeat is not None:
        segments["Repeat"] = FixedSegment(_u(unit, *repeat), total_us=int(total_ms * 1000))
    return IrDefinition(name, carrier, segments, family=family)


def _aiwa() -> IrDefinition:
    """Aiwa: {38.123k,550}<1,-1|1,-3>(16,-8,D:8,S:5,~D:8,~S:5,F:8,~F:8,1,-42,(16,-8,1,-165)*)."""

    unit = 550
    return IrDefinition("Samsung 42 Bit", 38100, {
        "0": _pulse_distance(unit, 42, header=(16, -8), trailer=(1, -42)),
        "Repeat": FixedSegment(_u(unit, 16, -8, 1, -165)),
    }, family="Aiwa")


def _gi_cable() -> IrDefinition:
    """G.I.Cable: {38.7k,490}<1,-4.5|1,-9>(18,-9,F:8,D:4,C:4,1,-84,(18,-4.5,1,-178)*)."""

    unit = 490
    return IrDefinition("JerroldO1 16 Bit", 38700, {
        "0": _pulse_distance(unit, 16, header=(18, -9), zero=(1, -4.5), one=(1, -9), trailer=(1, -84)),
        "Repeat": FixedSegment(_u(unit, 18, -4.5, 1, -178)),
        "Space": _PAUSE["JerroldO1 16 Bit"],
    }, family="G.I.Cable")


def _audiovox() -> IrDefinition:
    """Audiovox: {40k,500}<1,-1|1,-3>(16,-8,D:8,1,-8,F:8,1,-40)*. The keycode
    plays the leader as ``Start`` and D and F (complemented) as segments 0 and 1."""

    unit = 500
    return IrDefinition("Daewoo 16 Bit", 40000, {
        "Start": FixedSegment(_u(unit, 16, -8)),
        "0": _pulse_distance(unit, 8, trailer=(1, -8), inverted=True),
        "1": _pulse_distance(unit, 8, trailer=(1, -40), inverted=True),
    }, family="Audiovox")


def _samsung36() -> IrDefinition:
    """Samsung36: {37.9k,560}<1,-1|1,-3>(4500u,-4500u,D:8,S:8,1,-9,E:4,F:8,~F:8,1,^108m)*.
    Segment 0 is D and S, segment 1 the 20 bits after the mid-frame gap."""

    unit = 560
    head = _pulse_distance(unit, 16, trailer=(1, -9))
    return IrDefinition("Samsung 16 and 20 Bit", 37900, {
        "0": EncodedSegment(head.symbols, 16, header=(4500, -4500), trailer=head.trailer),
        # ^108m from the frame's start; the leader and segment 0 take about 41.5 ms.
        "1": _pulse_distance(unit, 20, total_ms=108 - 41.5),
    }, family="Samsung36")


# --------------------------------------------------------------------------
# Other pulse-distance protocols
# --------------------------------------------------------------------------


def _kaseikyo(name: str, family: str) -> IrDefinition:
    """Kaseikyo (Panasonic, Denon-K): {37k,432}<1,-1|1,-3>(8,-4,48 bits,1,-173)*."""

    return IrDefinition(name, 37000, {
        "0": _pulse_distance(432, 48, header=(8, -4), trailer=(1, -173)),
    }, family=family)


def _rca(name: str, family: str, carrier: int, *, inverted: bool = False) -> IrDefinition:
    """RCA: {58k,460,msb}<1,-2|1,-4>(8,-8,D:4,F:8,~D:4,~F:8,1,-16)*; RCA-38 at 38.7k."""

    return IrDefinition(name, carrier, {
        "0": _pulse_distance(460, 24, header=(8, -8), zero=(1, -2), one=(1, -4), trailer=(1, -16),
                             inverted=inverted),
    }, family=family)


def _sony(bits: int) -> IrDefinition:
    """Sony SIRC: {40k,600}<1,-1|2,-1>(4,-1,F:7,D:5|8,[S:8],^45m); receivers act on
    the third frame, so a press sends at least three."""

    unit = 600
    segment = EncodedSegment(symbols=(_u(unit, 1, -1), _u(unit, 2, -1)), count=bits,
                             header=_u(unit, 4, -1), total_us=45000)
    return IrDefinition(f"Sony {bits} Bit", 40000, {"0": segment}, press_floor=3, family=f"Sony{bits}")


def _jvc() -> IrDefinition:
    """JVC: {38k,525}<1,-1|1,-3>(16,-8,(D:8,F:8,1,^59.08m)+): the leader is the
    keycode's ``Start`` segment, each frame its repeat."""

    unit = 525
    return IrDefinition("JVC 16 Bit", 38000, {
        "Start": FixedSegment(_u(unit, 16, -8)),
        "0": _pulse_distance(unit, 16, total_ms=59.08),
    }, family="JVC")


def _denon(name: str) -> IrDefinition:
    """Denon: {38k,264}<1,-3|1,-7>(D:5,F:8,0:2,1,^67m,(D:5,~F:8,3:2,1,^67m,...)*).
    The keycode holds both 15-bit frames as two tokens of segment ``0``."""

    segments: Segments = {"0": _pulse_distance(264, 15, zero=(1, -3), one=(1, -7), total_ms=67)}
    if name in _PAUSE:
        segments["Space"] = _PAUSE[name]
    return IrDefinition(name, 38000, segments, family="Denon")


def _mitsubishi() -> IrDefinition:
    """Mitsubishi: {32.6k,300}<1,-3|1,-7>(D:8,F:8,1,-80)*, bits complemented."""

    return IrDefinition("Mitsubishi 16 Bit 2", 32600, {
        "0": _pulse_distance(300, 16, zero=(1, -3), one=(1, -7), trailer=(1, -80), inverted=True),
    }, family="Mitsubishi")


def _panasonic_old() -> IrDefinition:
    """Panasonic_Old: {57.6k,833}<1,-1|1,-3>(4,-4,D:5,F:6,~D:5,~F:6,1,-44m)*."""

    return IrDefinition("SA 22 Bit", 57600, {
        "0": _pulse_distance(833, 22, header=(4, -4), gap_us=44000),
    }, family="Panasonic_Old")


def _emerson() -> IrDefinition:
    """Emerson: {36.7k,872}<1,-1|1,-3>(4,-4,D:6,F:6,~D:6,~F:6,1,-39)*."""

    return IrDefinition("Hitachi 24 Bit", 36700, {
        "0": _pulse_distance(872, 24, header=(4, -4), trailer=(1, -39)),
    }, family="Emerson")


def _thomson7() -> IrDefinition:
    """Thomson7: {33k,500}<1,-4|1,-9>(D:4,T:1,F:7,1,^80m)*, toggle the fifth bit."""

    return IrDefinition("Thomson 12 Bit Toggle", 33000, {
        "0": _pulse_distance(500, 12, zero=(1, -4), one=(1, -9), total_ms=80, toggle_symbol=4),
    }, family="Thomson7")


def _recs80() -> IrDefinition:
    """RECS80: {38k,158,msb}<1,-31|1,-47>(1:1,T:1,D:3,F:6,1,-45m)*, toggle the second bit."""

    return IrDefinition("Philips RECS80 11 Bit", 38000, {
        "0": _pulse_distance(158, 11, zero=(1, -31), one=(1, -47), gap_us=45000, toggle_symbol=1),
    }, family="RECS80")


def _dish() -> IrDefinition:
    """Dish_Network: {57.6k,406}<1,-7|1,-4>(1,-15,(F:-6,S:5,D:5,1,-15)+). The
    keycode's ``Start`` is the leader and its mark; each frame is sixteen
    space-then-mark cells (bits complemented) and the gap with the next mark."""

    unit = 406
    return IrDefinition("Bell 16 Bit", 57600, {
        "Start": FixedSegment(_u(unit, 1, -15, 1)),
        "0": EncodedSegment(symbols=(_u(unit, -4, 1), _u(unit, -7, 1)), count=16, trailer=_u(unit, -15, 1)),
    }, family="Dish_Network")


# --------------------------------------------------------------------------
# Biphase: RC5 and RC6
# --------------------------------------------------------------------------


def _rc5(name: str, *, inverted: bool = False) -> IrDefinition:
    """Philips RC-5: {36k,889,msb}<1,-1|-1,1>(1,~F:1:6,T:1,D:5,F:6,^114m). The
    keycode's 13 bits are the second start bit, the toggle, D and F; the leading
    mark is the first start bit's audible half."""

    unit = 889
    segment = _biphase(unit, 13, inverted=inverted, header=_u(unit, 1), total_us=114000, toggle_symbol=1)
    return IrDefinition(name, 36000, {"0": segment}, family="RC5")


def _rc6(name: str, family: str) -> IrDefinition:
    """RC6: {36k,444,msb}<-1,1|1,-1>(6,-2,1:1,M:3,<-2,2|2,-2>(T:1),D:8,F:8,^107m).
    Segment 0 is the leader, the start bit and the mode, segment 1 the double-width
    toggle, segment 2 D and F; the keycode stores all three complemented."""

    unit = 444
    frame_before_data = (6 + 2) + 4 * 2 + 4  # leader, start + mode, toggle: in units
    return IrDefinition(name, 36000, {
        "0": _biphase(unit, 4, header=_u(unit, 6, -2)),
        "1": EncodedSegment(symbols=(_u(unit, 2, -2), _u(unit, -2, 2)), count=1, toggle_symbol=0),
        "2": _biphase(unit, 16, total_us=107000 - frame_before_data * unit),
    }, family=family)


def _mce() -> IrDefinition:
    """MCE (RC6-6-32): {36k,444,msb}<-1,1|1,-1>(6,-2,1:1,6:3,-2,2,OEM1:8,S:8,T:1,D:7,F:8,^107m)
    with OEM1 = 128. The keycode's 30 bits start at OEM1's third bit, toggle the
    fifteenth, complemented; the header plays everything before them."""

    unit = 444
    header = _u(unit, 6, -2, 1, -1, 1, -1, 1, -1, -1, 1, -2, 2, 1, -1, -1, 1)
    return IrDefinition("Microsoft 30 Bit", 36000, {
        "0": _biphase(unit, 30, header=header, total_us=107000, toggle_symbol=14),
    }, family="MCE")


# --------------------------------------------------------------------------
# Quad (two bits per symbol)
# --------------------------------------------------------------------------


def _nokia32() -> IrDefinition:
    """Nokia32: {36k,1p,msb}<6,-10|6,-16|6,-22|6,-28>(15,-10,D:8,S:8,T:1,X:7,F:8,6,^100m).
    Segment 0 is D and S; segment 1 (or 3) the pair holding the toggle and X's top
    bit, 0 (or 1); segment 2 the rest of X and F."""

    unit = 1e6 / 36000
    quad = tuple(_u(unit, 6, -s) for s in (10, 16, 22, 28))
    return IrDefinition("Galaxis 16 Bit Quad Toggle", 36000, {
        "0": EncodedSegment(quad, 8, bits_per_symbol=2, header=_u(unit, 15, -10)),
        "1": EncodedSegment((quad[0], quad[2]), 1, toggle_symbol=0),
        "3": EncodedSegment((quad[1], quad[3]), 1, toggle_symbol=0),
        # ^100m from the frame's start; the leader and nine symbols take about 7 ms.
        "2": EncodedSegment(quad, 7, bits_per_symbol=2, trailer=_u(unit, 6), total_us=93000),
    }, family="Nokia32")


def _directv() -> IrDefinition:
    """DirecTV (parameter 3): {38k,600,msb}<1,-1|1,-2|2,-1|2,-2>([10][5],-2,D:4,F:8,C:4,1,-50)+.
    The keycode pairs each space with the following mark: nine symbols, the first
    holding the leader's -2, the last the closing 1. Segment 0 is the first frame
    (leader 10), segment 1 a repeat (leader 5)."""

    unit = 600
    cells = (_u(unit, -2, 1), _u(unit, -2, 2), _u(unit, -1, 1), _u(unit, -1, 2))
    return IrDefinition("Russound 9 Bit Quad", 38000, {
        "0": EncodedSegment(cells, 9, bits_per_symbol=2, header=_u(unit, 10), trailer=_u(unit, -50)),
        "1": EncodedSegment(cells, 9, bits_per_symbol=2, header=_u(unit, 5), trailer=_u(unit, -50)),
    }, family="DirecTV")


def _definitions() -> dict[str, IrDefinition]:
    defs = [
        # NEC framing.
        _nec("Toshiba 32 Bit", "NEC1", repeat=_NEC1_REPEAT),
        _nec("Samsung 32 Bit", "NECx1", header=(8, -8), repeat=_necx1_repeat(0)),
        _nec("SamsungO1 32 Bit", "NECx1", header=(8, -8), repeat=_necx1_repeat(0)),
        _nec("LG 32 Bit", "NECx1", header=(8, -8), repeat=_necx1_repeat(1)),
        _nec("GoVideoO1 32 Bit", "NECx", header=(8, -8)),
        _nec("GoVideo 32 Bit", "NECx", header=(8, -8), inverted=True),
        _nec("Memorex 32 Bit", "NEC-f16"),
        _nec("MemorexO1 32 Bit", "NEC-f16"),
        _nec("MemorexV2 32 Bit", "NEC"),
        _nec("Pioneer 32 Bit", "Pioneer", carrier=40000),
        _nec("Pioneer 32 Bit Dual", "Pioneer-2Part", carrier=40000, total_ms=90),
        _aiwa(),
        _gi_cable(),
        _audiovox(),
        _samsung36(),
        # Other pulse distance.
        _kaseikyo("Panasonic 48 Bit", "Panasonic"),
        _kaseikyo("PanasonicV2 48 Bit", "Denon-K"),
        _kaseikyo("Sharp 48 Bit 2", "Denon-K"),
        _rca("RCA 24 Bit 3", "RCA", 58000),
        _rca("RCAV1 LF 24 Bit", "RCA-38", 38700, inverted=True),
        _sony(12),
        _sony(15),
        _sony(20),
        _jvc(),
        _denon("Sharp 15 Bit 2"),
        _denon("Sharp 15 Bit"),
        _mitsubishi(),
        _panasonic_old(),
        _emerson(),
        _thomson7(),
        _recs80(),
        _dish(),
        # Biphase.
        _rc5("Philips RC5 13 Bit Toggle"),
        _rc5("ThuleV1 13 Bit Toggle"),
        _rc5("Magnavox 13 Bit", inverted=True),
        _rc6("Philips 16 Bit LongToggle", "RC6"),
        _rc6("Philips Hurd 16 Bit LongToggle", "RC6-M-16"),
        _mce(),
        # Quad.
        _nokia32(),
        _directv(),
    ]
    return {d.name: d for d in defs}


#: Built-in definitions by Harmony protocol name.
BUILTIN_DEFINITIONS: Mapping[str, IrDefinition] = _definitions()

__all__ = ["BUILTIN_DEFINITIONS"]
