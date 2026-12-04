"""#328 library-wide rule through a REAL sofabaton-x-server, X1S only.

The facade now runs each write that can reach the remotes as one flow:
the remote syncs it asks for go out once at its end, after its read-back.
This drives a real server process (the server from source, the library
from the tree, through a junction put first on PYTHONPATH: the venv's
installed copies are older) over HTTP against the X1S and reads every
frame the server sent from its debug log. Per piece of work: one
"[BATCH] write batch closed" line, and every remote-sync frame (family
0x64 / 0x65) after the work's last write and read.

Legs, on activity 103 "Listen to Music" (no favorites, D-pad free):

0. register, whole-hub refresh job (read-only: no sync);
A. PUT the activity with UP / LEFT / OK bound and two favorites (one sync_activity);
B. add an activity "P1 Srv" (create: the X1S full sync, after the read-back);
C. remove it;
D. reorder the activities (swap the first two) and back;
E. deploy a Wifi Device into 103 (two favorites, RED), then remove it;
F. PUT 103 back to its start, refresh, compare every activity, the
   activity order and the device list with the start.

The X1S's Home Assistant entry must be disabled first (the server takes the
hub), and re-enabled after: scripts/hub-bench/ha_entry.py.

Usage:
    .venv-py313\\Scripts\\python.exe scripts\\hub-bench\\bench_346_sync_batch_server.py x1s

Report: out/bench_346_<ts>.json; server log out/bench_346_<ts>-server.log.
"""

from __future__ import annotations

import copy
import json
import os
import re
import subprocess
import sys
import time
from datetime import datetime
from pathlib import Path

import httpx

REPO = Path(__file__).resolve().parents[2]
OUT = Path(__file__).resolve().parent / "out"
LIB = REPO / "custom_components" / "sofabaton_x1s" / "lib"
SERVER_SRC = REPO / "sofabaton-x-server" / "src"
PORT = 8481
BASE = f"http://127.0.0.1:{PORT}/api/v1"
HOST = "192.168.2.151"
ACT = 103
STAMP = time.strftime("%Y%m%d-%H%M%S")
SEND_RE = re.compile(r"\[SEND\] hub (\S+) \(0x([0-9A-Fa-f]{4})\) (\d+)B")

REPORT: dict = {"checks": [], "notes": [], "timelines": {}}


def check(label: str, ok: bool, detail: str = "") -> bool:
    REPORT["checks"].append({"label": label, "ok": bool(ok), "detail": detail})
    print(f"  {'OK  ' if ok else 'FAIL'} {label}" + (f" -- {detail}" if detail else ""), flush=True)
    return bool(ok)


def note(text: str) -> None:
    REPORT["notes"].append(text)
    print(f"  NOTE {text}", flush=True)


def section(title: str) -> None:
    print(f"\n== {title} ==", flush=True)


# -- the server ---------------------------------------------------------------------------------


class Server:
    def __init__(self) -> None:
        self.data_dir = OUT / f"bench_346_{STAMP}_data"
        self.log_path = OUT / f"bench_346_{STAMP}-server.log"
        self.shim = OUT / "bench_346_libshim"
        self.proc: subprocess.Popen | None = None

    def env(self) -> dict:
        link = self.shim / "sofabaton"
        if not link.exists():
            self.shim.mkdir(parents=True, exist_ok=True)
            subprocess.run(["cmd", "/c", "mklink", "/J", str(link), str(LIB)], check=True, capture_output=True)
        path = os.pathsep.join([str(self.shim), str(SERVER_SRC)])
        return dict(os.environ, PYTHONPATH=path, PYTHONUNBUFFERED="1")

    def library_file(self) -> str:
        out = subprocess.run([sys.executable, "-c", "import os, sofabaton; print(os.path.realpath(sofabaton.__file__), sofabaton.__version__)"],
                             env=self.env(), capture_output=True, text=True, cwd=str(REPO))
        return out.stdout.strip() or out.stderr.strip()

    def start(self) -> None:
        self.data_dir.mkdir(parents=True, exist_ok=True)
        log = open(self.log_path, "a", encoding="utf-8")
        self.proc = subprocess.Popen(
            [sys.executable, "-m", "sofabaton_server.cli", "--port", str(PORT), "--data-dir", str(self.data_dir),
             "--log-level", "debug"],
            env=self.env(), stdout=log, stderr=subprocess.STDOUT, cwd=str(REPO),
        )

    def stop(self) -> None:
        if self.proc is None:
            return
        self.proc.terminate()
        try:
            self.proc.wait(20)
        except subprocess.TimeoutExpired:
            self.proc.kill()
        self.proc = None

    def mark(self) -> int:
        return self.log_path.stat().st_size if self.log_path.exists() else 0

    def since(self, mark: int) -> list[str]:
        with self.log_path.open("rb") as handle:
            handle.seek(mark)
            return handle.read().decode("utf-8", errors="replace").splitlines()


# -- frame order ------------------------------------------------------------------------------


def _ts(line: str) -> float:
    try:
        return datetime.strptime(line[:23].replace(",", "."), "%Y-%m-%d %H:%M:%S.%f").timestamp()
    except ValueError:
        return 0.0


def judge(label: str, lines: list[str], *, closes: int, expect_syncs: bool) -> None:
    events: list[dict] = []
    for line in lines:
        m = SEND_RE.search(line)
        if m:
            op = int(m.group(2), 16)
            kind = "sync" if (op & 0xFF) in (0x64, 0x65) else "send"
            events.append({"t": _ts(line), "kind": kind, "name": m.group(1), "op": f"0x{op:04X}"})
        elif "[BATCH] write batch closed" in line:
            events.append({"t": _ts(line), "kind": "closed", "text": line[line.find("[BATCH]"):]})
        elif (" WARNING " in line or " ERROR " in line) and ("x1proxy" in line or "sofabaton" in line):
            events.append({"t": _ts(line), "kind": "warn", "text": line[24:][:240]})
    REPORT["timelines"][label] = events
    closed = [i for i, e in enumerate(events) if e["kind"] == "closed"]
    check(f"{label}: {closes} batch close line(s)", len(closed) == closes,
          f"found {len(closed)}: " + " | ".join(events[i]["text"][28:] for i in closed))
    start = 0
    for n, ci in enumerate(closed):
        seg = [e for e in events[start:ci] if e["kind"] in ("send", "sync")]
        syncs = [e for e in seg if e["kind"] == "sync"]
        work = [e for e in seg if e["kind"] == "send"]
        tag = f"{label} #{n + 1}"
        if syncs:
            first = next(i for i, e in enumerate(seg) if e["kind"] == "sync")
            late = [e["name"] for e in seg[first:] if e["kind"] != "sync"]
            check(f"{tag}: every sync frame after the work's last write/read", not late,
                  f"{len(work)} work frames, then syncs {[e['op'] for e in syncs]}"
                  + (f"; NOT syncs after the first sync: {late}" if late else ""))
            last_work = max((e["t"] for e in work), default=syncs[0]["t"])
            note(f"{tag}: last work frame -> first sync {syncs[0]['t'] - last_work:.2f} s")
        elif expect_syncs:
            check(f"{tag}: sent a sync", False, f"{len(work)} work frames, no sync frame")
        else:
            check(f"{tag}: no sync frame", True, f"{len(work)} frames, none a sync")
        start = ci + 1
    if closes == 0:
        syncs = [e for e in events if e["kind"] == "sync"]
        check(f"{label}: no sync frame", not syncs, f"{[e['op'] for e in syncs]}")
    tail = [e for e in events[(closed[-1] + 1 if closed else 0):] if e["kind"] in ("send", "sync")]
    if closed and tail:
        t0 = events[closed[-1]]["t"]
        note(f"{label}: after the last close: " + ", ".join(f"{e['name']}@+{e['t'] - t0:.1f}s" for e in tail[:10]))
    warns = [e["text"] for e in events if e["kind"] == "warn"]
    if warns:
        note(f"{label}: {len(warns)} warning line(s): " + " || ".join(w[:160] for w in warns[:4]))


# -- the API ----------------------------------------------------------------------------------


def wait_for(desc: str, pred, timeout: float, every: float = 0.5):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        try:
            value = pred()
        except Exception:  # noqa: BLE001
            value = None
        if value:
            return value
        time.sleep(every)
    check(f"waited for {desc}", False, f"timed out after {timeout:.0f} s")
    return None


def job(http: httpx.Client, hub: str, r: httpx.Response, what: str, timeout: float = 600.0) -> dict | None:
    if r.status_code != 202:
        check(f"{what}: accepted", False, f"{r.status_code} {r.text[:200]}")
        return None
    job_id = r.json()["job_id"]
    done = wait_for(f"job {what}", lambda: (lambda j: j if j["status"] in ("done", "failed", "cancelled") else None)(
        http.get(f"/hubs/{hub}/jobs/{job_id}").json()), timeout)
    if done is None:
        return None
    check(f"{what}: job done", done["status"] == "done", str(done.get("error") or "")[:200])
    return done


def snapshot(http: httpx.Client, hub: str) -> tuple[dict, str]:
    r = http.get(f"/hubs/{hub}/snapshot")
    return r.json(), r.headers.get("etag", "")


def activity(doc: dict, act_id: int) -> dict:
    return next(a for a in doc["activities"] if int(a["device"]["device_id"]) == act_id)


def act_shape(row: dict) -> dict:
    return {
        "bindings": sorted((int(b["button_id"]), int(b.get("device_id") or 0), int(b.get("command_id") or 0),
                            b.get("long_press_device_id"), b.get("long_press_command_id"))
                           for b in row.get("button_bindings") or []),
        "favorites": sorted((int(f.get("device_id") or 0), int(f.get("command_id") or 0))
                            for f in row.get("favorite_slots") or []),
        "macros": sorted((int(m.get("button_id") or 0), [(int(s.get("device_id") or 0), int(s.get("command_id") or 0))
                                                         for s in m.get("steps") or []])
                         for m in row.get("macros") or []),
        "members": sorted(row.get("referenced_source_device_ids") or []),
    }


def pause(seconds: int, why: str) -> None:
    print(f"  ... {seconds} s pause ({why})", flush=True)
    time.sleep(seconds)


def main() -> int:
    if (sys.argv[1].lower() if len(sys.argv) > 1 else "") != "x1s":
        raise SystemExit("usage: bench_346_sync_batch_server.py x1s  (X1S only)")
    OUT.mkdir(exist_ok=True)
    server = Server()
    lib = server.library_file()
    check("the server imports the in-tree library", str(LIB).lower() in lib.lower(), lib)
    if str(LIB).lower() not in lib.lower():
        return finish()
    server.start()
    http = httpx.Client(base_url=BASE, timeout=60.0)
    hub = ""
    try:
        info = wait_for("server up", lambda: http.get("/server").json(), 40)
        if not info:
            return finish()
        note(f"server {info.get('version')}")

        # -- 0 ---------------------------------------------------------------------------------
        section("0: register + whole-hub refresh (read-only)")
        r = http.post("/hubs", json={"host": HOST, "hub_listen_port": 8200, "app_discovery_port": 8102})
        check("hub registered", 200 <= r.status_code < 300, f"{r.status_code} {r.text[:160]}")

        def ready() -> bool:
            rows = http.get("/hubs").json()
            return bool(rows and (rows[0].get("status") or {}).get("catalog_ready"))

        if not wait_for("catalog_ready", ready, 180):
            return finish()
        hub = http.get("/hubs").json()[0]["hub_id"]
        mark = server.mark()
        job(http, hub, http.post(f"/hubs/{hub}/snapshot/refresh"), "refresh whole hub", timeout=900)
        time.sleep(2)
        judge("0 refresh", server.since(mark), closes=0, expect_syncs=False)
        original, etag = snapshot(http, hub)
        (OUT / f"bench_346_original_{STAMP}.json").write_text(json.dumps(original), encoding="utf-8")
        act0 = activity(original, ACT)
        shapes0 = {int(a["device"]["device_id"]): act_shape(a) for a in original["activities"]}
        order0 = [int(a["device"]["device_id"]) for a in original["activities"]]
        devices0 = sorted((int(d["device"]["device_id"]), d["device"].get("name")) for d in original["devices"])
        taken = {int(b["button_id"]) for b in act0.get("button_bindings") or []} & {174, 175, 176, 190}
        if not check("start: 103 has no favorites and a free D-pad / RED",
                     not act0.get("favorite_slots") and not taken, f"taken={sorted(taken)}"):
            return finish()

        try:
            # -- A -----------------------------------------------------------------------------
            section("A: PUT 103 with 3 keys + 2 favorites")
            edited = copy.deepcopy(act0)
            for button, cmd in ((174, 18), (175, 16), (176, 26)):
                edited.setdefault("button_bindings", []).append({
                    "button_id": button, "device_id": 6, "command_id": cmd,
                    "long_press_device_id": None, "long_press_command_id": None})
            edited.setdefault("favorite_slots", []).extend([
                {"button_id": 1, "device_id": 6, "command_id": 12},
                {"button_id": 2, "device_id": 7, "command_id": 11},
            ])
            mark = server.mark()
            job(http, hub, http.put(f"/hubs/{hub}/activities/{ACT}", json=edited, headers={"If-Match": etag}), "A PUT 103")
            time.sleep(3)
            judge("A row edit", server.since(mark), closes=1, expect_syncs=True)
            pause(30, "per-item sync")

            # -- B / C -------------------------------------------------------------------------
            section("B: add an activity, C: remove it")
            mark = server.mark()
            done = job(http, hub, http.post(f"/hubs/{hub}/activities", json={"name": "P1 Srv"}), "B add activity")
            new_act = int(((done or {}).get("result") or {}).get("activity_id") or 0)
            time.sleep(3)
            judge("B add activity", server.since(mark), closes=1, expect_syncs=True)
            pause(90, "X1S full sync")
            if new_act:
                mark = server.mark()
                job(http, hub, http.delete(f"/hubs/{hub}/activities/{new_act}"), "C remove activity")
                time.sleep(3)
                judge("C remove activity", server.since(mark), closes=1, expect_syncs=True)
                pause(90, "X1S full sync")

            # -- D -----------------------------------------------------------------------------
            section("D: reorder the activities and back")
            swapped = [order0[1], order0[0], *order0[2:]]
            for label, order in (("D reorder", swapped), ("D reorder back", order0)):
                mark = server.mark()
                job(http, hub, http.put(f"/hubs/{hub}/activities/order", json={"order": order}), label)
                time.sleep(3)
                judge(label, server.since(mark), closes=1, expect_syncs=True)
                pause(90, "X1S full sync")

            # -- E -----------------------------------------------------------------------------
            section("E: Wifi Device into 103, then remove it")
            body = {"name": "P1 Srv Wifi", "transport": "http", "slots": [
                {"label": "P1 One", "favorite": True, "button": 190, "activities": [ACT]},
                {"label": "P1 Two", "favorite": True, "activities": [ACT]},
            ]}
            mark = server.mark()
            done = job(http, hub, http.post(f"/hubs/{hub}/wifi-devices", json=body), "E deploy Wifi Device", timeout=900)
            key = str(((done or {}).get("result") or {}).get("key") or "")
            time.sleep(3)
            judge("E wifi deploy", server.since(mark), closes=1, expect_syncs=True)
            pause(90, "X1S full sync")
            if key:
                mark = server.mark()
                job(http, hub, http.delete(f"/hubs/{hub}/wifi-devices/{key}"), "E remove Wifi Device", timeout=900)
                time.sleep(3)
                judge("E wifi remove", server.since(mark), closes=1, expect_syncs=True)
                pause(90, "X1S full sync")
            else:
                note(f"E: no key in the deploy result: {str((done or {}).get('result'))[:200]}")
        finally:
            # -- F -----------------------------------------------------------------------------
            section("F: put 103 back and compare")
            doc, etag = snapshot(http, hub)
            now = activity(doc, ACT)
            if act_shape(now) != act_shape(act0):
                back = copy.deepcopy(now)
                back["button_bindings"] = copy.deepcopy(act0.get("button_bindings") or [])
                back["favorite_slots"] = []
                if isinstance(back.get("favorites_order"), list):
                    back["favorites_order"] = []
                mark = server.mark()
                job(http, hub, http.put(f"/hubs/{hub}/activities/{ACT}", json=back, headers={"If-Match": etag}), "F PUT 103 back")
                time.sleep(3)
                judge("F restore", server.since(mark), closes=1, expect_syncs=True)
                pause(30, "per-item sync")
            job(http, hub, http.post(f"/hubs/{hub}/snapshot/refresh"), "F refresh whole hub", timeout=900)
            final, _ = snapshot(http, hub)
            (OUT / f"bench_346_final_{STAMP}.json").write_text(json.dumps(final), encoding="utf-8")
            shapes1 = {int(a["device"]["device_id"]): act_shape(a) for a in final["activities"]}
            for act_id in sorted(set(shapes0) | set(shapes1)):
                a, b = shapes0.get(act_id), shapes1.get(act_id)
                diffs = [k for k in ("bindings", "favorites", "macros", "members") if (a or {}).get(k) != (b or {}).get(k)]
                check(f"F: activity {act_id} as at the start", not diffs,
                      "; ".join(f"{k}: {(a or {}).get(k)} -> {(b or {}).get(k)}" for k in diffs)[:500])
            order1 = [int(a["device"]["device_id"]) for a in final["activities"]]
            check("F: activity order as at the start", order1 == order0, f"{order0} -> {order1}")
            devices1 = sorted((int(d["device"]["device_id"]), d["device"].get("name")) for d in final["devices"])
            check("F: device list as at the start", devices1 == devices0, f"{devices0} -> {devices1}")
    finally:
        server.stop()
    return finish()


def finish() -> int:
    path = OUT / f"bench_346_{STAMP}.json"
    path.write_text(json.dumps(REPORT, indent=1), encoding="utf-8")
    failed = [c for c in REPORT["checks"] if not c["ok"]]
    print(f"\n{len(REPORT['checks']) - len(failed)}/{len(REPORT['checks'])} checks passed; report {path.name}", flush=True)
    for c in failed:
        print(f"  FAILED: {c['label']} -- {c['detail']}", flush=True)
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
