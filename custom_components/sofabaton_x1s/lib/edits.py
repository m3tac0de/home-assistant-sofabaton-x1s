"""Pure edit helpers over a snapshot bundle (phase 3 plan, W4).

Every function takes a ``hub_bundle`` (``HubSnapshot.bundle``) and returns
an **edited copy**; the input is never touched. Feed the pair to
``AsyncXProxy.sync_activity`` / ``sync_device`` and the planner turns the
difference into the hub writes. Nothing here talks to a hub: these are the
common intents the planner already understands, spelled out so a CLI, a
REST layer or a script does not have to know the bundle's row shapes.
Anything not covered is "edit the bundle yourself"; the planner's scope
guard keeps that safe.

Ids are the hub's: devices below 101, activities from 101 up, buttons by
their button code (``ButtonName``), commands by command id. Favorites are
identified by content, the ``(device_id, command_id)`` pair.
"""

from __future__ import annotations

from copy import deepcopy
from typing import Any, Optional, Sequence

from .activity_sync import command_order_of
from .device_create import encode_command_sort_body
from .emitter_routing import EmitterRouting
from .payloads import CommandPayload, CommandRecord, NetworkCommand
from .protocol_const import (
    BUTTONNAME_BY_CODE,
    DEVICE_CLASS_BLUETOOTH,
    DEVICE_CLASS_WIFI_HUE,
    DEVICE_CLASS_WIFI_IP,
    DEVICE_CLASS_WIFI_MQTT,
    DEVICE_CLASS_WIFI_ROKU,
    DEVICE_CLASS_WIFI_SONOS,
    normalize_device_class,
)

_NON_IR_DEVICE_CLASSES = frozenset({
    DEVICE_CLASS_BLUETOOTH,
    DEVICE_CLASS_WIFI_IP,
    DEVICE_CLASS_WIFI_ROKU,
    DEVICE_CLASS_WIFI_HUE,
    DEVICE_CLASS_WIFI_SONOS,
    DEVICE_CLASS_WIFI_MQTT,
})

__all__ = [
    "rename_activity",
    "rename_device",
    "set_activity_appearance",
    "set_device_appearance",
    "set_device_emitters",
    "bind_button",
    "clear_button",
    "add_favorite",
    "remove_favorite",
    "reorder_favorites",
    "rename_command",
    "command_order",
    "set_command_order",
    "set_idle_behavior",
    "set_command_payload",
    "add_command",
]

# Highest quick-access id a new favorite may take; 198/199 are the power macros.
_MAX_QUICK_ACCESS_ID = 197


def _find(bundle: dict[str, Any], kind: str, entity_id: int) -> dict[str, Any]:
    key = "devices" if kind == "device" else "activities"
    want = int(entity_id) & 0xFF
    for payload in bundle.get(key) or []:
        block = payload.get("device") or {}
        try:
            if int(block.get("device_id", -1)) & 0xFF == want:
                return payload
        except (TypeError, ValueError):
            continue
    raise KeyError(f"{kind} {want} is not in the bundle")


def _edit(bundle: dict[str, Any], kind: str, entity_id: int) -> tuple[dict[str, Any], dict[str, Any]]:
    edited = deepcopy(bundle)
    return edited, _find(edited, kind, entity_id)


def _clean_name(name: str, what: str) -> str:
    clean = str(name or "").strip()
    if not clean:
        raise ValueError(f"{what} needs a name")
    return clean


def rename_activity(bundle: dict[str, Any], activity_id: int, name: str) -> dict[str, Any]:
    """Rename an activity (a ``sync_activity`` on ``activity_id``)."""

    edited, activity = _edit(bundle, "activity", activity_id)
    activity["device"]["name"] = _clean_name(name, "an activity")
    return edited


def rename_device(
    bundle: dict[str, Any], device_id: int, name: str, *, brand: Optional[str] = None
) -> dict[str, Any]:
    """Rename a device, optionally its brand (a ``sync_device`` on ``device_id``)."""

    edited, device = _edit(bundle, "device", device_id)
    device["device"]["name"] = _clean_name(name, "a device")
    if brand is not None:
        device["device"]["brand"] = str(brand).strip()
    return edited


def _set_appearance(
    bundle: dict[str, Any], kind: str, entity_id: int, icon: Optional[int], color_id: Optional[int]
) -> dict[str, Any]:
    edited, entity = _edit(bundle, kind, entity_id)
    if icon is not None:
        entity["device"]["icon"] = int(icon)
    if color_id is not None:
        entity["device"]["color_id"] = int(color_id)
    return edited


def set_activity_appearance(
    bundle: dict[str, Any], activity_id: int, *, icon: Optional[int] = None, color_id: Optional[int] = None
) -> dict[str, Any]:
    """Set an activity's icon and/or X2 color (a ``sync_activity`` on
    ``activity_id``). The sync checks both against the hub line: icons
    1-25 on the X1, 1-16 on the X1S, 1-45 on the X2; colors 1-12, X2 only."""

    return _set_appearance(bundle, "activity", activity_id, icon, color_id)


def set_device_appearance(
    bundle: dict[str, Any], device_id: int, *, icon: Optional[int] = None, color_id: Optional[int] = None
) -> dict[str, Any]:
    """Set a device's icon and/or X2 color (a ``sync_device`` on
    ``device_id``), checked as in :func:`set_activity_appearance`."""

    return _set_appearance(bundle, "device", device_id, icon, color_id)


def set_device_emitters(bundle: dict[str, Any], device_id: int, routing: EmitterRouting) -> dict[str, Any]:
    """Set which emitters send an X2 device's IR (a ``sync_device`` on
    ``device_id``). Build ``routing`` from the device's current one
    (``EmitterRouting.decode`` of its ``device.extras``) with the
    ``with_*`` changes, so the bits it does not touch stay as they are.
    The sync refuses it on the X1 and X1S, with no emitter at all, or with
    the RF-button byte changed. Commands sent to the device follow the
    routing; one-shot plays use the hub's emitters regardless."""

    edited, device = _edit(bundle, "device", device_id)
    a, b, c = routing.encode()
    device["device"]["extras"] = {"a": a, "b": b, "c": c}
    return edited


def bind_button(
    bundle: dict[str, Any],
    activity_id: int,
    button: int,
    device_id: int,
    command_id: int,
    *,
    long_press: Optional[tuple[int, int]] = None,
) -> dict[str, Any]:
    """Bind a remote button on an activity to a device command.

    ``button`` is the button code (``ButtonName.POWER_ON`` ...). An
    existing binding on that button is replaced. ``long_press`` is an
    optional ``(device_id, command_id)`` for the held press; omitting it
    clears any long press the button had. A ``sync_activity`` on
    ``activity_id`` writes it.
    """

    edited, activity = _edit(bundle, "activity", activity_id)
    button_id = int(button) & 0xFF
    row: dict[str, Any] = {
        "button_id": button_id,
        "button_name": BUTTONNAME_BY_CODE.get(button_id),
        "device_id": int(device_id) & 0xFF,
        "command_id": int(command_id) & 0xFF,
        "long_press_device_id": None,
        "long_press_command_id": None,
    }
    if long_press is not None:
        lp_device, lp_command = long_press
        row["long_press_device_id"] = int(lp_device) & 0xFF
        row["long_press_command_id"] = int(lp_command) & 0xFF
    rows = [r for r in activity.get("button_bindings") or [] if int(r.get("button_id", -1)) != button_id]
    rows.append(row)
    rows.sort(key=lambda r: int(r.get("button_id", 0)))
    activity["button_bindings"] = rows
    return edited


def clear_button(bundle: dict[str, Any], activity_id: int, button: int) -> dict[str, Any]:
    """Remove whatever an activity's button is bound to."""

    edited, activity = _edit(bundle, "activity", activity_id)
    button_id = int(button) & 0xFF
    activity["button_bindings"] = [
        r for r in activity.get("button_bindings") or [] if int(r.get("button_id", -1)) != button_id
    ]
    return edited


def _quick_access_ids(activity: dict[str, Any]) -> set[int]:
    ids: set[int] = set()
    for key in ("favorite_slots", "macros"):
        for row in activity.get(key) or []:
            try:
                ids.add(int(row.get("button_id", 0)) & 0xFF)
            except (TypeError, ValueError):
                continue
    return ids


def add_favorite(
    bundle: dict[str, Any], activity_id: int, device_id: int, command_id: int, *, name: str = ""
) -> dict[str, Any]:
    """Add a device command to an activity's favorites (quick access), at the end."""

    edited, activity = _edit(bundle, "activity", activity_id)
    content = (int(device_id) & 0xFF, int(command_id) & 0xFF)
    for row in activity.get("favorite_slots") or []:
        if (int(row.get("device_id", 0)) & 0xFF, int(row.get("command_id", 0)) & 0xFF) == content:
            raise ValueError(f"device {content[0]} command {content[1]} is already a favorite")
    used = _quick_access_ids(activity)
    slot = max((i for i in used if i <= _MAX_QUICK_ACCESS_ID), default=0) + 1
    if slot > _MAX_QUICK_ACCESS_ID:
        raise ValueError("the activity's quick-access list is full")
    row: dict[str, Any] = {"button_id": slot, "device_id": content[0], "command_id": content[1]}
    if str(name or "").strip():
        row["name"] = str(name).strip()
    activity.setdefault("favorite_slots", []).append(row)
    return edited


def remove_favorite(
    bundle: dict[str, Any], activity_id: int, device_id: int, command_id: int
) -> dict[str, Any]:
    """Remove a device command from an activity's favorites."""

    edited, activity = _edit(bundle, "activity", activity_id)
    content = (int(device_id) & 0xFF, int(command_id) & 0xFF)
    before = activity.get("favorite_slots") or []
    kept = [
        row for row in before
        if (int(row.get("device_id", 0)) & 0xFF, int(row.get("command_id", 0)) & 0xFF) != content
    ]
    if len(kept) == len(before):
        raise ValueError(f"device {content[0]} command {content[1]} is not a favorite")
    activity["favorite_slots"] = kept
    removed_ids = {int(r.get("button_id", 0)) & 0xFF for r in before} - {
        int(r.get("button_id", 0)) & 0xFF for r in kept
    }
    activity["favorites_order"] = [
        i for i in activity.get("favorites_order") or [] if int(i) & 0xFF not in removed_ids
    ]
    return edited


def reorder_favorites(
    bundle: dict[str, Any], activity_id: int, ordered: Sequence[tuple[int, int]]
) -> dict[str, Any]:
    """Put an activity's favorites in ``ordered`` (``(device_id, command_id)`` pairs).

    Lists every favorite exactly once. Macro shortcuts keep their place
    after the favorites, in their current order.
    """

    edited, activity = _edit(bundle, "activity", activity_id)
    rows = activity.get("favorite_slots") or []
    by_content = {
        (int(r.get("device_id", 0)) & 0xFF, int(r.get("command_id", 0)) & 0xFF): r for r in rows
    }
    wanted = [(int(d) & 0xFF, int(c) & 0xFF) for d, c in ordered]
    if len(set(wanted)) != len(wanted) or set(wanted) != set(by_content):
        raise ValueError("the order must list every favorite exactly once")
    favorite_ids = [int(by_content[c].get("button_id", 0)) & 0xFF for c in wanted]
    rest = [
        int(i) & 0xFF for i in activity.get("favorites_order") or []
        if int(i) & 0xFF not in set(favorite_ids)
    ]
    activity["favorites_order"] = favorite_ids + rest
    return edited


def rename_command(
    bundle: dict[str, Any], device_id: int, command_id: int, name: str
) -> dict[str, Any]:
    """Rename one of a device's commands (a ``sync_device`` on ``device_id``)."""

    edited, device = _edit(bundle, "device", device_id)
    want = int(command_id) & 0xFF
    for row in device.get("commands") or []:
        if int(row.get("command_id", -1)) & 0xFF == want:
            row["name"] = _clean_name(name, "a command")
            return edited
    raise KeyError(f"device {int(device_id) & 0xFF} has no command {want}")


def command_order(bundle: dict[str, Any], device_id: int) -> list[int]:
    """A device's command ids in the order the remote shows them.

    Read from the device's stored order (``key_sort``): positioned commands
    by position, then every other command by id. A device that never had an
    order shows in id order.
    """

    return command_order_of(_find(bundle, "device", device_id))


def set_command_order(
    bundle: dict[str, Any], device_id: int, ordered: Sequence[int]
) -> dict[str, Any]:
    """Put a device's commands in ``ordered`` (command ids, first shown first).

    Lists every command of the device exactly once. ``sync_device`` writes
    the new order in one step; the remotes follow without a remote sync.
    """

    edited, device = _edit(bundle, "device", device_id)
    ids = {int(row.get("command_id", -1)) & 0xFF for row in device.get("commands") or []}
    wanted = [int(c) & 0xFF for c in ordered]
    if len(set(wanted)) != len(wanted) or set(wanted) != ids:
        raise ValueError("the order must list every command of the device exactly once")
    pairs = [(cid, index + 1) for index, cid in enumerate(wanted)]
    device["key_sort"] = {
        "device_id": int(device_id) & 0xFF,
        "msg_hex": encode_command_sort_body(pairs).hex(" "),
    }
    return edited


def set_idle_behavior(bundle: dict[str, Any], device_id: int, mode: int) -> dict[str, Any]:
    """Set a device's automatic-power (idle) behaviour byte."""

    edited, device = _edit(bundle, "device", device_id)
    value = int(mode)
    if not 0 <= value <= 0xFF:
        raise ValueError("idle behaviour is one byte")
    device["device"]["idle_behavior"] = value
    return edited


def _check_payload_class(device: dict[str, Any], payload: CommandPayload) -> None:
    """A payload only goes on a device of its class: IR payloads on IR
    devices, a network command or a command record on a device of exactly
    its class. The hub would store a mismatched record and replay garbage."""

    block = device.get("device") or {}
    device_class = normalize_device_class(block.get("device_class"))
    if isinstance(payload, (NetworkCommand, CommandRecord)):
        if device_class != payload.device_class:
            raise ValueError(
                f"a {payload.device_class or 'class-less'} command cannot go on a "
                f"{device_class or 'device of unknown class'} device"
            )
        return
    # An IR payload is refused only on a device known to be a non-IR
    # class; bundles from tests and older captures carry looser class
    # words ("tv") that are not evidence of a mismatch.
    if device_class in _NON_IR_DEVICE_CLASSES:
        raise ValueError(f"an IR payload cannot go on a {device_class} device")


def set_command_payload(
    bundle: dict[str, Any], device_id: int, command_id: int, payload: CommandPayload
) -> dict[str, Any]:
    """Replace the stored payload of an existing command (an in-place overwrite).

    The command's label, library type and button code are preserved by the
    engine; only the bytes change. A ``wifi_ip`` command's type follows its
    kind instead (request text or :meth:`NetworkCommand.url`). ``payload`` is an :class:`IrPayload` on
    an IR device, or a :class:`NetworkCommand` / :class:`CommandRecord` of
    the device's class (the executor re-encodes a network command's
    structured form through the canonical writer; a record's bytes are
    written as they are). A ``sync_device`` on ``device_id`` writes it.
    """

    edited, device = _edit(bundle, "device", device_id)
    _check_payload_class(device, payload)
    want = int(command_id) & 0xFF
    for row in device.get("commands") or []:
        if int(row.get("command_id", -1)) & 0xFF != want:
            continue
        previous = row.get("restore_data") if isinstance(row.get("restore_data"), dict) else {}
        if isinstance(payload, NetworkCommand):
            # A wifi_ip record's type follows its kind (request text 0x1C,
            # URL 0x21): an edit may switch kinds, so the payload decides.
            record_type = (
                payload.library_type
                if payload.device_class == DEVICE_CLASS_WIFI_IP
                else previous.get("library_type", payload.library_type)
            )
            row["restore_data"] = {
                "transport": "hub_code_record",
                "library_type": int(record_type) & 0xFF,
                "button_code": int(previous.get("button_code", 0)) & 0xFFFFFFFFFFFF,
                "data_hex": payload.blob.hex(),
                "decoded": payload.decoded,
            }
            return edited
        default_type = payload.library_type if isinstance(payload, CommandRecord) else 0x0D
        row["restore_data"] = {
            "transport": "hub_code_record",
            "library_type": int(previous.get("library_type", default_type)) & 0xFF,
            "button_code": int(previous.get("button_code", 0)) & 0xFFFFFFFFFFFF,
            "data_hex": payload.blob.hex(),
            "edited": True,
        }
        return edited
    raise KeyError(f"device {int(device_id) & 0xFF} has no command {want}")


def add_command(
    bundle: dict[str, Any], device_id: int, payload: CommandPayload, name: str,
    *, command_id: Optional[int] = None,
) -> tuple[dict[str, Any], int]:
    """Add a command with ``payload`` to a device; returns ``(edited, command_id)``.

    ``payload`` is an :class:`IrPayload` on an IR device, or a
    :class:`NetworkCommand` / :class:`CommandRecord` of the device's class
    (what :meth:`AsyncXProxy.read_payload` returned). Without ``command_id``
    the next free slot is taken. A ``sync_device`` on ``device_id``
    persists the record (the planner recognises the ``restore_data.new``
    marker).
    """

    edited, device = _edit(bundle, "device", device_id)
    _check_payload_class(device, payload)
    rows = device.setdefault("commands", [])
    used = {int(r.get("command_id", 0)) & 0xFF for r in rows}
    if command_id is None:
        slot = next((i for i in range(1, 256) if i not in used), None)
        if slot is None:
            raise ValueError("the device already uses all 255 command ids")
    else:
        slot = int(command_id) & 0xFF
        if slot < 1 or slot in used:
            raise ValueError(f"command id {slot} is not free on device {int(device_id) & 0xFF}")
    rows.append(payload.to_command_row(slot, _clean_name(name, "a command")))
    return edited, slot
