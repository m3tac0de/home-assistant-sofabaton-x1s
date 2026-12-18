"""Catalog request / snapshot / cache mixin for :class:`X1Proxy`.

Centralises the read-side traffic against the hub: the
``request_*`` ↦ burst ↦ ``ingest_*`` ↦ ``_commit_pending_*_snapshot``
pipeline that keeps ``self.state.devices`` / ``self.state.activities``
in sync with the hub's authoritative catalog, plus the per-entity
``get_*`` / ``ensure_*`` / ``clear_entity_cache`` helpers that other
mixins call when they need a specific row.

The IR-dump assembly helpers (``_record_ir_dump_frame``,
``_build_ir_dump_result``, ``_ir_dump_snapshot_complete``,
``try_finish_ir_dump_burst``) live here because they share the same
"per-frame ingest, finish-on-completion" shape as the device/activity
ingest path, and so does ``request_device_command_dump``, which fills in
the commands a whole-device dump missed.
"""

from __future__ import annotations

import time
from typing import Any, TYPE_CHECKING

from .hub_versions import HUB_VERSION_X2
from .commands import extract_ir_dump_blob, extract_ir_dump_label_field
from .protocol_const import (
    FAMILY_MATTER_DEVICE,
    MATTER_DEVICE_ID,
    OP_REQ_ACTIVITY_MAP,
    OP_REQ_BUTTONS,
    OP_REQ_COMMANDS,
    OP_REQ_DEVICES,
    OP_REQ_MACRO_LABELS,
    OP_REQ_MATTER_DEVICE,
    OP_STATUS_ACK,
    is_hub_owned_device,
)
from .entity_tables import WRITE_GROUPS, cached_detail_ids, forget_entity
from .state_helpers import normalize_device_entry

# STATUS_ACK status for REQ_MATTER_DEVICE on an X2 no controller has
# commissioned (bench 2026-11-01).
_MATTER_STATUS_UNLINKED = 0x07

if TYPE_CHECKING:
    from .proxy_host import _ProxyHost


ACTIVITY_INCOMPLETE_RETRY_DELAY_S = 0.75

# How long a device or activity list read waits for its next row once the
# hub has said how many rows the list holds and some are still missing.
# The hub is mid-reply then, so giving up early only throws the list away
# while the rest is still coming: an X2 paused 7.4 s between rows 5 and 6
# of 10 and then sent the rest, after the read had already been discarded
# on the 5 s window (PR #342 logs). The wait for the first row stays at the
# scheduler's response_grace.
LIST_ROW_GAP_S = 15.0

# The ceiling on waiting for a device or activity list to commit. The wait
# normally ends with the read itself (wait_for_list_commit): about 5 s when
# the hub never answers, LIST_ROW_GAP_S when it stops mid-list. The ceiling
# covers a request queued behind other hub work and a list that keeps
# arriving slowly, so it sits well past one row gap.
LIST_READ_CEILING_S = 60.0


def _to_export_view():
    from .x1_proxy import to_export_view

    return to_export_view


class CatalogMixin(_ProxyHost if TYPE_CHECKING else object):
    """Mixin providing catalog request, snapshot ingest, and cache reads."""

    def note_matter_device(self, row: dict[str, Any]) -> None:
        """Record the X2's Matter device from a linked REQ_MATTER_DEVICE
        reply and put it in the device catalog.

        REQ_DEVICES never lists this device, so it is merged here and
        carried across every committed devices snapshot (see
        :meth:`_carry_matter_device`) until a 0x0072 answer says the hub is
        unlinked (:meth:`_forget_matter_device`). Its class keeps it the
        hub's own: read-only, never a member, never reordered or written.
        """

        dev_id = int(row.get("device_id", MATTER_DEVICE_ID)) & 0xFF
        self._matter_device = dict(row, device_id=dev_id, seen_at=time.time())
        self.state.devices[dev_id] = self._matter_catalog_entry(self._matter_device)
        self._log.info(
            "[MATTER] hub is linked: device %d '%s' class=%s/0x%02X icon=%d",
            dev_id,
            row.get("name", ""),
            row.get("device_class") or "?",
            row.get("device_class_code") or 0,
            row.get("icon") or 0,
        )

    def _matter_catalog_entry(self, row: dict[str, Any]) -> dict[str, Any]:
        entry = normalize_device_entry(
            {
                "brand": row.get("brand"),
                "name": row.get("name"),
                "device_class": row.get("device_class"),
                "device_class_code": row.get("device_class_code"),
            }
        )
        raw_body = row.get("raw_body")
        if isinstance(raw_body, (bytes, bytearray)) and raw_body:
            entry["raw_body"] = bytes(raw_body)
        mode = self._idle_behavior_values.get(int(row.get("device_id", MATTER_DEVICE_ID)) & 0xFF)
        if mode is not None:
            entry["idle_behavior"] = mode
        return entry

    def _carry_matter_device(self, committed: dict[int, dict[str, Any]]) -> None:
        """Keep the Matter device in a committed devices snapshot.

        From the last linked reply when one landed this session, else the
        hub-owned entry the catalog already held (a persisted cache after
        a restart). The next 0x0072 answer confirms or removes it.
        """

        if self.hub_version != HUB_VERSION_X2:
            return
        row = self._matter_device
        if row is not None:
            dev_id = int(row["device_id"]) & 0xFF
            committed.setdefault(dev_id, self._matter_catalog_entry(row))
            return
        prior = self.state.entities("device").get(MATTER_DEVICE_ID)
        if prior is not None and is_hub_owned_device(prior):
            committed.setdefault(MATTER_DEVICE_ID, dict(prior))

    def _forget_matter_device(self) -> None:
        """The hub answered 0x0072 as unlinked: drop its Matter device."""

        self._matter_device = None
        entry = self.state.entities("device").get(MATTER_DEVICE_ID)
        if not is_hub_owned_device(entry):
            return
        self.state.devices.pop(MATTER_DEVICE_ID, None)
        self.forget_idle_behavior(MATTER_DEVICE_ID)
        self._prune_vanished_entities(
            "device",
            {MATTER_DEVICE_ID},
            set(self.state.entities("device")),
            other_kind_ids=set(self.state.entities("activity")),
        )
        self._log.info("[MATTER] hub is not linked: Matter device removed from the catalog")

    def refresh_matter_device(self, *, timeout: float = 3.0) -> bool | None:
        """Ask the X2 for its Matter device (REQ_MATTER_DEVICE, 0x0072).

        True when the hub is linked (the row handler has merged the device
        into the catalog), False when it is not (the device is removed),
        None on another model, when the hub cannot be asked, or when it
        gives no recognised answer (an older firmware). One exchange: the
        reply is either the row or a STATUS_ACK, 0x07 meaning unlinked.
        """

        if self.hub_version != HUB_VERSION_X2 or not self.can_issue_commands():
            return None
        status_family = OP_STATUS_ACK & 0xFF
        with self.exchange("matter_device"):
            self.clear_ack_queue()
            send_ts = time.monotonic()
            self._send_cmd_frame(OP_REQ_MATTER_DEVICE, b"")
            matched = self.wait_for_ack_families_low(
                (FAMILY_MATTER_DEVICE, status_family), timeout=timeout, not_before=send_ts
            )
        if matched is None:
            self._log.info("[MATTER] the hub did not answer the Matter device query")
            return None
        opcode, payload = matched
        if opcode & 0xFF == FAMILY_MATTER_DEVICE:
            return True
        status = payload[0] if payload else None
        if status == _MATTER_STATUS_UNLINKED:
            self._forget_matter_device()
            return False
        self._log.info("[MATTER] unexpected answer to the Matter device query: status=%s", status)
        return None

    @property
    def matter_device(self) -> dict[str, Any] | None:
        """The X2's Matter device as last seen in a linked 0x0072 reply.

        ``None`` until a linked reply lands, and again after an unlinked
        one. Either the vendor app's request or :meth:`refresh_matter_device`
        fills it.
        """

        row = self._matter_device
        return dict(row) if row is not None else None

    def request_activity_mapping(self, act_id: int) -> bool:
        if not self.can_issue_commands():
            self._log.info("[CMD] request_activity_mapping ignored: proxy client is connected"); return False

        act_lo = act_id & 0xFF
        if act_lo in self._pending_activity_map_requests:
            self._log.debug(
                "[CMD] request_activity_mapping ignored: burst already pending for 0x%02X",
                act_lo,
            )
            return False

        self._activity_map_complete.discard(act_lo)
        self._activity_map_rows.pop(act_lo, None)
        self._pending_activity_map_requests.add(act_lo)
        self._log.info("[ACTMAP] local request act=0x%02X (%d)", act_lo, act_lo)
        return self.enqueue_cmd(
            OP_REQ_ACTIVITY_MAP,
            bytes([act_lo]),
            expects_burst=True,
            burst_kind=f"activity_map:{act_lo}",
        )

    def get_activities(self, *, force_refresh: bool = True) -> tuple[dict[int, dict], bool]:
        to_export_view = _to_export_view()
        if force_refresh:
            if self.can_issue_commands():
                self.request_activities()
            return ({}, False)

        activities_view = self.state.entities("activity")
        if self._activities_catalog_ready:
            return ({k: to_export_view(v) for k, v in activities_view.items()}, True)

        return ({}, False)

    def get_devices(
        self, *, force_refresh: bool = False, fetch_if_missing: bool = True
    ) -> tuple[dict[int, dict], bool]:
        """The device catalog and whether it is complete.

        Without a complete catalog this requests one, unless
        ``fetch_if_missing`` is False (a burst listener reading what just
        landed must not turn a failed read into a retry loop).
        """

        to_export_view = _to_export_view()
        if force_refresh:
            if self.can_issue_commands():
                self.enqueue_cmd(OP_REQ_DEVICES, expects_burst=True, burst_kind="devices")
            return ({}, False)

        devices_view = self.state.entities("device")
        if self._devices_catalog_ready:
            return ({k: to_export_view(v) for k, v in devices_view.items()}, True)

        if fetch_if_missing and self.can_issue_commands():
            self.enqueue_cmd(OP_REQ_DEVICES, expects_burst=True, burst_kind="devices")
        return ({}, False)

    def _record_ir_dump_frame(self, parsed, raw_frame: bytes) -> None:
        pending: dict[str, Any] | None = None
        pending_dev_id: int | None = parsed.device_id
        payload = raw_frame[4:-1]
        ir_blob = extract_ir_dump_blob(payload, parsed.page_no)
        label_field = extract_ir_dump_label_field(payload) if parsed.page_no == 1 else None

        with self._ir_dump_lock:
            _request_key, pending = self._get_active_ir_dump_pending(
                device_id=pending_dev_id,
                burst_kind=str(self._burst.kind or ""),
            )
            if pending is not None and pending_dev_id is None:
                pending_dev_id = int(pending.get("device_id", 0)) & 0xFF

            if pending is None:
                return

            if parsed.total_commands and pending.get("total_commands") is None:
                pending["total_commands"] = parsed.total_commands
            pending["last_progress_ts"] = time.monotonic()

            response_index_map = pending.setdefault("response_index_to_command_id", {})
            if parsed.is_page_one:
                response_index_map[parsed.response_index] = parsed.command_id
            elif parsed.response_index not in response_index_map:
                # A later page whose first page never arrived carries no
                # command id; its response index is not one either. Filed
                # under that number it would add a phantom command or
                # overwrite a page of the real command with that id (#339).
                # Leave it out: the command reads as missing and is asked
                # for again on its own.
                pending["orphan_pages"] = int(pending.get("orphan_pages") or 0) + 1
                self._log.debug(
                    "[BACKUP] dump page %d of response %d arrived without its first page; dropped",
                    parsed.page_no,
                    parsed.response_index,
                )
                return

            effective_command_id = response_index_map[parsed.response_index]
            commands = pending.setdefault("commands", {})
            command_entry = commands.setdefault(
                effective_command_id,
                {
                    "command_id": effective_command_id,
                    "device_id": pending_dev_id,
                    "label": None,
                    "format_marker": None,
                    "expected_page_count": None,
                    "pages": {},
                },
            )

            if pending_dev_id is not None:
                command_entry["device_id"] = pending_dev_id
            if parsed.label:
                command_entry["label"] = parsed.label
            if parsed.format_marker is not None:
                command_entry["format_marker"] = parsed.format_marker
            if parsed.total_pages is not None:
                command_entry["expected_page_count"] = parsed.total_pages

            command_entry["pages"][parsed.page_no] = {
                "page_no": parsed.page_no,
                "opcode": parsed.opcode,
                "opcode_hex": f"0x{parsed.opcode:04X}",
                "payload_hex": payload.hex(" "),
                "frame_hex": raw_frame.hex(" "),
                "ir_blob_hex": ir_blob.hex(" ") if ir_blob is not None else None,
                "ir_blob_byte_count": len(ir_blob) if ir_blob is not None else None,
                "_ir_blob_bytes": ir_blob,
                "label_field_hex": label_field.hex(" ") if label_field is not None else None,
            }

    def _build_ir_dump_result(self, pending: dict[str, Any]) -> dict[str, Any]:
        commands_out: list[dict[str, Any]] = []
        total_commands = pending.get("total_commands")
        requested_command_id = pending.get("requested_command_id")

        for command_id in sorted(pending.get("commands", {})):
            record = pending["commands"][command_id]
            raw_page_items = [record["pages"][page_no] for page_no in sorted(record.get("pages", {}))]
            blob_parts = [
                bytes(page["_ir_blob_bytes"])
                for page in raw_page_items
                if page.get("_ir_blob_bytes") is not None
            ]
            page_items = [
                {k: v for k, v in page.items() if not k.startswith("_")}
                for page in raw_page_items
            ]
            expected_page_count = record.get("expected_page_count") or max((page["page_no"] for page in page_items), default=0)
            complete = bool(expected_page_count) and len(page_items) >= expected_page_count
            ir_blob = b"".join(blob_parts)

            commands_out.append(
                {
                    "command_id": command_id,
                    "device_id": record.get("device_id"),
                    "label": record.get("label"),
                    "format_marker": record.get("format_marker"),
                    "expected_page_count": expected_page_count,
                    "page_count": len(page_items),
                    "complete": complete,
                    "ir_blob_hex": ir_blob.hex(" ") if ir_blob else None,
                    "ir_blob_byte_count": len(ir_blob),
                    "pages": page_items,
                }
            )

        overall_complete = bool(pending.get("burst_finished"))
        if requested_command_id is None and total_commands is not None:
            overall_complete = overall_complete and len(commands_out) >= int(total_commands)
        if requested_command_id is None:
            overall_complete = overall_complete and all(command["complete"] for command in commands_out)
        else:
            requested_entry = next(
                (command for command in commands_out if command["command_id"] == requested_command_id),
                None,
            )
            overall_complete = overall_complete and bool(requested_entry and requested_entry["complete"])

        result = {
            "device_id": pending.get("device_id"),
            "requested_command_id": requested_command_id,
            "total_commands": total_commands,
            "received_command_count": len(commands_out),
            "complete": overall_complete,
            "commands": commands_out,
        }
        if pending.get("orphan_pages"):
            # Pages that came without their command's first page (dropped).
            result["orphan_pages"] = int(pending["orphan_pages"])
        return result

    def _ir_dump_snapshot_complete(self, pending: dict[str, Any]) -> bool:
        requested_command_id = pending.get("requested_command_id")
        commands: dict[int, dict[str, Any]] = pending.get("commands", {})
        total_commands = pending.get("total_commands")

        def _command_complete(record: dict[str, Any]) -> bool:
            expected_page_count = record.get("expected_page_count")
            if not expected_page_count:
                return False
            pages = record.get("pages", {})
            return len(pages) >= int(expected_page_count)

        if requested_command_id is not None:
            record = commands.get(int(requested_command_id))
            return bool(record and _command_complete(record))

        if total_commands is None:
            return False
        if len(commands) < int(total_commands):
            return False
        return all(_command_complete(record) for record in commands.values())

    def try_finish_ir_dump_burst(self, request_key: tuple[int, int]) -> bool:
        with self._ir_dump_lock:
            pending = self._ir_dump_pending.get(request_key)
            if pending is None:
                return False
            if not self._ir_dump_snapshot_complete(pending):
                return False

        return self._burst.finish(
            f"ir_dump:{request_key[0]}:{request_key[1]}",
            can_issue=self.can_issue_commands,
            sender=self._send_cmd_frame,
        )

    def request_device_command_dump(
        self,
        device_id: int,
        *,
        timeout: float = 10.0,
    ) -> dict[str, Any] | None:
        """Dump every command record of a device, then fill in what it missed.

        The whole-device dump (``0x020C [dev, 0xFF]``) can come back short:
        a command never arrives, or arrives without all its pages, while a
        read of that one command works (#331). After the dump, every
        command of the device's cached command list without a whole record
        is read again on its own, one request at a time. Without a complete
        cached command list only the commands the dump started are asked
        again. Two single reads in a row that bring nothing at all end the
        fill: the hub has stopped answering.

        Returns the :meth:`request_ir_command_dump` result with the single
        reads merged in, plus ``refetched_command_ids`` (read again and
        received whole) and ``missing_command_ids`` (still without a whole
        record). With a command list, ``complete`` means nothing is missing.
        Returns ``None`` when the dump could not be sent.
        """

        dev_lo = device_id & 0xFF
        dump = self.request_ir_command_dump(dev_lo, None, timeout=timeout)
        if dump is None:
            return None

        def _whole(command: dict[str, Any]) -> bool:
            # A record shorter than 2 bytes has no room for its body next
            # to the replay tail byte (#339): it is not a usable record.
            if command.get("complete") is False:
                return False
            try:
                size = len(bytes.fromhex(str(command.get("ir_blob_hex") or "")))
            except ValueError:
                return False
            return size >= 2

        by_id: dict[int, dict[str, Any]] = {}
        for command in dump.get("commands") or []:
            if isinstance(command, dict) and command.get("command_id") is not None:
                by_id[int(command["command_id"]) & 0xFF] = command

        labels, list_complete = self.get_commands_for_entity(dev_lo, fetch_if_missing=False)
        expected = {int(cmd) & 0xFF for cmd in labels} if list_complete else set(by_id)
        wanted = sorted(cmd for cmd in expected if cmd not in by_id or not _whole(by_id[cmd]))

        refetched: list[int] = []
        if wanted:
            self._log.info(
                "[BACKUP] the command dump of dev=0x%02X is missing %d of %d command(s) (%s); "
                "reading them one at a time",
                dev_lo,
                len(wanted),
                len(expected),
                ", ".join(str(cmd) for cmd in wanted),
            )
            silent = 0
            for cmd in wanted:
                if not self.can_issue_commands():
                    break
                single = self.request_ir_command_dump(dev_lo, cmd, timeout=timeout)
                got = next(
                    (
                        command
                        for command in (single or {}).get("commands") or []
                        if isinstance(command, dict)
                        and int(command.get("command_id") or 0) & 0xFF == cmd
                    ),
                    None,
                )
                if got is not None and _whole(got):
                    by_id[cmd] = got
                    refetched.append(cmd)
                silent = silent + 1 if not (single or {}).get("commands") else 0
                if silent >= 2:
                    self._log.warning(
                        "[BACKUP] dev=0x%02X: two single command reads in a row got no answer; "
                        "not asking for the rest",
                        dev_lo,
                    )
                    break

        missing = sorted(cmd for cmd in expected if cmd not in by_id or not _whole(by_id[cmd]))
        if wanted:
            log = self._log.warning if missing else self._log.info
            log(
                "[BACKUP] dev=0x%02X: %d of %d command(s) read again on their own%s",
                dev_lo,
                len(refetched),
                len(wanted),
                f"; still missing {', '.join(str(cmd) for cmd in missing)}" if missing else "",
            )

        result = dict(dump)
        result["commands"] = [by_id[cmd] for cmd in sorted(by_id)]
        result["received_command_count"] = len(result["commands"])
        result["refetched_command_ids"] = refetched
        result["missing_command_ids"] = missing
        if list_complete:
            result["complete"] = not missing
        else:
            # Without the list, the dump's own count is all there is to
            # tell whether a command never arrived at all.
            total = dump.get("total_commands")
            result["complete"] = not missing and (
                bool(dump.get("complete"))
                or (total is not None and len(result["commands"]) >= int(total))
            )
        return result

    def get_buttons_for_entity(self, ent_id: int, *, fetch_if_missing: bool = True) -> tuple[list[int], bool]:
        ent_lo = ent_id & 0xFF
        if ent_lo in self.state.buttons:
            self._pending_button_requests.discard(ent_lo)
            return (sorted(self.state.buttons[ent_lo]), True)

        if fetch_if_missing and self.can_issue_commands():
            if ent_lo not in self._pending_button_requests:
                self._pending_button_requests.add(ent_lo)
                self.enqueue_cmd(
                    OP_REQ_BUTTONS,
                    bytes([ent_lo, 0xFF]),
                    expects_burst=True,
                    burst_kind=f"buttons:{ent_lo}",
                )

        return ([], False)

    def get_commands_for_entity(self, ent_id: int, *, fetch_if_missing: bool = True) -> tuple[dict[int, str], bool]:
        ent_lo = ent_id & 0xFF
        commands = self.state.commands.get(ent_lo)
        complete = ent_lo in self._commands_complete

        if commands is not None and complete:
            return (dict(commands), True)

        if fetch_if_missing and self.can_issue_commands():
            pending = self._pending_command_requests.setdefault(ent_lo, set())
            if 0xFF not in pending:
                pending.add(0xFF)
                self.enqueue_cmd(
                    OP_REQ_COMMANDS,
                    bytes([ent_lo, 0xFF]),
                    expects_burst=True,
                    burst_kind=f"commands:{ent_lo}",
                )

        if commands is not None:
            return (dict(commands), complete)

        return ({}, False)

    def _reset_pending_device_snapshot(self, generation: int | None = None) -> None:
        self._device_pending_generation = generation
        self._device_pending_expected_rows = None
        self._device_pending_rows = {}

    def _reset_pending_activity_snapshot(self, generation: int | None = None) -> None:
        self._activity_pending_generation = generation
        self._activity_pending_expected_rows = None
        self._activity_pending_rows = {}
        self._activity_pending_payloads = {}
        self._activity_pending_hint = None

    def _begin_device_request(self) -> None:
        self._device_request_serial += 1
        self._device_request_inflight = self._device_request_serial
        self._reset_pending_device_snapshot(self._device_request_inflight)

    def _begin_activity_request(self, *, is_retry: bool = False) -> None:
        self._activity_request_serial += 1
        self._activity_request_inflight = self._activity_request_serial
        self._activity_retry_due_at = None
        if not is_retry:
            self._activity_retry_count = 0
        self._reset_pending_activity_snapshot(self._activity_request_inflight)

    def _schedule_activity_retry(self, *, now: float | None = None) -> None:
        if self.hub_version != HUB_VERSION_X2:
            return
        if self._activity_retry_count >= 1:
            return
        base = time.monotonic() if now is None else now
        self._activity_retry_due_at = base + ACTIVITY_INCOMPLETE_RETRY_DELAY_S
        self._activity_retry_count += 1
        self._log.warning(
            "[ACT] incomplete activities snapshot on X2; retrying in %.2fs",
            ACTIVITY_INCOMPLETE_RETRY_DELAY_S,
        )

    def _activity_snapshot_complete(self) -> bool:
        expected = self._activity_pending_expected_rows
        if expected == 0:
            return True
        if expected is None:
            # No row ever arrived and no explicit empty-catalog ack: the
            # request was dropped or unanswered (the hub answers a truly
            # empty catalog with STATUS_ACK 0x07, which sets expected=0).
            # Treating silence as "empty" committed a wiped snapshot when
            # a queued catalog retry fired mid write-sequence (live-bench
            # finding, backup/restore chunk 2).
            return False
        if expected < 0:
            return False
        seen = set(self._activity_pending_rows.keys())
        return seen == set(range(1, expected + 1))

    def _device_snapshot_complete(self) -> bool:
        expected = self._device_pending_expected_rows
        if expected == 0:
            return True
        if expected is None:
            # See _activity_snapshot_complete: silence is a dropped
            # request, not an empty catalog.
            return False
        if expected < 0:
            return False
        seen = set(self._device_pending_rows.keys())
        return seen == set(range(1, expected + 1))

    def try_finish_devices_burst(self) -> bool:
        generation = self._device_request_inflight
        if generation is None or self._device_pending_generation != generation:
            return False
        if not self._device_snapshot_complete():
            return False
        return self._burst.finish(
            "devices",
            can_issue=self.can_issue_commands,
            sender=self._send_cmd_frame,
        )

    def try_finish_activities_burst(self) -> bool:
        generation = self._activity_request_inflight
        if generation is None or self._activity_pending_generation != generation:
            return False
        if not self._activity_snapshot_complete():
            return False
        return self._burst.finish(
            "activities",
            can_issue=self.can_issue_commands,
            sender=self._send_cmd_frame,
        )

    def list_row_window(self, kind: str) -> float | None:
        """The silence window for a device or activity list read after the
        row just ingested: ``LIST_ROW_GAP_S`` while the hub has announced
        more rows than have arrived, else ``None`` (the scheduler's
        default). A complete list never waits on it: its last row finishes
        the read."""

        if kind == "devices":
            expected = self._device_pending_expected_rows
            seen = self._device_pending_rows
        elif kind == "activities":
            expected = self._activity_pending_expected_rows
            seen = self._activity_pending_rows
        else:
            return None
        if expected is None or expected <= 0 or len(seen) >= expected:
            return None
        return LIST_ROW_GAP_S

    def catalog_read_outstanding(self, kind: str) -> bool:
        """A ``devices`` or ``activities`` read is queued, on the wire, or
        (X2 activities) about to be retried: its outcome is still to come.

        Callers that wait for a commit use it to stop waiting once the read
        is over without one. The request generation is cleared by the
        burst-end listener after it commits, so a read that just ended is
        still outstanding until its commit is visible."""

        if self._burst.has_read(kind):
            return True
        if kind == "devices":
            return self._device_request_inflight is not None
        if kind == "activities":
            return (
                self._activity_request_inflight is not None
                or self._activity_retry_due_at is not None
            )
        return False

    def wait_for_list_commit(self, kind: str, before: int, *, timeout: float = LIST_READ_CEILING_S) -> bool:
        """Block until a ``devices`` or ``activities`` list commits past
        commit serial ``before``. Returns as soon as the read is over:
        True with a commit, False without one, so ``timeout`` is only the
        ceiling for a read that keeps going."""

        serial_attr = "_devices_commit_serial" if kind == "devices" else "_activities_commit_serial"
        deadline = time.monotonic() + timeout
        while time.monotonic() < deadline:
            if getattr(self, serial_attr) != before:
                return True
            if not self.catalog_read_outstanding(kind):
                # Over. A commit is counted before the read stops being
                # outstanding, so this last look cannot miss it.
                return getattr(self, serial_attr) != before
            time.sleep(0.01)
        return getattr(self, serial_attr) != before

    def _on_read_abandoned(self, kind: str, elapsed_s: float) -> None:
        """A read was in flight when the hub connection changed; the
        scheduler ended it at once instead of waiting out its silence
        window on the new connection."""

        self._log.info(
            "[BURST] %s abandoned %.1fs after the request: the hub connection changed, "
            "so nothing more can arrive for it.",
            kind,
            elapsed_s,
        )

    def _on_read_silence_end(self, kind: str, elapsed_s: float, silent_s: float, replied: bool) -> None:
        """A read ended on the scheduler's silence window instead of on its
        own end detection. A healthy hub never gets here, so log it: it is
        evidence of a slow hub, or of a read whose end detection missed a
        case."""

        window = self._burst.window
        if replied:
            self._log.info(
                "[BURST] %s ended on the %gs silence window: no frame for %.1fs, %.1fs after the "
                "request. The reply may be partial, and anything the hub still sends arrives "
                "during the next request.",
                kind,
                window,
                silent_s,
                elapsed_s,
            )
        else:
            self._log.info(
                "[BURST] %s ended on the %gs silence window with no reply, %.1fs after the request.",
                kind,
                window,
                elapsed_s,
            )

    def forget_idle_behavior(self, device_id: int | None = None) -> None:
        """Drop what is known about a device's idle record (every device when
        ``device_id`` is None). The hub reuses freed device ids, and a new
        device never has an idle record, so nothing may outlive the id."""

        with self._idle_behavior_lock:
            if device_id is None:
                self._idle_behavior_values.clear()
                self._idle_behavior_absent.clear()
                return
            dev_lo = int(device_id) & 0xFF
            self._idle_behavior_values.pop(dev_lo, None)
            self._idle_behavior_absent.discard(dev_lo)

    def record_idle_behavior_absent(self, device_id: int) -> None:
        """The hub holds no idle record for the device: remember that and
        wake the waiter. ``get_idle_behavior`` then answers ``(None, True)``
        and a structural capture counts the byte as known, not missing."""

        dev_lo = int(device_id) & 0xFF
        with self._idle_behavior_lock:
            self._idle_behavior_values.pop(dev_lo, None)
            self._idle_behavior_absent.add(dev_lo)
            self._idle_behavior_pending = None
            event = self._idle_behavior_events.get(dev_lo)
        entry = self.state.devices.get(dev_lo)
        if isinstance(entry, dict):
            entry.pop("idle_behavior", None)
        if event is not None:
            event.set()
        self._log.info("[REMOTE] idle dev=0x%02X: no idle record on the hub", dev_lo)

    def _doubt_empty_catalog(self, kind: str, generation: int | None, cache_has_rows: bool) -> bool:
        """Should a bare 0x07 to this catalog request be verified before it
        empties the cache?

        A 0x07 is the hub's "table empty" answer, but a per-entity read's
        own 0x07 can arrive while a catalog request is in flight (a
        millisecond race between a finishing burst and the next exchange,
        observed live on the X1S, bench_230 2026-09-12) and would then be
        taken for an empty catalog: rows=0 committed over a catalog that
        held rows a moment earlier. So the first empty answer over a
        non-empty cache is doubted: the burst ends without a commit and
        the request goes out once more; a second empty answer (any later
        request) is believed. An empty cache (an empty or erased hub)
        believes the first answer, as before. A committed catalog with
        rows clears the doubt."""

        suspect = getattr(self, "_catalog_empty_suspect", None)
        if suspect is None:
            suspect = self._catalog_empty_suspect = {"activities": None, "devices": None}
        if not cache_has_rows or generation is None:
            return False
        doubted = suspect.get(kind)
        if doubted is not None and generation > doubted:
            return False  # the re-request answered empty too
        suspect[kind] = generation
        self._log.warning(
            "[CATALOG] STATUS_ACK 0x07 to a %s request while the cache holds rows; "
            "not committing an empty catalog, asking once more (request=%s)",
            kind, generation,
        )
        return True

    def _clear_empty_catalog_doubt(self, kind: str) -> None:
        suspect = getattr(self, "_catalog_empty_suspect", None)
        if suspect:
            suspect[kind] = None

    def note_catalog_status_ack(self, status: int) -> bool:
        """Handle hub status replies that mean an empty catalog request.

        Some hubs answer ``REQ_ACTIVITIES`` / ``REQ_DEVICES`` with a plain
        ``STATUS_ACK`` carrying ``0x07`` when the corresponding table is
        genuinely empty. In that case there will be no row burst to drive the
        normal completion path, so finish the active catalog burst immediately
        instead of waiting for the idle timeout.
        """

        ack_status = int(status) & 0xFF
        if ack_status != 0x07:
            return False

        # An idle-behaviour read answered with a bare 0x07: the device has
        # no idle record (a freshly created one never does). Known absent,
        # not unknown: the capture is complete without the byte and the
        # waiter need not sit out its timeout (bench_230, 2026-09-12).
        pending = getattr(self, "_idle_behavior_pending", None)
        if pending is not None and not self._burst.active:
            self.record_idle_behavior_absent(pending)
            return False

        active_kind = self._burst.kind if self._burst.active else None
        if active_kind is not None and active_kind.startswith("exchange:"):
            # An exchange holds the wire: fire-and-forget catalog reads are
            # queued behind it, not in flight, so this 0x07 answers the
            # exchange's own request (e.g. an empty favorites-order or
            # macro table) — never an empty-catalog reply. Claiming it here
            # committed a bogus rows=0 snapshot and finished the wrong
            # burst (observed live: X1 stress bench 2026-07-18, the wire
            # was released while the hub streamed rows and the next
            # exchange's send was silently dropped).
            return False

        if self._activity_request_inflight is not None and not self._activity_pending_rows:
            if self._activity_pending_generation != self._activity_request_inflight:
                self._reset_pending_activity_snapshot(self._activity_request_inflight)
            if self._doubt_empty_catalog("activities", self._activity_request_inflight, bool(self.state.activities)):
                # Not committed: the burst ends incomplete (discarded) and
                # one re-request decides. See _doubt_empty_catalog. The
                # re-request is queued before the burst ends, so the read
                # never looks over (catalog_read_outstanding) in between.
                self.request_activities()
                return self._burst.finish("activities", can_issue=self.can_issue_commands, sender=self._send_cmd_frame)
            self._activity_pending_expected_rows = 0
            finished = self._burst.finish(
                "activities",
                can_issue=self.can_issue_commands,
                sender=self._send_cmd_frame,
            )
            if finished:
                self._log.info("[ACT] STATUS_ACK 0x07 indicates an empty activities catalog; finishing burst")
            return finished

        if self._device_request_inflight is not None and not self._device_pending_rows:
            if self._device_pending_generation != self._device_request_inflight:
                self._reset_pending_device_snapshot(self._device_request_inflight)
            if self._doubt_empty_catalog("devices", self._device_request_inflight, bool(self.state.devices)):
                self.request_devices()
                return self._burst.finish("devices", can_issue=self.can_issue_commands, sender=self._send_cmd_frame)
            self._device_pending_expected_rows = 0
            finished = self._burst.finish(
                "devices",
                can_issue=self.can_issue_commands,
                sender=self._send_cmd_frame,
            )
            if finished:
                self._log.info("[DEV] STATUS_ACK 0x07 indicates an empty devices catalog; finishing burst")
            return finished

        # Per-entity read bursts (macros, buttons, commands, activity_map)
        # get the same "table is empty / not configured" answer: a bare
        # STATUS_ACK 0x07 and no row burst. Finish the active burst now so
        # its burst-end bookkeeping (pending-request discard, completion
        # marking) runs immediately instead of after the scheduler's 5s
        # response grace — a macro-less device otherwise stalls a whole-hub
        # cache refresh ~5s per entity.
        kind = self._burst.kind if self._burst.active else None
        if kind and kind.split(":", 1)[0] in (
            "macros",
            "buttons",
            "commands",
            "activity_map",
        ):
            base, _, ent = kind.partition(":")
            # Member rows already arrived: this 0x07 cannot mean "no
            # members". It still ends the read, so it is consumed here and
            # never left in the ack queue for the next exchange to take as
            # its own reply, but the map stays incomplete.
            partial_map = False
            if base == "activity_map" and ent.isdigit():
                act_lo = int(ent) & 0xFF
                partial_map = act_lo in self._activity_map_rows
                if not partial_map:
                    self._activity_map_complete.add(act_lo)
            finished = self._burst.finish(
                kind,
                can_issue=self.can_issue_commands,
                sender=self._send_cmd_frame,
            )
            if finished:
                if base == "buttons" and ent.isdigit():
                    # An empty keymap is a definitive answer: record the
                    # entity so ``ent_lo in state.buttons`` (the fetch/
                    # completeness predicate) treats it as fetched instead
                    # of waiting out the timeout and reporting incomplete.
                    self.state.buttons.setdefault(int(ent) & 0xFF, set())
                if partial_map:
                    self._log.warning(
                        "[ACTMAP] STATUS_ACK 0x07 after member rows ends %s incomplete",
                        kind,
                    )
                else:
                    self._log.info(
                        "[CATALOG] STATUS_ACK 0x07 indicates an empty %s reply; finishing burst",
                        kind,
                    )
            return finished

        return False

    def try_finish_activity_map_burst(self, act_lo: int) -> bool:
        ent_lo = act_lo & 0xFF
        if ent_lo not in self._activity_map_complete:
            return False
        return self._burst.finish(
            f"activity_map:{ent_lo}",
            can_issue=self.can_issue_commands,
            sender=self._send_cmd_frame,
        )

    def ingest_activity_row(
        self,
        *,
        row_idx: int | None,
        expected_rows: int | None,
        act_id: int | None,
        activity: dict[str, Any] | None,
        payload: bytes | None = None,
    ) -> bool:
        generation = self._activity_request_inflight
        if generation is None:
            self._log.warning(
                "[ACT] ignoring ghost activity row idx=%s act_id=%s: no request in flight",
                row_idx,
                act_id,
            )
            return False

        if row_idx is None or row_idx <= 0 or act_id is None or activity is None:
            return False

        if row_idx == 1:
            self._reset_pending_activity_snapshot(generation)
        elif self._activity_pending_generation != generation:
            self._log.warning(
                "[ACT] ignoring activity row idx=%s act_id=%s before row #1 for request=%s",
                row_idx,
                act_id,
                generation,
            )
            return False

        if expected_rows is not None and expected_rows > 0:
            if self._activity_pending_expected_rows is None:
                self._activity_pending_expected_rows = expected_rows
            elif self._activity_pending_expected_rows != expected_rows:
                self._log.warning(
                    "[ACT] row-count mismatch in pending snapshot: had=%s got=%s idx=%s",
                    self._activity_pending_expected_rows,
                    expected_rows,
                    row_idx,
                )
                self._reset_pending_activity_snapshot(generation)
                self._activity_pending_expected_rows = expected_rows
                if row_idx != 1:
                    self._log.warning(
                        "[ACT] ignoring activity row idx=%s after row-count mismatch until row #1 restarts snapshot",
                        row_idx,
                    )
                    return False

        self._activity_pending_rows[row_idx] = dict(activity)
        if payload is not None:
            self._activity_pending_payloads[act_id & 0xFF] = bytes(payload)

        if bool(activity.get("active", False)):
            self._activity_pending_hint = act_id

        return True

    def ingest_device_row(
        self,
        *,
        row_idx: int | None,
        expected_rows: int | None,
        dev_id: int | None,
        device: dict[str, Any] | None,
    ) -> bool:
        generation = self._device_request_inflight
        if generation is None:
            self._log.warning(
                "[DEV] ignoring ghost device row idx=%s dev_id=%s: no request in flight",
                row_idx,
                dev_id,
            )
            return False

        if row_idx is None or row_idx <= 0 or dev_id is None or device is None:
            return False

        if row_idx == 1:
            self._reset_pending_device_snapshot(generation)
        elif self._device_pending_generation != generation:
            self._log.warning(
                "[DEV] ignoring device row idx=%s dev_id=%s before row #1 for request=%s",
                row_idx,
                dev_id,
                generation,
            )
            return False

        if expected_rows is not None and expected_rows > 0:
            if self._device_pending_expected_rows is None:
                self._device_pending_expected_rows = expected_rows
            elif self._device_pending_expected_rows != expected_rows:
                self._log.warning(
                    "[DEV] row-count mismatch in pending snapshot: had=%s got=%s idx=%s",
                    self._device_pending_expected_rows,
                    expected_rows,
                    row_idx,
                )
                self._reset_pending_device_snapshot(generation)
                self._device_pending_expected_rows = expected_rows
                if row_idx != 1:
                    self._log.warning(
                        "[DEV] ignoring device row idx=%s after row-count mismatch until row #1 restarts snapshot",
                        row_idx,
                    )
                    return False

        self._device_pending_rows[row_idx] = {
            "id": dev_id & 0xFF,
            **normalize_device_entry(device),
        }
        return True

    def _commit_pending_device_snapshot(self) -> None:
        ordered_rows = sorted(self._device_pending_rows.items())
        committed: dict[int, dict[str, Any]] = {}
        for _row_idx, row in ordered_rows:
            dev_id = int(row["id"]) & 0xFF
            merged = normalize_device_entry(
                {
                    "brand": row.get("brand"),
                    "name": row.get("name"),
                    "device_class": row.get("device_class"),
                    "device_class_code": row.get("device_class_code"),
                }
            )
            raw_body = row.get("raw_body")
            if isinstance(raw_body, (bytes, bytearray)) and raw_body:
                merged["raw_body"] = bytes(raw_body)
            prior = self.state.entities("device").get(dev_id, {})
            cached_mode = self._idle_behavior_values.get(dev_id)
            if cached_mode is None and isinstance(prior.get("idle_behavior"), int):
                cached_mode = int(prior["idle_behavior"]) & 0xFF
            if cached_mode is not None:
                merged["idle_behavior"] = cached_mode
            committed[dev_id] = merged
        self._carry_matter_device(committed)
        with self._idle_behavior_lock:
            gone = (set(self._idle_behavior_values) | self._idle_behavior_absent) - set(committed)
        for dev_id in gone:
            self.forget_idle_behavior(dev_id)
        before = set(self.state.entities("device")) | set(self.state.ip_devices)
        # The observe-mode capture of a device the hub no longer lists
        # would keep it "known" (get_known_device_ids) forever, and a
        # whole-hub backup would then ask the hub for it and fail.
        for dev_id in set(self.state.ip_devices) - set(committed):
            self.state.ip_devices.pop(dev_id, None)
            self.state.ip_buttons.pop(dev_id, None)
        self.state.devices = committed
        self._devices_catalog_ready = True
        self._prune_vanished_entities(
            "device", before | cached_detail_ids(self, "device"), set(committed),
            other_kind_ids=set(self.state.entities("activity")),
        )

    @property
    def last_devices_burst_committed(self) -> bool:
        """Whether the most recent devices burst end committed a snapshot.

        A burst also ends on the scheduler's idle timeout; only a complete
        row set replaces ``state.devices``. Listeners that run after
        :meth:`_on_devices_burst_end` use this to tell a fresh catalog
        from an unanswered request. Starts ``True`` so listeners invoked
        without a preceding burst keep their pre-existing behavior.
        """

        return self._last_devices_burst_committed

    @property
    def last_activities_burst_committed(self) -> bool:
        """Activities counterpart of :attr:`last_devices_burst_committed`."""

        return self._last_activities_burst_committed

    @property
    def devices_commit_serial(self) -> int:
        """Count of committed devices snapshots, bumped on the frame thread.

        Refresh waiters key on this rather than on the HA-side generation
        counter: that one is bumped by a loop callback that may still be
        queued from an *earlier* burst when a new request goes out, so it
        could satisfy a wait whose own request went unanswered. A serial
        captured before the request only advances on a commit after it.
        """

        return self._devices_commit_serial

    @property
    def activities_commit_serial(self) -> int:
        """Activities counterpart of :attr:`devices_commit_serial`."""

        return self._activities_commit_serial

    def _on_devices_burst_end(self, key: str) -> None:
        generation = self._device_request_inflight
        complete = generation is not None and self._device_pending_generation == generation and self._device_snapshot_complete()
        self._last_devices_burst_committed = complete

        if complete:
            self._commit_pending_device_snapshot()
            self._devices_commit_serial += 1
            if self._device_pending_rows:
                self._clear_empty_catalog_doubt("devices")
            self._log.info(
                "[DEV] committed complete devices snapshot rows=%d request=%s",
                len(self._device_pending_rows),
                generation,
            )

        self._device_request_inflight = None

        if not complete:
            expected = self._device_pending_expected_rows
            seen = sorted(self._device_pending_rows.keys())
            if generation is not None:
                self._log.warning(
                    "[DEV] discarding incomplete devices snapshot request=%s expected=%s seen=%s",
                    generation,
                    expected,
                    seen,
                )
        self._reset_pending_device_snapshot()

    def _commit_pending_activity_snapshot(self) -> None:
        ordered_rows = sorted(self._activity_pending_rows.items())
        committed: dict[int, dict[str, Any]] = {}
        for _row_idx, row in ordered_rows:
            act_id = int(row["id"]) & 0xFF
            entry: dict[str, Any] = {
                "name": row["name"],
                "active": bool(row["active"]),
                "needs_confirm": bool(row["needs_confirm"]),
            }
            # Activity records share the device-record body layout
            # (just with family 0x37 on the create write). The pending
            # payload is ``payload[3:]`` of the catalog-row frame --
            # i.e., the full body, ready for parse_device_record.
            raw_payload = self._activity_pending_payloads.get(act_id)
            if isinstance(raw_payload, (bytes, bytearray)) and len(raw_payload) > 3:
                entry["raw_body"] = bytes(raw_payload[3:])
            committed[act_id] = entry

        before = set(self.state.entities("activity"))
        self.state.activities = committed
        self._activity_row_payloads = dict(self._activity_pending_payloads)
        self.state.set_hint(self._activity_pending_hint)
        self._activities_catalog_ready = True
        self._prune_vanished_entities(
            "activity", before | cached_detail_ids(self, "activity"), set(committed),
            other_kind_ids=set(self.state.entities("device")) | set(self.state.ip_devices),
        )

    def _prune_vanished_entities(
        self, kind: str, held: set[int], listed: set[int], *, other_kind_ids: set[int]
    ) -> None:
        """Forget the cached detail of every id a committed catalog no
        longer lists.

        The hub reuses freed ids, so nothing a vanished entity left may
        describe the next one. This ran only on an explicit catalog refresh
        (HA's catalog request), so an activity the hub deleted on its own
        (the last member of a sandbox activity removed) kept its cached
        quick-access order, which the next activity created with that id
        then showed (journey bench W-8, X2, 2026-10-16). Every committed
        catalog now does it. Never an id of the other kind: the kinds share
        the command, keymap and macro tables.
        """

        for ent_id in sorted(held - listed - other_kind_ids):
            forget_entity(self, ent_id, kind=kind)
        if held - listed - other_kind_ids:
            bump = getattr(self, "bump_cache_generation", None)
            if callable(bump):
                bump()

    def _activities_read_queued(self) -> bool:
        """True while a REQ_ACTIVITIES still waits behind the current burst.

        Consulted by :meth:`handle_active_state` when an activities burst
        ends. Whatever triggered that burst, the ACK_READY refresh window
        normally closes with it, even when the read went unanswered. Not
        when another REQ_ACTIVITIES is still queued: then the ending burst
        is an older read and the ACK_READY refresh has not even been sent.
        Closing the window there would let the MQTT push for that already
        acknowledged transition arm a settling gate that no later ACK_READY
        releases, holding commands for the full timeout (issue #282).
        Burst-end listeners run before the scheduler pops the queue, so
        the queued refresh is visible here. The window may outlive the
        refresh by one read when an ordinary read queued behind it; it
        closes when that read ends, so it can never stick.
        """

        return any(kind == "activities" for _op, _payload, _burst, kind in self._burst.queue)

    def _on_activities_burst_end(self, key: str) -> None:
        generation = self._activity_request_inflight
        complete = generation is not None and self._activity_pending_generation == generation and self._activity_snapshot_complete()
        self._last_activities_burst_committed = complete

        if complete:
            self._commit_pending_activity_snapshot()
            self._activities_commit_serial += 1
            if self._activity_pending_rows:
                self._clear_empty_catalog_doubt("activities")
            self._log.info(
                "[ACT] committed complete activities snapshot rows=%d request=%s",
                len(self._activity_pending_rows),
                generation,
            )

        if not complete:
            expected = self._activity_pending_expected_rows
            seen = sorted(self._activity_pending_rows.keys())
            if generation is not None:
                self._log.warning(
                    "[ACT] discarding incomplete activities snapshot request=%s expected=%s seen=%s",
                    generation,
                    expected,
                    seen,
                )
            self._schedule_activity_retry()
            if self._activity_retry_due_at is None:
                # Nothing will confirm this OFF press: an unanswered read
                # must not leave the check armed for an unrelated later
                # burst, which would then report a phantom redundant OFF.
                self._pending_redundant_off_check = False
        # Cleared only now, after any retry is scheduled: until then the
        # read still counts as outstanding (catalog_read_outstanding).
        self._activity_request_inflight = None
        self._reset_pending_activity_snapshot()

    def get_macros_for_activity(self, act_id: int, *, fetch_if_missing: bool = True) -> tuple[list[dict[str, int | str]], bool]:
        act_lo = act_id & 0xFF
        macros = self.state.get_activity_macros(act_lo)
        ready = act_lo in self._macros_complete

        if macros and ready:
            return (macros, True)

        if fetch_if_missing and self.can_issue_commands():
            if act_lo not in self._pending_macro_requests:
                self._pending_macro_requests.add(act_lo)
                self._macro_assembler.reset(act_lo)
                self.enqueue_cmd(
                    OP_REQ_MACRO_LABELS,
                    bytes([act_lo, 0xFF]),
                    expects_burst=True,
                    burst_kind=f"macros:{act_lo}",
                )

        return (macros, ready)

    def get_single_command_for_entity(
        self,
        ent_id: int,
        command_id: int,
        *,
        fetch_if_missing: bool = True,
    ) -> tuple[dict[int, str], bool]:
        """Fetch metadata for a single command on a device.

        Returns:
            (commands, ready)

            commands: mapping {command_id: label} if known; may be empty.
            ready:    True if we have the answer (either from cache or after a completed burst),
                      False if we have just enqueued a targeted request and are still waiting.
        """

        ent_lo = ent_id & 0xFF

        device_cmds = self.state.commands.get(ent_lo)
        if device_cmds is not None and command_id in device_cmds:
            return ({command_id: device_cmds[command_id]}, True)

        if not fetch_if_missing or not self.can_issue_commands():
            return ({}, False)

        pending = self._pending_command_requests.setdefault(ent_lo, set())

        if command_id <= 0xFF:
            if command_id in pending or 0xFF in pending:
                return ({}, False)
            payload = bytes([ent_lo, command_id & 0xFF])
            burst_kind = f"commands:{ent_lo}:{command_id}"
            pending.add(command_id)
        else:
            if 0xFF in pending:
                return ({}, False)
            payload = bytes([ent_lo, 0xFF])
            burst_kind = f"commands:{ent_lo}"
            pending.add(0xFF)

        self.enqueue_cmd(
            OP_REQ_COMMANDS,
            payload,
            expects_burst=True,
            burst_kind=burst_kind,
        )

        return ({}, False)

    def ensure_commands_for_activity(
        self,
        act_id: int,
        *,
        fetch_if_missing: bool = True,
    ) -> tuple[dict[int, dict[int, str]], bool]:
        """Fetch command labels for an activity's favorite slots.

        The REQ_BUTTONS response already describes physical button mappings, so
        the only follow-up requests we need are for favorite commands that
        require labels. If no favorites exist, nothing is fetched.
        """

        act_lo = act_id & 0xFF
        favorites = self.state.get_activity_favorite_slots(act_lo)

        if not favorites:
            # If there are no favorite slots, there is nothing to resolve.
            return ({}, True)

        refs: set[tuple[int, int]] = {
            (slot["device_id"], slot["command_id"]) for slot in favorites
        }

        commands_by_device: dict[int, dict[int, str]] = {}
        all_ready = True

        seen_pairs: set[tuple[int, int]] = set()

        for dev_id, command_id in refs:
            pair = (dev_id, command_id)
            if pair in seen_pairs:
                continue

            seen_pairs.add(pair)

            favorite_label = self.state.get_favorite_label(act_lo, dev_id, command_id)
            if favorite_label:
                self.state.record_favorite_label(act_lo, dev_id, command_id, favorite_label)
                continue

            device_cmds = self.state.commands.get(dev_id & 0xFF)
            if device_cmds and command_id in device_cmds:
                label = device_cmds[command_id]
                self.state.record_favorite_label(act_lo, dev_id, command_id, label)
                continue

            self._favorite_label_requests[pair].add(act_id)

            single_cmds, ready = self.get_single_command_for_entity(
                dev_id, command_id, fetch_if_missing=fetch_if_missing
            )
            if not ready:
                all_ready = False

            if single_cmds:
                dev_lo = dev_id & 0xFF
                if dev_lo not in commands_by_device:
                    commands_by_device[dev_lo] = {}
                commands_by_device[dev_lo].update(single_cmds)

                label = single_cmds.get(command_id)
                if label:
                    self.state.record_favorite_label(act_lo, dev_id, command_id, label)

            if ready:
                self._favorite_label_requests.pop(pair, None)

        return (commands_by_device, all_ready)

    def clear_entity_cache(
        self,
        ent_id: int,
        clear_buttons: bool = False,
        clear_favorites: bool = False,
        clear_macros: bool = False,
        *,
        clear_commands: bool = True,
    ) -> None:
        """Remove cached data for a given entity.

        ``clear_commands=False`` keeps the entity's command catalog
        (labels, record metadata, key-sort, completeness) for writes that
        cannot change command records — keymap writes being the case in
        point.
        """

        # Each flag names a group of entity_tables. The commands group keeps
        # the label map, record metadata and key-sort together: clearing
        # one without the others would describe commands that are gone.
        flags = {
            "commands": clear_commands,
            "buttons": clear_buttons,
            "favorites": clear_favorites,
            "macros": clear_macros,
        }
        groups = [group for group in WRITE_GROUPS if flags[group]]
        if groups:
            forget_entity(self, ent_id, groups=groups)

    def activities_referencing_device(self, device_id: int) -> list[int]:
        """Return catalog activity ids whose cached structures reference *device_id*.

        The hub cascades device deletions and command-record rewrites into
        every activity server-side, but the cache holds those references in
        several independently-keyed maps that no single write flow owns.
        Write paths use this scan to decide which activities need a
        ``clear_entity_cache`` + re-fetch, instead of trusting the hub's
        ``needs_confirm`` flag (which marks only a subset) or the write
        plan's own step list (which omits activities that merely reference
        an edited command).

        The device itself is excluded; results are limited to ids present
        in the activity catalog at call time.
        """

        dev_lo = device_id & 0xFF
        referencing: set[int] = set()

        for act_lo, members in self.state.activity_members.items():
            if dev_lo in members:
                referencing.add(act_lo)
        for act_lo, refs in self.state.activity_command_refs.items():
            if any((int(ref_dev) & 0xFF) == dev_lo for ref_dev, _cmd in refs):
                referencing.add(act_lo)
        for act_lo, slots in self.state.activity_favorite_slots.items():
            if any((int(slot.get("device_id", 0)) & 0xFF) == dev_lo for slot in slots):
                referencing.add(act_lo)
        for act_lo, labels in self.state.activity_favorite_labels.items():
            if any((int(ref_dev) & 0xFF) == dev_lo for ref_dev, _cmd in labels):
                referencing.add(act_lo)
        for act_lo, details in self.state.button_details.items():
            for meta in details.values():
                if (int(meta.get("device_id", 0)) & 0xFF) == dev_lo or (
                    int(meta.get("long_press_device_id") or 0) & 0xFF
                ) == dev_lo:
                    referencing.add(act_lo)
                    break
        # Power/user macros: state.activity_macros holds label-only
        # quick-access rows (POWER_* rows are filtered out at ingest), so
        # per-step device references only exist in the assembled
        # MacroRecord cache — the store exports and bundle assembly read.
        with self._macro_payload_lock:
            record_items = list(self._macro_records_cache.items())
        for (ent_lo, _key_id), record in record_items:
            if any(
                (entry.device_id & 0xFF) == dev_lo for entry in record.key_sequence
            ):
                referencing.add(ent_lo & 0xFF)

        referencing.discard(dev_lo)
        known = self.state.activities
        return sorted(act_lo for act_lo in referencing if act_lo in known)

    def _clear_favorite_label_requests_for_activity(self, act_lo: int) -> None:
        to_delete: list[tuple[int, int]] = []

        for pair, act_ids in self._favorite_label_requests.items():
            act_ids.discard(act_lo)
            if not act_ids:
                to_delete.append(pair)

        for pair in to_delete:
            self._favorite_label_requests.pop(pair, None)


__all__ = ["CatalogMixin"]
