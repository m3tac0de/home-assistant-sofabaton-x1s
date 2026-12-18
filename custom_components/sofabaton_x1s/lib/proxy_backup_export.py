# proxy_backup_export.py — synchronous backup-export orchestration.
#
# BackupExportMixin gives X1Proxy the export half of backup/restore: it
# refreshes catalogs, fetches per-entity detail (commands, buttons,
# macros, blobs, inputs, key-sort) using the proxy's own blocking
# primitives, then hands the gathered state to the pure assemblers in
# backup_export.py. It is the mirror image of RestoreMixin.
#
# All waits poll the proxy's OWN completion state (``_commands_complete``,
# ``_macros_complete``, ``_devices_catalog_ready``) and/or the proxy's
# burst-end signal — never any Home Assistant bookkeeping — so the same
# orchestration runs in-tree and standalone. The integration calls these
# sync methods through an executor, exactly as it calls restore.
from __future__ import annotations

import threading
import time
from copy import deepcopy
from typing import Any, Callable, Optional, TYPE_CHECKING

from . import backup_export as _bx
from .devices import DeviceConfig, parse_device_record
from .protocol_const import (
    DEVICE_CLASS_IR,
    DEVICE_CLASS_RF_315,
    DEVICE_CLASS_RF_433,
    is_hub_owned_device,
    normalize_device_class,
)
from .state_helpers import reads_live_state

if TYPE_CHECKING:
    from .proxy_host import _ProxyHost


def _key_sort_row_or_fallback(
    dev_lo: int,
    normalized_device_class: str | None,
    row: dict[str, Any] | None,
    *,
    log: Any = None,
) -> dict[str, Any] | None:
    """The key-sort row to record for a device after its fetch.

    The X1 never answers a family-0x62 request for a ``wifi_sonos`` device:
    three consecutive 5 s timeouts, not even the STATUS_ACK the hub sends
    for "no key sort configured" (bench_210, 2026-09-10; an IR device on
    the same hub answers in under three seconds). A network device has no
    remote key page to sort, so a timed-out read on a non-IR class is
    recorded as the empty row the STATUS_ACK path produces; otherwise the
    capture would stay incomplete on every read and the device could
    never be edited. An IR or RF device (learned commands on a remote key
    page, like IR) keeps the timeout as a real gap.
    """

    if row is not None or normalized_device_class in (
        None,
        DEVICE_CLASS_IR,
        DEVICE_CLASS_RF_433,
        DEVICE_CLASS_RF_315,
    ):
        return row
    if log is not None:
        log.info(
            "[KEY_SORT] no reply for %s dev=0x%02X; recording an empty key sort",
            normalized_device_class, dev_lo,
        )
    return {"device_id": dev_lo, "msg_hex": ""}


class _SyncBurstWaiter:
    """Hands out one-shot Events keyed by burst key (e.g. ``commands:7``).

    One persistent dispatcher is registered per burst-kind on first use,
    so repeated waits don't leak listeners onto the scheduler.
    """

    def __init__(self, proxy: "BackupExportMixin") -> None:
        self._proxy = proxy
        self._waiters: dict[str, list[threading.Event]] = {}
        self._kinds: set[str] = set()
        self._lock = threading.Lock()

    def arm(self, key: str) -> threading.Event:
        kind = key.split(":", 1)[0]
        event = threading.Event()
        with self._lock:
            self._waiters.setdefault(key, []).append(event)
            new_kind = kind not in self._kinds
            if new_kind:
                self._kinds.add(kind)
        if new_kind:
            # Registered outside the lock; on_burst_end is itself locked.
            self._proxy.on_burst_end(kind, self._dispatch)
        return event

    def _dispatch(self, full_key: str) -> None:
        with self._lock:
            events = self._waiters.pop(full_key, [])
        for event in events:
            event.set()


class BackupExportMixin(_ProxyHost if TYPE_CHECKING else object):
    """Synchronous backup-export operations on :class:`X1Proxy`."""

    # ------------------------------------------------------------------
    # sync fetch/wait plumbing
    # ------------------------------------------------------------------

    @property
    def _backup_burst_waiter(self) -> _SyncBurstWaiter:
        waiter = getattr(self, "_backup_burst_waiter_obj", None)
        if waiter is None:
            waiter = _SyncBurstWaiter(self)
            self._backup_burst_waiter_obj = waiter
        return waiter

    def _fetch_and_wait(
        self,
        burst_key: str,
        kick: Callable[[], Any],
        ready_check: Callable[[], bool],
        *,
        timeout: float,
    ) -> bool:
        """Kick a fetch and block until its burst lands (or ``timeout``).

        Returns True when ``ready_check`` passes or the matching burst
        fires; arms the burst waiter before kicking so the signal can't
        be missed.
        """

        if ready_check():
            return True
        # Backup can only fetch while the proxy owns the hub (no app
        # client connected). If it can't issue, there's nothing to wait
        # for: report whatever is already cached rather than blocking.
        if not self.can_issue_commands():
            return ready_check()
        event = self._backup_burst_waiter.arm(burst_key)
        kick()
        if ready_check():
            return True
        deadline = time.monotonic() + timeout
        while True:
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                return ready_check()
            if event.wait(min(remaining, 0.2)) or ready_check():
                return True

    def _device_power_set_up(self, dev_lo: int, device_config: Any) -> bool:
        """Whether the device's power macros are real, so worth reading.

        For a device whose power was never set up the hub fabricates
        placeholder power macros, which must not be captured. Two signals
        say it was set up: the record-tail power byte (1 on every existing
        hub device) or the idle-behavior byte in modes 1-3 (L-P25). A
        device created through Add device keeps the tail byte at 0 even
        after its power is set up (bench 2026-09-30, CR-L2-5), so the tail
        byte alone would drop that device's power macros from every backup.
        """

        if device_config is None or device_config.is_power_configured:
            return True
        mode, _known = self.get_idle_behavior(dev_lo, fetch_if_missing=False)
        return mode is not None and (int(mode) & 0xFF) in (1, 2, 3)

    def _refresh_catalog(self, kind: str, *, timeout: float) -> None:
        """Request a fresh devices/activities burst and wait for it.

        No-op when the proxy can't issue commands (no hub to refresh
        from): callers fall back to the currently-cached catalog.
        """

        if not self.can_issue_commands():
            return
        event = self._backup_burst_waiter.arm(kind)
        if kind == "devices":
            self.request_devices()
        else:
            self.request_activities()
        event.wait(timeout)

    def _resolve_device_class(self, device_id: int) -> str | None:
        dev_lo = device_id & 0xFF
        for source in (self.state.entities("device"), self.state.ip_devices):
            if not isinstance(source, dict):
                continue
            cached = source.get(dev_lo)
            if isinstance(cached, dict):
                device_class = str(cached.get("device_class") or "").strip()
                if device_class:
                    return device_class
        return None

    @staticmethod
    def _parse_config(raw_body: Any, *, hub_version: str) -> Optional[DeviceConfig]:
        if isinstance(raw_body, (bytes, bytearray)) and raw_body:
            try:
                return parse_device_record(bytes(raw_body), hub_version=hub_version)
            except ValueError:
                return None
        return None

    # ------------------------------------------------------------------
    # device backup
    # ------------------------------------------------------------------

    def backup_device(
        self,
        device_id: int,
        *,
        wait_timeout: float = 10.0,
        include_blobs: bool = True,
        reuse_commands: bool = False,
        refresh_catalog: bool = True,
    ) -> dict[str, Any] | None:
        """Build a restore-oriented ``device_backup`` payload from the hub.

        ``refresh_catalog=False`` skips the device-list read that normally
        precedes the detail fetch, for a caller that just read the catalog
        itself (the facade's whole-hub ``refresh()``: one catalog read per
        hub instead of one per entity).

        Returns ``None`` when the device is unknown. Captures only what a
        restore needs (schema, command table, keymap, macros, IR blobs);
        runtime state is deliberately excluded.

        ``include_blobs=False`` skips the per-command IR blob dump — the
        dominant cost of a whole-hub read. The result keeps command *labels*,
        key bindings, macros, input records and idle behaviour (everything the
        live activity editor needs) but is **not** restorable (no command
        payloads). Used by the structural "refresh entire hub cache" path.

        ``reuse_commands=True`` keeps an already-complete command table
        instead of clearing and refetching it — for callers that just
        readback-verified the table in the same locked pipeline (the wifi
        deploy epilogue). Ignored when the table is not complete.
        """

        dev_lo = device_id & 0xFF
        if refresh_catalog:
            device_snapshot = self._refresh_devices_snapshot(timeout=max(wait_timeout, 5.0))
        else:
            device_snapshot = dict(self.state.entities("device"))
        device_meta = dict(device_snapshot.get(dev_lo) or {})
        if not device_meta:
            return None
        # The hub's own device (the X2's Matter device) is captured for its
        # command names and key bindings only: restore never writes it, so
        # its code bytes, power macros and inputs are not read.
        hub_owned = is_hub_owned_device(device_meta)
        if hub_owned:
            include_blobs = False

        device_config = self._parse_config(
            device_meta.get("raw_body"), hub_version=self.hub_version
        )
        skip_inputs = hub_owned or (device_config is not None and not device_config.is_input_configured)

        reuse_commands = bool(reuse_commands) and dev_lo in self._commands_complete
        self.clear_entity_cache(
            dev_lo, True, True, True, clear_commands=not reuse_commands
        )

        if not reuse_commands:
            self._fetch_and_wait(
                f"commands:{dev_lo}",
                lambda: self.get_commands_for_entity(dev_lo, fetch_if_missing=True),
                lambda: dev_lo in self._commands_complete,
                timeout=wait_timeout,
            )
        self._fetch_and_wait(
            f"buttons:{dev_lo}",
            lambda: self.get_buttons_for_entity(dev_lo, fetch_if_missing=True),
            lambda: dev_lo in self.state.buttons,
            timeout=wait_timeout,
        )
        # The idle byte is one of the two power signals the macro read
        # depends on (see _device_power_set_up): read it first.
        if not hub_owned:
            self.fetch_idle_behavior(dev_lo, timeout=wait_timeout)
        skip_macros = hub_owned or not self._device_power_set_up(dev_lo, device_config)
        if not skip_macros:
            self._fetch_and_wait(
                f"macros:{dev_lo}",
                lambda: self.get_macros_for_activity(dev_lo, fetch_if_missing=True),
                lambda: dev_lo in self._macros_complete,
                timeout=wait_timeout,
            )

        normalized_device_class = normalize_device_class(
            device_meta.get("device_class", device_meta.get("device_class_code"))
        )
        raw_dump_class = _bx.uses_raw_command_dump(normalized_device_class)

        if include_blobs:
            # The command list was read above, so every command the dump
            # misses is asked for again on its own.
            dump = self.request_device_command_dump(dev_lo, timeout=max(wait_timeout, 15.0))
            if raw_dump_class:
                blob_source = dump
            else:
                blob_source = _bx.normalize_dump_to_blobs(
                    dump,
                    resolve_device_class=self._resolve_device_class,
                    fallback_device_id=dev_lo,
                )
        else:
            # Structural capture: skip the per-command IR dump entirely.
            blob_source = None

        if skip_inputs:
            self.state.device_input_records.pop(dev_lo, None)
        else:
            input_record = self.fetch_device_input_record(dev_lo, timeout=wait_timeout)
            if isinstance(input_record, dict):
                self.state.device_input_records[dev_lo] = input_record
            else:
                self.state.device_input_records.pop(dev_lo, None)
        # The family-0x63 burst path already stores into
        # ``state.device_key_sorts``; the explicit write also captures the
        # STATUS_ACK "no key-sort configured" empty row so a later
        # from-state assembly sees the same value this capture did.
        if not hub_owned:
            key_sort_row = _key_sort_row_or_fallback(
                dev_lo,
                normalized_device_class,
                self.fetch_device_key_sort(dev_lo, timeout=wait_timeout),
                log=self._log,
            )
            if key_sort_row is not None:
                self.state.device_key_sorts[dev_lo] = dict(key_sort_row)

        # Idle / automatic-power behavior lives in its own hub query
        # (OP_IDLE_BEHAVIOR, 0x0242), not the device record; it was fetched
        # above (before the macro read). The reply handler stores it on the
        # device's catalog entry, which is where the assembler reads it back.
        self._note_detail_fetched("device", dev_lo)

        return self.assemble_device_backup_from_state(
            dev_lo, blob_source=blob_source, include_blobs=include_blobs
        )

    @reads_live_state
    def assemble_device_backup_from_state(
        self,
        device_id: int,
        *,
        blob_source: dict[str, Any] | None = None,
        include_blobs: bool = False,
    ) -> dict[str, Any] | None:
        """Assemble a ``device_backup`` purely from cached proxy state.

        No hub I/O happens here: the payload is a projection of whatever the
        last fetch (live capture or persistent-cache import) left in
        ``self.state``. Without ``blob_source`` the result is a structural
        payload; ``backup_device`` threads the freshly-dumped blobs through
        for the full-backup shape. Returns ``None`` when the device is not
        in the catalog.
        """

        dev_lo = device_id & 0xFF
        device_meta = dict(self.state.entities("device").get(dev_lo) or {})
        if not device_meta:
            return None

        device_config = self._parse_config(
            device_meta.get("raw_body"), hub_version=self.hub_version
        )
        skip_macros = not self._device_power_set_up(dev_lo, device_config)
        skip_inputs = device_config is not None and not device_config.is_input_configured

        command_labels, _ = self.get_commands_for_entity(dev_lo, fetch_if_missing=False)
        button_codes, _ = self.get_buttons_for_entity(dev_lo, fetch_if_missing=False)

        normalized_device_class = normalize_device_class(
            device_meta.get("device_class", device_meta.get("device_class_code"))
        )
        raw_dump_class = _bx.uses_raw_command_dump(normalized_device_class)

        label_map = {
            int(command_id) & 0xFF: str(label)
            for command_id, label in dict(command_labels).items()
        }
        blob_by_command: dict[int, dict[str, Any]] = {}
        # A structural capture intentionally has no blobs, so it counts as
        # "complete" for the blobs dimension (nothing was meant to be fetched).
        blobs_complete = not include_blobs
        missing_command_ids: set[int] = set()
        if include_blobs and isinstance(blob_source, dict):
            blobs_complete = bool(blob_source.get("complete"))
            for command in blob_source.get("commands", []):
                if not isinstance(command, dict):
                    continue
                command_id = int(command.get("command_id", 0)) & 0xFF
                if not command_id:
                    continue
                # A record missing pages, or too short to hold a body, is
                # not a payload: restoring it would write a broken command.
                if command.get("complete") is False:
                    missing_command_ids.add(command_id)
                    continue
                blob_by_command[command_id] = dict(command)
            missing_command_ids.update(
                int(cmd) & 0xFF for cmd in blob_source.get("missing_command_ids") or []
            )
            missing_command_ids -= set(blob_by_command)

        command_metadata = (
            self.state.command_metadata.get(dev_lo, {})
            if hasattr(self.state, "command_metadata")
            else {}
        )

        command_rows = _bx.build_device_command_rows(
            label_map=label_map,
            blob_by_command=blob_by_command,
            normalized_device_class=normalized_device_class,
            command_metadata=command_metadata,
            raw_dump_class=raw_dump_class,
        )
        button_rows = _bx.build_device_button_rows(
            button_codes=list(button_codes),
            button_details=self.state.button_details.get(dev_lo, {}),
            label_map=label_map,
        )
        macro_rows = _bx.build_device_macro_rows(self.get_cached_macro_records(dev_lo))

        input_record = (
            None if skip_inputs else self.state.device_input_records.get(dev_lo)
        )
        key_sort_row = self.state.device_key_sorts.get(dev_lo)

        idle_value = device_meta.get("idle_behavior")
        idle_behavior = int(idle_value) & 0xFF if isinstance(idle_value, int) else None

        device_block = _bx.build_device_block(
            dev_lo, device_meta, device_config, idle_behavior=idle_behavior
        )

        # Readiness mirrors the predicates the fetch phase waits on, so a
        # payload assembled right after ``backup_device`` reports the same
        # completeness the inline assembly used to. A missing idle byte
        # counts as incomplete: restore and sync skip the value when it
        # is absent, so a silent omission would freeze the device's
        # automatic-power setting out of the capture.
        # The hub's own device (the X2's Matter device) is read without its
        # key sort, idle byte and macros (backup_device skips them): its names
        # and bindings are all there is to edit, so those two make it whole.
        hub_owned = is_hub_owned_device(device_meta)
        complete = all(
            [
                bool(device_block),
                dev_lo in self._commands_complete,
                dev_lo in self.state.buttons,
                hub_owned or skip_macros or dev_lo in self._macros_complete,
                blobs_complete,
                hub_owned or key_sort_row is not None,
                # An inputs read that timed out leaves no record, exactly
                # like a device with no inputs page. Only the second is a
                # known value; calling the first complete would have a
                # restore or sync treat the missing inputs as intended.
                hub_owned
                or skip_inputs
                or isinstance(input_record, dict)
                or dev_lo in getattr(self, "_input_records_absent", ()),
                # A device with no idle record on the hub (0x07 to the read)
                # is complete without the byte: absent is a known value.
                hub_owned
                or idle_behavior is not None
                or dev_lo in getattr(self, "_idle_behavior_absent", ()),
            ]
        )

        payload = _bx.assemble_device_backup(
            device_block=device_block,
            command_rows=command_rows,
            button_rows=button_rows,
            macro_rows=macro_rows,
            key_sort_row=key_sort_row,
            input_record=deepcopy(input_record) if isinstance(input_record, dict) else None,
            complete=complete,
            payload_profile=(
                _bx.PAYLOAD_PROFILE_FULL if include_blobs else _bx.PAYLOAD_PROFILE_STRUCTURAL
            ),
            fetched_at=self.state.detail_fetched_at["device"].get(dev_lo),
        )
        if missing_command_ids:
            # Commands whose payload the hub did not hand over, even when
            # asked for one at a time: their rows keep the name only.
            payload["missing_commands"] = [
                {"command_id": cmd, "name": label_map.get(cmd)}
                for cmd in sorted(missing_command_ids)
            ]
        self._annotate_projection(payload, "device", dev_lo)
        return payload

    def _annotate_projection(self, payload: dict[str, Any], kind: str, ent_lo: int) -> None:
        """Add the snapshot provenance fields to a projected entity payload.

        ``editable``: a sync may take this payload as its baseline; only a
        complete capture qualifies, because the engine's stale preflight
        skips an incomplete one (phase 3 plan, decision 8).
        """

        payload["editable"] = bool(payload.get("complete"))

    # ------------------------------------------------------------------
    # activity backup
    # ------------------------------------------------------------------

    def backup_activity(
        self,
        activity_id: int,
        *,
        wait_timeout: float = 10.0,
        refresh_catalog: bool = True,
    ) -> dict[str, Any] | None:
        """Build a restore-oriented ``activity_backup`` payload from the hub.

        ``refresh_catalog=False`` skips the activity-list read that normally
        precedes the detail fetch (see :meth:`backup_device`).
        """

        act_lo = activity_id & 0xFF
        if refresh_catalog:
            self._refresh_catalog("activities", timeout=max(wait_timeout, 5.0))

        activity_meta = dict(self.state.entities("activity").get(act_lo) or {})
        if not activity_meta:
            return None

        self.clear_entity_cache(act_lo, True, True, True)

        self._fetch_and_wait(
            f"buttons:{act_lo}",
            lambda: self.get_buttons_for_entity(act_lo, fetch_if_missing=True),
            lambda: act_lo in self.state.buttons,
            timeout=wait_timeout,
        )
        self._fetch_and_wait(
            f"macros:{act_lo}",
            lambda: self.get_macros_for_activity(act_lo, fetch_if_missing=True),
            lambda: act_lo in self._macros_complete,
            timeout=wait_timeout,
        )

        # Quick-access display order (family-0x61 slot table). Best-effort: a
        # reorder rewrites this table without renumbering button_ids, so it is
        # the only source for the shortcut display order. A failed/absent read
        # leaves the bundle without ``favorites_order`` and consumers fall back
        # to button_id order. Runs after the buttons/macros bursts have settled
        # so the 0x0162 request does not collide with an in-flight mapping.
        try:
            self.request_favorites_order(act_lo)
        except Exception:  # noqa: BLE001 - ordering is advisory, never fatal
            self._log.debug("[FAV_ORDER] backup_activity order read failed act=0x%02X", act_lo)

        # ``clear_entity_cache(..., clear_favorites=True)`` above also removes
        # the resolved favorite-label map.  REQ_BUTTONS restores the favorite
        # slots, but it does not restore their command names by itself.  The
        # remote entity intentionally publishes only resolved favorites, so
        # returning before these targeted command reads finish makes every
        # favorite disappear after an Activity-editor sync (and a browser
        # refresh cannot repair that backend cache).
        #
        # Queue all missing command-label reads, then wait until each favorite
        # can be resolved.  Existing device command catalogs satisfy this
        # immediately; otherwise the normal targeted REQ_COMMANDS queue does
        # the work without colliding with the preceding structural bursts.
        _commands, favorites_ready = self.ensure_commands_for_activity(
            act_lo,
            fetch_if_missing=True,
        )
        if not favorites_ready:
            deadline = time.monotonic() + wait_timeout
            while time.monotonic() < deadline:
                _commands, favorites_ready = self.ensure_commands_for_activity(
                    act_lo,
                    fetch_if_missing=False,
                )
                if favorites_ready:
                    break
                time.sleep(0.05)
            if not favorites_ready:
                self._log.debug(
                    "[BACKUP] timed out resolving favorite labels act=0x%02X",
                    act_lo,
                )

        self._note_detail_fetched("activity", act_lo)

        return self.assemble_activity_backup_from_state(act_lo)

    @reads_live_state
    def assemble_activity_backup_from_state(
        self, activity_id: int
    ) -> dict[str, Any] | None:
        """Assemble an ``activity_backup`` purely from cached proxy state.

        The activity counterpart of
        :meth:`assemble_device_backup_from_state` -- no hub I/O, ``None``
        when the activity is not in the catalog. Activities never carry
        command payloads, so the same payload serves both profiles.
        """

        act_lo = activity_id & 0xFF
        activity_meta = dict(self.state.entities("activity").get(act_lo) or {})
        if not activity_meta:
            return None

        activity_config = self._parse_config(
            activity_meta.get("raw_body"), hub_version=self.hub_version
        )

        button_codes, _ = self.get_buttons_for_entity(act_lo, fetch_if_missing=False)

        button_rows, referenced = _bx.build_activity_button_rows(
            button_codes=list(button_codes),
            button_details=self.state.button_details.get(act_lo, {}),
        )
        macro_rows, macro_refs = _bx.build_activity_macro_rows(
            self.get_cached_macro_records(act_lo)
        )
        referenced |= macro_refs
        favorite_rows, fav_refs = _bx.build_activity_favorite_rows(
            self.state.get_activity_favorite_slots(act_lo)
        )
        referenced |= fav_refs

        # Quick-access display order (hub ids sorted by their family-0x61 slot).
        # Populated by a prior request_favorites_order(); absent when never
        # fetched, in which case consumers fall back to button_id order.
        order_pairs = self.state.activity_favorites_order.get(act_lo) or []
        favorites_order = [
            int(fav_id) & 0xFF
            for fav_id, _slot in sorted(order_pairs, key=lambda pair: int(pair[1]))
        ]

        activity_block = _bx.build_device_block(act_lo, activity_meta, activity_config)

        complete = all(
            [
                bool(activity_block),
                act_lo in self.state.buttons,
                act_lo in self._macros_complete,
            ]
        )
        # The X1 keeps the order slot of an entry a cascade removed (a device
        # delete, a membership removal). With the keymap and the macros both
        # read, an id that is neither a favorite nor a macro is such a
        # leftover: it names nothing, and the hub hands the id out again.
        # While either table is missing the order stays as read.
        if act_lo in self.state.buttons and act_lo in self._macros_complete:
            live_ids = {int(row["button_id"]) & 0xFF for row in favorite_rows}
            live_ids |= {int(row["button_id"]) & 0xFF for row in macro_rows}
            live_ids |= {
                int(macro.get("command_id", 0)) & 0xFF
                for macro in self.state.get_activity_macros(act_lo)
            }
            favorites_order = [fav_id for fav_id in favorites_order if fav_id in live_ids]

        payload = _bx.assemble_activity_backup(
            activity_block=activity_block,
            button_rows=button_rows,
            favorite_rows=favorite_rows,
            macro_rows=macro_rows,
            referenced_source_device_ids=referenced,
            complete=complete,
            fetched_at=self.state.detail_fetched_at["activity"].get(act_lo),
            favorites_order=favorites_order,
        )
        self._annotate_projection(payload, "activity", act_lo)
        return payload

    # ------------------------------------------------------------------
    # hub bundle
    # ------------------------------------------------------------------

    def backup_hub_bundle(
        self,
        *,
        device_ids: list[int] | None = None,
        hub_info: dict[str, Any] | None = None,
        wait_timeout: float = 10.0,
        progress: Callable[..., None] | None = None,
        include_blobs: bool = True,
    ) -> dict[str, Any]:
        """Build a ``hub_bundle`` covering the requested scope.

        ``device_ids=None`` backs up every device and activity; a list
        restricts to those devices (no activities). ``progress`` receives
        the same status dicts the integration surfaces. ``hub_info``
        overrides the bundle's informational ``hub`` block.

        ``include_blobs=False`` produces a **structural** bundle (no command
        IR payloads) — dramatically faster because it skips the per-command
        blob dump. Same `hub_bundle` shape; suitable for the live activity
        editor (which never reads blobs) but not for restore.
        """

        def _progress(**payload: Any) -> None:
            if callable(progress):
                progress(**payload)

        if device_ids is None:
            _progress(
                status="running",
                phase="preparing",
                message="Refreshing devices and activities from the hub…",
                completed_steps=0,
                total_steps=0,
            )
            self._refresh_catalog("devices", timeout=max(wait_timeout, 5.0))
            self._refresh_catalog("activities", timeout=max(wait_timeout, 5.0))
            selected_device_ids = sorted(self.get_known_device_ids())
            selected_activity_ids = sorted(self.get_known_activity_ids())
        else:
            normalized: list[int] = []
            for raw in device_ids:
                value = int(raw)
                if value < 1 or value > 255:
                    raise ValueError(
                        f"backup_hub_bundle device_ids entries must be in 1..255 (got {raw!r})"
                    )
                if value not in normalized:
                    normalized.append(value)
            if not normalized:
                raise ValueError(
                    "backup_hub_bundle device_ids must contain at least one device id "
                    "or be omitted entirely (to back up the whole hub)"
                )
            # Activities share the id table: a device read of an activity id
            # waits out every timeout and then fails, with hub traffic the
            # whole time (#331). Refuse before anything is sent.
            known_activities = self.get_known_activity_ids()
            activity_ids = [value for value in normalized if value in known_activities]
            if activity_ids:
                raise ValueError(
                    "backup_hub_bundle device_ids takes device ids only; "
                    f"{', '.join(str(value) for value in activity_ids)} "
                    f"{'is an activity' if len(activity_ids) == 1 else 'are activities'}. "
                    "Omit device_ids to back up the whole hub, activities included."
                )
            selected_device_ids = normalized
            selected_activity_ids = []

        total_steps = len(selected_device_ids) + len(selected_activity_ids) + 1
        completed_steps = 0

        device_payloads: list[dict[str, Any]] = []
        for dev_id in selected_device_ids:
            _progress(
                status="running",
                phase="device",
                message=f"Backing up device {dev_id}…",
                completed_steps=completed_steps,
                total_steps=total_steps,
                current_device_id=dev_id,
            )
            # The catalogs were read once above; no per-entity re-read.
            payload = self.backup_device(
                dev_id,
                wait_timeout=wait_timeout,
                include_blobs=include_blobs,
                refresh_catalog=False,
            )
            if payload is None:
                raise ValueError(f"Hub did not return device data for device {dev_id}")
            device_payloads.append(payload)
            completed_steps += 1
            _progress(
                status="running",
                phase="device",
                message=f"Backed up device {dev_id}.",
                completed_steps=completed_steps,
                total_steps=total_steps,
                current_device_id=dev_id,
            )

        activity_payloads: list[dict[str, Any]] = []
        for act_id in selected_activity_ids:
            _progress(
                status="running",
                phase="activity",
                message=f"Backing up activity {act_id}…",
                completed_steps=completed_steps,
                total_steps=total_steps,
                current_activity_id=act_id,
            )
            payload = self.backup_activity(act_id, wait_timeout=wait_timeout, refresh_catalog=False)
            if payload is None:
                raise ValueError(f"Hub did not return activity data for activity {act_id}")
            activity_payloads.append(payload)
            completed_steps += 1
            _progress(
                status="running",
                phase="activity",
                message=f"Backed up activity {act_id}.",
                completed_steps=completed_steps,
                total_steps=total_steps,
                current_activity_id=act_id,
            )

        completed_steps += 1
        _progress(
            status="running",
            phase="finalizing",
            message="Finalizing backup bundle…",
            completed_steps=completed_steps,
            total_steps=total_steps,
        )

        resolved_hub_info = hub_info if hub_info is not None else {
            "entry_id": self.proxy_id,
            "name": self.get_banner_info().get("name") or self.mdns_instance,
            "version": self.hub_version,
        }

        return _bx.assemble_hub_bundle(
            device_payloads=device_payloads,
            activity_payloads=activity_payloads,
            hub_info=resolved_hub_info,
            total_steps=total_steps,
            payload_profile=(
                _bx.PAYLOAD_PROFILE_FULL if include_blobs else _bx.PAYLOAD_PROFILE_STRUCTURAL
            ),
        )

    @reads_live_state
    def assemble_hub_bundle_from_state(
        self,
        *,
        hub_info: dict[str, Any] | None = None,
        include_unfetched: bool = False,
    ) -> dict[str, Any] | None:
        """Assemble a structural ``hub_bundle`` purely from cached proxy state.

        This is the projection the live activity editor reads: every device
        and activity currently in the catalog, assembled without any hub
        I/O or blob dumps, stamped ``payload_profile == "structural"``.

        Returns ``None`` when no backup-grade structural fetch has ever
        populated the state (fresh start with an empty/summary-only cache):
        assembling a bundle of bare catalog names would present empty
        keymaps as hub truth, and a sync diffed against that baseline could
        issue destructive writes.

        ``include_unfetched=True`` projects anyway (the facade's
        ``snapshot()``): every entity still carries ``complete`` and
        ``editable``, and the facade refuses a sync whose baseline entity
        is not editable, so the guard above moves to the caller.
        """

        fetched = self.state.detail_fetched_at
        if (
            not include_unfetched
            and not fetched.get("device")
            and not fetched.get("activity")
        ):
            return None

        device_payloads: list[dict[str, Any]] = []
        for dev_id in sorted(self.get_known_device_ids()):
            payload = self.assemble_device_backup_from_state(dev_id)
            if payload is not None:
                device_payloads.append(payload)

        activity_payloads: list[dict[str, Any]] = []
        for act_id in sorted(self.get_known_activity_ids()):
            payload = self.assemble_activity_backup_from_state(act_id)
            if payload is not None:
                activity_payloads.append(payload)

        resolved_hub_info = hub_info if hub_info is not None else {
            "entry_id": self.proxy_id,
            "name": self.get_banner_info().get("name") or self.mdns_instance,
            "version": self.hub_version,
        }

        return _bx.assemble_hub_bundle(
            device_payloads=device_payloads,
            activity_payloads=activity_payloads,
            hub_info=resolved_hub_info,
            payload_profile=_bx.PAYLOAD_PROFILE_STRUCTURAL,
        )

    # ------------------------------------------------------------------
    # snapshot helper
    # ------------------------------------------------------------------

    def _refresh_devices_snapshot(self, *, timeout: float) -> dict[int, dict[str, Any]]:
        self._refresh_catalog("devices", timeout=timeout)
        return dict(self.state.entities("device"))
