"""Bench 347: the hub names its model on every connect (model gate).

Live checks on an X1 / X1S through the standalone library (no Home Assistant).
Disable the hub's HA entry first (ha_entry.py disable) and re-enable it after.

  G1  right after connect the engine is not identified
  G2  a catalog read is refused before identification; no REQ_DEVICES goes out,
      and the refusal logs one WARNING
  G3  identify_hub() succeeds on its first request
  G4  a deliberately wrong hint (X1 for an X1S) is corrected by the live banner
  G5  after identification a devices read completes
  G6  after a reconnect (hub socket dropped, the hub dials back) the same
      engine is unidentified again
  G7  the gate refuses again after that reconnect, and identify_hub() succeeds
  G9  a read in flight when the link drops does not delay identifying on
      the next connection (it is abandoned, not left to the silence window)
  G8  the facade's connect-time sync identifies the hub before its catalog
      reads and reaches ready

Usage:
    .venv-py313\\Scripts\\python.exe scripts\\hub-bench\\bench_347_model_gate.py <ip> <X1|X1S> <tag>
"""

from __future__ import annotations

import asyncio
import logging
import socket
import sys
import time

from bench_common import connect, save_json, setup_logging

import x1slib  # noqa: E402  (aliased by bench_common)
from x1slib.protocol_const import OP_REQ_BANNER, OP_REQ_DEVICES  # noqa: E402

RESULTS: list[dict] = []


class _Lines(logging.Handler):
    def __init__(self) -> None:
        super().__init__(level=logging.DEBUG)
        self.records: list[logging.LogRecord] = []

    def emit(self, record: logging.LogRecord) -> None:
        self.records.append(record)

    def messages(self, *, level: int | None = None, contains: str = "") -> list[str]:
        out = []
        for r in self.records:
            msg = r.getMessage()
            if (level is None or r.levelno == level) and contains in msg:
                out.append(msg)
        return out


def check(name: str, ok: bool, **detail) -> None:
    RESULTS.append({"check": name, "ok": bool(ok), **detail})
    print(f"{'PASS' if ok else 'FAIL'}  {name}  {detail if detail else ''}", flush=True)


def record_sends(proxy) -> list[int]:
    """Record the opcode of every frame the engine actually puts on the wire."""

    sent: list[int] = []
    original = proxy.transport.send_local

    def send_local(frame: bytes) -> None:
        sent.append((frame[2] << 8) | frame[3])
        original(frame)

    proxy.transport.send_local = send_local
    return sent


def wait_for(predicate, timeout: float, step: float = 0.2) -> bool:
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        if predicate():
            return True
        time.sleep(step)
    return predicate()


def engine_checks(host: str, real_model: str, lines: _Lines) -> None:
    wrong_hint = "X1" if real_model != "X1" else "X1S"
    proxy = connect(host, wrong_hint)
    try:
        sent = record_sends(proxy)
        check("G1 not identified right after connect", not proxy.hub_identified,
              hint=wrong_hint, hub_version=proxy.hub_version)

        refusals_before = len(lines.messages(level=logging.WARNING, contains="[IDENTIFY] not sending"))
        queued = proxy.enqueue_cmd(OP_REQ_DEVICES, expects_burst=True, burst_kind="devices")
        time.sleep(1.0)
        refusals = len(lines.messages(level=logging.WARNING, contains="[IDENTIFY] not sending")) - refusals_before
        check("G2 read refused before identification", queued is False and OP_REQ_DEVICES not in sent and refusals == 1,
              enqueue_returned=queued, sent=[hex(op) for op in sent], refusal_warnings=refusals)

        retries_before = len(lines.messages(level=logging.WARNING, contains="[IDENTIFY] no banner"))
        t0 = time.monotonic()
        identified = proxy.identify_hub()
        took = round(time.monotonic() - t0, 2)
        retries = len(lines.messages(level=logging.WARNING, contains="[IDENTIFY] no banner")) - retries_before
        check("G3 identify_hub succeeds on its first request", identified is True and retries == 0,
              seconds=took, retries=retries, banner_requests=sent.count(OP_REQ_BANNER))

        corrected = lines.messages(contains=f"model corrected from {wrong_hint} to {real_model}")
        check("G4 wrong hint corrected by the live banner", proxy.hub_version == real_model and bool(corrected),
              hub_version=proxy.hub_version, log=corrected[:1])

        ok = proxy._request_devices_and_wait(timeout=15.0)
        devices, ready = proxy.get_devices(fetch_if_missing=False)
        check("G5 devices read completes after identification", bool(ok) and bool(ready) and len(devices) > 0,
              devices=len(devices), ready=ready)

        # Reconnect: drop our side of the hub socket; the hub dials back to the
        # still-open listener, which is a new connection for the same engine.
        # The X1S re-dials within ~0.5 s and can replace the socket before the
        # bridge sees the drop, and on_hub_state_change calls a new listener at
        # once with the current state, so neither a disconnected poll nor the
        # connect events show the reconnect. A new hub socket object does.
        wait_for(proxy._burst.idle, 10.0)  # drop on a quiet wire
        old_sock = proxy.transport._hub_sock
        old_peer = old_sock.getpeername()
        old_sock.shutdown(socket.SHUT_RDWR)
        reconnected = wait_for(
            lambda: proxy.transport._hub_sock not in (None, old_sock) and proxy.can_issue_commands(), 60.0
        )
        new_sock = proxy.transport._hub_sock
        new_peer = new_sock.getpeername() if new_sock is not None else None
        check("G6 unidentified again after a reconnect",
              reconnected and new_peer != old_peer and not proxy.hub_identified,
              old_peer=old_peer, new_peer=new_peer, identified=proxy.hub_identified)

        sent.clear()
        refusals_before = len(lines.messages(level=logging.WARNING, contains="[IDENTIFY] not sending"))
        queued = proxy.enqueue_cmd(OP_REQ_DEVICES, expects_burst=True, burst_kind="devices")
        time.sleep(1.0)
        refusals = len(lines.messages(level=logging.WARNING, contains="[IDENTIFY] not sending")) - refusals_before
        identified = proxy.identify_hub()
        check("G7 refused again after the reconnect, then identified", queued is False and refusals == 1
              and OP_REQ_DEVICES not in sent and identified is True and proxy.hub_version == real_model,
              enqueue_returned=queued, refusal_warnings=refusals, identified=identified)

        # A read in flight when the link drops (bench run x1s-2's race): drop
        # the socket, send a devices read into the dead link, let the hub dial
        # back. The read must end at once on the new connection instead of
        # holding the wire for the 5 s silence window, so identifying is fast.
        wait_for(proxy._burst.idle, 10.0)
        mark = len(lines.records)
        old_sock = proxy.transport._hub_sock
        old_sock.shutdown(socket.SHUT_RDWR)
        proxy.enqueue_cmd(OP_REQ_DEVICES, expects_burst=True, burst_kind="devices")
        reconnected = wait_for(
            lambda: proxy.transport._hub_sock not in (None, old_sock) and proxy.can_issue_commands(), 60.0
        )
        t0 = time.monotonic()
        identified = proxy.identify_hub()
        took = round(time.monotonic() - t0, 2)
        recent = [r.getMessage() for r in lines.records[mark:]]
        abandoned = [m for m in recent if "abandoned" in m and "[BURST]" in m]
        silenced = [m for m in recent if "silence window" in m]
        check("G9 a read in flight across a reconnect does not delay identification",
              reconnected and identified is True and took < 2.0 and bool(abandoned) and not silenced,
              seconds=took, abandoned=abandoned[:1], silence_window_lines=len(silenced))
    finally:
        proxy.stop()


async def facade_checks(host: str, real_model: str, lines: _Lines) -> None:
    facade = x1slib.AsyncXProxy(hub_ip=host, hub_version=real_model, proxy_enabled=False)
    mark = len(lines.records)
    await facade.start()
    try:
        ready = await facade.wait_until_ready(timeout=90)
        msgs = [r.getMessage() for r in lines.records[mark:]]
        ident_at = next((i for i, m in enumerate(msgs) if "[IDENTIFY] the hub identified itself" in m), None)
        devices_at = next(
            (i for i, m in enumerate(msgs) if "REQ_DEVICES" in m and "[IDENTIFY]" not in m), None
        )
        devices = await facade.devices() if ready else []
        check("G8 facade identifies before its catalog reads and reaches ready",
              bool(ready) and ident_at is not None and (devices_at is None or ident_at < devices_at) and len(devices) > 0,
              ready=ready, identify_line=ident_at, first_devices_request_line=devices_at, devices=len(devices))
    finally:
        await facade.stop()


def main() -> int:
    if len(sys.argv) != 4:
        print(__doc__)
        return 2
    host, model, tag = sys.argv[1], sys.argv[2].upper(), sys.argv[3]
    log_path = setup_logging(f"bench_347_{tag}")
    lines = _Lines()
    logging.getLogger().addHandler(lines)
    print(f"log: {log_path}", flush=True)

    engine_checks(host, model, lines)
    time.sleep(3.0)  # let the hub settle before the facade's engine takes the listener
    asyncio.run(facade_checks(host, model, lines))

    silence = lines.messages(contains="silence window")
    out = save_json(f"bench_347_{tag}", {"results": RESULTS, "silence_window_lines": silence, "log": str(log_path)})
    passed = sum(1 for r in RESULTS if r["ok"])
    print(f"\n{passed}/{len(RESULTS)} passed; silence-window lines seen: {len(silence)}; results: {out}")
    return 0 if passed == len(RESULTS) else 1


if __name__ == "__main__":
    raise SystemExit(main())
