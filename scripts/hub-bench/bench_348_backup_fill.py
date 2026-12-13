"""Bench 348: whole-hub backups survive odd records and fill in missed commands.

0.7.4 items 3.1 (#339, #331 item 1) and 3.2 (timed-out inputs read). Read
only: nothing is written to the hub. Live checks on an X1 / X1S through the
standalone library (no Home Assistant). Disable the hub's HA entry first
(ha_entry.py disable) and re-enable it after.

  B1  identify_hub() succeeds
  B2  a whole-hub backup with payloads (backup_hub_bundle) finishes
  B3  the bundle is complete and lists no missing_commands
  B4  every device payload is complete, and on IR / raw-dump devices every
      command row carries restore_data
  B5  no dump page arrived without its first page, and no command needed a
      single re-read (a healthy hub; a failure here is evidence, not a bug)
  B6  every device with inputs has an input record or is marked absent
  B7  forced fill: the whole dump of the IR device with the most commands,
      with 3 commands hidden from it (one left out, one cut to 1 byte, one
      marked incomplete), is filled in by single reads from the hub
  B8  each filled-in record is byte for byte the record the whole dump held

Usage:
    .venv-py313\\Scripts\\python.exe scripts\\hub-bench\\bench_348_backup_fill.py <ip> <X1|X1S> <tag>
"""

from __future__ import annotations

import copy
import logging
import sys
import time

from bench_common import connect, save_json, setup_logging

import x1slib  # noqa: E402,F401  (aliased by bench_common)
from x1slib.backup_export import uses_raw_command_dump  # noqa: E402
from x1slib.protocol_const import DEVICE_CLASS_IR, normalize_device_class  # noqa: E402

RESULTS: list[dict] = []


class _Lines(logging.Handler):
    def __init__(self) -> None:
        super().__init__(level=logging.DEBUG)
        self.records: list[logging.LogRecord] = []

    def emit(self, record: logging.LogRecord) -> None:
        self.records.append(record)

    def messages(self, contains: str) -> list[str]:
        return [r.getMessage() for r in self.records if contains in r.getMessage()]


def check(name: str, ok: bool, **detail) -> None:
    RESULTS.append({"check": name, "ok": bool(ok), **detail})
    print(f"{'PASS' if ok else 'FAIL'}  {name}  {detail if detail else ''}", flush=True)


def info(name: str, **detail) -> None:
    RESULTS.append({"info": name, **detail})
    print(f"INFO  {name}  {detail}", flush=True)


def run(host: str, model: str, tag: str) -> None:
    lines = _Lines()
    logging.getLogger().addHandler(lines)
    proxy = connect(host, model)
    try:
        identified = proxy.identify_hub()
        check("B1 identify_hub succeeds", identified is True, model=proxy.hub_version)
        if not identified:
            return

        progress: list[str] = []
        started = time.monotonic()
        try:
            bundle = proxy.backup_hub_bundle(
                wait_timeout=10.0,
                include_blobs=True,
                progress=lambda **p: progress.append(str(p.get("message"))),
            )
            error = None
        except Exception as err:  # noqa: BLE001 - the bench reports it
            bundle, error = None, repr(err)
        elapsed = round(time.monotonic() - started, 1)
        check("B2 whole-hub backup finishes", bundle is not None, seconds=elapsed, error=error)
        if bundle is None:
            return
        save_json(f"{tag}-bundle", bundle)

        devices = bundle.get("devices") or []
        check(
            "B3 bundle complete, no missing commands",
            bundle.get("complete") is True and not bundle.get("missing_commands"),
            complete=bundle.get("complete"),
            devices=len(devices),
            activities=len(bundle.get("activities") or []),
            missing=bundle.get("missing_commands"),
        )

        incomplete = []
        rows_without_payload = []
        command_total = 0
        for payload in devices:
            block = payload.get("device") or {}
            dev = block.get("device_id")
            klass = normalize_device_class(block.get("device_class"))
            if not payload.get("complete"):
                incomplete.append(dev)
            if klass == DEVICE_CLASS_IR or uses_raw_command_dump(klass):
                for row in payload.get("commands") or []:
                    command_total += 1
                    if not isinstance(row.get("restore_data"), dict):
                        rows_without_payload.append((dev, row.get("command_id"), row.get("name")))
        check(
            "B4 every device complete, every IR/raw-dump command has a payload",
            not incomplete and not rows_without_payload,
            incomplete_devices=incomplete,
            commands_checked=command_total,
            without_payload=rows_without_payload[:10],
        )

        orphans = lines.messages("arrived without its first page")
        fills = lines.messages("reading them one at a time")
        check("B5 no orphan dump page, no single re-read needed", not orphans and not fills,
              orphan_pages=len(orphans), fills=fills[:5])

        inputs_unknown = []
        for payload in devices:
            block = payload.get("device") or {}
            dev = int(block.get("device_id") or 0)
            if payload.get("input_record") is None and dev not in proxy._input_records_absent:
                inputs_unknown.append(dev)
        info("B6 inputs per device", with_record=[
            (p.get("device") or {}).get("device_id") for p in devices if p.get("input_record")
        ], absent=sorted(proxy._input_records_absent), neither=inputs_unknown)

        # B7/B8: hide three commands from one real whole dump and let the
        # fill read them from the hub.
        candidates = []
        for payload in devices:
            block = payload.get("device") or {}
            if normalize_device_class(block.get("device_class")) == DEVICE_CLASS_IR:
                candidates.append((len(payload.get("commands") or []), int(block["device_id"])))
        candidates.sort(reverse=True)
        if not candidates or candidates[0][0] < 3:
            info("B7 skipped: no IR device with 3 or more commands")
            return
        dev = candidates[0][1]
        labels, listed = proxy.get_commands_for_entity(dev, fetch_if_missing=False)
        if not listed:
            info("B7 skipped: the command list is not cached", device=dev)
            return

        real = proxy.request_ir_command_dump
        whole_seen: dict[int, str] = {}
        hidden: list[int] = []
        singles: list[int] = []

        def tampered(device_id, command_id=None, *, timeout=10.0):
            result = real(device_id, command_id, timeout=timeout)
            if command_id is not None:
                singles.append(command_id)
                return result
            if result is None:
                return None
            result = copy.deepcopy(result)
            commands = sorted(result.get("commands") or [], key=lambda c: c["command_id"])
            for command in commands:
                whole_seen[int(command["command_id"])] = str(command.get("ir_blob_hex") or "")
            if len(commands) < 3:
                return result
            left_out, cut, partial = commands[0], commands[len(commands) // 2], commands[-1]
            hidden.extend(sorted({left_out["command_id"], cut["command_id"], partial["command_id"]}))
            cut["ir_blob_hex"] = (cut.get("ir_blob_hex") or "00").split(" ")[-1]
            cut["ir_blob_byte_count"] = 1
            partial["complete"] = False
            result["commands"] = [c for c in commands if c is not left_out]
            return result

        proxy.request_ir_command_dump = tampered
        try:
            started = time.monotonic()
            filled = proxy.request_device_command_dump(dev, timeout=10.0)
            fill_seconds = round(time.monotonic() - started, 1)
        finally:
            del proxy.request_ir_command_dump
        ok = (
            filled is not None
            and len(hidden) == 3
            and filled.get("refetched_command_ids") == hidden
            and filled.get("missing_command_ids") == []
            and filled.get("complete") is True
            and singles == hidden
        )
        check("B7 forced fill reads the 3 hidden commands singly", ok, device=dev,
              listed=len(labels), hidden=hidden, singles=singles,
              refetched=(filled or {}).get("refetched_command_ids"),
              missing=(filled or {}).get("missing_command_ids"),
              complete=(filled or {}).get("complete"), seconds=fill_seconds)

        by_id = {int(c["command_id"]): c for c in (filled or {}).get("commands") or []}
        mismatched = [
            cmd for cmd in hidden
            if str((by_id.get(cmd) or {}).get("ir_blob_hex") or "") != whole_seen.get(cmd)
        ]
        check("B8 each single read equals the whole dump's record", bool(hidden) and not mismatched,
              compared=hidden, mismatched=mismatched,
              sizes={cmd: (by_id.get(cmd) or {}).get("ir_blob_byte_count") for cmd in hidden})
    finally:
        proxy.stop()


def main() -> int:
    if len(sys.argv) != 4:
        print(__doc__)
        return 2
    host, model, tag = sys.argv[1], sys.argv[2].upper(), sys.argv[3]
    log_path = setup_logging(f"bench348-{tag}")
    print(f"log: {log_path}", flush=True)
    try:
        run(host, model, tag)
    finally:
        save_json(f"bench348-{tag}-results", RESULTS)
    failed = [r for r in RESULTS if r.get("ok") is False]
    print(f"{len([r for r in RESULTS if 'ok' in r]) - len(failed)} passed, {len(failed)} failed", flush=True)
    return 1 if failed else 0


if __name__ == "__main__":
    raise SystemExit(main())
