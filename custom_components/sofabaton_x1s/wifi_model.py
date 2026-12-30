"""Wifi Commands, new model: one hub record per command.

Pure helpers, no Home Assistant imports. Plan:
docs/internal/wifi-commands-redesign-plan.md (section 4).

A store device record on the new model carries ``"model": 2`` and a
``"wifi"`` sub-record. The legacy 10-slot fields (``commands``,
``slot_count``, ``power_*_command_id``) stay in the record as the upgrade
found them, so an older version still reads the device; fields that
describe the hub device itself (``deployed_device_id``,
``deployed_commands_hash`` = the hub's brand hash, transports, delivery,
``device_name``, ``activity_labels``) are shared by both models.

``wifi`` holds:

* ``commands``: ``{"slot", "name", "action", "add_as_favorite",
  "activities", "hard_button", "button_leg", "input_activity_id"}``. The
  slot is the command's stable identity; its hub record id is slot + 1.
* ``order``: slots in display order (command sort).
* ``power_on_command_id`` / ``power_off_command_id``: command ids.
* ``legacy_slot_count``: the 10-slot layout an upgraded device came from,
  so the old ``/<i>/long`` callbacks of migrated long presses still map
  to their slot (i + legacy_slot_count). None for devices created new; 0
  for the Wifi Events device, whose old long record was an alias of its
  event (slot i).
* ``capacity``: how many commands the device holds: 50 for a Wifi
  Device, 100 for the Wifi Events device.
* ``deployed_slots``: the slots whose records are on the hub after the
  last sync. A slot still listed there but no longer a command stays
  blocked until its delete has synced (a new command must not inherit
  the old record's references).
* ``deployed_request_port``: the listener port the deployed callbacks
  were built with (the in-place gate), kept apart from the legacy field
  that the upgrade clears.
* ``deployed``: what the last sync wrote, for the next sync's ownership
  rule (only favorites, buttons and memberships it made may be cleaned
  up). ``{"commands", "order", "power_on_command_id",
  "power_off_command_id"}`` after a sync of this model;
  ``{"legacy_commands", "legacy_slot_count"}`` right after an upgrade,
  while the hub still holds the 10-slot layout; None when nothing is
  deployed or the old layout was never recorded.
* ``deployed_labels``: ``{record id: label}`` of every record on the hub
  after the last sync (commands, and records kept because something else
  points at them). The next sync compares the live labels with these to
  spot edits made outside Home Assistant.
"""

from __future__ import annotations

import hashlib
import json
from copy import deepcopy
from dataclasses import dataclass, field
from typing import Any, Mapping, Sequence

WIFI_MODEL_LEGACY = 1
WIFI_MODEL = 2

#: Commands a Wifi Device holds (a design choice, not a hub limit).
MAX_WIFI_COMMANDS = 50
#: Events the Wifi Events device holds once upgraded (plan D4).
WIFI_EVENTS_CAPACITY = 100
#: Slots 0..99, hub record ids 1..100: the benched per-device ceiling.
WIFI_SLOT_LIMIT = 100
#: The hub's command label is 30 characters wide.
HUB_LABEL_WIDTH = 30
LEGACY_SLOT_COUNT = 10
LEG_SHORT = "short"
LEG_LONG = "long"
WIFI_MODEL_HASH_VERSION = "w1"

_DEFAULT_ACTION = {"action": "perform-action"}


# ── normalisation ───────────────────────────────────────────────────


def is_new_model(record: Mapping[str, Any] | None) -> bool:
    """True when a store device record is on the new model."""

    return (
        isinstance(record, Mapping)
        and record.get("model") == WIFI_MODEL
        and isinstance(record.get("wifi"), Mapping)
    )


def normalize_action(action: Any) -> dict[str, Any]:
    """An action dict; the default ``{"action": "perform-action"}`` means
    no Action (the press only fires the Wifi Commands sensor)."""

    if isinstance(action, Mapping):
        return dict(action) if action.get("action") else {**action, **_DEFAULT_ACTION}
    return dict(_DEFAULT_ACTION)


def has_action(action: Any) -> bool:
    return normalize_action(action) != _DEFAULT_ACTION


def _slot_of(value: Any) -> int | None:
    try:
        slot = int(value)
    except (TypeError, ValueError):
        return None
    return slot if 0 <= slot < WIFI_SLOT_LIMIT else None


def normalize_command_id(value: Any) -> int | None:
    """A command id (slot + 1) in 1..100, else None."""

    try:
        command_id = int(value)
    except (TypeError, ValueError):
        return None
    return command_id if 1 <= command_id <= WIFI_SLOT_LIMIT else None


def normalize_command_name(value: Any, *, fallback: str = "") -> str:
    name = " ".join(str(value or "").split())[:HUB_LABEL_WIDTH].strip()
    return name or fallback


def normalize_wifi_command(raw: Any) -> dict[str, Any] | None:
    """One command; None when it has no valid slot."""

    if not isinstance(raw, Mapping):
        return None
    slot = _slot_of(raw.get("slot"))
    if slot is None:
        return None
    hard_button = str(raw.get("hard_button") or "").strip()
    add_as_favorite = bool(raw.get("add_as_favorite"))
    activities: list[str] = []
    # Activities only mean something for a favorite or a button
    # (issue #258, same rule as the legacy slots).
    if (add_as_favorite or hard_button) and isinstance(raw.get("activities"), list):
        for activity in raw["activities"]:
            text = str(activity).strip()
            if text and text not in activities:
                activities.append(text)
    leg = str(raw.get("button_leg") or LEG_SHORT).strip().lower()
    return {
        "slot": slot,
        "name": normalize_command_name(raw.get("name"), fallback=f"Command {slot + 1}"),
        "action": normalize_action(raw.get("action")),
        "add_as_favorite": add_as_favorite,
        "activities": activities,
        "hard_button": hard_button,
        "button_leg": LEG_LONG if (leg == LEG_LONG and hard_button) else LEG_SHORT,
        "input_activity_id": str(raw.get("input_activity_id") or "").strip(),
    }


def normalize_command_order(order: Any, commands: Sequence[Mapping[str, Any]]) -> list[int]:
    """Slots in display order: the listed slots that still exist, then any
    missing ones by slot."""

    present = [int(command["slot"]) for command in commands]
    present_set = set(present)
    result: list[int] = []
    if isinstance(order, list):
        for value in order:
            slot = _slot_of(value)
            if slot is not None and slot in present_set and slot not in result:
                result.append(slot)
    result.extend(sorted(slot for slot in present_set if slot not in result))
    return result


def normalize_wifi_model(raw: Any) -> dict[str, Any]:
    """The ``wifi`` sub-record, normalised."""

    source = raw if isinstance(raw, Mapping) else {}
    capacity = source.get("capacity")
    capacity = capacity if isinstance(capacity, int) and 1 <= capacity <= WIFI_SLOT_LIMIT else MAX_WIFI_COMMANDS
    commands: list[dict[str, Any]] = []
    seen: set[int] = set()
    for item in source.get("commands") or []:
        command = normalize_wifi_command(item)
        if command is None or command["slot"] in seen:
            continue
        seen.add(command["slot"])
        commands.append(command)
        if len(commands) >= capacity:
            break
    commands.sort(key=lambda command: command["slot"])
    command_ids = {command["slot"] + 1 for command in commands}

    def _power(value: Any) -> int | None:
        command_id = normalize_command_id(value)
        return command_id if command_id in command_ids else None

    legacy = source.get("legacy_slot_count")
    deployed_slots = sorted(
        {slot for slot in (_slot_of(v) for v in source.get("deployed_slots") or []) if slot is not None}
    )
    port = source.get("deployed_request_port")
    return {
        "commands": commands,
        "order": normalize_command_order(source.get("order"), commands),
        "power_on_command_id": _power(source.get("power_on_command_id")),
        "power_off_command_id": _power(source.get("power_off_command_id")),
        "legacy_slot_count": int(legacy) if isinstance(legacy, int) and 0 <= legacy <= 50 else None,
        "capacity": capacity,
        "deployed_slots": deployed_slots,
        "deployed_request_port": int(port) if isinstance(port, int) else None,
        "deployed": _normalize_deployed(source.get("deployed")),
        "deployed_labels": _normalize_labels(source.get("deployed_labels")),
    }


def _normalize_deployed(raw: Any) -> dict[str, Any] | None:
    if not isinstance(raw, Mapping):
        return None
    if isinstance(raw.get("legacy_commands"), list):
        count = raw.get("legacy_slot_count")
        count = count if isinstance(count, int) and 1 <= count <= 50 else LEGACY_SLOT_COUNT
        return {
            "legacy_commands": [deepcopy(dict(slot)) for slot in raw["legacy_commands"] if isinstance(slot, Mapping)][
                :count
            ],
            "legacy_slot_count": count,
            # The Wifi Events layout: one record per event (no twins).
            "single_record": bool(raw.get("single_record")),
        }
    commands: list[dict[str, Any]] = []
    seen: set[int] = set()
    for item in raw.get("commands") or []:
        command = normalize_wifi_command(item)
        if command is not None and command["slot"] not in seen:
            seen.add(command["slot"])
            commands.append(command)
    commands.sort(key=lambda command: command["slot"])
    return {
        "commands": commands,
        "order": normalize_command_order(raw.get("order"), commands),
        "power_on_command_id": normalize_command_id(raw.get("power_on_command_id")),
        "power_off_command_id": normalize_command_id(raw.get("power_off_command_id")),
    }


def _normalize_labels(raw: Any) -> dict[str, str]:
    out: dict[str, str] = {}
    if isinstance(raw, Mapping):
        for key, label in raw.items():
            command_id = normalize_command_id(key)
            if command_id is not None:
                out[str(command_id)] = str(label or "")
    return dict(sorted(out.items(), key=lambda item: int(item[0])))


def deployed_label_map(model: Mapping[str, Any]) -> dict[int, str]:
    """``{record id: label}`` of the records the last sync left on the hub."""

    return {int(key): str(label) for key, label in (model.get("deployed_labels") or {}).items()}


def legacy_record_labels(commands: Sequence[Mapping[str, Any]], slot_count: int) -> dict[int, str]:
    """The record labels a 10-slot deploy writes: commands 1..N, then their
    long-press twins N+1..2N."""

    labels: dict[int, str] = {}
    for idx, slot in enumerate(list(commands)[:slot_count]):
        labels[idx + 1] = _legacy_name(slot, idx)
        labels[idx + 1 + slot_count] = legacy_twin_label(slot, idx)
    return labels


def record_deploy(
    wifi: Mapping[str, Any],
    deployed_model: Mapping[str, Any] | None,
    *,
    kept_labels: Mapping[int, str] | None = None,
    request_port: int | None = None,
) -> dict[str, Any]:
    """The ``wifi`` sub-record after a sync wrote ``deployed_model`` (None:
    the device was removed from the hub). ``kept_labels`` are records the
    sync left on the hub because something else points at them (D5); their
    slots stay blocked. The commands themselves are untouched: the user may
    have edited them while the sync ran."""

    updated = normalize_wifi_model(wifi)
    if deployed_model is None:
        updated.update(deployed=None, deployed_labels={}, deployed_slots=[], deployed_request_port=None)
        return normalize_wifi_model(updated)
    deployed = normalize_wifi_model(deployed_model)
    labels = {int(command["slot"]) + 1: str(command["name"]) for command in deployed["commands"]}
    labels.update({int(command_id): str(label) for command_id, label in (kept_labels or {}).items()})
    updated["deployed"] = {
        "commands": deployed["commands"],
        "order": deployed["order"],
        "power_on_command_id": deployed["power_on_command_id"],
        "power_off_command_id": deployed["power_off_command_id"],
    }
    updated["deployed_labels"] = {str(command_id): label for command_id, label in labels.items()}
    updated["deployed_slots"] = sorted(command_id - 1 for command_id in labels)
    updated["deployed_request_port"] = int(request_port) if isinstance(request_port, int) else None
    return normalize_wifi_model(updated)


def probe_target(model: Mapping[str, Any]) -> tuple[int, set[tuple[int, str]]] | None:
    """The record the delivery test presses, and the ``(index, press)``
    callback paths its arrival may carry. A record of a 10-slot device's
    long-press twin that an upgrade kept still calls back ``/<i>/long``."""

    ids = sorted(deployed_label_map(model)) or sorted(int(c["slot"]) + 1 for c in model.get("commands") or [])
    if not ids:
        return None
    legacy = model.get("legacy_slot_count")
    for command_id in ids:
        if not isinstance(legacy, int) or command_id <= legacy:
            return command_id, {(command_id - 1, "short")}
    command_id = ids[0]
    return command_id, {(command_id - 1, "short"), (command_id - 1 - legacy, "long")}


def ordered_commands(model: Mapping[str, Any]) -> list[dict[str, Any]]:
    """The model's commands in display order."""

    by_slot = {int(command["slot"]): command for command in model.get("commands") or []}
    return [by_slot[slot] for slot in model.get("order") or [] if slot in by_slot]


def blocked_slots(model: Mapping[str, Any]) -> set[int]:
    """Slots whose record is still on the hub without a command: freed by a
    removal that hasn't synced yet."""

    current = {int(command["slot"]) for command in model.get("commands") or []}
    return {int(slot) for slot in model.get("deployed_slots") or []} - current


def allocate_slot(model: Mapping[str, Any]) -> int | None:
    """The lowest free slot for a new command, or None at the limit."""

    commands = model.get("commands") or []
    if len(commands) >= int(model.get("capacity") or MAX_WIFI_COMMANDS):
        return None
    taken = {int(command["slot"]) for command in commands} | blocked_slots(model)
    return next((slot for slot in range(WIFI_SLOT_LIMIT) if slot not in taken), None)


def compute_wifi_model_hash(
    model: Mapping[str, Any],
    *,
    device_name: str,
    roku_listen_port: int,
) -> str:
    """Digest of what a sync writes to the hub (Actions run in Home
    Assistant and stay out of it). The port comes from
    ``record_hash_listen_port`` (0 for MQTT)."""

    commands = [
        {
            "slot": int(command["slot"]),
            "name": str(command["name"]).strip(),
            "favorite": bool(command.get("add_as_favorite")) and bool(command.get("activities")),
            "button": str(command.get("hard_button") or ""),
            "leg": str(command.get("button_leg") or LEG_SHORT),
            "input": str(command.get("input_activity_id") or ""),
            "activities": sorted(str(a) for a in command.get("activities") or []),
        }
        for command in sorted(model.get("commands") or [], key=lambda c: int(c["slot"]))
    ]
    payload = {
        "hash_version": WIFI_MODEL_HASH_VERSION,
        "device_name": str(device_name).strip(),
        "roku_listen_port": int(roku_listen_port),
        "power_on_command_id": model.get("power_on_command_id"),
        "power_off_command_id": model.get("power_off_command_id"),
        "commands": commands,
        "order": list(model.get("order") or []),
    }
    digest = hashlib.sha256(
        json.dumps(payload, sort_keys=True, separators=(",", ":")).encode("utf-8")
    ).hexdigest()
    return digest[:15]


def new_wifi_model() -> dict[str, Any]:
    """The ``wifi`` sub-record of a device created on the new model."""

    return normalize_wifi_model({})


# ── the upgrade from the 10-slot layout ─────────────────────────────


def _legacy_name(slot: Mapping[str, Any], idx: int) -> str:
    return str(slot.get("name") or f"Command {idx + 1}").strip() or f"Command {idx + 1}"


def legacy_twin_label(slot: Mapping[str, Any], idx: int) -> str:
    """The long record's label as the legacy deploy writes it."""

    return f"{_legacy_name(slot, idx)} Long Press"


def legacy_slot_is_placed(slot: Mapping[str, Any]) -> bool:
    """On the remote: a button (also bound on the device page without
    activities), or a favorite in at least one activity."""

    if str(slot.get("hard_button") or "").strip():
        return True
    return bool(slot.get("add_as_favorite")) and bool(slot.get("activities"))


def legacy_slot_is_unused(
    slot: Mapping[str, Any], idx: int, *, power_ids: set[int]
) -> bool:
    """Never set up: default name, no Action, not placed, no input, not a
    power command."""

    return (
        _legacy_name(slot, idx).casefold() == f"command {idx + 1}"
        and not has_action(slot.get("action"))
        and not legacy_slot_is_placed(slot)
        and not str(slot.get("input_activity_id") or "").strip()
        and (idx + 1) not in power_ids
    )


def legacy_twin_is_unused(slot: Mapping[str, Any]) -> bool:
    """A long record whose long press is off (an Action left behind from
    an earlier setup doesn't count)."""

    return not (
        bool(slot.get("long_press_enabled")) and str(slot.get("hard_button") or "").strip()
    )


@dataclass
class UpgradePlan:
    """What upgrading one legacy Wifi Device does. Built first, shown as a
    preview, applied only after the user confirms (plan 4.2)."""

    device_key: str
    device_name: str
    deployed: bool
    transport: str
    #: The legacy state the plan was built from; apply refuses a stale plan.
    source_fingerprint: str
    commands: list[dict[str, Any]]
    order: list[int]
    power_on_command_id: int | None
    power_off_command_id: int | None
    legacy_slot_count: int
    #: Entries the upgrade removes: ``{"command_id", "name", "kind"}``,
    #: kind "command" or "long_press".
    removed: list[dict[str, Any]] = field(default_factory=list)
    #: Kept commands: ``{"command_id", "name", "kind", "reasons"}``;
    #: reasons explain an entry kept only because something outside Wifi
    #: Commands points at it (D5).
    kept: list[dict[str, Any]] = field(default_factory=list)
    #: How long presses show in the Wifi Commands sensor before and after.
    sensor_changes: list[dict[str, Any]] = field(default_factory=list)
    #: Long presses that keep working, each now a command of its own:
    #: ``{"command_id", "short_command_id", "hard_button", "activities", "name"}``.
    long_presses: list[dict[str, Any]] = field(default_factory=list)
    #: HTTP repeats a held button; after the upgrade the repeats report
    #: press_type ``hold`` (Q7).
    repeats_become_hold: bool = False
    #: ``{record id: label}`` of the records on the hub when the plan was
    #: read (None: not read); the deployed snapshot apply records.
    hub_labels: dict[int, str] | None = None
    #: "device" or "events" (the Wifi Events device, plan 4.6).
    kind: str = "device"

    @property
    def hub_deletes(self) -> list[int]:
        """Record ids the upgrade's sync deletes (none when undeployed)."""

        return [entry["command_id"] for entry in self.removed] if self.deployed else []

    def as_preview(self) -> dict[str, Any]:
        """JSON-ready preview for the card."""

        return {
            "device_key": self.device_key,
            "device_name": self.device_name,
            "deployed": self.deployed,
            "transport": self.transport,
            "source_fingerprint": self.source_fingerprint,
            "removed": deepcopy(self.removed),
            "kept": deepcopy(self.kept),
            "sensor_changes": deepcopy(self.sensor_changes),
            "long_presses": deepcopy(self.long_presses),
            "repeats_become_hold": self.repeats_become_hold,
            "command_count": len(self.commands),
            # The commands as they are after the upgrade, in display order.
            "commands": deepcopy(ordered_commands({"commands": self.commands, "order": self.order})),
            "kind": self.kind,
            "capacity": WIFI_EVENTS_CAPACITY if self.kind == "events" else MAX_WIFI_COMMANDS,
        }


def legacy_fingerprint(record: Mapping[str, Any], kept: Sequence[Mapping[str, Any]] = ()) -> str:
    """Include records kept only by outside references. Losing the last
    reference between Preview and Upgrade can turn a sync into a deletion.
    """

    payload = {
        "device_name": record.get("device_name"),
        "commands": record.get("commands"),
        "slot_count": record.get("slot_count"),
        "power_on_command_id": record.get("power_on_command_id"),
        "power_off_command_id": record.get("power_off_command_id"),
        "deployed_device_id": record.get("deployed_device_id"),
    }
    referenced = sorted(entry["command_id"] for entry in kept if entry.get("reasons"))
    if referenced:
        payload["referenced"] = referenced
    return hashlib.sha256(
        json.dumps(payload, sort_keys=True, separators=(",", ":"), default=str).encode("utf-8")
    ).hexdigest()[:16]


def plan_device_upgrade(
    record: Mapping[str, Any],
    *,
    transport: str,
    hub_order: Sequence[int] | None = None,
    foreign_refs: Mapping[int, Sequence[Mapping[str, Any]]] | None = None,
    hub_labels: Mapping[int, str] | None = None,
) -> UpgradePlan:
    """Plan the upgrade of a normalised legacy user-device record.

    ``transport`` is the device's effective transport ("http" / "mqtt").
    ``hub_order`` is the hub's command display order (record ids), when
    known. ``foreign_refs`` maps a record id to what outside Wifi Commands
    points at it (a fresh hub read in the deploy layer); such an entry is
    kept even when unused (D5).
    """

    if is_new_model(record):
        raise ValueError("already_upgraded")
    raw_commands = [slot for slot in record.get("commands") or [] if isinstance(slot, Mapping)]
    try:
        slot_count = int(record.get("slot_count") or LEGACY_SLOT_COUNT)
    except (TypeError, ValueError):
        slot_count = LEGACY_SLOT_COUNT
    raw_commands = raw_commands[:slot_count]
    device_name = str(record.get("device_name") or "").strip()
    power_on = normalize_command_id(record.get("power_on_command_id"))
    power_off = normalize_command_id(record.get("power_off_command_id"))
    power_ids = {cid for cid in (power_on, power_off) if cid is not None}
    refs = {int(k): list(v) for k, v in (foreign_refs or {}).items()}
    deployed = isinstance(record.get("deployed_device_id"), int)

    commands: list[dict[str, Any]] = []
    removed: list[dict[str, Any]] = []
    kept: list[dict[str, Any]] = []
    sensor_changes: list[dict[str, Any]] = []
    long_presses: list[dict[str, Any]] = []

    def _keep(command: dict[str, Any], kind: str, reasons: list[Mapping[str, Any]]) -> None:
        normalized = normalize_wifi_command(command)
        if normalized is None:  # pragma: no cover - slots come from range()
            return
        commands.append(normalized)
        kept.append({
            "command_id": normalized["slot"] + 1,
            "name": normalized["name"],
            "kind": kind,
            "reasons": [dict(reason) for reason in reasons],
        })

    for idx, slot in enumerate(raw_commands):
        command_id = idx + 1
        name = _legacy_name(slot, idx)
        unused = legacy_slot_is_unused(slot, idx, power_ids=power_ids)
        if unused and command_id not in refs:
            removed.append({"command_id": command_id, "name": name, "kind": "command"})
            continue
        _keep(
            {
                "slot": idx,
                "name": name,
                "action": slot.get("action"),
                "add_as_favorite": bool(slot.get("add_as_favorite")) and bool(slot.get("activities")),
                "activities": slot.get("activities"),
                "hard_button": slot.get("hard_button"),
                "button_leg": LEG_SHORT,
                "input_activity_id": slot.get("input_activity_id"),
            },
            "command",
            refs.get(command_id, []) if unused else [],
        )

    for idx, slot in enumerate(raw_commands):
        command_id = idx + 1 + slot_count
        label = legacy_twin_label(slot, idx)
        unused = legacy_twin_is_unused(slot)
        if unused and command_id not in refs:
            removed.append({"command_id": command_id, "name": label, "kind": "long_press"})
            continue
        on_long_press = not unused
        _keep(
            {
                "slot": idx + slot_count,
                "name": label,
                "action": slot.get("long_press_action"),
                "add_as_favorite": False,
                "activities": slot.get("activities") if on_long_press else [],
                "hard_button": slot.get("hard_button") if on_long_press else "",
                "button_leg": LEG_LONG if on_long_press else LEG_SHORT,
                "input_activity_id": "",
            },
            "long_press",
            refs.get(command_id, []) if unused else [],
        )
        new_name = commands[-1]["name"]
        sensor_changes.append({
            "command_id": command_id,
            "before_state": f"{device_name}/{_legacy_name(slot, idx)}/longpress",
            "after_state": f"{device_name}/{new_name}" + ("/longpress" if on_long_press else ""),
            "before_command": _legacy_name(slot, idx),
            "after_command": new_name,
            "before_press_type": LEG_LONG,
            "after_press_type": LEG_LONG if on_long_press else LEG_SHORT,
        })
        if on_long_press:
            long_presses.append({
                "command_id": command_id,
                "short_command_id": idx + 1,
                "hard_button": str(slot.get("hard_button") or ""),
                "activities": [str(a) for a in slot.get("activities") or []],
                "name": new_name,
            })

    commands.sort(key=lambda command: command["slot"])
    kept_ids = {command["slot"] + 1 for command in commands}
    order_ids = [int(cid) for cid in hub_order or [] if int(cid) in kept_ids]
    order = normalize_command_order([cid - 1 for cid in order_ids], commands)
    return UpgradePlan(
        device_key=str(record.get("device_key") or ""),
        device_name=device_name,
        deployed=deployed,
        transport=transport,
        source_fingerprint=legacy_fingerprint(record, kept),
        commands=commands,
        order=order,
        power_on_command_id=power_on if power_on in kept_ids else None,
        power_off_command_id=power_off if power_off in kept_ids else None,
        legacy_slot_count=slot_count,
        removed=removed,
        kept=sorted(kept, key=lambda entry: order.index(entry["command_id"] - 1)),
        sensor_changes=sensor_changes,
        long_presses=long_presses,
        repeats_become_hold=transport == "http",
        hub_labels={int(k): str(v) for k, v in hub_labels.items()} if hub_labels is not None else None,
    )


def name_long_presses(plan: UpgradePlan, names: Mapping[Any, Any] | None) -> UpgradePlan:
    """``plan`` with the user's names (``{command id: name}``) for the
    commands its long presses become. Other ids and empty names are left
    out; the hub's record takes the name in the upgrade's sync."""

    wanted: dict[int, str] = {}
    for key, value in (names or {}).items():
        command_id = normalize_command_id(int(key) if str(key).isdecimal() else None)
        name = normalize_command_name(value, fallback="")
        if command_id is not None and name:
            wanted[command_id] = name
    for entry in plan.long_presses:
        command_id = entry["command_id"]
        name = wanted.get(command_id)
        if name is None:
            continue
        entry["name"] = name
        for command in plan.commands:
            if command["slot"] + 1 == command_id:
                command["name"] = name
        for kept in plan.kept:
            if kept["command_id"] == command_id:
                kept["name"] = name
        for change in plan.sensor_changes:
            if change["command_id"] == command_id:
                change["after_command"] = name
                change["after_state"] = f"{plan.device_name}/{name}/longpress"
    return plan


def _event_is_placeholder(slot: Mapping[str, Any], idx: int) -> bool:
    return str(slot.get("name") or "").strip() in ("", f"Command {idx + 1}")


def plan_events_upgrade(
    record: Mapping[str, Any],
    *,
    transport: str,
    slot_count: int,
    slots: Sequence[Mapping[str, Any]] | None = None,
    hub_order: Sequence[int] | None = None,
    hub_labels: Mapping[int, str] | None = None,
) -> UpgradePlan:
    """Plan the upgrade of the Wifi Events record (plan 4.6): each event
    becomes a command at its slot; the placeholder records of unused slots
    and any long record of the two-record layout go from the hub, and the
    cap goes from ``slot_count`` (25) to 100. ``hub_labels`` are the records
    on the hub (a fresh read); without them the layout the record deploys
    is assumed."""

    if is_new_model(record):
        raise ValueError("already_upgraded")
    source = record.get("commands") if slots is None else slots
    raw = [slot for slot in source or [] if isinstance(slot, Mapping)][:slot_count]
    deployed = isinstance(record.get("deployed_device_id"), int)
    commands: list[dict[str, Any]] = []
    kept: list[dict[str, Any]] = []
    for idx, slot in enumerate(raw):
        if _event_is_placeholder(slot, idx):
            continue
        command = normalize_wifi_command({"slot": idx, "name": slot.get("name"), "action": slot.get("action")})
        if command is None:  # pragma: no cover - slots come from range()
            continue
        commands.append(command)
        kept.append({"command_id": idx + 1, "name": command["name"], "kind": "event", "reasons": []})
    kept_ids = {command["slot"] + 1 for command in commands}
    if hub_labels is not None:
        on_hub = {int(k): str(v) for k, v in hub_labels.items()}
    else:
        on_hub = {idx + 1: _legacy_name(slot, idx) for idx, slot in enumerate(raw)} if deployed else {}
    removed = [
        {
            "command_id": command_id,
            "name": label,
            "kind": "long_press" if command_id > slot_count else "placeholder",
        }
        for command_id, label in sorted(on_hub.items())
        if command_id not in kept_ids
    ]
    order_ids = [int(cid) for cid in hub_order or [] if int(cid) in kept_ids]
    order = normalize_command_order([cid - 1 for cid in order_ids], commands)
    return UpgradePlan(
        device_key=str(record.get("device_key") or ""),
        device_name=str(record.get("device_name") or "").strip(),
        deployed=deployed,
        transport=transport,
        source_fingerprint=legacy_fingerprint(record, kept),
        commands=commands,
        order=order,
        power_on_command_id=None,
        power_off_command_id=None,
        legacy_slot_count=slot_count,
        removed=removed,
        kept=kept,
        repeats_become_hold=transport == "http",
        hub_labels=on_hub if (hub_labels is not None or deployed) else None,
        kind="events",
    )


def apply_device_upgrade(
    record: Mapping[str, Any],
    plan: UpgradePlan,
    *,
    deployed_commands_hash: str | None = None,
) -> dict[str, Any]:
    """The upgraded record. The sync that follows (a new-model sync)
    deletes the records the plan removed: the record keeps the old layout
    as its deployed snapshot until then.

    The legacy 10-slot fields stay as they were. The legacy deployed
    snapshot and port are cleared so an older version reads the device as
    out of step and takes its replace path, which writes the old layout
    back (plan 4.2). ``deployed_commands_hash`` is the brand hash the sync
    wrote; None keeps the record's value.
    """

    if is_new_model(record):
        raise ValueError("already_upgraded")
    if legacy_fingerprint(record, plan.kept) != plan.source_fingerprint:
        raise ValueError("stale_plan")
    upgraded = deepcopy(dict(record))
    port = record.get("deployed_request_port")
    # The hub keeps the 10-slot layout until the upgrade's sync: the
    # deployed snapshot is the old layout (for the sync's ownership rule
    # and edit check), and every slot it holds stays blocked until the
    # sync has deleted the records the upgrade removed.
    count = plan.legacy_slot_count
    events = plan.kind == "events"
    legacy_deployed = [slot for slot in record.get("deployed_commands") or [] if isinstance(slot, Mapping)][:count]
    # The records on the hub: as read for the plan, else the layout the
    # recorded deploy wrote.
    if plan.deployed and plan.hub_labels:
        labels = dict(plan.hub_labels)
    elif plan.deployed and legacy_deployed:
        labels = legacy_record_labels(legacy_deployed, count)
    else:
        labels = {}
    if labels:
        deployed_slots = sorted(command_id - 1 for command_id in labels)
    else:
        deployed_slots = list(range(count if events else 2 * count)) if plan.deployed else []
    upgraded["model"] = WIFI_MODEL
    upgraded["wifi"] = normalize_wifi_model({
        "commands": plan.commands,
        "order": plan.order,
        "power_on_command_id": plan.power_on_command_id,
        "power_off_command_id": plan.power_off_command_id,
        # A Wifi Events long record was an alias of its event (slot i).
        "legacy_slot_count": 0 if events else count,
        "capacity": WIFI_EVENTS_CAPACITY if events else MAX_WIFI_COMMANDS,
        "deployed_slots": deployed_slots,
        "deployed_request_port": port if isinstance(port, int) else None,
        "deployed": (
            {"legacy_commands": legacy_deployed, "legacy_slot_count": count, "single_record": events}
            if labels
            else None
        ),
        "deployed_labels": {str(command_id): label for command_id, label in labels.items()},
    })
    upgraded["deployed_commands"] = []
    upgraded["deployed_request_port"] = None
    if deployed_commands_hash is not None:
        upgraded["deployed_commands_hash"] = str(deployed_commands_hash).strip()
    return upgraded


# ── presses (plan 4.4) ──────────────────────────────────────────────

PRESS_SHORT = "short"
PRESS_LONG = "long"
PRESS_HOLD = "hold"
#: While a button stays down the hub repeats its HTTP callback (bench_359,
#: 2026-12-28): X1S first repeat after 0.50 s then every 0.13-0.19 s; X1
#: 0.44 s then every 0.18-0.24 s; X2 0.24-0.41 s (no steady delay) then
#: every 0.22-0.38 s. Natural double taps arrived 0.24 s apart (0.30 s
#: once on the X2).
#: A second call this long after the first is the hub's first repeat ...
WIFI_HOLD_FIRST_REPEAT_S = (0.33, 0.7)
#: ... and calls this close together are the repeat pace.
WIFI_HOLD_REPEAT_S = 0.45


def command_by_slot(model: Mapping[str, Any], slot: int | None) -> dict[str, Any] | None:
    if slot is None:
        return None
    return next(
        (dict(command) for command in model.get("commands") or [] if int(command["slot"]) == int(slot)),
        None,
    )


def placement_press_type(command: Mapping[str, Any] | None) -> str:
    """The hub sends the same callback whichever leg of a button reached
    the record, so the press type comes from where the command is placed:
    a command on a button's long press reports ``long`` (Q4)."""

    if command and command.get("button_leg") == LEG_LONG and str(command.get("hard_button") or "").strip():
        return PRESS_LONG
    return PRESS_SHORT


def reported_press_types(command: Mapping[str, Any], *, repeats: bool) -> tuple[str, ...]:
    """The press types a command can report. ``repeats``: its device calls
    back over HTTP, where a held button repeats and reports ``hold``."""

    press_type = placement_press_type(command)
    if press_type == PRESS_SHORT and repeats:
        return (PRESS_SHORT, PRESS_HOLD)
    return (press_type,)


def legacy_known_presses(
    record: Mapping[str, Any], commands: Sequence[Any], *, events: bool
) -> list[tuple[str, tuple[str, ...]]]:
    """``(command, press types)`` for the set-up slots of a 10-slot (or
    legacy Wifi Events) record, from its deployed ``commands``: a press
    there reports the name of the last Sync, and repeats as ``short``."""

    power_ids = {
        cid
        for cid in (
            normalize_command_id(record.get("power_on_command_id")),
            normalize_command_id(record.get("power_off_command_id")),
        )
        if cid is not None
    }
    presses: list[tuple[str, tuple[str, ...]]] = []
    for idx, slot in enumerate(commands):
        if not isinstance(slot, Mapping):
            continue
        unused = (
            _event_is_placeholder(slot, idx)
            if events
            else legacy_slot_is_unused(slot, idx, power_ids=power_ids)
        )
        name = str(slot.get("name") or "")
        if unused or not name.strip():
            continue
        has_long = not events and not legacy_twin_is_unused(slot)
        presses.append((name, (PRESS_SHORT, PRESS_LONG) if has_long else (PRESS_SHORT,)))
    return presses


def slot_for_http_press(model: Mapping[str, Any], command_index: int, path_press_type: str) -> int | None:
    """The slot an HTTP callback ``/<index>/<short|long>`` targets. New
    records call back ``/<slot>/short``; a migrated long press keeps its
    old ``/<i>/long`` callback, which maps to slot i + the legacy slot
    count."""

    if command_index < 0:
        return None
    if path_press_type == PRESS_LONG:
        legacy = model.get("legacy_slot_count")
        if not isinstance(legacy, int):
            return None
        command_index += legacy
    return command_index if command_index < WIFI_SLOT_LIMIT else None


def slot_for_mqtt_key(key_id: int) -> int | None:
    """The X2 publishes the record id it ran; record id = slot + 1."""

    slot = int(key_id) - 1
    return slot if 0 <= slot < WIFI_SLOT_LIMIT else None


class HoldTracker:
    """Spots a held button in HTTP arrivals by the hub's repeat pattern
    (Q7, Q8).

    The first arrival is a press. The second is a hold when it lands where
    the hub's first repeat lands (``first_repeat`` after the first); a
    quicker one reads as another press, so a double tap reads as two
    presses. A third call in a quick run (each within ``repeat`` of the
    previous) is a hold: the X2 sometimes repeats with no delay, so its
    hold reads press, press, hold, ... (a fast triple tap reads the same).
    Once a hold runs, calls at the repeat pace keep it going. A call that
    falls between the pace and the end of the first repeat window during a
    hold reads as a press (it may be a new press), and the next call
    resumes the hold if it comes at the repeat pace or where a first
    repeat would land: one late repeat, for example while Home Assistant
    is busy, then costs one call and not the rest of the hold.
    """

    _PRESS = "press"
    _QUICK = "quick"
    _HOLD = "hold"
    _RESUME = "resume"

    def __init__(
        self,
        first_repeat: tuple[float, float] = WIFI_HOLD_FIRST_REPEAT_S,
        repeat: float = WIFI_HOLD_REPEAT_S,
    ) -> None:
        self._first_lo, self._first_hi = (float(first_repeat[0]), float(first_repeat[1]))
        self._repeat = float(repeat)
        self._state: dict[Any, tuple[float, str]] = {}

    def observe(self, key: Any, now: float) -> bool:
        """Record an arrival; True when it is part of a held button."""

        hold = False
        phase = self._PRESS
        previous = self._state.get(key)
        if previous is not None:
            last, previous_phase = previous
            gap = now - last
            at_pace = 0 <= gap <= self._repeat
            first_repeat = self._first_lo <= gap <= self._first_hi
            if previous_phase == self._HOLD:
                if at_pace:
                    hold, phase = True, self._HOLD
                elif first_repeat:
                    phase = self._RESUME
            elif previous_phase in (self._RESUME, self._QUICK):
                if at_pace or first_repeat:
                    hold, phase = True, self._HOLD
            elif first_repeat:
                hold, phase = True, self._HOLD
            elif at_pace:
                phase = self._QUICK
        self._state[key] = (now, phase)
        if len(self._state) > 256:
            self._state = {k: v for k, v in self._state.items() if now - v[0] <= self._first_hi}
        return hold
