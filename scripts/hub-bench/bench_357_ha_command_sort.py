"""bench_357: command sort through the deployed Home Assistant (command sort P6).

Plan: docs/internal/command-sort-plan.md, P6. Drives HA over its own
WebSocket API, the calls the card makes, on the X1S (expendable):

    1. refresh one device from the hub, read the structural bundle and the
       device-mode keymap: both list the commands in the stored order;
    2. edit the bundle's key_sort to the reversed order; the sync plan
       preview must be one command_sort_rewrite step;
    3. device/sync; the keymap follows at once (cache), and again after a
       fresh read from the hub;
    4. write the original order back the same way and check it.

Usage:
    .venv-bench\\Scripts\\python.exe scripts\\hub-bench\\bench_357_ha_command_sort.py [device_id]
"""

from __future__ import annotations

import copy
import json
import sys
import time

import ha_bench

ENTRY = "01KBXGR6FW407KG891NYR5RYNC"  # X1S
DOMAIN = "sofabaton_x1s"
DEVICE = int(sys.argv[1]) if len(sys.argv) > 1 else 5
checks: list[tuple[str, bool, str]] = []


def check(label: str, ok: bool, detail: str = "") -> bool:
    checks.append((label, bool(ok), detail))
    print(f"  {'OK  ' if ok else 'FAIL'} {label}" + (f" - {detail}" if detail else ""), flush=True)
    return bool(ok)


def device_row(bundle: dict, dev: int) -> dict:
    return next(d for d in bundle.get("devices") or [] if int((d.get("device") or {}).get("device_id") or 0) == dev)


def order_of(row: dict) -> list[int]:
    ids = [int(c.get("command_id")) for c in row.get("commands") or []]
    body = bytes.fromhex(str((row.get("key_sort") or {}).get("msg_hex") or "").replace(" ", ""))
    pairs = [(body[i], body[i + 1]) for i in range(0, len(body) - 1, 2)]
    positioned = [c for c, p in sorted(pairs, key=lambda cp: cp[1]) if c in ids and 1 <= p <= 0xFE]
    return positioned + sorted(set(ids) - set(positioned))


def with_order(bundle: dict, dev: int, order: list[int]) -> dict:
    edited = copy.deepcopy(bundle)
    device_row(edited, dev)["key_sort"] = {
        "device_id": dev, "msg_hex": " ".join(f"{c:02x} {i + 1:02x}" for i, c in enumerate(order)),
    }
    return edited


def keymap_order(ws: ha_bench.HaWs) -> list[int]:
    result = ws.ok({"type": f"{DOMAIN}/device/keymap", "entry_id": ENTRY, "device_id": DEVICE})
    keymap = (result or {}).get("keymap") or result or {}
    return [int(c["command_id"]) for c in keymap.get("commands") or []]


def refresh(ws: ha_bench.HaWs) -> None:
    ws.ok({"type": f"{DOMAIN}/persistent_cache/refresh", "entry_id": ENTRY, "kind": "device", "target_id": DEVICE},
          timeout=180)


def bundle_now(ws: ha_bench.HaWs) -> dict:
    return ws.ok({"type": f"{DOMAIN}/cache/structural_bundle", "entry_id": ENTRY})["bundle"]


def wait_op(ws: ha_bench.HaWs, kind: str, timeout: float = 300.0) -> dict:
    deadline = time.time() + timeout
    last = None
    while time.time() < deadline:
        op = (ws.ok({"type": f"{DOMAIN}/backup/state", "entry_id": ENTRY}) or {}).get(kind) or {}
        msg = f"[{op.get('completed_steps')}/{op.get('total_steps')}] {op.get('phase')}: {op.get('message')}"
        if msg != last:
            print("     ", msg, flush=True)
            last = msg
        if op.get("status") in {"success", "failed", "error"}:
            return op
        time.sleep(1.0)
    raise TimeoutError(f"{kind} did not finish within {timeout}s")


def sync_to(ws: ha_bench.HaWs, order: list[int], tag: str) -> None:
    base = bundle_now(ws)
    edited = with_order(base, DEVICE, order)
    plan = ws.ok({"type": f"{DOMAIN}/device/sync_plan", "entry_id": ENTRY, "device_id": DEVICE,
                  "baseline": base, "edited": edited})
    kinds = [s.get("kind") for s in (plan or {}).get("steps") or []]
    check(f"{tag}: plan preview is one order write", kinds == ["command_sort_rewrite"], str(kinds))
    started = time.time()
    ws.ok({"type": f"{DOMAIN}/device/sync", "entry_id": ENTRY, "device_id": DEVICE,
           "baseline": base, "edited": edited}, timeout=240)
    op = wait_op(ws, "device_sync")
    check(f"{tag}: device/sync finished", op.get("status") == "success",
          f"{op.get('status')} {op.get('message')} in {round(time.time() - started, 1)} s")
    check(f"{tag}: device-mode keymap follows at once", keymap_order(ws) == order)
    refresh(ws)
    check(f"{tag}: fresh read from the hub has the order", order_of(device_row(bundle_now(ws), DEVICE)) == order
          and keymap_order(ws) == order, f"keymap={keymap_order(ws)}")


ws = ha_bench.wait_for_ha()
refresh(ws)
row = device_row(bundle_now(ws), DEVICE)
original = order_of(row)
names = {int(c["command_id"]): c.get("name") for c in row.get("commands") or []}
print(f"device {DEVICE} {row['device'].get('name')!r}: {[names[c] for c in original]}", flush=True)
check("structural bundle and device-mode keymap agree on the stored order", keymap_order(ws) == original,
      f"bundle={original} keymap={keymap_order(ws)}")
if len(original) > 1:
    sync_to(ws, list(reversed(original)), "reversed")
    sync_to(ws, original, "restored")
ws.close()
print(json.dumps({"device": DEVICE, "original": original}), flush=True)
failed = [c for c in checks if not c[1]]
print(f"\n{len(checks) - len(failed)}/{len(checks)} checks passed", flush=True)
sys.exit(1 if failed else 0)
