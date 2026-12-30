"""Restore-side orchestration mixin for :class:`X1Proxy`.

Houses the device- and activity-backup replay code paths -- everything
that turns a backup payload back into a sequence of wire writes against
a live hub. The mixin captures roughly nine hundred lines that used to
sit inline in ``x1_proxy.py`` and presents them through one public entry
per entity kind (``restore_device``, ``restore_activity``) plus a small
family of private helpers that map source-side identifiers onto the ids
the destination hub assigns at create time.

The orchestrators are intentionally thin: each step either delegates to
an existing schema-driven builder (``build_device_create_step``,
``build_inputs_write``, ``build_button_binding_step``, ...) or to a
``persist_*`` method on the proxy. No wire bytes are constructed here.
"""

from __future__ import annotations

from dataclasses import dataclass, field, replace
from typing import Any, TYPE_CHECKING

from .hub_versions import (
    ACTIVITY_BACKUP_SCHEMA_VERSION,
    DEVICE_BACKUP_SCHEMA_VERSION,
    HUB_BUNDLE_SCHEMA_VERSION,
    HUB_VERSION_X1,
)
from .device_create import (
    FAMILY_ACTIVITY_CREATE,
    DeviceCreateRequest,
    DeviceCreateResult,
    build_button_binding_step,
    build_command_write_steps,
    build_device_create_step,
    build_device_update_step,
    build_key_sort_steps,
    build_macro_steps,
    build_macro_step_record,
    build_set_idle_behavior_step,
    run_device_create,
    synthesize_command_code,
)
from .backup_export import PAYLOAD_PROFILE_FULL
from .entity_refs import iter_entity_references
from .entity_tables import forget_entity_detail
from .blob_decoders import encode_decoded_blob, try_decode_blob
from .devices import device_config_from_backup
from .inputs import ControlKeyBlock, FavoriteSlot, InputEntry, build_inputs_write
from .protocol_const import (
    DEVICE_CLASS_BLUETOOTH,
    DEVICE_CLASS_IR,
    DEVICE_CLASS_RF_315,
    DEVICE_CLASS_RF_433,
    DEVICE_CLASS_WIFI_HUE,
    DEVICE_CLASS_WIFI_IP,
    DEVICE_CLASS_WIFI_MQTT,
    DEVICE_CLASS_WIFI_ROKU,
    DEVICE_CLASS_WIFI_SONOS,
    HUB_OWNED_DEVICE_CLASSES,
    MATTER_DEVICE_ID,
    ButtonName,
    classify_device_class_code,
    is_hub_owned_device,
    known_public_device_classes,
    normalize_device_class,
)
from .hub_versions import HUB_VERSION_X2

if TYPE_CHECKING:
    from .proxy_host import _ProxyHost

# The hub's shared 8-bit entity-id space: devices are 0x01-0x63,
# activities 0x65-0xFF (see docs/protocol/data-structures.md). Inside a
# binding / macro step / favourite, an id at or above this threshold is
# the activity's own id (a macro-target binding) or a reference to another
# activity, which restore refuses: one activity never links to another
# (L-B25).
ACTIVITY_ENTITY_ID_MIN = 0x65

# Device ids the hub keeps for itself (the X2's Matter device). A restore
# never creates one; an activity's reference to it is written as-is when the
# destination hub has the device and skipped like any unmapped row when it
# does not.
HUB_OWNED_DEVICE_IDS = frozenset({MATTER_DEVICE_ID})


def _idle_behavior_mode(device_block: dict[str, Any]) -> int | None:
    """Resolve a device backup block's idle / automatic-power mode byte.

    Only the dedicated ``idle_behavior`` field (the 0x0242 reply byte)
    counts; ``None`` means the capture has no usable value and no
    ``SET_IDLE_BEHAVIOR`` write should happen. The historic fallback to
    the bundle's ``power_mode`` field is deliberately gone: that field
    holds the record-tail byte, which bench captures (2026-08-25) show
    is a different, always-1-in-practice value, so the fallback wrote
    mode 1 over devices whose real idle byte was 0, 2, 3, or 4. A
    missing value stays unknown; the record byte is never substituted.
    """

    raw = device_block.get("idle_behavior")
    if raw is None:
        return None
    try:
        return int(raw) & 0xFF
    except (TypeError, ValueError):
        return None


def _key_sort_table_has_positions(msg_hex: str) -> bool:
    """Return whether a captured key-sort table assigns any real position.

    The table is a flat stream of ``(command_id, sort_position)`` pairs.
    Hubs report commands that were never given a device-browse slot with
    the ``0xFF`` "unpositioned" sentinel in the position byte (and ``0x00``
    also means unpositioned -- positions are 1-based; the command-add sort
    registration mirrors that by treating ``sort_id == 0`` as unset), and
    answer KEY_SORT *reads* with STATUS_ACK status=0x07 when no table
    exists at all -- but they reject a *write* whose pairs carry no real
    position (STATUS_ACK status=0x06, X1S bench 2026-07-14, observed for
    both an all-0xFF table and one whose only non-0xFF byte was 0x00).
    Such a table orders nothing, so restore treats it the same as "no
    key-sort data" and skips the write; tables with at least one real
    1-based position are replayed verbatim, sentinel pairs included (the
    hub accepts those).
    """

    try:
        msg_bytes = bytes.fromhex(msg_hex)
    except ValueError:
        # Leave malformed hex to build_key_sort_steps' own validation.
        return True
    return any(
        msg_bytes[index] not in (0x00, 0xFF)
        for index in range(1, len(msg_bytes), 2)
    )


def _display_order_key(sort: int, entity_id: int) -> tuple[int, int, int]:
    """Display order as the remote and the app show it: the stored sort
    byte first, rows without one (``0``) after them by id (the facade's
    ``_catalog_order_key``, the HA cache view)."""

    return (0, sort, entity_id) if sort else (1, 0, entity_id)


def _bundle_display_order(entries: list[Any]) -> list[int]:
    """Source ids of a bundle's devices or activities in display order.

    A backup lists entities by id; the order the user sees is in each
    record's ``sort``.
    """

    keyed = []
    for entry in entries:
        block = entry.get("device") if isinstance(entry, dict) else None
        if not isinstance(block, dict):
            continue
        try:
            entity_id = int(block.get("device_id") or 0) & 0xFF
            sort = int(block.get("sort") or 0) & 0xFF
        except (TypeError, ValueError):
            continue
        if entity_id:
            keyed.append((_display_order_key(sort, entity_id), entity_id))
    return [entity_id for _key, entity_id in sorted(keyed)]


def _input_create_step_factory():
    # Imported lazily to avoid a circular import at module load: the
    # helper lives in ``x1_proxy`` because it sits next to the other
    # module-level CreateStep builders that haven't moved yet.
    from .x1_proxy import _input_create_step

    return _input_create_step


def _restore_device_dict_from_result(
    request: DeviceCreateRequest,
    result: DeviceCreateResult,
) -> dict[str, Any]:
    """Convert a :class:`DeviceCreateResult` into the legacy restore dict.

    All device classes now share the canonical IR/BT/RF result-counter
    surface; wifi network-callback devices replay their command records
    through :meth:`persist_command_record` the same way BT/RF do, so
    their counters land in :class:`DeviceCreateResult` directly.
    """

    return {
        "status": "success",
        "device_id": result.device_id,
        "restored_commands": result.restored_commands,
        "restored_button_bindings": result.restored_button_bindings,
        "restored_macros": result.restored_macros,
        "restored_inputs": result.restored_inputs,
        "skipped_favorites": result.skipped_favorites,
        "skipped_macro_steps": result.skipped_macro_steps,
        "skipped_button_bindings": result.skipped_button_bindings,
        "command_id_map": {
            str(old): new for old, new in sorted(result.command_id_map.items())
        },
    }


def _run_create_sequence(*args, **kwargs):
    # Route through the ``x1_proxy`` module so call sites pick up any
    # monkeypatch of ``x1_proxy.run_create_sequence`` -- test fixtures
    # that stub create-sequence orchestration target that symbol.
    from . import x1_proxy as _xp

    return _xp.run_create_sequence(*args, **kwargs)


_X1_IMPORT_COMMAND_ACK_TIMEOUT = 10.0
# Command records of an X2 MQTT device ack in 1-4 s and now and then past
# 5 s; a 5 s timeout rolled the whole create back while the hub was still
# working on the write (PR #342, contributed by MasterDevwi).
_X2_MQTT_COMMAND_ACK_TIMEOUT = 15.0
_COMMAND_ACK_TIMEOUT = 5.0


@dataclass
class _DeviceReplayParts:
    """The replay steps a restored device needs, built once for both
    device-create flows, with the counters for what was dropped."""

    command_steps: list[Any]
    command_id_map: dict[int, int]
    command_names: dict[int, str]
    inputs_step: Any = None
    restored_inputs: int = 0
    macro_steps: list[Any] = field(default_factory=list)
    restored_macros: int = 0
    skipped_macro_steps: int = 0
    binding_steps: list[Any] = field(default_factory=list)
    skipped_button_bindings: int = 0


class RestoreMixin(_ProxyHost if TYPE_CHECKING else object):
    """Mixin providing device/activity restore orchestration."""

    def _restore_device_class(self, device_block: dict[str, Any]) -> str | None:
        """Return the normalized device class declared by a backup payload.

        A block without a class name falls back to its class code: RF
        devices were exported with ``device_class: None`` before their
        codes were mapped, and the code still identifies them.
        """

        declared = normalize_device_class(device_block.get("device_class"))
        if declared is not None:
            return declared
        return classify_device_class_code(device_block.get("device_class_code"))

    @staticmethod
    def _command_restore_data(command_row: dict[str, Any]) -> dict[str, Any] | None:
        restore_data = command_row.get("restore_data")
        return dict(restore_data) if isinstance(restore_data, dict) else None

    @staticmethod
    def _edited_command_data_hex(
        restore_data: dict[str, Any],
        command_id: int,
    ) -> str | None:
        # When a backup row carries ``decoded.edited = true`` the user has
        # hand-modified the structured payload; re-encode from ``decoded``
        # and verify the encoder is round-trip-stable before letting those
        # bytes near the hub. Returns the new hex string, or ``None`` if
        # the row is a pristine capture (the common case). Raises
        # ``ValueError`` on any encode / round-trip failure so a silent
        # fallback to the stale ``data_hex`` cannot mask a dropped edit.
        #
        # Round-trip verification keys off ``decoded["class"]`` — the
        # decoded block is self-describing, and the outer device-level
        # ``device_class`` is not guaranteed to be present in
        # hand-edited bundles.
        decoded = restore_data.get("decoded")
        if not isinstance(decoded, dict):
            return None
        if not bool(decoded.get("edited")):
            return None
        try:
            encoded = encode_decoded_blob(decoded)
        except (ValueError, KeyError, TypeError) as exc:
            raise ValueError(
                f"command_id {command_id}: edited decoded block could not be "
                f"re-encoded ({exc})"
            ) from exc
        verify = try_decode_blob(decoded.get("class"), encoded)
        if verify is None:
            raise ValueError(
                f"command_id {command_id}: edited decoded block failed "
                f"round-trip self-check"
            )
        if verify.get("fields") != decoded.get("fields") or verify.get(
            "trailer_hex", ""
        ) != decoded.get("trailer_hex", ""):
            raise ValueError(
                f"command_id {command_id}: edited decoded block does not "
                f"round-trip to the same fields"
            )
        return encoded.hex()

    def _validate_restore_capabilities(
        self,
        *,
        hub_version: str,
        device_class: str | None,
        payload: dict[str, Any],
    ) -> None:
        """Fail fast when the current restore path lacks a required writer."""

        known_public_classes = set(known_public_device_classes())

        if device_class in HUB_OWNED_DEVICE_CLASSES:
            raise ValueError(
                f"the {device_class} device belongs to the hub: the hub creates "
                "it itself, so it is never restored on its own (a whole-hub "
                "restore keeps the one the hub has)"
            )

        if device_class is not None and device_class not in known_public_classes:
            raise ValueError(
                "restore_device does not recognize "
                f"device_class={device_class!r} in the public device registry"
            )

        # Non-IR codecs (BT, RF, and the network-callback wifi variants)
        # all live in the same family-0x0E command-record table; the
        # restore path replays them through ``persist_command_record``
        # using the ``hub_code_record`` metadata captured at backup time.
        # Every row that IS present must carry that metadata. An empty
        # command list is fine: an empty device backup is a legitimate
        # export, and the Hub tab's "Add device" creates exactly that
        # (head record only, commands come later through the editor).
        if device_class in (
            DEVICE_CLASS_BLUETOOTH,
            DEVICE_CLASS_RF_315,
            DEVICE_CLASS_RF_433,
            DEVICE_CLASS_WIFI_ROKU,
            DEVICE_CLASS_WIFI_IP,
            DEVICE_CLASS_WIFI_HUE,
            DEVICE_CLASS_WIFI_MQTT,
            DEVICE_CLASS_WIFI_SONOS,
        ):
            command_rows = payload.get("commands")
            if command_rows is None:
                command_rows = []
            if not isinstance(command_rows, list):
                raise ValueError(
                    f"restore_device for {device_class} devices needs a command list"
                )
            for row in command_rows:
                if not isinstance(row, dict):
                    continue
                restore_data = self._command_restore_data(row)
                if (
                    not isinstance(restore_data, dict)
                    or restore_data.get("transport") != "hub_code_record"
                    or restore_data.get("library_type") is None
                    or not str(restore_data.get("data_hex") or "").strip()
                ):
                    raise ValueError(
                        "restore_device for "
                        f"{device_class} devices needs command restore metadata "
                        "(library_type/data_hex/button slot) in each command row"
                    )
            return

        if device_class != DEVICE_CLASS_IR:
            raise ValueError(
                "restore_device command replay is not implemented yet for "
                f"device_class={device_class or 'unknown'}"
            )

        # Phase 3 unified the family-0x46 inputs writer; the historical
        # "X1-only post-step" guard is gone. Button bindings, macros and
        # inputs replay through schema-driven builders on every variant
        # now; if a future variant lands an entirely new layout the
        # mismatch surfaces as a wire-schema lookup error, not a guard
        # at this layer.

    def _resolve_macro_step_duration(
        self,
        *,
        request: "DeviceCreateRequest",
        button_id: int,
        src_device_id: int,
        new_step_device: int,
        step_command_id: int,
        raw_duration: int,
    ) -> tuple[int, bool]:
        """Translate an activity-macro step's ``duration`` byte at restore time.

        For most macro steps the byte is an opaque hold/timing value
        that round-trips byte-for-byte. The exception is
        ``(device, key_id=0xC5)`` rows in a POWER_ON macro: there the
        byte is the 1-based position of the input in the *source*
        device's input list at backup time (the list's order, never an
        entry's ``input_index`` byte: issue #340). The restored device's
        list can differ (a command that did not map is dropped), so the
        byte is re-resolved.

        Resolution chain (only entered when the request carries
        bundle context, i.e. during a hub-bundle restore):

        1. Source ordinal -> source device's input row's
           ``command_id`` (via the bundled device's
           ``input_record.entries``).
        2. Source ``command_id`` -> destination ``command_id`` via the
           per-source-device map captured during the devices phase.
        3. Destination ``command_id`` -> destination ordinal via a
           live ``query_device_input_index`` on the new device.

        Any step that breaks the chain (no source input row matches,
        no command_id translation, hub doesn't answer the input-index
        query) keeps the raw duration and the caller increments
        ``skipped_input_ordinals``; the surrounding macro entries
        are emitted unchanged.

        Returns ``(resolved_duration, ordinal_skipped)``.
        """

        if step_command_id != 0xC5 or raw_duration == 0:
            return raw_duration, False

        bundle_devices = request.bundle_devices_by_source_id
        command_id_maps = request.command_id_maps_by_source_device_id
        if not bundle_devices or not command_id_maps:
            # No bundle context (standalone restore_activity call).
            # The raw duration is the only signal we have; preserve
            # it byte-for-byte. Callers that need correctness across
            # hubs should restore via the bundle path.
            return raw_duration, False

        source_device_payload = bundle_devices.get(src_device_id)
        if not isinstance(source_device_payload, dict):
            self._log.warning(
                "[RESTORE] activity macro key=0x%02X dev=0x%02X 0xC5 step "
                "ordinal=%d: source device not present in bundle; "
                "preserving raw duration",
                button_id,
                src_device_id,
                raw_duration,
            )
            return raw_duration, True

        # Real device backups carry the input list under
        # ``input_record.entries`` (that is what ``backup_device`` /
        # ``assemble_device_backup`` produce). A bare top-level ``inputs``
        # list is also accepted for callers that pre-project it. The
        # resolver historically only read ``inputs``, which no producer
        # ever writes, so 0xC5 ordinal re-resolution silently no-op'd on
        # every real bundle restore (live-bench finding, backup/restore
        # chunk 4).
        source_inputs = source_device_payload.get("inputs")
        if not isinstance(source_inputs, list):
            input_record = source_device_payload.get("input_record")
            if isinstance(input_record, dict):
                entries = input_record.get("entries")
                if isinstance(entries, list):
                    source_inputs = entries
        if not isinstance(source_inputs, list):
            self._log.warning(
                "[RESTORE] activity macro key=0x%02X dev=0x%02X 0xC5 step "
                "ordinal=%d: source device has no inputs block; "
                "preserving raw duration",
                button_id,
                src_device_id,
                raw_duration,
            )
            return raw_duration, True

        source_command_id: int | None = None
        if raw_duration <= len(source_inputs):
            input_row = source_inputs[raw_duration - 1]
            if isinstance(input_row, dict):
                source_command_id = int(input_row.get("command_id", 0) or 0) & 0xFF
        if not source_command_id:
            self._log.warning(
                "[RESTORE] activity macro key=0x%02X dev=0x%02X 0xC5 step "
                "ordinal=%d: source device has no input at that "
                "position; preserving raw duration",
                button_id,
                src_device_id,
                raw_duration,
            )
            return raw_duration, True

        cmd_map = command_id_maps.get(src_device_id) or {}
        new_command_id = int(cmd_map.get(source_command_id, 0)) & 0xFF
        if not new_command_id:
            self._log.warning(
                "[RESTORE] activity macro key=0x%02X dev=0x%02X 0xC5 step "
                "ordinal=%d -> source cmd=0x%02X has no destination "
                "command_id in the per-device map; preserving raw duration",
                button_id,
                src_device_id,
                raw_duration,
                source_command_id,
            )
            return raw_duration, True

        try:
            new_ordinal = self.query_device_input_index(
                new_step_device, new_command_id
            )
        except Exception:
            # Defensive: a hub that errors mid-resolution shouldn't
            # crash the whole macro replay -- log and preserve the
            # raw byte.
            self._log.exception(
                "[RESTORE] activity macro key=0x%02X dev=0x%02X 0xC5 step: "
                "query_device_input_index raised; preserving raw duration",
                button_id,
                new_step_device,
            )
            return raw_duration, True

        if not new_ordinal:
            self._log.warning(
                "[RESTORE] activity macro key=0x%02X dev=0x%02X 0xC5 step "
                "ordinal=%d -> src cmd=0x%02X -> new cmd=0x%02X: destination "
                "hub returned no ordinal; preserving raw duration",
                button_id,
                new_step_device,
                raw_duration,
                source_command_id,
                new_command_id,
            )
            return raw_duration, True

        return new_ordinal & 0xFF, False

    @staticmethod
    def _coerce_button_code(raw: Any) -> int:
        """Read a backup ``button_code`` field which may be int or hex string."""

        if isinstance(raw, int):
            return raw & 0xFFFFFFFFFFFF
        if isinstance(raw, str):
            stripped = raw.strip().replace(" ", "")
            if not stripped:
                return 0
            try:
                if any(ch in "abcdefABCDEF" for ch in stripped) or stripped.startswith(("0x", "0X")):
                    return int(stripped, 16) & 0xFFFFFFFFFFFF
                return int(stripped) & 0xFFFFFFFFFFFF
            except ValueError:
                return 0
        return 0

    def _build_restore_command_batch(
        self,
        *,
        payload: dict[str, Any],
        device_id: int,
        strict: bool,
        ack_timeout: float = 5.0,
    ) -> tuple[list[Any], dict[int, int], dict[int, int], dict[int, str]]:
        """Build one app-style command burst for a restored device."""

        command_rows = payload.get("commands")
        if not isinstance(command_rows, list):
            command_rows = []

        descriptors: list[dict[str, Any]] = []
        seen_command_ids: set[int] = set()
        for row in sorted(
            (item for item in command_rows if isinstance(item, dict)),
            key=lambda item: int(item.get("command_id", 0)),
        ):
            command_id = int(row.get("command_id", 0)) & 0xFF
            if command_id == 0:
                continue
            if command_id in seen_command_ids:
                raise ValueError(
                    f"duplicate backup command_id 0x{command_id:02X} in restore payload"
                )
            seen_command_ids.add(command_id)

            restore_data = self._command_restore_data(row)
            if not isinstance(restore_data, dict):
                if strict:
                    raise ValueError(
                        f"command_id {command_id} is missing hub_code_record restore data"
                    )
                continue
            if restore_data.get("transport") != "hub_code_record":
                if strict:
                    raise ValueError(
                        f"command_id {command_id} is missing hub_code_record restore data"
                    )
                continue

            edited_hex = self._edited_command_data_hex(restore_data, command_id)
            if edited_hex is not None:
                data_hex = edited_hex
            else:
                data_hex = str(restore_data.get("data_hex") or "").strip()
            if not data_hex:
                if strict:
                    raise ValueError(
                        f"command_id {command_id} is missing non-IR command data"
                    )
                continue
            try:
                library_data = bytes.fromhex(data_hex)
            except ValueError as exc:
                raise ValueError(
                    f"invalid data_hex for command_id {command_id}: {data_hex!r}"
                ) from exc
            if not library_data:
                if strict:
                    raise ValueError(
                        f"command_id {command_id} is missing non-IR command data"
                    )
                continue

            library_type_raw = restore_data.get("library_type")
            if library_type_raw is None:
                if strict:
                    raise ValueError(
                        f"command_id {command_id} is missing a valid library_type"
                    )
                continue
            try:
                library_type = int(library_type_raw) & 0xFF
            except (TypeError, ValueError) as exc:
                raise ValueError(
                    f"command_id {command_id} is missing a valid library_type"
                ) from exc

            command_code = self._coerce_button_code(restore_data.get("button_code", 0))
            raw_command_code = restore_data.get("command_code")
            if raw_command_code is not None:
                if isinstance(raw_command_code, str):
                    try:
                        command_code = (
                            int.from_bytes(bytes.fromhex(raw_command_code), "big")
                            & 0xFFFFFFFFFFFF
                        )
                    except ValueError as exc:
                        raise ValueError(
                            f"invalid command_code for command_id {command_id}: "
                            f"{raw_command_code!r}"
                        ) from exc
                else:
                    command_code = int(raw_command_code) & 0xFFFFFFFFFFFF

            descriptors.append(
                {
                    "command_id": command_id,
                    "command_name": str(row.get("name") or f"Command {command_id}"),
                    "library_type": library_type,
                    "library_data": library_data,
                    "command_code": command_code,
                }
            )

        burst_size = len(descriptors)
        command_steps: list[Any] = []
        command_id_map: dict[int, int] = {}
        button_code_map: dict[int, int] = {}
        command_names: dict[int, str] = {}
        for command_seq, descriptor in enumerate(descriptors, start=1):
            command_id = int(descriptor["command_id"]) & 0xFF
            command_name = str(descriptor["command_name"] or f"Command {command_id}")
            command_steps.extend(
                build_command_write_steps(
                    hub_version=self.hub_version,
                    command_seq=command_seq,
                    command_burst_size=burst_size,
                    device_id=device_id & 0xFF,
                    button_id=command_id,
                    library_type=int(descriptor["library_type"]) & 0xFF,
                    button_code=int(descriptor["command_code"]) & 0xFFFFFFFFFFFF,
                    label=command_name,
                    library_data=bytes(descriptor["library_data"]),
                    ack_timeout=ack_timeout,
                )
            )
            command_id_map[command_id] = command_id
            button_code_map[command_id] = int(descriptor["command_code"]) & 0xFFFFFFFFFFFF
            command_names[command_id] = command_name

        return command_steps, command_id_map, button_code_map, command_names

    def _restore_input_payload(
        self,
        *,
        device_id: int,
        input_record: dict[str, Any] | None,
        inputs: list[dict[str, Any]],
        map_command_id,
    ) -> tuple[bytes | None, int]:
        """Build the family-0x46 payload from backup metadata.

        Replays the captured page faithfully: entries (with command_id
        remapped to the restored device), plus the captured
        ``source_id_byte``, position flags, trailing control-key rows,
        favorite rows and state byte. ``inputModel`` is ``1`` for *all*
        list-based switching styles (direct, menu, up/down, number-key,
        source-cycling) -- they differ only in the 0x46 page contents,
        so the trailing region must be replayed rather than gated on the
        device-tail mode. A real direct device carries an all-zero
        trailing region, so verbatim replay reproduces it. The page
        round-trips identically on X1 and X1S/X2 via
        :func:`build_inputs_write`.
        """

        record = input_record if isinstance(input_record, dict) else {}
        record_entries = record.get("entries")
        entry_source = (
            list(record_entries)
            if isinstance(record_entries, list) and record_entries
            else list(inputs)
        )

        entries: list[InputEntry] = []
        restored_inputs = 0
        # The captured order IS the list: activities select an input by its
        # position, and the per-entry ordinal byte is opaque (the vendor app
        # keeps it when other inputs are removed, issue #340). Sorting by it
        # would re-point every activity's input step.
        ordered_entries = [item for item in entry_source if isinstance(item, dict)]
        for ordinal_pos, row in enumerate(ordered_entries, start=1):
            mapped_command_id = map_command_id(row.get("command_id"))
            if mapped_command_id is None:
                continue
            entries.append(
                InputEntry(
                    key_id=mapped_command_id,
                    fid=self._coerce_button_code(row.get("fid")) or synthesize_command_code(mapped_command_id),
                    ordinal=int(row.get("input_index", row.get("ordinal", ordinal_pos))) & 0xFF,
                    label=str(row.get("name") or row.get("label") or f"Input {mapped_command_id}"),
                )
            )
            restored_inputs += 1

        control_keys_raw = record.get("control_keys")
        control_keys = ControlKeyBlock()
        if isinstance(control_keys_raw, dict):
            try:
                control_keys = ControlKeyBlock(
                    input_list=bytes.fromhex(str(control_keys_raw.get("input_list") or "").strip()) if str(control_keys_raw.get("input_list") or "").strip() else b"",
                    input_up=bytes.fromhex(str(control_keys_raw.get("input_up") or "").strip()) if str(control_keys_raw.get("input_up") or "").strip() else b"",
                    input_down=bytes.fromhex(str(control_keys_raw.get("input_down") or "").strip()) if str(control_keys_raw.get("input_down") or "").strip() else b"",
                    input_confirm=bytes.fromhex(str(control_keys_raw.get("input_confirm") or "").strip()) if str(control_keys_raw.get("input_confirm") or "").strip() else b"",
                )
            except ValueError:
                self._log.warning("[RESTORE] invalid input_record control_keys; falling back to zeroed rows")

        favorite_rows: list[FavoriteSlot] = []
        favorites_raw = record.get("favorites")
        if isinstance(favorites_raw, list):
            for row in favorites_raw:
                if not isinstance(row, str):
                    continue
                stripped = row.strip()
                if not stripped:
                    favorite_rows.append(FavoriteSlot())
                    continue
                try:
                    favorite_rows.append(FavoriteSlot(payload=bytes.fromhex(stripped)))
                except ValueError:
                    self._log.warning("[RESTORE] invalid input_record favorite row %r; zeroing", row)
                    favorite_rows.append(FavoriteSlot())

        source_id_byte = int(record.get("source_id_byte", 0)) & 0xFF
        if source_id_byte == 0 and entries:
            source_id_byte = 1

        payload = build_inputs_write(
            hub_version=self.hub_version,
            device_id=device_id,
            entries=entries,
            source_id_byte=source_id_byte,
            flag_a=int(record.get("flag_a", 0)) & 0xFF,
            flag_b=int(record.get("flag_b", 0)) & 0xFF,
            control_keys=control_keys,
            favorites=favorite_rows,
            state_byte=int(record.get("state_byte", 0)) & 0xFF,
        )
        return payload, restored_inputs

    def _rollback_restored_device(self, device_id: int, failed_step: str) -> bool:
        """Best-effort deletion of a partially-restored device.

        The restore flows create the new device before replaying its
        content, so a finalize-phase failure leaves a partial device on
        the hub (create-before-delete ordering is deliberate: the source
        device must never be touched until the copy is complete). Delete
        the orphan through the full :meth:`delete_device` flow so
        dependent-activity confirms and local cache cleanup run too.
        Returns whether the orphan was removed; when it wasn't, the
        partial device remains on the hub for manual cleanup.
        """

        dev_lo = device_id & 0xFF
        self._log.warning(
            "[RESTORE] rolling back partially-restored device 0x%02X "
            "after finalize failure at step %s",
            dev_lo,
            failed_step,
        )
        try:
            outcome = self.delete_device(dev_lo)
        except Exception:
            self._log.exception(
                "[RESTORE] rollback delete raised for dev=0x%02X; "
                "a partial device remains on the hub",
                dev_lo,
            )
            return False
        if not isinstance(outcome, dict) or outcome.get("status") != "success":
            self._log.warning(
                "[RESTORE] rollback could not delete dev=0x%02X; "
                "a partial device remains on the hub",
                dev_lo,
            )
            return False
        self._log.info("[RESTORE] rolled back partial device 0x%02X", dev_lo)
        return True

    def _finalize_restore_device_result(
        self,
        *,
        device_block: dict[str, Any],
        device_class: str | None,
        device_id: int,
        command_names: dict[int, str],
        post_steps: list[Any],
        restored_commands: int,
        restored_inputs: int,
        restored_macros: int,
        skipped_macro_steps: int,
        command_id_map: dict[int, int],
        request: DeviceCreateRequest,
        skipped_button_bindings: int = 0,
    ) -> DeviceCreateResult:
        """Persist local state and build the shared result surface."""

        if skipped_button_bindings:
            self._log.warning(
                "[RESTORE] dev=0x%02X: %d button binding row(s) not restored "
                "(no restorable short-press command)",
                device_id & 0xFF,
                skipped_button_bindings,
            )

        self.state.commands[device_id] = dict(command_names)
        self._commands_complete.add(device_id)
        idle_mode = _idle_behavior_mode(device_block)
        entry: dict[str, Any] = {
            "name": str(device_block.get("name") or ""),
            "brand": str(device_block.get("brand") or ""),
            "device_class": device_class,
            "device_class_code": int(device_block.get("device_class_code", 0)) & 0xFF,
        }
        if idle_mode is not None:
            entry["idle_behavior"] = idle_mode
        self.state.devices[device_id] = entry

        return DeviceCreateResult(
            success=True,
            device_id=device_id,
            restored_commands=restored_commands,
            restored_button_bindings=sum(
                1 for step in post_steps if step.family == 0x3E
            ),
            restored_macros=restored_macros,
            restored_inputs=restored_inputs,
            skipped_favorites=len(request.favorites),
            skipped_macro_steps=skipped_macro_steps,
            skipped_button_bindings=skipped_button_bindings,
            command_id_map=dict(command_id_map),
        )

    def _refresh_destination_catalog(self, *, timeout: float = 5.0) -> None:
        """Synchronously refresh the destination hub's device + activity lists.

        Before allocating restore ids, query the *live* hub via
        ``request_devices`` /
        ``request_activities`` so the subsequent
        :meth:`_allocate_restore_device_id` allocates against fresh
        ground truth rather than the proxy's local state (which can be
        stale and lead the hub to silently override our targeted id --
        e.g. the symptom where a freshly-restored device never appears
        because we were writing into an already-allocated slot).

        Best-effort: if the hub doesn't answer one of the requests
        within ``timeout`` the call returns anyway and allocation falls
        back on whatever state is already cached. We do not raise --
        the existing allocator already copes with empty state.
        """

        if not self.can_issue_commands():
            return
        if getattr(self, "_bundle_catalog_fresh", False):
            # A bundle restore refreshed once at its start; the devices it
            # creates since are recorded locally as they land.
            return

        # The shared waiter registers one listener per kind, ever; a raw
        # on_burst_end here left two dead listeners per restored device.
        devices_done = self._backup_burst_waiter.arm("devices")
        activities_done = self._backup_burst_waiter.arm("activities")
        if not self.request_devices():
            devices_done.set()
        if not self.request_activities():
            activities_done.set()

        devices_done.wait(timeout)
        activities_done.wait(timeout)

    def _hub_owned_device_present(self, device_id: int, *, timeout: float = 5.0) -> bool:
        """Whether the destination hub answers with the commands of its own
        device ``device_id`` right now.

        Read fresh, not from the cache: on a replacing restore the erase
        ran after the cache was filled, and no capture yet shows whether
        the hub keeps its Matter device through an erase.
        """

        dev_lo = device_id & 0xFF
        if self.hub_version != HUB_VERSION_X2 or not self.can_issue_commands():
            return False
        self.clear_entity_cache(dev_lo, clear_commands=True)
        self._fetch_and_wait(
            f"commands:{dev_lo}",
            lambda: self.get_commands_for_entity(dev_lo, fetch_if_missing=True),
            lambda: dev_lo in self._commands_complete,
            timeout=timeout,
        )
        commands, _complete = self.get_commands_for_entity(dev_lo, fetch_if_missing=False)
        return bool(commands)

    def _map_hub_owned_devices(
        self, activities: list[Any], device_id_map: dict[int, int]
    ) -> dict[int, str]:
        """Point the activities' references to the hub's own devices at the
        destination hub's copy, when it has one.

        Returns ``{device_id: "kept" | "skipped"}`` for every hub-owned id
        an activity references. ``kept`` maps the id to itself (the hub
        numbers it the same everywhere); ``skipped`` leaves it out of the
        map, so restore drops those rows and counts them as skipped.
        """

        referenced: set[int] = set()
        for activity_payload in activities:
            if isinstance(activity_payload, dict):
                referenced |= self._collect_referenced_source_device_ids(activity_payload) & HUB_OWNED_DEVICE_IDS
        outcome: dict[int, str] = {}
        for hub_owned_id in sorted(referenced - set(device_id_map)):
            if self._hub_owned_device_present(hub_owned_id):
                device_id_map[hub_owned_id] = hub_owned_id
                outcome[hub_owned_id] = "kept"
            else:
                self._log.warning(
                    "[RESTORE] the hub has no device 0x%02X of its own: "
                    "skipping the activity rows that reference it",
                    hub_owned_id,
                )
                outcome[hub_owned_id] = "skipped"
        return outcome

    def _allocate_restore_device_id(self, preferred_device_id: int) -> int:
        """Pick a free destination id for restore replay."""

        used_ids = {
            int(entity_id) & 0xFF
            for bucket in (self.state.devices, self.state.activities)
            if isinstance(bucket, dict)
            for entity_id in bucket.keys()
            if 0 < (int(entity_id) & 0xFF) < 0xFF
        }
        preferred = preferred_device_id & 0xFF
        if 0 < preferred < 0xFF and preferred not in used_ids:
            return preferred
        for candidate in range(1, 0xFF):
            if candidate not in used_ids:
                return candidate
        raise ValueError("destination hub has no free device ids for restore")

    def restore_device(
        self,
        payload: dict[str, Any],
        *,
        wifi_commands_request_port: int = 8060,
    ) -> dict[str, Any] | None:
        """Restore a device from the payload returned by ``backup_device``.

        Validates the payload and translates it into a
        :class:`DeviceCreateRequest`; the on-the-wire orchestration
        lives behind :func:`run_device_create`. All device classes --
        IR, BT, RF, and the network-callback wifi variants -- route
        through the same generic create + replay pipeline now; the
        per-class differences are the codec bytes captured in each
        command row's ``restore_data``, not the orchestration shape.

        The legacy ``wifi_commands_request_port`` keyword is retained
        for call-site compatibility but is otherwise unused -- callback
        URLs in restored wifi devices are replayed byte-for-byte from
        the source hub's capture. Re-pointing a restored wifi device's
        callbacks at a fresh hub's HTTP listener is handled separately
        by the Wifi Commands sync flow.
        """

        del wifi_commands_request_port  # retained for API compatibility
        return self._restore_device_outcome(payload)[0]

    def _restore_device_outcome(
        self, payload: dict[str, Any]
    ) -> tuple[dict[str, Any] | None, int | None]:
        """``restore_device``'s work: ``(result, partial_device_id)``.

        On failure the result is None and ``partial_device_id`` names a
        device the create left on the hub (its rollback failed too), so a
        bundle restore can say the hub changed and read it back.
        """

        try:
            if not self.can_issue_commands():
                self._log.info("[RESTORE] restore_device ignored: proxy client is connected")
                return None, None

            if not isinstance(payload, dict):
                raise ValueError("restore payload must be a dictionary")
            if payload.get("kind") != "device_backup":
                raise ValueError("restore payload kind must be 'device_backup'")
            if int(payload.get("schema_version", 0)) != DEVICE_BACKUP_SCHEMA_VERSION:
                raise ValueError(
                    "restore_device payload schema_version must be "
                    f"{DEVICE_BACKUP_SCHEMA_VERSION} (got "
                    f"{payload.get('schema_version')!r}); re-export the device "
                    "with the current backup format"
                )

            device_block = payload.get("device")
            if not isinstance(device_block, dict):
                raise ValueError("restore payload must include a 'device' block")
            device_class = self._restore_device_class(device_block)

            self._validate_restore_capabilities(
                hub_version=self.hub_version,
                device_class=device_class,
                payload=payload,
            )

            # Input entries flow exclusively through ``input_record`` in
            # the slim format; device-level favorites are an activity
            # concept and are not part of a device backup.
            request = DeviceCreateRequest(
                transport="ir",
                device_block=dict(device_block),
                commands=list(payload.get("commands") or []),
                button_bindings=list(payload.get("button_bindings") or []),
                macros=list(payload.get("macros") or []),
                input_record=(
                    dict(payload.get("input_record"))
                    if isinstance(payload.get("input_record"), dict)
                    else None
                ),
                key_sort=(
                    dict(payload.get("key_sort"))
                    if isinstance(payload.get("key_sort"), dict)
                    else None
                ),
            )

            result = run_device_create(self, request)
            if not result.success or result.device_id is None:
                partial = None if result.device_id is None else int(result.device_id) & 0xFF
                return None, partial
            return _restore_device_dict_from_result(request, result), None
        except Exception:
            self._log.exception("[RESTORE] restore_device failed")
            raise

    def _run_ir_device_create(
        self, request: DeviceCreateRequest
    ) -> DeviceCreateResult:
        """Run the IR / BT / RF device-create pipeline.

        Body relocated from ``restore_device``; inputs flow in through
        :class:`DeviceCreateRequest` rather than directly off the
        backup payload. Phase 7 keeps this method's wire-orchestration
        shape identical to the previous restore-device pipeline -- the
        unification target was the *entry point*, not the wire
        sequence, since that sequence was already canonical (no
        wifi-specific quirks, schema-driven step builders throughout).
        """
        if self.hub_version == HUB_VERSION_X1:
            return self._run_x1_import_device_create(request)

        return self._run_restore_style_device_create(request)

    def _run_restore_style_device_create(
        self, request: DeviceCreateRequest
    ) -> DeviceCreateResult:
        """Run the restore-style device-create flow used on X1S/X2."""

        device_block = request.device_block
        device_class = self._restore_device_class(device_block)
        # Query the live hub for its current device/activity lists before
        # picking an id, so the allocator avoids slots the hub already
        # considers taken. Without this, stale proxy state can lead us to
        # target an id the hub silently overrides -- and subsequent writes
        # end up addressing the wrong (or no) device on the hub.
        self._refresh_destination_catalog()
        target_device_id = self._allocate_restore_device_id(
            int(device_block.get("device_id", 0)) & 0xFF
        )
        create_config = replace(
            device_config_from_backup(device_block, for_create=False),
            device_id=target_device_id,
        )
        new_device_id, failed = self._create_restored_device_head(
            create_config, old_device_id=int(device_block.get("device_id", 0)), flow=""
        )
        if new_device_id is None:
            return DeviceCreateResult(success=False, failed_step_label=failed)
        if new_device_id != target_device_id:
            self._log.warning(
                "[RESTORE] hub assigned device_id=0x%02X after targeting 0x%02X",
                new_device_id,
                target_device_id,
            )

        parts = self._device_replay_parts(
            request, new_device_id, device_class,
            command_ack_timeout=(
                _X2_MQTT_COMMAND_ACK_TIMEOUT
                if self.hub_version == HUB_VERSION_X2 and device_class == "wifi_mqtt"
                else _COMMAND_ACK_TIMEOUT
            ),
        )
        post_steps = []
        idle_mode = _idle_behavior_mode(device_block)
        if idle_mode is not None:
            post_steps.append(
                build_set_idle_behavior_step(
                    device_id=new_device_id,
                    mode=idle_mode,
                )
            )
        post_steps.extend(parts.command_steps)
        if isinstance(request.key_sort, dict):
            key_sort_msg_hex = str(request.key_sort.get("msg_hex") or "").strip()
            if key_sort_msg_hex and _key_sort_table_has_positions(key_sort_msg_hex):
                post_steps.extend(
                    build_key_sort_steps(
                        device_id=new_device_id,
                        msg_hex=key_sort_msg_hex,
                    )
                )
            elif key_sort_msg_hex:
                self._log.info(
                    "[RESTORE] skipping key-sort write for dev=0x%02X: "
                    "captured table has no positioned commands",
                    new_device_id,
                )
        if parts.inputs_step is not None:
            post_steps.append(parts.inputs_step)
        post_steps.extend(parts.macro_steps)
        post_steps.extend(parts.binding_steps)

        # On X1S/X2 fw4 the hub does not durably commit a device unless the
        # create is finalized with a device-update step (family 0x08 -> wire
        # 0xD508, tail_marker=1). Without it the hub ACKs every write, assigns
        # an id, then drops the record on disconnect; a captured app device
        # create ends every time with this frame. The X1 import path below
        # already appends it; this X1S/X2 restore-style path was missing it.
        finalize_config = replace(
            device_config_from_backup(device_block, for_create=False),
            device_id=new_device_id,
        )
        post_steps.append(
            build_device_update_step(finalize_config, hub_version=self.hub_version)
        )

        return self._finish_restored_device(
            request, device_class, new_device_id, parts, post_steps, flow=""
        )

    def _run_x1_import_device_create(
        self, request: DeviceCreateRequest
    ) -> DeviceCreateResult:
        """Run an X1-specific import flow modeled after normal app add-device."""

        device_block = request.device_block
        device_class = self._restore_device_class(device_block)
        create_config = replace(
            device_config_from_backup(device_block, for_create=True),
            # On X1, create the device as input-unconfigured and let the
            # later 0x46 + final 0x08 establish the real input state. Keep
            # power-related bytes as-is for now; that path is already
            # behaving correctly in live restores.
            input_flag=0,
            input_mode=0,
        )
        new_device_id, failed = self._create_restored_device_head(
            create_config, old_device_id=int(device_block.get("device_id", 0)), flow="X1 import "
        )
        if new_device_id is None:
            return DeviceCreateResult(success=False, failed_step_label=failed)

        parts = self._device_replay_parts(
            request, new_device_id, device_class, command_ack_timeout=_X1_IMPORT_COMMAND_ACK_TIMEOUT
        )
        post_steps = list(parts.command_steps)
        post_steps.extend(parts.binding_steps)
        idle_mode = _idle_behavior_mode(device_block)
        if idle_mode is not None:
            post_steps.append(
                build_set_idle_behavior_step(
                    device_id=new_device_id,
                    mode=idle_mode,
                )
            )
        post_steps.extend(parts.macro_steps)
        if parts.inputs_step is not None:
            post_steps.append(parts.inputs_step)
        elif request.commands or device_class != DEVICE_CLASS_WIFI_ROKU:
            # Default (empty) inputs page. The X1 hub refuses it for a
            # wifi_roku record that has no commands yet (STATUS_ACK 0x04,
            # bench_180 2026-09-05) while accepting it for ir / wifi_hue /
            # wifi_sonos; a Roku device created EMPTY (Hub tab "Add
            # device") therefore skips it and the editor's later sync
            # writes the real input configuration.
            post_steps.append(
                _input_create_step_factory()(
                    device_id=new_device_id,
                    payload=build_inputs_write(
                        hub_version=self.hub_version,
                        device_id=new_device_id,
                        source_id_byte=0,
                    ),
                    label_suffix="default",
                )
            )

        finalize_config = replace(
            device_config_from_backup(device_block, for_create=False),
            device_id=new_device_id,
        )
        post_steps.append(
            build_device_update_step(
                finalize_config,
                hub_version=self.hub_version,
            )
        )

        return self._finish_restored_device(
            request, device_class, new_device_id, parts, post_steps, flow="X1 import "
        )

    def _create_restored_device_head(
        self, create_config: Any, *, old_device_id: int, flow: str
    ) -> tuple[int | None, str | None]:
        """Write the device head; ``(new_device_id, None)`` or ``(None,
        failed_step_label)``. Clears whatever the cache holds for the new id."""

        self.reset_ack_queues()
        create_result = _run_create_sequence(
            self,
            [build_device_create_step(create_config, hub_version=self.hub_version)],
        )
        if not create_result.success or create_result.assigned_device_id is None:
            failed = (
                create_result.failed_step.label
                if create_result.failed_step is not None
                else "device-create"
            )
            self._log.warning("[RESTORE] %screate phase failed at step %s", flow, failed)
            return None, failed

        new_device_id = create_result.assigned_device_id & 0xFF
        self._log.info(
            "[RESTORE] %screated device from backup old=0x%02X new=0x%02X",
            flow,
            old_device_id & 0xFF,
            new_device_id,
        )
        self.state.commands.pop(new_device_id, None)
        self.state.buttons.pop(new_device_id, None)
        self.state.button_details.pop(new_device_id, None)
        self.clear_entity_cache(new_device_id, clear_buttons=True)
        forget_entity_detail(self, new_device_id, kind="device")
        return new_device_id, None

    def _device_replay_parts(
        self,
        request: DeviceCreateRequest,
        new_device_id: int,
        device_class: str | None,
        *,
        command_ack_timeout: float = 5.0,
    ) -> "_DeviceReplayParts":
        """Every replay step a restored device needs, built once for both
        flows (each orders them its own way): commands, the inputs page,
        macros and button bindings, with the counters for what was dropped."""

        command_steps, command_id_map, button_code_map, command_names = (
            self._build_restore_command_batch(
                payload={"commands": request.commands},
                device_id=new_device_id,
                strict=(device_class != DEVICE_CLASS_IR),
                ack_timeout=command_ack_timeout,
            )
        )

        def _map_command_id(raw_command_id: Any) -> int | None:
            try:
                old_command_id = int(raw_command_id) & 0xFF
            except (TypeError, ValueError):
                return None
            if old_command_id == 0:
                return None
            return command_id_map.get(old_command_id)

        def _button_code_for(command_id: int) -> int:
            captured = button_code_map.get(command_id, 0)
            return captured or synthesize_command_code(command_id)

        parts = _DeviceReplayParts(
            command_steps=list(command_steps),
            command_id_map=command_id_map,
            command_names=command_names,
        )

        device_block = request.device_block
        input_mode = int(device_block.get("input_mode", 0)) & 0xFF
        inputs_configured = bool(device_block.get("inputs_configured", input_mode != 0))
        if inputs_configured and (request.inputs or request.input_record):
            inputs_payload, parts.restored_inputs = self._restore_input_payload(
                device_id=new_device_id,
                input_record=request.input_record,
                inputs=request.inputs,
                map_command_id=_map_command_id,
            )
            if inputs_payload is not None:
                parts.inputs_step = _input_create_step_factory()(
                    device_id=new_device_id,
                    payload=inputs_payload,
                    label_suffix=f"count={parts.restored_inputs}",
                )

        for row in sorted(
            (item for item in request.macros if isinstance(item, dict)),
            key=lambda item: int(item.get("button_id", 0)),
        ):
            button_id = int(row.get("button_id", 0)) & 0xFF
            if button_id == 0:
                continue
            step_records = bytearray()
            steps = row.get("steps")
            if isinstance(steps, list):
                for entry in steps:
                    if not isinstance(entry, dict):
                        continue
                    raw_command_id = entry.get("command_id")
                    raw_command_lo = int(raw_command_id or 0) & 0xFF
                    if raw_command_lo == 0xFF:
                        # Delay/wait row: emit the firmware sentinel
                        # record. All head bytes are 0xFF (dev_id,
                        # cmd_id, the 6-byte fid, and the duration
                        # byte); the last byte holds the pause length.
                        step_records.extend(
                            build_macro_step_record(
                                device_id=0xFF,
                                command_id=0xFF,
                                fid=0xFFFFFFFFFFFF,
                                duration=0xFF,
                                delay=int(entry.get("delay", 0xFF)) & 0xFF,
                            )
                        )
                        continue
                    mapped_command_id = _map_command_id(raw_command_id)
                    if mapped_command_id is None:
                        if raw_command_lo != 0:
                            self._log.warning(
                                "[RESTORE] macro key=0x%02X skipped step "
                                "with unmapped command_id=%r",
                                button_id,
                                raw_command_id,
                            )
                            parts.skipped_macro_steps += 1
                        continue
                    step_records.extend(
                        build_macro_step_record(
                            device_id=new_device_id,
                            command_id=mapped_command_id,
                            fid=_button_code_for(mapped_command_id),
                            duration=int(entry.get("duration", 0)) & 0xFF,
                            delay=int(entry.get("delay", 0xFF)) & 0xFF,
                        )
                    )
            parts.macro_steps.extend(
                build_macro_steps(
                    hub_version=self.hub_version,
                    device_id=new_device_id,
                    key_id=button_id,
                    label=str(row.get("name") or ""),
                    step_records=bytes(step_records),
                )
            )
            parts.restored_macros += 1

        for row in sorted(
            (item for item in request.button_bindings if isinstance(item, dict)),
            key=lambda item: int(item.get("button_id", 0)),
        ):
            new_command_id = _map_command_id(row.get("command_id"))
            long_press_command_id = _map_command_id(row.get("long_press_command_id"))
            button_id = int(row.get("button_id", 0)) & 0xFF
            # A long-press-only row (short command 0) is written as such:
            # the hub keeps it (bench 2026-09-30, device and activity pages).
            long_press_only = (
                new_command_id is None
                and int(row.get("command_id") or 0) == 0
                and long_press_command_id is not None
            )
            if button_id == 0 or (new_command_id is None and not long_press_only):
                parts.skipped_button_bindings += 1
                continue
            kwargs: dict[str, Any] = {
                "device_id": new_device_id,
                "button_id": button_id,
                "short_press_device_id": new_device_id,
                "short_press_button_code": 0 if long_press_only else _button_code_for(new_command_id),
                "short_press_button_id": 0 if long_press_only else new_command_id,
            }
            if long_press_command_id is not None:
                kwargs["long_press_device_id"] = new_device_id
                kwargs["long_press_button_code"] = _button_code_for(long_press_command_id)
                kwargs["long_press_button_id"] = long_press_command_id
            parts.binding_steps.append(build_button_binding_step(**kwargs))

        return parts

    def _finish_restored_device(
        self,
        request: DeviceCreateRequest,
        device_class: str | None,
        new_device_id: int,
        parts: "_DeviceReplayParts",
        post_steps: list[Any],
        *,
        flow: str,
    ) -> DeviceCreateResult:
        """Send the replay steps; roll the device back if one fails."""

        self.reset_ack_queues()
        post_result = _run_create_sequence(self, post_steps)
        if not post_result.success:
            failed = (
                post_result.failed_step.label
                if post_result.failed_step is not None
                else "post-create"
            )
            self._log.warning("[RESTORE] %sfinalize phase failed at step %s", flow, failed)
            rolled_back = self._rollback_restored_device(new_device_id, failed)
            return DeviceCreateResult(
                success=False,
                device_id=None if rolled_back else new_device_id,
                failed_step_label=failed,
            )

        return self._finalize_restore_device_result(
            device_block=request.device_block,
            device_class=device_class,
            device_id=new_device_id,
            command_names=parts.command_names,
            post_steps=post_steps,
            restored_commands=len(parts.command_id_map),
            restored_inputs=parts.restored_inputs,
            restored_macros=parts.restored_macros,
            skipped_macro_steps=parts.skipped_macro_steps,
            skipped_button_bindings=parts.skipped_button_bindings,
            command_id_map=parts.command_id_map,
            request=request,
        )

    def restore_activity(
        self,
        payload: dict[str, Any],
        *,
        device_id_map: dict[int, int],
        bundle_devices_by_source_id: dict[int, dict[str, Any]] | None = None,
        command_id_maps_by_source_device_id: dict[int, dict[int, int]] | None = None,
        send_remote_sync: bool = True,
        probe_hub_owned_devices: bool = True,
    ) -> dict[str, Any] | None:
        """Restore an activity from a backup payload.

        Thin adapter over :func:`run_device_create` with
        ``entity_kind='activity'``. Activities share the device-record
        schema but live in a different opcode family (``0x37``) and
        their content is references to other devices' commands; the
        caller-supplied ``device_id_map`` translates source-side
        device ids to the ids the destination hub has assigned to
        those devices.

        ``bundle_devices_by_source_id`` and
        ``command_id_maps_by_source_device_id`` are populated by the
        bundle-restore orchestrator (:meth:`restore_hub_bundle`) and
        carry the data needed to re-resolve ``key_id=0xC5`` macro
        rows (the "set input on device" marker) against the
        freshly-restored devices' command ids. Both are optional;
        when omitted, ``0xC5`` rows preserve their raw ``duration``
        byte verbatim.

        Validation:

        - Payload must declare ``kind == 'activity_backup'``.
        - ``device_id_map`` must cover every distinct source device id
          referenced anywhere in the payload's button bindings, macro
          steps, and favourites; missing keys raise ``ValueError``.
        - No row may reference another activity (L-B25): that raises
          ``ValueError`` too.

        References to the hub's own devices (the X2's Matter device) need
        no map entry: unless ``probe_hub_owned_devices`` is off (a bundle
        restore resolved them once already), the hub is asked whether it
        has the device, and the rows are kept as-is or skipped.
        """

        try:
            if not self.can_issue_commands():
                self._log.info("[RESTORE] restore_activity ignored: proxy client is connected")
                return None
            activity_block = self._validate_activity_restore_payload(
                payload,
                known_device_ids={int(k) & 0xFF for k in device_id_map.keys()},
                optional_device_ids=HUB_OWNED_DEVICE_IDS,
            )

            remap_lookup = {
                int(k) & 0xFF: int(v) & 0xFF for k, v in device_id_map.items()
            }
            if probe_hub_owned_devices:
                self._map_hub_owned_devices([payload], remap_lookup)
            bundle_devices = {
                int(k) & 0xFF: v
                for k, v in (bundle_devices_by_source_id or {}).items()
                if isinstance(v, dict)
            }
            command_id_maps = {
                int(k) & 0xFF: {
                    int(src) & 0xFF: int(dst) & 0xFF for src, dst in (m or {}).items()
                }
                for k, m in (command_id_maps_by_source_device_id or {}).items()
                if isinstance(m, dict)
            }
            request = DeviceCreateRequest(
                transport="ir",
                entity_kind="activity",
                device_block=dict(activity_block),
                button_bindings=list(payload.get("button_bindings") or []),
                macros=list(payload.get("macros") or []),
                favorites=list(payload.get("favorite_slots") or []),
                favorites_order=[
                    int(fav_id) & 0xFF
                    for fav_id in (payload.get("favorites_order") or [])
                    if isinstance(fav_id, int) and not isinstance(fav_id, bool)
                ],
                device_id_map=remap_lookup,
                bundle_devices_by_source_id=bundle_devices,
                command_id_maps_by_source_device_id=command_id_maps,
                send_remote_sync=send_remote_sync,
            )

            result = run_device_create(self, request)
            if not result.success or result.device_id is None:
                return None
            return {
                "status": "success",
                "activity_id": result.device_id,
                "restored_button_bindings": result.restored_button_bindings,
                "restored_macros": result.restored_macros,
                "restored_favorites": result.restored_inputs,
                "skipped_favorites": result.skipped_favorites,
                "skipped_macro_steps": result.skipped_macro_steps,
        "skipped_button_bindings": result.skipped_button_bindings,
                "skipped_input_ordinals": result.skipped_input_ordinals,
                "device_id_map": {
                    str(old): new for old, new in sorted(remap_lookup.items())
                },
            }
        except Exception:
            self._log.exception("[RESTORE] restore_activity failed")
            raise

    def _restore_bundle_preflight(
        self, payload: Any
    ) -> tuple[list[Any], list[Any]]:
        """Every check ``restore_hub_bundle`` makes before its first write.

        Shape, schema version and payload profile of the bundle, the
        per-device schema, class and writer capabilities that
        ``restore_device`` would refuse, the activity dependency order (a
        reference cycle cannot be restored), and every per-activity check
        ``restore_activity`` makes, with references resolved against the
        bundle's own device and activity ids. Raises ``ValueError`` with
        the reason; touches nothing. Returns the device payloads and the
        activities in restore order.
        """

        if not isinstance(payload, dict):
            raise ValueError("restore_hub_bundle payload must be a dict")
        if payload.get("kind") != "hub_bundle":
            raise ValueError(
                "restore_hub_bundle expects kind == 'hub_bundle'"
            )
        if int(payload.get("schema_version", 0)) != HUB_BUNDLE_SCHEMA_VERSION:
            raise ValueError(
                "restore_hub_bundle payload schema_version must be "
                f"{HUB_BUNDLE_SCHEMA_VERSION} "
                f"(got {payload.get('schema_version')!r})"
            )
        # Bundles without a payload_profile predate the marker and are full
        # backups by definition; an explicitly structural bundle carries no
        # command payloads and must never be replayed onto a hub.
        profile = str(payload.get("payload_profile") or PAYLOAD_PROFILE_FULL)
        if profile != PAYLOAD_PROFILE_FULL:
            raise ValueError(
                f"restore_hub_bundle payload_profile is {profile!r}: "
                "structural cache bundles carry no command payloads and "
                "cannot be restored -- export a full backup instead"
            )
        devices = []
        for device_payload in list(payload.get("devices") or []):
            # The hub's own devices (the X2's Matter device) are never
            # created or restored: the hub keeps the one it has, and the
            # activities' references to it are resolved at restore time
            # (_hub_owned_device_ids).
            if isinstance(device_payload, dict) and is_hub_owned_device(device_payload):
                continue
            devices.append(device_payload)
        for device_payload in devices:
            if not isinstance(device_payload, dict):
                continue
            if device_payload.get("kind") != "device_backup":
                raise ValueError("restore payload kind must be 'device_backup'")
            if int(device_payload.get("schema_version", 0)) != DEVICE_BACKUP_SCHEMA_VERSION:
                raise ValueError(
                    "restore_device payload schema_version must be "
                    f"{DEVICE_BACKUP_SCHEMA_VERSION} (got "
                    f"{device_payload.get('schema_version')!r})"
                )
            device_block = device_payload.get("device")
            if not isinstance(device_block, dict):
                raise ValueError("restore payload must include a 'device' block")
            device_class = self._restore_device_class(device_block)
            self._validate_restore_capabilities(
                hub_version=self.hub_version,
                device_class=device_class,
                payload=device_payload,
            )
            self._preflight_device_content(device_payload, device_class)
        activities = [entry for entry in payload.get("activities") or [] if isinstance(entry, dict)]
        # Every activity check restore_activity would fail on, against the
        # bundle's own ids: the device id map at write time is built from
        # the bundle's devices (source id 0 is skipped), so a reference
        # outside the bundle can never resolve, and a reference to another
        # activity is refused (L-B25). Found by review of 635ecfe: a bad
        # activity used to pass preflight and fail only after a replacing
        # restore had erased the hub.
        bundle_device_ids = {
            int(((d.get("device") or {}).get("device_id", 0))) & 0xFF
            for d in devices
            if isinstance(d, dict) and isinstance(d.get("device"), dict)
        } - {0}
        for activity_payload in activities:
            self._validate_activity_restore_payload(
                activity_payload,
                known_device_ids=bundle_device_ids,
                optional_device_ids=HUB_OWNED_DEVICE_IDS,
            )
        return devices, activities

    def _preflight_device_content(self, device_payload: dict[str, Any], device_class: str) -> None:
        """Build (never send) the device's command, key-sort and inputs
        writes, so a row the restore would raise on fails the preflight
        instead of stopping a restore partway, after an erase."""

        _steps, command_id_map, _codes, _names = self._build_restore_command_batch(
            payload={"commands": list(device_payload.get("commands") or [])},
            device_id=1,
            strict=(device_class != DEVICE_CLASS_IR),
        )
        key_sort = device_payload.get("key_sort")
        if isinstance(key_sort, dict):
            msg_hex = str(key_sort.get("msg_hex") or "").strip()
            if msg_hex and _key_sort_table_has_positions(msg_hex):
                build_key_sort_steps(device_id=1, msg_hex=msg_hex)
        input_record = device_payload.get("input_record")
        if isinstance(input_record, dict):

            def _map(raw: Any) -> int | None:
                try:
                    return command_id_map.get(int(raw) & 0xFF)
                except (TypeError, ValueError):
                    return None

            self._restore_input_payload(
                device_id=1, input_record=dict(input_record), inputs=[], map_command_id=_map
            )

    def preflight_restore_bundle(self, payload: Any) -> dict[str, int]:
        """Check a ``hub_bundle`` the way a restore would, without writing.

        The facade runs this before ``erase()`` on a replace restore, so a
        bundle the restore would refuse can never cost the hub its
        configuration. Raises ``ValueError``; returns the entity counts.
        """

        devices, activities = self._restore_bundle_preflight(payload)
        return {
            "devices": sum(1 for d in devices if isinstance(d, dict)),
            "activities": sum(1 for a in activities if isinstance(a, dict)),
        }

    def restore_hub_bundle(
        self,
        payload: dict[str, Any],
        *,
        wifi_commands_request_port: int = 8060,
        progress_callback=None,
        progress_offset: int = 0,
        progress_total_steps: int | None = None,
    ) -> dict[str, Any]:
        """Restore a ``hub_bundle`` payload onto the live hub.

        Devices in the bundle are restored first; the
        ``source_device_id -> new_device_id`` map is auto-built from
        their results. Activities are restored second, threaded with
        that map plus the per-source-device ``command_id_map`` and
        the original device payloads so ``0xC5`` macro rows can be
        re-resolved against the freshly-restored devices.

        Returns a dict describing the outcome:

        - ``status`` -- ``"success"`` or ``"failed"``.
        - ``failed_at`` -- ``["device" | "activity", source_id]``
          when a phase fails; absent on success.
        - ``device_id_map`` -- mapping of source_device_id (string)
          to assigned device_id (int).
        - ``restored_devices`` / ``restored_activities`` -- counts.
        - ``display_order`` -- on success, per kind (``devices`` /
          ``activities``) what :meth:`_restore_display_order` did.

        On mid-bundle failure no rollback is attempted: previously
        restored devices stay on the hub and the unfinished tail is
        skipped. The caller surfaces the partial state to the user. When
        anything was written, the one terminal remote sync still goes out.

        Every remote-sync trigger the restore asks for (its terminal one,
        the display-order writes' own) is coalesced in a write batch into
        one. Without a batch open, the restore opens its own and the
        trigger goes out when it returns. A caller that has more to write
        after the bundle (a replacing restore's hub name) opens the batch
        itself, so the remotes sync once, after everything.
        """

        del wifi_commands_request_port  # retained for API compatibility
        devices, activities = self._restore_bundle_preflight(payload)
        if not self.can_issue_commands():
            self._log.info(
                "[RESTORE] restore_hub_bundle ignored: proxy client is connected"
            )
            return {"status": "failed", "failed_at": ["proxy", None]}
        # One live catalog read for the whole bundle (not one per device).
        self._refresh_destination_catalog()
        self._bundle_catalog_fresh = True
        own_batch = not self.write_batch_open
        if own_batch:
            self.begin_write_batch()
        try:
            return self._restore_bundle_entities(
                devices,
                activities,
                progress_callback=progress_callback,
                progress_offset=progress_offset,
                progress_total_steps=progress_total_steps,
                announce_remote_sync=own_batch,
            )
        finally:
            self._bundle_catalog_fresh = False
            if own_batch and self.end_write_batch().get("remote_sync") == "failed":
                self._log.warning("[RESTORE] the remote-sync trigger was not sent after the bundle restore")

    def _restore_bundle_entities(
        self,
        devices: list[Any],
        activities: list[Any],
        *,
        progress_callback,
        progress_offset: int,
        progress_total_steps: int | None,
        announce_remote_sync: bool = True,
    ) -> dict[str, Any]:
        """The devices phase, then the activities phase, then the bundle's
        display order, then the request for the one terminal remote sync
        (see :meth:`restore_hub_bundle`). ``announce_remote_sync`` reports
        the ``remote_sync`` phase; off when the caller's batch sends the
        trigger later."""

        def _progress(**progress_payload: Any) -> None:
            if callable(progress_callback):
                progress_callback(**progress_payload)

        total_steps = int(progress_total_steps or (progress_offset + len(devices) + len(activities)))
        completed_steps = int(progress_offset)

        device_id_map: dict[int, int] = {}
        command_id_maps: dict[int, dict[int, int]] = {}
        bundle_devices_by_source_id: dict[int, dict[str, Any]] = {}
        restored_devices: list[dict[str, Any]] = []
        restored_activities: list[dict[str, Any]] = []

        def _failed(kind: str, source_id: int, *, partial_id: int | None = None) -> dict[str, Any]:
            failure: dict[str, Any] = {
                "status": "failed",
                "failed_at": [kind, source_id],
                "device_id_map": {str(s): n for s, n in sorted(device_id_map.items())},
                "restored_devices": restored_devices,
                "restored_activities": restored_activities,
            }
            if partial_id is not None:
                # A half-made device stayed on the hub (its rollback
                # failed): the hub is not as it was.
                failure["partial_device_ids"] = [partial_id]
            if restored_devices or restored_activities or partial_id is not None:
                # What landed must reach the remotes too: without the one
                # terminal trigger they keep the old configuration until an
                # unrelated write syncs them.
                if not self.resync_remote():
                    self._log.warning(
                        "[RESTORE] remote-sync trigger was not sent after the failed restore"
                    )
            return failure

        for device_payload in devices:
            if not isinstance(device_payload, dict):
                continue
            device_block = device_payload.get("device") or {}
            src_id = int(device_block.get("device_id", 0)) & 0xFF
            if src_id == 0:
                self._log.warning(
                    "[RESTORE] bundle device payload has no source device_id; skipping"
                )
                continue
            _progress(
                status="running",
                phase="device",
                message=f"Restoring device {src_id}…",
                completed_steps=completed_steps,
                total_steps=total_steps,
                current_device_id=src_id,
            )
            bundle_devices_by_source_id[src_id] = device_payload
            partial_id: int | None = None
            try:
                result, partial_id = self._restore_device_outcome(device_payload)
            except Exception:
                self._log.exception("[RESTORE] bundle device 0x%02X raised", src_id)
                result = None
            if not isinstance(result, dict) or result.get("status") != "success":
                self._log.warning(
                    "[RESTORE] bundle device 0x%02X failed -- "
                    "leaving previously restored devices in place",
                    src_id,
                )
                return _failed("device", src_id, partial_id=partial_id)
            new_id = int(result.get("device_id", 0)) & 0xFF
            device_id_map[src_id] = new_id
            cmd_map_raw = result.get("command_id_map") or {}
            command_id_maps[src_id] = {
                int(k) & 0xFF: int(v) & 0xFF for k, v in cmd_map_raw.items()
            }
            restored_devices.append(
                {
                    "source_device_id": src_id,
                    "device_id": new_id,
                    "restored_commands": result.get("restored_commands", 0),
                }
            )
            completed_steps += 1
            _progress(
                status="running",
                phase="device",
                message=f"Restored device {src_id}.",
                completed_steps=completed_steps,
                total_steps=total_steps,
                current_device_id=src_id,
            )

        hub_owned_devices = self._map_hub_owned_devices(activities, device_id_map)

        for activity_payload in activities:
            if not isinstance(activity_payload, dict):
                continue
            activity_block = activity_payload.get("device") or {}
            src_act_id = int(activity_block.get("device_id", 0)) & 0xFF
            _progress(
                status="running",
                phase="activity",
                message=f"Restoring activity {src_act_id}…",
                completed_steps=completed_steps,
                total_steps=total_steps,
                current_activity_id=src_act_id,
            )
            try:
                result = self.restore_activity(
                    payload=activity_payload,
                    device_id_map=device_id_map,
                    bundle_devices_by_source_id=bundle_devices_by_source_id,
                    command_id_maps_by_source_device_id=command_id_maps,
                    # One terminal trigger for the whole bundle (below):
                    # per-activity triggers kept aborting/restarting the
                    # remote's multi-minute full sync (bench 2026-08-27).
                    send_remote_sync=False,
                    probe_hub_owned_devices=False,
                )
            except Exception:
                self._log.exception(
                    "[RESTORE] bundle activity 0x%02X raised", src_act_id
                )
                return _failed("activity", src_act_id)
            if not isinstance(result, dict) or result.get("status") != "success":
                return _failed("activity", src_act_id)
            new_activity_id = int(result.get("activity_id", 0)) & 0xFF
            restored_activities.append(
                {
                    "source_activity_id": src_act_id,
                    "activity_id": new_activity_id,
                    "skipped_input_ordinals": result.get(
                        "skipped_input_ordinals", 0
                    ),
                }
            )
            completed_steps += 1
            _progress(
                status="running",
                phase="activity",
                message=f"Restored activity {src_act_id}.",
                completed_steps=completed_steps,
                total_steps=total_steps,
                current_activity_id=src_act_id,
            )

        # The hub numbers what it creates itself, so the bundle's display
        # order is written once the entities exist (issue #307).
        display_order = {
            "devices": self._restore_display_order(
                "devices", _bundle_display_order(devices), device_id_map
            ),
            "activities": self._restore_display_order(
                "activities",
                _bundle_display_order(activities),
                {row["source_activity_id"]: row["activity_id"] for row in restored_activities},
            ),
        }

        # Single terminal remote sync for the entire bundle, after every
        # write (devices, activities, favorites, order) has landed. The
        # remote runs one clean full pass instead of N aborted ones. The
        # write batch records the request and sends it when it closes.
        if announce_remote_sync:
            _progress(
                status="running",
                phase="remote_sync",
                message="Triggering the remote's sync…",
                completed_steps=completed_steps,
                total_steps=total_steps,
            )
        self.resync_remote()

        return {
            "status": "success",
            "device_id_map": {
                str(s): n for s, n in sorted(device_id_map.items())
            },
            "restored_devices": restored_devices,
            "restored_activities": restored_activities,
            "display_order": display_order,
            "hub_owned_devices": {str(k): v for k, v in hub_owned_devices.items()},
        }

    def _restore_display_order(self, kind: str, source_order: list[int], id_map: dict[int, int]) -> str:
        """Give the restored devices or activities the bundle's display order.

        A create's sort byte does not decide where the entity lands (the X1
        appends, the X1S keeps the byte verbatim and can tie; bench_323 and
        bench_332), so the order is written once the entities exist, one
        reorder per kind (:meth:`_settle_order`): whatever the hub already
        held keeps its order, the restored entities follow in the bundle's.
        On an erased hub that is the bundle's order. Returns what
        :meth:`_settle_order` did, or ``"skipped"`` when nothing was restored.
        """

        restored = [id_map[source_id] for source_id in source_order if source_id in id_map]
        if not restored:
            return "skipped"
        return self._settle_order(kind, restored)

    def _run_activity_create(
        self, request: DeviceCreateRequest
    ) -> DeviceCreateResult:
        """Run the family-0x37 activity-create pipeline.

        Mirrors :meth:`_run_ir_device_create` but writes the activity
        record (family ``0x37``), skips the per-device command-write
        phase (activities reference commands on other devices, they
        own none), runs no device-update / inputs page, and replays
        favorites via :meth:`command_to_favorite` -- the same write
        path the live UI uses when the user adds a favorite.

        Inputs come from :class:`DeviceCreateRequest`:
        :attr:`device_block` carries the activity record fields,
        :attr:`button_bindings` / :attr:`macros` / :attr:`favorites`
        carry the backup content, and :attr:`device_id_map` translates
        the source-side device ids embedded in those rows.
        """

        activity_block = request.device_block
        remap_lookup = dict(request.device_id_map)
        old_activity_id = int(activity_block.get("device_id", 0)) & 0xFF

        def _map_device_id(raw: Any) -> int | None:
            try:
                src = int(raw) & 0xFF
            except (TypeError, ValueError):
                return None
            if src == 0:
                return None
            # A MACRO binding targets the activity's own key (device_id ==
            # the activity, command_id == the macro's button_id). Map the
            # activity's own source id to its freshly-allocated id. (Bound
            # after the create below; only ever called from the post-create
            # binding/macro loops, so new_activity_id is set by call time.)
            if src == old_activity_id:
                return new_activity_id
            # Another activity's id never resolves: validation refuses such
            # a row before the create (L-B25), and it must never fall
            # through to the device map.
            if src >= ACTIVITY_ENTITY_ID_MIN:
                return None
            return remap_lookup.get(src)

        create_config = device_config_from_backup(activity_block, for_create=True)
        self.reset_ack_queues()
        create_result = _run_create_sequence(
            self,
            [
                build_device_create_step(
                    create_config,
                    hub_version=self.hub_version,
                    family=FAMILY_ACTIVITY_CREATE,
                )
            ],
        )
        if not create_result.success or create_result.assigned_device_id is None:
            failed = (
                create_result.failed_step.label
                if create_result.failed_step is not None
                else "activity-create"
            )
            self._log.warning("[RESTORE] activity create phase failed at step %s", failed)
            return DeviceCreateResult(success=False, failed_step_label=failed)

        old_activity_id = int(activity_block.get("device_id", 0)) & 0xFF
        new_activity_id = create_result.assigned_device_id & 0xFF
        self._log.info(
            "[RESTORE] created activity from backup old=0x%02X new=0x%02X",
            old_activity_id,
            new_activity_id,
        )

        self.state.commands.pop(new_activity_id, None)
        self.state.buttons.pop(new_activity_id, None)
        self.state.button_details.pop(new_activity_id, None)
        self.clear_entity_cache(new_activity_id, clear_buttons=True)
        # Favorites, their order, members and macros too: the hub may hand
        # out the id of an activity it deleted (W-8).
        forget_entity_detail(self, new_activity_id, kind="activity")

        post_steps = []
        restored_button_bindings = 0

        for row in sorted(
            (item for item in request.button_bindings if isinstance(item, dict)),
            key=lambda item: int(item.get("button_id", 0)),
        ):
            button_id = int(row.get("button_id", 0)) & 0xFF
            new_target_device = _map_device_id(row.get("device_id"))
            if button_id == 0 or new_target_device is None:
                continue
            target_command_id = int(row.get("command_id", 0)) & 0xFF
            short_press_code = (
                synthesize_command_code(target_command_id)
                if target_command_id
                else 0
            )
            kwargs: dict[str, Any] = {
                "device_id": new_activity_id,
                "button_id": button_id,
                "short_press_device_id": new_target_device,
                "short_press_button_code": short_press_code,
                "short_press_button_id": target_command_id,
            }
            new_lp_device = _map_device_id(row.get("long_press_device_id"))
            if new_lp_device is not None:
                lp_command_id = int(row.get("long_press_command_id", 0)) & 0xFF
                kwargs["long_press_device_id"] = new_lp_device
                kwargs["long_press_button_code"] = (
                    synthesize_command_code(lp_command_id) if lp_command_id else 0
                )
                kwargs["long_press_button_id"] = lp_command_id
            post_steps.append(build_button_binding_step(**kwargs))
            restored_button_bindings += 1

        restored_macros = 0
        skipped_macro_steps = 0
        skipped_input_ordinals = 0
        for row in sorted(
            (item for item in request.macros if isinstance(item, dict)),
            key=lambda item: int(item.get("button_id", 0)),
        ):
            button_id = int(row.get("button_id", 0)) & 0xFF
            if button_id == 0:
                continue
            step_records = bytearray()
            steps = row.get("steps")
            if isinstance(steps, list):
                for entry in steps:
                    if not isinstance(entry, dict):
                        continue
                    raw_device = entry.get("device_id")
                    raw_device_lo = int(raw_device or 0) & 0xFF
                    raw_step_command_lo = int(entry.get("command_id", 0)) & 0xFF
                    if raw_device_lo == 0xFF or raw_step_command_lo == 0xFF:
                        # Delay/wait row inside an activity power macro:
                        # emit the firmware sentinel record verbatim.
                        # All head bytes are 0xFF (incl. fid and the
                        # duration byte); the last byte holds the pause.
                        step_records.extend(
                            build_macro_step_record(
                                device_id=0xFF,
                                command_id=0xFF,
                                fid=0xFFFFFFFFFFFF,
                                duration=0xFF,
                                delay=int(entry.get("delay", 0xFF)) & 0xFF,
                            )
                        )
                        continue
                    new_step_device = _map_device_id(raw_device)
                    if new_step_device is None:
                        # E6 silent-drop fix (activity-side): a step
                        # whose source device_id is 0 is a hub no-op;
                        # any other unmapped id means the backup
                        # referenced a device that wasn't in the
                        # device_id_map (caller missed a remap,
                        # caught at validation but logged here for
                        # defence-in-depth).
                        if int(raw_device or 0) & 0xFF != 0:
                            self._log.warning(
                                "[RESTORE] activity macro key=0x%02X skipped step "
                                "with unmapped device_id=%r",
                                button_id,
                                raw_device,
                            )
                            skipped_macro_steps += 1
                        continue
                    src_device_id = int(raw_device) & 0xFF
                    step_command_id = int(entry.get("command_id", 0)) & 0xFF
                    raw_duration = int(entry.get("duration", 0)) & 0xFF
                    resolved_duration, ordinal_skipped = (
                        self._resolve_macro_step_duration(
                            request=request,
                            button_id=button_id,
                            src_device_id=src_device_id,
                            new_step_device=new_step_device,
                            step_command_id=step_command_id,
                            raw_duration=raw_duration,
                        )
                    )
                    if ordinal_skipped:
                        skipped_input_ordinals += 1
                    step_records.extend(
                        build_macro_step_record(
                            device_id=new_step_device,
                            command_id=step_command_id,
                            fid=self._coerce_button_code(entry.get("button_code", 0)),
                            duration=resolved_duration,
                            delay=int(entry.get("delay", 0xFF)) & 0xFF,
                        )
                    )
            post_steps.extend(
                build_macro_steps(
                    hub_version=self.hub_version,
                    device_id=new_activity_id,
                    key_id=button_id,
                    label=str(row.get("name") or ""),
                    step_records=bytes(step_records),
                )
            )
            restored_macros += 1

        # No remote-sync step here: it used to sit in this batch, BEFORE
        # the favorites replay below, so the remote's rebuild never saw
        # the activity's favorites -- and in a bundle restore the
        # per-activity triggers kept aborting/restarting the remote's
        # multi-minute full sync (bench 2026-08-27). The trigger now
        # fires once at the very end of this pipeline (see below), and
        # bundle restores suppress even that in favor of one terminal
        # trigger for the whole bundle.
        self.reset_ack_queues()
        post_result = _run_create_sequence(self, post_steps)
        if not post_result.success:
            failed = (
                post_result.failed_step.label
                if post_result.failed_step is not None
                else "activity post-create"
            )
            self._log.warning("[RESTORE] activity finalize phase failed at step %s", failed)
            return DeviceCreateResult(
                success=False,
                device_id=new_activity_id,
                failed_step_label=failed,
            )

        # Replay favourites via the same write path the live UI uses
        # to add a favorite (family-0x3E map + family-0x61 stage +
        # family-0x65 commit). Each favorite is its own multi-step
        # sequence with dynamic payloads that read back fav_id from
        # the map ack, so the sequence does not fit inside the
        # post_steps CreateStep batch above.
        restored_favorites = 0
        skipped_favorites = 0
        # Favorites are replayed into a fresh activity, so their display
        # slots must be a dense ascending sequence in captured order — NOT
        # the source hub's stored ``button_id`` verbatim. On X1S the 0x013E
        # map ACK echoes the slot we send, and command_to_favorite derives
        # the 0x61 stage length from it — a non-sequential slot produced a
        # bogus stage length and a hub reject (status 0x06). Live-validated
        # 2026-07-12, backup/restore chunk 3.
        #
        # The sequence must SKIP keys this activity already occupies: the
        # favorite-map 0x3E step writes a keymap row at the slot's key, and
        # user macros share that key space — assigning slot 1 to a favorite
        # while a user macro sits at key 1 silently overwrites the macro
        # (live finding, backup/restore chunk 6: X1S "Watch a movie" lost
        # its key-1/2 macros to favorites compressed from 3..19 to 1..17).
        # Allocating the lowest free keys reproduces the app's own layout,
        # so real activities round-trip to their captured slots.
        occupied_keys: set[int] = set()
        for macro_row in request.macros:
            if isinstance(macro_row, dict):
                occupied_keys.add(int(macro_row.get("button_id", 0)) & 0xFF)
        for binding_row in request.button_bindings:
            if isinstance(binding_row, dict):
                occupied_keys.add(int(binding_row.get("button_id", 0)) & 0xFF)
        occupied_keys.discard(0)

        def _next_free_slot(start: int) -> int:
            slot = start
            while slot in occupied_keys:
                slot += 1
            return slot

        # Favorites and macro shortcuts share one id space and one
        # family-0x61 order table on every hub, and every favorite write
        # stages that whole table. Each write used to stage only its own id
        # (X1, no read back on a fresh activity) or the identity table
        # (X1S/X2), so the captured order was lost and macros were left out;
        # on the X1 a record the table leaves out still takes a row on the
        # remote, covering another entry (Marcel's X1, 2026-09-30). The replay
        # stages the table as it stands and ends with one write of the
        # captured display order (bench_332, X1S, 2026-10-14: the copy came
        # back in id order).
        qa_order: list[int] = sorted(
            int(row.get("button_id", 0)) & 0xFF
            for row in request.macros
            if isinstance(row, dict)
            and (int(row.get("button_id", 0)) & 0xFF) not in (0, ButtonName.POWER_ON, ButtonName.POWER_OFF)
        )
        qa_new_id_by_source: dict[int, int] = {macro_id: macro_id for macro_id in qa_order}

        next_slot = 0
        for row in sorted(
            (item for item in request.favorites if isinstance(item, dict)),
            key=lambda item: int(item.get("button_id", 0)),
        ):
            new_target_device = _map_device_id(row.get("device_id"))
            target_command_id = int(row.get("command_id", 0)) & 0xFF
            next_slot = _next_free_slot(next_slot + 1)
            slot_id = next_slot & 0xFF
            if new_target_device is None or target_command_id == 0:
                self._log.warning(
                    "[RESTORE] skipped favorite slot=%d: unmapped device_id=%r "
                    "or zero command_id",
                    slot_id,
                    row.get("device_id"),
                )
                skipped_favorites += 1
                continue
            written = self.command_to_favorite(
                new_activity_id,
                new_target_device,
                target_command_id,
                slot_id=slot_id,
                refresh_after_write=False,
                query_existing_order=False,
                existing_order_ids=list(qa_order),
                repair_order=False,
            )
            if not written:
                self._log.warning(
                    "[RESTORE] favorite slot=0x%02X write failed dev=0x%02X cmd=0x%02X",
                    slot_id,
                    new_target_device,
                    target_command_id,
                )
                skipped_favorites += 1
                continue
            restored_favorites += 1
            if written.get("fav_id") is not None:
                new_fav_id = int(written["fav_id"]) & 0xFF
                qa_order = [fav_id for fav_id in qa_order if fav_id != new_fav_id] + [new_fav_id]
                qa_new_id_by_source[int(row.get("button_id", 0)) & 0xFF] = new_fav_id

        if qa_order and not self._restore_quick_access_order(
            new_activity_id,
            qa_order,
            qa_new_id_by_source,
            request.favorites_order,
            staged_on_hub=restored_favorites > 0,
        ):
            # The records are all written; only their display order is off.
            # Like a refused favorite, it does not fail the restore.
            self._log.warning(
                "[RESTORE] activity 0x%02X: the quick-access order could not be written",
                new_activity_id,
            )

        # Materialise the activity entry in local state so other
        # readers see it before the next catalog refresh.
        self.state.activities[new_activity_id] = {
            "name": str(activity_block.get("name") or ""),
            "active": False,
            "needs_confirm": False,
        }

        # Terminal remote sync AFTER the favorites replay, so the
        # remote's rebuild includes them. Suppressed by the bundle
        # orchestrator, which sends one trigger for the whole bundle.
        if request.send_remote_sync:
            if not self.resync_remote():
                self._log.warning(
                    "[RESTORE] terminal remote-sync trigger was not sent "
                    "for activity 0x%02X",
                    new_activity_id,
                )

        # ``restored_inputs`` carries the favorite-replay count for
        # activities (DeviceCreateResult has no dedicated favorites
        # counter -- activities don't write an inputs page so the
        # field is otherwise unused on this path). The adapter at
        # :meth:`restore_activity` renames it back to
        # ``restored_favorites`` in the public dict surface.
        return DeviceCreateResult(
            success=True,
            device_id=new_activity_id,
            restored_button_bindings=restored_button_bindings,
            restored_macros=restored_macros,
            restored_inputs=restored_favorites,
            skipped_favorites=skipped_favorites,
            skipped_macro_steps=skipped_macro_steps,
            skipped_input_ordinals=skipped_input_ordinals,
        )

    def _restore_quick_access_order(
        self,
        activity_id: int,
        staged: list[int],
        new_id_by_source: dict[int, int],
        captured_order: list[int],
        *,
        staged_on_hub: bool = True,
    ) -> bool:
        """Write an activity's quick-access order as the backup captured it.

        *staged* is the table the favorites replay left on the hub (every
        record listed, in write order); *new_id_by_source* maps each source
        favorite / macro id to its id on this hub; *captured_order* is the
        backup's ``favorites_order`` (source ids). Captured entries keep their
        rank, the rest follow in source-id order (an older backup without an
        order restores the pure id order). One 0x61 write and one 0x65
        commit, only when the result differs from what is staged.
        *staged_on_hub* False (no favorite was written, so nothing staged the
        table: an activity with macro shortcuts only) writes it regardless,
        as the app follows every macro create with the table.
        """

        desired: list[int] = []
        for source_id in [*captured_order, *sorted(new_id_by_source)]:
            new_id = new_id_by_source.get(int(source_id) & 0xFF)
            if new_id is not None and new_id in staged and new_id not in desired:
                desired.append(new_id)
        desired += [fav_id for fav_id in staged if fav_id not in desired]
        if desired == staged and staged_on_hub:
            return True

        act_lo = activity_id & 0xFF
        self.reset_ack_queues()
        step = self._send_step(
            step_name=f"restore-fav-order-61[act=0x{act_lo:02X}]",
            family=0x61,
            payload=self._build_favorites_reorder_payload(act_lo, desired),
            ack_opcode=0x0103,
        )
        if not step.ok:
            return False
        return self._send_entity_sync_step(act_lo, f"restore-fav-order-commit-65[act=0x{act_lo:02X}]")

    @staticmethod
    def _collect_referenced_entity_ids(payload: dict[str, Any]) -> set[int]:
        """Walk an activity backup payload and return every entity id its
        buttons, macro steps, and favourites reference — devices AND other
        activities — excluding sentinels and the activity's own id.
        """

        # The activity's own id is a MACRO-binding target (device_id == the
        # activity, command_id == the macro's button_id), not a source device,
        # so it must not be required in the device_id_map.
        own_id = int((payload.get("device") or {}).get("device_id", 0)) & 0xFF
        # One reference walker for restore and the document planner (phase
        # 4, H1): the site list cannot drift between the two. Restore's
        # exclusions stay: 0x00 = unset, 0xFF = delay/wait sentinel (no real
        # device), own_id = a macro-binding self-reference; ids are masked
        # to the wire byte as before. The derived
        # ``referenced_source_device_ids`` list is not a wire site.
        row = {**payload, "device": {**(payload.get("device") or {}), "device_id": own_id}}
        referenced: set[int] = set()
        for _referrer, site, target in iter_entity_references({"activities": [row]}):
            if site == "referenced_source":
                continue
            value = int(target) & 0xFF
            if value not in (0, 0xFF, own_id):
                referenced.add(value)
        return referenced

    @staticmethod
    def _validate_activity_restore_payload(
        payload: Any,
        *,
        known_device_ids: set[int],
        optional_device_ids: frozenset[int] = frozenset(),
    ) -> dict[str, Any]:
        """Every check ``restore_activity`` makes before its first write.

        Shape, kind, schema version, the ``entity_type='activity'``
        marker, and reference coverage: every source device id the
        payload's bindings, macro steps and favourites reference must be
        in ``known_device_ids`` or ``optional_device_ids`` (the hub's own
        devices, whose rows are skipped when unmapped), and no row may
        reference another activity (L-B25). Pure and in-memory; the bundle preflight
        runs it against the bundle's own ids before a replacing restore
        erases the hub, ``restore_activity`` against the id maps it was
        handed. Raises ``ValueError``; returns the activity block.
        """

        if not isinstance(payload, dict):
            raise ValueError("restore payload must be a dictionary")
        if payload.get("kind") != "activity_backup":
            raise ValueError("restore_activity expects kind == 'activity_backup'")
        if int(payload.get("schema_version", 0)) != ACTIVITY_BACKUP_SCHEMA_VERSION:
            raise ValueError(
                "restore_activity payload schema_version must be "
                f"{ACTIVITY_BACKUP_SCHEMA_VERSION} (got "
                f"{payload.get('schema_version')!r}); re-export the activity "
                "with the current backup format"
            )
        activity_block = payload.get("device")
        if not isinstance(activity_block, dict):
            raise ValueError("restore payload must include a 'device' block")
        if activity_block.get("entity_type") != "activity":
            raise ValueError(
                "restore_activity payload's 'device' block must mark entity_type='activity'"
            )

        referenced = RestoreMixin._collect_referenced_source_device_ids(payload)
        missing = referenced - known_device_ids - optional_device_ids
        if missing:
            missing_list = ", ".join(f"0x{m:02X}" for m in sorted(missing))
            raise ValueError(
                "device_id_map is missing the following source device ids "
                f"referenced by this activity backup: {missing_list}"
            )

        referenced_activities = RestoreMixin._collect_referenced_activity_ids(payload)
        if referenced_activities:
            listed = ", ".join(f"0x{m:02X}" for m in sorted(referenced_activities))
            raise ValueError(
                f"this activity references other activities ({listed}); an "
                "activity cannot start or bind another activity, so remove "
                "those bindings, macro steps or favorites and export again"
            )
        return activity_block

    @staticmethod
    def _collect_referenced_source_device_ids(payload: dict[str, Any]) -> set[int]:
        """Referenced ids in the DEVICE range of the shared entity-id
        space (< 0x65). Ids in the activity range are references to other
        activities, which restore refuses (L-B25).
        """

        return {
            value
            for value in RestoreMixin._collect_referenced_entity_ids(payload)
            if value < ACTIVITY_ENTITY_ID_MIN
        }

    @staticmethod
    def _collect_referenced_activity_ids(payload: dict[str, Any]) -> set[int]:
        """Referenced ids in the ACTIVITY range (>= 0x65): other activities
        this activity names. Restore refuses any (L-B25).
        """

        return {
            value
            for value in RestoreMixin._collect_referenced_entity_ids(payload)
            if value >= ACTIVITY_ENTITY_ID_MIN
        }


__all__ = ["RestoreMixin"]
