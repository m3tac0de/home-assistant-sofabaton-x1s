from __future__ import annotations

import hashlib
import json
import logging
import re
import secrets
from copy import deepcopy
from datetime import datetime, timezone
from typing import Any, Iterable, Mapping, Sequence

from homeassistant.core import HomeAssistant
from homeassistant.helpers.dispatcher import async_dispatcher_send
from homeassistant.helpers.storage import Store

from . import wifi_model
from .const import DEFAULT_ROKU_LISTEN_PORT, DOMAIN, SIGNAL_PANEL_STORE
from .shared_stores import async_shared_store

_LOGGER = logging.getLogger(__name__)

COMMAND_CONFIG_STORE_VERSION = 1
# 4: a device record can carry the new Wifi Commands model ("model": 2 and
# "wifi", see wifi_model.py); older versions read such a record's legacy
# fields and drop the rest on their next save.
COMMAND_CONFIG_STORE_MINOR_VERSION = 4
# Top-level store flag: the one-time requested_transport alignment ran.
_TRANSPORTS_ALIGNED_KEY = "requested_transport_aligned"
COMMAND_HASH_VERSION = "v5"
COMMAND_BRAND_PREFIX = "m3"
LEGACY_COMMAND_BRAND_PREFIX = "m3tac0de"
COMMAND_SLOT_COUNT = 10
POWER_COMMAND_MIN = 1
POWER_COMMAND_MAX = 10
MAX_WIFI_DEVICES = 5
DEFAULT_WIFI_DEVICE_KEY = "default"
DEFAULT_WIFI_DEVICE_NAME = "Home Assistant"

# The hidden, system-owned "Wifi Events" device (docs/internal/
# wifi-events-plan.md). A regular store record under a reserved key —
# user keys come from secrets.token_hex(4) (pure hex) and "haevents"
# contains non-hex letters, so collision is impossible. The record is
# exempt from MAX_WIFI_DEVICES and hidden only at the WS/frontend
# presentation layer — NEVER filter it in async_list_hub_devices (the
# listener guard, deploy reconciliation, and diagnostics iterate that).
WIFI_EVENTS_DEVICE_KEY = "haevents"
WIFI_EVENTS_DEVICE_NAME = "Wifi Events"
# 25 events -> 50 hub records (25 short + 25 long; deploys always write
# every slot). The 100-record hub ceiling was live-validated on X1 + X1S
# 2026-07-22 (bench_140, plan §11 W0.4); 50 sits well inside it. Frozen at
# record creation: the long-record id law (long = short + slot_count) bakes
# this into deployed ids, so records created before this change keep their
# original count until recreated.
WIFI_EVENTS_SLOT_COUNT = 25
# Defensive clamp for persisted per-record slot counts.
_MAX_RECORD_SLOT_COUNT = 100

DEFAULT_COMMAND_ACTION = {"action": "perform-action"}

# Hub-level event hooks. These live only in the HA-side config store and are
# never synced to the hub:
#   power_off      - the hub switched from an activity into POWERED OFF
#   redundant_off  - OFF was pressed while the hub was already POWERED OFF
#   activity_start - the hub switched into an activity
#   activity_stop  - an activity stopped (switch to another activity or OFF)
HUB_EVENT_ACTION_KEYS = ("power_off", "redundant_off", "activity_start", "activity_stop")

# Per-activity event hooks (also HA-side only). Keyed by the hub activity id;
# no matching beyond the id is attempted — if the hub reuses an id for a new
# activity the hook simply applies to the new activity, and ids that leave
# the hub's catalog are pruned so the store stays clean over time.
ACTIVITY_EVENT_PHASES = ("start", "stop")
# The X2's Matter buttons (matter-events-plan D3): button 1-8, keyed by the
# button number and the press type Home Assistant's Matter event entity
# reports, never by entity id, so a re-pair keeps the setup.
MATTER_BUTTON_NUMBERS = tuple(range(1, 9))
MATTER_EVENT_TYPES = ("multi_press_1", "multi_press_2", "long_press", "long_release")

_SPACE_RE = re.compile(r"\s+")


def _default_slot(idx: int) -> dict[str, Any]:
    return {
        "name": f"Command {idx + 1}",
        "add_as_favorite": True,
        "hard_button": "",
        "long_press_enabled": False,
        "input_activity_id": "",
        "activities": [],
        "action": deepcopy(DEFAULT_COMMAND_ACTION),
        "long_press_action": deepcopy(DEFAULT_COMMAND_ACTION),
    }


def default_commands(slot_count: int = COMMAND_SLOT_COUNT) -> list[dict[str, Any]]:
    return [_default_slot(idx) for idx in range(int(slot_count))]


def normalize_power_command_id(value: Any, *, max_command_id: int = POWER_COMMAND_MAX) -> int | None:
    try:
        command_id = int(value)
    except (TypeError, ValueError):
        return None

    if command_id < POWER_COMMAND_MIN or command_id > int(max_command_id):
        return None

    return command_id


def normalize_command_id_list(
    values: Any,
    *,
    max_command_id: int = POWER_COMMAND_MAX,
) -> list[int] | None:
    if values is None:
        return None

    if not isinstance(values, list):
        return None

    normalized: list[int] = []
    for value in values:
        command_id = normalize_power_command_id(value, max_command_id=max_command_id)
        if command_id is None:
            return None
        normalized.append(command_id)

    return normalized


def _normalize_slot(
    slot: Any,
    idx: int,
    *,
    single_record: bool = False,
) -> dict[str, Any]:
    if not isinstance(slot, dict):
        return _default_slot(idx)

    add_as_favorite = bool(slot.get("add_as_favorite", False))
    hard_button = str(slot.get("hard_button", ""))
    # The activities list only carries meaning for favorites and hard-button
    # bindings. The command editor auto-selects a default activity and hides
    # (without clearing) the selection when both toggles are off, so orphaned
    # entries would otherwise silently pull the wifi device into activities
    # the user never sees referenced (issue #258).
    activities_active = add_as_favorite or bool(hard_button.strip())
    return {
        "name": str(slot.get("name", f"Command {idx + 1}")),
        "add_as_favorite": add_as_favorite,
        "hard_button": hard_button,
        # A Wifi Event is one record with one action
        # (docs/internal/wifi-events-single-record-plan.md): long press is a
        # property of the button binding, never of the event, so the
        # events record carries no long-press state. User wifi devices
        # keep the hard-button coupling.
        "long_press_enabled": bool(slot.get("long_press_enabled", False))
        and not single_record
        and bool(hard_button.strip()),
        "input_activity_id": str(slot.get("input_activity_id", "")),
        "activities": [
            str(activity)
            for activity in slot.get("activities", [])
            if str(activity) != ""
        ]
        if activities_active and isinstance(slot.get("activities"), list)
        else [],
        "action": _normalize_action(slot.get("action")),
        # Discarded for the events record: an action configured before the
        # single-record model has no home (plan §1.3).
        "long_press_action": _normalize_action(
            None if single_record else slot.get("long_press_action")
        ),
    }


def _normalize_activity_labels(value: Any) -> dict[str, str]:
    """Normalize the id->name snapshot taken when activities were selected.

    Keys are activity ids as strings (matching the id strings stored in the
    command slots); values are the activity names the user saw at
    configuration time. Used at deploy time to detect hub-side id reuse.
    """

    if not isinstance(value, dict):
        return {}
    labels: dict[str, str] = {}
    for key, name in value.items():
        key_text = str(key).strip()
        name_text = str(name).strip()
        if key_text and name_text:
            labels[key_text] = name_text
    return labels


def _normalize_action(action: Any) -> dict[str, Any]:
    if isinstance(action, list):
        first = next((item for item in action if isinstance(item, dict)), None)
        normalized = first or DEFAULT_COMMAND_ACTION
        if isinstance(normalized, dict) and normalized.get("action"):
            return dict(normalized)
        if isinstance(normalized, dict):
            return {**normalized, **DEFAULT_COMMAND_ACTION}
        return dict(DEFAULT_COMMAND_ACTION)

    if isinstance(action, dict):
        return dict(action) if action.get("action") else {**action, **DEFAULT_COMMAND_ACTION}

    return dict(DEFAULT_COMMAND_ACTION)


def normalize_hub_event_actions(raw: Any) -> dict[str, dict[str, Any]]:
    """Normalize the hub-level event-action mapping.

    Always returns every key in :data:`HUB_EVENT_ACTION_KEYS`; unset hooks
    carry the default (no-op) action payload.
    """

    source = raw if isinstance(raw, dict) else {}
    return {
        key: _normalize_action(source.get(key))
        for key in HUB_EVENT_ACTION_KEYS
    }


def normalize_activity_event_actions(raw: Any) -> dict[str, dict[str, dict[str, Any]]]:
    """Normalize the per-activity event-action mapping.

    Keys are hub activity ids as strings; values carry one action per phase
    in :data:`ACTIVITY_EVENT_PHASES`. Entries whose phases are all the
    default (no-op) action are dropped entirely so unset activities never
    accumulate in the store.
    """

    source = raw if isinstance(raw, dict) else {}
    normalized: dict[str, dict[str, dict[str, Any]]] = {}
    for key, value in source.items():
        try:
            activity_id = int(str(key).strip())
        except (TypeError, ValueError):
            continue
        if activity_id < 0:
            continue
        phases = value if isinstance(value, dict) else {}
        entry = {
            phase: _normalize_action(phases.get(phase))
            for phase in ACTIVITY_EVENT_PHASES
        }
        if all(entry[phase] == DEFAULT_COMMAND_ACTION for phase in ACTIVITY_EVENT_PHASES):
            continue
        normalized[str(activity_id)] = entry
    return normalized


def normalize_matter_event_actions(raw: Any) -> dict[str, dict[str, dict[str, Any]]]:
    """Normalize the Matter button actions: ``{"<button>": {"<event type>":
    action}}`` for buttons 1-8 and the Generic Switch press types. Unset
    press types and buttons with nothing set are dropped, like the
    per-activity actions."""

    source = raw if isinstance(raw, dict) else {}
    normalized: dict[str, dict[str, dict[str, Any]]] = {}
    for key, value in source.items():
        try:
            button = int(str(key).strip())
        except (TypeError, ValueError):
            continue
        if button not in MATTER_BUTTON_NUMBERS:
            continue
        presses = value if isinstance(value, dict) else {}
        entry = {}
        for event_type in MATTER_EVENT_TYPES:
            action = _normalize_action(presses.get(event_type))
            if action != DEFAULT_COMMAND_ACTION:
                entry[event_type] = action
        if entry:
            normalized[str(button)] = entry
    return normalized


def normalize_commands(
    raw: Any,
    *,
    slot_count: int = COMMAND_SLOT_COUNT,
    single_record: bool = False,
) -> list[dict[str, Any]]:
    slots = default_commands(slot_count)
    if not isinstance(raw, list):
        return slots

    for idx, item in enumerate(raw[: int(slot_count)]):
        slots[idx] = _normalize_slot(item, idx, single_record=single_record)

    return slots


def count_configured_command_slots(
    commands: Any,
    *,
    slot_count: int = COMMAND_SLOT_COUNT,
    single_record: bool = False,
) -> int:
    normalized = normalize_commands(
        commands, slot_count=slot_count, single_record=single_record
    )
    defaults = default_commands(slot_count)
    configured = 0
    for idx, slot in enumerate(normalized):
        if _normalize_slot(slot, idx) != _normalize_slot(defaults[idx], idx):
            configured += 1
    return configured


#: Wifi-device transport values; see docs/protocol/wifi-commands.md.
WIFI_TRANSPORT_HTTP = "http"
WIFI_TRANSPORT_MQTT = "mqtt"
#: A deployed value only: the X2 "Direct" mode of the 0.7.2 test releases
#: (URL records calling a Home Assistant webhook), since removed. Such a
#: device receives nothing any more; it reads as a pending transport
#: switch, so its next Sync replaces it over the listener.
WIFI_TRANSPORT_LEGACY_WEBHOOK = "webhook"


def normalize_wifi_transport(value: Any) -> str:
    """Normalize a stored transport value; anything unrecognized is HTTP.

    Absent ⇒ ``"http"`` is the compatibility rule: every record that
    predates the MQTT transport work deployed over HTTP.
    """

    return (
        WIFI_TRANSPORT_MQTT
        if str(value or "").strip().lower() == WIFI_TRANSPORT_MQTT
        else WIFI_TRANSPORT_HTTP
    )


def normalize_deployed_transport(value: Any) -> str:
    """Normalize a deployed transport value, keeping the legacy webhook one
    (:data:`WIFI_TRANSPORT_LEGACY_WEBHOOK`) so that device asks for a Sync."""

    if str(value or "").strip().lower() == WIFI_TRANSPORT_LEGACY_WEBHOOK:
        return WIFI_TRANSPORT_LEGACY_WEBHOOK
    return normalize_wifi_transport(value)


def record_hash_listen_port(record: dict[str, Any], roku_listen_port: int) -> int:
    """The listener port a record's commands hash must be computed with.

    MQTT records carry no listener port, so their hash must not move
    with it: hash with a constant 0 whenever the record's effective
    transport is MQTT (deployed wins; the create-flow request decides
    for undeployed records). All-HTTP stores hash byte-identically to
    pre-MQTT builds. Every hash computation for a store record MUST go
    through this helper or listing and deployed hashes drift apart.
    """

    effective_transport = normalize_wifi_transport(
        record.get("deployed_transport") or record.get("requested_transport")
    )
    return 0 if effective_transport == WIFI_TRANSPORT_MQTT else int(roku_listen_port)


def map_wifi_mqtt_key(key_id: Any, slot_count: int) -> tuple[int, str] | None:
    """Map a published ``key_id`` to ``(command_index, press_type)``.

    The hub publishes the command id of the record it executed; our
    record layout places shorts at
    ``1..N`` and long variants at ``N+1..2N`` (N = ``slot_count``), so
    the mapping is our own layout read back. Out-of-range ids return
    ``None`` — callers log and drop.
    """

    try:
        key = int(key_id)
    except (TypeError, ValueError):
        return None
    count = int(slot_count)
    if count <= 0:
        return None
    if 1 <= key <= count:
        return key - 1, "short"
    if count < key <= 2 * count:
        return key - count - 1, "long"
    return None


def wifi_device_requires_listener(config_payload: dict[str, Any]) -> bool:
    """Return True when this wifi-device record still expects HTTP callbacks.

    A record deployed over MQTT never needs the HTTP listener — its
    presses arrive on the broker subscription instead. This predicate is
    the ONLY place that filtering may happen: never filter MQTT records out of
    :meth:`CommandConfigStore.async_list_hub_devices`.
    """

    deployed_device_id = config_payload.get("deployed_device_id")
    deployed_commands_hash = str(config_payload.get("deployed_commands_hash") or "").strip()
    if not (isinstance(deployed_device_id, int) or bool(deployed_commands_hash)):
        return False
    return normalize_wifi_transport(config_payload.get("deployed_transport")) != WIFI_TRANSPORT_MQTT


def wifi_transport_switch_pending(
    config_payload: dict[str, Any], *, mqtt_available: bool
) -> bool:
    """True when a deployed record's desired transport differs from the one
    on the hub and the desired one can be deployed right now.

    A wish for MQTT on a hub where MQTT is unavailable (integration
    unloaded, not an X2) is NOT pending: the record keeps working over
    HTTP, the deploy keeps writing HTTP, and the wish resumes when MQTT
    is available again (docs/internal/wifi-events-transport-plan.md §2).
    Undeployed records never switch; their first deploy simply honours
    ``requested_transport``.
    """

    deployed_device_id = config_payload.get("deployed_device_id")
    deployed_commands_hash = str(config_payload.get("deployed_commands_hash") or "").strip()
    if not (isinstance(deployed_device_id, int) or bool(deployed_commands_hash)):
        return False
    deployed = normalize_deployed_transport(config_payload.get("deployed_transport"))
    requested = normalize_wifi_transport(config_payload.get("requested_transport"))
    if requested == deployed:
        return False
    if requested == WIFI_TRANSPORT_MQTT and not mqtt_available:
        return False
    return True


def _hash_payload(commands: list[dict[str, Any]]) -> list[dict[str, Any]]:
    payload: list[dict[str, Any]] = []
    for slot in commands:
        payload.append(
            {
                "name": str(slot.get("name", "")).strip(),
                "is_favorite": bool(slot.get("add_as_favorite", False)),
                "mapped_key": str(slot.get("hard_button", "")).strip(),
                "long_press_enabled": bool(slot.get("long_press_enabled", False))
                and bool(str(slot.get("hard_button", "")).strip()),
                "input_activity_id": str(slot.get("input_activity_id", "")).strip(),
                "activities": sorted(
                    [str(activity).strip() for activity in slot.get("activities", []) if str(activity).strip()],
                ),
            }
        )

    payload.sort(
        key=lambda row: (
            row["name"].lower(),
            row["mapped_key"],
            "1" if row["long_press_enabled"] else "0",
            "1" if row["is_favorite"] else "0",
            row["input_activity_id"],
            ",".join(row["activities"]),
        )
    )
    return payload


def compute_commands_hash(
    commands: list[dict[str, Any]],
    *,
    device_name: str = DEFAULT_WIFI_DEVICE_NAME,
    roku_listen_port: int = DEFAULT_ROKU_LISTEN_PORT,
    power_on_command_id: int | None = None,
    power_off_command_id: int | None = None,
    slot_count: int = COMMAND_SLOT_COUNT,
    single_record: bool = False,
) -> str:
    payload: dict[str, Any] = {
        # Salting with the hash version lets a deploy-behavior change (not
        # just a config change) flag existing deploys out of step once —
        # v5: derived device-page key bindings ride the deploy.
        "hash_version": COMMAND_HASH_VERSION,
        # slot_count deliberately hashes only through the commands list
        # length: at the default 10 the digest is byte-identical to
        # pre-slot_count builds, so existing deploys stay in step.
        "commands": _hash_payload(normalize_commands(commands, slot_count=slot_count)),
        "device_name": str(device_name or DEFAULT_WIFI_DEVICE_NAME).strip(),
        "roku_listen_port": int(roku_listen_port),
        "power_on_command_id": normalize_power_command_id(power_on_command_id),
        "power_off_command_id": normalize_power_command_id(power_off_command_id),
    }
    if single_record:
        # The Wifi Events record's hub layout (one record per event, no
        # long records; wifi-events-single-record-plan §3.1). Every hash
        # deployed before that layout lacks the token, so those deploys
        # read out of step once; user wifi devices hash as before.
        payload["layout"] = "records=1"
    digest = hashlib.sha256(
        json.dumps(payload, sort_keys=True, separators=(",", ":")).encode("utf-8")
    ).hexdigest()
    return digest[:15]


def normalize_command_name(value: Any) -> str:
    text = str(value or "")
    text = text.replace("_", " ")
    text = _SPACE_RE.sub(" ", text).strip()
    return text.casefold()


def _normalize_device_key(value: Any) -> str:
    text = str(value or "").strip().lower()
    return "".join(ch for ch in text if ch.isalnum())[:24]


def is_wifi_events_device_key(value: Any) -> bool:
    """True when *value* names the reserved Wifi Events record."""

    return _normalize_device_key(value) == WIFI_EVENTS_DEVICE_KEY


def _record_slot_count(device_key: Any, raw: Any = None) -> int:
    """Resolve a record's slot count: the persisted value, else the
    per-key default (events record 25, user devices 10)."""

    fallback = (
        WIFI_EVENTS_SLOT_COUNT
        if is_wifi_events_device_key(device_key)
        else COMMAND_SLOT_COUNT
    )
    try:
        value = int(raw)
    except (TypeError, ValueError):
        return fallback
    if value < 1 or value > _MAX_RECORD_SLOT_COUNT:
        return fallback
    return value


def _default_device_payload(
    *,
    device_key: str = DEFAULT_WIFI_DEVICE_KEY,
    device_name: str = DEFAULT_WIFI_DEVICE_NAME,
    slot_count: int | None = None,
) -> dict[str, Any]:
    normalized_key = _normalize_device_key(device_key) or DEFAULT_WIFI_DEVICE_KEY
    resolved_slot_count = _record_slot_count(normalized_key, slot_count)
    return {
        "device_key": normalized_key,
        "device_name": str(device_name or DEFAULT_WIFI_DEVICE_NAME).strip() or DEFAULT_WIFI_DEVICE_NAME,
        # Frozen at record creation: the long-record id law
        # (long = short + slot_count) bakes this into deployed ids.
        "slot_count": resolved_slot_count,
        "commands": default_commands(resolved_slot_count),
        "power_on_command_id": None,
        "power_off_command_id": None,
        "activity_labels": {},
        "deployed_commands": [],
        "deployed_device_id": None,
        "deployed_commands_hash": "",
        # The listener port the deployed callbacks were built with. The port
        # is baked into the hub-side records at deploy time, so the in-place
        # re-sync path may only run while it is unchanged; None (pre-upgrade
        # deploys) forces one replace-path sync that backfills it.
        "deployed_request_port": None,
        # The DESIRED transport: the create-flow choice at first, writable
        # afterwards (docs/internal/wifi-events-transport-plan.md §2). When
        # it differs from ``deployed_transport`` on a deployed record the
        # next sync is a transport switch (replace path with the activity
        # references moved). Neither transport field enters the commands
        # hash: the switch is detected by comparing the two fields.
        "requested_transport": WIFI_TRANSPORT_HTTP,
        # What the deploy actually wrote; None until first deploy (absent
        # and legacy records both read back as HTTP via
        # normalize_wifi_transport). Never rewritten by an in-place sync.
        "deployed_transport": None,
        # The last delivery check: did a press from the hub reach Home
        # Assistant? Written by the deploy's test press and by "Test
        # again"; a real press that arrives marks it delivered. None
        # until first checked.
        "delivery": None,
    }


def _normalize_device_payload(
    device: Any,
    *,
    fallback_key: str,
    fallback_name: str = DEFAULT_WIFI_DEVICE_NAME,
) -> dict[str, Any]:
    if not isinstance(device, dict):
        return _default_device_payload(device_key=fallback_key, device_name=fallback_name)

    payload = _default_device_payload(
        device_key=_normalize_device_key(device.get("device_key")) or fallback_key,
        device_name=str(device.get("device_name") or fallback_name).strip() or fallback_name,
        slot_count=device.get("slot_count"),
    )
    payload["commands"] = normalize_commands(
        device.get("commands"),
        slot_count=payload["slot_count"],
        single_record=is_wifi_events_device_key(payload["device_key"]),
    )
    payload["power_on_command_id"] = normalize_power_command_id(device.get("power_on_command_id"))
    payload["power_off_command_id"] = normalize_power_command_id(device.get("power_off_command_id"))
    payload["activity_labels"] = _normalize_activity_labels(device.get("activity_labels"))
    deployed = device.get("deployed_commands")
    payload["deployed_commands"] = deployed if isinstance(deployed, list) else []
    deployed_device_id = device.get("deployed_device_id")
    payload["deployed_device_id"] = int(deployed_device_id) if isinstance(deployed_device_id, int) else None
    payload["deployed_commands_hash"] = str(device.get("deployed_commands_hash") or "").strip()
    deployed_request_port = device.get("deployed_request_port")
    payload["deployed_request_port"] = (
        int(deployed_request_port) if isinstance(deployed_request_port, int) else None
    )
    payload["requested_transport"] = normalize_wifi_transport(device.get("requested_transport"))
    deployed_transport = device.get("deployed_transport")
    payload["deployed_transport"] = (
        normalize_deployed_transport(deployed_transport) if deployed_transport is not None else None
    )
    delivery = device.get("delivery")
    payload["delivery"] = dict(delivery) if isinstance(delivery, dict) else None
    # The new Wifi Commands model (wifi_model.py). The legacy fields above
    # stay as the upgrade found them (the Wifi Events record included,
    # after its own upgrade: plan 4.6).
    if wifi_model.is_new_model(device):
        payload["model"] = wifi_model.WIFI_MODEL
        payload["wifi"] = wifi_model.normalize_wifi_model(device.get("wifi"))
    return payload


def _events_model_after(
    record: Mapping[str, Any], renames: Mapping[int, str], removed_ids: Sequence[int]
) -> dict[str, Any]:
    """The Wifi Events model with a device-editor sync's renames and record
    deletes applied (short ids: record id = slot + 1)."""

    model = wifi_model.normalize_wifi_model(record.get("wifi"))
    removed = {cid - 1 for cid in (wifi_model.normalize_command_id(v) for v in removed_ids) if cid is not None}
    for raw_id, raw_name in renames.items():
        name = str(raw_name or "").strip()
        command_id = wifi_model.normalize_command_id(raw_id)
        if not name or command_id is None:
            continue
        for command in model["commands"]:
            if int(command["slot"]) == command_id - 1:
                command["name"] = name
    model["commands"] = [c for c in model["commands"] if int(c["slot"]) not in removed]
    model["order"] = [slot for slot in model["order"] if slot not in removed]
    return wifi_model.normalize_wifi_model(model)


class CommandConfigStore:
    def __init__(self, hass: HomeAssistant) -> None:
        self._store: Store[dict[str, Any]] = Store(
            hass,
            COMMAND_CONFIG_STORE_VERSION,
            f"{DOMAIN}.command_config",
            minor_version=COMMAND_CONFIG_STORE_MINOR_VERSION,
        )
        # A fresh store starts aligned: every requested_transport it will
        # ever hold is a real wish (see _normalize_requested_transports).
        self._data: dict[str, Any] = {"hubs": {}, _TRANSPORTS_ALIGNED_KEY: True}
        self._hass = hass
        #: Moves on every save. Open control panels reload their Wifi
        #: Commands / Wifi Events views when it moves (hub_state/subscribe),
        #: so a change saved in one tab shows in every other.
        self.revision = 0

    async def _save(self) -> None:
        self.revision += 1
        await self._store.async_save(self._data)
        async_dispatcher_send(self._hass, SIGNAL_PANEL_STORE)

    async def async_load(self) -> None:
        loaded = await self._store.async_load()
        if isinstance(loaded, dict) and isinstance(loaded.get("hubs"), dict):
            self._data = loaded
            if not loaded.get(_TRANSPORTS_ALIGNED_KEY):
                self._normalize_requested_transports()
                self._data[_TRANSPORTS_ALIGNED_KEY] = True
                await self._save()

    def _normalize_requested_transports(self) -> bool:
        """One-time alignment of ``requested_transport`` with the deployed one.

        Runs once per store, the first load after the upgrade, and records
        that in ``_TRANSPORTS_ALIGNED_KEY``. Running it again would cancel
        every pending switch the user asked for since (a restart between
        the pick and the Sync).

        Before requested_transport became the desired state
        (wifi-events-transport-plan §2) nothing read it after the first
        deploy, so a deployed record whose two fields disagree is noise
        from the create flow (the field defaults to HTTP), never a user's
        wish. Aligning them here means that from now on "requested differs
        from deployed" has exactly one meaning: the user asked for a
        switch. Returns True when anything changed.
        """

        changed = False
        hubs = self._data.get("hubs")
        if not isinstance(hubs, dict):
            return False
        for entry_id, hub in hubs.items():
            devices = hub.get("devices") if isinstance(hub, dict) else None
            if not isinstance(devices, list):
                continue
            for device in devices:
                if not isinstance(device, dict):
                    continue
                deployed_raw = device.get("deployed_transport")
                if deployed_raw is None:
                    continue
                deployed = normalize_wifi_transport(deployed_raw)
                if normalize_wifi_transport(device.get("requested_transport")) == deployed:
                    continue
                _LOGGER.debug(
                    "[%s] aligning requested_transport of %s with deployed %s",
                    entry_id,
                    device.get("device_key"),
                    deployed,
                )
                device["requested_transport"] = deployed
                changed = True
        return changed

    def _hub_record(self, entry_id: str) -> dict[str, Any]:
        hubs = self._data.setdefault("hubs", {})
        hub = hubs.setdefault(entry_id, {})
        if not isinstance(hub, dict):
            hub = {}
            hubs[entry_id] = hub
        return hub

    @staticmethod
    def _normalized_device_records(devices_raw: list[Any]) -> list[dict[str, Any]]:
        """The stored records, normalised into new dicts."""

        normalized: list[dict[str, Any]] = []
        seen_keys: set[str] = set()
        for idx, device in enumerate(devices_raw):
            fallback_key = f"device{idx + 1}"
            payload = _normalize_device_payload(device, fallback_key=fallback_key)
            if payload["device_key"] in seen_keys:
                payload["device_key"] = f"{payload['device_key']}{idx + 1}"
            seen_keys.add(payload["device_key"])
            normalized.append(payload)
        # The user-device cap must never drop the reserved Wifi Events
        # record (it is cap-exempt); trim user devices only.
        kept: list[dict[str, Any]] = []
        user_count = 0
        for payload in normalized:
            if is_wifi_events_device_key(payload["device_key"]):
                kept.append(payload)
                continue
            if user_count < MAX_WIFI_DEVICES:
                kept.append(payload)
                user_count += 1
        return kept

    def _hub_device_records(self, entry_id: str) -> list[dict[str, Any]]:
        hub = self._hub_record(entry_id)
        devices_raw = hub.get("devices")
        if isinstance(devices_raw, list):
            hub["devices"] = self._normalized_device_records(devices_raw)
            return hub["devices"]

        if any(key in hub for key in ("commands", "power_on_command_id", "power_off_command_id", "deployed_wifi_commands")):
            migrated = _default_device_payload()
            migrated["commands"] = normalize_commands(hub.get("commands"))
            migrated["power_on_command_id"] = normalize_power_command_id(hub.get("power_on_command_id"))
            migrated["power_off_command_id"] = normalize_power_command_id(hub.get("power_off_command_id"))
            deployed = hub.get("deployed_wifi_commands")
            migrated["deployed_commands"] = deployed if isinstance(deployed, list) else []
            hub["devices"] = [migrated]
            return hub["devices"]

        hub["devices"] = []
        return hub["devices"]

    def _find_hub_device_record(
        self,
        entry_id: str,
        device_key: str | None,
    ) -> dict[str, Any]:
        devices = self._hub_device_records(entry_id)
        normalized_key = _normalize_device_key(device_key) if device_key is not None else ""
        if normalized_key:
            for device in devices:
                if device["device_key"] == normalized_key:
                    return device
            # Auto-create the legacy default record when no USER device
            # exists yet — the reserved Wifi Events record doesn't count
            # (it can legitimately be the only record in the store).
            if normalized_key == DEFAULT_WIFI_DEVICE_KEY and not any(
                not is_wifi_events_device_key(device["device_key"]) for device in devices
            ):
                default_device = _default_device_payload()
                devices.append(default_device)
                return default_device
            raise KeyError(normalized_key)
        # No-key fallback (legacy sync_command_config service and friends):
        # never silently pick the reserved Wifi Events record.
        for device in devices:
            if not is_wifi_events_device_key(device["device_key"]):
                return device
        default_device = _default_device_payload()
        devices.append(default_device)
        return default_device

    def _payload_for_device(
        self,
        device: dict[str, Any],
        *,
        roku_listen_port: int,
    ) -> dict[str, Any]:
        device_key = str(device.get("device_key") or DEFAULT_WIFI_DEVICE_KEY)
        slot_count = _record_slot_count(device_key, device.get("slot_count"))
        single_record = is_wifi_events_device_key(device_key)
        commands = normalize_commands(
            device.get("commands"),
            slot_count=slot_count,
            single_record=single_record,
        )
        power_on_command_id = normalize_power_command_id(device.get("power_on_command_id"))
        power_off_command_id = normalize_power_command_id(device.get("power_off_command_id"))
        device_name = str(device.get("device_name") or DEFAULT_WIFI_DEVICE_NAME).strip() or DEFAULT_WIFI_DEVICE_NAME
        hash_listen_port = record_hash_listen_port(device, roku_listen_port)
        new_model = wifi_model.is_new_model(device)
        model_fields: dict[str, Any] = {
            "model": wifi_model.WIFI_MODEL if new_model else wifi_model.WIFI_MODEL_LEGACY,
            # A user device still on the 10-slot layout can be upgraded, one
            # device at a time, by the user (redesign plan D3).
            "upgrade_available": not new_model and not single_record,
        }
        if new_model:
            model = wifi_model.normalize_wifi_model(device.get("wifi"))
            model_fields["wifi"] = deepcopy(model)
            model_fields["wifi_commands"] = deepcopy(wifi_model.ordered_commands(model))
        payload = self._legacy_payload_for_device(
            device,
            device_key=device_key,
            device_name=device_name,
            slot_count=slot_count,
            single_record=single_record,
            commands=commands,
            power_on_command_id=power_on_command_id,
            power_off_command_id=power_off_command_id,
            hash_listen_port=hash_listen_port,
        )
        payload.update(model_fields)
        if not new_model and not single_record:
            # What the upgrade would do, from the store alone (no hub read):
            # the read-only page of a 10-slot device shows its commands as
            # they will be. The dialog asks for a fresh preview (R4b).
            try:
                local = wifi_model.plan_device_upgrade(
                    device,
                    transport=normalize_wifi_transport(
                        device.get("deployed_transport") or device.get("requested_transport")
                    ),
                )
                payload["upgrade_preview"] = local.as_preview()
            except ValueError:
                payload["upgrade_preview"] = None
        if new_model:
            payload["commands_hash"] = wifi_model.compute_wifi_model_hash(
                model, device_name=device_name, roku_listen_port=hash_listen_port
            )
            payload["configured_slot_count"] = len(model["commands"])
        return payload

    def _legacy_payload_for_device(
        self,
        device: dict[str, Any],
        *,
        device_key: str,
        device_name: str,
        slot_count: int,
        single_record: bool,
        commands: list[dict[str, Any]],
        power_on_command_id: int | None,
        power_off_command_id: int | None,
        hash_listen_port: int,
    ) -> dict[str, Any]:
        return {
            "device_key": device_key,
            "device_name": device_name,
            "slot_count": slot_count,
            "commands": commands,
            "power_on_command_id": power_on_command_id,
            "power_off_command_id": power_off_command_id,
            "hash_version": COMMAND_HASH_VERSION,
            "commands_hash": compute_commands_hash(
                commands,
                device_name=device_name,
                roku_listen_port=hash_listen_port,
                power_on_command_id=power_on_command_id,
                power_off_command_id=power_off_command_id,
                slot_count=slot_count,
                single_record=single_record,
            ),
            "configured_slot_count": count_configured_command_slots(
                commands,
                slot_count=slot_count,
                single_record=single_record,
            ),
            "activity_labels": _normalize_activity_labels(device.get("activity_labels")),
            "deployed_device_id": device.get("deployed_device_id"),
            "deployed_commands_hash": str(device.get("deployed_commands_hash") or ""),
            "deployed_request_port": device.get("deployed_request_port"),
            "requested_transport": normalize_wifi_transport(device.get("requested_transport")),
            "deployed_transport": (
                normalize_deployed_transport(device.get("deployed_transport"))
                if device.get("deployed_transport") is not None
                else None
            ),
            "delivery": deepcopy(device.get("delivery")) if isinstance(device.get("delivery"), dict) else None,
        }

    async def async_list_hub_devices(
        self,
        entry_id: str,
        *,
        roku_listen_port: int = DEFAULT_ROKU_LISTEN_PORT,
    ) -> list[dict[str, Any]]:
        return [
            self._payload_for_device(device, roku_listen_port=roku_listen_port)
            for device in self._hub_device_records(entry_id)
        ]

    async def async_export_hub_config(
        self,
        entry_id: str,
        *,
        roku_listen_port: int = DEFAULT_ROKU_LISTEN_PORT,
    ) -> dict[str, Any]:
        """Return a hub-scoped debug snapshot of the command-config store."""

        devices = self._hub_device_records(entry_id)
        return {
            "store_version": COMMAND_CONFIG_STORE_VERSION,
            "store_minor_version": COMMAND_CONFIG_STORE_MINOR_VERSION,
            "entry_id": entry_id,
            "command_config_store": {
                "hubs": {
                    entry_id: {
                        "devices": deepcopy(devices),
                        "event_actions": self.get_hub_event_actions(entry_id),
                        "activity_event_actions": self.get_activity_event_actions(entry_id),
                        "matter_event_actions": self.get_matter_event_actions(entry_id),
                    }
                }
            },
            "device_summaries": [
                self._payload_for_device(device, roku_listen_port=roku_listen_port)
                for device in devices
            ],
        }

    async def async_get_hub_config(
        self,
        entry_id: str,
        *,
        device_key: str | None = None,
        roku_listen_port: int = DEFAULT_ROKU_LISTEN_PORT,
    ) -> dict[str, Any]:
        device = self._find_hub_device_record(entry_id, device_key)
        return self._payload_for_device(device, roku_listen_port=roku_listen_port)

    async def async_create_hub_device(
        self,
        entry_id: str,
        device_name: str,
        *,
        roku_listen_port: int = DEFAULT_ROKU_LISTEN_PORT,
        model: int = wifi_model.WIFI_MODEL_LEGACY,
    ) -> dict[str, Any]:
        """Add a Wifi Device record. ``model`` 2 starts it on the new model
        with no commands (the card switches to that with its new UI)."""

        devices = self._hub_device_records(entry_id)
        # The reserved Wifi Events record is cap-exempt: only user devices
        # count against the budget.
        user_devices = [
            device for device in devices
            if not is_wifi_events_device_key(device["device_key"])
        ]
        if len(user_devices) >= MAX_WIFI_DEVICES:
            raise ValueError(f"Maximum of {MAX_WIFI_DEVICES} Wifi Devices supported")
        device_key = _normalize_device_key(secrets.token_hex(4))
        # token_hex can't produce the reserved key (non-hex letters) — the
        # loop guard is belt-and-braces should key generation ever change.
        while (
            any(device["device_key"] == device_key for device in devices)
            or is_wifi_events_device_key(device_key)
        ):
            device_key = _normalize_device_key(secrets.token_hex(4))
        payload = _default_device_payload(
            device_key=device_key,
            device_name=str(device_name or DEFAULT_WIFI_DEVICE_NAME).strip() or DEFAULT_WIFI_DEVICE_NAME,
        )
        if model == wifi_model.WIFI_MODEL:
            payload["model"] = wifi_model.WIFI_MODEL
            payload["wifi"] = wifi_model.new_wifi_model()
        devices.append(payload)
        await self._save()
        return self._payload_for_device(payload, roku_listen_port=roku_listen_port)

    async def async_rename_hub_device(
        self,
        entry_id: str,
        device_key: str,
        device_name: str,
        *,
        deployed_commands_hash: str | None = None,
    ) -> bool:
        """Rename an existing Wifi Device record in place.

        Used when a deployed managed device is renamed through the live
        device editor: the hub already carries the new name, so the store
        must follow instead of flagging (or later reverting) the rename.
        When the record was in sync at rename time the caller passes the
        recomputed *deployed_commands_hash* (the hash covers the device
        name) so the record stays in sync.
        """

        devices = self._hub_device_records(entry_id)
        normalized_key = _normalize_device_key(device_key)
        device = next(
            (item for item in devices if item["device_key"] == normalized_key),
            None,
        )
        if device is None:
            return False
        normalized_name = str(device_name or "").strip()
        if not normalized_name:
            return False
        changed = False
        if device.get("device_name") != normalized_name:
            device["device_name"] = normalized_name
            changed = True
        if deployed_commands_hash is not None:
            normalized_hash = str(deployed_commands_hash or "").strip()
            if str(device.get("deployed_commands_hash") or "").strip() != normalized_hash:
                device["deployed_commands_hash"] = normalized_hash
                changed = True
        if changed:
            await self._save()
        return changed

    def plan_device_upgrade(
        self,
        entry_id: str,
        device_key: str,
        *,
        hub_order: list[int] | None = None,
        foreign_refs: dict[int, list[dict[str, Any]]] | None = None,
        hub_labels: dict[int, str] | None = None,
    ) -> wifi_model.UpgradePlan:
        """Plan the upgrade of a legacy user Wifi Device (no store write).

        ``hub_order`` is the hub's command display order and
        ``foreign_refs`` what outside Wifi Commands points at a record; the
        deploy layer reads both from the hub. Raises KeyError for an
        unknown device and ValueError for the Wifi Events record or a
        device already on the new model.
        """

        normalized_key = _normalize_device_key(device_key)
        device = next(
            (item for item in self._hub_device_records(entry_id) if item["device_key"] == normalized_key),
            None,
        )
        if device is None:
            raise KeyError(normalized_key)
        if is_wifi_events_device_key(normalized_key):
            raise ValueError("wifi_events_device")
        transport = normalize_wifi_transport(
            device.get("deployed_transport") or device.get("requested_transport")
        )
        return wifi_model.plan_device_upgrade(
            device, transport=transport, hub_order=hub_order, foreign_refs=foreign_refs, hub_labels=hub_labels
        )

    def plan_events_upgrade(
        self,
        entry_id: str,
        *,
        hub_order: list[int] | None = None,
        hub_labels: dict[int, str] | None = None,
    ) -> wifi_model.UpgradePlan:
        """Plan the upgrade of the Wifi Events record (no store write; plan
        4.6). Raises KeyError when the hub has no Wifi Events record."""

        record = self._wifi_events_record(entry_id)
        if record is None:
            raise KeyError(WIFI_EVENTS_DEVICE_KEY)
        commands, slot_count = self._wifi_events_slots(record)
        transport = normalize_wifi_transport(
            record.get("deployed_transport") or record.get("requested_transport")
        )
        return wifi_model.plan_events_upgrade(
            record,
            slots=commands,
            transport=transport,
            slot_count=slot_count,
            hub_order=hub_order,
            hub_labels=hub_labels,
        )

    async def async_apply_device_upgrade(
        self,
        entry_id: str,
        device_key: str,
        plan: wifi_model.UpgradePlan,
        *,
        deployed_commands_hash: str | None = None,
        roku_listen_port: int = DEFAULT_ROKU_LISTEN_PORT,
    ) -> dict[str, Any]:
        """Write an upgraded record; the new-model sync that follows deletes
        the records the plan removed (an undeployed device needs none).
        Raises ValueError("stale_plan") when the device changed since *plan*
        was built."""

        devices = self._hub_device_records(entry_id)
        normalized_key = _normalize_device_key(device_key)
        for idx, device in enumerate(devices):
            if device["device_key"] != normalized_key:
                continue
            upgraded = wifi_model.apply_device_upgrade(
                device, plan, deployed_commands_hash=deployed_commands_hash
            )
            devices[idx] = upgraded
            await self._save()
            return self._payload_for_device(upgraded, roku_listen_port=roku_listen_port)
        raise KeyError(normalized_key)

    async def async_delete_hub_device(self, entry_id: str, device_key: str) -> bool:
        devices = self._hub_device_records(entry_id)
        normalized_key = _normalize_device_key(device_key)
        next_devices = [device for device in devices if device["device_key"] != normalized_key]
        if len(next_devices) == len(devices):
            return False
        self._hub_record(entry_id)["devices"] = next_devices
        await self._save()
        return True

    async def async_save_deployed_wifi_commands(
        self,
        entry_id: str,
        device_key: str,
        commands: list[dict[str, Any]],
        *,
        deployed_device_id: int | None = None,
        commands_hash: str = "",
        request_port: int | None = None,
        deployed_transport: str | None = None,
    ) -> None:
        """Persist the command list that was last successfully synced to the hub.

        The list is ordered and its indices correspond directly to the
        ``command_index`` values embedded in callback URLs, so it must never be
        mutated after being written here. ``request_port`` records the listener
        port the deployed callbacks were built with (gates the in-place
        re-sync path). ``deployed_transport`` records which transport the
        deploy wrote; ``None`` keeps the record's existing value so in-place
        re-syncs never rewrite it.
        """
        hub_device = self._find_hub_device_record(entry_id, device_key)
        hub_device["deployed_commands"] = commands
        hub_device["deployed_device_id"] = deployed_device_id
        hub_device["deployed_commands_hash"] = str(commands_hash or "").strip()
        hub_device["deployed_request_port"] = (
            int(request_port) if isinstance(request_port, int) else None
        )
        if deployed_transport is not None:
            hub_device["deployed_transport"] = normalize_wifi_transport(deployed_transport)
        elif deployed_device_id is None and not str(commands_hash or "").strip():
            # The record is back to undeployed (zero-slot teardown): clear
            # the transport stamp so the next first deploy chooses fresh.
            hub_device["deployed_transport"] = None
            hub_device["delivery"] = None
        await self._save()

    async def async_save_deployed_wifi_model(
        self,
        entry_id: str,
        device_key: str,
        deployed_model: dict[str, Any] | None,
        *,
        deployed_device_id: int | None,
        commands_hash: str = "",
        kept_labels: dict[int, str] | None = None,
        request_port: int | None = None,
        deployed_transport: str | None = None,
    ) -> None:
        """Record a new-model sync: ``deployed_model`` is the ``wifi`` record
        the sync wrote (None: the device was removed from the hub),
        ``kept_labels`` the records it left because something else points at
        them. The legacy deployed fields stay empty (plan 4.2)."""

        hub_device = self._find_hub_device_record(entry_id, device_key)
        if not wifi_model.is_new_model(hub_device):
            raise ValueError("not_upgraded")
        hub_device["wifi"] = wifi_model.record_deploy(
            hub_device["wifi"],
            deployed_model,
            kept_labels=kept_labels,
            request_port=request_port,
        )
        hub_device["deployed_device_id"] = deployed_device_id
        hub_device["deployed_commands_hash"] = str(commands_hash or "").strip()
        if deployed_transport is not None:
            hub_device["deployed_transport"] = normalize_wifi_transport(deployed_transport)
        elif deployed_device_id is None and not str(commands_hash or "").strip():
            hub_device["deployed_transport"] = None
            hub_device["delivery"] = None
        await self._save()

    async def async_set_delivery(
        self, entry_id: str, device_key: str, delivery: dict[str, Any] | None
    ) -> None:
        """Record the last delivery check of a Wifi Device (or clear it)."""

        hub_device = self._find_hub_device_record(entry_id, device_key)
        hub_device["delivery"] = deepcopy(delivery) if isinstance(delivery, dict) else None
        await self._save()

    async def async_mark_delivered(
        self, entry_id: str, hub_device_id: int, *, transport: str, source_ip: str = ""
    ) -> bool:
        """A real press from ``hub_device_id`` arrived: the path works.

        Writes only when the stored check says otherwise, so ordinary
        presses never touch the store. Returns True when it wrote.
        """

        for device in self._hub_device_records(entry_id):
            if device.get("deployed_device_id") != hub_device_id:
                continue
            current = device.get("delivery") if isinstance(device.get("delivery"), dict) else {}
            if current.get("status") == "delivered":
                return False
            device["delivery"] = {
                **current,
                "status": "delivered",
                "transport": normalize_wifi_transport(transport),
                "source_ip": str(source_ip or ""),
                "checked_at": datetime.now(timezone.utc).isoformat(),
                "via": "press",
            }
            await self._save()
            return True
        return False

    async def async_set_requested_transport(
        self,
        entry_id: str,
        device_key: str,
        transport: Any,
    ) -> bool:
        """Persist the desired transport for a Wifi Device record (the
        reserved Wifi Events record included).

        Pure store edit, no hub I/O. On an undeployed record it is the
        create-flow choice the first deploy honours; on a deployed record a
        value that differs from ``deployed_transport`` makes the next sync
        a transport switch (wifi-events-transport-plan §2), and setting it
        back to the deployed value cancels that. The caller checks MQTT
        availability.
        """

        hub_device = self._find_hub_device_record(entry_id, device_key)
        normalized = normalize_wifi_transport(transport)
        if normalize_wifi_transport(hub_device.get("requested_transport")) == normalized:
            return False
        hub_device["requested_transport"] = normalized
        await self._save()
        return True

    async def async_remove_hub(self, entry_id: str) -> bool:
        """Drop everything stored for a removed hub (CR-H2-7)."""

        hubs = self._data.setdefault("hubs", {})
        if entry_id not in hubs:
            return False
        hubs.pop(entry_id, None)
        await self._save()
        return True

    async def async_reconcile_deployed_wifi_devices(
        self,
        entry_id: str,
        assignments: list[tuple[str, int | None, str]],
    ) -> bool:
        """Persist repaired deployed-device ownership for all Wifi Device records.

        Any record not present in *assignments* has its deployed ownership cleared.
        This lets the hub reconcile pass repair duplicate or stale migrated claims
        in one atomic store write.
        """

        devices = self._hub_device_records(entry_id)
        normalized_assignments: dict[str, tuple[int | None, str]] = {}
        for raw_device_key, raw_device_id, raw_commands_hash in assignments:
            normalized_key = _normalize_device_key(raw_device_key)
            if not normalized_key:
                continue
            normalized_assignments[normalized_key] = (
                int(raw_device_id) if isinstance(raw_device_id, int) else None,
                str(raw_commands_hash or "").strip(),
            )

        changed = False
        for device in devices:
            device_key = str(device.get("device_key") or "")
            assignment = normalized_assignments.get(device_key)
            if assignment is not None:
                deployed_device_id, deployed_commands_hash = assignment
                if device.get("deployed_device_id") != deployed_device_id:
                    device["deployed_device_id"] = deployed_device_id
                    changed = True
                if str(device.get("deployed_commands_hash") or "").strip() != deployed_commands_hash:
                    device["deployed_commands_hash"] = deployed_commands_hash
                    changed = True
                if self._refill_deployed_commands(device, deployed_commands_hash):
                    changed = True
                continue

            if device.get("deployed_device_id") is not None:
                device["deployed_device_id"] = None
                changed = True
            if str(device.get("deployed_commands_hash") or "").strip():
                device["deployed_commands_hash"] = ""
                changed = True
            deployed_commands = device.get("deployed_commands")
            if isinstance(deployed_commands, list) and deployed_commands:
                device["deployed_commands"] = []
                changed = True

        if changed:
            await self._save()
        return changed

    def _refill_deployed_commands(
        self,
        device: dict[str, Any],
        deployed_commands_hash: str,
    ) -> bool:
        """Rebuild an emptied deployed snapshot on a re-link, when provable.

        A catalog read that misses the device clears its snapshot (above),
        and the re-link brings back only the id and the hash. A restore
        does exactly that: its first read is the erased, empty hub. Every
        press then resolved to nothing (issue #307). When the staged
        commands hash to what the hub's device carries, the hub was built
        from them, so the snapshot is those commands, exactly as a deploy
        saves it. Hashed with the port the deploy baked in. Otherwise the
        snapshot stays empty and the differing hash offers a Sync.
        """

        existing = device.get("deployed_commands")
        if not deployed_commands_hash or (isinstance(existing, list) and existing):
            return False
        if wifi_model.is_new_model(device):
            # The upgrade emptied the legacy snapshot on purpose (an older
            # version must take its replace path); never refill it.
            return False
        deployed_port = device.get("deployed_request_port")
        payload = self._payload_for_device(
            device,
            roku_listen_port=(
                deployed_port if isinstance(deployed_port, int) else DEFAULT_ROKU_LISTEN_PORT
            ),
        )
        if payload["commands_hash"] != deployed_commands_hash:
            return False
        device["deployed_commands"] = list(payload["commands"][: payload["slot_count"]])
        return True

    def get_deployed_wifi_commands(
        self,
        entry_id: str,
        *,
        hub_device_id: int | None = None,
        device_key: str | None = None,
    ) -> list[dict[str, Any]]:
        """Return the deployed command snapshot for *entry_id*, or [] if none."""
        devices = self._hub_device_records(entry_id)
        if hub_device_id is not None:
            matches = [device for device in devices if device.get("deployed_device_id") == hub_device_id]
            if len(matches) == 1:
                result = matches[0].get("deployed_commands")
                return result if isinstance(result, list) else []
            if len(matches) > 1:
                return []

        if device_key is not None:
            normalized_key = _normalize_device_key(device_key)
            matches = [device for device in devices if device.get("device_key") == normalized_key]
            if len(matches) == 1:
                result = matches[0].get("deployed_commands")
                return result if isinstance(result, list) else []
            if len(matches) > 1:
                return []

        # Upgrade bridge for the old single-device store layout used before
        # deployed hub-device ids were persisted. Once a user re-syncs on the
        # newer multi-device implementation this fallback becomes unnecessary.
        if hub_device_id is not None and len(devices) == 1:
            legacy_device = devices[0]
            if legacy_device.get("deployed_device_id") is None:
                result = legacy_device.get("deployed_commands")
                if isinstance(result, list) and result:
                    return result
        return []

    def get_new_model_device(
        self,
        entry_id: str,
        *,
        hub_device_id: int,
    ) -> dict[str, Any] | None:
        """The upgraded (new-model) record deployed as *hub_device_id*:
        ``{"device_key", "device_name", "deployed_transport", "wifi"}``, or
        None when that hub device is a legacy record, unknown, or claimed
        twice. Presses on it resolve by slot (wifi_model, plan 4.4)."""

        matches = [
            device
            for device in self._hub_device_records(entry_id)
            if device.get("deployed_device_id") == hub_device_id
        ]
        if len(matches) != 1 or not wifi_model.is_new_model(matches[0]):
            return None
        device = matches[0]
        return {
            "device_key": device["device_key"],
            "device_name": device.get("device_name"),
            "deployed_transport": normalize_wifi_transport(device.get("deployed_transport")),
            "wifi": wifi_model.normalize_wifi_model(device.get("wifi")),
        }

    def list_known_presses(self, entry_id: str) -> list[dict[str, Any]]:
        """The commands of the hub's Wifi Devices, then its Wifi Events, with
        the press types each can report: ``{"hub_device_id", "device_name",
        "presses": [(command, press types), ...]}`` per device.

        The names are the ones a press reports: the current ones on an
        upgraded record (also before its first Sync), the ones of the last
        Sync on a legacy record. The Wifi Commands sensor offers them in the
        automation editor.

        Read-only on purpose. It runs while a save is announced, and
        ``_hub_device_records`` would swap the stored records under a
        caller that still holds one.
        """

        hub = (self._data.get("hubs") or {}).get(entry_id)
        devices_raw = hub.get("devices") if isinstance(hub, dict) else None
        if not isinstance(devices_raw, list):
            return []
        records = self._normalized_device_records(devices_raw)
        # The Wifi Events record goes last, wherever the store holds it.
        records.sort(key=lambda record: is_wifi_events_device_key(record["device_key"]))
        listed: list[dict[str, Any]] = []
        for record in records:
            deployed_id = record.get("deployed_device_id")
            if wifi_model.is_new_model(record):
                transport = normalize_wifi_transport(
                    record.get("deployed_transport") or record.get("requested_transport")
                )
                presses = [
                    (
                        str(command["name"]),
                        wifi_model.reported_press_types(
                            command, repeats=transport == WIFI_TRANSPORT_HTTP
                        ),
                    )
                    for command in wifi_model.ordered_commands(
                        wifi_model.normalize_wifi_model(record.get("wifi"))
                    )
                ]
            else:
                deployed = record.get("deployed_commands")
                presses = wifi_model.legacy_known_presses(
                    record,
                    deployed if isinstance(deployed, list) else [],
                    events=is_wifi_events_device_key(record["device_key"]),
                )
            if presses:
                listed.append(
                    {
                        "hub_device_id": deployed_id if isinstance(deployed_id, int) else None,
                        "device_name": str(record.get("device_name") or ""),
                        "presses": presses,
                    }
                )
        return listed

    def get_live_wifi_command_slot(
        self,
        entry_id: str,
        *,
        command_index: int,
        hub_device_id: int | None = None,
        device_key: str | None = None,
    ) -> dict[str, Any] | None:
        """Return the current staged slot for a callback-targeted Wifi Device."""

        devices = self._hub_device_records(entry_id)
        target_device: dict[str, Any] | None = None

        normalized_key = _normalize_device_key(device_key) if device_key is not None else ""
        if normalized_key:
            matches = [device for device in devices if device.get("device_key") == normalized_key]
            if len(matches) == 1:
                target_device = matches[0]
            elif len(matches) > 1:
                return None
        elif hub_device_id is not None:
            matches = [device for device in devices if device.get("deployed_device_id") == hub_device_id]
            if len(matches) == 1:
                target_device = matches[0]
            elif len(matches) > 1:
                return None

            # Upgrade bridge for single-device records migrated from the old
            # store layout where deployed hub-device ids were not persisted.
            if target_device is None and len(devices) == 1:
                legacy_device = devices[0]
                if legacy_device.get("deployed_device_id") is None:
                    target_device = legacy_device

        if target_device is None:
            return None

        commands = normalize_commands(
            target_device.get("commands"),
            slot_count=_record_slot_count(
                target_device.get("device_key"), target_device.get("slot_count")
            ),
            single_record=is_wifi_events_device_key(target_device.get("device_key")),
        )
        if 0 <= command_index < len(commands):
            return commands[command_index]
        return None

    def get_hub_event_actions(self, entry_id: str) -> dict[str, dict[str, Any]]:
        """Return the hub-level event actions (HA-side only, never synced)."""

        hub = self._hub_record(entry_id)
        return normalize_hub_event_actions(hub.get("event_actions"))

    async def async_set_hub_event_actions(
        self,
        entry_id: str,
        actions: Any,
    ) -> dict[str, dict[str, Any]]:
        hub = self._hub_record(entry_id)
        hub["event_actions"] = normalize_hub_event_actions(actions)
        await self._save()
        return normalize_hub_event_actions(hub.get("event_actions"))

    def get_activity_event_actions(self, entry_id: str) -> dict[str, dict[str, dict[str, Any]]]:
        """Return the per-activity event actions (HA-side only, never synced)."""

        hub = self._hub_record(entry_id)
        return normalize_activity_event_actions(hub.get("activity_event_actions"))

    async def async_set_activity_event_actions(
        self,
        entry_id: str,
        actions: Any,
    ) -> dict[str, dict[str, dict[str, Any]]]:
        hub = self._hub_record(entry_id)
        hub["activity_event_actions"] = normalize_activity_event_actions(actions)
        await self._save()
        return normalize_activity_event_actions(hub.get("activity_event_actions"))

    def get_matter_event_actions(self, entry_id: str) -> dict[str, dict[str, dict[str, Any]]]:
        """Return the Matter button actions (HA-side only, never synced)."""

        hub = self._hub_record(entry_id)
        return normalize_matter_event_actions(hub.get("matter_event_actions"))

    async def async_set_matter_event_actions(
        self,
        entry_id: str,
        actions: Any,
    ) -> dict[str, dict[str, dict[str, Any]]]:
        hub = self._hub_record(entry_id)
        hub["matter_event_actions"] = normalize_matter_event_actions(actions)
        await self._save()
        return normalize_matter_event_actions(hub.get("matter_event_actions"))

    def get_matter_device_choice(self, entry_id: str) -> str | None:
        """The Matter device the user picked for this hub, when the hub's
        Matter record did not settle it (matter-events-plan D2)."""

        value = self._hub_record(entry_id).get("matter_device_id")
        return str(value) if isinstance(value, str) and value else None

    async def async_set_matter_device_choice(self, entry_id: str, device_id: str | None) -> None:
        hub = self._hub_record(entry_id)
        if device_id:
            hub["matter_device_id"] = str(device_id)
        else:
            hub.pop("matter_device_id", None)
        await self._save()

    async def async_prune_activity_event_actions(
        self,
        entry_id: str,
        valid_activity_ids: Any,
    ) -> bool:
        """Drop per-activity actions whose activity id left the hub catalog.

        Called with the authoritative activity-id set after a catalog
        refresh; saves only when something was actually removed.
        """

        hub = self._hub_record(entry_id)
        current = normalize_activity_event_actions(hub.get("activity_event_actions"))
        if not current:
            return False
        valid: set[str] = set()
        for value in valid_activity_ids or []:
            try:
                valid.add(str(int(value)))
            except (TypeError, ValueError):
                continue
        pruned = {key: entry for key, entry in current.items() if key in valid}
        if pruned == current:
            return False
        hub["activity_event_actions"] = pruned
        await self._save()
        return True

    async def _save_command_edit(
        self,
        entry_id: str,
        edited: dict[str, Any],
        takeovers: Sequence[Mapping[str, Any]],
    ) -> None:
        """Validate all button moves against the current holders, then write once.

        Work on copies. A rejected edit must leave the other devices' buttons,
        Actions, power commands and deployment snapshots exactly as they were.
        """
        hub = self._hub_record(entry_id)
        original = hub["devices"]
        devices = {d["device_key"]: d for d in original}
        key = edited["device_key"]
        changes = {key: edited}
        receiving = edited["wifi"]["commands"] if wifi_model.is_new_model(edited) else edited["commands"]
        for move in takeovers:
            other = move["device_key"]
            if other == key or other not in devices or is_wifi_events_device_key(other):
                raise ValueError("button_changed")
            if other not in changes:
                changes[other] = deepcopy(devices[other])
            device = changes[other]
            modern = wifi_model.is_new_model(device)
            rows = device["wifi"]["commands"] if modern else device["commands"]
            held = next((row for i, row in enumerate(rows) if row.get("slot", i) == move["slot"]), None)
            if held is None:
                raise ValueError("button_changed")
            button = held["hard_button"]
            leg = held.get("button_leg", "short")
            paired = bool(held.get("long_press_enabled"))
            acts = held["activities"]
            shared = set(move["shared"])
            kept = set(move["kept"])
            if (
                not button or not shared or not shared.issubset(acts)
                or not kept.issubset(set(acts) - shared)
                or modern != (move["model"] == wifi_model.WIFI_MODEL)
                or button != move["button"] or leg != move["leg"]
                or paired != move["paired"] or held["add_as_favorite"] != move["favorite"]
                or set(acts) != set(move["activities"]) or held["name"].strip() != move["name"]
                or not any(
                    row["hard_button"] == button
                    and (paired or row.get("long_press_enabled") or row.get("button_leg", "short") == leg)
                    and shared.issubset(row["activities"])
                    for row in receiving
                )
            ):
                raise ValueError("button_changed")
            # Not simply the rest of the list: it can name an activity that is
            # gone from the hub, which only the card has checked.
            remaining = [act for act in acts if act in kept]
            if remaining and not held["add_as_favorite"]:
                held["activities"] = remaining
                continue
            if paired and wifi_model.has_action(held.get("long_press_action")):
                raise ValueError("upgrade_required")
            held["hard_button"] = ""
            if not held["add_as_favorite"]:
                held["activities"] = []
            if modern:
                held["button_leg"] = "short"
            else:
                held["long_press_enabled"] = False

        staged = [changes.get(d["device_key"], d) for d in original]
        hub["devices"] = staged
        try:
            await self._save()
        except BaseException:
            # A concurrent list/read normalizes the records into a new list.
            # Roll back that equivalent list too, but never a newer edit.
            if hub.get("devices") == staged:
                hub["devices"] = original
            raise

    async def async_set_hub_commands(
        self,
        entry_id: str,
        commands: Any,
        *,
        device_key: str | None = None,
        roku_listen_port: int = DEFAULT_ROKU_LISTEN_PORT,
        power_on_command_id: Any = None,
        power_off_command_id: Any = None,
        activity_labels: Any = None,
        button_takeovers: Sequence[Mapping[str, Any]] = (),
    ) -> dict[str, Any]:
        device = deepcopy(self._find_hub_device_record(entry_id, device_key))
        normalized = normalize_commands(
            commands,
            slot_count=_record_slot_count(device.get("device_key"), device.get("slot_count")),
            single_record=is_wifi_events_device_key(device.get("device_key")),
        )
        normalized_power_on = normalize_power_command_id(power_on_command_id)
        normalized_power_off = normalize_power_command_id(power_off_command_id)
        device["commands"] = normalized
        device["power_on_command_id"] = normalized_power_on
        device["power_off_command_id"] = normalized_power_off
        if activity_labels is not None:
            device["activity_labels"] = _normalize_activity_labels(activity_labels)
        await self._save_command_edit(entry_id, device, button_takeovers)
        return self._payload_for_device(device, roku_listen_port=roku_listen_port)

    async def async_set_wifi_model(
        self,
        entry_id: str,
        device_key: str,
        commands: Any,
        *,
        power_on_command_id: Any = None,
        power_off_command_id: Any = None,
        restored_slots: Iterable[int] = (),
        activity_labels: Any = None,
        button_takeovers: Sequence[Mapping[str, Any]] = (),
        roku_listen_port: int = DEFAULT_ROKU_LISTEN_PORT,
    ) -> dict[str, Any]:
        """Save the commands of a device on the one-record-per-command model
        (the card's editor), in display order. A command without a usable
        slot gets the lowest free one: a slot whose record a removal has
        not yet deleted on the hub stays blocked, so a new command can't
        inherit its references. An undone removal names its slot in
        ``restored_slots``: that is the same command again, so it keeps its
        record. The deployed snapshot is left as it is.

        Raises KeyError for an unknown device and ValueError for the Wifi
        Events record (``reserved_device``), a device still on the 10-slot
        layout (``not_upgraded``) and more commands than the device holds
        (``too_many_commands``)."""

        device = deepcopy(self._find_hub_device_record(entry_id, device_key))
        if is_wifi_events_device_key(device.get("device_key")):
            raise ValueError("reserved_device")
        if not wifi_model.is_new_model(device):
            raise ValueError("not_upgraded")
        current = wifi_model.normalize_wifi_model(device.get("wifi"))
        rows = [row for row in commands if isinstance(row, Mapping)] if isinstance(commands, list) else []
        if len(rows) > int(current["capacity"]):
            raise ValueError("too_many_commands")
        current_slots = {int(command["slot"]) for command in current["commands"]}
        blocked = wifi_model.blocked_slots(current) - set(restored_slots)
        used: set[int] = set()
        kept: list[dict[str, Any]] = []
        pending: list[Mapping[str, Any]] = []
        for row in rows:
            slot = row.get("slot")
            if (
                isinstance(slot, int)
                and not isinstance(slot, bool)
                and 0 <= slot < wifi_model.WIFI_SLOT_LIMIT
                and slot not in used
                and (slot in current_slots or slot not in blocked)
            ):
                used.add(slot)
                kept.append({**row, "slot": slot})
            else:
                kept.append({})
                pending.append(row)
        free = (slot for slot in range(wifi_model.WIFI_SLOT_LIMIT) if slot not in used and slot not in blocked)
        filled = iter(pending)
        for index, row in enumerate(kept):
            if row:
                continue
            slot = next(free, None)
            if slot is None:
                raise ValueError("too_many_commands")
            kept[index] = {**next(filled), "slot": slot}
        device["wifi"] = wifi_model.normalize_wifi_model({
            **current,
            "commands": kept,
            "order": [row["slot"] for row in kept],
            "power_on_command_id": power_on_command_id,
            "power_off_command_id": power_off_command_id,
        })
        if activity_labels is not None:
            device["activity_labels"] = _normalize_activity_labels(activity_labels)
        await self._save_command_edit(entry_id, device, button_takeovers)
        return self._payload_for_device(device, roku_listen_port=roku_listen_port)

    # ── Wifi Events (reserved `haevents` record) ────────────────────────
    #
    # docs/internal/wifi-events-plan.md. The record is a regular store
    # record; these helpers are the narrow mutation surface the
    # `wifi_event/*` WS endpoints use — they can't corrupt slot order or
    # unrelated slots the way a wholesale `command_config/set` could.

    def _wifi_events_record(self, entry_id: str) -> dict[str, Any] | None:
        for device in self._hub_device_records(entry_id):
            if is_wifi_events_device_key(device["device_key"]):
                return device
        return None

    def is_wifi_events_hub_device(self, entry_id: str, hub_device_id: Any) -> bool:
        """True when *hub_device_id* is the deployed Wifi Events device."""

        record = self._wifi_events_record(entry_id)
        if record is None or not isinstance(hub_device_id, int) or hub_device_id < 0:
            return False
        return record.get("deployed_device_id") == hub_device_id

    def _wifi_events_slots(
        self, record: dict[str, Any]
    ) -> tuple[list[dict[str, Any]], int]:
        slot_count = _record_slot_count(record.get("device_key"), record.get("slot_count"))
        commands = normalize_commands(
            record.get("commands"), slot_count=slot_count, single_record=True
        )
        return commands, slot_count

    def list_wifi_events(self, entry_id: str) -> list[dict[str, Any]]:
        """Configured slots of the Wifi Events record, with their hub ids.

        ``command_id`` is the event's one hub record (slot index + 1;
        wifi-events-single-record-plan). ``deployed`` is True when the
        deployed snapshot holds the slot under the same name; a freshly
        allocated or renamed slot reads False until its sync lands. (The
        snapshot lists every slot, configured or not, so the slot index
        alone said nothing: journey bench W-2.)
        """

        record = self._wifi_events_record(entry_id)
        if record is None:
            return []
        if wifi_model.is_new_model(record):
            return self._list_events_model(record)
        commands, _slot_count = self._wifi_events_slots(record)
        deployed_commands = record.get("deployed_commands")
        deployed_list = deployed_commands if isinstance(deployed_commands, list) else []
        deployed_device_id = record.get("deployed_device_id")

        def _deployed(idx: int, slot: dict[str, Any]) -> bool:
            if not isinstance(deployed_device_id, int) or idx >= len(deployed_list):
                return False
            row = deployed_list[idx]
            if not isinstance(row, dict):
                return False
            name = str(row.get("name") or "").strip()
            return name not in ("", f"Command {idx + 1}") and name == str(slot.get("name") or "").strip()

        events: list[dict[str, Any]] = []
        for idx, slot in enumerate(commands):
            if slot == _default_slot(idx):
                continue
            events.append(
                {
                    "slot_index": idx,
                    "name": str(slot.get("name") or ""),
                    "action": _normalize_action(slot.get("action")),
                    "command_id": idx + 1,
                    "device_id": deployed_device_id if isinstance(deployed_device_id, int) else None,
                    "deployed": _deployed(idx, slot),
                }
            )
        return events

    async def async_allocate_wifi_event(
        self,
        entry_id: str,
        name: str,
        *,
        requested_transport: str | None = None,
    ) -> dict[str, Any]:
        """Configure the first free slot of the Wifi Events record as a new
        event named *name* (a pure-callback slot: no favorite, no hard
        button, no activities).

        ``requested_transport`` seeds the record's desired transport when
        this call CREATES the record (the first event on a hub); an
        existing record keeps whatever it has. The caller decides the
        default (wifi-events-transport-plan §3, D1).

        Raises ``ValueError('wifi_events_full')`` when the record is at its
        capacity (``'wifi_events_full_upgrade'`` on the 25-slot layout, which
        the upgrade lifts to 100), ``ValueError('duplicate_name')`` when *name* collides
        with an existing event (``normalize_command_name`` equivalence),
        and ``ValueError('wifi_events_pending_delete')`` when the only free
        slots are awaiting a hub-side record delete (see the §9b.6 guard
        below). Charset/hub validation of the name is the caller's job
        (``_validate_wifi_name_for_hub``).
        """

        normalized_name = str(name or "").strip()
        if not normalized_name:
            raise ValueError("empty_name")

        record = self._wifi_events_record(entry_id)
        if record is None:
            record = _default_device_payload(
                device_key=WIFI_EVENTS_DEVICE_KEY,
                device_name=WIFI_EVENTS_DEVICE_NAME,
            )
            if requested_transport is not None:
                record["requested_transport"] = normalize_wifi_transport(requested_transport)
            # A hub's first event starts the record on one record per event
            # with room for 100 (Wifi Commands redesign plan 4.6).
            record["model"] = wifi_model.WIFI_MODEL
            record["wifi"] = wifi_model.normalize_wifi_model(
                {"capacity": wifi_model.WIFI_EVENTS_CAPACITY, "legacy_slot_count": 0}
            )
            self._hub_device_records(entry_id).append(record)

        if wifi_model.is_new_model(record):
            return await self._allocate_event_model(record, normalized_name)
        commands, _slot_count = self._wifi_events_slots(record)
        deployed = record.get("deployed_commands")
        deployed_list = deployed if isinstance(deployed, list) else []
        wanted = normalize_command_name(normalized_name)
        free_index: int | None = None
        blocked_pending_delete = False
        for idx, slot in enumerate(commands):
            if slot == _default_slot(idx):
                if free_index is None:
                    # §9b.6 slot-allocator guard: a store slot is free but
                    # the LAST DEPLOYED record for it is still a real
                    # (non-placeholder) event — its hub-side record delete
                    # has not synced. Reallocating this index would make
                    # the new event inherit the freed event's hub refs
                    # (favorites/bindings/macro-steps still pointing at
                    # command_id idx+1). Skip it until the delete syncs,
                    # which resets the deployed name to its "Command N"
                    # placeholder. A never-deployed hole (empty deployed
                    # snapshot) is unaffected.
                    if (
                        idx < len(deployed_list)
                        and isinstance(deployed_list[idx], dict)
                        and str(deployed_list[idx].get("name") or "").strip()
                        not in ("", f"Command {idx + 1}")
                    ):
                        blocked_pending_delete = True
                        continue
                    free_index = idx
                continue
            if normalize_command_name(slot.get("name")) == wanted:
                raise ValueError("duplicate_name")
        if free_index is None:
            # Full on the 25-slot layout: the card points at the upgrade.
            raise ValueError(
                "wifi_events_pending_delete" if blocked_pending_delete else "wifi_events_full_upgrade"
            )

        commands[free_index] = {
            "name": normalized_name,
            "add_as_favorite": False,
            "hard_button": "",
            "long_press_enabled": False,
            "input_activity_id": "",
            "activities": [],
            "action": deepcopy(DEFAULT_COMMAND_ACTION),
            "long_press_action": deepcopy(DEFAULT_COMMAND_ACTION),
        }
        record["commands"] = commands
        await self._save()
        return {
            "slot_index": free_index,
            "name": normalized_name,
            "command_id": free_index + 1,
        }

    def _wifi_events_configured_slot(
        self, entry_id: str, slot_index: int
    ) -> tuple[dict[str, Any], list[dict[str, Any]]] | None:
        record = self._wifi_events_record(entry_id)
        if record is None:
            return None
        commands, _slot_count = self._wifi_events_slots(record)
        idx = int(slot_index)
        if not (0 <= idx < len(commands)) or commands[idx] == _default_slot(idx):
            return None
        return record, commands

    async def async_reset_wifi_event_slot(
        self, entry_id: str, slot_index: int
    ) -> bool:
        """Delete an event by resetting its slot to the default IN PLACE.

        Never compacts the list — callback URLs embed the slot index
        (`async_save_deployed_wifi_commands` invariant). Returns False
        when the slot wasn't a configured event.
        """

        record = self._wifi_events_record(entry_id)
        if record is not None and wifi_model.is_new_model(record):
            # One record per event: the event goes from the list, and its
            # record from the hub with the next sync (plan 4.6).
            return await self._edit_event_model(record, int(slot_index), None)
        found = self._wifi_events_configured_slot(entry_id, slot_index)
        if found is None:
            return False
        record, commands = found
        commands[int(slot_index)] = _default_slot(int(slot_index))
        record["commands"] = commands
        await self._save()
        return True

    async def async_set_wifi_event_action(
        self,
        entry_id: str,
        slot_index: int,
        action: Any,
    ) -> bool:
        """Set an event's one ``action``. No re-deploy needed: the runtime
        reads the staged slot (`get_live_wifi_command_slot`)."""

        record = self._wifi_events_record(entry_id)
        if record is not None and wifi_model.is_new_model(record):
            return await self._edit_event_model(record, int(slot_index), {"action": _normalize_action(action)})
        found = self._wifi_events_configured_slot(entry_id, slot_index)
        if found is None:
            return False
        record, commands = found
        commands[int(slot_index)]["action"] = _normalize_action(action)
        record["commands"] = commands
        await self._save()
        return True

    def wifi_events_record_state(
        self,
        entry_id: str,
        *,
        roku_listen_port: int = DEFAULT_ROKU_LISTEN_PORT,
    ) -> dict[str, Any]:
        """Record-level sync state for the Wifi Events record (W7).

        ``record_needs_sync`` is the standard hash comparison every wifi
        device uses; ``device_id`` is the deployed hub device id or None
        before the first deploy (the frontend inserts placeholder refs
        and the Sync flow resolves them after phase 1).
        """

        record = self._wifi_events_record(entry_id)
        if record is None:
            return {
                "exists": False,
                "record_needs_sync": False,
                "device_id": None,
                # A first event creates the record on one record per event
                # (plan 4.6).
                "model": wifi_model.WIFI_MODEL,
                "capacity": wifi_model.WIFI_EVENTS_CAPACITY,
                "upgrade_available": False,
                "slot_count": 0,
                "requested_transport": None,
                "deployed_transport": None,
                "delivery": None,
            }
        payload = self._payload_for_device(record, roku_listen_port=roku_listen_port)
        deployed_hash = str(payload.get("deployed_commands_hash") or "").strip()
        raw_device_id = payload.get("deployed_device_id")
        new_model = wifi_model.is_new_model(record)
        return {
            "exists": True,
            # The one-record-per-event layout, its cap, and whether the
            # record can still be upgraded to it (plan 4.6).
            "model": wifi_model.WIFI_MODEL if new_model else wifi_model.WIFI_MODEL_LEGACY,
            "capacity": (
                int(wifi_model.normalize_wifi_model(record.get("wifi"))["capacity"])
                if new_model
                else WIFI_EVENTS_SLOT_COUNT
            ),
            "upgrade_available": not new_model,
            "record_needs_sync": payload.get("commands_hash") != deployed_hash,
            "device_id": raw_device_id if isinstance(raw_device_id, int) else None,
            # The desired and the hub-side transport. The caller (who knows
            # whether MQTT is available) derives transport_switch_pending
            # with wifi_transport_switch_pending().
            "requested_transport": payload.get("requested_transport"),
            "deployed_transport": payload.get("deployed_transport"),
            # The last delivery check (the deploy's test press, Test again,
            # or a real press).
            "delivery": payload.get("delivery"),
            # The id offset of a long record from before the single-record
            # model: the card retargets references to one after the Sync
            # that retires them (wifi-events-single-record-plan §3.3).
            "slot_count": self._events_long_record_offset(record, payload),
        }

    @staticmethod
    def _events_long_record_offset(record: dict[str, Any], payload: dict[str, Any]) -> int:
        """The ``slot_count`` the card retires long records with: ids from
        ``slot_count + 1`` to ``2 * slot_count`` on the events device are
        read as long records of the two-record layout. On the new model an
        event can sit at those ids, so the offset is 0 (nothing to retire)
        once any event has an id above 25. Until then the allocator guard
        keeps ids 26 to 50 for the old long records, so 25 is safe."""

        if not wifi_model.is_new_model(record):
            return int(payload.get("slot_count") or WIFI_EVENTS_SLOT_COUNT)
        model = wifi_model.normalize_wifi_model(record.get("wifi"))
        if any(int(command["slot"]) >= WIFI_EVENTS_SLOT_COUNT for command in model["commands"]):
            return 0
        return WIFI_EVENTS_SLOT_COUNT

    def wifi_events_hash_after_device_sync(
        self,
        entry_id: str,
        *,
        renames: dict[int, str],
        removals: list[int],
        device_name: str | None = None,
        roku_listen_port: int = DEFAULT_ROKU_LISTEN_PORT,
    ) -> str | None:
        """The record's commands hash once a device-editor sync's renames and
        removals are reconciled (the same rules as the two reconciles), or
        ``None`` when the record is not in step now: a sync from an
        out-of-step record must never make it read deployed.

        The device sync stamps this hash into the hub-side brand, because the
        reconcile pass mirrors the brand hash back into the store on every
        device read and would otherwise undo the store-follows-hub update.
        """

        record = self._wifi_events_record(entry_id)
        if record is None:
            return None
        payload = self._payload_for_device(record, roku_listen_port=roku_listen_port)
        deployed_hash = str(payload.get("deployed_commands_hash") or "").strip()
        if not deployed_hash or payload.get("commands_hash") != deployed_hash:
            return None
        if wifi_model.is_new_model(record):
            model = _events_model_after(record, renames, removals)
            return wifi_model.compute_wifi_model_hash(
                model,
                device_name=str(device_name or record.get("device_name") or WIFI_EVENTS_DEVICE_NAME),
                roku_listen_port=record_hash_listen_port(record, roku_listen_port),
            )
        commands, slot_count = self._wifi_events_slots(record)
        for raw_id, raw_name in renames.items():
            name = str(raw_name or "").strip()
            idx = int(raw_id) - 1
            if name and 0 <= idx < slot_count and commands[idx] != _default_slot(idx):
                commands[idx]["name"] = name
        for raw_id in removals:
            idx = int(raw_id) - 1
            if 0 <= idx < slot_count:
                commands[idx] = _default_slot(idx)
        return compute_commands_hash(
            commands,
            device_name=str(device_name or record.get("device_name") or WIFI_EVENTS_DEVICE_NAME),
            roku_listen_port=record_hash_listen_port(record, roku_listen_port),
            power_on_command_id=normalize_power_command_id(record.get("power_on_command_id")),
            power_off_command_id=normalize_power_command_id(record.get("power_off_command_id")),
            slot_count=slot_count,
            single_record=True,
        )

    def _wifi_events_followed_hash(
        self,
        record: dict[str, Any],
        before: list[dict[str, Any]],
        after: list[dict[str, Any]],
        slot_count: int,
        roku_listen_port: int,
    ) -> str:
        """The deployed hash after a store-follows-hub reconcile.

        Keeps the hub layout the deployed hash describes: a deploy from
        before the single-record model (its hash lacks the layout token)
        stays a legacy-layout hash, so the record keeps reading out of step
        until the user's own Sync retires the long records
        (wifi-events-single-record-plan §3). An edit from the device
        editor must never make that sync look done.
        """

        kwargs: dict[str, Any] = {
            "device_name": str(record.get("device_name") or WIFI_EVENTS_DEVICE_NAME),
            "roku_listen_port": record_hash_listen_port(record, roku_listen_port),
            "power_on_command_id": normalize_power_command_id(record.get("power_on_command_id")),
            "power_off_command_id": normalize_power_command_id(record.get("power_off_command_id")),
            "slot_count": slot_count,
        }
        deployed_hash = str(record.get("deployed_commands_hash") or "").strip()
        legacy_layout = deployed_hash == compute_commands_hash(before, **kwargs)
        return compute_commands_hash(after, single_record=not legacy_layout, **kwargs)

    async def async_reconcile_wifi_events_command_renames(
        self,
        entry_id: str,
        renames: dict[int, str],
        *,
        roku_listen_port: int = DEFAULT_ROKU_LISTEN_PORT,
    ) -> bool:
        """Store-follows-hub reconcile after a device/sync renamed command
        records on the Wifi Events device (plan §6a).

        *renames* maps SHORT hub command ids (1..slot_count) to their new
        labels. The matching configured slot's name, the deployed-snapshot
        name, and the deployed hash are all updated together so the record
        never reads out-of-step from its own editor. Renames of
        unconfigured placeholder records and of long records are ignored
        (the short slot name is authoritative; a long-record rename is
        hub-side drift the next replace-path sync heals).
        """

        record = self._wifi_events_record(entry_id)
        if record is None or not renames:
            return False
        if wifi_model.is_new_model(record):
            return await self._reconcile_events_model(record, renames, [], roku_listen_port)
        commands, slot_count = self._wifi_events_slots(record)
        before = deepcopy(commands)
        deployed = record.get("deployed_commands")
        deployed_list = deployed if isinstance(deployed, list) else []
        changed = False
        for raw_id, raw_name in renames.items():
            try:
                command_id = int(raw_id)
            except (TypeError, ValueError):
                continue
            name = str(raw_name or "").strip()
            if not name or not (1 <= command_id <= slot_count):
                continue
            idx = command_id - 1
            if commands[idx] == _default_slot(idx):
                continue
            if commands[idx].get("name") != name:
                commands[idx]["name"] = name
                changed = True
            if idx < len(deployed_list) and isinstance(deployed_list[idx], dict):
                if deployed_list[idx].get("name") != name:
                    deployed_list[idx]["name"] = name
                    changed = True
        if not changed:
            return False
        record["commands"] = commands
        if str(record.get("deployed_commands_hash") or "").strip():
            record["deployed_commands_hash"] = self._wifi_events_followed_hash(
                record, before, commands, slot_count, roku_listen_port
            )
        await self._save()
        return True

    async def async_reconcile_wifi_events_command_removals(
        self,
        entry_id: str,
        removed_ids: list[int],
        *,
        roku_listen_port: int = DEFAULT_ROKU_LISTEN_PORT,
    ) -> bool:
        """Store-follows-hub reconcile after a device/sync DELETED command
        records on the Wifi Events device (W7 stage 2, plan §9b.3).

        A removed id resets its slot to the default in place (slot
        indices stay stable; the event's action is cleared with it). An id
        above the slot count is a long record from before the
        single-record model, retired anyway, and is ignored. The deployed
        snapshot follows (freed entries return to their placeholder names)
        and the deployed hash is recomputed so the record reads in sync —
        the next event create's phase-1 sync re-adds placeholder records
        for the freed ids.
        """

        record = self._wifi_events_record(entry_id)
        if record is None or not removed_ids:
            return False
        if wifi_model.is_new_model(record):
            return await self._reconcile_events_model(record, {}, removed_ids, roku_listen_port)
        commands, slot_count = self._wifi_events_slots(record)
        before = deepcopy(commands)
        deployed = record.get("deployed_commands")
        deployed_list = deployed if isinstance(deployed, list) else []
        changed = False
        for raw_id in removed_ids:
            try:
                command_id = int(raw_id)
            except (TypeError, ValueError):
                continue
            if not (1 <= command_id <= slot_count):
                continue
            idx = command_id - 1
            if commands[idx] != _default_slot(idx):
                commands[idx] = _default_slot(idx)
                changed = True
            if idx < len(deployed_list) and isinstance(deployed_list[idx], dict):
                default_name = f"Command {idx + 1}"
                if deployed_list[idx].get("name") != default_name:
                    deployed_list[idx]["name"] = default_name
                    changed = True
        if not changed:
            return False
        record["commands"] = commands
        if str(record.get("deployed_commands_hash") or "").strip():
            record["deployed_commands_hash"] = self._wifi_events_followed_hash(
                record, before, commands, slot_count, roku_listen_port
            )
        await self._save()
        return True

    # ── Wifi Events on the one-record-per-event layout (plan 4.6) ──────

    def _list_events_model(self, record: dict[str, Any]) -> list[dict[str, Any]]:
        model = wifi_model.normalize_wifi_model(record.get("wifi"))
        labels = wifi_model.deployed_label_map(model)
        device_id = record.get("deployed_device_id")
        deployed = isinstance(device_id, int)
        return [
            {
                "slot_index": int(command["slot"]),
                "name": str(command["name"]),
                "action": _normalize_action(command.get("action")),
                "command_id": int(command["slot"]) + 1,
                "device_id": device_id if deployed else None,
                "deployed": deployed
                and labels.get(int(command["slot"]) + 1, "").strip() == str(command["name"]).strip(),
            }
            for command in model["commands"]
        ]

    async def _allocate_event_model(self, record: dict[str, Any], name: str) -> dict[str, Any]:
        model = wifi_model.normalize_wifi_model(record.get("wifi"))
        wanted = normalize_command_name(name)
        if any(normalize_command_name(command["name"]) == wanted for command in model["commands"]):
            raise ValueError("duplicate_name")
        slot = wifi_model.allocate_slot(model)
        if slot is None:
            # A slot freed by a delete that has not synced yet stays blocked:
            # a new event must not inherit the old record's references.
            pending = len(model["commands"]) < int(model["capacity"]) and bool(wifi_model.blocked_slots(model))
            raise ValueError("wifi_events_pending_delete" if pending else "wifi_events_full")
        command = wifi_model.normalize_wifi_command({"slot": slot, "name": name})
        model["commands"].append(command)
        model["order"] = [*model["order"], slot]
        record["wifi"] = wifi_model.normalize_wifi_model(model)
        await self._save()
        return {"slot_index": slot, "name": name, "command_id": slot + 1}

    async def _edit_event_model(
        self, record: dict[str, Any], slot: int, changes: dict[str, Any] | None
    ) -> bool:
        """Change one event's fields, or remove it (``changes`` None)."""

        model = wifi_model.normalize_wifi_model(record.get("wifi"))
        index = next((i for i, command in enumerate(model["commands"]) if int(command["slot"]) == slot), None)
        if index is None:
            return False
        if changes is None:
            del model["commands"][index]
            model["order"] = [value for value in model["order"] if value != slot]
        else:
            model["commands"][index] = {**model["commands"][index], **changes}
        record["wifi"] = wifi_model.normalize_wifi_model(model)
        await self._save()
        return True

    async def _reconcile_events_model(
        self,
        record: dict[str, Any],
        renames: dict[int, str],
        removed_ids: list[int],
        roku_listen_port: int,
    ) -> bool:
        """Store follows hub after a device-editor sync renamed or deleted
        records of the Wifi Events device: the event, the deployed
        snapshot and the deployed hash move together, so the record does
        not read out of step from its own editor."""

        before = wifi_model.normalize_wifi_model(record.get("wifi"))
        after = _events_model_after(record, renames, removed_ids)
        deployed = deepcopy(after.get("deployed"))
        labels = dict(after.get("deployed_labels") or {})
        slots = set(after.get("deployed_slots") or [])
        for raw_id, raw_name in renames.items():
            name = str(raw_name or "").strip()
            command_id = wifi_model.normalize_command_id(raw_id)
            if not name or command_id is None or str(command_id) not in labels:
                continue
            labels[str(command_id)] = name
            for command in (deployed or {}).get("commands") or []:
                if int(command.get("slot", -1)) == command_id - 1:
                    command["name"] = name
        for raw_id in removed_ids:
            command_id = wifi_model.normalize_command_id(raw_id)
            if command_id is None:
                continue
            labels.pop(str(command_id), None)
            slots.discard(command_id - 1)
            if isinstance(deployed, dict) and isinstance(deployed.get("commands"), list):
                deployed["commands"] = [c for c in deployed["commands"] if int(c.get("slot", -1)) != command_id - 1]
        after.update(deployed=deployed, deployed_labels=labels, deployed_slots=sorted(slots))
        after = wifi_model.normalize_wifi_model(after)
        if after == before:
            return False
        device_name = str(record.get("device_name") or WIFI_EVENTS_DEVICE_NAME)
        port = record_hash_listen_port(record, roku_listen_port)
        deployed_hash = str(record.get("deployed_commands_hash") or "").strip()
        if deployed_hash and deployed_hash == wifi_model.compute_wifi_model_hash(
            before, device_name=device_name, roku_listen_port=port
        ):
            record["deployed_commands_hash"] = wifi_model.compute_wifi_model_hash(
                after, device_name=device_name, roku_listen_port=port
            )
        record["wifi"] = after
        await self._save()
        return True


async def async_get_command_config_store(hass: HomeAssistant) -> CommandConfigStore:
    """Return the shared command-config store, loading it on demand."""

    return await async_shared_store(hass, "command_config_store", CommandConfigStore)
