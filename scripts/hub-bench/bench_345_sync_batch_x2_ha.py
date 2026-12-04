"""#328 plan P1 on the X2, through the REAL HA path, sandbox only, with
Marcel watching the physical remote.

The X2 is production (used daily): the run only creates, edits and deletes
its own "J P1 Bench" activity and "J P1 Wifi" Wifi Device. It never touches
a real device or activity and never sends a full remote sync itself (on the
X2 a create sends the order-only sync plus per-item syncs, a delete none).

Same frame-order check as bench_344 (every sync frame after the work's last
write and read, one batch close per piece of hub work), plus Marcel's eyes:
after every step the script stops and asks what the remote shows, and the
answer goes into the report.

1. cache/refresh_all (read-only, no sync): the start state of the real
   activities and devices;
2. create the activity "J P1 Bench";
3. Wifi Commands create deploy "J P1 Wifi" (HTTP) into it: RED + two
   favorites + an input;
4. editor Sync: UP / LEFT / OK on Wifi commands 4-6, favorites 7 and 8;
5. three actions back to back (RIGHT, DOWN, a favorite): each call ends
   with its own per-item sync and the next call's write follows at once,
   the overlap #328 is about;
6. delete the activity, then the Wifi record (which deletes the hub device);
7. cache/refresh_all again: every real activity and device as at the start,
   nothing named "J P1" left.

At least MIN_GAP_S passes between a step's syncs and the next step's first
write (except inside step 5), and 180 s before the final read.

Run it in a terminal (it asks questions):
    .venv-bench\\Scripts\\python.exe scripts\\hub-bench\\bench_345_sync_batch_x2_ha.py x2

Report: out/bench_345_sync_batch_x2_<ts>.json (Tally) plus
out/bench_345_detail_<ts>.json (timelines and Marcel's answers).
"""

from __future__ import annotations

import copy
import os
import json
import sys
import time

import bench_344_sync_batch_ha as b44
import ha_bench as hb

ACT_NAME = "J P1 Bench"
WIFI_NAME = "J P1 Wifi"
MIN_GAP_S = 60
STAMP = time.strftime("%Y%m%d-%H%M%S")

tally = hb.Tally("bench_345_sync_batch_x2")
check = tally.check
# bench_344's helpers (judge, refresh_all, activity_sync, wifi_record) report
# into this run's tally and look for this run's scratch names.
b44.tally = tally
b44.check = tally.check
b44.WIFI_NAME = WIFI_NAME
answers: list[dict] = []
last_sync = [0.0]


ANSWERS_FILE = os.environ.get("BENCH_ANSWERS", "")


def _answer_from_file(index: int) -> str:
    """Answer ``index`` (0-based) from the BENCH_ANSWERS file, one answer per
    line, written by whoever relays Marcel's replies (no terminal at hand)."""

    print(f">>> waiting for answer {index + 1} in {ANSWERS_FILE}", flush=True)
    while True:
        try:
            with open(ANSWERS_FILE, encoding="utf-8") as handle:
                lines = handle.read().splitlines()
        except OSError:
            lines = []
        if len(lines) > index:
            return lines[index].strip()
        time.sleep(1)


def ask(question: str) -> str:
    print(f"\n>>> {question}", flush=True)
    if ANSWERS_FILE:
        answer = _answer_from_file(len(answers)) or "y"
        print(f">>> answer: {answer}", flush=True)
    else:
        try:
            answer = input(">>> y / n / a note (Enter = y): ").strip() or "y"
        except EOFError:
            answer = "(no answer)"
    answers.append({"time": time.strftime("%H:%M:%S"), "question": question, "answer": answer})
    check(f"Marcel: {question}", not answer.lower().startswith("n"), answer)
    return answer


def gap(min_s: float = MIN_GAP_S) -> None:
    wait = min_s - (time.time() - last_sync[0])
    if wait > 0:
        print(f"  ... {wait:.0f} s so the last remote sync has had time to finish", flush=True)
        time.sleep(wait)


def judged(label: str, mark: int, hub: hb.Hub, *, closes: int, expect_syncs: bool) -> None:
    time.sleep(5)
    b44.judge(label, hb.log_since(mark), hub, closes=closes, expect_syncs=expect_syncs)
    last_sync[0] = time.time()


def scratch_activity_id(ws: hb.HaWs, hub: hb.Hub) -> int | None:
    bundle, _ = hb.structural_bundle(ws, hub)
    for row in (bundle or {}).get("activities") or []:
        if str((row.get("device") or {}).get("name") or "") == ACT_NAME:
            return int(row["device"]["device_id"])
    return None


def wifi_config(act_id: int) -> list[dict]:
    slots = [b44.slot(n) for n in range(1, 11)]
    for n in range(4, 11):
        slots[n - 1]["name"] = f"J Cmd {n}"
    slots[0].update({"name": "J One", "hard_button": "red", "add_as_favorite": True, "activities": [str(act_id)]})
    slots[1].update({"name": "J Two", "add_as_favorite": True, "activities": [str(act_id)]})
    slots[2].update({"name": "J Three", "add_as_favorite": False, "input_activity_id": str(act_id)})
    return slots


def next_button_id(act: dict) -> int:
    top = 0
    for row in list(act.get("favorite_slots") or []) + list(act.get("macros") or []):
        bid = int(row.get("button_id") or 0)
        if bid not in (198, 199):
            top = max(top, bid)
    return top + 1


def delete_scratch(ws: hb.HaWs, hub: hb.Hub, *, step: str) -> None:
    act_id = scratch_activity_id(ws, hub)
    if act_id:
        gap()
        mark = hb.log_mark()
        ws.ok({"type": f"{hb.DOMAIN}/activity/delete", "entry_id": hub.entry_id, "activity_id": act_id}, timeout=600)
        judged(f"{step} activity delete", mark, hub, closes=1, expect_syncs=False)
        ask(f"Remote: '{ACT_NAME}' is gone and every real activity is still there?")
    record = b44.wifi_record(ws, hub)
    if record:
        gap()
        mark = hb.log_mark()
        ws.ok({"type": f"{hb.DOMAIN}/command_device/delete", "entry_id": hub.entry_id,
               "device_key": record["device_key"]}, timeout=600)
        judged(f"{step} record delete", mark, hub, closes=1, expect_syncs=False)
        ask("Remote: the activity list is still complete?")


def main() -> int:
    if (sys.argv[1].lower() if len(sys.argv) > 1 else "") != "x2":
        raise SystemExit("usage: bench_345_sync_batch_x2_ha.py x2  (X2 sandbox only)")
    ws = hb.wait_for_ha()
    hub = hb.resolve_hub(ws, "X2")
    hub.wait_connected(ws)

    if scratch_activity_id(ws, hub) or b44.wifi_record(ws, hub):
        print("  removing scratch items left by an earlier run", flush=True)
        delete_scratch(ws, hub, step="0 leftover")

    # -- 1: start state --------------------------------------------------------------------------
    tally.section("1: read-only refresh (start state)")
    mark = hb.log_mark()
    b44.refresh_all(ws, hub)
    time.sleep(3)
    b44.judge("1 refresh", hb.log_since(mark), hub, closes=1, expect_syncs=False)
    original, _ = hb.structural_bundle(ws, hub)
    (hb.OUT / f"bench_345_original_{STAMP}.json").write_text(json.dumps(original), encoding="utf-8")
    real = {int(a["device"]["device_id"]): b44.act_shape(a) for a in original.get("activities") or []}
    names = [str(a["device"].get("name")) for a in original.get("activities") or []]
    devices0 = sorted((int(d["device"]["device_id"]), d["device"].get("name"), len(d.get("commands") or []))
                      for d in original.get("devices") or [])
    ask(f"Before we start: the remote lists these {len(names)} activities: {', '.join(names)}?")

    try:
        # -- 2: activity create --------------------------------------------------------------------
        tally.section("2: create the scratch activity")
        mark = hb.log_mark()
        res = ws.ok({"type": f"{hb.DOMAIN}/activity/create", "entry_id": hub.entry_id, "name": ACT_NAME})
        act_id = next((int(res[k]) for k in ("activity_id", "device_id", "id") if isinstance(res.get(k), int)), 0)
        act_id = act_id or scratch_activity_id(ws, hub) or 0
        check("2: activity created", bool(act_id), str(res)[:200])
        if not act_id:
            return tally.finish()
        tally.note(f"scratch activity id {act_id} (0x{act_id:02X})")
        judged("2 activity create", mark, hub, closes=1, expect_syncs=True)
        ask(f"Remote: '{ACT_NAME}' is in the activity list and every real activity is still there?")

        # -- 3: Wifi Commands create deploy ----------------------------------------------------
        tally.section("3: Wifi Commands create deploy")
        gap()
        created = ws.ok({"type": f"{hb.DOMAIN}/command_device/create", "entry_id": hub.entry_id,
                         "device_name": WIFI_NAME, "transport": "http"})
        device_key = str(created.get("device_key") or "")
        check("3: scratch record created", bool(device_key))
        ws.ok({"type": f"{hb.DOMAIN}/command_config/set", "entry_id": hub.entry_id,
               "device_key": device_key, "commands": wifi_config(act_id)})
        mark = hb.log_mark()
        t0 = time.time()
        msg, _ = ws.call({"type": f"{hb.DOMAIN}/command_sync/run", "entry_id": hub.entry_id,
                          "device_key": device_key}, timeout=1200)
        result = msg.get("result") or {}
        check("3: deploy answered success", bool(msg.get("success")),
              f"{time.time() - t0:.0f} s: {str(result or msg.get('error'))[:200]}")
        dev_id = int(result.get("wifi_device_id") or 0)
        judged("3 wifi deploy", mark, hub, closes=1, expect_syncs=True)
        ask(f"Remote: the activity list is complete, and '{ACT_NAME}' shows the favorites J One and J Two?")
        if not dev_id:
            return tally.finish()
        tally.note(f"scratch Wifi device id {dev_id}")

        # -- 4: editor Sync --------------------------------------------------------------------
        tally.section("4: editor Sync, 3 keys + 2 favorites")
        gap()
        base, _ = hb.structural_bundle(ws, hub)
        edited = copy.deepcopy(base)
        act = b44.activity(edited, act_id)
        for button, cmd in ((174, 4), (175, 5), (176, 6)):
            act.setdefault("button_bindings", []).append({
                "button_id": button, "device_id": dev_id, "command_id": cmd,
                "long_press_device_id": None, "long_press_command_id": None})
        first = next_button_id(act)
        act.setdefault("favorite_slots", []).extend([
            {"button_id": first, "device_id": dev_id, "command_id": 7},
            {"button_id": first + 1, "device_id": dev_id, "command_id": 8},
        ])
        if isinstance(act.get("favorites_order"), list):
            act["favorites_order"] = [*act["favorites_order"], first, first + 1]
        b44.ACT = act_id
        mark = hb.log_mark()
        b44.activity_sync(ws, hub, base, edited, "4")
        judged("4 editor sync", mark, hub, closes=1, expect_syncs=True)
        ask(f"Remote: the activity list is complete, and '{ACT_NAME}' has 4 favorites (J Cmd 7 and J Cmd 8 added)?")

        # -- 5: three actions back to back -----------------------------------------------------
        tally.section("5: three write actions back to back")
        gap()
        mark = hb.log_mark()
        calls = [
            ("command_to_button", {"activity_id": act_id, "button_id": 177, "device_id": dev_id, "command_id": 9}),
            ("command_to_button", {"activity_id": act_id, "button_id": 178, "device_id": dev_id, "command_id": 10}),
            ("command_to_favorite", {"activity_id": act_id, "device_id": dev_id, "command_id": 4}),
        ]
        landed = 0
        for name, data in calls:
            t0 = time.time()
            status, body = hb.service(name, {"device": hub.device, **data})
            landed += status == 200
            tally.note(f"5 {name} {data}: HTTP {status} in {time.time() - t0:.1f} s"
                       + ("" if status == 200 else f" {str(body)[:160]}"))
        check("5: all three calls answered (200)", landed == 3, f"{landed}/3")
        judged("5 actions", mark, hub, closes=3, expect_syncs=True)
        ask(f"Remote: the activity list is complete, and '{ACT_NAME}' has 5 favorites (J Cmd 4 added)?")
    finally:
        # -- 6: delete the scratch items ---------------------------------------------------------
        tally.section("6: delete the scratch activity and Wifi record")
        delete_scratch(ws, hub, step="6")

        # -- 7: end state ------------------------------------------------------------------------
        tally.section("7: read-only refresh (end state)")
        ask("Final: the remote's activity list is the same as before we started?")
        # The X2 syncs its remote by itself after a delete: give that time
        # before the full read.
        gap(180)
        b44.refresh_all(ws, hub)
        final_bundle, _ = hb.structural_bundle(ws, hub)
        (hb.OUT / f"bench_345_final_{STAMP}.json").write_text(json.dumps(final_bundle), encoding="utf-8")
        after = {int(a["device"]["device_id"]): b44.act_shape(a) for a in final_bundle.get("activities") or []}
        for act_id_real in sorted(set(real) | set(after)):
            a, b = real.get(act_id_real), after.get(act_id_real)
            diffs = [k for k in ("bindings", "favorites", "macros", "members") if (a or {}).get(k) != (b or {}).get(k)]
            check(f"7: activity {act_id_real} as at the start", not diffs,
                  "; ".join(f"{k}: {(a or {}).get(k)} -> {(b or {}).get(k)}" for k in diffs)[:600])
        devices1 = sorted((int(d["device"]["device_id"]), d["device"].get("name"), len(d.get("commands") or []))
                          for d in final_bundle.get("devices") or [])
        check("7: device list as at the start", devices1 == devices0, f"{devices0} -> {devices1}")
        errors = [line for line in hb.errors_in(hb.log_since(0)) if hub.entry_id in line]
        tally.note(f"X2 ERROR lines in the whole log: {len(errors)}")
        (hb.OUT / f"bench_345_detail_{STAMP}.json").write_text(
            json.dumps({"answers": answers, "timelines": b44.timelines}, indent=1), encoding="utf-8")
    return tally.finish()


if __name__ == "__main__":
    sys.exit(main())
