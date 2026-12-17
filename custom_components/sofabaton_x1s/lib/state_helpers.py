from __future__ import annotations

import contextlib
import functools
import threading
import time
from collections import defaultdict, deque
from typing import Any, Callable, Deque, Dict, Literal, Mapping, Optional

from .hub_versions import HUB_VERSION_X1
from .commands import (
    COMMAND_RECORD_STRIDE_X1,
    COMMAND_RECORD_STRIDE_X1S_X2,
    KEYMAP_RECORD_SIZE,
    iter_command_records_from_assembled,
    iter_keymap_records,
)
from .protocol_const import (
    BUTTONNAME_BY_CODE,
    classify_device_class_code,
    normalize_device_class,
)


def one_slot_per_fav_id(pairs: list[tuple[int, int]]) -> list[tuple[int, int]]:
    """A family-0x61 order table with every quick-access id holding one slot.

    The X1 keeps the slot of an entry a cascade removed (a device delete, a
    membership removal) and hands the freed id out again, so one id can come
    back holding several slots (found live 2026-09-21: an activity with one
    favorite read fav1 fav2 fav2). An id is one entry: keep its last slot,
    which is where the add that reused the id put it.
    """

    last_slot = {fav_id: slot for fav_id, slot in pairs}
    return list(dict.fromkeys(pair for pair in pairs if last_slot[pair[0]] == pair[1]))


def normalize_device_entry(
    device: dict[str, Any] | None,
    *,
    default_class: str | None = None,
    default_class_code: int | None = None,
) -> dict[str, Any]:
    """Return a cache-safe device row with normalized type metadata."""

    source = dict(device) if isinstance(device, dict) else {}

    brand = str(source.get("brand") or source.get("brand_name") or "").strip()
    name = str(source.get("name") or source.get("device_name") or source.get("label") or "").strip()
    device_class = normalize_device_class(
        source.get("device_class", source.get("device_type"))
    )

    raw_class_code = source.get("device_class_code", source.get("device_type_code"))
    try:
        device_class_code = int(raw_class_code) & 0xFF
    except (TypeError, ValueError):
        device_class_code = None

    if device_class_code is None and default_class_code is not None:
        device_class_code = int(default_class_code) & 0xFF

    if device_class is None and default_class is not None:
        device_class = normalize_device_class(default_class)

    if device_class is None and device_class_code is not None:
        device_class = classify_device_class_code(device_class_code)

    if brand:
        source["brand"] = brand
    else:
        source.pop("brand", None)

    if name:
        source["name"] = name
    else:
        source.pop("name", None)

    if device_class is not None:
        source["device_class"] = device_class
    else:
        source.pop("device_class", None)

    if device_class_code is not None:
        source["device_class_code"] = device_class_code
    else:
        source.pop("device_class_code", None)

    # Strip the temporary field names so exported cache only emits the new schema.
    source.pop("device_type", None)
    source.pop("device_type_code", None)

    return source

class ActivityCache:
    def __init__(self) -> None:
        self.current_activity: Optional[int] = None
        self.current_activity_hint: Optional[int] = None
        self.activities: Dict[int, Dict[str, Any]] = {}
        self.devices: Dict[int, Dict[str, Any]] = {}
        self.buttons: Dict[int, set[int]] = {}
        # Per-button mapping details: act_lo → {button_id → {device_id, command_id, long_press_device_id?, long_press_command_id?}}
        self.button_details: Dict[int, Dict[int, Dict[str, int]]] = defaultdict(dict)
        self.commands: dict[int, dict[int, str]] = defaultdict(dict)
        # Per-command record metadata captured at REQ_COMMANDS parse
        # time. Keyed dev_id -> command_id -> {"library_type": int,
        # "button_code": int}. ``library_type`` is the codec selector
        # the hub stored alongside the command (0x0D for IR-DB, others
        # for BT/RF/learned). ``button_code`` is the 48-bit canonical
        # command identifier the hub uses when keymap entries or macro
        # steps reference this command. Both are needed for a faithful
        # restore. Backed by the bytes ``CommandRecord.control[0]`` and
        # ``CommandRecord.control[1:7]`` respectively.
        self.command_metadata: dict[int, dict[int, dict[str, int]]] = defaultdict(dict)
        self.ip_devices: Dict[int, Dict[str, Any]] = {}
        self.ip_buttons: Dict[int, Dict[int, Dict[str, Any]]] = defaultdict(dict)
        self.activity_command_refs: dict[int, set[tuple[int, int]]] = defaultdict(set)
        self.activity_favorite_slots: dict[int, list[dict[str, int]]] = defaultdict(list)
        self.activity_members: dict[int, set[int]] = defaultdict(set)
        # Favorites ordering: maps act_lo → list of (fav_id, slot) pairs in hub order
        # Populated by OP_FAV_ORDER_RESP (family 0x63) response to OP_FAV_ORDER_REQ (0x0162)
        self.activity_favorites_order: dict[int, list[tuple[int, int]]] = {}
        self.device_key_sorts: dict[int, dict[str, Any]] = {}
        # Full parsed family-0x46 input records (JSON-safe dicts, the shape
        # ``fetch_device_input_record`` returns). Captured by the structural
        # backup fetch so bundle assembly can run purely from state.
        self.device_input_records: dict[int, dict[str, Any]] = {}
        # ISO-8601 stamp of the last backup-grade structural fetch per
        # entity. Bundles assembled from state carry these per-payload so
        # consumers (the live activity editor) can judge staleness.
        self.detail_fetched_at: dict[str, dict[int, str]] = {
            "device": {},
            "activity": {},
        }
        # Bumped on every burst end, every cache clear and every import so
        # a consumer can tell the cache moved without hashing it.
        self.generation: int = 0
        self.activity_favorite_labels: dict[int, dict[tuple[int, int], str]] = defaultdict(dict)
        self.activity_macros: dict[int, list[dict[str, int | str]]] = defaultdict(list)
        # Only track the most recent activation to avoid unbounded growth
        self.app_activations: Deque[dict[str, Any]] = deque(maxlen=1)

    def entities(
        self, kind: Literal["device", "activity"]
    ) -> Mapping[int, Dict[str, Any]]:
        """Return the live id-keyed map for ``kind``.

        Read-side accessor that lets call sites name the entity kind
        instead of hard-coding the attribute. The returned mapping is
        the same dict the cache uses internally, so callers should
        treat it as read-only: mutations should still go through the
        dedicated mutator methods on the cache (or, where one does
        not yet exist, the direct attribute) so a future migration to
        a typed container has one place to land.

        ``ip_devices`` remains a separate namespace and is not
        unified by this accessor; callers that want the union still
        reach into both maps explicitly.
        """

        if kind == "device":
            return self.devices
        if kind == "activity":
            return self.activities
        raise ValueError(
            f"ActivityCache.entities: unknown kind={kind!r}; "
            "expected 'device' or 'activity'"
        )

    def set_hint(self, activity_id: Optional[int]) -> None:
        self.current_activity_hint = activity_id

    def update_activity_state(self) -> tuple[Optional[int], Optional[int]]:
        if self.current_activity != self.current_activity_hint:
            old = self.current_activity
            self.current_activity = self.current_activity_hint
            return self.current_activity, old
        return self.current_activity, self.current_activity

    def get_activity_name(self, act_id: Optional[int]) -> Optional[str]:
        if act_id is None:
            return None
        return self.activities.get(act_id & 0xFF, {}).get("name")

    def replace_keymap_rows(self, act_lo: int, row_stream: bytes) -> list[int]:
        """Replace the physical-button view for ``act_lo`` from an assembled row stream.

        Returns the button codes of the rows that were neither a known
        button nor a favorite slot, so the caller can log what the hub
        sent and we did not keep (the X2 power keys, for instance).

        Record-walking uses :func:`commands.iter_keymap_records`, which
        encodes the documented 18-byte fixed-stride layout. The activity-id
        filter inside the iterator subsumes the previous explicit
        ``act != act_lo`` early-return in ``_parse_keymap_record``.

        A short trailing fragment shorter than 18 bytes that looks like a
        valid record start is right-padded with zeros and processed via the
        usual record classifier. That compatibility fallback is preserved
        because some hub firmwares have been observed to truncate the final
        record.
        """

        self.buttons[act_lo] = set()
        self.button_details.pop(act_lo, None)

        favorites_allowed = True
        dropped: list[int] = []

        for record in iter_keymap_records(row_stream, expected_activity_id=act_lo):
            favorites_allowed, handled = self._parse_keymap_record(
                act_lo,
                record.raw,
                favorites_allowed=favorites_allowed,
            )
            if not handled:
                dropped.append(record.button_id)

        usable = len(row_stream) - (len(row_stream) % KEYMAP_RECORD_SIZE)
        remainder = row_stream[usable:]
        if (
            len(remainder) >= 2
            and remainder[0] == act_lo
            and remainder[1] in BUTTONNAME_BY_CODE
        ):
            padded = remainder + b"\x00" * (KEYMAP_RECORD_SIZE - len(remainder))
            self._parse_keymap_record(
                act_lo,
                padded,
                favorites_allowed=favorites_allowed,
            )

        return dropped

    def _parse_keymap_record(
        self, act_lo: int, record: bytes, *, favorites_allowed: bool
    ) -> tuple[bool, bool]:
        act = record[0] if record else None
        if act != act_lo:
            return favorites_allowed, False

        button_id = record[1]
        device_id = record[2]
        command_id = record[9] if len(record) > 9 else button_id

        if button_id in BUTTONNAME_BY_CODE:
            self.buttons[act_lo].add(button_id)
            details: Dict[str, int] = {"device_id": device_id, "command_id": command_id}
            # Each 18-byte binding row carries its long-press triple at
            # (bench captures):
            #   [10]        long_press_device_id
            #   [11..16]    long_press_button_code (6B BE)
            #   [17]        long_press_button_id   (== long_press_command_id)
            # A row with no long press is simply ``long_press_device_id == 0``.
            # Earlier code additionally required ``record[11:15] == 0`` and
            # ``record[15] == 0x4E`` -- a signature that only matches the
            # *synthetic* button codes our own writer produces, so genuine
            # captured long-press codes (real IR, BT, etc.) were silently
            # dropped on backup.
            if len(record) >= 18 and record[10] != 0:
                details["long_press_device_id"] = record[10]
                details["long_press_command_id"] = record[17]
            self.button_details[act_lo][button_id] = details
            return False, True

        if favorites_allowed:
            self._upsert_activity_favorite_slot(
                act_lo,
                button_id=button_id,
                device_id=device_id,
                command_id=command_id,
                source="keymap",
            )
            return True, True
        return favorites_allowed, False

    def _upsert_activity_favorite_slot(
        self,
        act_lo: int,
        *,
        button_id: int,
        device_id: int,
        command_id: int,
        source: str,
    ) -> None:
        pair = (device_id & 0xFF, command_id & 0xFF)
        if pair[0] == 0 or pair[1] in (0x00, 0xFC):
            return

        self.activity_command_refs[act_lo].add(pair)
        slots = self.activity_favorite_slots[act_lo]

        for idx, slot in enumerate(slots):
            if (slot["device_id"], slot["command_id"]) != pair:
                continue
            existing_source = slot.get("source", "keymap")
            # Preserve legacy activity-map slots for compatibility, but prefer
            # keymap-derived favorite rows when both describe the same pair.
            if existing_source == "activity_map" and source != "activity_map":
                slots[idx] = {
                    "button_id": button_id,
                    "device_id": pair[0],
                    "command_id": pair[1],
                    "source": source,
                }
            return

        slots.append(
            {
                "button_id": button_id,
                "device_id": pair[0],
                "command_id": pair[1],
                "source": source,
            }
        )

    def get_activity_command_refs(self, act_lo: int) -> set[tuple[int, int]]:
        """Return the set of (device_id, command_id) pairs for the activity."""

        return set(self.activity_command_refs.get(act_lo, set()))

    def get_activity_favorite_slots(self, act_lo: int) -> list[dict[str, int]]:
        """Return metadata for favorite slots in this activity."""

        return list(self.activity_favorite_slots.get(act_lo, []))

    def record_activity_member(self, act_lo: int, device_id: int) -> None:
        """Record a device as being linked to the activity."""

        dev_lo = device_id & 0xFF
        if dev_lo:
            self.activity_members[act_lo & 0xFF].add(dev_lo)

    def get_activity_members(self, act_lo: int) -> list[int]:
        """Return linked device ids discovered for the activity."""

        return sorted(self.activity_members.get(act_lo & 0xFF, set()))

    def record_favorite_label(
        self, act_lo: int, device_id: int, command_id: int, label: str
    ) -> None:
        """Store the resolved label for a favorite command."""

        self.activity_favorite_labels[act_lo][(device_id, command_id)] = label

    def get_favorite_label(
        self, act_lo: int, device_id: int, command_id: int
    ) -> str | None:
        """Return the known label for a favorite command, if any."""

        return self.activity_favorite_labels.get(act_lo, {}).get((device_id, command_id))

    def get_activity_favorite_labels(self, act_lo: int) -> list[dict[str, int | str]]:
        """Return favorite slots decorated with resolved labels."""

        slots = self.activity_favorite_slots.get(act_lo, [])
        labels = self.activity_favorite_labels.get(act_lo, {})

        favorites: list[dict[str, int | str]] = []
        seen: set[tuple[int, int]] = set()
        for slot in slots:
            pair = (slot["device_id"], slot["command_id"])
            if pair in seen:
                continue
            label = labels.get(pair)
            if not label:
                continue
            seen.add(pair)
            favorites.append(
                {
                    "name": label,
                    "device_id": slot["device_id"],
                    "command_id": slot["command_id"],
                }
            )

        return favorites

    def replace_activity_macros(
        self, act_lo: int, macros: list[dict[str, int | str]]
    ) -> None:
        """Replace the cached macro list for ``act_lo``."""

        self.activity_macros[act_lo & 0xFF] = list(macros)

    def append_activity_macro(self, act_lo: int, command_id: int, label: str) -> None:
        """Record a single macro entry for an activity."""

        target = self.activity_macros.setdefault(act_lo & 0xFF, [])
        for entry in target:
            if entry.get("command_id") == command_id:
                entry["label"] = label
                return

        target.append({"command_id": command_id, "label": label})

    def get_activity_macros(self, act_lo: int) -> list[dict[str, int | str]]:
        """Return the known macro definitions for ``act_lo``."""

        return list(self.activity_macros.get(act_lo & 0xFF, []))

    def parse_device_commands(
        self,
        payload: bytes,
        dev_id: int,
        *,
        hub_version: str,
        count: int | None = None,
    ) -> Dict[int, str]:
        """Parse an assembled REQ_COMMANDS body into a ``{command_id: label}``.

        Uses the assembled fixed-stride schema parser
         :func:`commands.iter_command_records_from_assembled`
        
        

        ``count`` may be supplied explicitly (e.g. from the page-1 header's
        ``total_commands`` field). If omitted, it is inferred from
        ``len(payload) // stride`` — correct for well-formed real wire data
        (always a clean multiple of the stride) and graceful for slightly
        malformed inputs because the parser silently stops at truncated
        records.
        """

        stride = (
            COMMAND_RECORD_STRIDE_X1
            if hub_version == HUB_VERSION_X1
            else COMMAND_RECORD_STRIDE_X1S_X2
        )
        effective_count = count if count is not None else len(payload) // stride

        commands_found: Dict[int, str] = {}
        for record in iter_command_records_from_assembled(
            payload,
            count=effective_count,
            dev_id=dev_id,
            hub_version=hub_version,
        ):
            # control[0] is the codec selector; control[1..7] is the
            # 6-byte canonical button code (BE). Surface both into the
            # per-command metadata cache so backup can capture them
            # without re-fetching the records.
            if len(record.control) >= 7:
                self.command_metadata[dev_id & 0xFF][record.command_id & 0xFF] = {
                    "library_type": record.control[0] & 0xFF,
                    "button_code": int.from_bytes(record.control[1:7], "big"),
                    "sort_id": record.sort_id & 0xFF,
                }
            if record.command_id not in commands_found and record.label:
                commands_found[record.command_id] = record.label
        return commands_found

    def record_virtual_device(
        self,
        device_id: int,
        *,
        name: str,
        button_id: int | None = None,
        method: str | None = None,
        url: str | None = None,
        headers: dict[str, str] | None = None,
        button_name: str | None = None,
    ) -> None:
        # Observe-mode capture of the vendor app's IP command traffic. It
        # lives in its own namespace: the device catalog and keymaps are the
        # hub's truth, and a managed Wifi device's brand is its deploy
        # commit marker, so this never writes state.devices or state.buttons.
        brand = "Virtual HTTP"
        meta: Dict[str, Any] = {
            "device_id": device_id & 0xFF,
            "name": name,
            "brand": brand,
        }
        if method is not None:
            meta["method"] = method
        if url is not None:
            meta["url"] = url
        if headers is not None:
            meta["headers"] = headers
        if button_name is not None:
            meta["button_name"] = button_name
        if button_id is not None:
            self.ip_buttons[device_id & 0xFF][button_id] = meta
        self.ip_devices[device_id & 0xFF] = meta

    def record_app_activation(
        self,
        *,
        ent_id: int,
        ent_kind: str,
        ent_name: str,
        command_id: int,
        command_label: str | None,
        button_label: str | None,
        direction: str,
        ts: Optional[float] = None,
    ) -> dict[str, Any]:
        timestamp = ts if ts is not None else time.time()
        record = {
            "timestamp": timestamp,
            "iso_time": time.strftime("%Y-%m-%dT%H:%M:%S", time.localtime(timestamp)),
            "direction": direction,
            "entity_id": ent_id,
            "entity_kind": ent_kind,
            "entity_name": ent_name,
            "command_id": command_id,
            "command_label": command_label,
            "button_label": button_label,
        }
        self.app_activations.append(record)
        return record

    def get_app_activations(self) -> list[dict[str, Any]]:
        return list(self.app_activations)


_LIVE_READ_ATTEMPTS = 5


def reads_live_state(fn: Callable[..., Any]) -> Callable[..., Any]:
    """Retry a whole-cache read that a concurrent ingest disturbed.

    The frame thread keeps ingesting (new keys in the command, keymap and
    catalog dicts) while a consumer projects the cache on another thread,
    and a dict that grows mid-iteration raises ``RuntimeError``. The
    wrapped reads have no side effects, so they are simply run again.
    """

    @functools.wraps(fn)
    def wrapper(*args: Any, **kwargs: Any) -> Any:
        for attempt in range(_LIVE_READ_ATTEMPTS):
            try:
                return fn(*args, **kwargs)
            except RuntimeError as exc:
                if "during iteration" not in str(exc) or attempt == _LIVE_READ_ATTEMPTS - 1:
                    raise
                time.sleep(0.005)
        raise AssertionError("unreachable")

    return wrapper


class BurstScheduler:
    # ``response_grace`` is the fallback window the scheduler waits — for the
    # first frame, between frames, and after the last frame — before it treats
    # a burst as finished. It is only ever reached on a slow or degraded hub:
    # every read burst (activities, devices, activity_map, commands, macros,
    # buttons, ir_dump) detects its own completion from the frame stream and
    # calls ``finish()`` / ``try_finish_*`` the instant the last expected frame
    # arrives, so a healthy hub never waits on this timer. Because of that we
    # can afford a generous 5s window with no added latency for healthy
    # hubs, while giving a congested link
    # enough time to answer instead of being mistaken for an empty or partial
    # response.
    #
    # Threads: executor threads enqueue while the frame thread starts and
    # finishes bursts, so every state transition happens under ``_lock``.
    # Senders and listeners always run outside it: the frame thread calls in
    # here while holding transport locks, and a sender takes those locks.
    #
    # Exchanges: an ``exchange:<name>`` pseudo-burst holds the wire for a
    # blocking request/response scope. A read burst a handler starts inside
    # it (an exchange that sends REQ_MACRO_LABELS, say) nests under the hold:
    # its own listeners fire when it ends, but the wire stays held and the
    # queue waits for :meth:`end_exchange`.
    #
    # Claimants: an exchange waiting for the wire (see :meth:`claimant`)
    # goes ahead of queued reads. While one waits, a burst's end leaves the
    # wire quiet instead of starting the next queued read, so a steady
    # stream of catalog reads can never starve an exchange; the queue
    # drains when the exchange ends. A read burst already queued and not
    # yet sent absorbs an identical request.
    def __init__(self, *, idle_s: float = 0.15, response_grace: float = 5.0) -> None:
        self.idle_s = idle_s
        self.response_grace = response_grace
        self.active = False
        self.kind: str | None = None
        self.last_ts = 0.0
        self.queue: list[tuple[int, bytes, bool, Optional[str]]] = []
        self.listeners: dict[str, list[Callable[[str], None]]] = {}
        # Called for every burst end regardless of key (after the keyed
        # listeners); the engine's cache-generation bump lives here.
        self.any_listeners: list[Callable[[str], None]] = []
        # Called with the burst kind of every queued read dropped because
        # commands were blocked when its turn came (it was never sent).
        self.dropped_listeners: list[Callable[[str], None]] = []
        # Called as (kind, elapsed_s, silent_s, replied) for every read that
        # ends on ``response_grace`` instead of on its own end detection:
        # how long since the request, how long the hub was silent, and
        # whether any frame arrived at all. On a healthy hub this never
        # fires, so each call is evidence of a slow hub or a read whose end
        # detection missed a case.
        self.silence_listeners: list[Callable[[str, float, float, bool], None]] = []
        # Called as (kind, elapsed_s) for a read that ended because the hub
        # connection changed (abandon()): nothing more can arrive for it.
        self.abandoned_listeners: list[Callable[[str, float], None]] = []
        # When the current burst started, and its ``last_ts`` before any
        # frame arrived (a later ``last_ts`` means the hub answered).
        self._started_ts = 0.0
        self._first_deadline = 0.0
        # The silence window the current burst was last given: usually
        # ``response_grace``, longer while a counted list still has rows
        # to come (see ``start``).
        self.window = response_grace
        # The read abandon() marked; the next tick ends it.
        self._abandoned_kind: str | None = None
        # The exchange kind a nested read burst is holding the wire for.
        self._held_by: str | None = None
        # Exchanges currently waiting for the wire.
        self._claimants = 0
        self._lock = threading.RLock()

    def on_burst_end(self, key: str, cb: Callable[[str], None]) -> None:
        self.listeners.setdefault(key, []).append(cb)

    def on_any_burst_end(self, cb: Callable[[str], None]) -> None:
        self.any_listeners.append(cb)

    def on_dropped(self, cb: Callable[[str], None]) -> None:
        self.dropped_listeners.append(cb)

    def on_silence_end(self, cb: Callable[[str, float, float, bool], None]) -> None:
        self.silence_listeners.append(cb)

    def on_abandoned(self, cb: Callable[[str, float], None]) -> None:
        self.abandoned_listeners.append(cb)

    def abandon(self) -> None:
        """The hub connection changed: drop what the old connection had in flight.

        No reply can come any more for the active read: it ends at the next
        tick, reporting to the abandoned listeners instead of the silence
        listeners, rather than holding the wire for ``response_grace`` on
        the new connection. Requests queued for the old connection are
        dropped, reported like any dropped read. An exchange keeps the wire
        (its owner ends it); a read nested under one gives the wire back to
        it. A request queued after this call is kept, so the new
        connection's first request goes out on that tick.

        Callable from any thread: the state changes under ``_lock`` here,
        and the read's end listeners run on the tick's (frame) thread.
        """

        with self._lock:
            dropped = [kind for (_op, _payload, _is_burst, kind) in self.queue if kind]
            self.queue.clear()
            if self.active and not self._is_exchange(self.kind):
                self._abandoned_kind = self.kind
                self.last_ts = float("-inf")
        for kind in dropped:
            for cb in self.dropped_listeners:
                cb(kind)

    @staticmethod
    def _is_exchange(kind: str | None) -> bool:
        return kind is not None and kind.startswith("exchange:")

    def start(self, kind: str, *, now: Optional[float] = None, window: Optional[float] = None) -> None:
        """Start ``kind``, or push its silence deadline out if it is the
        read already running (the catalog row handlers call this per row).

        ``window`` replaces ``response_grace`` for this deadline only: a
        counted list that still has rows to come may wait longer for the
        next one than a request waits for its first frame.
        """

        with self._lock:
            base = time.monotonic() if now is None else now
            grace = self.response_grace if window is None else window
            if self.active and self.kind == kind and not self._is_exchange(kind):
                # A further frame of the running read: keep when it
                # started, so the silence report counts from the request
                # and knows the hub replied.
                self.last_ts = base + grace
                self.window = grace
                self._abandoned_kind = None
                return
            if self._is_exchange(kind):
                self._held_by = None
            elif self.active and self._is_exchange(self.kind):
                self._held_by = self.kind
            self.active = True
            self.kind = kind
            self.last_ts = base + grace
            self.window = grace
            self._started_ts = base
            self._first_deadline = self.last_ts
            self._abandoned_kind = None

    def read_deadline(self, kinds: tuple[str, ...]) -> float | None:
        """When the running read ends on silence, if it is one of ``kinds``
        (``None`` otherwise): ``last_ts`` plus the idle gap the tick needs."""

        with self._lock:
            if self.active and self.kind in kinds:
                return self.last_ts + self.idle_s
            return None

    def has_read(self, kind: str) -> bool:
        """``kind`` is on the wire or queued for it."""

        with self._lock:
            if self.active and self.kind == kind:
                return True
            return any(queued_kind == kind for (_op, _payload, _is_burst, queued_kind) in self.queue)

    def try_claim(self, kind: str, *, now: Optional[float] = None) -> bool:
        """Start ``kind`` only if the wire is quiet, atomically: a burst
        another thread starts between a caller's check and its start can
        never be overwritten."""

        with self._lock:
            if self.active:
                return False
            self.start(kind, now=now)
            return True

    def idle(self) -> bool:
        """No read in flight and none queued: every read asked for so far
        has been answered or given up on."""

        with self._lock:
            return not self.active and not self.queue

    @contextlib.contextmanager
    def claimant(self):
        """Scope in which the caller waits for the wire ahead of the queue."""

        with self._lock:
            self._claimants += 1
        try:
            yield
        finally:
            with self._lock:
                self._claimants -= 1

    def queue_or_send(
        self,
        *,
        opcode: int,
        payload: bytes,
        expects_burst: bool,
        burst_kind: Optional[str],
        can_issue: Callable[[], bool],
        sender: Callable[[int, bytes], None],
        now: Optional[float] = None,
    ) -> bool:
        is_burst = expects_burst
        current_time = time.monotonic() if now is None else now

        if not can_issue():
            return False

        with self._lock:
            if self.active or self.queue or self._claimants:
                entry = (opcode, payload, is_burst, burst_kind)
                if not (is_burst and entry in self.queue):
                    self.queue.append(entry)
                return True
            if is_burst:
                self.start(burst_kind or "generic", now=current_time)

        sender(opcode, payload)
        return True

    def tick(
        self,
        now: float,
        *,
        can_issue: Callable[[], bool],
        sender: Callable[[int, bytes], None],
    ) -> None:
        silence: tuple[str, float, float, bool] | None = None
        abandoned: tuple[str, float] | None = None
        with self._lock:
            # Only the exchange's own ``end_exchange`` may finish its
            # pseudo-burst; the idle tick must never drain mid-exchange.
            if self._is_exchange(self.kind):
                return
            if self.active and now - self.last_ts < self.idle_s:
                return
            if self.active:
                if self._abandoned_kind is not None and self._abandoned_kind == self.kind:
                    # The hub connection changed under it (abandon()).
                    abandoned = (self._abandoned_kind, max(0.0, now - self._started_ts))
                else:
                    # A read ending here ran out of ``response_grace``: its
                    # own end detection never fired.
                    silence = self._silence_report(now)
                self._abandoned_kind = None
            if self._held_by is not None:
                ended = self._resume_exchange()
            elif self.active or self.queue:
                # (Inactive with a queue is a backstop; enqueue never
                # leaves one behind.)
                ended = None
            else:
                return
        if abandoned is not None:
            for cb in self.abandoned_listeners:
                cb(*abandoned)
        if silence is not None:
            self._notify_silence_end(*silence)
        if ended is not None:
            self._notify_burst_end(ended)
            return
        self._drain(can_issue=can_issue, sender=sender, now=now)

    def _silence_report(self, now: float) -> tuple[str, float, float, bool]:
        """Describe the read the idle tick is about to end (caller holds
        ``_lock``): its kind, seconds since it started, seconds since the
        hub's last frame, and whether the hub sent any frame at all."""

        replied = self.last_ts > self._first_deadline
        last_frame = self.last_ts - self.window
        return (
            self.kind or "generic",
            max(0.0, now - self._started_ts),
            max(0.0, now - last_frame),
            replied,
        )

    def _notify_silence_end(self, kind: str, elapsed_s: float, silent_s: float, replied: bool) -> None:
        for cb in self.silence_listeners:
            cb(kind, elapsed_s, silent_s, replied)

    def finish(
        self,
        key: str,
        *,
        can_issue: Callable[[], bool],
        sender: Callable[[int, bytes], None],
        now: Optional[float] = None,
    ) -> bool:
        with self._lock:
            if not self.active or self.kind != key:
                return False
            nested = self._held_by is not None
            if nested:
                self._resume_exchange()
        if nested:
            self._notify_burst_end(key)
            return True
        self._drain(
            can_issue=can_issue,
            sender=sender,
            now=time.monotonic() if now is None else now,
        )
        return True

    def end_exchange(
        self,
        *,
        can_issue: Callable[[], bool],
        sender: Callable[[int, bytes], None],
    ) -> None:
        """Release an exchange's hold and drain what queued behind it.

        A read burst still nested under the hold ends here too (its
        listeners fire first), so nothing can keep the wire held after
        the exchange scope closes.
        """

        with self._lock:
            ended = self._resume_exchange() if self._held_by is not None else None
            if not self.active and not self.queue:
                return
        if ended is not None:
            self._notify_burst_end(ended)
        self._drain(can_issue=can_issue, sender=sender, now=time.monotonic())

    def _resume_exchange(self) -> str:
        """End a nested read burst and give the wire back to its exchange
        (caller holds ``_lock``). Returns the ended burst's kind."""

        ended = self.kind or "generic"
        self.kind = self._held_by
        self._held_by = None
        self.active = True
        return ended

    def _drain(
        self,
        *,
        can_issue: Callable[[], bool],
        sender: Callable[[int, bytes], None],
        now: float,
    ) -> None:
        with self._lock:
            finished_kind = self.kind or "generic"
            was_active = self.active
            self.active = False
            self.kind = None
            self._held_by = None

        # Listeners run before the queue is popped: they may inspect what
        # is still waiting (see CatalogMixin._activities_read_queued).
        if was_active:
            self._notify_burst_end(finished_kind)

        to_send: list[tuple[int, bytes]] = []
        dropped: list[str] = []
        with self._lock:
            # Another thread may have started a burst since the lock was
            # released; the queue then waits for that burst to end.
            while self.queue and not self.active and not self._claimants:
                op, payload, is_burst, next_kind = self.queue.pop(0)
                if not can_issue():
                    if next_kind:
                        dropped.append(next_kind)
                    continue
                if is_burst:
                    self.start(next_kind or "generic", now=now)
                to_send.append((op, payload))

        for op, payload in to_send:
            sender(op, payload)
        for kind in dropped:
            for cb in self.dropped_listeners:
                cb(kind)

    def _notify_burst_end(self, key: str) -> None:
        for cb in self.listeners.get(key, []):
            cb(key)
        if ":" in key:
            prefix = key.split(":", 1)[0]
            for cb in self.listeners.get(prefix, []):
                cb(key)
        for cb in self.any_listeners:
            cb(key)


