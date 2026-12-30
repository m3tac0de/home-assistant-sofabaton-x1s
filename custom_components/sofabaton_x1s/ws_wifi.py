"""Wifi Commands WS commands (R6, CR-H2-13).

Command config and sync progress, the command devices, Wifi Events, hub
event actions, the press and hub-event subscriptions, and the Wifi name
rules they validate against.
"""

from __future__ import annotations

import logging
import unicodedata
from typing import Any

import voluptuous as vol
from homeassistant.components import websocket_api
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers import config_validation as cv
from homeassistant.exceptions import HomeAssistantError
from homeassistant.helpers.dispatcher import async_dispatcher_connect

from .const import (
    DOMAIN,
    HUB_VERSION_X2,
    signal_hub_events,
    signal_ip_commands,
)
from .hub import SofabatonHub
from .command_config import (
    CommandConfigStore,
    MAX_WIFI_DEVICES,
    WIFI_EVENTS_DEVICE_KEY,
    count_configured_command_slots,
    is_wifi_events_device_key,
    normalize_activity_event_actions,
    normalize_hub_event_actions,
    normalize_matter_event_actions,
    normalize_deployed_transport,
    normalize_wifi_transport,
    WIFI_TRANSPORT_HTTP,
    WIFI_TRANSPORT_LEGACY_WEBHOOK,
    WIFI_TRANSPORT_MQTT,
    wifi_device_requires_listener,
    wifi_transport_switch_pending,
)
from . import hub_mqtt_link, wifi_model
from . import runtime
from .wifi_deploy import wifi_sync_failure
from .lib.proxy_hub_mqtt import HubMqttValidationError

# Same logger name as the package: log lines keep their source name.
_LOGGER = logging.getLogger(__package__)


# The characters a Wifi Device, command or event name may hold: the card's
# rule (\p{L}\p{N}\p{M} plus ASCII punctuation on X1S/X2, A-Z a-z 0-9 and
# space on the X1). Combining marks count, or Thai and Hindi names lose
# their vowel signs (CR-X4-1).
_WIFI_NAME_PUNCTUATION = frozenset(" !\"#$%&'()*+,-./:;<=>?@[\\]^_`{|}~")


_WIFI_NAME_MAX_LEN = 20


def _hub_supports_unicode_wifi_names(hub: SofabatonHub) -> bool:
    version = str(getattr(hub, "version", "") or "").upper()
    return "X1S" in version or "X2" in version


def _wifi_name_char_allowed(ch: str, *, unicode_names: bool) -> bool:
    if unicode_names:
        return unicodedata.category(ch)[0] in "LNM" or ch in _WIFI_NAME_PUNCTUATION
    return ch.isascii() and (ch.isalnum() or ch == " ")


def _validate_wifi_name_for_hub(
    hub: SofabatonHub, value: Any, *, field_name: str = "device_name", max_len: int = _WIFI_NAME_MAX_LEN
) -> str:
    """The name as given (cut to *max_len* characters: 20 for the 10-slot
    layout, whose long-press twin adds " Long Press"; the new model's
    commands use the hub's full 30-character label), or ValueError.

    A character outside the rule refuses the name instead of being dropped
    from it: a silently shortened word is a misspelled one.
    """

    raw = str(value or "").strip()
    if not raw:
        raise ValueError(f"{field_name} is required")
    unicode_names = _hub_supports_unicode_wifi_names(hub)
    if not all(_wifi_name_char_allowed(ch, unicode_names=unicode_names) for ch in raw):
        if unicode_names:
            raise ValueError(
                f"{field_name} must contain only letters (including accented/umlaut), numbers, spaces, and punctuation"
            )
        raise ValueError(f"{field_name} must contain only letters, numbers, and spaces")
    return raw[:max_len].strip()


def _build_wifi_device_sync_payload(
    hub: SofabatonHub,
    config_payload: dict[str, Any],
    *,
    device_key: str,
) -> dict[str, Any]:
    commands_hash = str(config_payload.get("commands_hash") or "")
    deployed_commands_hash = str(config_payload.get("deployed_commands_hash") or "")
    deployed_device_id = config_payload.get("deployed_device_id")
    managed_hashes = hub.get_managed_command_hashes()
    progress = hub.get_command_sync_progress(device_key)
    progress_hash = str(progress.get("commands_hash") or "")
    if int(config_payload.get("model") or 0) == wifi_model.WIFI_MODEL:
        # One record per command: its commands are `wifi_commands`; the
        # legacy slot fields stay as the upgrade found them (R6 finding F-4).
        configured_slots = len(config_payload.get("wifi_commands") or [])
    else:
        configured_slots = count_configured_command_slots(config_payload.get("commands"))
    has_deployed_device = isinstance(deployed_device_id, int)
    sync_needed = (
        (configured_slots > 0 and bool(commands_hash) and commands_hash != deployed_commands_hash)
        or (configured_slots == 0 and (has_deployed_device or bool(deployed_commands_hash)))
    )
    if (
        commands_hash
        and str(progress.get("status") or "") == "success"
        and progress_hash == commands_hash
        and (has_deployed_device or bool(deployed_commands_hash))
    ):
        sync_needed = False
    # A pending delivery switch is a sync reason of its own: the hashes
    # agree (neither transport field enters them) until the switch deploys
    # (wifi-events-transport-plan §2).
    transport_switch_pending = wifi_transport_switch_pending(
        config_payload, mqtt_available=_hub_mqtt_available(None, hub)
    )
    if transport_switch_pending and configured_slots > 0:
        sync_needed = True
    return {
        **progress,
        "device_key": device_key,
        "commands_hash": commands_hash,
        "deployed_commands_hash": deployed_commands_hash,
        "managed_command_hashes": managed_hashes,
        "configured_slot_count": configured_slots,
        "has_managed_device": has_deployed_device or bool(deployed_commands_hash),
        "sync_needed": sync_needed,
        "transport_switch_pending": transport_switch_pending,
    }


async def _async_wifi_listener_needed(hass: HomeAssistant, entry_id: str) -> bool:
    store = await runtime._async_get_command_config_store(hass)
    roku_listen_port = runtime._resolve_roku_listen_port(hass, entry_id)
    devices = await store.async_list_hub_devices(entry_id, roku_listen_port=roku_listen_port)
    return any(wifi_device_requires_listener(device) for device in devices)


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/command_config/get",
        vol.Optional("entity_id"): cv.entity_id,
        vol.Optional("entry_id"): str,
        vol.Optional("device_key"): str,
    }
)
@websocket_api.async_response
async def _ws_get_command_config(hass: HomeAssistant, connection, msg: dict[str, Any]) -> None:
    hub = await runtime._async_resolve_hub_from_data(hass, runtime._ws_hub_selector(msg))
    if hub is None:
        connection.send_error(msg["id"], "not_found", "Could not resolve Sofabaton hub")
        return

    store = await runtime._async_get_command_config_store(hass)
    roku_listen_port = runtime._resolve_roku_listen_port(hass, hub.entry_id)
    try:
        payload = await store.async_get_hub_config(
            hub.entry_id,
            device_key=msg.get("device_key"),
            roku_listen_port=roku_listen_port,
        )
    except KeyError:
        connection.send_error(msg["id"], "not_found", "Could not resolve Wifi Device")
        return
    payload["mqtt_available"] = _hub_mqtt_available(hass, hub)
    payload["transport_switch_pending"] = wifi_transport_switch_pending(
        payload, mqtt_available=payload["mqtt_available"]
    )
    connection.send_result(msg["id"], payload)


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/command_config/set_transport",
        vol.Optional("entity_id"): cv.entity_id,
        vol.Optional("entry_id"): str,
        vol.Required("device_key"): str,
        vol.Required("transport"): str,
    }
)
@websocket_api.async_response
async def _ws_set_command_transport(hass: HomeAssistant, connection, msg: dict[str, Any]) -> None:
    """Set the desired delivery method of a Wifi Device record, the reserved
    Wifi Events record included (wifi-events-transport-plan §5).

    A pure store write: on a deployed record a value that differs from the
    deployed transport makes the next sync a transport switch; the deployed
    value cancels a pending one. Answers with the Wifi Events state payload
    for the events record and with the device's config payload otherwise.
    """

    hub = await runtime._async_resolve_hub_from_data(hass, runtime._ws_hub_selector(msg))
    if hub is None:
        connection.send_error(msg["id"], "not_found", "Could not resolve Sofabaton hub")
        return
    transport = normalize_wifi_transport(msg.get("transport"))
    mqtt_available = _hub_mqtt_available(hass, hub)
    if transport == WIFI_TRANSPORT_MQTT and not mqtt_available:
        connection.send_error(
            msg["id"],
            "mqtt_unavailable",
            "MQTT transport needs an X2 hub and the MQTT integration",
        )
        return
    store = await runtime._async_get_command_config_store(hass)
    device_key = str(msg.get("device_key") or "")
    try:
        await store.async_set_requested_transport(hub.entry_id, device_key, transport)
    except KeyError:
        connection.send_error(msg["id"], "not_found", "Could not resolve Wifi Device")
        return
    if is_wifi_events_device_key(device_key):
        connection.send_result(msg["id"], _wifi_events_state_payload(hass, store, hub))
        return
    roku_listen_port = runtime._resolve_roku_listen_port(hass, hub.entry_id)
    payload = await store.async_get_hub_config(
        hub.entry_id, device_key=device_key, roku_listen_port=roku_listen_port
    )
    payload["mqtt_available"] = mqtt_available
    payload["transport_switch_pending"] = wifi_transport_switch_pending(
        payload, mqtt_available=mqtt_available
    )
    payload.update(_build_wifi_device_sync_payload(hub, payload, device_key=device_key))
    connection.send_result(msg["id"], payload)


# Only the binding the user saw and the activities being taken. Never
# replace another device's entire configuration with the editor's copy.
_BUTTON_TAKEOVERS = [{
    vol.Required("device_key"): str,
    vol.Required("model"): int,
    vol.Required("slot"): int,
    vol.Required("name"): str,
    vol.Required("button"): str,
    vol.Required("leg"): str,
    vol.Required("paired"): bool,
    vol.Required("favorite"): bool,
    vol.Required("activities"): [str],
    vol.Required("shared"): [str],
    vol.Required("kept"): [str],
}]


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/command_config/set",
        vol.Optional("entity_id"): cv.entity_id,
        vol.Optional("entry_id"): str,
        vol.Optional("button_takeovers"): _BUTTON_TAKEOVERS,
        vol.Required("commands"): list,
        vol.Optional("device_key"): str,
        vol.Optional("power_on_command_id"): int,
        vol.Optional("power_off_command_id"): int,
    }
)
@websocket_api.async_response
async def _ws_set_command_config(hass: HomeAssistant, connection, msg: dict[str, Any]) -> None:
    hub = await runtime._async_resolve_hub_from_data(hass, runtime._ws_hub_selector(msg))
    if hub is None:
        connection.send_error(msg["id"], "not_found", "Could not resolve Sofabaton hub")
        return
    if is_wifi_events_device_key(msg.get("device_key")):
        # The Wifi Events record is mutated only through the narrow
        # wifi_event/* endpoints — a wholesale slot-list write could
        # corrupt slot order (callback URLs embed slot indices).
        connection.send_error(msg["id"], "reserved_device", "Use the wifi_event endpoints for the Wifi Events device")
        return

    store = await runtime._async_get_command_config_store(hass)
    roku_listen_port = runtime._resolve_roku_listen_port(hass, hub.entry_id)
    try:
        existing = await store.async_get_hub_config(
            hub.entry_id, device_key=msg.get("device_key"), roku_listen_port=roku_listen_port
        )
    except KeyError:
        existing = {}
    if existing.get("model") == 2:
        # An upgraded device keeps its commands in the new model; a card
        # still on the 10-slot editor would write fields no sync reads.
        connection.send_error(msg["id"], "upgraded_device", "This Wifi Device is upgraded; reload the card")
        return

    try:
        payload = await store.async_set_hub_commands(
            hub.entry_id,
            msg["commands"],
            device_key=msg.get("device_key"),
            roku_listen_port=roku_listen_port,
            power_on_command_id=msg.get("power_on_command_id"),
            power_off_command_id=msg.get("power_off_command_id"),
            button_takeovers=msg.get("button_takeovers", ()),
            activity_labels=_referenced_activity_labels(hub, msg["commands"]),
        )
    except ValueError as err:
        connection.send_error(msg["id"], str(err), "Button assignment changed. Reload the device.")
        return
    connection.send_result(msg["id"], payload)


def _referenced_activity_labels(hub: Any, commands: Any) -> dict[str, str]:
    """The names of every activity the commands reference, as the user saw
    them. Deploy-time validation compares this snapshot against a fresh hub
    read to catch hub-side id reuse (delete + recreate) between save and
    sync."""

    referenced_activity_keys: set[str] = set()
    for slot in commands if isinstance(commands, list) else []:
        if not isinstance(slot, dict):
            continue
        # Mirror the deploy-side rule: a slot's activities list only counts
        # for favorites and hard-button bindings (orphaned lists are ignored).
        slot_activities_active = bool(slot.get("add_as_favorite")) or bool(
            str(slot.get("hard_button") or "").strip()
        )
        raw_activities = slot.get("activities")
        if slot_activities_active and isinstance(raw_activities, list):
            referenced_activity_keys.update(
                str(act) for act in raw_activities if str(act).strip()
            )
        raw_input_activity_id = str(slot.get("input_activity_id") or "").strip()
        if raw_input_activity_id:
            referenced_activity_keys.add(raw_input_activity_id)
    activity_labels: dict[str, str] = {}
    for activity_key in referenced_activity_keys:
        try:
            activity_id = int(activity_key)
        except (TypeError, ValueError):
            continue
        entry = hub.activities.get(activity_id)
        if isinstance(entry, dict):
            name = str(entry.get("name") or "").strip()
            if name:
                activity_labels[activity_key] = name
    return activity_labels


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/command_config/set_model",
        vol.Optional("entity_id"): cv.entity_id,
        vol.Optional("entry_id"): str,
        vol.Required("device_key"): str,
        vol.Optional("button_takeovers"): _BUTTON_TAKEOVERS,
        vol.Required("commands"): list,
        vol.Optional("power_on_command_id"): int,
        vol.Optional("power_off_command_id"): int,
        vol.Optional("restored_slots"): [int],
    }
)
@websocket_api.async_response
async def _ws_set_command_model(hass: HomeAssistant, connection, msg: dict[str, Any]) -> None:
    """Save the commands of an upgraded (one-record-per-command) Wifi
    Device, in display order (redesign plan R4a). A command without a slot
    gets one; the reply is the device payload with the slots it got.
    ``restored_slots`` names the slots an undone removal puts back."""

    hub = await runtime._async_resolve_hub_from_data(hass, runtime._ws_hub_selector(msg))
    if hub is None:
        connection.send_error(msg["id"], "not_found", "Could not resolve Sofabaton hub")
        return
    commands = [row for row in msg["commands"] if isinstance(row, dict)]
    try:
        for row in commands:
            # One record per command: no twin to make room for, so a name
            # may fill the hub's label (the card allows the same).
            row["name"] = _validate_wifi_name_for_hub(
                hub, row.get("name"), field_name="name", max_len=wifi_model.HUB_LABEL_WIDTH
            )
    except ValueError as err:
        connection.send_error(msg["id"], "invalid_format", str(err))
        return
    store = await runtime._async_get_command_config_store(hass)
    try:
        payload = await store.async_set_wifi_model(
            hub.entry_id,
            msg["device_key"],
            commands,
            power_on_command_id=msg.get("power_on_command_id"),
            power_off_command_id=msg.get("power_off_command_id"),
            restored_slots=msg.get("restored_slots") or (),
            button_takeovers=msg.get("button_takeovers", ()),
            activity_labels=_referenced_activity_labels(hub, commands),
            roku_listen_port=runtime._resolve_roku_listen_port(hass, hub.entry_id),
        )
    except KeyError:
        connection.send_error(msg["id"], "not_found", "Could not resolve Wifi Device")
        return
    except ValueError as err:
        code = str(err)
        messages = {
            "reserved_device": "Use the wifi_event endpoints for the Wifi Events device",
            "not_upgraded": "This Wifi Device still uses the 10-slot layout",
            "button_changed": "Button assignment changed. Reload the device.",
            "upgrade_required": "Upgrade the other device before replacing this button.",
            "too_many_commands": "A Wifi Device holds up to 50 commands",
        }
        connection.send_error(msg["id"], code, messages.get(code, code))
        return
    connection.send_result(msg["id"], payload)


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/hub_event_actions/get",
        vol.Optional("entity_id"): cv.entity_id,
        vol.Optional("entry_id"): str,
    }
)
@websocket_api.async_response
async def _ws_get_hub_event_actions(hass: HomeAssistant, connection, msg: dict[str, Any]) -> None:
    hub = await runtime._async_resolve_hub_from_data(hass, runtime._ws_hub_selector(msg))
    if hub is None:
        connection.send_error(msg["id"], "not_found", "Could not resolve Sofabaton hub")
        return

    store = await runtime._async_get_command_config_store(hass)
    connection.send_result(
        msg["id"],
        {
            "actions": store.get_hub_event_actions(hub.entry_id),
            "activity_actions": store.get_activity_event_actions(hub.entry_id),
        },
    )


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/hub_event_actions/set",
        vol.Optional("entity_id"): cv.entity_id,
        vol.Optional("entry_id"): str,
        vol.Required("actions"): dict,
        vol.Optional("activity_actions"): dict,
    }
)
@websocket_api.async_response
async def _ws_set_hub_event_actions(hass: HomeAssistant, connection, msg: dict[str, Any]) -> None:
    hub = await runtime._async_resolve_hub_from_data(hass, runtime._ws_hub_selector(msg))
    if hub is None:
        connection.send_error(msg["id"], "not_found", "Could not resolve Sofabaton hub")
        return

    store = await runtime._async_get_command_config_store(hass)
    actions = await store.async_set_hub_event_actions(
        hub.entry_id, normalize_hub_event_actions(msg["actions"])
    )
    if "activity_actions" in msg:
        activity_actions = normalize_activity_event_actions(msg["activity_actions"])
        if hub.activities_ready and hub.activities:
            # Ids the hub no longer knows never make it into the store; the
            # burst-time prune covers ids that disappear later.
            valid = {str(int(act_id)) for act_id in hub.activities}
            activity_actions = {
                key: entry
                for key, entry in activity_actions.items()
                if key in valid
            }
        activity_actions = await store.async_set_activity_event_actions(
            hub.entry_id, activity_actions
        )
    else:
        activity_actions = store.get_activity_event_actions(hub.entry_id)
    connection.send_result(
        msg["id"], {"actions": actions, "activity_actions": activity_actions}
    )


async def _matter_events_payload(hass: HomeAssistant, hub: Any) -> dict[str, Any]:
    store = await runtime._async_get_command_config_store(hass)
    view = hub.matter_events_view() if hasattr(hub, "matter_events_view") else {"available": False}
    return {**view, "actions": store.get_matter_event_actions(hub.entry_id)}


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/matter_events/get",
        vol.Optional("entity_id"): cv.entity_id,
        vol.Optional("entry_id"): str,
    }
)
@websocket_api.async_response
async def _ws_get_matter_events(hass: HomeAssistant, connection, msg: dict[str, Any]) -> None:
    """The X2's Matter buttons for the Events subtab (matter-events-plan D5)."""

    hub = await runtime._async_resolve_hub_from_data(hass, runtime._ws_hub_selector(msg))
    if hub is None:
        connection.send_error(msg["id"], "not_found", "Could not resolve Sofabaton hub")
        return
    connection.send_result(msg["id"], await _matter_events_payload(hass, hub))


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/matter_events/set",
        vol.Optional("entity_id"): cv.entity_id,
        vol.Optional("entry_id"): str,
        vol.Optional("actions"): dict,
        # The Matter device this hub's buttons are, when its Matter record
        # did not settle it; an empty string forgets the choice.
        vol.Optional("device_id"): str,
    }
)
@websocket_api.async_response
async def _ws_set_matter_events(hass: HomeAssistant, connection, msg: dict[str, Any]) -> None:
    hub = await runtime._async_resolve_hub_from_data(hass, runtime._ws_hub_selector(msg))
    if hub is None:
        connection.send_error(msg["id"], "not_found", "Could not resolve Sofabaton hub")
        return
    store = await runtime._async_get_command_config_store(hass)
    if "actions" in msg:
        await store.async_set_matter_event_actions(hub.entry_id, normalize_matter_event_actions(msg["actions"]))
    if "device_id" in msg:
        await store.async_set_matter_device_choice(hub.entry_id, msg["device_id"] or None)
        if hasattr(hub, "_async_refresh_matter_link"):
            await hub._async_refresh_matter_link()
    connection.send_result(msg["id"], await _matter_events_payload(hass, hub))


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/command_sync/progress",
        vol.Optional("entity_id"): cv.entity_id,
        vol.Optional("entry_id"): str,
        vol.Optional("device_key"): str,
    }
)
@websocket_api.async_response
async def _ws_get_command_sync_progress(hass: HomeAssistant, connection, msg: dict[str, Any]) -> None:
    hub = await runtime._async_resolve_hub_from_data(hass, runtime._ws_hub_selector(msg))
    if hub is None:
        connection.send_error(msg["id"], "not_found", "Could not resolve Sofabaton hub")
        return

    store = await runtime._async_get_command_config_store(hass)
    roku_listen_port = runtime._resolve_roku_listen_port(hass, hub.entry_id)
    device_key = str(msg.get("device_key") or "").strip()
    try:
        payload = await store.async_get_hub_config(
            hub.entry_id,
            device_key=device_key or None,
            roku_listen_port=roku_listen_port,
        )
    except KeyError:
        connection.send_error(msg["id"], "not_found", "Could not resolve Wifi Device")
        return
    connection.send_result(
        msg["id"],
        _build_wifi_device_sync_payload(hub, payload, device_key=str(payload.get("device_key") or device_key or "")),
    )


def _send_sync_failure(connection, msg_id: int, err: BaseException) -> None:
    """Answer a failed Wifi sync with its code and one concise sentence; the
    detail is in the log (the deploy logs it when it stops)."""

    code, message = wifi_sync_failure(err)
    connection.send_error(msg_id, code, message)


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/command_sync/run",
        vol.Optional("entity_id"): cv.entity_id,
        vol.Optional("entry_id"): str,
        vol.Required("device_key"): str,
    }
)
@websocket_api.async_response
@runtime._hub_write_ws(persist=False)
async def _ws_run_command_sync(hass: HomeAssistant, connection, msg: dict[str, Any]) -> None:
    """Deploy one Wifi Device's staged config: the control panel's Sync.

    The sync_command_config action does the same for automations. This
    answers a failure with a code the panel shows in its dock, so a failed
    sync never surfaces as Home Assistant's own error toast; a busy hub
    answers ``busy`` before this runs.
    """

    hub = await runtime._async_resolve_hub_from_data(hass, runtime._ws_hub_selector(msg))
    if hub is None:
        connection.send_error(msg["id"], "not_found", "Could not resolve Sofabaton hub")
        return
    store = await runtime._async_get_command_config_store(hass)
    roku_listen_port = runtime._resolve_roku_listen_port(hass, hub.entry_id)
    device_key = str(msg.get("device_key") or "").strip()
    try:
        payload = await store.async_get_hub_config(
            hub.entry_id,
            device_key=device_key,
            roku_listen_port=roku_listen_port,
        )
    except KeyError:
        connection.send_error(msg["id"], "not_found", "Could not resolve Wifi Device")
        return
    try:
        result = await hub.async_sync_command_config(
            command_payload=payload,
            request_port=roku_listen_port,
            device_key=str(payload.get("device_key") or device_key),
            device_name=str(payload.get("device_name") or "").strip() or "Home Assistant",
        )
    except Exception as err:  # noqa: BLE001 - every failure answers with a code
        if not isinstance(err, HomeAssistantError):
            _LOGGER.exception("[%s] Wifi Commands sync raised", hub.entry_id)
        _send_sync_failure(connection, msg["id"], err)
        return
    connection.send_result(msg["id"], result if isinstance(result, dict) else {})


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/command_config/upgrade_plan",
        vol.Optional("entity_id"): cv.entity_id,
        vol.Optional("entry_id"): str,
        vol.Required("device_key"): str,
    }
)
@websocket_api.async_response
@runtime._hub_write_ws(persist=False)
async def _ws_plan_command_device_upgrade(hass: HomeAssistant, connection, msg: dict[str, Any]) -> None:
    """The upgrade preview of a 10-slot Wifi Device (redesign plan 4.2):
    what the upgrade removes from the hub, what it keeps and why, and how
    presses show in the Wifi Commands sensor afterwards. A device on the hub
    is read fresh (one read per activity), so this holds the hub."""

    hub = await runtime._async_resolve_hub_from_data(hass, runtime._ws_hub_selector(msg))
    if hub is None:
        connection.send_error(msg["id"], "not_found", "Could not resolve Sofabaton hub")
        return
    try:
        preview = await hub.async_plan_wifi_upgrade(str(msg.get("device_key") or "").strip())
    except KeyError:
        connection.send_error(msg["id"], "not_found", "Could not resolve Wifi Device")
        return
    except Exception as err:  # noqa: BLE001 - every failure answers with a code
        if not isinstance(err, HomeAssistantError):
            _LOGGER.exception("[%s] Wifi Device upgrade preview raised", hub.entry_id)
        _send_sync_failure(connection, msg["id"], err)
        return
    connection.send_result(msg["id"], preview)


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/command_config/upgrade",
        vol.Optional("entity_id"): cv.entity_id,
        vol.Optional("entry_id"): str,
        vol.Required("device_key"): str,
        vol.Optional("source_fingerprint"): str,
        vol.Optional("names"): {str: str},
    }
)
@websocket_api.async_response
@runtime._hub_write_ws(persist=False)
async def _ws_upgrade_command_device(hass: HomeAssistant, connection, msg: dict[str, Any]) -> None:
    """Upgrade a 10-slot Wifi Device after the user confirmed its preview
    (``source_fingerprint`` from it: a device changed since is refused).
    ``names`` maps the id of a command a long press becomes to its name.
    A deployed device is synced at once; that sync's outcome is in the
    result (``sync``), the upgrade stands either way."""

    hub = await runtime._async_resolve_hub_from_data(hass, runtime._ws_hub_selector(msg))
    if hub is None:
        connection.send_error(msg["id"], "not_found", "Could not resolve Sofabaton hub")
        return
    try:
        result = await hub.async_upgrade_wifi_device(
            str(msg.get("device_key") or "").strip(),
            request_port=runtime._resolve_roku_listen_port(hass, hub.entry_id),
            source_fingerprint=msg.get("source_fingerprint"),
            names=msg.get("names"),
        )
    except KeyError:
        connection.send_error(msg["id"], "not_found", "Could not resolve Wifi Device")
        return
    except Exception as err:  # noqa: BLE001 - every failure answers with a code
        if not isinstance(err, HomeAssistantError):
            _LOGGER.exception("[%s] Wifi Device upgrade raised", hub.entry_id)
        _send_sync_failure(connection, msg["id"], err)
        return
    connection.send_result(msg["id"], result)


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/command_config/delivery",
        vol.Optional("entity_id"): cv.entity_id,
        vol.Optional("entry_id"): str,
        vol.Required("device_key"): str,
    }
)
@websocket_api.async_response
async def _ws_get_wifi_delivery(hass: HomeAssistant, connection, msg: dict[str, Any]) -> None:
    """How presses of one Wifi Device reach Home Assistant: the deployed
    transport, what the hub calls (the listener's address and port, or Home
    Assistant's broker), the hub's own address and the last delivery check.
    A device still on the removed X2 "Direct" webhook reports no transport:
    nothing reaches Home Assistant until its next Sync replaces it."""

    hub = await runtime._async_resolve_hub_from_data(hass, runtime._ws_hub_selector(msg))
    if hub is None:
        connection.send_error(msg["id"], "not_found", "Could not resolve Sofabaton hub")
        return
    store = await runtime._async_get_command_config_store(hass)
    roku_listen_port = runtime._resolve_roku_listen_port(hass, hub.entry_id)
    device_key = str(msg.get("device_key") or "")
    try:
        payload = await store.async_get_hub_config(
            hub.entry_id, device_key=device_key, roku_listen_port=roku_listen_port
        )
    except KeyError:
        connection.send_error(msg["id"], "not_found", "Could not resolve Wifi Device")
        return
    deployed = isinstance(payload.get("deployed_device_id"), int)
    transport = (
        normalize_deployed_transport(payload.get("deployed_transport")) if deployed else None
    )
    if transport == WIFI_TRANSPORT_LEGACY_WEBHOOK:
        transport = None
    target = ""
    if transport == WIFI_TRANSPORT_MQTT:
        broker = hub_mqtt_link.ha_mqtt_broker(hass)
        target = f"{broker['host']}:{broker['port']}" if broker and broker["host"] else ""
    elif transport == WIFI_TRANSPORT_HTTP:
        address = await hass.async_add_executor_job(hub.local_address_in_use)
        port = payload.get("deployed_request_port") or roku_listen_port
        target = f"http://{address}:{int(port)}"
    connection.send_result(
        msg["id"],
        {
            "device_key": str(payload.get("device_key") or device_key),
            "transport": transport,
            "target": target,
            "hub_ip": str(getattr(hub, "host", "") or ""),
            "delivery": payload.get("delivery"),
        },
    )


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/command_config/test_delivery",
        vol.Optional("entity_id"): cv.entity_id,
        vol.Optional("entry_id"): str,
        vol.Required("device_key"): str,
    }
)
@websocket_api.async_response
@runtime._hub_write_ws(persist=False)
async def _ws_test_wifi_delivery(hass: HomeAssistant, connection, msg: dict[str, Any]) -> None:
    """ "Test again": press slot 1 of a deployed Wifi Device (no Action
    runs) and answer with the delivery check, also stored on the device."""

    hub = await runtime._async_resolve_hub_from_data(hass, runtime._ws_hub_selector(msg))
    if hub is None:
        connection.send_error(msg["id"], "not_found", "Could not resolve Sofabaton hub")
        return
    try:
        delivery = await hub.async_test_wifi_delivery(str(msg.get("device_key") or ""))
    except KeyError:
        connection.send_error(msg["id"], "not_found", "No deployed Wifi Device to test")
        return
    except HomeAssistantError as err:
        _send_sync_failure(connection, msg["id"], err)
        return
    connection.send_result(msg["id"], delivery)


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/hub_mqtt/status",
        vol.Optional("entity_id"): cv.entity_id,
        vol.Optional("entry_id"): str,
    }
)
@websocket_api.async_response
async def _ws_get_hub_mqtt_status(hass: HomeAssistant, connection, msg: dict[str, Any]) -> None:
    """Both ends of an X2's MQTT broker link (Home Assistant's MQTT
    connection and the hub's own), plus what the broker setup form
    prefills. Never a password."""

    hub = await runtime._async_resolve_hub_from_data(hass, runtime._ws_hub_selector(msg))
    if hub is None:
        connection.send_error(msg["id"], "not_found", "Could not resolve Sofabaton hub")
        return
    connection.send_result(msg["id"], await hub_mqtt_link.async_broker_link_state(hass, hub))


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/hub_mqtt/setup",
        vol.Optional("entity_id"): cv.entity_id,
        vol.Optional("entry_id"): str,
        vol.Required("host"): str,
        vol.Required("port"): vol.All(int, vol.Range(min=1, max=65535)),
        vol.Optional("use_ha_login", default=True): bool,
        vol.Optional("username"): str,
        vol.Optional("password"): str,
    }
)
@websocket_api.async_response
@runtime._hub_write_ws(persist=False)
async def _ws_set_hub_mqtt_broker(hass: HomeAssistant, connection, msg: dict[str, Any]) -> None:
    """Point an X2 at an MQTT broker (replaces whatever broker it had; the
    hub cannot report the old one) and answer with its verdict and the
    link state after it. The login is Home Assistant's own MQTT login
    unless ``use_ha_login`` is off; the password is never stored."""

    hub = await runtime._async_resolve_hub_from_data(hass, runtime._ws_hub_selector(msg))
    if hub is None:
        connection.send_error(msg["id"], "not_found", "Could not resolve Sofabaton hub")
        return
    if getattr(hub, "version", None) != HUB_VERSION_X2:
        connection.send_error(msg["id"], "not_supported", "Only an X2 hub has a broker setting")
        return
    try:
        connected = await hub_mqtt_link.async_point_hub_at_broker(
            hass,
            hub,
            host=str(msg.get("host") or ""),
            port=int(msg["port"]),
            username=msg.get("username"),
            password=msg.get("password"),
            use_ha_login=bool(msg.get("use_ha_login", True)),
        )
    except HubMqttValidationError as err:
        connection.send_error(msg["id"], err.code, str(err))
        return
    except ValueError:
        connection.send_error(msg["id"], "invalid_format", "Invalid broker settings")
        return
    if connected is None:
        connection.send_error(msg["id"], "hub_no_answer", "The hub gave no answer to the broker setup")
        return
    connection.send_result(
        msg["id"],
        {"connected": connected, **await hub_mqtt_link.async_broker_link_state(hass, hub)},
    )


def _hub_mqtt_available(hass: HomeAssistant, hub: Any) -> bool:
    """Whether the create flow may offer the MQTT transport for this hub.

    Delegates to the hub (X2 + MQTT integration loaded + a REAL hub MAC
    known — manually-added hubs carry a synthetic MAC until mDNS
    identifies them, and the press topic needs the real one). Whether
    the hub actually reaches a broker stays unknowable (F7) and is the
    user's responsibility.
    """

    del hass  # the hub checks its own hass reference
    checker = getattr(hub, "wifi_mqtt_available", None)
    if not callable(checker):
        return False
    return bool(checker())


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/command_devices/list",
        vol.Optional("entity_id"): cv.entity_id,
        vol.Optional("entry_id"): str,
    }
)
@websocket_api.async_response
async def _ws_list_command_devices(hass: HomeAssistant, connection, msg: dict[str, Any]) -> None:
    hub = await runtime._async_resolve_hub_from_data(hass, runtime._ws_hub_selector(msg))
    if hub is None:
        connection.send_error(msg["id"], "not_found", "Could not resolve Sofabaton hub")
        return

    store = await runtime._async_get_command_config_store(hass)
    roku_listen_port = runtime._resolve_roku_listen_port(hass, hub.entry_id)
    devices = await store.async_list_hub_devices(hub.entry_id, roku_listen_port=roku_listen_port)
    payload = []
    for device in devices:
        device_key = str(device.get("device_key") or "")
        # Presentation-layer filter ONLY (never in the store): the reserved
        # Wifi Events record has its own UI (activity editor + Events tab)
        # and must not appear in the Wifi Devices list. max_devices already
        # matches — the store cap counts user devices only.
        if is_wifi_events_device_key(device_key):
            continue
        payload.append({
            **device,
            **_build_wifi_device_sync_payload(hub, device, device_key=device_key),
        })
    connection.send_result(
        msg["id"],
        {
            "devices": payload,
            "max_devices": MAX_WIFI_DEVICES,
            "mqtt_available": _hub_mqtt_available(hass, hub),
        },
    )


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/command_device/create",
        vol.Optional("entity_id"): cv.entity_id,
        vol.Optional("entry_id"): str,
        vol.Required("device_name"): str,
        vol.Optional("transport"): str,
    }
)
@websocket_api.async_response
async def _ws_create_command_device(hass: HomeAssistant, connection, msg: dict[str, Any]) -> None:
    hub = await runtime._async_resolve_hub_from_data(hass, runtime._ws_hub_selector(msg))
    if hub is None:
        connection.send_error(msg["id"], "not_found", "Could not resolve Sofabaton hub")
        return
    try:
        device_name = _validate_wifi_name_for_hub(hub, msg.get("device_name"), field_name="device_name")
    except ValueError as err:
        connection.send_error(msg["id"], "invalid_format", str(err))
        return
    requested_transport = normalize_wifi_transport(msg.get("transport"))
    if requested_transport == WIFI_TRANSPORT_MQTT and not _hub_mqtt_available(hass, hub):
        connection.send_error(
            msg["id"],
            "mqtt_unavailable",
            "MQTT transport needs an X2 hub and the MQTT integration",
        )
        return
    store = await runtime._async_get_command_config_store(hass)
    roku_listen_port = runtime._resolve_roku_listen_port(hass, hub.entry_id)
    try:
        payload = await store.async_create_hub_device(
            hub.entry_id,
            device_name,
            roku_listen_port=roku_listen_port,
            # A new device starts on the one-record-per-command model with
            # no commands (Wifi Commands redesign R4c).
            model=wifi_model.WIFI_MODEL,
        )
    except ValueError as err:
        connection.send_error(msg["id"], "invalid_format", str(err))
        return
    if requested_transport == WIFI_TRANSPORT_MQTT:
        await store.async_set_requested_transport(
            hub.entry_id, str(payload.get("device_key") or ""), requested_transport
        )
        payload = dict(payload)
        payload["requested_transport"] = requested_transport
    connection.send_result(msg["id"], payload)


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/command_device/delete",
        vol.Optional("entity_id"): cv.entity_id,
        vol.Optional("entry_id"): str,
        vol.Required("device_key"): str,
    }
)
@websocket_api.async_response
@runtime._hub_write_ws()
async def _ws_delete_command_device(hass: HomeAssistant, connection, msg: dict[str, Any]) -> None:
    hub = await runtime._async_resolve_hub_from_data(hass, runtime._ws_hub_selector(msg))
    if hub is None:
        connection.send_error(msg["id"], "not_found", "Could not resolve Sofabaton hub")
        return
    if is_wifi_events_device_key(msg.get("device_key")):
        # The Wifi Events device is removed automatically when its last
        # event is deleted (zero-slot sync) — never through this endpoint.
        connection.send_error(msg["id"], "reserved_device", "The Wifi Events device cannot be deleted here")
        return
    store = await runtime._async_get_command_config_store(hass)
    roku_listen_port = runtime._resolve_roku_listen_port(hass, hub.entry_id)
    try:
        payload = await store.async_get_hub_config(
            hub.entry_id,
            device_key=msg["device_key"],
            roku_listen_port=roku_listen_port,
        )
    except KeyError:
        connection.send_error(msg["id"], "not_found", "Could not resolve Wifi Device")
        return

    deleted_hub_device = False
    deployed_device_id = payload.get("deployed_device_id")
    deployed_commands_hash = str(payload.get("deployed_commands_hash") or "").strip()
    if isinstance(deployed_device_id, int):
        result = await hub.async_delete_device(deployed_device_id, sync_remotes=True)
        deleted_hub_device = bool(result)
    if not deleted_hub_device:
        try:
            snapshot = await hub._async_refresh_devices_snapshot()
        except TimeoutError as err:
            connection.send_error(msg["id"], "timeout", str(err))
            return
        stored_devices = await store.async_list_hub_devices(hub.entry_id, roku_listen_port=roku_listen_port)
        matches, ambiguous = hub._match_managed_wifi_devices(
            managed_devices=hub._managed_wifi_devices(snapshot),
            stored_devices=stored_devices,
            device_key=msg["device_key"],
            deployed_device_id=deployed_device_id,
            deployed_commands_hash=deployed_commands_hash,
            commands_hash=str(payload.get("commands_hash") or ""),
        )
        if ambiguous:
            connection.send_error(
                msg["id"],
                "ambiguous",
                "Could not safely identify existing Wifi Device on hub",
            )
            return
        if not matches and isinstance(deployed_device_id, int):
            # The first delete landed although it reported no success.
            deleted_hub_device = True
        for managed_device_id, _managed_key, _managed_hash, _brand in matches:
            result = await hub.async_delete_device(managed_device_id, sync_remotes=True)
            deleted_hub_device = bool(result)
            if deleted_hub_device:
                break
        if matches and not deleted_hub_device:
            # The device is still on the hub: keep the record so its presses
            # still resolve and the user can retry the delete.
            connection.send_error(
                msg["id"],
                "delete_failed",
                "The hub did not confirm deletion of the Wifi Device",
            )
            return
    deleted_config = await store.async_delete_hub_device(hub.entry_id, msg["device_key"])
    if (
        hub.roku_server_enabled
        and (deleted_hub_device or not wifi_device_requires_listener(payload))
        and not await _async_wifi_listener_needed(hass, hub.entry_id)
    ):
        await hub.async_set_roku_server_enabled(False)
    await hub.async_update_wifi_mqtt_ingress()
    connection.send_result(msg["id"], {"deleted_config": deleted_config, "deleted_hub_device": deleted_hub_device})


# ── Wifi Events WS endpoints (docs/internal/wifi-events-plan.md §4/§5) ──
#
# The narrow mutation surface for the reserved `haevents` record. Creating
# an event only stages it in the store; the deploy is deferred to the
# activity editor's Sync press (W7), and delete deploys the reset at once.


def _wifi_events_state_payload(
    hass: HomeAssistant, store: CommandConfigStore, hub: Any
) -> dict[str, Any]:
    """Events plus record-level sync state (W7: the frontend defers all
    deploys to the Sync press and needs to know whether phase 1 — the
    events-record deploy — is required).

    ``record_needs_sync`` compares the record's live hash against its
    deployed hash; because the listen port is hashed
    (``compute_commands_hash``), it MUST be computed against the entry's
    resolved port — the default would flag every non-default-port hub as
    permanently needing a sync and trip a spurious phase-1 deploy on every
    activity Sync. A pending delivery switch (wifi-events-transport-plan
    §2) is a sync reason of its own and is folded in here, where MQTT
    availability is known.
    """

    entry_id = hub.entry_id
    record_state = store.wifi_events_record_state(
        entry_id, roku_listen_port=runtime._resolve_roku_listen_port(hass, entry_id)
    )
    mqtt_available = _hub_mqtt_available(hass, hub)
    transport_switch_pending = bool(record_state.get("exists")) and wifi_transport_switch_pending(
        {
            "deployed_device_id": record_state.get("device_id"),
            "requested_transport": record_state.get("requested_transport"),
            "deployed_transport": record_state.get("deployed_transport"),
        },
        mqtt_available=mqtt_available,
    )
    return {
        "events": store.list_wifi_events(entry_id),
        "record_needs_sync": bool(record_state.get("record_needs_sync")) or transport_switch_pending,
        "device_id": record_state.get("device_id"),
        "slot_count": record_state.get("slot_count"),
        # The layout (one record per event once upgraded), its cap, and
        # whether the record can be upgraded (plan 4.6).
        "model": record_state.get("model"),
        "capacity": record_state.get("capacity"),
        "upgrade_available": bool(record_state.get("upgrade_available")),
        "requested_transport": record_state.get("requested_transport"),
        "deployed_transport": record_state.get("deployed_transport"),
        "transport_switch_pending": transport_switch_pending,
        "mqtt_available": mqtt_available,
        "delivery": record_state.get("delivery"),
    }


async def _default_wifi_events_transport(
    hass: HomeAssistant, store: CommandConfigStore, hub: Any
) -> str:
    """The desired transport for a Wifi Events record created now (D1).

    HTTP, unless this hub already has a user Wifi Device deployed over
    MQTT: the user went through the create flow's broker hint and chose
    MQTT for this hub knowingly, so the events device follows. The MQTT
    integration being loaded alone proves nothing about the hub being
    pointed at the broker, so it never decides this on its own.
    """

    if not _hub_mqtt_available(hass, hub):
        return WIFI_TRANSPORT_HTTP
    for device in await store.async_list_hub_devices(hub.entry_id):
        if is_wifi_events_device_key(device.get("device_key")):
            continue
        if normalize_wifi_transport(device.get("deployed_transport")) == WIFI_TRANSPORT_MQTT and (
            isinstance(device.get("deployed_device_id"), int)
            or str(device.get("deployed_commands_hash") or "").strip()
        ):
            return WIFI_TRANSPORT_MQTT
    return WIFI_TRANSPORT_HTTP


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/wifi_event/list",
        vol.Optional("entity_id"): cv.entity_id,
        vol.Optional("entry_id"): str,
    }
)
@websocket_api.async_response
async def _ws_list_wifi_events(hass: HomeAssistant, connection, msg: dict[str, Any]) -> None:
    hub = await runtime._async_resolve_hub_from_data(hass, runtime._ws_hub_selector(msg))
    if hub is None:
        connection.send_error(msg["id"], "not_found", "Could not resolve Sofabaton hub")
        return
    store = await runtime._async_get_command_config_store(hass)
    connection.send_result(msg["id"], _wifi_events_state_payload(hass, store, hub))


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/wifi_event/create",
        vol.Optional("entity_id"): cv.entity_id,
        vol.Optional("entry_id"): str,
        vol.Required("name"): str,
    }
)
@websocket_api.async_response
async def _ws_create_wifi_event(hass: HomeAssistant, connection, msg: dict[str, Any]) -> None:
    hub = await runtime._async_resolve_hub_from_data(hass, runtime._ws_hub_selector(msg))
    if hub is None:
        connection.send_error(msg["id"], "not_found", "Could not resolve Sofabaton hub")
        return
    try:
        name = _validate_wifi_name_for_hub(hub, msg.get("name"), field_name="name")
    except ValueError as err:
        connection.send_error(msg["id"], "invalid_format", str(err))
        return
    store = await runtime._async_get_command_config_store(hass)
    try:
        allocated = await store.async_allocate_wifi_event(
            hub.entry_id,
            name,
            # Seeds the record's desired transport only when this is the
            # hub's first event (the record is created here).
            requested_transport=await _default_wifi_events_transport(hass, store, hub),
        )
    except ValueError as err:
        code = str(err)
        messages = {
            "wifi_events_full": "Wifi Events are at their limit",
            "wifi_events_full_upgrade": (
                "Wifi Events are at their limit of 25; upgrading Wifi Events raises it to 100"
            ),
            "wifi_events_pending_delete": (
                "A deleted Wifi Event is still being removed from the hub; "
                "sync the hub, then try again"
            ),
            "duplicate_name": "A Wifi Event with this name already exists",
            "empty_name": "name is required",
        }
        connection.send_error(msg["id"], code, messages.get(code, code))
        return

    # W7 full deferral: creation is a pure store allocation — NOTHING is
    # deployed here. The activity editor's Sync press runs the events-record
    # deploy as phase 1 (frontend orchestrates via wifi_event/sync) before
    # the activity writes. command_id is already law-derived (slot + 1);
    # device_id is the deployed id when the device exists, else None (the
    # frontend inserts a placeholder ref and rewrites it after phase 1).
    state = _wifi_events_state_payload(hass, store, hub)
    connection.send_result(
        msg["id"],
        {
            "event": {**allocated, "device_id": state.get("device_id")},
            **state,
        },
    )


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/wifi_event/delete",
        vol.Optional("entity_id"): cv.entity_id,
        vol.Optional("entry_id"): str,
        vol.Required("slot_index"): int,
    }
)
@websocket_api.async_response
@runtime._hub_write_ws(persist=False)
async def _ws_delete_wifi_event(hass: HomeAssistant, connection, msg: dict[str, Any]) -> None:
    hub = await runtime._async_resolve_hub_from_data(hass, runtime._ws_hub_selector(msg))
    if hub is None:
        connection.send_error(msg["id"], "not_found", "Could not resolve Sofabaton hub")
        return
    store = await runtime._async_get_command_config_store(hass)
    # Reset-in-place — never compacts (callback URLs embed slot indices).
    deleted = await store.async_reset_wifi_event_slot(hub.entry_id, msg["slot_index"])
    if not deleted:
        connection.send_error(msg["id"], "not_found", "No Wifi Event at this slot")
        return

    # Deploy the reset. Full-table writes mean a freed slot re-labels to
    # its "Command N" placeholder in place (slot indices stable); the LAST
    # event freed drops configured_slots to 0 and the existing zero-slot
    # branch removes the hub device + disables the listener only when
    # nothing else needs it. On failure the reset stays staged (sync
    # re-offers).
    roku_listen_port = runtime._resolve_roku_listen_port(hass, hub.entry_id)
    payload = await store.async_get_hub_config(
        hub.entry_id,
        device_key=WIFI_EVENTS_DEVICE_KEY,
        roku_listen_port=roku_listen_port,
    )
    try:
        result = await hub.async_sync_command_config(
            command_payload=payload,
            request_port=roku_listen_port,
            device_key=WIFI_EVENTS_DEVICE_KEY,
            device_name=str(payload.get("device_name") or ""),
        )
    except HomeAssistantError as err:
        _send_sync_failure(connection, msg["id"], err)
        return

    # Last event gone and the hub device removed -> drop the store record
    # too (user decision 2, plan §10). The listener guard already ran
    # inside the zero-slot branch (the device delete cascades all refs).
    if (
        int(payload.get("configured_slot_count") or 0) == 0
        and isinstance(result, dict)
        and result.get("wifi_device_id") is None
    ):
        await store.async_delete_hub_device(hub.entry_id, WIFI_EVENTS_DEVICE_KEY)
    elif payload.get("model") == 2:
        # One record per event: the sync above deleted the event's record
        # itself, its references going with it (plan 4.6).
        pass
    elif isinstance(result, dict) and isinstance(result.get("wifi_device_id"), int):
        # The sync re-labeled the freed slot's record to its placeholder
        # (full-table invariant keeps slot ids stable) — but references on
        # the hub only cascade on a REAL record delete. Delete the freed
        # record so favorites/bindings/macro-steps that pointed at the
        # event are cleaned up (the confirm dialog promises exactly this).
        # The sync above already retired any long records of the old
        # layout, moving their references onto this record first
        # (wifi-events-single-record-plan §3.3). Best-effort: on failure
        # the placeholder keeps the stale refs firing no-op callbacks until
        # the next full replace.
        try:
            short_id = int(msg["slot_index"]) + 1
            await hub.async_delete_wifi_event_records(
                device_id=int(result["wifi_device_id"]),
                command_ids=[short_id],
            )
        except Exception:  # pragma: no cover - cascade is best-effort
            _LOGGER.exception("[wifi_events] freed-slot record delete failed")
    connection.send_result(msg["id"], _wifi_events_state_payload(hass, store, hub))


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/wifi_event/sync",
        vol.Optional("entity_id"): cv.entity_id,
        vol.Optional("entry_id"): str,
    }
)
@websocket_api.async_response
@runtime._hub_write_ws(persist=False)
async def _ws_sync_wifi_events(hass: HomeAssistant, connection, msg: dict[str, Any]) -> None:
    """Retry the Wifi Events deploy without changing the store — the
    needs-sync affordance for a slot whose create/delete deploy failed."""

    hub = await runtime._async_resolve_hub_from_data(hass, runtime._ws_hub_selector(msg))
    if hub is None:
        connection.send_error(msg["id"], "not_found", "Could not resolve Sofabaton hub")
        return
    store = await runtime._async_get_command_config_store(hass)
    roku_listen_port = runtime._resolve_roku_listen_port(hass, hub.entry_id)
    try:
        payload = await store.async_get_hub_config(
            hub.entry_id,
            device_key=WIFI_EVENTS_DEVICE_KEY,
            roku_listen_port=roku_listen_port,
        )
    except KeyError:
        connection.send_error(msg["id"], "not_found", "No Wifi Events device")
        return
    try:
        await hub.async_sync_command_config(
            command_payload=payload,
            request_port=roku_listen_port,
            device_key=WIFI_EVENTS_DEVICE_KEY,
            device_name=str(payload.get("device_name") or ""),
        )
    except HomeAssistantError as err:
        _send_sync_failure(connection, msg["id"], err)
        return
    connection.send_result(msg["id"], _wifi_events_state_payload(hass, store, hub))


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/wifi_event/clear_all",
        vol.Optional("entity_id"): cv.entity_id,
        vol.Optional("entry_id"): str,
    }
)
@websocket_api.async_response
async def _ws_clear_all_wifi_events(hass: HomeAssistant, connection, msg: dict[str, Any]) -> None:
    """Drop the entire HA-side Wifi Events configuration, record included.

    The Events tab offers this only in the orphaned state: the hub-side
    device was deleted out-of-band (an app re-sync purge) and the deployed
    ownership was cleared by the reconcile pass, so there is nothing left
    on the hub to clean up. Guarded on that state; a record that still
    owns a deployed device must keep its config (the staged slots are what
    the callback runtime reads).
    """

    hub = await runtime._async_resolve_hub_from_data(hass, runtime._ws_hub_selector(msg))
    if hub is None:
        connection.send_error(msg["id"], "not_found", "Could not resolve Sofabaton hub")
        return
    store = await runtime._async_get_command_config_store(hass)
    record_state = store.wifi_events_record_state(
        hub.entry_id, roku_listen_port=runtime._resolve_roku_listen_port(hass, hub.entry_id)
    )
    if record_state.get("device_id") is not None:
        connection.send_error(
            msg["id"],
            "still_deployed",
            "The Wifi Events device is still deployed on the hub",
        )
        return
    # Whole-record delete mirrors the last-event branch of wifi_event/delete
    # (plan §10): the next event create re-creates a fresh record.
    await store.async_delete_hub_device(hub.entry_id, WIFI_EVENTS_DEVICE_KEY)
    connection.send_result(msg["id"], _wifi_events_state_payload(hass, store, hub))


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/wifi_event/set_action",
        vol.Optional("entity_id"): cv.entity_id,
        vol.Optional("entry_id"): str,
        vol.Required("slot_index"): int,
        # A Wifi Event has one action (wifi-events-single-record-plan).
        # Accepted for one release so a cached card keeps working; drop
        # it from the schema the release after.
        vol.Optional("press_type"): vol.In(["short", "long"]),
        vol.Required("action"): dict,
    }
)
@websocket_api.async_response
async def _ws_set_wifi_event_action(hass: HomeAssistant, connection, msg: dict[str, Any]) -> None:
    hub = await runtime._async_resolve_hub_from_data(hass, runtime._ws_hub_selector(msg))
    if hub is None:
        connection.send_error(msg["id"], "not_found", "Could not resolve Sofabaton hub")
        return
    store = await runtime._async_get_command_config_store(hass)
    if msg.get("press_type") == "long":
        # A cached card's long-press action has no home any more; never
        # let it overwrite the event's one action.
        connection.send_result(msg["id"], _wifi_events_state_payload(hass, store, hub))
        return
    # No re-deploy: the callback runtime reads the staged slot.
    updated = await store.async_set_wifi_event_action(
        hub.entry_id, msg["slot_index"], msg["action"]
    )
    if not updated:
        connection.send_error(msg["id"], "not_found", "No Wifi Event at this slot")
        return
    connection.send_result(msg["id"], _wifi_events_state_payload(hass, store, hub))


def _build_wifi_press_event(record: dict[str, Any] | None) -> dict[str, Any] | None:
    """Project a hub IP-command record into the small payload pushed to the card.

    The card only needs the bits required to label and dedupe a press;
    we deliberately drop the HTTP envelope (headers, body, source_ip,
    raw path) so the WS frame stays tiny and we don't leak request
    internals through the control-panel surface.
    """

    if not isinstance(record, dict):
        return None
    timestamp = record.get("timestamp")
    if not isinstance(timestamp, (int, float)):
        return None
    raw_command_index = record.get("command_index")
    command_index = (
        int(raw_command_index)
        if isinstance(raw_command_index, int) and raw_command_index >= 0
        else None
    )
    return {
        "device_id": record.get("entity_id"),
        "device_name": record.get("entity_name"),
        "command_index": command_index,
        "command_label": record.get("command_label") or record.get("button_label") or "",
        "press_type": record.get("press_type") or "short",
        "timestamp": float(timestamp),
    }


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/wifi_presses/subscribe",
        vol.Required("entry_id"): str,
    }
)
@websocket_api.async_response
async def _ws_subscribe_wifi_presses(
    hass: HomeAssistant, connection, msg: dict[str, Any]
) -> None:
    """Forward physical-remote Wifi Command presses to a subscribed card.

    Mirrors the lifecycle of the logs subscription: one subscription per
    hub, fan-out via the existing ``signal_ip_commands`` dispatcher so
    we don't duplicate the press-tracking state the
    :class:`SofabatonIpCommandsSensor` already owns. The card uses the
    event purely to drive a transient bottom-dock pulse; the
    automation-facing sensor is still the source of truth for state.
    """

    hub = await runtime._async_resolve_hub_from_data(hass, {"entry_id": msg["entry_id"]})
    if hub is None:
        connection.send_error(msg["id"], "not_found", "Could not resolve Sofabaton hub")
        return

    @callback
    def _forward() -> None:
        payload = _build_wifi_press_event(hub.get_last_ip_command())
        if payload is None:
            return
        connection.send_message(websocket_api.event_message(msg["id"], payload))

    connection.subscriptions[msg["id"]] = async_dispatcher_connect(
        hass, signal_ip_commands(hub.entry_id), _forward
    )
    connection.send_result(msg["id"])


def _build_hub_event_payload(record: dict[str, Any] | None) -> dict[str, Any] | None:
    """Project a hub-event record into the payload pushed to the card.

    ``activity_change`` describes the full transition (either side may be
    None: None -> id is a power-on, id -> None a power-off) so a single
    frame can light every affected row at once; ``redundant_off`` carries
    no activity ids.
    """

    if not isinstance(record, dict):
        return None
    timestamp = record.get("timestamp")
    event_type = record.get("type")
    if not isinstance(timestamp, (int, float)) or event_type not in (
        "activity_change",
        "redundant_off",
    ):
        return None

    def _activity_id(value: Any) -> int | None:
        return int(value) if isinstance(value, int) else None

    return {
        "type": event_type,
        "from_activity_id": _activity_id(record.get("from_activity_id")),
        "to_activity_id": _activity_id(record.get("to_activity_id")),
        "timestamp": float(timestamp),
    }


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/hub_events/subscribe",
        vol.Required("entry_id"): str,
    }
)
@websocket_api.async_response
async def _ws_subscribe_hub_events(
    hass: HomeAssistant, connection, msg: dict[str, Any]
) -> None:
    """Forward hub-event firings (activity transitions, redundant OFF) to a card.

    Mirrors the wifi-press subscription: the event drives a transient row
    glow in the Hub Events tab and fires whether or not an action is
    configured for the event.
    """

    hub = await runtime._async_resolve_hub_from_data(hass, {"entry_id": msg["entry_id"]})
    if hub is None:
        connection.send_error(msg["id"], "not_found", "Could not resolve Sofabaton hub")
        return

    @callback
    def _forward() -> None:
        payload = _build_hub_event_payload(hub.get_last_hub_event())
        if payload is None:
            return
        connection.send_message(websocket_api.event_message(msg["id"], payload))

    connection.subscriptions[msg["id"]] = async_dispatcher_connect(
        hass, signal_hub_events(hub.entry_id), _forward
    )
    connection.send_result(msg["id"])
