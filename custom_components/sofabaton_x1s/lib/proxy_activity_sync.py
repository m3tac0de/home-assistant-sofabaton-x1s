"""Live activity sync executor (Phase L4).

Mixed into :class:`X1Proxy`. Walks the plan produced by
``activity_sync.build_activity_sync_plan`` and issues each step as a
targeted in-place write against the existing activity id, ack-gated and
serial exactly like the restore path. The plan builder is pure; this
module is where the wire writes happen.

Orchestration (ordering, ack-gating, failure-stop, progress, stale
pre-flight) is unit-tested against a fake proxy that overrides the driver
methods. The individual wire builders it calls are the same drivers restore
and the vendor-app-derived activity ops already exercise in production.
End-to-end wire correctness of the engine's own emissions is bench-validated
on live X1 + X1S hubs for both scopes — see live-hub-testing.md
"Validated: device-edit write flows" and "Validated: activity-edit engine
emissions".
"""

from __future__ import annotations

import json
import time
from dataclasses import replace
from typing import Any, Callable, Mapping, TYPE_CHECKING

from .ack import AckOutcome
from .activity_sync import ACTIVITY_ID_BASE, SyncStep, build_activity_sync_plan, build_device_sync_plan
from .device_create import (
    ACK_OPCODE_STATUS,
    ACK_STATUS_BYTE_OK,
    CreateStep,
    FAMILY_DEVICE_UPDATE,
    FAMILY_INPUTS,
    build_macro_steps,
    build_macro_step_record,
    run_create_sequence,
    synthesize_command_code,
    build_key_sort_steps,
    encode_command_sort_body,
    rebuild_command_sort,
    sort_pairs_from_hex,
)
from .commands import build_descriptive_ir_blob_body, split_play_blob_tail
from .devices import build_device_create_payload, parse_device_record, patch_record_appearance
from .hub_versions import HUB_VERSION_X1S, HUB_VERSION_X2
from .macros import MacroKeyEntry, build_macro_save_payload
from .protocol_const import (
    DEVICE_CLASS_CODE_WIFI_IP,
    DEVICE_CLASS_CODE_WIFI_MQTT,
    DEVICE_CLASS_WIFI_IP,
    DEVICE_CLASS_WIFI_MQTT,
    DEVICE_CLASS_BY_CODE,
    FAMILY_FAV_DELETE,
    IDLE_BEHAVIOR_ALWAYS_ON,
    IDLE_BEHAVIOR_AUTO_OFF,
    IDLE_BEHAVIOR_STAY_ON,
    OP_ACTIVITY_ASSIGN_FINALIZE,
    OP_ACTIVITY_CONFIRM,
    OP_REQ_MACRO_LABELS,
    WIFI_URL_RECORD_CODE,
    ButtonName,
    normalize_device_class,
)


def _wifi_ip_record_type(restore_data: Mapping[str, Any]) -> int | None:
    """The code type a structured ``wifi_ip`` command demands, else ``None``.

    A ``wifi_ip`` device holds request-text records (0x1C) and, on the X2,
    URL records (0x21); an edit may switch kinds, so the decoded fields
    decide, never the cached type of the record being replaced.
    """

    decoded = restore_data.get("decoded")
    if not isinstance(decoded, Mapping) or normalize_device_class(decoded.get("class")) != DEVICE_CLASS_WIFI_IP:
        return None
    fields = decoded.get("fields")
    if not isinstance(fields, Mapping):
        return None
    return WIFI_URL_RECORD_CODE if "url" in fields else DEVICE_CLASS_CODE_WIFI_IP

if TYPE_CHECKING:
    from .proxy_host import _ProxyHost

_POWER_MACRO_BUTTON_IDS = frozenset({198, 199})
# A 0x0210 key delete runs a hub-side consistency sweep before it acks, and
# at device scope that sweep's latency grows with the catalog: 12.1 s on an
# X1 with 11 devices (one of them 47 commands) during bench_240 2026-09-16,
# past the old 12 s window, with the hub then applying the delete anyway.
# Same reason the command delete below and the family-0x09 device delete
# wait longer than the 5 s default.
_ACTIVITY_SYNC_DELETE_ACK_TIMEOUT = 30.0


def _power_macro_label(button_id: int) -> str | None:
    """Canonical on-hub label for a power macro slot, else ``None``.

    The hub (and every client, including the vendor app and this
    integration) hides the 198/199 macros by their ``POWER_*`` label, so
    the label is protocol, not user data: writing anything else — a UI
    fallback name, a translated string — un-hides the macro everywhere.
    """
    key = button_id & 0xFF
    if key == ButtonName.POWER_ON:
        return "POWER_ON"
    if key == ButtonName.POWER_OFF:
        return "POWER_OFF"
    return None

def _canonical(value: Any) -> str:
    return json.dumps(value, sort_keys=True, default=str)


def _progress_step_kind(step: SyncStep) -> str:
    """Stable, translatable name of one plan step for progress consumers.

    The control panel maps these to localized copy (its `step.label` stays
    the English fallback for consumers without a translation table).
    ``macro_write`` is split by slot so the start/end-sequence wording the
    editor uses survives translation; every other kind is specific enough
    on its own.
    """

    if step.kind == "macro_write":
        button_id = _int(step.payload.get("button_id")) & 0xFF
        if button_id == ButtonName.POWER_ON:
            return "macro_write_power_on"
        if button_id == ButtonName.POWER_OFF:
            return "macro_write_power_off"
        return "macro_write_custom"
    if step.kind == "member_replay" and step.payload.get("join"):
        # Wifi in-place plans reuse member_replay both for joining an
        # activity and for rewriting a kept activity's input selection;
        # the payload's progress-only "join" flag tells them apart.
        return "member_replay_join"
    return step.kind


def _int(value: Any, default: int = 0) -> int:
    try:
        return int(value)
    except (TypeError, ValueError):
        return default


def _optional_int(value: Any) -> int | None:
    normalized = _int(value)
    return normalized & 0xFF if normalized else None


def _favorite_signature(row: Mapping[str, Any]) -> dict[str, int]:
    return {
        "device_id": _int(row.get("device_id")) & 0xFF,
        "command_id": _int(row.get("command_id")) & 0xFF,
    }


def _binding_signature(row: Mapping[str, Any]) -> dict[str, int | None]:
    return {
        "button_id": _int(row.get("button_id")) & 0xFF,
        "device_id": _int(row.get("device_id")) & 0xFF,
        "command_id": _int(row.get("command_id")) & 0xFF,
        "long_press_device_id": _optional_int(row.get("long_press_device_id")),
        "long_press_command_id": _optional_int(row.get("long_press_command_id")),
    }


# ── Role-page tolerance ─────────────────────────────────────────────────
#
# The hub derives "role page" keymap slots for a role-assigned device from
# that device's own device-mode keymap page, and it recomputes them
# asynchronously over long windows (observed live on X1S, 2026-07-14, BUG
# #4 of the UI bench: an activity's FWD slot flipped (dev,0) → (dev,21) →
# (dev,0) minutes after the writes that triggered each recompute, tied to
# remote-sync processing of BT-profile pages). A binding row that mirrors
# the target device's device-mode mapping is therefore hub-managed state:
# its presence cannot distinguish "someone edited the hub" from "the hub
# materialized (or dropped) the slot on its own schedule". Such rows are
# excluded from the staleness comparison on BOTH sides; every other row —
# and favorites/macros in full — still compares byte-for-byte, so real
# foreign edits (a binding pointed at a different device or command, added
# favorites, changed macros) are still caught.

RolePageRef = dict[tuple[int, int], set[tuple[int, int | None]]]


def _role_page_reference(
    baseline: Mapping[str, Any] | None,
    live_button_details: Mapping[int, Mapping[int, Mapping[str, Any]]] | None,
) -> RolePageRef:
    """Map ``(device_id, button_id)`` → the ``(command_id, long_press_command_id)``
    pairs that device's own device-mode keymap carries, merged from the
    baseline bundle's device blocks and the live proxy state (the hub can
    flip a BT device's page between the two captures, so either source
    legitimizes a role slot)."""

    ref: RolePageRef = {}

    def _add(device_id: int, button_id: int, command_id: int, lp_command: Any) -> None:
        command_id &= 0xFF
        if not command_id:
            # An unmaterialized device-page placeholder carries command 0;
            # exported activity rows never do, so it can't legitimize any
            # row — skip it.
            return
        ref.setdefault((device_id & 0xFF, button_id & 0xFF), set()).add(
            (command_id, _optional_int(lp_command))
        )

    for device in (baseline or {}).get("devices") or []:
        if not isinstance(device, Mapping):
            continue
        device_id = _int((device.get("device") or {}).get("device_id"))
        if not device_id:
            continue
        for row in device.get("button_bindings") or []:
            if isinstance(row, Mapping):
                _add(device_id, _int(row.get("button_id")),
                     _int(row.get("command_id")), row.get("long_press_command_id"))

    for device_id, details in (live_button_details or {}).items():
        if _int(device_id) >= ACTIVITY_ID_BASE or not isinstance(details, Mapping):
            continue
        for button_id, row in details.items():
            if isinstance(row, Mapping):
                _add(_int(device_id), _int(button_id),
                     _int(row.get("command_id")), row.get("long_press_command_id"))

    return ref


def _is_role_page_row(row: Mapping[str, Any], role_page_ref: RolePageRef) -> bool:
    device_id = _int(row.get("device_id")) & 0xFF
    button_id = _int(row.get("button_id")) & 0xFF
    lp_device = _optional_int(row.get("long_press_device_id"))
    if lp_device is not None and lp_device != device_id:
        return False
    pairs = role_page_ref.get((device_id, button_id))
    if not pairs:
        return False
    return (
        _int(row.get("command_id")) & 0xFF,
        _optional_int(row.get("long_press_command_id")),
    ) in pairs


def _macro_signature(row: Mapping[str, Any], *, normalize_power_durations: bool = False) -> dict[str, Any]:
    button_id = _int(row.get("button_id")) & 0xFF
    is_power_macro = button_id in (0xC6, 0xC7)
    steps: list[dict[str, Any]] = []
    for step in row.get("steps") or []:
        if not isinstance(step, Mapping):
            continue
        command_id = _int(step.get("command_id")) & 0xFF
        duration = _int(step.get("duration")) & 0xFF
        # The hub rewrites the duration byte on 0xC6/0xC7 power-ref rows on
        # its own schedule (it lands with the closing remote-sync, AFTER the
        # sync operation's post-write re-read), so a signature containing it
        # cannot tell "someone edited the hub" from "the hub canonicalized
        # our own write". 0xC5 keeps its duration: it carries the input
        # ordinal the user chose.
        if normalize_power_durations and is_power_macro and command_id in (0xC6, 0xC7):
            duration = 0
        steps.append(
            {
                "device_id": _int(step.get("device_id")) & 0xFF,
                "command_id": command_id,
                "button_code": _int(step.get("button_code")) & 0xFFFFFFFFFFFF,
                "duration": duration,
                "delay": _int(step.get("delay")) & 0xFF,
            }
        )
    return {"button_id": button_id, "steps": steps}


def _rows_signature(
    rows: Any,
    row_fn: Callable[[Mapping[str, Any]], dict[str, Any]],
    key_fn: Callable[[dict[str, Any]], Any],
) -> list[dict[str, Any]]:
    normalized: list[dict[str, Any]] = []
    for row in rows or []:
        if isinstance(row, Mapping):
            normalized.append(row_fn(row))
    return sorted(normalized, key=key_fn)


def _device_block_signature(device: Mapping[str, Any] | None) -> str:
    """Stable signature of the mutable parts of a device block (the
    device-scope counterpart of :func:`_activity_block_signature`)."""
    if not device:
        return ""
    return _canonical(
        {
            "macros": _rows_signature(
                device.get("macros"),
                _macro_signature,
                lambda item: _int(item.get("button_id")),
            ),
            "button_bindings": _rows_signature(
                device.get("button_bindings"),
                _binding_signature,
                lambda item: _int(item.get("button_id")),
            ),
        }
    )


def _activity_block_signature(
    activity: Mapping[str, Any] | None,
    *,
    role_page_ref: RolePageRef | None = None,
) -> str:
    """Stable signature of the mutable parts of an activity block.

    The live editor opens from the persisted structural cache, while this
    pre-flight re-exports the activity. Compare only stable wire targets so
    cache/export representation drift does not masquerade as a hub edit;
    macro step order remains significant. When ``role_page_ref`` is given,
    binding rows that mirror the target device's own device-mode keymap are
    excluded: those "role page" slots are hub-managed and appear/disappear
    on the hub's own schedule (see the role-page tolerance note above).
    """
    if not activity:
        return ""
    bindings = activity.get("button_bindings")
    if role_page_ref:
        bindings = [
            row for row in bindings or []
            if not (isinstance(row, Mapping) and _is_role_page_row(row, role_page_ref))
        ]
    return _canonical(
        {
            "favorite_slots": _rows_signature(
                activity.get("favorite_slots"),
                _favorite_signature,
                lambda item: (_int(item.get("device_id")), _int(item.get("command_id"))),
            ),
            "macros": _rows_signature(
                activity.get("macros"),
                lambda row: _macro_signature(row, normalize_power_durations=True),
                lambda item: _int(item.get("button_id")),
            ),
            "button_bindings": _rows_signature(
                bindings,
                _binding_signature,
                lambda item: _int(item.get("button_id")),
            ),
        }
    )


# Highest editable quick-access id (198/199 are the reserved power macros).
_MAX_QUICK_ACCESS_BUTTON_ID = min(_POWER_MACRO_BUTTON_IDS) - 1


def _channel_for_head_ip(ip_address: str | None, previous: int) -> int:
    """``channel`` byte to write alongside a head-IP change.

    Set IP -> last dotted-decimal octet (what the vendor app writes for
    Roku / Hue / Sonos heads); cleared IP -> 0. A non-dotted value keeps
    the previous byte so a malformed input never corrupts the record.
    """

    if not ip_address:
        return 0
    parts = str(ip_address).strip().split(".")
    if len(parts) != 4 or not all(part.isdigit() for part in parts):
        return previous & 0xFF
    return int(parts[3]) & 0xFF


class ActivitySyncMixin(_ProxyHost if TYPE_CHECKING else object):
    """`sync_activity` + per-step dispatch. Mixed into X1Proxy."""

    # ── Per-run allocation state (BUG #5) ──────────────────────────────
    #
    # On the hub, favorites and macro shortcuts share ONE fav-id/key-id
    # namespace per activity, but the editor renumbers quick-access
    # button_ids 1..N positionally, so bundle ids are proposals — not hub
    # identities. Each sync run tracks:
    #   * the live favorite fav-id map (read once, per activity), used to
    #     allocate new macro ids and to re-resolve stale delete targets;
    #   * ids handed out to new macros this run (later allocations and the
    #     live re-read can't see them yet);
    #   * proposed→allocated macro id remaps, which later binding writes
    #     must follow (a macro-target binding stores command_id = the
    #     macro's button_id).

    def _activity_sync_reset_run_state(self) -> None:
        self._activity_sync_macro_id_remap: dict[int, int] = {}
        self._activity_sync_session_key_ids: set[int] = set()
        self._activity_sync_live_fav_cache: dict[int, dict[tuple[int, int], int]] = {}

    def _activity_sync_live_favorite_fav_ids(self, activity_id: int) -> dict[tuple[int, int], int]:
        """Per-run cached live favorite map (content → hub fav_id).

        The uncached read costs a keymap round-trip; within one sync run the
        favorite namespace only changes through this run's own steps, so one
        read per activity is valid for macro allocation (runs before the
        favorite deletes) and for delete-target resolution.
        """
        act_lo = int(activity_id) & 0xFF
        cache = getattr(self, "_activity_sync_live_fav_cache", None)
        if cache is None:
            cache = self._activity_sync_live_fav_cache = {}
        if act_lo not in cache:
            cache[act_lo] = dict(self._activity_sync_current_favorite_fav_ids(act_lo))
        return cache[act_lo]

    def _activity_sync_allocate_macro_button_id(self, activity_id: int, proposed: int) -> int | None:
        """Resolve the real button_id for a NEW macro shortcut against live
        hub occupancy of the shared quick-access namespace.

        Occupied = live favorite fav_ids (fresh keymap read) ∪ the 0x63
        favorites-order table (names every quick-access id, macro shortcuts
        included) ∪ cached macro record key ids ∪ ids already handed out this
        run ∪ the reserved power ids. The client's proposal wins when free;
        otherwise allocate one past the highest editable id in use (mirrors
        the editor's allocator, and avoids re-using ids the hub may hand to
        favorites added later in the same plan). Returns ``None`` when the
        namespace is exhausted.
        """
        act_lo = int(activity_id) & 0xFF
        proposed = int(proposed) & 0xFF
        occupied: set[int] = set(_POWER_MACRO_BUTTON_IDS)
        occupied |= set(getattr(self, "_activity_sync_session_key_ids", ()))
        # No try/except: if the live favorite read fails, the step must fail —
        # writing a new macro blind is exactly the favorite-overwrite bug.
        occupied |= {
            _int(fav_id) & 0xFF
            for fav_id in self._activity_sync_live_favorite_fav_ids(act_lo).values()
        }
        order_getter = getattr(self, "request_favorites_order", None)
        if callable(order_getter):
            current_order = order_getter(act_lo)
            if current_order is None:
                # Same rule: no blind allocation when the table is unknown.
                raise RuntimeError(
                    f"the favorites order of activity 0x{act_lo:02X} could not be read"
                )
            for fav_id, _slot in current_order:
                occupied.add(_int(fav_id) & 0xFF)
        records_getter = getattr(self, "get_cached_macro_records", None)
        if callable(records_getter):
            for record in records_getter(act_lo) or []:
                occupied.add(_int(getattr(record, "key_id", 0)) & 0xFF)
        state = getattr(self, "state", None)
        macros_getter = getattr(state, "get_activity_macros", None)
        if callable(macros_getter):
            for macro in macros_getter(act_lo) or []:
                if isinstance(macro, Mapping):
                    occupied.add(_int(macro.get("command_id")) & 0xFF)
        occupied.discard(0)
        if proposed and proposed not in occupied:
            return proposed
        editable = {value for value in occupied if 0 < value <= _MAX_QUICK_ACCESS_BUTTON_ID}
        candidate = max(editable, default=0) + 1
        if candidate > _MAX_QUICK_ACCESS_BUTTON_ID:
            candidate = next(
                (
                    value
                    for value in range(1, _MAX_QUICK_ACCESS_BUTTON_ID + 1)
                    if value not in occupied
                ),
                None,
            )
        return candidate

    def sync_activity(
        self,
        *,
        baseline: Mapping[str, Any],
        edited: Mapping[str, Any],
        activity_id: int,
        progress_callback: Callable[..., None] | None = None,
        strict_preflight: bool = False,
    ) -> dict[str, Any]:
        activity_id = int(activity_id) & 0xFF

        def _progress(**payload: Any) -> None:
            if callable(progress_callback):
                progress_callback(**payload)

        if not self.can_issue_commands():
            return {"status": "failed", "failed_at": "unavailable",
                    "message": "The hub is not reachable (the Sofabaton app may be connected)."}

        # Build the plan first so a scope/plan error fails before any write.
        try:
            plan = build_activity_sync_plan(
                baseline, edited, activity_id, hub_version=self.hub_version
            )
        except ValueError as err:
            return {"status": "failed", "failed_at": "plan", "message": str(err)}

        if not plan:
            return {"status": "success", "completed_steps": 0, "total_steps": 0, "counters": {}}

        # Stale pre-flight (§4.5): re-read the activity block and compare with
        # the baseline the session captured. A mismatch means the hub changed
        # (e.g. a vendor-app edit through the proxy) — fail fast, don't write.
        _progress(phase="stale_check", message="Checking the activity hasn't changed…",
                  completed_steps=0, total_steps=len(plan), current_activity_id=activity_id)
        verdict, message = self._activity_sync_preflight(
            baseline, activity_id, strict=strict_preflight
        )
        if verdict is not None:
            return {"status": "failed", "failed_at": "stale_check",
                    "preflight": verdict, "message": message}

        self._begin_item_sync_tracking()
        failure, counters = self._walk_sync_plan(
            plan, progress=_progress, context={"current_activity_id": activity_id}
        )
        if failure is not None:
            return failure
        total = len(plan)

        # X1: an order table that leaves out a live favorite or macro (as an
        # older restore wrote them) shows as a covered entry and an empty row
        # on the remote. The plan only rewrites the table when the order
        # changed, so the sync checks it and repairs it here. Best effort.
        try:
            self.repair_x1_quick_access_order(activity_id)
        except Exception:  # noqa: BLE001 - the repair never fails a sync
            self._log.warning(
                "[ACTIVITY_SYNC] quick-access order repair failed act=0x%02X",
                activity_id & 0xFF,
                exc_info=True,
            )

        # The settle window below can take seconds; "completed" is only
        # emitted once it finishes so the UI never claims synced while the
        # engine is still working. step_kind is cleared explicitly: progress
        # consumers merge payloads into the previous record, so leaving it
        # out would carry the last write step's kind into this stage.
        _progress(phase="settling", message="Waiting for the hub to finish processing the changes…",
                  step_kind=None, step_device_id=None,
                  completed_steps=total, total_steps=total, current_activity_id=activity_id)
        # Refresh internal mapping so the cache/remote reflect the new state.
        self.request_activity_mapping(activity_id)
        # Settle on user-editable rows only: role-page slots can keep
        # flipping for minutes after the remote sync (BUG #4) and are
        # excluded from the stale preflight anyway.
        settle_ref = _role_page_reference(None, getattr(self.state, "button_details", None))
        self._settle_post_sync_reread(
            lambda: _activity_block_signature(
                self.backup_activity(activity_id), role_page_ref=settle_ref
            ),
            log_tag="ACTIVITY_SYNC",
        )
        # Last, after the reads: the per-item sync of what the plan changed
        # for the remotes (renames reach them alone; favorites and keymaps
        # synced themselves). A sync that fails never fails the edit.
        if not self._sync_remotes_after_edit(activity_id, plan, "activity-sync"):
            self._log.warning("[ACTIVITY_SYNC] remote sync after act=0x%02X was not sent", activity_id & 0xFF)
        _progress(phase="completed", message="Synced to hub.", completed_steps=total,
                  total_steps=total, current_activity_id=activity_id)
        return {"status": "success", "completed_steps": total, "total_steps": total, "counters": counters}

    def _walk_sync_plan(
        self,
        steps: Any,
        *,
        progress: Callable[..., None],
        context: Mapping[str, Any] | None = None,
        retry_once: bool = False,
        name_steps: bool = False,
    ) -> tuple[dict[str, Any] | None, dict[str, int]]:
        """Write a plan's steps serially, ack-gated, stopping at the first
        rejection. Returns ``(failure, counters)``; ``failure`` is None when
        every step landed.

        The one walker for ``sync_activity``, ``sync_device`` and
        ``run_wifi_inplace_plan``, so the progress shape, the failure shape
        and the run-state lifetime cannot drift apart. ``retry_once`` retries
        a failed step once (the Wifi in-place steps are idempotent);
        ``name_steps`` reports each step's own command label as
        ``step_name`` instead of its ``step_device_id``.
        """

        steps = tuple(steps)
        total = len(steps)
        extra = dict(context or {})
        counters: dict[str, int] = {}
        # Run state (allocator remaps, session key ids, live fav cache) is
        # meaningful only while this walk's steps execute. Clear it on both
        # sides so no later flow (restore, HA services, the next editor
        # session) can resolve against this walk's leftovers.
        self._activity_sync_reset_run_state()
        try:
            for index, step in enumerate(steps):
                fields: dict[str, Any] = {
                    "phase": "writing",
                    "message": step.label,
                    "step_kind": _progress_step_kind(step),
                    "completed_steps": index,
                    "total_steps": total,
                    **extra,
                }
                if name_steps:
                    # The user's own command label, so the control panel can
                    # name it inside translated copy.
                    step_name = step.payload.get("command_name") or step.payload.get("name")
                    fields["step_name"] = str(step_name) if step_name else None
                else:
                    fields["step_device_id"] = step.target_device_id
                progress(**fields)
                ok = self._dispatch_activity_sync_step(step)
                if not ok and retry_once:
                    self._log.warning("[SYNC] step %s failed; retrying once", step.kind)
                    time.sleep(2.0)
                    ok = self._dispatch_activity_sync_step(step)
                if not ok:
                    target = (
                        "" if name_steps or step.target_device_id is None
                        else f" (device {step.target_device_id})"
                    )
                    return {
                        "status": "failed",
                        "failed_at": f"{step.kind}{target}",
                        "message": f"The hub rejected: {step.label}",
                        "completed_steps": index,
                        # What landed before the stop, so a report (and a
                        # resume) can show "2 of 5" and the counters so far.
                        "total_steps": total,
                        "counters": dict(counters),
                    }, counters
                counters[step.kind] = counters.get(step.kind, 0) + 1
        finally:
            self._activity_sync_reset_run_state()
        return None, counters

    def _settle_post_sync_reread(self, read_signature: Callable[[], str], *, log_tag: str) -> None:
        """Re-read an entity after a sync until consecutive captures agree.

        The hub materializes derived keymap/macro state on its own schedule
        after the terminal remote-sync (observed live: power-row duration
        bytes and role-page placeholder rows settle seconds after the write
        acks). The refreshed cache — and any editor baseline recaptured from
        it — must reflect settled hub truth, not an intermediate read, or
        the next sync's stale preflight false-positives.
        """

        try:
            previous = read_signature()
            for attempt in range(3):
                # A live re-read costs wire round-trips, so consecutive reads
                # are naturally separated; sleep only between retries.
                current = read_signature()
                if current == previous:
                    return
                previous = current
                time.sleep(1.0 * (attempt + 1))
            self._log.warning(
                "[%s] post-sync re-read did not settle; the cache may lag the hub", log_tag
            )
        except Exception:  # pragma: no cover - refresh is best-effort
            self._log.exception("[%s] post-sync re-read failed", log_tag)

    def sync_device(
        self,
        *,
        baseline: Mapping[str, Any],
        edited: Mapping[str, Any],
        device_id: int,
        progress_callback: Callable[..., None] | None = None,
        allow_command_removal: bool = False,
        strict_preflight: bool = False,
    ) -> dict[str, Any]:
        """Device-scoped counterpart of :meth:`sync_activity`.

        Same orchestration (plan → stale pre-flight → serial ack-gated
        writes); the step handlers are shared, addressing the keymap
        primitives with the device id as the entity id.
        """
        device_id = int(device_id) & 0xFF

        def _progress(**payload: Any) -> None:
            if callable(progress_callback):
                progress_callback(**payload)

        if not self.can_issue_commands():
            return {"status": "failed", "failed_at": "unavailable",
                    "message": "The hub is not reachable (the Sofabaton app may be connected)."}

        try:
            plan = build_device_sync_plan(
                baseline, edited, device_id,
                allow_command_removal=allow_command_removal,
                hub_version=self.hub_version,
            )
        except ValueError as err:
            return {"status": "failed", "failed_at": "plan", "message": str(err)}

        if not plan:
            return {"status": "success", "completed_steps": 0, "total_steps": 0, "counters": {}}

        _progress(phase="stale_check", message="Checking the device hasn't changed…",
                  completed_steps=0, total_steps=len(plan), current_device_id=device_id)
        verdict, message = self._device_sync_preflight(
            baseline, device_id, strict=strict_preflight
        )
        if verdict is not None:
            return {"status": "failed", "failed_at": "stale_check",
                    "preflight": verdict, "message": message}

        self._begin_item_sync_tracking()
        failure, counters = self._walk_sync_plan(
            plan, progress=_progress, context={"current_device_id": device_id}
        )
        if failure is not None:
            return failure
        total = len(plan)

        # See sync_activity: "completed" waits for the settle window, and
        # step_kind is cleared so the merge in progress consumers cannot
        # carry the last write step's kind into this stage.
        _progress(phase="settling", message="Waiting for the hub to finish processing the changes…",
                  step_kind=None, step_device_id=None,
                  completed_steps=total, total_steps=total, current_device_id=device_id)
        # Re-ingest the device's structural detail so proxy state (and the
        # bundles assembled from it) reflect what was just written; settle
        # against the hub's asynchronous canonicalization (see helper).
        self._settle_post_sync_reread(
            lambda: _device_block_signature(self.backup_device(device_id, include_blobs=False)),
            log_tag="DEVICE_SYNC",
        )
        # Last, after the reads: the device's per-item sync (a renamed or
        # re-coded command reaches no remote without one, bench_333).
        if not self._sync_remotes_after_edit(device_id, plan, "device-sync"):
            self._log.warning("[DEVICE_SYNC] remote sync after dev=0x%02X was not sent", device_id & 0xFF)
        _progress(phase="completed", message="Synced to hub.", completed_steps=total,
                  total_steps=total, current_device_id=device_id)
        return {"status": "success", "completed_steps": total, "total_steps": total, "counters": counters}

    # ── Stale pre-flight ────────────────────────────────────────────────
    #
    # A single hub re-read can transiently disagree with reality (observed
    # live: a favorites fetch missing a slot the hub demonstrably has, and
    # the hub materializing derived keymap state on its own schedule), so a
    # mismatch is only trusted after consecutive re-reads keep disagreeing.
    _STALE_PREFLIGHT_ATTEMPTS = 3

    def _preflight_verdict(
        self,
        *,
        read_fresh: Callable[[], Any],
        signature: Callable[[Any], str],
        baseline_entity: Mapping[str, Any] | None,
        log_tag: str,
        entity_label: str,
    ) -> str | None:
        """Re-read the entity and compare: ``None`` when it still matches
        the baseline, ``"changed"`` when consecutive re-reads disagree with
        it, ``"unreadable"`` when the hub did not answer, ``"incomplete"``
        when the re-read came back partial. The lenient callers treat the
        last two as "proceed"; the strict ones (a batch, phase 4 decision
        5) treat them as failures."""

        baseline_signature = signature(baseline_entity)
        fresh_signature = None
        for attempt in range(self._STALE_PREFLIGHT_ATTEMPTS):
            if attempt:
                time.sleep(1.0)
            fresh = read_fresh()
            if not isinstance(fresh, Mapping):
                self._log.warning(
                    "[%s] stale preflight: %s could not be re-read", log_tag, entity_label
                )
                return "unreadable"
            if fresh.get("complete") is False:
                self._log.warning(
                    "[%s] stale preflight: %s re-read was incomplete", log_tag, entity_label
                )
                return "incomplete"
            fresh_signature = signature(fresh)
            if fresh_signature == baseline_signature:
                if attempt:
                    self._log.info(
                        "[%s] stale preflight matched on re-read %d for %s (transient hub read)",
                        log_tag, attempt + 1, entity_label,
                    )
                return None
        self._log.warning(
            "[%s] stale preflight mismatch %s baseline=%s fresh=%s",
            log_tag, entity_label, baseline_signature, fresh_signature,
        )
        return "changed"

    @staticmethod
    def _preflight_failure(verdict: str | None, what: str, *, strict: bool) -> tuple[str | None, str | None]:
        """``(verdict, message)`` when the sync must stop, ``(None, None)`` to proceed."""

        if verdict == "changed":
            return verdict, f"This {what} changed on the hub after you loaded it."
        if verdict is None or not strict:
            return None, None
        if verdict == "unreadable":
            return verdict, f"The {what} could not be re-read from the hub before writing; nothing was written."
        return verdict, f"The {what} re-read was incomplete; nothing was written."

    def _device_sync_preflight(
        self, baseline: Mapping[str, Any], device_id: int, *, strict: bool
    ) -> tuple[str | None, str | None]:
        baseline_device = None
        for device in baseline.get("devices") or []:
            if int((device.get("device") or {}).get("device_id") or 0) == device_id:
                baseline_device = device
                break
        verdict = self._preflight_verdict(
            read_fresh=lambda: self.backup_device(device_id, include_blobs=False),
            signature=_device_block_signature,
            baseline_entity=baseline_device,
            log_tag="DEVICE_SYNC",
            entity_label=f"device=0x{device_id & 0xFF:02X}",
        )
        return self._preflight_failure(verdict, "device", strict=strict)

    def _activity_sync_preflight(
        self, baseline: Mapping[str, Any], activity_id: int, *, strict: bool
    ) -> tuple[str | None, str | None]:
        baseline_activity = None
        for activity in baseline.get("activities") or []:
            if int((activity.get("device") or {}).get("device_id") or 0) == activity_id:
                baseline_activity = activity
                break
        # Device pages from the session baseline and the live cache both
        # legitimize role-page slots — the hub can flip a BT device's page
        # between the two captures.
        role_page_ref = _role_page_reference(
            baseline, getattr(self.state, "button_details", None)
        )
        verdict = self._preflight_verdict(
            read_fresh=lambda: self.backup_activity(activity_id),
            signature=lambda entity: _activity_block_signature(
                entity, role_page_ref=role_page_ref
            ),
            baseline_entity=baseline_activity,
            log_tag="ACTIVITY_SYNC",
            entity_label=f"activity=0x{activity_id & 0xFF:02X}",
        )
        return self._preflight_failure(verdict, "activity", strict=strict)

    # ── Step dispatch ───────────────────────────────────────────────────

    def _dispatch_activity_sync_step(self, step: SyncStep) -> bool:
        handler = getattr(self, f"_sync_step_{step.kind}", None)
        if handler is None:
            self._log.warning("[ACTIVITY_SYNC] no handler for step kind=%s", step.kind)
            return False
        payload = step.payload
        try:
            return bool(handler(payload))
        except Exception:  # pragma: no cover - defensive; drivers log their own
            self._log.exception("[ACTIVITY_SYNC] step kind=%s raised", step.kind)
            return False

    # High-level id-based drivers (production code, exercised by restore /
    # the vendor-app-derived activity ops).

    def _sync_step_binding_write(self, payload: Mapping[str, Any]) -> bool:
        activity_id = int(payload["activity_id"])
        device_id = int(payload["device_id"])
        command_id = int(payload["command_id"])
        lp_dev = int(payload.get("long_press_device_id") or 0) or None
        lp_cmd = int(payload.get("long_press_command_id") or 0) or None
        # A macro-target binding stores device_id = the activity's own id and
        # command_id = the macro's button_id; follow any id the new-macro
        # allocator moved earlier in this run.
        remap = getattr(self, "_activity_sync_macro_id_remap", None) or {}
        if remap:
            if device_id == activity_id and (command_id & 0xFF) in remap:
                command_id = remap[command_id & 0xFF]
            if lp_dev == activity_id and lp_cmd is not None and (lp_cmd & 0xFF) in remap:
                lp_cmd = remap[lp_cmd & 0xFF]
        return self.command_to_button(
            activity_id,
            int(payload["button_id"]),
            device_id,
            command_id,
            long_press_device_id=lp_dev,
            long_press_command_id=lp_cmd,
            refresh_after_write=False,
        ) is not None

    def _sync_step_favorite_add(self, payload: Mapping[str, Any]) -> bool:
        return self.command_to_favorite(
            int(payload["activity_id"]),
            int(payload["device_id"]),
            int(payload["command_id"]),
            slot_id=int(payload.get("button_id") or 0) or None,
            refresh_after_write=False,
        ) is not None

    def _sync_step_favorite_delete(self, payload: Mapping[str, Any]) -> bool:
        activity_id = int(payload["activity_id"])
        button_id = int(payload["button_id"]) & 0xFF
        content = (_int(payload.get("device_id")) & 0xFF, _int(payload.get("command_id")) & 0xFF)
        if content[0] and content[1]:
            # When the baseline fav_id is demonstrably stale (absent from the
            # hub's live favorite ids), re-resolve the target by content so
            # the delete cannot land on a different favorite. Best-effort:
            # if the live read fails, fall back to the baseline id (the
            # pre-existing behavior).
            try:
                live = self._activity_sync_live_favorite_fav_ids(activity_id)
            except Exception:
                self._log.exception(
                    "[ACTIVITY_SYNC] favorite_delete: live fav-id read failed; using baseline id"
                )
                live = None
            if live is not None and button_id not in set(live.values()):
                resolved = live.get(content)
                if resolved is None:
                    self._log.info(
                        "[ACTIVITY_SYNC] favorite_delete: favorite (dev=0x%02X cmd=0x%02X) "
                        "already absent on the hub; nothing to delete",
                        content[0], content[1],
                    )
                    return True
                self._log.info(
                    "[ACTIVITY_SYNC] favorite_delete: baseline fav_id 0x%02X is stale; "
                    "resolved (dev=0x%02X cmd=0x%02X) to live fav_id 0x%02X",
                    button_id, content[0], content[1], resolved,
                )
                button_id = resolved & 0xFF
        return self.delete_favorite(
            activity_id, button_id, refresh_after_write=False
        ) is not None

    def _sync_step_favorite_order(self, payload: Mapping[str, Any]) -> bool:
        # The desired order covers the whole quick-access namespace. Favorite
        # entries are carried as content and resolved to the hub's *current*
        # fav_ids (which now include any favorites added earlier in this sync,
        # so add-then-reorder positions the new favorite too). Macro entries
        # carry a hub key id — the baseline id for surviving macros, or the
        # editor's proposal for macros written NEW earlier in this run, which
        # must follow the id the allocator actually assigned.
        activity_id = int(payload["activity_id"])
        entries: list[Mapping[str, Any]] = []
        raw_entries = payload.get("order")
        if raw_entries is None:
            # Legacy favorites-only payload shape.
            for pair in payload.get("order_content") or []:
                if isinstance(pair, (list, tuple)) and len(pair) >= 2:
                    entries.append(
                        {"kind": "favorite", "device_id": pair[0], "command_id": pair[1]}
                    )
        else:
            entries = [entry for entry in raw_entries if isinstance(entry, Mapping)]
        fav_id_by_content = self._activity_sync_current_favorite_fav_ids(activity_id)
        remap = getattr(self, "_activity_sync_macro_id_remap", None) or {}
        session_ids = set(getattr(self, "_activity_sync_session_key_ids", ()) or ())
        order: list[int] = []
        for entry in entries:
            if str(entry.get("kind") or "favorite") == "macro":
                key_id = _int(entry.get("button_id")) & 0xFF
                resolved = remap.get(key_id, key_id)
                if entry.get("new") and resolved not in session_ids:
                    # The new-macro write never landed (or was skipped); a
                    # sort entry for a nonexistent key would be rejected.
                    self._log.warning(
                        "[ACTIVITY_SYNC] favorite_order: new macro id 0x%02X was never "
                        "allocated this run; leaving it out of the order",
                        key_id,
                    )
                    continue
                order.append(resolved)
                continue
            content = (_int(entry.get("device_id")) & 0xFF, _int(entry.get("command_id")) & 0xFF)
            fav_id = fav_id_by_content.get(content)
            if fav_id is None:
                # Leaving it out would write an order table without it, and a
                # favorite without a slot is invisible on the remote.
                self._log.warning(
                    "[ACTIVITY_SYNC] favorite_order: favorite (dev=0x%02X cmd=0x%02X) "
                    "is not on the hub; not writing a partial order",
                    content[0], content[1],
                )
                return False
            order.append(fav_id)
        if not order:
            # Nothing resolvable — no reorder to perform.
            return True
        return self.reorder_favorites(activity_id, order, refresh_after_write=False) is not None

    def _activity_sync_current_favorite_fav_ids(self, activity_id: int) -> dict[tuple[int, int], int]:
        """Map favorite content ``(device_id, command_id)`` → the hub's current
        fav_id. Re-reads the activity keymap synchronously so favorites added
        earlier in this sync are visible with their hub-assigned ids. The
        refresh must complete before returning: an in-flight mapping burst
        collides with the 0x0162 order request ``reorder_favorites`` sends
        next and the hub drops the overlapped request (observed live on X1,
        2026-07-11)."""
        act_lo = activity_id & 0xFF
        self.clear_entity_cache(act_lo, clear_buttons=True, clear_favorites=True)
        if not self._fetch_and_wait(
            f"buttons:{act_lo}",
            lambda: self.get_buttons_for_entity(act_lo, fetch_if_missing=True),
            lambda: act_lo in self.state.buttons,
            timeout=10.0,
        ):
            # The cache was just cleared: an empty map here would read as
            # "no favorites" and every caller would act on it (skip a
            # delete, write an order table without the favorites, allocate
            # a macro id blind). Raise, and let nothing cache it.
            raise RuntimeError(
                f"the keymap of activity 0x{act_lo:02X} could not be re-read"
            )
        mapping: dict[tuple[int, int], int] = {}
        state = getattr(self, "state", None)
        slots = state.get_activity_favorite_slots(act_lo) if state is not None else []
        for slot in slots or []:
            content = (_int(slot.get("device_id")) & 0xFF, _int(slot.get("command_id")) & 0xFF)
            mapping.setdefault(content, _int(slot.get("button_id")) & 0xFF)
        return mapping

    def _sync_step_member_replay(self, payload: Mapping[str, Any]) -> bool:
        # BUG #8: the plan carries the editor's "Set input" choice as the
        # input's command id; without it add_device_to_activity writes the
        # from-scratch 0xC5 power-on row with duration 0 (no input).
        raw_input_cmd = payload.get("input_cmd_id")
        return self.add_device_to_activity(
            int(payload["activity_id"]),
            int(payload["device_id"]),
            input_cmd_id=None if raw_input_cmd is None else int(raw_input_cmd),
        ) is not None

    def _sync_step_idle_behavior(self, payload: Mapping[str, Any]) -> bool:
        return bool(self.set_idle_behavior(int(payload["device_id"]), int(payload["mode"])))

    def _sync_step_remote_sync(self, payload: Mapping[str, Any]) -> bool:
        return bool(self.request_activity_mapping(int(payload["activity_id"])))

    # The builders below (delete, macro write) are bench-validated on live
    # X1 + X1S hubs at BOTH scopes — see live-hub-testing.md "Validated:
    # device-edit write flows" and "Validated: activity-edit engine
    # emissions".

    def _sync_step_binding_delete(self, payload: Mapping[str, Any]) -> bool:
        return self._activity_sync_delete_key(
            int(payload["activity_id"]), int(payload["button_id"])
        )

    def _sync_step_macro_delete(self, payload: Mapping[str, Any]) -> bool:
        activity_id = int(payload["activity_id"])
        button_id = int(payload["button_id"]) & 0xFF
        if activity_id >= ACTIVITY_ID_BASE:
            # Shared namespace guard: if this id currently names a live
            # FAVORITE, the bundle's macro id was stale and the 0x0210 delete
            # would destroy that favorite. Skip instead — a leftover macro
            # row is recoverable; a deleted favorite is not. Best-effort: a
            # failed live read falls through to the delete (pre-existing
            # behavior).
            try:
                live = self._activity_sync_live_favorite_fav_ids(activity_id)
            except Exception:
                self._log.exception(
                    "[ACTIVITY_SYNC] macro_delete: live fav-id read failed; deleting without the guard"
                )
                live = None
            if live and button_id in set(live.values()):
                self._log.warning(
                    "[ACTIVITY_SYNC] macro_delete: id 0x%02X is a live favorite on "
                    "act=0x%02X; skipping the delete to protect it",
                    button_id, activity_id & 0xFF,
                )
                return True
        return self._activity_sync_delete_key(activity_id, button_id)

    def _sync_step_macro_write(self, payload: Mapping[str, Any]) -> bool:
        entity_id = int(payload["activity_id"])
        button_id = int(payload["button_id"])
        if entity_id < ACTIVITY_ID_BASE:
            return self._device_sync_macro_write(entity_id, button_id, payload)
        if payload.get("new"):
            # BUG #5: the proposed id came from the editor's renumbered client
            # view; favorites and macro shortcuts share one fav-id namespace on
            # the hub, so writing at an occupied id silently overwrites a
            # favorite. Allocate against live hub occupancy instead.
            allocated = self._activity_sync_allocate_macro_button_id(entity_id, button_id)
            if allocated is None:
                self._log.warning(
                    "[ACTIVITY_SYNC] macro_write: no free quick-access id on act=0x%02X",
                    entity_id & 0xFF,
                )
                return False
            if allocated != (button_id & 0xFF):
                self._log.info(
                    "[ACTIVITY_SYNC] macro_write: proposed id 0x%02X is occupied on the "
                    "hub; allocated 0x%02X instead",
                    button_id & 0xFF, allocated,
                )
                remap = getattr(self, "_activity_sync_macro_id_remap", None)
                if remap is None:
                    remap = self._activity_sync_macro_id_remap = {}
                remap[button_id & 0xFF] = allocated
                button_id = allocated
            session_ids = getattr(self, "_activity_sync_session_key_ids", None)
            if session_ids is None:
                session_ids = self._activity_sync_session_key_ids = set()
            session_ids.add(button_id & 0xFF)
        key_sequence = self._macro_key_sequence_from_steps(payload.get("steps") or [])
        label_slot = self._activity_sync_macro_label_slot(entity_id, button_id)
        label = _power_macro_label(button_id) or str(payload.get("name") or "")
        wire = build_macro_save_payload(
            activity_id=entity_id & 0xFF,
            key_id=button_id & 0xFF,
            key_sequence=key_sequence,
            label=label,
            hub_version=self.hub_version,
            label_slot=label_slot,
        )
        return self._send_paged_macro_save(payload=wire, macro_button=button_id & 0xFF) is not None

    def _device_sync_macro_write(self, device_id: int, button_id: int, payload: Mapping[str, Any]) -> bool:
        """Device-scope macro write (incl. the 198/199 power sequences).

        Devices use the OP_3212 create-step write that device create and
        restore already exercise (paged past 18 rows on X1S/X2, 21 on
        X1), not the activity macro save. Step
        rows default the device byte to the device itself and the 48-bit
        button code to the synthetic command code; a ``command_id == 0xFF``
        row is the firmware's delay sentinel (all head bytes 0xFF).
        """
        dev_lo = device_id & 0xFF
        step_records = bytearray()
        for step in payload.get("steps") or []:
            if not isinstance(step, Mapping):
                continue
            command_id = int(step.get("command_id") or 0) & 0xFF
            if command_id == 0xFF:
                step_records += build_macro_step_record(
                    device_id=0xFF,
                    command_id=0xFF,
                    fid=0xFFFFFFFFFFFF,
                    duration=0xFF,
                    delay=int(step.get("delay", 0xFF)) & 0xFF,
                )
                continue
            step_device = int(step.get("device_id") or 0) & 0xFF or dev_lo
            fid = int(step.get("button_code") or 0) or synthesize_command_code(command_id)
            step_records += build_macro_step_record(
                device_id=step_device,
                command_id=command_id,
                fid=fid,
                duration=int(step.get("duration", 0)) & 0xFF,
                delay=int(step.get("delay", 0xFF)) & 0xFF,
            )
        steps = build_macro_steps(
            hub_version=self.hub_version,
            device_id=dev_lo,
            key_id=button_id & 0xFF,
            label=_power_macro_label(button_id) or str(payload.get("name") or ""),
            step_records=bytes(step_records),
        )
        self.reset_ack_queues()
        result = run_create_sequence(self, steps)
        return bool(result.success)

    def _activity_sync_macro_label_slot(self, activity_id: int, button_id: int) -> bytes | None:
        if (button_id & 0xFF) not in _POWER_MACRO_BUTTON_IDS:
            return None
        getter = getattr(self, "get_cached_macro_records", None)
        if not callable(getter):
            return None
        for record in getter(activity_id):
            if (getattr(record, "key_id", 0) & 0xFF) == (button_id & 0xFF):
                label = str(getattr(record, "label", "") or "")
                if not label.startswith("POWER_"):
                    # A power slot without a POWER_* label was written by
                    # the integration's own nameless-macro bug (#263). It
                    # is a from-scratch zero-padded slot with no vendor
                    # metadata to round-trip, so rebuild it from the
                    # canonical label instead of re-saving the corruption.
                    return None
                slot = getattr(record, "raw_label_slot", b"")
                return bytes(slot) if slot else None
        return None

    def _sync_step_inputs_write(self, payload: Mapping[str, Any]) -> bool:
        """Append the editor's new input entries to a device's inputs page.

        "Set input" in an activity's power-on sequence may pick a command
        the device does not list as an input yet; the editor then appends
        an entry to the device's ``input_record``. This step makes the hub
        agree, in the order the restore path uses:

        1. a device that was never configured for inputs (``input_mode``
           0: the hub rejects every inputs request for it) gets its head
           record rewritten with ``input_mode`` 1 (direct inputs), the same
           record write a rename uses;
        2. the hub's own record is read and the new entries are appended to
           it, so the control-key and favorite rows and every existing
           entry are written back as the hub holds them;
        3. the family-0x46 page is written and read back; the step fails
           when the hub's record does not carry the new entries.

        Only an append is written. Activities address an input by its
        position in this list, so a removal or a reorder here would
        silently re-point the other activities' input steps; those edits
        (a deleted command's entry stays on the page) remain the documented
        limitation and are a logged no-op.
        """

        dev_lo = int(payload.get("device_id") or 0) & 0xFF
        if not dev_lo:
            return False
        # The edit's list order is the list: never sort by ``input_index``,
        # the entry's opaque ordinal byte (issue #340).
        desired = [dict(row) for row in payload.get("entries") or [] if isinstance(row, Mapping)]
        desired_ids = [int(row.get("command_id") or 0) & 0xFF for row in desired]

        device = self.state.entities("device").get(dev_lo)
        raw = device.get("raw_body") if isinstance(device, dict) else None
        if not isinstance(raw, (bytes, bytearray)):
            self._log.warning("[ACTIVITY_SYNC] inputs_write: no record body for dev=0x%02X", dev_lo)
            return False
        try:
            config = parse_device_record(bytes(raw), hub_version=self.hub_version, entity_kind="device")
        except (ValueError, TypeError):
            self._log.exception("[ACTIVITY_SYNC] inputs_write: could not parse record dev=0x%02X", dev_lo)
            return False

        live: dict[str, Any] | None = None
        if config.is_input_configured:
            # A configured device may still hold no page at all (a source-list
            # device nobody gave a source answers a bare 0x07): that is an
            # empty page to append to. Only an unanswered request stops the
            # step; without the hub's record an append could drop the entries
            # it holds.
            fetched = self.fetch_device_input_record(dev_lo, absent_as_empty=True)
            if not isinstance(fetched, dict):
                self._log.warning("[ACTIVITY_SYNC] inputs_write: could not read the inputs page dev=0x%02X", dev_lo)
                return False
            live = dict(fetched)
        live_entries = [dict(row) for row in (live or {}).get("entries") or [] if isinstance(row, Mapping)]
        live_ids = [int(row.get("command_id") or 0) & 0xFF for row in live_entries]

        if desired_ids[: len(live_ids)] != live_ids:
            self._log.info(
                "[ACTIVITY_SYNC] inputs_write dev=0x%02X: not an append (hub %s, edit %s); "
                "leaving the hub's inputs page as it is",
                dev_lo, live_ids, desired_ids,
            )
            return True
        added = desired[len(live_ids):]
        if not added:
            return True

        if not config.is_input_configured:
            try:
                configured = replace(config, input_mode=1, device_id=dev_lo)
                body = build_device_create_payload(configured, hub_version=self.hub_version)
            except (ValueError, TypeError):
                self._log.exception("[ACTIVITY_SYNC] inputs_write: could not rebuild record dev=0x%02X", dev_lo)
                return False
            self.reset_ack_queues()
            result = run_create_sequence(self, [CreateStep(
                label=f"inputs-mode[dev=0x{dev_lo:02X}]",
                family=FAMILY_DEVICE_UPDATE,
                payload=body,
                ack_opcode=ACK_OPCODE_STATUS,
                ack_first_byte=ACK_STATUS_BYTE_OK,
            )])
            if not result.success:
                self._log.warning("[ACTIVITY_SYNC] inputs_write: hub rejected the input mode dev=0x%02X", dev_lo)
                return False
            if isinstance(device, dict):
                device["raw_body"] = body[3:]
                device["input_mode"] = 1
                device["inputs_configured"] = True

        record = dict(live or {})
        next_ordinal = max((int(row.get("input_index", 0) or 0) for row in live_entries), default=0)
        entries = list(live_entries)
        for row in added:
            next_ordinal += 1
            entries.append({**row, "input_index": next_ordinal})
        record["entries"] = entries
        page, count = self._restore_input_payload(
            device_id=dev_lo,
            input_record=record,
            inputs=[],
            map_command_id=lambda value: (int(value) & 0xFF) or None if value is not None else None,
        )
        if page is None or count != len(entries):
            self._log.warning("[ACTIVITY_SYNC] inputs_write: could not build the inputs page dev=0x%02X", dev_lo)
            return False
        self.reset_ack_queues()
        result = run_create_sequence(self, [CreateStep(
            label=f"inputs dev=0x{dev_lo:02X} count={count}",
            family=FAMILY_INPUTS,
            payload=page,
            ack_opcode=ACK_OPCODE_STATUS,
            ack_first_byte=ACK_STATUS_BYTE_OK,
        )])
        if not result.success:
            self._log.warning("[ACTIVITY_SYNC] inputs_write: hub rejected the inputs page dev=0x%02X", dev_lo)
            return False

        written = self.fetch_device_input_record(dev_lo)
        written_ids = [
            int(row.get("command_id") or 0) & 0xFF
            for row in (written or {}).get("entries") or []
            if isinstance(row, Mapping)
        ] if isinstance(written, dict) else []
        if written_ids != [int(row.get("command_id") or 0) & 0xFF for row in entries]:
            self._log.warning(
                "[ACTIVITY_SYNC] inputs_write: the hub's inputs page reads back %s, expected %s (dev=0x%02X)",
                written_ids, [int(row.get("command_id") or 0) & 0xFF for row in entries], dev_lo,
            )
            return False
        self.state.device_input_records[dev_lo] = dict(written)
        self._log.info("[ACTIVITY_SYNC] inputs_write dev=0x%02X: %d input(s) added, %d on the page",
                       dev_lo, len(added), len(entries))
        return True

    def _sync_step_command_rename(self, payload: Mapping[str, Any]) -> bool:
        """Rename a command in place via a full ``0x0E`` record rewrite.

        The record carries the label slot next to the payload, so a rename is
        the same in-place overwrite with a changed label and the command's
        *current* payload preserved. The command-list fetch does not carry the
        payload bytes, so fetch the single command's blob, strip its replay
        tail (the write path recomputes the body checksum), and rewrite with
        the new name and the code/type read from ``state.command_metadata``.
        Bench-validated on X1 + X1S (see live-hub-testing.md "Command rename
        rides the same record write").
        """
        device_id = int(payload.get("device_id") or 0)
        command_id = int(payload.get("command_id") or 0)
        dev_lo = device_id & 0xFF
        cmd_lo = command_id & 0xFF
        new_name = str(payload.get("name") or "").strip()
        if not dev_lo or not cmd_lo or not new_name:
            self._log.warning("[DEVICE_SYNC] command_rename: missing device/command id or name")
            return False

        meta = (self.state.command_metadata.get(dev_lo) or {}).get(cmd_lo)
        if not isinstance(meta, Mapping):
            self._log.warning(
                "[DEVICE_SYNC] command_rename: no cached record metadata dev=0x%02X cmd=0x%02X",
                dev_lo, cmd_lo,
            )
            return False

        library_data = self._fetch_command_library_data(dev_lo, cmd_lo)
        if not library_data:
            self._log.warning(
                "[DEVICE_SYNC] command_rename: could not read current payload dev=0x%02X cmd=0x%02X",
                dev_lo, cmd_lo,
            )
            return False

        result = self.overwrite_command_payload(
            device_id=dev_lo,
            command_id=cmd_lo,
            command_name=new_name,
            library_type=int(meta.get("library_type", 0x0D)) & 0xFF,
            library_data=library_data,
            button_code=int(meta.get("button_code", 0)) & 0xFFFFFFFFFFFF,
        )
        if not isinstance(result, dict) or result.get("status") != "success":
            self._log.warning(
                "[DEVICE_SYNC] command_rename: hub rejected dev=0x%02X cmd=0x%02X", dev_lo, cmd_lo,
            )
            return False
        return True

    def _fetch_command_library_data(self, dev_lo: int, cmd_lo: int) -> bytes | None:
        """Read one command's stored payload bytes (replay tail stripped).

        The tail is the replay checksum the dump appends; the record-write
        path recomputes the body checksum, so it must not be written back.
        """
        dump = self.request_ir_command_dump(dev_lo, command_id=cmd_lo, timeout=10.0)
        for command in (dump or {}).get("commands", []):
            if int(command.get("command_id", -1)) & 0xFF != cmd_lo:
                continue
            blob_hex = str(command.get("ir_blob_hex") or "").strip()
            if not blob_hex:
                return None
            body, _tail = split_play_blob_tail(bytes.fromhex(blob_hex))
            return body or None
        return None

    def _sync_step_command_add(self, payload: Mapping[str, Any]) -> bool:
        """Create a brand-new command record on a device (family ``0x0E``).

        Backs the live editor's add-command dialog: the row never existed on
        the hub, so this persists a fresh record at the provisional command
        id the frontend allocated (the persist path's allocator re-validates
        it against live occupancy from the sync pre-flight's command-list
        fetch). Byte resolution by payload shape:

        * descriptive IR (``decoded.class == "ir"``) — synthesized from the
          descriptor via :func:`build_descriptive_ir_blob_body` (whitespace
          normalization, ``P:`` validation, DenonK canonicalization, writer
          trailing nulls) and saved through :meth:`persist_ir_blob` — the
          exact path the bench-validated ``persist_ir_blob`` service uses,
          including the family-0x61 sort registration.
        * other decoded classes — re-encoded and round-trip-verified via
          :meth:`_edited_command_data_hex`; the record's opaque trailer was
          cloned from a template command on the same device by the dialog.
        * raw hex — ``data_hex`` verbatim.

        Non-IR records need a ``library_type``: a structured ``wifi_ip``
        command names its own (request text or URL record), a row whose
        ``restore_data`` carries one uses it (an RF code), every other one
        is cloned from the cached record metadata of an existing command on
        the same device (a device's commands share one codec) — refuse
        rather than guess when absent. No
        canonical ``button_code`` is asserted; the hub assigns one on accept,
        and the sync epilogue's command-list refresh picks it up.
        """
        device_id = int(payload.get("device_id") or 0)
        command_id = int(payload.get("command_id") or 0)
        dev_lo = device_id & 0xFF
        cmd_lo = command_id & 0xFF
        if not dev_lo or not cmd_lo:
            self._log.warning("[DEVICE_SYNC] command_add: missing device/command id")
            return False

        restore_data = payload.get("restore_data")
        if not isinstance(restore_data, Mapping):
            self._log.warning(
                "[DEVICE_SYNC] command_add: no restore_data dev=0x%02X cmd=0x%02X",
                dev_lo, cmd_lo,
            )
            return False
        restore_data = dict(restore_data)
        command_name = str(payload.get("command_name") or "").strip() or f"Command {cmd_lo}"

        decoded = restore_data.get("decoded")
        decoded_class = (
            str(decoded.get("class") or "").strip().lower()
            if isinstance(decoded, Mapping)
            else ""
        )

        if decoded_class == "ir":
            descriptor = str((decoded.get("fields") or {}).get("descriptor") or "")
            try:
                blob = build_descriptive_ir_blob_body(descriptor)
            except ValueError:
                self._log.exception(
                    "[DEVICE_SYNC] command_add: invalid IR descriptor dev=0x%02X cmd=0x%02X",
                    dev_lo, cmd_lo,
                )
                return False
            try:
                result = self.persist_ir_blob(
                    device_id=dev_lo,
                    command_name=command_name,
                    blob=blob,
                    command_id=cmd_lo,
                )
            except ValueError:
                self._log.exception(
                    "[DEVICE_SYNC] command_add: persist refused dev=0x%02X cmd=0x%02X",
                    dev_lo, cmd_lo,
                )
                return False
            if not isinstance(result, dict) or result.get("status") != "success":
                self._log.warning(
                    "[DEVICE_SYNC] command_add: hub rejected dev=0x%02X cmd=0x%02X",
                    dev_lo, cmd_lo,
                )
                return False
            return True

        try:
            edited_hex = self._edited_command_data_hex(restore_data, cmd_lo)
        except ValueError:
            self._log.exception(
                "[DEVICE_SYNC] command_add: payload re-encode failed dev=0x%02X cmd=0x%02X",
                dev_lo, cmd_lo,
            )
            return False
        data_hex = edited_hex if edited_hex is not None else str(restore_data.get("data_hex") or "").strip()
        if not data_hex:
            self._log.warning(
                "[DEVICE_SYNC] command_add: empty payload dev=0x%02X cmd=0x%02X",
                dev_lo, cmd_lo,
            )
            return False
        try:
            library_data = bytes.fromhex(data_hex.replace("0x", "").replace(" ", "").strip())
        except ValueError:
            self._log.warning(
                "[DEVICE_SYNC] command_add: payload is not valid hex dev=0x%02X cmd=0x%02X",
                dev_lo, cmd_lo,
            )
            return False

        library_type: int | None = _wifi_ip_record_type(restore_data)
        if library_type is None and restore_data.get("library_type") is not None:
            # The row names its own record type (an RF code added to a
            # device whose first command may be IR).
            library_type = int(restore_data["library_type"]) & 0xFF
        if library_type is None:
            for meta in (self.state.command_metadata.get(dev_lo) or {}).values():
                if isinstance(meta, Mapping) and meta.get("library_type") is not None:
                    library_type = int(meta.get("library_type", 0)) & 0xFF
                    break
        if library_type is None:
            # First command on a device created empty (Hub tab "Add
            # device"): nothing to clone, so use the device's class code.
            # Every captured record carries library_type == class code
            # (0x03 BT, 0x0A Roku, 0x0D IR, 0x1A Hue, 0x1B Sonos, 0x1C IP).
            library_type = self._device_class_code_for_command_add(dev_lo)
            if library_type is not None:
                self._log.info(
                    "[DEVICE_SYNC] command_add: dev=0x%02X has no commands yet; "
                    "library_type 0x%02X taken from the device class",
                    dev_lo, library_type,
                )
        if library_type is None:
            self._log.warning(
                "[DEVICE_SYNC] command_add: no cached record metadata on dev=0x%02X "
                "to clone a library_type from and no device class code known",
                dev_lo,
            )
            return False

        try:
            result = self.persist_command_record(
                device_id=dev_lo,
                command_name=command_name,
                library_type=library_type,
                command_data=library_data,
                command_code=0,
                command_id=cmd_lo,
            )
        except ValueError:
            self._log.exception(
                "[DEVICE_SYNC] command_add: persist refused dev=0x%02X cmd=0x%02X",
                dev_lo, cmd_lo,
            )
            return False
        if not isinstance(result, dict) or result.get("status") != "success":
            self._log.warning(
                "[DEVICE_SYNC] command_add: hub rejected dev=0x%02X cmd=0x%02X",
                dev_lo, cmd_lo,
            )
            return False
        # persist_command_record (unlike persist_ir_blob) does not register
        # the new command in the device's family-0x61 display-sort table;
        # without a slot the command plays fine but stays off the remote's
        # device-browse screen. Best-effort, same as the IR path.
        self._register_command_in_device_sort(
            dev_lo=dev_lo,
            new_command_id=cmd_lo,
            ack_timeout=5.0,
        )
        return True

    def _sync_step_command_payload(self, payload: Mapping[str, Any]) -> bool:
        """Overwrite one command's payload in place (family-0x0E record write).

        Backs live command-payload editing: the user fetched a command's blob
        on demand, edited it, and the device Sync folds the change in here. The
        in-place overwrite is bench-validated on X1 + X1S (see
        live-hub-testing.md "Validated: in-place command-payload overwrite").

        Resolves the final bytes exactly like the restore path: a structured
        edit (``decoded.edited``) is re-encoded and round-trip-verified via
        :meth:`_edited_command_data_hex`; a raw-hex edit uses ``data_hex``. The
        preserved ``button_code`` / ``library_type`` come from
        ``state.command_metadata`` (populated by the command-list fetch the
        sync pre-flight runs), so bindings / macros that reference the
        command's 48-bit code keep resolving. A structured ``wifi_ip`` edit
        names its own type instead (it may switch between request text and
        a URL record).
        """
        device_id = int(payload.get("device_id") or 0)
        command_id = int(payload.get("command_id") or 0)
        dev_lo = device_id & 0xFF
        cmd_lo = command_id & 0xFF
        if not dev_lo or not cmd_lo:
            self._log.warning("[DEVICE_SYNC] command_payload: missing device/command id")
            return False

        restore_data = payload.get("restore_data")
        if not isinstance(restore_data, Mapping):
            self._log.warning(
                "[DEVICE_SYNC] command_payload: no restore_data dev=0x%02X cmd=0x%02X",
                dev_lo, cmd_lo,
            )
            return False
        restore_data = dict(restore_data)

        try:
            edited_hex = self._edited_command_data_hex(restore_data, cmd_lo)
        except ValueError:
            self._log.exception(
                "[DEVICE_SYNC] command_payload: edited payload re-encode failed "
                "dev=0x%02X cmd=0x%02X", dev_lo, cmd_lo,
            )
            return False
        data_hex = edited_hex if edited_hex is not None else str(restore_data.get("data_hex") or "").strip()
        if not data_hex:
            self._log.warning(
                "[DEVICE_SYNC] command_payload: empty payload dev=0x%02X cmd=0x%02X",
                dev_lo, cmd_lo,
            )
            return False
        try:
            library_data = bytes.fromhex(data_hex.replace("0x", "").strip())
        except ValueError:
            self._log.warning(
                "[DEVICE_SYNC] command_payload: payload is not valid hex dev=0x%02X cmd=0x%02X",
                dev_lo, cmd_lo,
            )
            return False

        # Preserve the command's canonical code + codec so downstream bindings
        # and macros keep resolving. These are populated by the command-list
        # fetch the sync pre-flight already ran; refuse rather than guess a
        # button_code if they are somehow missing.
        meta = (self.state.command_metadata.get(dev_lo) or {}).get(cmd_lo)
        if not isinstance(meta, Mapping):
            self._log.warning(
                "[DEVICE_SYNC] command_payload: no cached record metadata for "
                "dev=0x%02X cmd=0x%02X (cannot preserve button_code)", dev_lo, cmd_lo,
            )
            return False
        button_code = int(meta.get("button_code", 0)) & 0xFFFFFFFFFFFF
        library_type = _wifi_ip_record_type(restore_data)
        if library_type is None:
            library_type = int(meta.get("library_type", 0x0D)) & 0xFF
        command_name = str(payload.get("command_name") or "").strip()
        if not command_name:
            labels, _ = self.get_commands_for_entity(dev_lo, fetch_if_missing=False)
            command_name = str(dict(labels).get(cmd_lo) or "").strip()

        result = self.overwrite_command_payload(
            device_id=dev_lo,
            command_id=cmd_lo,
            command_name=command_name,
            library_type=library_type,
            library_data=library_data,
            button_code=button_code,
        )
        if not isinstance(result, dict) or result.get("status") != "success":
            self._log.warning(
                "[DEVICE_SYNC] command_payload: hub rejected dev=0x%02X cmd=0x%02X",
                dev_lo, cmd_lo,
            )
            return False
        return True

    def _sync_step_activity_rename(self, payload: Mapping[str, Any]) -> bool:
        """Rename an activity in place via a full activity-row rewrite.

        Read-modify-write of the row the confirm/finalize opcode carries: the
        name field sits at a fixed offset (ASCII on X1, UTF-16BE on X1S/X2)
        and every other byte of the row is preserved, so only the label
        changes. Mirrors the confirm send the device-delete flow already uses.
        An ``icon`` / ``color_id`` in the payload rides the same row write.
        """
        activity_id = int(payload.get("activity_id") or 0)
        act_lo = activity_id & 0xFF
        new_name = str(payload.get("name") or "")
        icon = payload.get("icon")
        color_id = payload.get("color_id")
        if not act_lo:
            return False

        # Both builders take the new name directly (the X1 one re-encodes
        # the row, the X1S/X2 one patches the raw row); the cache follows
        # only once the hub has taken it.
        confirm_payload = self._build_activity_confirm_payload(
            act_lo,
            name=new_name,
            icon=int(icon) if icon is not None else None,
            color_id=int(color_id) if color_id is not None else None,
        )
        if confirm_payload is None:
            self._log.warning("[ACTIVITY_SYNC] activity_rename: no row for act=0x%02X", act_lo)
            return False

        confirm_opcode = (
            OP_ACTIVITY_ASSIGN_FINALIZE
            if self.hub_version in (HUB_VERSION_X1S, HUB_VERSION_X2)
            else OP_ACTIVITY_CONFIRM
        )
        outcome = self._status_exchange(
            "rename_confirm", confirm_opcode, confirm_payload, reset_acks=True
        )
        if outcome is not AckOutcome.acked:
            self._log.warning(
                "[ACTIVITY_SYNC] activity_rename: %s act=0x%02X", outcome.value, act_lo
            )
            return False
        activity = self.state.entities("activity").get(act_lo)
        if isinstance(activity, dict):
            activity["name"] = new_name
            raw_body = activity.get("raw_body")
            if (icon is not None or color_id is not None) and isinstance(raw_body, (bytes, bytearray)):
                activity["raw_body"] = patch_record_appearance(
                    bytes(raw_body),
                    hub_version=self.hub_version,
                    icon=int(icon) if icon is not None else None,
                    color_id=int(color_id) if color_id is not None else None,
                )
        rows = getattr(self, "_activity_row_payloads", None)
        if self.hub_version in (HUB_VERSION_X1S, HUB_VERSION_X2) and isinstance(rows, dict) and act_lo in rows:
            # The next write of this row (a later rename, a confirm after a
            # device delete) patches the cached copy; keep it what the hub
            # now holds, or that write would put the old name and icon back.
            rows[act_lo] = confirm_payload
        return True

    def _sync_step_device_rename(self, payload: Mapping[str, Any]) -> bool:
        """Rename a device in place via a device-record update write.

        The device's cached record body is decoded to a full DeviceConfig,
        the name (and any brand, icon or color in the payload) is swapped, and the canonical write body is rebuilt and
        committed with FAMILY_DEVICE_UPDATE for the device's own id — the same
        record write the create flow ends with. Rebuilding through the
        parser/builder pair (rather than patching bytes) keeps every other
        field, the header framing, and the body checksum correct.
        """
        device_id = int(payload.get("device_id") or 0)
        dev_lo = device_id & 0xFF
        new_name = str(payload.get("name") or "")
        new_brand = payload.get("brand")
        if not dev_lo:
            return False

        device = self.state.entities("device").get(dev_lo)
        raw = device.get("raw_body") if isinstance(device, dict) else None
        if not isinstance(raw, (bytes, bytearray)):
            self._log.warning("[DEVICE_SYNC] device_rename: no record body for dev=0x%02X", dev_lo)
            return False

        try:
            config = parse_device_record(bytes(raw), hub_version=self.hub_version, entity_kind="device")
            renamed = replace(config, name=new_name, device_id=dev_lo)
            if new_brand is not None:
                # Managed Wifi Devices carry their command-config identity in
                # the brand slot; a rename refreshes it in the same rewrite.
                renamed = replace(renamed, brand=str(new_brand))
            if payload.get("icon") is not None:
                renamed = replace(renamed, icon=int(payload["icon"]) & 0xFF)
            if payload.get("color_id") is not None:
                renamed = replace(renamed, color_id=int(payload["color_id"]) & 0xFF)
            emitters = payload.get("emitters")
            if emitters is not None:
                # The X2's IR emitter routing (tail[19..21]); the planner
                # validated it, the RF-button byte included.
                extra_a, extra_b, extra_c = (int(value) & 0xFF for value in emitters)
                renamed = replace(renamed, extra_a=extra_a, extra_b=extra_b, extra_c=extra_c,
                                  extras_present=True)
            body = build_device_create_payload(renamed, hub_version=self.hub_version)
        except (ValueError, TypeError):
            self._log.exception("[DEVICE_SYNC] device_rename: could not rebuild record dev=0x%02X", dev_lo)
            return False

        step = CreateStep(
            label=f"device-rename[dev=0x{dev_lo:02X}]",
            family=FAMILY_DEVICE_UPDATE,
            payload=body,
            ack_opcode=ACK_OPCODE_STATUS,
            ack_first_byte=ACK_STATUS_BYTE_OK,
        )
        self.reset_ack_queues()
        result = run_create_sequence(self, [step])
        if not result.success:
            self._log.warning("[DEVICE_SYNC] device_rename: hub rejected dev=0x%02X", dev_lo)
            return False
        if isinstance(device, dict):
            device["name"] = new_name
            if new_brand is not None:
                device["brand"] = str(new_brand)
            # A later head-record step in the same plan (device_ip) rebuilds
            # from this cached body; keep it current so the writes compose.
            device["raw_body"] = body[3:]
        return True

    def _device_class_code_for_command_add(self, dev_lo: int) -> int | None:
        """Resolve a device's class code from proxy state for the codec byte."""

        devices = getattr(self.state, "devices", None)
        row = devices.get(dev_lo) if isinstance(devices, Mapping) else None
        if not isinstance(row, Mapping):
            return None
        raw = row.get("device_class_code")
        if raw is None:
            cls = normalize_device_class(row.get("device_class"))
            for code, name in DEVICE_CLASS_BY_CODE.items():
                if name == cls:
                    return int(code) & 0xFF
            return None
        try:
            return int(raw) & 0xFF
        except (TypeError, ValueError):
            return None

    def _sync_step_device_ip(self, payload: Mapping[str, Any]) -> bool:
        """Update a device's head IP address via a device-record update write.

        Same record-rewrite primitive as :meth:`_sync_step_device_rename`:
        decode the cached record body, swap ``ip_address`` (empty clears the
        tail IP marker), rebuild the canonical write body, and commit it with
        FAMILY_DEVICE_UPDATE for the device's own id.
        """
        device_id = int(payload.get("device_id") or 0)
        dev_lo = device_id & 0xFF
        new_ip = str(payload.get("ip_address") or "") or None
        if not dev_lo:
            return False

        device = self.state.entities("device").get(dev_lo)
        raw = device.get("raw_body") if isinstance(device, dict) else None
        if not isinstance(raw, (bytes, bytearray)):
            self._log.warning("[DEVICE_SYNC] device_ip: no record body for dev=0x%02X", dev_lo)
            return False

        try:
            config = parse_device_record(bytes(raw), hub_version=self.hub_version, entity_kind="device")
            # The app keeps ``channel`` (body[27]) equal to the last octet
            # of the head IP for the network head classes, and clears it
            # with the IP; mirror that so an editor-set IP leaves the
            # record the way the app would write it.
            updated = replace(
                config,
                ip_address=new_ip,
                channel=_channel_for_head_ip(new_ip, config.channel),
                device_id=dev_lo,
            )
            body = build_device_create_payload(updated, hub_version=self.hub_version)
        except (ValueError, TypeError):
            self._log.exception("[DEVICE_SYNC] device_ip: could not rebuild record dev=0x%02X", dev_lo)
            return False

        step = CreateStep(
            label=f"device-ip[dev=0x{dev_lo:02X}]",
            family=FAMILY_DEVICE_UPDATE,
            payload=body,
            ack_opcode=ACK_OPCODE_STATUS,
            ack_first_byte=ACK_STATUS_BYTE_OK,
        )
        self.reset_ack_queues()
        result = run_create_sequence(self, [step])
        if not result.success:
            self._log.warning("[DEVICE_SYNC] device_ip: hub rejected dev=0x%02X", dev_lo)
            return False
        if isinstance(device, dict):
            device["raw_body"] = body[3:]
        return True

    # ── In-place Wifi Command re-sync step drivers ───────────────────────
    #
    # These back the four step kinds new to build_wifi_inplace_plan. Each
    # frame is bench-validated on live X1 + X1S hubs — see
    # live-hub-testing.md "in-place wifi deploy" bench program (chunks 1–4).

    def _sync_step_command_delete(self, payload: Mapping[str, Any]) -> bool:
        """Delete one command slot from a device (bench chunk 2).

        Device-scoped reuse of the favorite/key delete frame:
        ``FAMILY_FAV_DELETE [dev, command_id]`` → ACK 0x0103, bare — no 0x65
        commit and no 0x61 sort rewrite. The hub cascades any favorite/binding
        that referenced the command, so no separate teardown is needed.
        """
        dev_lo = int(payload.get("device_id") or 0) & 0xFF
        cmd_lo = int(payload.get("command_id") or 0) & 0xFF
        if not dev_lo or not cmd_lo:
            return False
        self.reset_ack_queues()
        # The device-scoped delete runs a hub-side consistency sweep before
        # acking, and its latency scales with catalog size (observed live on
        # X1: 4.2 s on a 7-device catalog 2026-07-17, 5.1 s on a 10-device
        # catalog 2026-07-18, 12.1 s for the sibling key delete on an
        # 11-device catalog 2026-09-16). Same reason the family-0x09 device
        # delete waits 120 s.
        step = self._send_step(
            step_name=f"wifi-command-delete[dev=0x{dev_lo:02X} cmd=0x{cmd_lo:02X}]",
            family=FAMILY_FAV_DELETE,
            payload=bytes([dev_lo, cmd_lo]),
            ack_opcode=ACK_OPCODE_STATUS,
            timeout=_ACTIVITY_SYNC_DELETE_ACK_TIMEOUT,
        )
        return step.ok

    def _sync_step_command_sort_rewrite(self, payload: Mapping[str, Any]) -> bool:
        """Rewrite a device's family-0x61 display-sort table after command
        deletes.

        The hub keeps a deleted command's slot in the table (X2 bench
        2026-09-16), so mirror the app: re-read the table, drop the removed
        ids, keep the survivors in their existing order with every other
        surviving command folded in after them (the add path's policy), and
        renumber 1..n. A table that positions nothing (absent, or only
        0x00/0xFF sentinels) orders nothing and is left alone. Best-effort
        like the add-side registration: the deletes have already landed, a
        stale slot is cosmetic, so a failed rewrite is logged, not fatal.

        With an ``order`` (the user reordered the commands) the table is
        written in exactly that order instead, every other command the
        device holds following by id so none drops off the remote's device
        page, and a failed write fails the step: the user asked for it.
        All three remotes follow the table without a remote sync
        (command sort plan, gate C2).
        """
        dev_lo = int(payload.get("device_id") or 0) & 0xFF
        removed = {int(cid) & 0xFF for cid in payload.get("removed_command_ids") or []}
        if not dev_lo:
            return False
        if payload.get("order") is not None:
            return self._write_command_order(
                dev_lo, [int(cid) & 0xFF for cid in payload.get("order") or []], removed
            )
        table = self.fetch_device_key_sort(dev_lo) or {}
        pairs = sort_pairs_from_hex(str(table.get("msg_hex") or ""))
        if not any(cmd not in removed and 1 <= pos <= 0xFE for cmd, pos in pairs):
            self._log.info(
                "[DEVICE_SYNC] sort rewrite dev=0x%02X: table positions nothing; left alone",
                dev_lo,
            )
            return True
        known: set[int] = set()
        known.update(int(c) & 0xFF for c in (self.state.commands.get(dev_lo) or {}))
        known.update(int(c) & 0xFF for c in (self.state.command_metadata.get(dev_lo) or {}))
        new_pairs = rebuild_command_sort(pairs, known, removed=removed)
        try:
            steps = build_key_sort_steps(
                device_id=dev_lo,
                msg_hex=encode_command_sort_body(new_pairs).hex(),
                ack_timeout=5.0,
            )
        except ValueError as exc:
            self._log.warning("[DEVICE_SYNC] sort rewrite dev=0x%02X: could not build: %s", dev_lo, exc)
            return True
        self.reset_ack_queues()
        result = run_create_sequence(self, steps)
        if not result.success:
            self._log.warning(
                "[DEVICE_SYNC] sort rewrite %s dev=0x%02X (deleted command may keep a stale slot until the next reorder)",
                "rejected" if result.rejected else "timed out",
                dev_lo,
            )
            return True
        self.record_written_key_sort(dev_lo, new_pairs)
        bucket = self.state.command_metadata.setdefault(dev_lo, {})
        for cmd, pos in new_pairs:
            if cmd in bucket:
                bucket[cmd] = {**(bucket.get(cmd) or {}), "sort_id": pos}
        self._log.info(
            "[DEVICE_SYNC] sort rewrite dev=0x%02X: %d entries, removed %s",
            dev_lo, len(new_pairs), sorted(removed),
        )
        return True

    def _write_command_order(self, dev_lo: int, order: list[int], removed: set[int]) -> bool:
        """Write a device's display order: ``order`` first, then every other
        command the device holds by id, minus ``removed``; renumbered 1..n."""
        known: set[int] = set(order)
        known.update(int(c) & 0xFF for c in (self.state.commands.get(dev_lo) or {}))
        known.update(int(c) & 0xFF for c in (self.state.command_metadata.get(dev_lo) or {}))
        desired = [(cid, index + 1) for index, cid in enumerate(order)]
        new_pairs = rebuild_command_sort(desired, known, removed=removed)
        try:
            steps = build_key_sort_steps(
                device_id=dev_lo, msg_hex=encode_command_sort_body(new_pairs).hex(), ack_timeout=5.0
            )
        except ValueError as exc:
            self._log.warning("[DEVICE_SYNC] command order dev=0x%02X: could not build: %s", dev_lo, exc)
            return False
        self.reset_ack_queues()
        result = run_create_sequence(self, steps)
        if not result.success:
            self._log.warning(
                "[DEVICE_SYNC] command order %s dev=0x%02X",
                "rejected" if result.rejected else "timed out",
                dev_lo,
            )
            return False
        self.record_written_key_sort(dev_lo, new_pairs)
        bucket = self.state.command_metadata.setdefault(dev_lo, {})
        for cmd, pos in new_pairs:
            if cmd in bucket:
                bucket[cmd] = {**(bucket.get(cmd) or {}), "sort_id": pos}
        self._log.info("[DEVICE_SYNC] command order dev=0x%02X: %d entries written", dev_lo, len(new_pairs))
        return True

    def _sync_step_wifi_power_config(self, payload: Mapping[str, Any]) -> bool:
        """Rewrite a wifi device's POWER_ON/POWER_OFF command rows (chunk 1).

        A bare family-0x12 macro-row write for both buttons — no head write,
        no 0x41 enable, no activity write. The activity power macros resolve
        ``(dev, 0xC6)/(dev, 0xC7)`` through these device-side rows, so the
        rewrite propagates without touching any activity. An unset button is
        written as an empty row, never skipped: that clears a command set
        before, and the hub needs a POWER_ON row to track the device as on,
        or an activity off skips its POWER_OFF (#335).

        A device whose power was never set up (created without power
        commands: head power byte 0, idle mode 4 "no power key") ignores
        its power rows at activity start and stop. Setting a command on
        such a device first switches it to idle mode 1, the write the
        create path sends with power (bench_350, X1S 2026-12-27).
        """
        dev_lo = int(payload.get("device_id") or 0) & 0xFF
        if not dev_lo:
            return False
        wants_power = any(
            payload.get(key) is not None for key in ("power_on_command_id", "power_off_command_id")
        )
        if wants_power and self._wifi_power_needs_enable(dev_lo):
            if not self.set_idle_behavior(dev_lo, IDLE_BEHAVIOR_AUTO_OFF):
                return False
        ok = True
        for button_id, key in (
            (ButtonName.POWER_ON, "power_on_command_id"),
            (ButtonName.POWER_OFF, "power_off_command_id"),
        ):
            command_id = payload.get(key)
            body = self._build_device_power_binding_payload(
                device_id=dev_lo,
                button_id=button_id,
                command_id=None if command_id is None else int(command_id),
            )
            self.reset_ack_queues()
            step = self._send_step(
                step_name=f"wifi-power[dev=0x{dev_lo:02X} btn=0x{button_id:02X}]",
                family=0x12,
                payload=body,
                ack_opcode=0x0112,
                ack_first_byte=button_id,
                ack_fallback_opcodes=(ACK_OPCODE_STATUS,),
            )
            ok = ok and step.ok
        return ok

    def _wifi_power_needs_enable(self, dev_lo: int) -> bool:
        """Whether a Wifi device's power must be switched on before its rows count.

        The hub plays a device's power rows only while its idle mode has
        power (1-3); 4 means "no power key" and 0 "never set up". A Wifi
        device created without power commands is left at 4 (the X1S/X2 IP
        create, the X1 Roku create, and the ``wifi_mqtt`` profile restore
        alike). The head's power byte is no signal: it reads 1 on almost
        every device (``DeviceConfig.is_power_configured``). An idle mode
        that cannot be read leaves the device as it is: a guess must not
        replace a mode the user picked.
        """
        mode, known = self.get_idle_behavior(dev_lo, fetch_if_missing=False)
        if not known:
            mode, known = self.fetch_idle_behavior(dev_lo, force_refresh=False, timeout=3.0)
        if not known:
            self._log.warning(
                "[DEVICE_SYNC] wifi_power_config: idle mode of dev=0x%02X unknown; "
                "power rows written without switching its power on",
                dev_lo,
            )
            return False
        return mode is None or (int(mode) & 0xFF) not in (
            IDLE_BEHAVIOR_AUTO_OFF,
            IDLE_BEHAVIOR_ALWAYS_ON,
            IDLE_BEHAVIOR_STAY_ON,
        )

    def _sync_step_wifi_input_config(self, payload: Mapping[str, Any]) -> bool:
        """Rewrite a wifi device's input record in place (bench chunk 1).

        Re-runs the create path's input configuration with the new ordered
        input list; activities are untouched (their (dev,0xC5) ordinal steps
        keep meaning "position N of this list"). An empty desired list is a
        no-op: the create helper has no clear form, and with every activity
        ordinal at 0 the stale record entries are unreachable.
        """
        dev_lo = int(payload.get("device_id") or 0) & 0xFF
        if not dev_lo:
            return False
        input_command_ids = [int(c) for c in payload.get("input_command_ids") or []]
        if not input_command_ids:
            self._log.info(
                "[DEVICE_SYNC] wifi_input_config: empty input list dev=0x%02X — "
                "leaving the stale record (no clear form; ordinals are 0)",
                dev_lo,
            )
            return True
        labels = {
            int(k): str(v) for k, v in (payload.get("labels") or {}).items()
        }
        max_id = max(input_command_ids)
        command_defs = [
            {
                "display_name": labels.get(cid, f"Command {cid}"),
                "press_type": "short",
                "command_index": cid - 1,
            }
            for cid in range(1, max_id + 1)
        ]
        device = self.state.entities("device").get(dev_lo) or {}
        return bool(
            self._apply_wifi_input_configuration(
                device_id=dev_lo,
                device_name=str(device.get("name") or ""),
                ip_address=self.get_routed_local_ip(),
                brand_name=str(device.get("brand") or "m3tac0de"),
                commands=command_defs,
                input_command_ids=input_command_ids,
            )
        )

    def _sync_step_membership_remove(self, payload: Mapping[str, Any]) -> bool:
        """Remove a device from one activity by rewriting the activity's
        POWER_ON macro without the device's rows (bench chunk 3).

        The firmware cascades the rest: it strips the device from POWER_OFF,
        the member table, and its bindings/favorites. The raw label slot must
        be preserved verbatim or the save is rejected 0x0c. A no-op (device
        already absent from POWER_ON) succeeds without a write.
        """
        dev_lo = int(payload.get("device_id") or 0) & 0xFF
        act_lo = int(payload.get("activity_id") or 0) & 0xFF
        if not dev_lo or not act_lo:
            return False
        # One scope over the POWER_ON readback AND the subsequent macro
        # save: the read-modify-write must not let another exchange (or a
        # queued catalog read) slip between readback and save. The nested
        # exchange inside _send_paged_macro_save is a reentrant no-op.
        with self.exchange("membership_remove"):
            self.reset_ack_queues()
            self._macro_assembler.reset(act_lo)
            self._send_cmd_frame(OP_REQ_MACRO_LABELS, bytes([act_lo, ButtonName.POWER_ON & 0xFF]))
            record = self.wait_for_macro_record(act_lo, ButtonName.POWER_ON, timeout=5.0)
            if record is None:
                self._log.warning(
                    "[DEVICE_SYNC] membership_remove: no POWER_ON macro act=0x%02X", act_lo
                )
                return False
            filtered = tuple(
                entry
                for entry in record.key_sequence
                if entry.is_delay_only or (entry.device_id & 0xFF) != dev_lo
            )
            if len(filtered) == len(record.key_sequence):
                return True  # device not referenced — already removed
            body = build_macro_save_payload(
                activity_id=act_lo,
                key_id=ButtonName.POWER_ON,
                key_sequence=filtered,
                label="POWER_ON",
                hub_version=self.hub_version,
                label_slot=record.raw_label_slot or None,
            )
            ack = self._send_paged_macro_save(
                payload=body, macro_button=ButtonName.POWER_ON, ack_timeout=5.0
            )
            return ack is not None

    def _sync_step_wifi_head_commit(self, payload: Mapping[str, Any]) -> bool:
        """Commit a managed wifi device's name + brand hash (bench chunk 4).

        Rebuilds the head via the wifi-aware ``_build_wifi_device_payload``
        carrying ``wifi_power_state`` read from the *current* head — without
        that carry the default resets ``is_power_configured`` and breaks X1S
        activity-driven power/input callback delivery. This is the LAST step of
        an in-place re-sync (the commit marker: an interrupted deploy leaves the
        brand hash unwritten, so the device reads out-of-step and re-offers
        sync). A payload ``icon`` / ``color_id`` replaces the head's own;
        without one the head keeps what the hub has.
        """
        dev_lo = int(payload.get("device_id") or 0) & 0xFF
        if not dev_lo:
            return False
        new_name = str(payload.get("name") or "")
        new_brand = payload.get("brand")
        new_icon = payload.get("icon")
        new_color = payload.get("color_id")

        device = self.state.entities("device").get(dev_lo)
        raw = device.get("raw_body") if isinstance(device, dict) else None
        wifi_power_state: tuple[int, int, int] | None = None
        config = None
        if isinstance(raw, (bytes, bytearray)):
            try:
                config = parse_device_record(
                    bytes(raw), hub_version=self.hub_version, entity_kind="device"
                )
                wifi_power_state = (config.power_mode, config.power_style, config.tail_marker)
            except (ValueError, TypeError):
                config = None
                wifi_power_state = None

        is_mqtt = (
            config is not None and int(config.code_type) == DEVICE_CLASS_CODE_WIFI_MQTT
        ) or (isinstance(device, dict) and device.get("device_class") == DEVICE_CLASS_WIFI_MQTT)
        if is_mqtt:
            # A wifi_mqtt head is not the callback head the builder below
            # writes (code type 0x1C, or the Roku head on an X1). The X2
            # keeps publishing the presses either way, since it goes by
            # the command records (bench_250, 2026-09-21), but the device
            # then reads back as wifi_ip with the wrong icon, and everything
            # that goes by the class (backup and restore, the consumer's
            # identity check) takes it for an HTTP device. Keep every field
            # of the head the hub has and change the name and the brand
            # only. Without a head to keep there is nothing safe to write.
            if config is None:
                self._log.warning(
                    "[WIFI] head commit skipped for wifi_mqtt dev=0x%02X: no head record in the cache", dev_lo
                )
                return False
            body = build_device_create_payload(
                replace(
                    config,
                    name=new_name,
                    brand=str(new_brand) if new_brand is not None else config.brand,
                    device_id=dev_lo,
                    icon=int(new_icon) if new_icon is not None else config.icon,
                    color_id=int(new_color) if new_color is not None else config.color_id,
                ),
                hub_version=self.hub_version,
            )
            self.reset_ack_queues()
            step = self._send_step(
                step_name=f"wifi-head-commit[dev=0x{dev_lo:02X},mqtt]",
                family=0x08,
                payload=body,
                ack_opcode=ACK_OPCODE_STATUS,
                timeout=5.0,
            )
            if step.ok and isinstance(device, dict):
                device["name"] = new_name
                if new_brand is not None:
                    device["brand"] = str(new_brand)
            return step.ok

        ip_device = self.hub_version in (HUB_VERSION_X1S, HUB_VERSION_X2)
        # A step that names the callback address pins it (the X1 Roku head
        # IS the callback target, so a rename must not move it to whatever
        # the routed local IP is today); a step without one keeps the
        # historical behaviour.
        pinned_ip = str(payload.get("ip_address") or "").strip()
        body = self._build_wifi_device_payload(
            device_name=new_name,
            ip_address=pinned_ip or self.get_routed_local_ip(),
            state_byte=0x01,
            device_id=dev_lo,
            ip_device=ip_device,
            brand_name=str(new_brand) if new_brand is not None else "m3tac0de",
            wifi_power_state=wifi_power_state,
            icon=int(new_icon) if new_icon is not None else (config.icon if config is not None else 1),
            color_id=int(new_color) if new_color is not None else (config.color_id if config is not None else 0),
        )
        self.reset_ack_queues()
        step = self._send_step(
            step_name=f"wifi-head-commit[dev=0x{dev_lo:02X}]",
            family=0x08,
            payload=body,
            ack_opcode=ACK_OPCODE_STATUS,
            timeout=5.0,
        )
        if step.ok and isinstance(device, dict):
            device["name"] = new_name
            if new_brand is not None:
                device["brand"] = str(new_brand)
        return step.ok

    def run_wifi_inplace_plan(
        self,
        plan: Any,
        *,
        progress_callback: Callable[..., None] | None = None,
    ) -> dict[str, Any]:
        """Walk a :class:`WifiInplacePlan` step by step, ack-gated and serial.

        Mirrors :meth:`sync_device`'s orchestration: per-step progress, stop on
        the first rejected write (the brand-hash commit is last, so a stop
        leaves the device reading out-of-step). ``plan.fallback_reason`` must be
        checked by the caller before calling this — a fallback plan has no
        steps and is a caller-side signal to use the replace path.
        """
        steps = tuple(getattr(plan, "steps", ()) or ())

        def _progress(**data: Any) -> None:
            if callable(progress_callback):
                progress_callback(**data)

        if not self.can_issue_commands():
            return {"status": "failed", "failed_at": "unavailable",
                    "message": "The hub is not reachable (the Sofabaton app may be connected)."}
        # The same per-run state sync_activity resets: the live favorite map
        # a delete resolves against must not come from an earlier run.
        self._activity_sync_reset_run_state()
        self._begin_item_sync_tracking()

        # Every in-place step is an idempotent rewrite, so a transient ack
        # miss (observed live: a macro-save ack lost under background hub
        # traffic) is safely retried once.
        failure, counters = self._walk_sync_plan(
            steps, progress=_progress, retry_once=True, name_steps=True
        )
        if failure is not None:
            return failure
        total = len(steps)
        _progress(phase="completed", message="Synced to hub.", step_kind=None, step_name=None,
                  completed_steps=total, total_steps=total)
        # The entities a favorite or keymap step already synced per item:
        # the caller's closing sync leaves them out.
        return {"status": "success", "completed_steps": total, "total_steps": total, "counters": counters,
                "item_synced": sorted(self._entity_sync_marks)}

    # ── Low-level primitives ────────────────────────────────────────────

    def _activity_sync_delete_key(self, activity_id: int, button_id: int) -> bool:
        """Delete one activity key row (binding or user macro) via the
        shared 0x0210 primitive (V2/V3): ``02 10 <act> <btn>`` → ACK 0x0103,
        then a 0x65 commit."""
        act_lo = activity_id & 0xFF
        btn_lo = button_id & 0xFF
        self.reset_ack_queues()
        step = self._send_step(
            step_name=f"activity-sync-delete-10[act=0x{act_lo:02X} key=0x{btn_lo:02X}]",
            family=FAMILY_FAV_DELETE,
            payload=bytes([act_lo, btn_lo]),
            ack_opcode=0x0103,
            timeout=_ACTIVITY_SYNC_DELETE_ACK_TIMEOUT,
        )
        if not step.ok:
            return False
        return self._send_entity_sync_step(act_lo, f"activity-sync-delete-commit-65[act=0x{act_lo:02X}]")

    def _macro_key_sequence_from_steps(self, steps: Any) -> list[MacroKeyEntry]:
        """Convert bundle macro steps to the wire key-entry sequence.

        Bundle step shape: ``{device_id, command_id, button_code, duration,
        delay}``. A delay-only row is ``command_id == 0xFF``.
        """
        sequence: list[MacroKeyEntry] = []
        for step in steps:
            command_id = int(step.get("command_id") or 0) & 0xFF
            sequence.append(
                MacroKeyEntry(
                    device_id=int(step.get("device_id") or 0) & 0xFF,
                    key_id=command_id,
                    fid=int(step.get("button_code") or 0) & 0xFFFFFFFFFFFF,
                    duration=int(step.get("duration") or 0) & 0xFF,
                    delay=int(step.get("delay") or 0) & 0xFF,
                )
            )
        return sequence
