"""#328 plan P1 through the REAL HA path, X1S only: hub work holds its
remote syncs until it ends.

Drives the deployed Home Assistant's own APIs (websocket + service calls)
and reads every frame HA sent to the hub from its log ([SEND] lines, debug)
and the engine's "[BATCH] write batch closed" line. For each piece of hub
work the check is: every remote-sync frame (family 0x64 / 0x65) comes after
the work's last write and read, and there is one batch close per piece.

Legs, all on activity 103 "Listen to Music" (members Fire TV 6, Sony TV 7,
Soundbar 10; no favorites, D-pad unbound):

0. cache/refresh_all and a full backup export: read-only hub work, no sync
   frame at all. The backup is the recovery copy (out/).
A. editor Sync (activity/sync): UP / LEFT / OK bound to the Fire TV and
   two favorites (Fire TV Pause, Sony TV Power) in one run.
C. three write actions back to back, as a script would call them:
   command_to_button RIGHT, command_to_button DOWN, command_to_favorite.
   Each call is its own hub work, so each sends its own sync at its end.
   Whether the X1S refuses the next call's write right after that sync is
   recorded, not failed.
B. Wifi Commands create deploy of a scratch record "P1 Bench Wifi" into
   103 (RED + two favorites + an input), then the record delete (which
   deletes the hub device).
D. restore: editor Sync of 103 back to its original bindings and
   favorites; cache/refresh_all; compare every activity and the device
   list with the start.

Between write legs it waits PAUSE_S: after a full sync the X1S refuses
writes for about a minute (hub-refuses-writes-during-remote-sync).

Usage (the bench venv has websocket-client):
    .venv-bench\\Scripts\\python.exe scripts\\hub-bench\\bench_344_sync_batch_ha.py x1s

Report: out/bench_344_sync_batch_<ts>.json (Tally) plus
out/bench_344_timelines_<ts>.json (every leg's frame timeline).
"""

from __future__ import annotations

import copy
import json
import re
import sys
import time
from datetime import datetime

import ha_bench as hb

ACT = 103
PAUSE_S = 90
WIFI_NAME = "P1 Bench Wifi"
STAMP = time.strftime("%Y%m%d-%H%M%S")

if (sys.argv[1].lower() if len(sys.argv) > 1 else "") != "x1s":
    raise SystemExit("usage: bench_344_sync_batch_ha.py x1s  (X1S only)")

tally = hb.Tally("bench_344_sync_batch")
check = tally.check
timelines: dict[str, list[dict]] = {}

SEND_RE = re.compile(r"\[SEND\] hub (\S+) \(0x([0-9A-Fa-f]{4})\) (\d+)B")


def parse_ts(line: str) -> float:
    try:
        return datetime.strptime(line[:23], "%Y-%m-%d %H:%M:%S.%f").timestamp()
    except ValueError:
        return 0.0


def is_sync(opcode: int) -> bool:
    return (opcode & 0xFF) in (0x64, 0x65)


def timeline(lines: list[str], entry_id: str) -> list[dict]:
    events: list[dict] = []
    for line in hb.hub_lines(lines, entry_id):
        t = parse_ts(line)
        m = SEND_RE.search(line)
        if m:
            op = int(m.group(2), 16)
            events.append({"t": t, "kind": "sync" if is_sync(op) else "send", "name": m.group(1),
                           "op": f"0x{op:04X}", "len": int(m.group(3))})
        elif "[BATCH] write batch closed" in line:
            events.append({"t": t, "kind": "closed", "text": line[line.find("[BATCH]"):]})
        elif (" WARNING " in line or " ERROR " in line or "refus" in line.lower()
              or "remote_syncing" in line or "STATUS_ACK" in line):
            events.append({"t": t, "kind": "warn", "text": line[24:][:300]})
    return events


def judge(label: str, lines: list[str], hub: hb.Hub, *, closes: int, expect_syncs: bool) -> list[dict]:
    """Check one leg's window. Returns its events (also kept for the report)."""

    events = timeline(lines, hub.entry_id)
    timelines[label] = events
    closed_at = [i for i, e in enumerate(events) if e["kind"] == "closed"]
    check(f"{label}: {closes} batch close line(s)", len(closed_at) == closes,
          f"found {len(closed_at)}: " + " | ".join(events[i]["text"][28:] for i in closed_at))
    start = 0
    for n, ci in enumerate(closed_at):
        seg = [e for e in events[start:ci] if e["kind"] in ("send", "sync")]
        sync_pos = [i for i, e in enumerate(seg) if e["kind"] == "sync"]
        work = [e for e in seg if e["kind"] == "send"]
        syncs = [e for e in seg if e["kind"] == "sync"]
        tag = f"{label} #{n + 1}"
        if sync_pos:
            first = sync_pos[0]
            interleaved = [e["name"] for e in seg[first:] if e["kind"] != "sync"]
            check(f"{tag}: every sync frame after the work's last write/read", not interleaved,
                  f"{len(work)} work frames, then syncs {[e['op'] for e in syncs]}"
                  + (f"; NOT syncs after the first sync: {interleaved}" if interleaved else ""))
            gap = syncs[0]["t"] - max((e["t"] for e in work), default=syncs[0]["t"])
            tally.note(f"{tag}: last work frame -> first sync {gap:.2f} s")
        elif expect_syncs:
            check(f"{tag}: sent a sync", False, f"{len(work)} work frames, no sync frame")
        else:
            check(f"{tag}: no sync frame (read-only work)", True, f"{len(work)} read frames")
        tally.note(f"{tag}: {events[ci]['text'][28:]}")
        start = ci + 1
    if closes == 0:
        syncs = [e for e in events if e["kind"] == "sync"]
        check(f"{label}: no sync frame", not syncs, f"{[e['op'] for e in syncs]}")
    tail = [e for e in events[(closed_at[-1] + 1 if closed_at else 0):] if e["kind"] in ("send", "sync")]
    if closed_at and tail:
        t0 = events[closed_at[-1]]["t"]
        tally.note(f"{label}: after the last close: " + ", ".join(
            f"{e['name']}@+{e['t'] - t0:.1f}s" for e in tail[:12]))
    warns = [e["text"] for e in events if e["kind"] == "warn"]
    if warns:
        tally.note(f"{label}: {len(warns)} warning/refusal line(s): " + " || ".join(w[:160] for w in warns[:6]))
    return events


def pause(why: str) -> None:
    print(f"  ... {PAUSE_S} s pause ({why})", flush=True)
    time.sleep(PAUSE_S)


def activity(bundle: dict, act_id: int = ACT) -> dict:
    row = hb.bundle_activity(bundle, act_id)
    if row is None:
        raise SystemExit(f"activity {act_id} missing from the structural bundle")
    return row


def refresh_all(ws: hb.HaWs, hub: hb.Hub) -> None:
    op_id = ws.ok({"type": f"{hb.DOMAIN}/cache/refresh_all", "entry_id": hub.entry_id})["operation_id"]
    events = hb.watch_operation(ws, op_id)
    status = str((events[-1] if events else {}).get("status") or "")
    check("cache/refresh_all succeeded", status == "success", status)
    clear(ws, op_id)


def clear(ws: hb.HaWs, op_id: str) -> None:
    try:
        ws.ok({"type": f"{hb.DOMAIN}/backup/clear_result", "operation_id": op_id})
    except Exception:  # noqa: BLE001 - housekeeping only
        pass


def activity_sync(ws: hb.HaWs, hub: hb.Hub, baseline: dict, edited: dict, label: str) -> bool:
    op_id = ws.ok({"type": f"{hb.DOMAIN}/activity/sync", "entry_id": hub.entry_id, "activity_id": ACT,
                   "baseline": baseline, "edited": edited})["operation_id"]
    events = hb.watch_operation(ws, op_id)
    final = events[-1] if events else {}
    ok = str(final.get("status") or "") == "success"
    check(f"{label}: activity/sync succeeded", ok, str(final.get("message") or "")[:200])
    tally.note(f"{label}: phases {hb.phases(events)}")
    clear(ws, op_id)
    return ok


def wifi_record(ws: hb.HaWs, hub: hb.Hub) -> dict | None:
    result = ws.ok({"type": f"{hb.DOMAIN}/command_devices/list", "entry_id": hub.entry_id})
    for dev in result.get("devices") or []:
        if str(dev.get("device_name") or "") == WIFI_NAME:
            return dev
    return None


def slot(n: int) -> dict:
    return {"name": f"Command {n}", "add_as_favorite": True, "hard_button": "",
            "long_press_enabled": False, "input_activity_id": "", "activities": []}


def wifi_config() -> list[dict]:
    slots = [slot(n) for n in range(1, 11)]
    slots[0].update({"name": "P1 One", "hard_button": "red", "add_as_favorite": True, "activities": [str(ACT)]})
    slots[1].update({"name": "P1 Two", "add_as_favorite": True, "activities": [str(ACT)]})
    slots[2].update({"name": "P1 Three", "add_as_favorite": False, "input_activity_id": str(ACT)})
    return slots


def norm_macros(macros: list[dict]) -> list:
    out = []
    for m in macros or []:
        steps = []
        for s in m.get("steps") or []:
            duration = int(s.get("duration") or 0)
            if int(s.get("command_id") or 0) == 0xC5 and duration in (0, 255):
                duration = 0  # the hub normalizes a no-input 0xC5 lazily
            steps.append((int(s.get("device_id") or 0), int(s.get("command_id") or 0), duration))
        out.append((int(m.get("button_id") or 0), str(m.get("name") or ""), steps))
    return sorted(out)


def act_shape(row: dict) -> dict:
    return {
        "bindings": sorted((int(b["button_id"]), int(b.get("device_id") or 0), int(b.get("command_id") or 0),
                            b.get("long_press_device_id"), b.get("long_press_command_id"))
                           for b in row.get("button_bindings") or []),
        "favorites": sorted((int(f.get("device_id") or 0), int(f.get("command_id") or 0))
                            for f in row.get("favorite_slots") or []),
        "macros": norm_macros(row.get("macros") or []),
        "members": sorted(row.get("referenced_source_device_ids") or []),
    }


def main() -> int:
    ws = hb.wait_for_ha()
    hub = hb.resolve_hub(ws, "X1S")
    hub.wait_connected(ws)

    leftover = wifi_record(ws, hub)
    if leftover:
        print(f"  removing a leftover {WIFI_NAME!r} record from an earlier run", flush=True)
        ws.ok({"type": f"{hb.DOMAIN}/command_device/delete", "entry_id": hub.entry_id,
               "device_key": leftover["device_key"]}, timeout=600)
        pause("after the leftover delete")

    # -- 0: read-only hub work -------------------------------------------------------------------
    tally.section("0: read-only hub work (refresh_all + backup export)")
    mark = hb.log_mark()
    refresh_all(ws, hub)
    final, bundle = hb.run_backup(ws, hub)
    check("backup export succeeded", final.get("status") == "success", str(final.get("message") or ""))
    backup_path = hb.OUT / f"bench_344_recovery_{STAMP}.json"
    backup_path.write_text(json.dumps(bundle), encoding="utf-8")
    tally.note(f"recovery backup: {backup_path.name}")
    clear(ws, final.get("operation_id") or "")
    time.sleep(3)
    judge("0 read-only", hb.log_since(mark), hub, closes=2, expect_syncs=False)

    original, _ = hb.structural_bundle(ws, hub)
    (hb.OUT / f"bench_344_original_{STAMP}.json").write_text(json.dumps(original), encoding="utf-8")
    act0 = activity(original)
    shape0 = {int(a["device"]["device_id"]): act_shape(a) for a in original.get("activities") or []}
    devices0 = sorted((int(d["device"]["device_id"]), d["device"].get("name"), len(d.get("commands") or []))
                      for d in original.get("devices") or [])
    free = {174, 175, 176, 177, 178, 190}
    taken = {int(b["button_id"]) for b in act0.get("button_bindings") or []} & free
    check("start: 103 has no favorites and a free D-pad / RED", not act0.get("favorite_slots") and not taken,
          f"favorites={act0.get('favorite_slots')} taken={sorted(taken)}")
    if act0.get("favorite_slots") or taken:
        return tally.finish()

    try:
        # -- A: editor Sync ------------------------------------------------------------------------
        tally.section("A: editor Sync, 3 keys + 2 favorites")
        edited = copy.deepcopy(original)
        act = activity(edited)
        for button, cmd in ((174, 18), (175, 16), (176, 26)):
            act["button_bindings"].append({"button_id": button, "device_id": 6, "command_id": cmd,
                                           "long_press_device_id": None, "long_press_command_id": None})
        act.setdefault("favorite_slots", []).extend([
            {"button_id": 1, "device_id": 6, "command_id": 12},
            {"button_id": 2, "device_id": 7, "command_id": 11},
        ])
        mark = hb.log_mark()
        activity_sync(ws, hub, original, edited, "A")
        time.sleep(5)
        judge("A editor sync", hb.log_since(mark), hub, closes=1, expect_syncs=True)
        pause("X1S remote sync after A")

        # -- C: three actions back to back -------------------------------------------------------
        tally.section("C: three write actions back to back")
        mark = hb.log_mark()
        calls = [
            ("command_to_button", {"activity_id": ACT, "button_id": 177, "device_id": 6, "command_id": 17}),
            ("command_to_button", {"activity_id": ACT, "button_id": 178, "device_id": 6, "command_id": 15}),
            ("command_to_favorite", {"activity_id": ACT, "device_id": 10, "command_id": 4}),
        ]
        landed = 0
        for name, data in calls:
            t0 = time.time()
            status, body = hb.service(name, {"device": hub.device, **data})
            landed += status == 200
            tally.note(f"C {name} {data}: HTTP {status} in {time.time() - t0:.1f} s"
                       + ("" if status == 200 else f" {str(body)[:160]}"))
        check("C: all three calls answered (200)", landed == 3, f"{landed}/3; refusals are noted, not a P1 failure")
        time.sleep(5)
        lines = hb.log_since(mark)
        judge("C actions", lines, hub, closes=3, expect_syncs=True)
        for line in hb.grep(lines, "remote_syncing") + hb.grep(lines, "while the hub"):
            tally.note(f"C refusal text: {line[24:][:200]}")
        pause("X1S remote sync after C")

        # -- B: Wifi Commands create deploy ------------------------------------------------------
        tally.section("B: Wifi Commands create deploy + record delete")
        created = ws.ok({"type": f"{hb.DOMAIN}/command_device/create", "entry_id": hub.entry_id,
                         "device_name": WIFI_NAME, "transport": "http"})
        device_key = str(created.get("device_key") or "")
        check("B: scratch record created", bool(device_key), str(created)[:200])
        ws.ok({"type": f"{hb.DOMAIN}/command_config/set", "entry_id": hub.entry_id,
               "device_key": device_key, "commands": wifi_config()})
        mark = hb.log_mark()
        t0 = time.time()
        try:
            result, _ = ws.call({"type": f"{hb.DOMAIN}/command_sync/run", "entry_id": hub.entry_id,
                                 "device_key": device_key}, timeout=1200)
        except Exception as err:  # noqa: BLE001
            result = {"error": str(err)}
        ok = bool(result.get("success")) if isinstance(result, dict) else False
        check("B: deploy answered success", ok, f"{time.time() - t0:.0f} s: {str(result)[:240]}")
        time.sleep(5)
        judge("B wifi deploy", hb.log_since(mark), hub, closes=1, expect_syncs=True)
        pause("X1S remote sync after the deploy")

        mark = hb.log_mark()
        ws.ok({"type": f"{hb.DOMAIN}/command_device/delete", "entry_id": hub.entry_id,
               "device_key": device_key}, timeout=600)
        check("B: scratch record gone", wifi_record(ws, hub) is None)
        time.sleep(5)
        judge("B record delete", hb.log_since(mark), hub, closes=1, expect_syncs=True)
        pause("X1S remote sync after the delete")
    finally:
        # -- D: restore ----------------------------------------------------------------------------
        tally.section("D: restore 103 and compare")
        record = wifi_record(ws, hub)
        if record:
            ws.ok({"type": f"{hb.DOMAIN}/command_device/delete", "entry_id": hub.entry_id,
                   "device_key": record["device_key"]}, timeout=600)
            pause("after the scratch record delete")
        refresh_all(ws, hub)
        now, _ = hb.structural_bundle(ws, hub)
        back = copy.deepcopy(now)
        act = activity(back)
        act["button_bindings"] = copy.deepcopy(act0.get("button_bindings") or [])
        act["favorite_slots"] = []
        if "favorites_order" in act:
            act["favorites_order"] = []
        if act_shape(activity(now)) != act_shape(act0):
            mark = hb.log_mark()
            activity_sync(ws, hub, now, back, "D")
            time.sleep(5)
            judge("D restore sync", hb.log_since(mark), hub, closes=1, expect_syncs=True)
            pause("X1S remote sync after the restore")
            refresh_all(ws, hub)
        final_bundle, _ = hb.structural_bundle(ws, hub)
        (hb.OUT / f"bench_344_final_{STAMP}.json").write_text(json.dumps(final_bundle), encoding="utf-8")
        shape1 = {int(a["device"]["device_id"]): act_shape(a) for a in final_bundle.get("activities") or []}
        for act_id in sorted(set(shape0) | set(shape1)):
            a, b = shape0.get(act_id), shape1.get(act_id)
            diffs = [k for k in ("bindings", "favorites", "macros", "members") if (a or {}).get(k) != (b or {}).get(k)]
            check(f"D: activity {act_id} back to the start", not diffs,
                  "; ".join(f"{k}: {(a or {}).get(k)} -> {(b or {}).get(k)}" for k in diffs)[:600])
        devices1 = sorted((int(d["device"]["device_id"]), d["device"].get("name"), len(d.get("commands") or []))
                          for d in final_bundle.get("devices") or [])
        check("D: device list back to the start", devices1 == devices0, f"{devices0} -> {devices1}")
        (hb.OUT / f"bench_344_timelines_{STAMP}.json").write_text(json.dumps(timelines, indent=1), encoding="utf-8")
        errors = [line for line in hb.errors_in(hb.log_since(0)) if hub.entry_id in line or "sofabaton" in line]
        tally.note(f"integration ERROR lines in the whole log: {len(errors)}")
    return tally.finish()


if __name__ == "__main__":
    sys.exit(main())
