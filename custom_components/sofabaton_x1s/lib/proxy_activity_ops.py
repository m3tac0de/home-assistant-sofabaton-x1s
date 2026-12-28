"""Activity-side write/edit-flow mixin for :class:`X1Proxy`.

Houses the operations the user invokes against an existing activity --
removing devices, confirming downstream activity-row updates after a
device delete, adding new commands to physical buttons, reordering /
deleting / appending favourites. Each operation walks the same three-
phase shape (map → stage → commit) implemented as a small handful of
``_send_step`` calls plus a final ``request_activity_mapping`` refresh.

The macro save and ack-wait helpers continue to live on the proxy
itself; this mixin only owns the orchestration of activity-level edits.
"""

from __future__ import annotations

import logging
import time
from collections.abc import Callable, Collection, Sequence
from typing import Any, TYPE_CHECKING

from .hub_versions import (
    ACTIVITY_BACKUP_SCHEMA_VERSION,
    HUB_VERSION_X1,
    HUB_VERSION_X1S,
    HUB_VERSION_X2,
)
from .ack import AckOutcome, SendStepResult
from .hub_logging import LogTag
from .macros import MacroRecord
from .wire_schema import encode_label_slot
from .device_create import (
    build_button_binding_step,
    synthesize_command_code,
)
from .device_class_profiles import build_empty_device_payload
from .devices import patch_record_appearance, validate_appearance
from .proxy_catalog import LIST_READ_CEILING_S
from .protocol_const import (
    BUTTONNAME_BY_CODE,
    ButtonName,
    FAMILY_ACTIVITY_SORT,
    FAMILY_DEVICE_SORT,
    FAMILY_FAV_DELETE,
    FAMILY_FAV_ORDER_REQ,
    OP_ACTIVITY_ASSIGN_FINALIZE,
    OP_ACTIVITY_CONFIRM,
    OP_ACTIVITY_DEVICE_CONFIRM,
    OP_REQ_MACRO_LABELS,
    is_hub_owned_device,
)

if TYPE_CHECKING:
    from .proxy_host import _ProxyHost

log = logging.getLogger("x1proxy")

# The 0x0210 key delete acks after a hub-side consistency sweep whose latency
# grows with the catalog. 12 s was too short on an X1 with 11 devices (live
# 2026-09-21: the hub applied the delete, the ack came late, and the order
# rewrite that follows never ran, leaving the favorite's slot in the 0x61
# table). Same window as the sync engine's key delete.
_FAV_DELETE_ACK_TIMEOUT = 30.0
_ACTIVITY_ASSIGN_TIMEOUT = 30.0


# Position of the tail token block inside a CATALOG_ROW_ACTIVITY payload.
# See the activity-row schema comment in ``opcode_handlers`` for details.
_ACTIVITY_ROW_TAIL_OFFSET_IN_PAYLOAD = 152
_ACTIVITY_ROW_TAIL_LEN = 60

# The activity name field starts at a fixed offset inside the row payload on
# every model. X1 stores it as a 60-byte ASCII field; X1S/X2 store it UTF-16BE
# in the zero-padded region that runs up to the tail token block at offset 152
# (confirmed by dumping live activity rows on both hubs).
_ACTIVITY_ROW_NAME_OFFSET = 32
_ACTIVITY_ROW_NAME_ASCII_LEN = 60


# The highest command id the X1S accepts as a favorite: 199 is taken, 200
# and above get STATUS_ACK 0x09 (bench_285, 2026-09-30). The X2 shares the
# wide layout; the X1 path writes a fixed code and was not probed.
MAX_FAVORITE_COMMAND_ID = 0xC7


class ActivityOpsMixin(_ProxyHost if TYPE_CHECKING else object):
    """Mixin providing activity-edit orchestration."""

    def _wait_for_activity_map_burst(self, act_id: int, *, timeout: float = 5.0) -> bool:
        deadline = time.monotonic() + timeout
        act_lo = act_id & 0xFF
        while time.monotonic() < deadline:
            if act_lo in self._activity_map_complete:
                return True
            if act_lo not in self._pending_activity_map_requests:
                # The read ended. A completed map is marked complete before
                # its pending flag drops, so the last row can land between
                # the two checks above: look once more before giving up.
                if act_lo in self._activity_map_complete:
                    return True
                self._log.warning("[ACTMAP] activity map read ended incomplete act=0x%02X", act_lo)
                return False
            time.sleep(0.05)
        self._log.warning("[ACTMAP] timeout waiting for activity map burst act=0x%02X", act_lo)
        return False

    def _activities_requiring_confirmation(self) -> list[int]:
        targets: list[int] = []
        for act_lo, details in sorted(self.state.entities("activity").items()):
            if not isinstance(details, dict):
                continue
            if bool(details.get("needs_confirm", False)):
                targets.append(act_lo & 0xFF)
        return targets

    def _clear_x1s_confirm_flag(self, payload: bytes) -> bytes:
        """Return ``payload`` with the activity-row needs-confirm flag cleared.

        The flag lives at the value byte of the final ``fc XX fc YY`` sub-token
        pair inside the row's tail token block (see the activity-row schema
        comment in ``opcode_handlers``). Setting it to ``0x00`` tells the hub
        the user has acknowledged the impact of a device delete.
        """

        mutable = bytearray(payload)
        tail_start = _ACTIVITY_ROW_TAIL_OFFSET_IN_PAYLOAD
        tail_end = min(len(mutable), tail_start + _ACTIVITY_ROW_TAIL_LEN)
        if tail_end - tail_start < 4:
            return bytes(mutable)

        marker_indexes = [
            idx
            for idx in range(tail_start, tail_end - 3)
            if mutable[idx] == 0xFC and mutable[idx + 2] == 0xFC
        ]
        if marker_indexes:
            mutable[marker_indexes[-1] + 3] = 0x00
        return bytes(mutable)

    def _build_activity_confirm_payload(
        self,
        activity_id: int,
        *,
        name: str | None = None,
        icon: int | None = None,
        color_id: int | None = None,
    ) -> bytes | None:
        """Build the full activity-row write used by the confirm/finalize
        opcodes. When ``name`` is given the row is rewritten with that name in
        place (an in-place activity rename), otherwise the row's current name
        is preserved; ``icon`` and ``color_id`` likewise (the X1 row has no
        color byte)."""

        act_lo = activity_id & 0xFF
        activity = self.state.entities("activity").get(act_lo)
        if not isinstance(activity, dict):
            return None

        if self.hub_version in (HUB_VERSION_X1S, HUB_VERSION_X2):
            row_payload = self._activity_row_payloads.get(act_lo)
            if not isinstance(row_payload, (bytes, bytearray)) or len(row_payload) < 120:
                # The row is rewritten from the hub's own copy; the X1 layout
                # below would go out under a wide opcode whose length it
                # does not match. Fail the step instead.
                self._log.warning(
                    "%s no cached activity row for act=0x%02X; cannot rewrite it",
                    LogTag.ACTIVITY,
                    act_lo,
                )
                return None
            row = bytearray(row_payload)
            if name is not None:
                # Overwrite the UTF-16BE name field, zero-padded up to the
                # tail token block, preserving every other byte of the row.
                start = _ACTIVITY_ROW_NAME_OFFSET
                end = min(len(row), _ACTIVITY_ROW_TAIL_OFFSET_IN_PAYLOAD)
                row[start:end] = encode_label_slot(name, end - start, "utf-16-be")
            # The record body starts after the row's 3-byte prefix.
            row[3:] = patch_record_appearance(
                bytes(row[3:]), hub_version=self.hub_version, icon=icon, color_id=color_id
            )
            return self._clear_x1s_confirm_flag(bytes(row))

        row_name = str(activity.get("name", "")) if name is None else str(name)
        encoded_name = row_name.encode("ascii", errors="ignore")[
            :_ACTIVITY_ROW_NAME_ASCII_LEN
        ].ljust(_ACTIVITY_ROW_NAME_ASCII_LEN, b"\x00")
        active_flag = 0x01 if bool(activity.get("active", False)) else 0x02
        # Byte 8 is the record's icon (body[5]); keep the one the hub has,
        # or a rename resets the activity to the TV icon.
        if icon is None:
            raw_body = activity.get("raw_body")
            icon = (
                raw_body[5]
                if isinstance(raw_body, (bytes, bytearray)) and len(raw_body) > 5
                else 0x01
            )

        return (
            bytes([
                0x01,
                0x00,
                0x01,
                0x01,
                0x00,
                0x01,
                0x00,
                act_lo,
                icon & 0xFF,
                active_flag,
            ])
            + (b"\x00" * 22)
            + encoded_name
            + bytes([0xFC, 0x00, 0xFC, 0x00])
            + (b"\x00" * 27)
        )

    def delete_device(self, device_id: int) -> dict[str, Any] | None:
        if not self.can_issue_commands():
            self._log.info("[DELETE] delete_device ignored: proxy client is connected")
            return None

        dev_lo = device_id & 0xFF
        if is_hub_owned_device(self.state.devices.get(dev_lo)):
            # The hub creates and removes its own device (the X2's Matter
            # device) itself; a delete from here is never sent.
            self._log.warning("[DELETE] dev=0x%02X belongs to the hub; not deleting it", dev_lo)
            return None
        self.reset_ack_queues()

        # Snapshot which activities the cache shows referencing the device
        # BEFORE the delete: the hub cascades the removal into every
        # referencing activity server-side but only flags a subset
        # needs_confirm, so this scan (not the flag alone) scopes the
        # cache invalidation below.
        referencing = set(self.activities_referencing_device(dev_lo))

        _step = self._send_step(
            step_name=f"delete-device[dev=0x{dev_lo:02X}]",
            family=0x09,
            payload=bytes([dev_lo]),
            ack_opcode=0x0103,
            timeout=120.0,
        )
        if not _step.ok:
            return None

        # The hub has deleted the device. From here on nothing may report
        # the delete as failed: a caller would "roll back" a delete that
        # happened (or keep listing a device that is gone). An incomplete
        # follow-up is reported alongside the success instead.
        confirmed_activities: list[int] = []
        unconfirmed_activities: list[int] = []
        refreshed = self._request_activities_and_wait()
        if not refreshed:
            self._log.warning(
                "[DELETE] activities could not be re-read after deleting dev=0x%02X; "
                "impacted activities are not confirmed",
                dev_lo,
            )
        for act_lo in self._activities_requiring_confirmation() if refreshed else ():
            confirm_payload = self._build_activity_confirm_payload(act_lo)
            if confirm_payload is None:
                self._log.warning("[DELETE] missing cached activity row for confirm act=0x%02X", act_lo)
                unconfirmed_activities.append(act_lo)
                continue

            confirm_opcode = (
                OP_ACTIVITY_ASSIGN_FINALIZE
                if self.hub_version in (HUB_VERSION_X1S, HUB_VERSION_X2)
                else OP_ACTIVITY_CONFIRM
            )
            self._log.info("[DELETE] confirming updated activity act=0x%02X", act_lo)
            outcome = self._status_exchange("delete_confirm", confirm_opcode, confirm_payload)
            if outcome is not AckOutcome.acked:
                self._log.warning("[DELETE] activity confirm %s act=0x%02X", outcome.value, act_lo)
                unconfirmed_activities.append(act_lo)
                continue

            activity = self.state.entities("activity").get(act_lo)
            if isinstance(activity, dict):
                activity["needs_confirm"] = False
            self.clear_entity_cache(act_lo, clear_buttons=True, clear_favorites=True, clear_macros=True)
            confirmed_activities.append(act_lo)

        # Activities the hub rewrote without flagging needs_confirm still
        # hold the deleted device in their cached power macros, favorites,
        # and bindings. Drop those views so the stale references can't
        # survive into exports or the persisted cache; the caller re-warms
        # them from the hub's already-cascaded truth.
        stale_referencing = (referencing | set(unconfirmed_activities)) - set(confirmed_activities)
        for act_lo in sorted(stale_referencing):
            self.clear_entity_cache(
                act_lo, clear_buttons=True, clear_favorites=True, clear_macros=True
            )

        self.state.devices.pop(dev_lo, None)
        self.state.buttons.pop(dev_lo, None)
        self.state.ip_devices.pop(dev_lo, None)
        self.state.ip_buttons.pop(dev_lo, None)
        self.state.device_input_records.pop(dev_lo, None)
        self._forget_detail("device", dev_lo)
        self.forget_idle_behavior(dev_lo)
        # Full clear: the bare form leaves the device's macro records,
        # button details, and command metadata orphaned under a dead id —
        # nothing ever overwrites entries keyed by an id that no longer
        # exists, so they would persist to disk indefinitely.
        self.clear_entity_cache(
            dev_lo, clear_buttons=True, clear_favorites=True, clear_macros=True
        )

        # Re-warm list for the caller: referencing activities that still
        # exist after the delete (the hub's sweep purges activities left
        # with zero members; their cleared cache entries simply stay gone).
        impacted = sorted(
            act_lo
            for act_lo in (set(confirmed_activities) | stale_referencing)
            if act_lo in self.state.activities
        )
        return {
            "device_id": dev_lo,
            "confirmed_activities": confirmed_activities,
            "impacted_activities": impacted,
            "status": "success",
            # The hub deleted the device either way; these name what is
            # left for the vendor app to confirm.
            "confirm_incomplete": not refreshed or bool(unconfirmed_activities),
            "unconfirmed_activities": unconfirmed_activities,
        }

    def _request_catalog_and_wait(self, kind: str, *, timeout: float) -> bool:
        """Ask for a fresh devices or activities list and wait until it is
        committed. The kind's commit serial is the signal: a burst of
        another kind (a queued keymap read starting right after), an
        incomplete burst that never commits (L-P5), or one that starts and
        ends between two polls cannot fool it. The wait ends with the read
        (see wait_for_list_commit); ``timeout`` is its ceiling."""

        serial_attr = "_devices_commit_serial" if kind == "devices" else "_activities_commit_serial"
        before = getattr(self, serial_attr)
        request = self.request_devices if kind == "devices" else self.request_activities
        if not request():
            return False
        return self.wait_for_list_commit(kind, before, timeout=timeout)

    def _request_activities_and_wait(self, *, timeout: float = LIST_READ_CEILING_S) -> bool:
        """Kick an activities refresh and block until it is committed."""

        return self._request_catalog_and_wait("activities", timeout=timeout)

    def _build_entity_sort_payload(self, rows: list[tuple[int, int]]) -> bytes:
        """Build a display-order write payload (families 0x51 / 0x11).

        ``rows`` is ``(row_marker, entity_id)`` in display order; positions
        are the 1-based row index. Canonical paged-write shape (single
        page): 3-byte outer wrapper ``[01, page_be=1]``, body header
        ``[01, total_pages_be=1]``, one ``(marker, entity_id,
        sort_position)`` row per entity, and the trailing body checksum.
        Activities use marker ``0x00``; devices lead with the record kind
        byte (record body[3]). Byte-verified against an app capture on X1S
        (opcode ``0x1051``, bench 2026-07-14):

            01 00 01 | 01 00 01 | 00 67 01 00 66 02 00 65 03 | 3a
        """

        body = bytearray(3 + 3 * len(rows) + 1)
        body[0:3] = bytes([0x01, 0x00, 0x01])
        for slot_index, (marker, ent_lo) in enumerate(rows):
            offset = 3 + slot_index * 3
            body[offset] = marker & 0xFF
            body[offset + 1] = ent_lo & 0xFF
            body[offset + 2] = (slot_index + 1) & 0xFF
        body[-1] = sum(body[:-1]) & 0xFF
        return bytes([0x01, 0x00, 0x01]) + bytes(body)

    def reorder_activities(self, ordered_ids: list[int], *, remote_sync: bool = True) -> dict[str, Any] | None:
        """Write *ordered_ids* as the hub's stored activity display order
        (first element = sort position 1). ``remote_sync=False`` leaves the
        remote-sync trigger to a caller that sends its own after more writes.

        Uses the app's own SET_ACTIVITY_ORDER write (family ``0x51``): a
        single frame carrying the full new order, acked via STATUS_ACK,
        followed by REMOTE_SYNC — captured live from the official app on
        X1S (2026-07-14). ``ordered_ids`` must cover every activity
        currently known to the catalog, matching what the app sends. A
        trailing catalog refresh re-reads the rows so cached state (and the
        persistent cache export) reflects the hub's stored order.
        """

        if not self.can_issue_commands():
            self._log.info("[ACT_REORDER] ignored: proxy client is connected")
            return None

        # W2 precondition: the order must be exhaustive over the hub's
        # activities, which only a committed catalog read proves.
        if not self._activities_catalog_ready and not self._request_activities_and_wait():
            self._log.warning("[ACT_REORDER] activity catalog unavailable; not writing")
            return None

        known = {
            act_id & 0xFF
            for act_id, details in self.state.entities("activity").items()
            if isinstance(details, dict)
        }
        ordered: list[int] = []
        for raw_id in ordered_ids:
            act_lo = int(raw_id) & 0xFF
            if act_lo not in known:
                self._log.warning("[ACT_REORDER] unknown activity id=0x%02X", act_lo)
                return None
            if act_lo not in ordered:
                ordered.append(act_lo)
        missing = known - set(ordered)
        if missing:
            self._log.warning(
                "[ACT_REORDER] ordered_ids is missing activities: %s",
                ", ".join(f"0x{m:02X}" for m in sorted(missing)),
            )
            return None
        if not ordered:
            self._log.warning("[ACT_REORDER] no activities to reorder")
            return None

        self.reset_ack_queues()

        _step = self._send_step(
            step_name=f"activity-sort[{','.join(f'0x{a:02X}' for a in ordered)}]",
            family=FAMILY_ACTIVITY_SORT,
            payload=self._build_entity_sort_payload([(0x00, act_lo) for act_lo in ordered]),
            ack_opcode=0x0103,
            ack_first_byte=0x00,
        )
        if not _step.ok:
            self._log.warning("[ACT_REORDER] hub did not accept the new order")
            return None

        # The order trigger (the order-only sync on the X2, the full one on
        # the X1S, nothing on the X1: see _send_remote_sync_step).
        if remote_sync and not self._send_remote_sync_step(
            "activity-sort-remote-sync", ack_first_byte=0x00, purpose="order"
        ):
            self._log.warning("[ACT_REORDER] REMOTE_SYNC after reorder was not acked")

        if not self._request_activities_and_wait():
            self._log.warning("[ACT_REORDER] catalog refresh after reorder did not finish")

        return {"status": "success", "ordered_ids": list(ordered)}

    def _device_sort_markers(self) -> dict[int, int] | None:
        """``{device_id: record kind byte}`` for the sort write, or None when
        the catalog was never read or any device lacks its raw record."""

        if not self._devices_catalog_ready:
            return None
        known: dict[int, int] = {}
        for dev_id, details in self.state.entities("device").items():
            if not isinstance(details, dict):
                continue
            if is_hub_owned_device(details):
                # The X2's Matter device sits outside the hub's device
                # list, so it has no place in the stored order.
                continue
            raw_body = details.get("raw_body")
            if not isinstance(raw_body, (bytes, bytearray)) or len(raw_body) <= 3:
                return None
            known[int(dev_id) & 0xFF] = int(raw_body[3])
        return known

    def _request_devices_and_wait(self, *, timeout: float = LIST_READ_CEILING_S) -> bool:
        """Kick a devices refresh and block until it is committed."""

        return self._request_catalog_and_wait("devices", timeout=timeout)

    def _binding_button_code(self, dev_lo: int, cmd_lo: int) -> int:
        """The 48-bit code a binding row carries for ``dev_lo``'s command.

        The synthetic ``0x4E20 + cmd`` code is bench-proven for ordinary
        devices. The X2's own Matter device gets its command's real code
        from the cached command list (Button N carries N), as the vendor
        app writes it: nothing shows the hub ignoring it for a Matter press.
        """

        if not cmd_lo:
            return 0
        if is_hub_owned_device(self.state.entities("device").get(dev_lo)):
            meta = (getattr(self.state, "command_metadata", None) or {}).get(dev_lo, {}).get(cmd_lo) or {}
            code = meta.get("button_code")
            if isinstance(code, int) and code > 0:
                return code
        return synthesize_command_code(cmd_lo)

    def reorder_devices(self, ordered_ids: list[int], *, remote_sync: bool = True) -> dict[str, Any] | None:
        """Write *ordered_ids* as the hub's stored device display order
        (first element = sort position 1). ``remote_sync=False`` as for
        :meth:`reorder_activities`.

        Device analog of :meth:`reorder_activities`: a single family-``0x11``
        frame carrying the full new order, acked via STATUS_ACK, followed by
        REMOTE_SYNC. Rows lead with each device record's kind byte (record
        body[3]) where the activity write sends ``0x00``. ``ordered_ids``
        must cover every device currently known to the catalog. A trailing
        catalog refresh re-reads the rows so cached state (and the
        persistent cache export) reflects the hub's stored order.
        """

        if not self.can_issue_commands():
            self._log.info("[DEV_REORDER] ignored: proxy client is connected")
            return None

        # W2 precondition: every row carries the device record's kind byte
        # (record body[3]). A device known only from an in-place patch (a
        # fresh create) has no record yet, and a catalog never read has no
        # devices at all; either way read the catalog before writing,
        # and never write a guessed marker.
        known = self._device_sort_markers()
        if known is None:
            if not self._request_devices_and_wait():
                self._log.warning("[DEV_REORDER] device catalog unavailable; not writing")
                return None
            known = self._device_sort_markers()
            if known is None:
                self._log.warning("[DEV_REORDER] a device has no cached record; not writing")
                return None
        ordered: list[int] = []
        for raw_id in ordered_ids:
            dev_lo = int(raw_id) & 0xFF
            if dev_lo not in known:
                if is_hub_owned_device(self.state.entities("device").get(dev_lo)):
                    continue  # listed by a UI that shows it; never written
                self._log.warning("[DEV_REORDER] unknown device id=0x%02X", dev_lo)
                return None
            if dev_lo not in ordered:
                ordered.append(dev_lo)
        missing = set(known) - set(ordered)
        if missing:
            self._log.warning(
                "[DEV_REORDER] ordered_ids is missing devices: %s",
                ", ".join(f"0x{m:02X}" for m in sorted(missing)),
            )
            return None
        if not ordered:
            self._log.warning("[DEV_REORDER] no devices to reorder")
            return None

        self.reset_ack_queues()

        _step = self._send_step(
            step_name=f"device-sort[{','.join(f'0x{d:02X}' for d in ordered)}]",
            family=FAMILY_DEVICE_SORT,
            payload=self._build_entity_sort_payload([(known[dev_lo], dev_lo) for dev_lo in ordered]),
            ack_opcode=0x0103,
            ack_first_byte=0x00,
        )
        if not _step.ok:
            self._log.warning("[DEV_REORDER] hub did not accept the new order")
            return None

        if remote_sync and not self._send_remote_sync_step(
            "device-sort-remote-sync", ack_first_byte=0x00, purpose="order"
        ):
            self._log.warning("[DEV_REORDER] REMOTE_SYNC after reorder was not acked")

        if not self._request_devices_and_wait():
            self._log.warning("[DEV_REORDER] catalog refresh after reorder did not finish")

        return {"status": "success", "ordered_ids": list(ordered)}

    def _settle_order(self, kind: str, last_ids: Sequence[int]) -> str:
        """Put freshly created devices or activities (*kind*) at the end of
        the hub's display order, every other entity keeping its place.

        What a create does to the order differs per hub (bench_332,
        2026-10-14): the X1 appends whatever sort byte the create carried;
        the X1S keeps that byte verbatim, so an empty device sits at 0 and a
        restored one can tie with an existing one, while it appends a new
        activity. An X1S delete then lowers every sort above the deleted
        one's, so one unpositioned device shifts the whole list when it
        goes. The app follows its creates with the order; so does this.

        Reads the catalog back and writes the order once, only when the
        stored positions are not already ``1..N`` in that order (which also
        renumbers ties and zeros an older create left). The write sends no
        remote-sync trigger: the create it follows owns that. Returns
        ``"kept"``, ``"written"`` or ``"failed"`` (the entities exist; only
        their order is off, so callers only warn).
        """

        if kind == "devices":
            refreshed = self._request_devices_and_wait()
            entities = self.state.entities("device")
        else:
            refreshed = self._request_activities_and_wait()
            entities = self.state.entities("activity")
        if not refreshed:
            self._log.warning("[ORDER] %s catalog not read back; display order not checked", kind)
            return "failed"
        live: dict[int, int] = {}
        for entity_id, row in entities.items():
            if not isinstance(row, dict):
                continue
            raw_body = row.get("raw_body")
            sort = int(raw_body[6]) & 0xFF if isinstance(raw_body, (bytes, bytearray)) and len(raw_body) > 6 else 0
            live[int(entity_id) & 0xFF] = sort
        last = [int(i) & 0xFF for i in last_ids if int(i) & 0xFF in live]
        others = sorted(
            (entity_id for entity_id in live if entity_id not in last),
            key=lambda entity_id: (0, live[entity_id], entity_id) if live[entity_id] else (1, 0, entity_id),
        )
        desired = [*others, *dict.fromkeys(last)]
        if [live[entity_id] for entity_id in desired] == list(range(1, len(desired) + 1)):
            return "kept"
        reorder = self.reorder_devices if kind == "devices" else self.reorder_activities
        if not reorder(desired, remote_sync=False):
            self._log.warning("[ORDER] %s display order could not be written: %s", kind, desired)
            return "failed"
        self._log.info("[ORDER] %s display order settled: %s", kind, desired)
        return "written"

    def create_activity(
        self,
        name: str,
        *,
        icon: int | None = None,
        color_id: int | None = None,
    ) -> dict[str, Any] | None:
        """Create a fresh, empty activity named *name* on the hub.

        Thin wrapper over :meth:`restore_activity` with a synthetic minimal
        ``activity_backup`` payload: the record write (family ``0x37``) plus
        the terminal remote-sync, no bindings / macros / favorites. The
        record fields mirror a blank activity row (icon ``1`` unless
        ``icon`` is given, ``color_id`` on an X2, every other knob zeroed).
        Returns ``{"status": "success", "activity_id": <id>}`` with the
        hub-assigned id, or ``None`` on refusal / failure.
        """

        clean_name = str(name or "").strip()
        if not clean_name:
            self._log.warning("[ACT_CREATE] refused: empty activity name")
            return None
        try:
            validate_appearance(self.hub_version, icon=icon, color_id=color_id)
        except ValueError as err:
            self._log.warning("[ACT_CREATE] refused: %s", err)
            return None
        if not self.can_issue_commands():
            self._log.info("[ACT_CREATE] ignored: proxy client is connected")
            return None

        payload = {
            "kind": "activity_backup",
            "schema_version": ACTIVITY_BACKUP_SCHEMA_VERSION,
            "device": {
                "entity_type": "activity",
                "device_id": 0,
                "name": clean_name,
                "brand": "",
                "icon": 1 if icon is None else icon,
                "color_id": color_id or 0,
                "sort": 0,
                "code_type": 0,
                "device_type": 0,
                "hide": 0,
                "input_flag": 0,
                "channel": 0,
                "power_state": 0,
                "poll_time": -1,
                "input_mode": 0,
                "power_mode": 0,
                "power_style": 0,
                "share_mode": 0,
            },
            "button_bindings": [],
            "macros": [],
            "favorite_slots": [],
        }
        result = self.restore_activity(payload, device_id_map={}, send_remote_sync=False)
        if not isinstance(result, dict) or result.get("status") != "success":
            return None
        activity_id = int(result.get("activity_id") or 0) & 0xFF

        # The new activity last (the hubs append it themselves; the read-back
        # this does is the catalog refresh), then the remote sync that lists
        # it: the order-only sync on the X2, the full one on the X1/X1S.
        self._settle_order("activities", [activity_id])
        if not self.sync_remotes_after_write(created=(activity_id,), origin="activity-create"):
            self._log.warning("[ACT_CREATE] REMOTE_SYNC after create was not acked")

        return {
            "status": "success",
            "activity_id": activity_id,
        }

    def create_device(
        self,
        name: str,
        *,
        device_class: str,
        icon: int | None = None,
        color_id: int | None = None,
    ) -> dict[str, Any] | None:
        """Create an EMPTY device of ``device_class`` named *name* on the hub.

        ``icon`` / ``color_id`` (X2) replace the class defaults (icon ``1``,
        no color) in the head record.

        Thin wrapper over :meth:`restore_device` with a synthetic
        ``device_backup`` payload from :mod:`device_class_profiles` (head
        record only, no commands / bindings / macros). The device-create
        pipelines end without a terminal remote sync or a catalog
        refresh (the bundle restore batches its own), so both happen here
        after a successful create, with the device put last in the display
        order: the remote learns the new device and the hub-side device
        catalog knows the id before the frontend refreshes it. Returns ``{"status": "success", "device_id": <id>}``
        with the hub-assigned id, or ``None`` on refusal / failure.
        """

        clean_name = str(name or "").strip()
        if not clean_name:
            self._log.warning("[DEV_CREATE] refused: empty device name")
            return None
        if not self.can_issue_commands():
            self._log.info("[DEV_CREATE] ignored: proxy client is connected")
            return None

        try:
            validate_appearance(self.hub_version, icon=icon, color_id=color_id)
            payload = build_empty_device_payload(
                clean_name, device_class, hub_version=self.hub_version
            )
        except ValueError as err:
            self._log.warning("[DEV_CREATE] refused: %s", err)
            return None
        if icon is not None:
            payload["device"]["icon"] = icon
        if color_id is not None:
            payload["device"]["color_id"] = color_id

        result = self.restore_device(payload)
        if not isinstance(result, dict) or result.get("status") != "success":
            return None
        device_id = int(result.get("device_id") or 0) & 0xFF
        if not device_id:
            self._log.warning("[DEV_CREATE] hub did not report the assigned device id")
            return None

        # The new device last (the X1S keeps it at sort 0 otherwise; the
        # read-back this does is the catalog refresh), then the remote sync.
        self._settle_order("devices", [device_id])
        # The empty payload has no idle behavior and the create never reads
        # it, so the cache would lack it until the next device read. One
        # request; it records "absent" when the hub has none.
        try:
            self.fetch_idle_behavior(device_id, timeout=2.0)
        except Exception:  # noqa: BLE001 - the device exists either way
            self._log.debug("[DEV_CREATE] idle behavior read failed", exc_info=True)
        if not self.sync_remotes_after_write(created=(device_id,), origin="device-create"):
            self._log.warning("[DEV_CREATE] REMOTE_SYNC after create was not acked")

        self._log.info(
            "[DEV_CREATE] created %s device %r as dev=0x%02X",
            device_class,
            clean_name,
            device_id,
        )
        return {"status": "success", "device_id": device_id}

    def add_device_to_activity(
        self,
        activity_id: int,
        device_id: int,
        *,
        input_cmd_id: int | None = None,
    ) -> dict[str, Any] | None:
        """Add ``device_id`` to ``activity_id`` and replay POWER_ON/OFF macro updates."""

        timeout = _ACTIVITY_ASSIGN_TIMEOUT
        if not self.can_issue_commands():
            self._log.info("[ACTIVITY_ASSIGN] add_device_to_activity ignored: proxy client is connected")
            return None

        act_lo = activity_id & 0xFF
        dev_lo = device_id & 0xFF

        self._log.info("[ACTIVITY_ASSIGN] start act=0x%02X (%d) add dev=0x%02X (%d)", act_lo, act_lo, dev_lo, dev_lo)

        self._activity_map_complete.discard(act_lo)
        # Refresh mapping-derived members/slots to avoid carrying stale entries
        # from prior bursts into a new assignment transaction.
        self.state.activity_members.pop(act_lo, None)
        self.state.activity_command_refs.pop(act_lo, None)
        self.state.activity_favorite_slots.pop(act_lo, None)
        self.state.activity_favorite_labels.pop(act_lo, None)
        self._clear_favorite_label_requests_for_activity(act_lo)

        if not self.request_activity_mapping(act_lo):
            self._log.warning("[ACTIVITY_ASSIGN] failed to request activity map for act=0x%02X", act_lo)
            return None
        if not self._wait_for_activity_map_burst(act_lo, timeout=timeout):
            return None

        current_members = self.state.get_activity_members(act_lo)
        if not current_members:
            # Fallback for older cached data paths where only favorites were parsed.
            current_members = sorted(
                {
                    int(slot.get("device_id", 0)) & 0xFF
                    for slot in self.state.get_activity_favorite_slots(act_lo)
                    if int(slot.get("device_id", 0)) & 0xFF
                }
            )
        if not current_members:
            self._log.warning("[ACTIVITY_ASSIGN] no existing members discovered for act=0x%02X", act_lo)

        ordered_members: list[int] = []
        for member in current_members + [dev_lo]:
            if member not in ordered_members:
                ordered_members.append(member)

        self._log.info("[ACTIVITY_ASSIGN] members before=%s target=%s", current_members, ordered_members)

        self.reset_ack_queues()

        for member in ordered_members:
            # Always send 0x00: the hub interprets this second byte as the
            # device's current power state (0x01 = on, 0x00 = off). The earlier
            # pattern of 0x01 for the first two rows was copied from a capture
            # where those devices happened to be on, causing the hub to mark them
            # as powered-on after every device-to-activity operation. Displacement
            # prevention comes from replaying the full ordered member list, not
            # from this flag value.
            include_flag = 0x00
            payload = bytes([member & 0xFF, include_flag])
            self._log.info(
                "[ACTIVITY_ASSIGN] confirm member dev=0x%02X include=0x%02X",
                member & 0xFF,
                include_flag,
            )
            outcome = self._status_exchange(
                "assign_confirm", OP_ACTIVITY_DEVICE_CONFIRM, payload, timeout=timeout
            )
            if outcome is not AckOutcome.acked:
                self._log.warning(
                    "[ACTIVITY_ASSIGN] 0x024F %s dev=0x%02X include=0x%02X",
                    outcome.value,
                    member & 0xFF,
                    include_flag,
                )
                return None

        input_index = 0
        if input_cmd_id is not None:
            resolved = self.query_device_input_index(dev_lo, input_cmd_id & 0xFF)
            if resolved is not None:
                input_index = resolved
            else:
                self._log.warning(
                    "[ACTIVITY_ASSIGN] input_cmd_id=0x%02X not found for dev=0x%02X; proceeding without input",
                    input_cmd_id & 0xFF,
                    dev_lo,
                )

        macro_updates: list[int] = []
        for macro_button in (ButtonName.POWER_ON, ButtonName.POWER_OFF):
            macro_name = BUTTONNAME_BY_CODE.get(macro_button, f"0x{macro_button:02X}")
            self._log.info("[ACTIVITY_ASSIGN] fetch macro act=0x%02X button=%s", act_lo, macro_name)
            with self.exchange("assign_macro_fetch"):
                fetch_ts = time.monotonic()
                self._macro_assembler.reset(act_lo)
                self._send_cmd_frame(OP_REQ_MACRO_LABELS, bytes([act_lo, macro_button]))

                # A freshly created activity has no power macros yet: the hub
                # answers the fetch with a bare STATUS_ACK 0x07 ("table empty")
                # and never sends a macro burst. Poll for both outcomes and fall
                # back to an empty source record so the save below builds the
                # power macro from scratch.
                source_record: MacroRecord | None = None
                deadline = time.monotonic() + timeout
                while source_record is None:
                    remaining = deadline - time.monotonic()
                    if remaining <= 0:
                        break
                    source_record = self.wait_for_macro_record(
                        act_lo, macro_button, timeout=min(remaining, 0.25)
                    )
                    if source_record is not None:
                        break
                    empty_ack = self._wait_for_ack_any_impl(
                        [(0x0103, 0x07)],
                        timeout=0.05,
                        not_before=fetch_ts,
                        log_timeout=False,
                    )
                    if empty_ack is not None:
                        self._log.info(
                            "[ACTIVITY_ASSIGN] no existing macro act=0x%02X button=0x%02X; building from scratch",
                            act_lo,
                            macro_button,
                        )
                        source_record = MacroRecord(
                            activity_id=act_lo,
                            key_id=macro_button,
                            label="",
                            key_sequence=(),
                        )
                        break
            if source_record is None:
                self._log.warning(
                    "[ACTIVITY_ASSIGN] missing macro record act=0x%02X button=0x%02X",
                    act_lo,
                    macro_button,
                )
                return None

            updated_payload = self._build_macro_save_payload(
                source_record,
                device_id=dev_lo,
                button_id=macro_button,
                allowed_device_ids=set(ordered_members),
                input_index=input_index,
            )

            row_count = updated_payload[8] if len(updated_payload) >= 9 else 0
            page_payloads = self._build_paged_macro_save_payloads(updated_payload)
            self._log.info(
                "[ACTIVITY_ASSIGN] save macro act=0x%02X button=0x%02X payload=%dB rows=%d pages=%d",
                act_lo,
                macro_button,
                len(updated_payload),
                row_count,
                len(page_payloads),
            )
            if self.diag_dump:
                self._log.info("[ACTIVITY_ASSIGN] save macro payload (%dB)", len(updated_payload))

            macro_ack = self._send_paged_macro_save(
                payload=updated_payload,
                macro_button=macro_button,
                ack_timeout=timeout,
            )

            if macro_ack is None:
                return None

            ack_opcode, ack_payload = macro_ack
            if ack_opcode == 0x0112 and ack_payload and ack_payload[0] != (macro_button & 0xFF):
                self._log.info(
                    "[ACTIVITY_ASSIGN] macro save ack fallback act=0x%02X button=0x%02X ack=0x%02X",
                    act_lo,
                    macro_button,
                    ack_payload[0],
                )
            macro_updates.append(macro_button)

        self.clear_entity_cache(
            act_lo,
            clear_buttons=False,
            clear_favorites=False,
            clear_macros=True,
        )

        self._log.info("[ACTIVITY_ASSIGN] completed act=0x%02X add dev=0x%02X with macro updates", act_lo, dev_lo)
        return {
            "activity_id": act_lo,
            "device_id": dev_lo,
            "members_before": current_members,
            "members_confirmed": ordered_members,
            "macros_updated": macro_updates,
            "status": "success",
        }

    def _build_favorite_map_payload(
        self,
        *,
        activity_id: int,
        device_id: int,
        command_id: int,
        slot_id: int,
    ) -> bytes:
        payload = bytearray(
            [
                0x01,
                0x00,
                0x01,
                0x01,
                0x00,
                0x01,
                activity_id & 0xFF,
                slot_id & 0xFF,
                device_id & 0xFF,
                0x00,
                0x00,
                0x00,
                0x00,
            ]
        )
        cmd_lo = command_id & 0xFF
        if self.hub_version in (HUB_VERSION_X1S, HUB_VERSION_X2):
            if cmd_lo > MAX_FAVORITE_COMMAND_ID:
                # The hub refuses the map for these (STATUS_ACK 0x09); say
                # so before any write instead of reporting a rejection.
                raise ValueError(
                    f"command id {cmd_lo} cannot be a favorite: the hub accepts "
                    f"favorites for command ids up to {MAX_FAVORITE_COMMAND_ID}"
                )
            payload.extend([0x4E, 0x20 + cmd_lo])
        else:
            payload.extend((0x4E24).to_bytes(2, "big"))
        payload.extend(
            [
                cmd_lo,
                0x00,
                0x00,
                0x00,
                0x00,
                0x00,
                0x00,
                0x00,
                0x00,
            ]
        )
        payload.append((sum(payload) - 2) & 0xFF)
        return bytes(payload)

    def _build_favorites_reorder_payload(
        self,
        act_lo: int,
        ordered_fav_ids: list[int],
    ) -> bytes:
        """Build the family-0x61 SET_FAVORITES_ORDER payload.

        Frame structure (app→hub):
            [01 00 01 01 00 01] [act_lo] [fav_id slot] × N [token]

        The token is ``(sum(payload_so_far) - 2) & 0xFF``.

        Verified against 5 captured reorder frames (N=5..9).
        """
        act_lo = act_lo & 0xFF
        payload = bytearray([0x01, 0x00, 0x01, 0x01, 0x00, 0x01, act_lo])
        for slot_index, fav_id in enumerate(ordered_fav_ids, start=1):
            payload.append(fav_id & 0xFF)
            payload.append(slot_index & 0xFF)
        payload.append((sum(payload) - 2) & 0xFF)
        return bytes(payload)

    def request_favorites_order(self, activity_id: int) -> list[tuple[int, int]] | None:
        """Request the current favorites ordering from the hub for *activity_id*.

        Sends OP_FAV_ORDER_REQ (opcode 0x0162) and blocks until the hub replies
        with a family-0x63 response (parsed by FavoritesOrderHandler).

        Returns a list of ``(fav_id, slot)`` tuples sorted by slot (ascending),
        or ``None`` on timeout.
        """
        act_lo = activity_id & 0xFF
        # The hub silently drops a request that arrives while it is streaming
        # a read burst (e.g. the macro-labels fetch that precedes this call in
        # the post-sync cache refresh); the exchange scope quiesces first.
        # reset_ack_queues runs inside the scope: clearing before the quiesce
        # would let a finishing burst's stray acks repopulate the queue.
        with self.exchange("fav_order"):
            self.reset_ack_queues()
            send_ts = time.monotonic()
            self._send_family_frame(FAMILY_FAV_ORDER_REQ, bytes([act_lo]))
            # FavoritesOrderHandler fires synthetic ack 0xFF63 with first byte =
            # act_lo. An activity with no quick-access entries never gets a 0x63
            # row: the hub answers STATUS_ACK 0x07 instead (the same "empty
            # reply" convention as empty macro tables, bench capture 2026-07-16),
            # so accept that too rather than stalling to the 5s timeout.
            result = self.wait_for_ack_any(
                [(0xFF63, act_lo), (0x0103, 0x07)],
                timeout=5.0,
                not_before=send_ts,
            )
        if result is None:
            self._log.warning("[FAV_ORDER] timeout waiting for hub response act=0x%02X", act_lo)
            return None
        if (result[0] & 0xFFFF) == 0x0103:
            self._log.debug("[FAV_ORDER] empty quick-access table act=0x%02X", act_lo)
            self.state.activity_favorites_order[act_lo] = []
            return []
        # FavoritesOrderHandler stores the order before it acks, so an
        # answered request always has one; None stays reserved for no answer.
        return list(self.state.activity_favorites_order.get(act_lo) or [])

    def _x1_live_quick_access_ids(self, act_lo: int) -> set[int] | None:
        """The ids of every favorite and macro shortcut the X1 holds for the
        activity, read fresh from the hub; ``None`` when either read did not
        complete (a partial read must never decide what the order lists).

        On the X1 the two share one id space and one family-0x61 order
        table. A record the table does not list still takes a row on the
        remote, at the slot equal to its own id, covering whatever the table
        put there and leaving the last row empty (seen on Marcel's X1,
        2026-09-30, after a restore that wrote the table per favorite).
        """

        act_lo &= 0xFF
        self.clear_entity_cache(act_lo, clear_buttons=True, clear_favorites=True, clear_macros=True)
        if not self._fetch_and_wait(
            f"buttons:{act_lo}",
            lambda: self.get_buttons_for_entity(act_lo, fetch_if_missing=True),
            lambda: act_lo in self.state.buttons,
            timeout=10.0,
        ):
            return None
        if not self._fetch_and_wait(
            f"macros:{act_lo}",
            lambda: self.get_macros_for_activity(act_lo, fetch_if_missing=True),
            lambda: act_lo in self._macros_complete,
            timeout=10.0,
        ):
            return None
        live = {int(slot.get("button_id", 0)) & 0xFF for slot in self.state.get_activity_favorite_slots(act_lo)}
        live |= {int(macro.get("command_id", 0)) & 0xFF for macro in self.state.get_activity_macros(act_lo)}
        live.discard(0)
        return live

    @staticmethod
    def _with_x1_unlisted_records(order_ids: list[int], live_ids: set[int] | None) -> list[int]:
        """*order_ids* with every live record it leaves out put back.

        Each missing id goes to the position equal to its id (clamped to the
        end): that is where the remote already draws it, so the repair only
        brings back the entry it covered and fills the empty last row. Ids
        in *order_ids* are kept as they are.
        """

        result = list(order_ids)
        if not live_ids:
            return result
        for fav_id in sorted(set(live_ids) - set(result)):
            result.insert(min(max(fav_id - 1, 0), len(result)), fav_id)
        return result

    @staticmethod
    def _without_x1_dead_records(order_ids: list[int], live_ids: set[int] | None) -> list[int]:
        """*order_ids* without the ids no live record holds; unchanged when
        there is no live read.

        The X1 keeps the order slot of a record deleted without an order
        rewrite (a macro's key delete, a cascade) and refuses a family-0x61
        write that lists that id again, STATUS_ACK 0x06. Journey bench J2 on
        the X1, 2026-10-16: an activity sync deleted a macro, then a
        favorite; the favorite delete wrote the order it had read back,
        still holding the macro's id, and the hub refused it, every time.
        """

        if live_ids is None:
            return list(order_ids)
        return [fav_id for fav_id in order_ids if fav_id in live_ids]

    def repair_x1_quick_access_order(self, activity_id: int) -> bool | None:
        """X1: rewrite the activity's order table when it leaves out a live
        favorite or macro shortcut (the repair syncs run for activities a
        restore left with such a table, 2026-09-30).

        Returns True when it wrote, False when nothing was missing, None when
        this is not an X1, the hub is not controllable, or a read or write
        failed. Reads only when nothing is missing.
        """

        if self.hub_version != HUB_VERSION_X1 or not self.can_issue_commands():
            return None
        act_lo = activity_id & 0xFF
        live = self._x1_live_quick_access_ids(act_lo)
        if live is None:
            return None
        order = self.request_favorites_order(act_lo)
        if order is None:
            return None
        order_ids = [fav_id for fav_id, _slot in sorted(order, key=lambda pair: pair[1])]
        repaired = self._with_x1_unlisted_records(self._without_x1_dead_records(order_ids, live), live)
        if repaired == order_ids:
            return False
        self._log.info(
            "[FAV_ORDER] act=0x%02X order %s leaves out live records %s, lists dead ids %s; writing %s",
            act_lo,
            order_ids,
            sorted(live - set(order_ids)),
            sorted(set(order_ids) - live),
            repaired,
        )
        self.reset_ack_queues()
        step = self._send_step(
            step_name=f"fav-order-repair-61[act=0x{act_lo:02X}]",
            family=0x61,
            payload=self._build_favorites_reorder_payload(act_lo, repaired),
            ack_opcode=0x0103,
        )
        if not step.ok:
            return None
        if not self._send_entity_sync_step(act_lo, f"fav-order-repair-commit-65[act=0x{act_lo:02X}]"):
            return None
        self.state.activity_favorites_order[act_lo] = [
            (fav_id, slot) for slot, fav_id in enumerate(repaired, start=1)
        ]
        return True

    def _x1_repaired_order(self, act_lo: int, order_ids: list[int], *, exclude: Collection[int] = ()) -> list[int]:
        """*order_ids* as the X1 accepts it: ids no live record holds left
        out (:meth:`_without_x1_dead_records`), unlisted live records put
        back (:meth:`_with_x1_unlisted_records`). Unchanged on other hubs or
        when the live read fails. *exclude* names ids this write is removing."""

        if self.hub_version != HUB_VERSION_X1:
            return list(order_ids)
        live = self._x1_live_quick_access_ids(act_lo)
        if live is None:
            self._log.warning(
                "[FAV_ORDER] act=0x%02X the favorites and macros could not be re-read; "
                "writing the order without the unlisted-record repair",
                act_lo,
            )
            return list(order_ids)
        live_now = live - set(exclude)
        repaired = self._with_x1_unlisted_records(
            self._without_x1_dead_records(order_ids, live_now), live_now
        )
        if repaired != list(order_ids):
            self._log.info(
                "[FAV_ORDER] act=0x%02X order %s leaves out live records %s, lists dead ids %s; writing %s",
                act_lo,
                list(order_ids),
                sorted(live_now - set(order_ids)),
                sorted(set(order_ids) - live_now),
                repaired,
            )
        return repaired

    def _send_order_step(
        self,
        act_lo: int,
        step_name: str,
        order_ids: list[int],
        rebuild: Callable[[], list[int]],
    ) -> tuple[SendStepResult, list[int]]:
        """Write the family-0x61 order; on the X1, once more when the hub
        refuses it or does not answer.

        Every caller writes the order right after a write that has already
        landed (a key delete, a favorite map), so a refused order is a list
        the hub no longer agrees with, not a failed edit. *rebuild* returns
        the order again from a fresh live read. Returns the step result and
        the order it was for.
        """

        step = self._send_step(
            step_name=step_name,
            family=0x61,
            payload=self._build_favorites_reorder_payload(act_lo, order_ids),
            ack_opcode=0x0103,
        )
        if step.ok or self.hub_version != HUB_VERSION_X1:
            return step, order_ids
        retry_ids = rebuild()
        self._log.warning(
            "[FAV_ORDER] act=0x%02X the hub %s the order %s; writing it once more as %s",
            act_lo,
            "refused" if step.rejected else "did not answer",
            list(order_ids),
            retry_ids,
        )
        step = self._send_step(
            step_name=f"{step_name}-retry",
            family=0x61,
            payload=self._build_favorites_reorder_payload(act_lo, retry_ids),
            ack_opcode=0x0103,
        )
        return step, retry_ids

    def _validate_favorite_fav_id(
        self,
        act_lo: int,
        fav_id: int,
        current_order: list[tuple[int, int]],
    ) -> int | None:
        """Validate that *fav_id* is a known quick-access identifier.

        X1S hubs may return a partial 0x63 favorites-order response even when
        the app's Macro & Favorite Keys UI exposes additional quick-access
        entries discovered through the activity keymap and macro caches. Treat
        the latest hub order as authoritative for ordering when present, but
        also accept cached quick-access ``button_id`` / macro ids as writable
        identifiers when they are visible for the activity.
        """

        fav_lo = fav_id & 0xFF
        if any((known_fav_id & 0xFF) == fav_lo for known_fav_id, _slot in current_order):
            return fav_lo
        if any(
            (int(slot.get("button_id", 0)) & 0xFF) == fav_lo
            for slot in self.state.get_activity_favorite_slots(act_lo)
        ):
            return fav_lo
        if any(
            (int(macro.get("command_id", 0)) & 0xFF) == fav_lo
            for macro in self.state.get_activity_macros(act_lo)
        ):
            return fav_lo
        # Key ids handed out by this sync run's macro allocator: a macro
        # written NEW moments ago is a valid sort target but is not yet in
        # the hub order table nor in the cached keymap/macro views.
        if fav_lo in (getattr(self, "_activity_sync_session_key_ids", None) or ()):
            return fav_lo
        return None

    def reorder_favorites(
        self,
        activity_id: int,
        ordered_fav_ids: list[int],
        *,
        refresh_after_write: bool = True,
    ) -> dict[str, Any] | None:
        """Re-order favorites for *activity_id* to match *ordered_fav_ids*.

        *ordered_fav_ids* is the list of quick-access ``fav_id`` values in the
        desired display order (first element = position 1). On X1S, the latest
        hub-order response may be partial; cached activity keymap/macros can
        still expose additional valid ids that the official app reorders.

        Protocol sequence (mirrors the Sofabaton app):
            1. family 0x61 SET_FAVORITES_ORDER → ACK 0x0103
            2. family 0x65 COMMIT              → ACK 0x0103
        """
        if not self.can_issue_commands():
            self._log.info("[FAV_REORDER] ignored: proxy client is connected")
            return None

        act_lo = activity_id & 0xFF

        # Fetch current ordering to validate the supplied fav_ids
        current_order = self.request_favorites_order(act_lo)
        if current_order is None:
            self._log.warning("[FAV_REORDER] could not fetch current order act=0x%02X", act_lo)
            return None

        ordered_fav_ids_checked: list[int] = []
        for fav_id in ordered_fav_ids:
            validated_fav_id = self._validate_favorite_fav_id(
                act_lo, fav_id, current_order
            )
            if validated_fav_id is None:
                self._log.warning(
                    "[FAV_REORDER] fav_id=0x%02X not present in hub order/cache for act=0x%02X, skipping",
                    fav_id & 0xFF,
                    act_lo,
                )
                continue
            ordered_fav_ids_checked.append(validated_fav_id)

        if not ordered_fav_ids_checked:
            self._log.warning("[FAV_REORDER] no valid fav_ids for act=0x%02X", act_lo)
            return None

        # X1: the table is rewritten whole, so it lists every live record,
        # also one an earlier write left out (the repair for affected hubs),
        # and no id a deleted record left behind.
        requested_ids = list(ordered_fav_ids_checked)
        ordered_fav_ids_checked = self._x1_repaired_order(act_lo, requested_ids)

        self.reset_ack_queues()

        _step, ordered_fav_ids_checked = self._send_order_step(
            act_lo,
            f"fav-reorder-61[act=0x{act_lo:02X}]",
            ordered_fav_ids_checked,
            lambda: self._x1_repaired_order(act_lo, requested_ids),
        )
        if not _step.ok:
            return None

        if not self._send_entity_sync_step(act_lo, f"fav-reorder-commit-65[act=0x{act_lo:02X}]"):
            return None

        self.clear_entity_cache(act_lo, clear_buttons=False, clear_favorites=True, clear_macros=False)
        self.state.activity_favorites_order.pop(act_lo, None)
        self._activity_map_complete.discard(act_lo)
        if refresh_after_write:
            self.request_activity_mapping(act_lo)

        return {
            "activity_id": act_lo,
            "fav_ids": [f & 0xFF for f in ordered_fav_ids_checked],
            "status": "success",
        }

    def delete_favorite(
        self,
        activity_id: int,
        fav_id: int,
        *,
        refresh_after_write: bool = True,
    ) -> dict[str, Any] | None:
        """Delete the favorite identified by *fav_id* from *activity_id*.

        *fav_id* must be a hub-order favorite identifier returned by
        ``request_favorites_order`` / the Home Assistant ``get_favorites``
        service.

        The hub requires the remaining ordered list to be re-sent after the
        deletion.  This method first fetches the current ordering from the hub,
        removes the specified entry, then executes:

            1. family 0x10 DELETE_FAV (act_lo, fav_id) → ACK 0x0103  (~5 s hub delay)
            2. family 0x61 SET_FAVORITES_ORDER (remaining) → ACK 0x0103
            3. family 0x65 COMMIT                          → ACK 0x0103
        """
        if not self.can_issue_commands():
            self._log.info("[FAV_DELETE] ignored: proxy client is connected")
            return None

        act_lo = activity_id & 0xFF

        # Fetch current ordering so we can build the post-delete list
        current_order = self.request_favorites_order(act_lo)
        if current_order is None:
            self._log.warning("[FAV_DELETE] could not fetch current order act=0x%02X", act_lo)
            return None

        validated_fav_id = self._validate_favorite_fav_id(
            act_lo, fav_id, current_order
        )
        if validated_fav_id is None:
            self._log.warning(
                "[FAV_DELETE] fav_id=0x%02X not present in current order for act=0x%02X",
                fav_id & 0xFF,
                act_lo,
            )
            return None

        remaining_fav_ids = [fid for fid, _slot in current_order if fid != validated_fav_id]
        # X1: the remaining order is written whole; list every live record
        # (read before the delete, so the deleted one is excluded by id).
        remaining_fav_ids = self._x1_repaired_order(
            act_lo, remaining_fav_ids, exclude={validated_fav_id}
        )
        self._log.info(
            "[FAV_DELETE] act=0x%02X deleting fav_id=0x%02X; %d remaining",
            act_lo,
            validated_fav_id,
            len(remaining_fav_ids),
        )

        self.reset_ack_queues()

        # Step 1: signal deletion to hub (hub takes ~5 s to process)
        _step = self._send_step(
            step_name=f"fav-delete-10[act=0x{act_lo:02X} fav=0x{validated_fav_id:02X}]",
            family=FAMILY_FAV_DELETE,
            payload=bytes([act_lo, validated_fav_id]),
            ack_opcode=0x0103,
            timeout=_FAV_DELETE_ACK_TIMEOUT,
        )
        if not _step.ok:
            return None

        # Step 2: send the new (shorter) ordering. The delete has landed by
        # now, so a refused order is retried once from a fresh read.
        read_remaining = [fid for fid, _slot in current_order if fid != validated_fav_id]
        _step, remaining_fav_ids = self._send_order_step(
            act_lo,
            f"fav-delete-reorder-61[act=0x{act_lo:02X}]",
            remaining_fav_ids,
            lambda: self._x1_repaired_order(act_lo, read_remaining, exclude={validated_fav_id}),
        )
        if not _step.ok:
            return None

        # Step 3: commit
        if not self._send_entity_sync_step(act_lo, f"fav-delete-commit-65[act=0x{act_lo:02X}]"):
            return None

        self.clear_entity_cache(act_lo, clear_buttons=False, clear_favorites=True, clear_macros=False)
        self.state.activity_favorites_order.pop(act_lo, None)
        self._activity_map_complete.discard(act_lo)
        if refresh_after_write:
            self.request_activity_mapping(act_lo)

        return {
            "activity_id": act_lo,
            "deleted_fav_id": validated_fav_id,
            "remaining": len(remaining_fav_ids),
            "status": "success",
        }

    def command_to_favorite(
        self,
        activity_id: int,
        device_id: int,
        command_id: int,
        *,
        slot_id: int | None = None,
        refresh_after_write: bool = True,
        query_existing_order: bool = True,
        existing_order_ids: list[int] | None = None,
        repair_order: bool = True,
    ) -> dict[str, Any] | None:
        """Add a command favorite to an arbitrary activity.

        The stage rewrites the activity's whole quick-access order table
        (favorites and macro shortcuts share one id space and one table on
        every hub): it lists the table as it stands, from the order read back
        (``query_existing_order``) or, when given, *existing_order_ids* (a
        caller that knows the table, e.g. a restore building it up), with the
        new favorite last. On the X1, live records the table leaves out are
        put back too (``repair_order``; a caller that rewrites the order
        afterwards may skip the extra read).
        """

        if not self.can_issue_commands():
            self._log.info("[FAVORITE] command_to_favorite ignored: proxy client is connected")
            return None

        act_lo = activity_id & 0xFF
        dev_lo = device_id & 0xFF
        cmd_lo = command_id & 0xFF
        slot_lo = (0 if slot_id is None else slot_id) & 0xFF

        self.reset_ack_queues()

        # Read the current order BEFORE the map step: the stage below rewrites
        # the whole table, so it lists every entry in its current place, the
        # new favorite last. The X1S/X2 stage used to be the identity table
        # 1..new id, from an app capture on a fresh activity where the two
        # look alike: on a reordered activity it reset the table to id order
        # (bench_332, X1S, 2026-10-14) and it left out entries with a higher
        # id (bench_312, X2, 2026-10-06).
        existing_fav_ids: list[int] = []
        if existing_order_ids is not None:
            existing_fav_ids = [int(fav_id) & 0xFF for fav_id in existing_order_ids]
        elif query_existing_order:
            existing_order = self.request_favorites_order(act_lo)
            if existing_order is None:
                # The stage below rewrites the whole order table: without
                # the current one, every other favorite and macro would
                # lose its display slot. Refuse before any write.
                self._log.warning(
                    "%s[STEP] favorite-map[act=0x%02X] the current favorites order "
                    "could not be read; not adding the favorite",
                    LogTag.ACTIVITY,
                    act_lo,
                )
                return None
            existing_fav_ids = [
                fav_id
                for fav_id, _slot in sorted(existing_order, key=lambda x: x[1])
            ]
            self._log.info(
                "%s[STEP] favorite-map[act=0x%02X] pre-existing order: %s",
                LogTag.ACTIVITY,
                act_lo,
                existing_fav_ids,
            )
            if repair_order:
                existing_fav_ids = self._x1_repaired_order(act_lo, existing_fav_ids)

        # Step 1: Map — inlined so we can read the assigned fav_id from the
        # 0x013E ACK payload.  That fav_id is used to build the stage payload.
        map_step = f"favorite-map[act=0x{act_lo:02X} slot=0x{slot_lo:02X}]"
        map_payload = self._build_favorite_map_payload(
            activity_id=act_lo,
            device_id=dev_lo,
            command_id=cmd_lo,
            slot_id=slot_lo,
        )
        map_ack: tuple[int, bytes] | None = None
        # The whole 2-attempt loop holds ONE exchange: a retry of the same
        # step must not let another exchange interleave between attempts.
        with self.exchange("favorite_map"):
            for attempt in range(1, 3):  # retries=1 → 2 attempts total
                self._log.info(
                    "%s[STEP] %s tx family=0x3E expect_ack=0x013E attempt=%d/2",
                    LogTag.ACTIVITY,
                    map_step,
                    attempt,
                )
                send_ts = time.monotonic()
                self._send_family_frame(0x3E, map_payload)
                map_ack = self.wait_for_ack_any(
                    [(0x013E, None), (0x0103, None)],
                    timeout=7.5,
                    not_before=send_ts,
                )
                if map_ack is not None:
                    self._log.info("%s[STEP] %s acked via 0x%04X", LogTag.ACTIVITY, map_step, map_ack[0])
                    break
                if attempt < 2:
                    self._log.warning("%s[STEP] %s retrying after ack timeout", LogTag.ACTIVITY, map_step)
                    time.sleep(0.15)
        if map_ack is None:
            self._log.warning("%s[STEP] %s failed waiting ack=0x013E", LogTag.ACTIVITY, map_step)
            return None

        # The 0x013E ACK payload's first byte is the hub-assigned fav_id.
        map_ack_opcode, map_ack_payload = map_ack
        if map_ack_opcode == 0x0103 and map_ack_payload and map_ack_payload[0] != 0x00:
            # A rejection (L-P3): no favorite was mapped, so there is nothing
            # to stage (the fallback stage would rewrite the order table).
            self._log.warning(
                "%s[STEP] %s hub rejected status=0x%02X",
                LogTag.ACTIVITY,
                map_step,
                map_ack_payload[0],
            )
            self._note_step_refusal(map_ack_payload[0])
            return None
        new_fav_id: int | None = None
        if map_ack_opcode == 0x013E and map_ack_payload:
            new_fav_id = map_ack_payload[0] or None

        # Step 2, the stage: every current entry (macros AND favorites) in its
        # current slot order, the new fav_id last, as the official X1 app
        # builds it (captured traffic, log 04_x1_add_6_favorites). The X1S
        # app capture (log 02_x1s_add_6_favorites) added six favorites to a
        # fresh activity, where this and the identity table are the same.
        #
        # The hub hands out the id it just assigned only when no live entry
        # holds it, so that id in the order it read back is the slot of an
        # entry a cascade removed (the X1 keeps those). Listing it again would
        # give one id two slots, and one more on every reuse.
        ordered_ids = [fav_id for fav_id in existing_fav_ids if fav_id != new_fav_id]
        ordered_ids += [new_fav_id] if new_fav_id is not None else []
        if not ordered_ids:
            ordered_ids = [1]  # last-resort fallback
        stage_n = len(ordered_ids)
        staged = list(ordered_ids)

        def _restage() -> list[int]:
            # The map has landed: the new favorite is live now, so it stays
            # out of the repair (which would place it at its own id) and goes
            # last, as above.
            others = [fav_id for fav_id in staged if fav_id != new_fav_id]
            exclude = {new_fav_id} if new_fav_id is not None else set()
            restaged = self._x1_repaired_order(act_lo, others, exclude=exclude)
            return restaged + ([new_fav_id] if new_fav_id is not None else []) or [1]

        _step, ordered_ids = self._send_order_step(
            act_lo,
            f"favorite-stage-61[act=0x{act_lo:02X} n={stage_n}]",
            ordered_ids,
            _restage,
        )
        if not _step.ok:
            return None

        if not self._send_entity_sync_step(act_lo, f"favorite-commit-65[act=0x{act_lo:02X}]"):
            return None

        self.clear_entity_cache(act_lo, clear_buttons=False, clear_favorites=True, clear_macros=False)
        self._activity_map_complete.discard(act_lo)
        if refresh_after_write:
            self.request_activity_mapping(act_lo)

        return {
            "activity_id": act_lo,
            "device_id": dev_lo,
            "command_id": cmd_lo,
            "slot_id": slot_lo,
            "fav_id": new_fav_id,
            "status": "success",
        }

    def command_to_button(
        self,
        activity_id: int,
        button_id: int,
        device_id: int,
        command_id: int,
        *,
        long_press_device_id: int | None = None,
        long_press_command_id: int | None = None,
        refresh_after_write: bool = True,
    ) -> dict[str, Any] | None:
        """Map a device command to a physical activity button using 0x193E.

        When *long_press_device_id* and *long_press_command_id* are both
        provided the hub will also fire that command on a long-press of the
        same physical button.

        A *command_id* of 0 is an empty short press (a long-press-only
        row): its leg is written as all zeros, device 0 included. A short
        leg naming a device with command 0 is not empty on the X1S and the
        X2: they store it as command 1 and run it on a short press
        (bench_359).
        """

        if not self.can_issue_commands():
            self._log.info("[KEYMAP_WRITE] command_to_button ignored: proxy client is connected")
            return None

        act_lo = activity_id & 0xFF
        btn_lo = button_id & 0xFF
        cmd_lo = command_id & 0xFF
        dev_lo = device_id & 0xFF if cmd_lo else 0

        # Route through the canonical family-0x3E builder. The 0x193E
        # mapping a command-to-physical-button is the same wire shape
        # as the device-create button-binding step: the per-press
        # ``button_code`` is the X1 synthetic ``0x4E20 + cmd_lo``
        # carried on a 6-byte BE slot, and the per-press
        # ``button_id`` equals the bound ``cmd_lo``. The canonical
        # builder's "device_id" is the keymap entity id, which on
        # this path is the activity id.
        if long_press_device_id is not None and long_press_command_id is not None:
            long_press_kwargs = dict(
                long_press_device_id=long_press_device_id & 0xFF,
                long_press_button_code=self._binding_button_code(
                    long_press_device_id & 0xFF, long_press_command_id & 0xFF
                ),
                long_press_button_id=long_press_command_id & 0xFF,
            )
        else:
            long_press_kwargs = {}
        binding_step = build_button_binding_step(
            device_id=act_lo,
            button_id=btn_lo,
            short_press_device_id=dev_lo,
            short_press_button_code=self._binding_button_code(dev_lo, cmd_lo),
            short_press_button_id=cmd_lo,
            **long_press_kwargs,
        )
        payload = binding_step.payload
        if long_press_device_id is not None and long_press_command_id is not None:
            self._log.info(
                "[KEYMAP_WRITE] map act=0x%02X button=0x%02X dev=0x%02X cmd=0x%02X"
                " long_dev=0x%02X long_cmd=0x%02X",
                act_lo,
                btn_lo,
                dev_lo,
                cmd_lo,
                long_press_device_id & 0xFF,
                long_press_command_id & 0xFF,
            )
        else:
            self._log.info(
                "[KEYMAP_WRITE] map act=0x%02X button=0x%02X dev=0x%02X cmd=0x%02X",
                act_lo,
                btn_lo,
                dev_lo,
                cmd_lo,
            )
        if self.diag_dump:
            self._log.info("[KEYMAP_WRITE] 193E payload (%dB)", len(payload))

        self.reset_ack_queues()

        _step = self._send_step(
            step_name=f"keymap-write[act=0x{act_lo:02X} btn=0x{btn_lo:02X}]",
            family=0x3E,
            payload=payload,
            ack_opcode=0x013E,
            ack_first_byte=btn_lo,
            ack_fallback_opcodes=(0x0103,),
            timeout=7.5,
            retries=1,
            retry_delay=0.15,
        )
        if not _step.ok:
            return None

        if not self._send_entity_sync_step(act_lo, f"keymap-commit-65[act=0x{act_lo:02X}]"):
            return None

        # A 0x3E keymap write changes the entity's key rows only; its
        # command catalog is untouched hub-side, so keep it cached. The
        # wifi deploy binds device-page rows with the device itself as the
        # keymap entity, and wiping commands here stranded the freshly
        # warmed table with no caller ever refetching it.
        self.clear_entity_cache(
            act_lo,
            clear_buttons=True,
            clear_favorites=False,
            clear_macros=False,
            clear_commands=False,
        )
        self._activity_map_complete.discard(act_lo)
        if refresh_after_write:
            self.request_activity_mapping(act_lo)
            self.get_buttons_for_entity(act_lo, fetch_if_missing=True)

        result: dict[str, Any] = {
            "activity_id": act_lo,
            "button_id": btn_lo,
            "device_id": dev_lo,
            "command_id": cmd_lo,
            "status": "success",
        }
        if long_press_device_id is not None and long_press_command_id is not None:
            result["long_press_device_id"] = long_press_device_id & 0xFF
            result["long_press_command_id"] = long_press_command_id & 0xFF
        return result


__all__ = ["ActivityOpsMixin"]
