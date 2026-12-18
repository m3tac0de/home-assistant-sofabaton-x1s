"""What the iOS Sofabaton app writes for URL commands and MQTT devices (#329, #331).

#329: a URL record (code type 0x21) made in the iOS app declared a request
region 2 bytes shorter than the bytes that follow it, so our decoder refuses
it. This bench takes commands made on an iPad, on a sandbox device of the
X2, and finds the length rule the iOS app follows. It also keeps the app's
MQTT device record (#331 item 2) and checks the whole-device fetch (#331
item 1).

The iPad makes, on a Generic HTTP device named "J iOS HTTP", the commands in
CASES (names c1..c7, URLs pointing at this machine's listener), and
optionally an MQTT device "J iOS MQTT". This script never writes a command;
the only hub write is `down`, which deletes the J iOS devices.

Modes:
  start     note the session start, turn hex logging on for the X2 and the
            proxy off on the X1 and X1S (the iOS app lists only one proxied
            hub, #194); the previous switch states go into the session file
  listen    HTTP listener the J commands point at; prints the requests the
            hub sends, raw bytes included, and saves them (Ctrl+C ends it)
  read      for each J iOS device: whole-device fetch, a fetch per command,
            the length analysis, the app's own command-write frames from the
            HA log, and the device record; optional extra device ids
  stop      put the switches back as start found them
  verify    the #329 fix on the deployed HA: the iOS records decode and are
            unchanged, c4 still runs whole, set_wifi_command overwrites c2
            and c6 (a non-ASCII header in our layout), each read back and
            pressed into the listener (writes c2 and c6 of J iOS HTTP only)
  down      delete the J iOS devices (only once the app has disconnected)
  selftest  the analysis on synthetic records and frames (no hub, no HA)

Drives the deployed HA instance's own APIs (the X2's entry stays on) and
reads the HA log from the deploy share. The X2 is production: sandbox only.

Usage:
    .venv-py313\\Scripts\\python.exe scripts\\hub-bench\\bench_349_ios_app_capture_ha.py <mode> [args]

Report (read): scripts/hub-bench/out/bench_349_<ts>.json.
"""

from __future__ import annotations

import asyncio
import json
import re
import socket
import sys
import threading
import time
from datetime import datetime, timezone
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import bench_common  # noqa: E402,F401  (loads the lib as x1slib)
from x1slib.blob_decoders import parse_wifi_https_blob_body  # noqa: E402

OUT = HERE / "out"
OUT.mkdir(exist_ok=True)
SESSION = OUT / "bench_349_session.json"
HITS = OUT / "bench_349_hits.jsonl"

X2_IP = "192.168.2.123"
DEVICE_PREFIX = "J iOS"
HEX_SWITCH = "switch.x2_hub_hex_logging"
OTHER_PROXIES = ("switch.x1_hub_proxy_enabled", "switch.souterrain_hub_proxy_enabled")
DEFAULT_PORT = 8765
FAMILY_COMMAND_WRITE = 0x0E
URL_RECORD_TYPE = 0x21
LABEL_SLOT = 60  # X2 command label slot, UTF-16-BE

# (name, method, headers, body, what it separates)
CASES = (
    ("c1", "GET", (), "", "no headers, no body"),
    ("c2", "GET", (("Authorization", "Basic test"),), "", "one header, the #329 shape"),
    ("c3", "GET", (("Authorization", "Basic test"), ("X-Test", "two")), "", "two headers"),
    ("c4", "POST", (), '{"test":1}', "body only"),
    ("c5", "POST", (("Authorization", "Basic test"),), '{"test":1}', "header and body"),
    ("c6", "POST", (), '{"t":"\u00e9"}', "non-ASCII body"),
    ("c7", "GET", (("X-Test", "a:b"),), "", "header value with a colon"),
)

# Each rule predicts the declared length from the walked record. Our codec
# counts the 2 length bytes themselves (bench-validated on the X2).
RULES = {
    "counts itself (our layout)": lambda w: w["size"],
    "A: leaves out its own 2 bytes": lambda w: w["size"] - 2,
    "B: leaves out 2 bytes per header": lambda w: w["size"] - 2 * w["header_count"],
    "C: 2 short only without a body": lambda w: w["size"] - (0 if w["body_bytes"] else 2),
    "D: counts characters, not bytes": lambda w: w["size"] - w["multibyte_extra"],
}


def utc_now() -> datetime:
    return datetime.now(timezone.utc)


def load_session() -> dict:
    if not SESSION.exists():
        raise SystemExit(f"no session file ({SESSION}): run `start` first")
    return json.loads(SESSION.read_text(encoding="utf-8"))


# ── record analysis ──────────────────────────────────────────────────────


def _take_chars(raw: bytes, pos: int, count: int) -> int | None:
    """Offset after *count* UTF-8 characters (code points) from *pos*, or None."""

    for _ in range(count):
        if pos >= len(raw):
            return None
        lead = raw[pos]
        if lead < 0x80:
            width = 1
        elif lead >> 5 == 0b110:
            width = 2
        elif lead >> 4 == 0b1110:
            width = 3
        elif lead >> 3 == 0b11110:
            width = 4
        else:
            return None
        if pos + width > len(raw):
            return None
        pos += width
    return pos


def _walk(raw: bytes, unit: str) -> dict:
    """Walk the headers with their lengths read as *unit* ("bytes" or "characters")."""

    out: dict = {}
    url_len = int.from_bytes(raw[2:4], "big")
    pos = 4 + url_len
    if pos + 2 > len(raw):
        return {"error": "url runs past the record"}
    url = raw[4:pos]
    method, count = raw[pos], raw[pos + 1]
    pos += 2
    texts = [url]
    headers = []

    def advance(start: int, n: int) -> int | None:
        if unit == "bytes":
            return start + n if start + n <= len(raw) else None
        return _take_chars(raw, start, n)

    for _ in range(count):
        past = f"header {len(headers) + 1} of {count} runs past the record"
        if pos + 1 > len(raw):
            out["error"] = past
            break
        key_end = advance(pos + 1, raw[pos])
        if key_end is None or key_end + 2 > len(raw):
            out["error"] = past
            break
        key = raw[pos + 1 : key_end]
        value_end = advance(key_end + 2, int.from_bytes(raw[key_end : key_end + 2], "big"))
        if value_end is None:
            out["error"] = past
            break
        value = raw[key_end + 2 : value_end]
        pos = value_end
        headers.append([key.decode("utf-8", "replace"), value.decode("utf-8", "replace")])
        texts += [key, value]
    body = raw[min(pos, len(raw)) :] if "error" not in out else b""
    texts.append(body)
    out.update(
        url=url.decode("utf-8", "replace"),
        method={0: "GET", 1: "POST", 2: "PUT"}.get(method, f"0x{method:02X}"),
        header_count=count,
        headers=headers,
        body=body.decode("utf-8", "replace"),
        body_bytes=len(body),
        multibyte_extra=sum(len(t) - len(t.decode("utf-8", "replace")) for t in texts),
    )
    return out


def walk_url_record(raw: bytes) -> dict:
    """Walk a 0x21 request region by its inner lengths, ignoring the declared one.

    The body is whatever follows the last header. App-made records carry no
    trailer (the hub's checksum byte is already split off by the fetch).
    Header lengths are tried as bytes first, then as characters: a record
    that only walks the second way says so in ``header_lengths``.
    """

    out: dict = {"size": len(raw), "hex": raw.hex(" ")}
    if len(raw) < 6:
        out["error"] = "shorter than the fixed fields"
        return out
    out["declared"] = int.from_bytes(raw[0:2], "big")
    by_bytes = _walk(raw, "bytes")
    by_chars = _walk(raw, "characters")
    if "error" not in by_bytes:
        same = "error" not in by_chars and by_chars["headers"] == by_bytes["headers"]
        out.update(by_bytes, header_lengths="bytes" if not same else "bytes or characters (no multibyte header)")
    elif "error" not in by_chars:
        out.update(by_chars, header_lengths="characters")
    else:
        out.update(by_bytes, header_lengths="neither walk fits")
    out["delta"] = out["declared"] - out["size"]
    if "error" not in out:
        out["rules"] = [name for name, rule in RULES.items() if rule(out) == out["declared"]]
    try:
        parsed = parse_wifi_https_blob_body(raw)
        if "error" not in out and parsed["body"] != out["body"]:
            out["our_decoder"] = f"misreads: body {parsed['body']!r}, trailer {parsed['trailer_hex']!r}"
        else:
            out["our_decoder"] = "ok"
    except (ValueError, UnicodeDecodeError) as err:
        out["our_decoder"] = f"refused: {err}"
    return out


# ── the app's own frames, from the HA log ───────────────────────────────

_WIRE_RE = re.compile(
    r"^(\d{4}-\d\d-\d\d \d\d:\d\d:\d\d\.\d+)\+00:00 DEBUG .*?\[WIRE\] #(\d+) A→H ([0-9a-f* ]+)$"
)


def log_paths() -> list[Path]:
    cfg = json.loads((HERE.parent / ".ha-config.json").read_text())
    config_dir = Path(cfg["deploy_target"]).parents[1]
    return [config_dir / "home-assistant.log.1", config_dir / "home-assistant.log"]


def wire_chunks(lines, since: datetime) -> dict[int, bytearray]:
    """A→H bytes the real app sent through the proxy since *since*, per connection."""

    streams: dict[int, bytearray] = {}
    for line in lines:
        match = _WIRE_RE.match(line.rstrip("\r\n"))
        if not match:
            continue
        stamp = datetime.fromisoformat(match.group(1)).replace(tzinfo=timezone.utc)
        if stamp < since:
            continue
        cid = int(match.group(2))
        tokens = ["00" if tok == "**" else tok for tok in match.group(3).split()]
        streams.setdefault(cid, bytearray()).extend(bytes.fromhex("".join(tokens)))
    return streams


def deframe(stream: bytes) -> list[bytes]:
    frames = []
    index = 0
    while index + 4 <= len(stream):
        if stream[index] == 0xA5 and stream[index + 1] == 0x5A:
            end = index + 4 + stream[index + 2] + 1
            if end > len(stream):
                break
            frames.append(bytes(stream[index:end]))
            index = end
        else:
            index += 1
    return frames


def assemble_command_writes(frames: list[bytes]) -> list[dict]:
    """Family 0x0E pages back into command records (page 1 starts a record)."""

    records: list[dict] = []
    current: dict | None = None
    for frame in frames:
        if frame[3] != FAMILY_COMMAND_WRITE:
            continue
        payload = frame[4:-1]
        if len(payload) < 4:
            continue
        seq, page, chunk = payload[0], int.from_bytes(payload[1:3], "big"), payload[3:]
        if page == 1:
            current = {"seq": seq, "pages": [page], "body": bytearray(chunk)}
            records.append(current)
        elif current is not None and current["seq"] == seq and page == current["pages"][-1] + 1:
            current["pages"].append(page)
            current["body"].extend(chunk)
    out = []
    for rec in records:
        body = bytes(rec["body"])
        entry = {"seq": rec["seq"], "pages_seen": rec["pages"], "body_hex": body.hex(" ")}
        if len(body) < 12 + LABEL_SLOT + 1:
            entry["error"] = "body shorter than header + label + checksum"
            out.append(entry)
            continue
        total_pages = int.from_bytes(body[1:3], "big")
        entry.update(
            burst=body[0],
            total_pages=total_pages,
            complete=len(rec["pages"]) == total_pages,
            device_id=body[3],
            command_id=body[4],
            library_type=body[5],
            code_hex=body[6:12].hex(),
            label=body[12 : 12 + LABEL_SLOT].decode("utf-16-be", "replace").rstrip("\x00"),
            checksum_ok=(sum(body[:-1]) & 0xFF) == body[-1],
        )
        record = body[12 + LABEL_SLOT : -1]
        entry["record_hex"] = record.hex(" ")
        if body[5] == URL_RECORD_TYPE:
            entry["walk"] = walk_url_record(record)
        out.append(entry)
    return out


def app_frames_since(since: datetime) -> tuple[list[bytes], dict]:
    lines: list[str] = []
    for path in log_paths():
        if path.exists():
            lines += path.read_text(encoding="utf-8", errors="replace").splitlines()
    frames = []
    for _cid, stream in sorted(wire_chunks(lines, since).items()):
        frames += deframe(bytes(stream))
    families: dict[str, int] = {}
    for frame in frames:
        key = f"0x{frame[2]:02X}{frame[3]:02X}"
        families[key] = families.get(key, 0) + 1
    return frames, families


# ── listener ─────────────────────────────────────────────────────────────


def local_ip_toward(host: str) -> str:
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as sock:
        sock.connect((host, 9))
        return sock.getsockname()[0]


def read_request(conn: socket.socket) -> bytes:
    """Read headers, then Content-Length bytes; on a bad length, whatever arrives in 1 s."""

    conn.settimeout(1.0)
    buf = b""
    try:
        while b"\r\n\r\n" not in buf:
            chunk = conn.recv(4096)
            if not chunk:
                return buf
            buf += chunk
        head, _, rest = buf.partition(b"\r\n\r\n")
        match = re.search(rb"(?im)^content-length:\s*(\d+)", head)
        want = int(match.group(1)) if match else 0
        while len(rest) < want:
            chunk = conn.recv(4096)
            if not chunk:
                break
            rest += chunk
            buf += chunk
        # anything sent past the declared length is part of the evidence
        while True:
            chunk = conn.recv(4096)
            if not chunk:
                break
            buf += chunk
    except socket.timeout:
        pass
    return buf


def describe_hit(raw: bytes, client: str) -> dict:
    head, _, body = raw.partition(b"\r\n\r\n")
    lines = head.decode("utf-8", "replace").split("\r\n")
    return {
        "at": utc_now().isoformat(),
        "client": client,
        "request_line": lines[0] if lines else "",
        "path": (lines[0].split() + ["", ""])[1] if lines else "",
        "headers": lines[1:],
        "body": body.decode("utf-8", "replace"),
        "body_bytes": len(body),
        "raw_hex": raw.hex(" "),
    }


def mode_listen(port: int) -> None:
    server = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    server.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    server.bind(("0.0.0.0", port))
    server.listen(16)
    print(f"listening on http://{local_ip_toward(X2_IP)}:{port}/ (Ctrl+C ends); hits go to {HITS}", flush=True)
    lock = threading.Lock()

    def handle(conn: socket.socket, addr) -> None:
        try:
            raw = read_request(conn)
            hit = describe_hit(raw, addr[0])
            with lock:
                with HITS.open("a", encoding="utf-8") as fh:
                    fh.write(json.dumps(hit) + "\n")
            print(f"\n[{hit['at']}] {hit['client']} {hit['request_line']}", flush=True)
            for header in hit["headers"]:
                print(f"    {header}", flush=True)
            if hit["body_bytes"]:
                print(f"    body ({hit['body_bytes']} B): {hit['body']}", flush=True)
            conn.sendall(
                b"HTTP/1.1 200 OK\r\nContent-Length: 2\r\nContent-Type: text/plain\r\n"
                b"Connection: close\r\n\r\nok"
            )
        except OSError:
            pass
        finally:
            conn.close()

    try:
        while True:
            conn, addr = server.accept()
            threading.Thread(target=handle, args=(conn, addr), daemon=True).start()
    except KeyboardInterrupt:
        pass
    finally:
        server.close()


def hits_since(since: datetime) -> list[dict]:
    if not HITS.exists():
        return []
    out = []
    for line in HITS.read_text(encoding="utf-8").splitlines():
        hit = json.loads(line)
        if datetime.fromisoformat(hit["at"]) >= since:
            out.append(hit)
    return out


# ── HA side ──────────────────────────────────────────────────────────────


def ha():
    import bench_310_transport_switch_ha as b  # reads the HA config and token

    return b


def switch_state(b, entity: str) -> str:
    return str(b.rest(f"/api/states/{entity}")["state"])


def set_switch(b, entity: str, on: bool) -> None:
    b.rest(f"/api/services/switch/turn_{'on' if on else 'off'}", {"entity_id": entity})


def mode_start(port: int) -> None:
    b = ha()
    if SESSION.exists():
        session = load_session()
        print(f"session already open since {session['since']}; keeping its saved switch states")
    else:
        session = {
            "since": utc_now().isoformat(),
            "previous": {e: switch_state(b, e) for e in (HEX_SWITCH, *OTHER_PROXIES)},
        }
    base = f"http://{local_ip_toward(X2_IP)}:{port}"
    session["listener"] = base
    SESSION.write_text(json.dumps(session, indent=2), encoding="utf-8")
    set_switch(b, HEX_SWITCH, True)
    for entity in OTHER_PROXIES:
        set_switch(b, entity, False)
    print(f"session since {session['since']}; hex logging on, X1 + X1S proxy off")
    print(f"\nOn the iPad, Generic HTTP device '{DEVICE_PREFIX} HTTP', one command per row:")
    for name, method, headers, body, why in CASES:
        print(f"  {name}  {method:<4} {base}/{name}")
        for key, value in headers:
            print(f"        header  {key}: {value}")
        if body:
            print(f"        body    {body}")
        print(f"        ({why})")
    print(f"\nOptional: an MQTT device '{DEVICE_PREFIX} MQTT' (leave the broker settings alone).")


def mode_stop() -> None:
    b = ha()
    session = load_session()
    for entity, state in session.get("previous", {}).items():
        if state in ("on", "off"):
            set_switch(b, entity, state == "on")
            print(f"{entity} -> {state}")
    session["stopped_at"] = utc_now().isoformat()
    SESSION.write_text(json.dumps(session, indent=2), encoding="utf-8")


def j_devices(bundle: dict) -> dict[int, dict]:
    out = {}
    for entry in bundle.get("devices") or []:
        device = entry.get("device") or {}
        if str(device.get("name") or "").startswith(DEVICE_PREFIX):
            out[int(device["device_id"])] = entry
    return out


async def fetch(b, ws, device_id: int, command_id: int | None = None) -> dict:
    payload = {"type": "sofabaton_x1s/blobs/fetch", "entry_id": b.ENTRY, "device_id": device_id}
    if command_id is not None:
        payload["command_id"] = command_id
    try:
        return await ws.cmd(payload)
    except RuntimeError as err:
        return {"error": str(err)}


def stored_record(row: dict) -> bytes | None:
    """The request region as the hub stores it (the fetch splits off the checksum byte)."""

    blob = row.get("command_blob")
    return bytes.fromhex(blob.replace(" ", "")) if blob else None


def print_walk(prefix: str, walk: dict) -> None:
    if "declared" not in walk:
        print(f"{prefix} {walk.get('error')}")
        return
    rules = ", ".join(walk.get("rules") or []) or (walk.get("error") or "no rule fits")
    print(
        f"{prefix} declared {walk['declared']} / size {walk['size']} (delta {walk['delta']:+d}); "
        f"{walk['method']} {walk['url']} headers={walk['headers']} body={walk['body']!r}"
    )
    print(f"{prefix}   fits: {rules}; header lengths: {walk.get('header_lengths')}; our decoder: {walk['our_decoder']}")


async def mode_read(extra_ids: list[int]) -> None:
    b = ha()
    session = load_session()
    since = datetime.fromisoformat(session["since"])
    frames, families = app_frames_since(since)
    writes = assemble_command_writes(frames)
    hits = hits_since(since)
    print(f"app frames since {session['since']}: {len(frames)} ({families})")
    print(f"app command writes: {len(writes)}; listener hits: {len(hits)}")

    report: dict = {
        "session": session,
        "families": families,
        "app_frames_hex": [frame.hex(" ") for frame in frames],
        "app_command_writes": writes,
        "hits": hits,
        "devices": {},
    }
    async with b.HaWs() as ws:
        await b.wait_ws_ready(ws)
        bundle = await b.bundle(ws)
        every = {int((e.get("device") or {}).get("device_id") or 0): e for e in bundle.get("devices") or []}
        devices = j_devices(bundle)
        ids = set(devices) | {w["device_id"] for w in writes if "device_id" in w} | set(extra_ids)
        for device_id in sorted(ids):
            entry = every.get(device_id) or {}
            device = entry.get("device") or {}
            name = device.get("name") or "?"
            dev_report: dict = {"device": device, "bundle_command_ids": [c.get("command_id") for c in entry.get("commands") or []]}
            report["devices"][device_id] = dev_report
            print(f"\n== device {device_id} {name!r} class={device.get('device_class')} "
                  f"device_type={device.get('device_type')} idle={device.get('idle_behavior')} "
                  f"extras={device.get('extras')}")
            if device.get("device_class") == "wifi_mqtt":
                continue

            whole = await fetch(b, ws, device_id)
            dev_report["whole_fetch"] = whole
            listed = [int(r.get("command_id") or 0) for r in whole.get("commands") or []]
            print(f"   whole-device fetch: total {whole.get('total_commands')}, received "
                  f"{whole.get('received_command_count')}, complete {whole.get('complete')}, "
                  f"refetched {whole.get('refetched_command_ids')}, missing {whole.get('missing_command_ids')}"
                  + (f", error {whole['error']}" if "error" in whole else ""))

            command_ids = sorted(
                set(listed)
                | {int(c) for c in dev_report["bundle_command_ids"] if c}
                | {w["command_id"] for w in writes if w.get("device_id") == device_id and w.get("command_id")}
            )
            dev_report["commands"] = {}
            for command_id in command_ids:
                single = await fetch(b, ws, device_id, command_id)
                rows = [r for r in single.get("commands") or [] if int(r.get("command_id") or 0) == command_id]
                row = rows[0] if rows else {}
                record = stored_record(row)
                cmd_report = {"fetch": single, "label": row.get("command_label"), "library_type": row.get("library_type")}
                label = row.get("command_label")
                print(f"\n   command {command_id} {label!r} type={row.get('library_type')} kind={row.get('blob_kind')}"
                      + (f" error {single['error']}" if "error" in single else ""))
                if record is not None and row.get("library_type") in (URL_RECORD_TYPE, None):
                    cmd_report["stored"] = walk_url_record(record)
                    print_walk("     stored:", cmd_report["stored"])
                # A new command goes out as id 0 and the hub assigns the id: match those by label.
                sent = [w for w in writes if w.get("device_id") == device_id
                        and (w.get("command_id") == command_id or (w.get("command_id") == 0 and label and w.get("label") == label))]
                if sent:
                    last = sent[-1]
                    cmd_report["sent"] = last
                    if "walk" in last:
                        print_walk("     sent:  ", last["walk"])
                        same = record is not None and last["record_hex"] == record.hex(" ")
                        cmd_report["stored_equals_sent"] = same
                        print(f"     stored == sent: {same}; frame checksum ok: {last.get('checksum_ok')}")
                case = next((c for c in CASES if label and str(label).strip().lower() == c[0]), None)
                if case:
                    case_hits = [h for h in hits if h["path"].split("?")[0].rstrip("/").endswith("/" + case[0])]
                    cmd_report["hits"] = case_hits
                    for hit in case_hits[-1:]:
                        print(f"     hub sent: {hit['request_line']} | {' | '.join(hit['headers'])} | body {hit['body']!r}")
                    if not case_hits:
                        print("     hub sent: nothing yet (press it in the app)")
                dev_report["commands"][command_id] = cmd_report

    walks = [c[key] for d in report["devices"].values() for c in (d.get("commands") or {}).values()
             for key in ("stored",) if key in c]
    walks += [w["walk"] for w in writes if "walk" in w]
    walked = [w for w in walks if "rules" in w]
    fitting = [name for name in RULES if walked and all(name in w["rules"] for w in walked)]
    report["rules_fitting_every_record"] = fitting
    report["header_lengths_seen"] = sorted({w.get("header_lengths", "") for w in walks})
    print(f"\nrules that fit every walked record ({len(walked)} of {len(walks)}): {fitting or 'none'}")
    print(f"header lengths seen: {report['header_lengths_seen']}")

    path = OUT / f"bench_349_{time.strftime('%Y%m%d-%H%M%S')}.json"
    path.write_text(json.dumps(report, indent=2, default=str, ensure_ascii=False), encoding="utf-8")
    print(f"report {path}")


async def mode_down() -> None:
    b = ha()
    async with b.HaWs() as ws:
        await b.wait_ws_ready(ws)
        devices = j_devices(await b.bundle(ws))
        if not devices:
            print(f"no {DEVICE_PREFIX!r} devices on the hub")
            return
        for device_id, entry in sorted(devices.items()):
            name = entry["device"]["name"]
            assert name.startswith(DEVICE_PREFIX)
            start = await ws.cmd({"type": "sofabaton_x1s/device/delete", "entry_id": b.ENTRY, "device_id": device_id})
            op = str(start.get("operation_id") or "")
            if op:
                event = await ws.subscribe_until_done({"type": "sofabaton_x1s/backup/progress_subscribe", "operation_id": op})
                try:
                    await ws.cmd({"type": "sofabaton_x1s/backup/clear_result", "operation_id": op})
                except RuntimeError:
                    pass
                print(f"delete {device_id} {name!r}: {event.get('status')} {event.get('message') or ''}")
            else:
                print(f"delete {device_id} {name!r}: {start}")
        left = j_devices(await b.bundle(ws))
        print("all J iOS devices gone" if not left else f"still there: {sorted(left)}")


# ── verify (the #329 fix, on the deployed HA) ───────────────────────────

SETTLE_S = 60  # the X2's remote sync after a write; reads during it can come back empty
C2_NEW = {"path": "c2-new", "method": "GET", "headers": {"Authorization": "Basic new"}, "body": ""}
C6_NEW = {"path": "c6-new", "method": "POST", "headers": {"X-Name": "Woonkamer é"}, "body": '{"t":"é"}'}


def capture_report() -> dict[str, str]:
    """Stored hex per label from the newest capture report (before the fix)."""

    for path in sorted(OUT.glob("bench_349_2*.json"), reverse=True):
        report = json.loads(path.read_text(encoding="utf-8"))
        if not report.get("app_command_writes"):
            continue
        out = {}
        for device in report.get("devices", {}).values():
            for command in (device.get("commands") or {}).values():
                if command.get("label") and "stored" in command:
                    out[command["label"]] = command["stored"]["hex"]
        print(f"capture report {path.name}: {sorted(out)}")
        return out
    return {}


async def mode_verify(port: int) -> int:
    b = ha()
    base = f"http://{local_ip_toward(X2_IP)}:{port}"
    threading.Thread(target=mode_listen, args=(port,), daemon=True).start()
    await asyncio.sleep(1)
    captured = capture_report()
    results: list[tuple[str, bool, str]] = []
    data: dict = {}

    def check(label: str, ok: bool, detail: str = "") -> bool:
        results.append((label, bool(ok), detail))
        print(f"  {'OK  ' if ok else 'FAIL'} {label}" + (f" -- {detail}" if detail else ""), flush=True)
        return bool(ok)

    async def service(name: str, payload: dict) -> tuple[bool, object]:
        # off the event loop: a device sync takes a while and the WS must keep its pings
        try:
            return True, await asyncio.to_thread(b.rest, f"/api/services/sofabaton_x1s/{name}?return_response", payload, timeout=600)
        except Exception as err:  # noqa: BLE001  (HA answers a refusal with a bare 500)
            return False, f"{type(err).__name__}: {err}"

    async def press_and_hear(device_id: int, command_id: int, path: str) -> dict | None:
        since = utc_now()
        await asyncio.to_thread(b.rest, "/api/services/remote/send_command",
                                {"entity_id": b.REMOTE, "command": command_id, "device": device_id})
        deadline = time.time() + 20
        while time.time() < deadline:
            hits = [h for h in hits_since(since) if h["path"].rstrip("/").endswith("/" + path)]
            if hits:
                return hits[-1]
            await asyncio.sleep(0.5)
        return None

    async def stored(ws, device_id: int, command_id: int) -> dict:
        result = await fetch(b, ws, device_id, command_id)
        rows = [r for r in result.get("commands") or [] if int(r.get("command_id") or 0) == command_id]
        return rows[0] if rows else {"error": result.get("error")}

    async def overwrite(ws, hub_device: str, device_id: int, command_id: int, label: str, spec: dict) -> None:
        url = f"{base}/{spec['path']}"
        ok, resp = await service("set_wifi_command", {
            "device": hub_device, "device_id": device_id, "command_id": command_id,
            "url": url, "method": spec["method"], "headers": spec["headers"], "body": spec["body"],
        })
        response = (resp or {}).get("service_response") if ok and isinstance(resp, dict) else resp
        data[f"{label}_overwrite"] = response
        check(f"{label}: set_wifi_command overwrites it", ok and isinstance(response, dict)
              and response.get("record") == "url", repr(response)[:300])
        if not ok:
            return
        print(f"  ... {SETTLE_S} s for the remote sync", flush=True)
        await asyncio.sleep(SETTLE_S)
        row = await stored(ws, device_id, command_id)
        data[f"{label}_after"] = row
        fields = (row.get("decoded") or {}).get("fields") or {}
        check(f"{label}: reads back as written", fields == {
            "url": url, "method": spec["method"], "headers": [list(p) for p in spec["headers"].items()], "body": spec["body"],
        }, repr(fields))
        record = stored_record(row)
        walk = walk_url_record(record) if record else {}
        check(f"{label}: stored in our layout (length counts itself)", walk.get("declared") == walk.get("size"),
              f"declared {walk.get('declared')} size {walk.get('size')}")
        hit = await press_and_hear(device_id, command_id, spec["path"])
        data[f"{label}_hit"] = hit
        if not check(f"{label}: the hub sends it when pressed", hit is not None):
            return
        for key, value in spec["headers"].items():
            check(f"{label}: header {key} arrives intact", f"{key}: {value}" in hit["headers"], repr(hit["headers"]))
        want = spec["body"].encode("utf-8")
        check(f"{label}: body arrives intact", hit["body"] == spec["body"] and hit["body_bytes"] == len(want),
              f"{hit['body']!r} ({hit['body_bytes']} B)")

    async with b.HaWs() as ws:
        await b.wait_ws_ready(ws)
        bundle = await b.bundle(ws)
        target = [(i, e) for i, e in j_devices(bundle).items() if e["device"]["name"] == f"{DEVICE_PREFIX} HTTP"]
        if not check(f"'{DEVICE_PREFIX} HTTP' is on the hub", len(target) == 1, str([i for i, _ in target])):
            return 1
        device_id, entry = target[0]
        commands = {str(c.get("name")): int(c["command_id"]) for c in entry.get("commands") or []}
        devices = await ws.cmd({"type": "config/device_registry/list"})
        hub_device = next(d["id"] for d in devices
                          if b.ENTRY in (d.get("config_entries") or []) and not d.get("via_device_id"))

        print("\n== the iOS records decode, unchanged on the hub")
        for label in sorted(commands):
            row = await stored(ws, device_id, commands[label])
            data[f"{label}_before"] = row
            check(f"{label}: decodes", row.get("blob_kind") == "decoded", str(row.get("blob_kind") or row.get("error")))
            if label in captured:
                check(f"{label}: stored bytes as captured", (row.get("command_blob") or "") == captured[label])
        fields = {label: ((data.get(f"{label}_before") or {}).get("decoded") or {}).get("fields") or {} for label in commands}
        check("c4: whole body", fields.get("c4", {}).get("body") == "{“test”:1}", repr(fields.get("c4")))
        check("c5: whole body", fields.get("c5", {}).get("body") == "{“test”:1}", repr(fields.get("c5")))
        check("c6: header read by characters", fields.get("c6", {}).get("headers") == [["{“t”", "”é”}"]],
              repr(fields.get("c6")))

        print("\n== c4 untouched still runs whole")
        hit = await press_and_hear(device_id, commands["c4"], "c4")
        data["c4_hit"] = hit
        check("c4: the hub sends the whole body", bool(hit) and hit["body_bytes"] == 14, repr(hit and hit["body"]))

        print("\n== c2: the #329 call")
        await overwrite(ws, hub_device, device_id, commands["c2"], "c2", C2_NEW)
        print("\n== c6: rewritten with a non-ASCII header in our layout")
        await overwrite(ws, hub_device, device_id, commands["c6"], "c6", C6_NEW)

    failed = [r for r in results if not r[1]]
    path = OUT / f"bench_349_verify_{time.strftime('%Y%m%d-%H%M%S')}.json"
    path.write_text(json.dumps({"checks": results, "data": data}, indent=2, default=str, ensure_ascii=False),
                    encoding="utf-8")
    print(f"\n{len(results) - len(failed)}/{len(results)} checks passed; report {path}")
    return len(failed)


# ── selftest ─────────────────────────────────────────────────────────────


def mode_selftest() -> int:
    from x1slib.blob_decoders import render_wifi_https_blob_body
    from x1slib.device_create import build_command_write_steps
    from x1slib.hub_versions import HUB_VERSION_X2

    failures = 0

    def check(label: str, ok: bool, detail: str = "") -> None:
        nonlocal failures
        failures += 0 if ok else 1
        print(f"  {'OK  ' if ok else 'FAIL'} {label}" + (f" -- {detail}" if detail else ""))

    def variant(case, rule: str) -> bytes:
        _name, method, headers, body, _why = case
        good = render_wifi_https_blob_body(url="http://192.168.2.197:8765/" + case[0], method=method,
                                           headers=headers, body=body)
        walk = walk_url_record(good)
        declared = RULES[rule](walk)
        return declared.to_bytes(2, "big") + good[2:]

    # 1. our own records fit "counts itself" and decode
    for case in CASES:
        walk = walk_url_record(variant(case, "counts itself (our layout)"))
        check(f"{case[0]} as we write it fits our layout", "counts itself (our layout)" in walk["rules"], str(walk["rules"]))
        check(f"{case[0]} as we write it decodes", walk["our_decoder"] == "ok", walk["our_decoder"])

    # 2. nnordrum's #329 record (URL and header value lengths kept, text masked)
    url = b"http://192.168.10.10/abc"
    region = len(url).to_bytes(2, "big") + url + b"\x00\x01\x0dAuthorization\x00\x0bBasic aaaaa"
    reported = (len(region)).to_bytes(2, "big") + region  # declared = size - 2
    walk = walk_url_record(reported)
    check("#329 shape: delta -2", walk["delta"] == -2, str(walk["delta"]))
    check("#329 shape: our decoder reads it (fixed for #329)", walk["our_decoder"] == "ok", walk["our_decoder"])
    check("#329 shape: A, B and C fit, D does not",
          {"A: leaves out its own 2 bytes", "B: leaves out 2 bytes per header", "C: 2 short only without a body"}
          <= set(walk["rules"]) and "D: counts characters, not bytes" not in walk["rules"], str(walk["rules"]))

    # 2b. iOS shapes seen on the X2 2026-12-17: a body read 2 bytes short by
    # our decoder, and header lengths counted in characters
    ios_body = variant(("c4", "POST", (), "{“test”:1}", ""), "A: leaves out its own 2 bytes")
    walk = walk_url_record(ios_body)
    check("iOS body record: only A fits", walk["rules"] == ["A: leaves out its own 2 bytes"], str(walk["rules"]))
    check("iOS body record: our decoder reads the whole body", walk["our_decoder"] == "ok", walk["our_decoder"])
    url = b"http://192.168.2.176:8765/c6"
    key, value = "{“t”", "”é”}"
    region = (len(url).to_bytes(2, "big") + url + b"\x01\x01" + bytes([len(key)]) + key.encode()
              + len(value).to_bytes(2, "big") + value.encode())
    walk = walk_url_record(len(region).to_bytes(2, "big") + region)
    check("iOS character-length header: walks by characters", walk.get("header_lengths") == "characters", str(walk.get("header_lengths")))
    check("iOS character-length header: key and value", walk.get("headers") == [[key, value]], str(walk.get("headers")))
    check("iOS character-length header: A fits", "A: leaves out its own 2 bytes" in (walk.get("rules") or []), str(walk.get("rules")))

    # 3. the matrix tells the rules apart: each rule's records fit that rule alone over all cases
    for rule in [r for r in RULES if not r.startswith("counts")]:
        fits = [name for name in RULES if all(name in walk_url_record(variant(c, rule))["rules"] for c in CASES)]
        check(f"matrix singles out {rule!r}", fits == [rule], str(fits))

    # 4. frames through a synthetic HA log back into records
    record = variant(CASES[2], "B: leaves out 2 bytes per header")
    steps = build_command_write_steps(
        hub_version=HUB_VERSION_X2, command_seq=1, command_burst_size=1, device_id=12, button_id=3,
        library_type=URL_RECORD_TYPE, button_code=0x123456789ABC, label="c3",
        library_data=record + b"\x00" * 300,  # long enough for 2 pages
    )
    stream = bytearray()
    for step in steps:
        frame = bytearray([0xA5, 0x5A, len(step.payload), step.family]) + step.payload
        frame.append(sum(frame) & 0xFF)
        stream += frame
    since = datetime(2026, 12, 17, tzinfo=timezone.utc)
    hexed = stream.hex(" ")
    cut = len(hexed) // 2 - (len(hexed) // 2) % 3  # split mid-frame like a socket read
    lines = [
        "2026-12-16 23:59:59.000+00:00 DEBUG (MainThread) [x1proxy] [WIRE] #4 A→H a5 5a 01 0e 00 00",
        f"2026-12-17 10:00:00.000+00:00 DEBUG (MainThread) [x1proxy] [WIRE] #4 A→H {hexed[:cut].strip()}",
        "2026-12-17 10:00:00.100+00:00 DEBUG (MainThread) [x1proxy] [WIRE] #4 H→A a5 5a 01 03 00 00",
        f"2026-12-17 10:00:00.200+00:00 DEBUG (MainThread) [x1proxy] [WIRE] #4 A→H {hexed[cut:].strip()}",
    ]
    frames = []
    for _cid, chunk in wire_chunks(lines, since).items():
        frames += deframe(bytes(chunk))
    writes = assemble_command_writes(frames)
    check("log: 2 pages, the pre-session line skipped", len(frames) == len(steps) == 2, f"{len(frames)} frames, {len(steps)} steps")
    check("log: one command write assembled", len(writes) == 1, str(len(writes)))
    if writes:
        w = writes[0]
        check("log: header fields", (w["device_id"], w["command_id"], w["library_type"], w["label"], w["complete"])
              == (12, 3, URL_RECORD_TYPE, "c3", True), str({k: w.get(k) for k in ("device_id", "command_id", "library_type", "label", "complete")}))
        check("log: body checksum ok", w["checksum_ok"] is True)
        check("log: record intact", w["record_hex"] == (record + b"\x00" * 300).hex(" "))

    # 5. listener request description keeps raw bytes past Content-Length
    hit = describe_hit(b"GET /c2 HTTP/1.1\r\nHost: x\r\nAuthorization: Basic te\r\n\r\n", "1.2.3.4")
    check("hit: path and headers", hit["path"] == "/c2" and "Authorization: Basic te" in hit["headers"], str(hit))

    print(f"\nselftest: {'all passed' if not failures else f'{failures} failed'}")
    return failures


def main() -> int:
    # The Windows console is cp1252; request bodies and labels may not be.
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    mode = sys.argv[1].lower() if len(sys.argv) > 1 else ""
    args = sys.argv[2:]
    if mode == "selftest":
        return 1 if mode_selftest() else 0
    if mode == "listen":
        mode_listen(int(args[0]) if args else DEFAULT_PORT)
    elif mode == "start":
        mode_start(int(args[0]) if args else DEFAULT_PORT)
    elif mode == "stop":
        mode_stop()
    elif mode == "read":
        asyncio.run(mode_read([int(a) for a in args]))
    elif mode == "verify":
        return 1 if asyncio.run(mode_verify(int(args[0]) if args else DEFAULT_PORT)) else 0
    elif mode == "down":
        asyncio.run(mode_down())
    else:
        raise SystemExit(__doc__)
    return 0


if __name__ == "__main__":
    sys.exit(main())
