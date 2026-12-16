#!/usr/bin/env python3
"""Check the built-in Harmony IR definitions against the Harmony IR archive.

For each protocol in lib/harmony_protocols.py, render the archive's keycodes with
our definition and compare them with the archive's own Pronto rendering of the
same command (toggle bit 0): our start sequence with the Pronto once sequence,
our repeat sequence with the Pronto repeat sequence, duration by duration.

    git clone --depth 1 https://github.com/pickysysadmin/logitech-harmony-ir-archive.git <dir>
    python -I scripts/harmony/check_ir_definitions.py <dir> [--limit N]

A duration passes within 25% or 120 us, whichever is larger: wide enough for
public nominal timings against Logitech's measured ones, far too narrow for a
wrong bit (a NEC zero is 564 us of space, a one 1692 us). The last duration of a
sequence is its lead-out gap and only has to be a space. Prints rates per
protocol and the first mismatch of each kind; no codes are printed.
"""

from __future__ import annotations

import argparse
import collections
import importlib.util
import json
import pathlib
import sys

REPO = pathlib.Path(__file__).resolve().parents[2]
LIB = REPO / "custom_components" / "sofabaton_x1s" / "lib"


def _load_lib():
    spec = importlib.util.spec_from_file_location("sofabaton", LIB / "__init__.py", submodule_search_locations=[str(LIB)])
    module = importlib.util.module_from_spec(spec)
    sys.modules["sofabaton"] = module
    spec.loader.exec_module(module)
    from sofabaton import harmony_backup, harmony_ir, harmony_protocols
    return harmony_backup, harmony_ir, harmony_protocols


def pronto_sequences(text: str) -> tuple[list[int], list[int]] | None:
    words = [int(w, 16) for w in text.split()]
    if len(words) < 4 or words[0] != 0:
        return None
    unit = words[1] * 0.241246
    once, repeat = words[2], words[3]
    body = words[4:]
    if len(body) < 2 * (once + repeat):
        return None

    def seq(lo: int, hi: int) -> list[int]:
        return [round(body[i] * unit) * (1 if (i - lo) % 2 == 0 else -1) for i in range(lo, hi)]

    return seq(0, 2 * once), seq(2 * once, 2 * (once + repeat))


def close(ours: tuple[int, ...], theirs: tuple[int, ...]) -> str | None:
    """None when they match; else what differs."""

    if len(ours) != len(theirs):
        return f"length {len(ours)} vs {len(theirs)}"
    for i, (a, b) in enumerate(zip(ours, theirs, strict=True)):
        if i == len(ours) - 1 and i % 2 == 1:
            continue  # the lead-out gap
        if abs(a - b) > max(0.25 * b, 120):
            return f"duration {i}: {a} vs {b}"
    return None


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("archive", type=pathlib.Path)
    parser.add_argument("--limit", type=int, default=2000, help="commands checked per protocol (default 2000)")
    args = parser.parse_args(argv)
    harmony_backup, harmony_ir, harmony_protocols = _load_lib()
    builtin = harmony_protocols.BUILTIN_DEFINITIONS

    seen = collections.Counter()
    results: dict[str, collections.Counter] = collections.defaultdict(collections.Counter)
    first_failure: dict[tuple[str, str], str] = {}
    spellings: dict[str, collections.Counter] = collections.defaultdict(collections.Counter)
    for path in sorted((args.archive / "codesets").rglob("*.json")):
        for cmd in json.loads(path.read_text(encoding="utf-8")).get("commands", []):
            proto = cmd.get("protocol")
            if proto not in builtin:
                continue
            seen[proto] += 1
            code = harmony_backup.parse_keycode(cmd.get("keycode") or "")
            if code is not None:
                spellings[proto][code.protocol] += 1
            if results[proto]["checked"] >= args.limit:
                continue
            results[proto]["checked"] += 1
            pronto = pronto_sequences(cmd.get("pronto") or "")
            if code is None or pronto is None:
                results[proto]["no_reference"] += 1
                continue
            try:
                rendered = harmony_ir.render_keycode(code, builtin[proto])
            except harmony_ir.RenderError as err:
                results[proto]["render_error"] += 1
                first_failure.setdefault((proto, "render_error"), str(err))
                continue
            # The archive's Pronto: once = the start group then one copy of the repeat
            # group; repeat = the repeat group, when there is a start group.
            once, repeat = pronto
            silent_repeat = bool(code.repeat) and not harmony_ir.merge(rendered.repeat)
            if silent_repeat:
                results[proto]["repeat_silent_by_design"] += 1
                # Compare the start alone with the matching head of Pronto's once part.
                ours_start = harmony_ir.merge(rendered.start)
                checks = [("once", ours_start, harmony_ir.merge(once)[: len(ours_start)])]
            else:
                checks = [("once", harmony_ir.merge(rendered.start + rendered.repeat), harmony_ir.merge(once))]
                if rendered.start:
                    checks.append(("repeat", harmony_ir.merge(rendered.repeat), harmony_ir.merge(repeat)))
            ok = True
            for part, ours_m, theirs_m in checks:
                problem = close(ours_m, theirs_m)
                if problem:
                    ok = False
                    results[proto][f"{part}_mismatch"] += 1
                    first_failure.setdefault((proto, part), problem)
            results[proto]["pass" if ok else "fail"] += 1

    print(f"{'protocol':<28} {'in archive':>10} {'checked':>8} {'pass':>8} {'fail':>6}  notes")
    for proto in builtin:
        r = results[proto]
        notes = {k: v for k, v in r.items() if k not in ("checked", "pass", "fail")}
        print(f"{proto:<28} {seen[proto]:>10} {r['checked']:>8} {r['pass']:>8} {r['fail']:>6}  {dict(notes) or ''}")
        other = {s: n for s, n in spellings[proto].items() if s != proto}
        if other:
            print(f"{'':<28} keycode spellings other than the name: {other}")
    if first_failure:
        print("\nfirst mismatch of each kind:")
        for (proto, part), problem in first_failure.items():
            print(f"  {proto} / {part}: {problem}")
    return 0 if all(results[p]["fail"] == 0 and results[p]["render_error"] == 0 for p in builtin) else 1


if __name__ == "__main__":
    sys.exit(main())
