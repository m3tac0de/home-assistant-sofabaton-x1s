"""Wifi Commands deploy for SofabatonHub (R6, CR-H1-13).

The deploy constants, the managed-brand parser, and WifiDeployMixin: the
sync of a configured Wifi Device to the hub (in place when it can, replace
otherwise), its progress reporting, the managed-device bookkeeping and the
X1 quick-access check that closes a sync.
"""

from __future__ import annotations

import asyncio
import contextlib
import logging
import time
from dataclasses import dataclass, field, replace
from datetime import datetime, timezone
from functools import partial
from typing import Any, Iterable

from homeassistant.helpers.dispatcher import async_dispatcher_send
from homeassistant.exceptions import HomeAssistantError

from .const import (
    HUB_VERSION_X1,
    HUB_VERSION_X2,
    signal_commands,
    signal_devices,
    signal_command_sync,
)
from . import hub_mqtt_link, wifi_model
from .lib.wifi_device import WIFI_PROBE_COMMAND_ID
from .lib.wifi_inplace_plan import (
    REFERENCED_RECORD_STEP_KINDS,
    baseline_snapshot_from_bundle,
    build_wifi_inplace_plan,
    classify_live_slots,
    clone_wifi_record_for_add,
    derive_device_level_bindings,
    desired_snapshot_from_config,
    desired_snapshot_from_wifi_model,
    foreign_record_refs,
    kept_presses,
    ManagedWifiSnapshot,
    replace_ref_dispositions,
    retarget_device_refs,
    WifiActivityRefs,
    WifiCommandSlot,
    WifiInplacePlan,
    wifi_device_retarget_steps,
    wifi_events_retarget_steps,
    wifi_membership_order_steps,
    with_live_inputs,
    without_inputs,
)
from .lib.activity_sync import command_order_of
from .lib.protocol_const import ButtonName
from .lib.remote_sync_frames import entities_touched_by
from .command_config import (
    COMMAND_BRAND_PREFIX,
    LEGACY_COMMAND_BRAND_PREFIX,
    async_get_command_config_store,
    compute_commands_hash,
    DEFAULT_WIFI_DEVICE_KEY,
    count_configured_command_slots,
    is_wifi_events_device_key,
    normalize_power_command_id,
    normalize_deployed_transport,
    normalize_wifi_transport,
    record_hash_listen_port,
    WIFI_TRANSPORT_HTTP,
    WIFI_TRANSPORT_MQTT,
    WIFI_TRANSPORT_LEGACY_WEBHOOK,
)

# Same logger name as hub.py: log lines keep their source name.
_LOGGER = logging.getLogger(__name__.rsplit(".", 1)[0] + ".hub")

_HARD_BUTTON_TO_CODE: dict[str, int] = {"up": ButtonName.UP, "down": ButtonName.DOWN, "left": ButtonName.LEFT, "right": ButtonName.RIGHT, "ok": ButtonName.OK, "back": ButtonName.BACK, "home": ButtonName.HOME, "menu": ButtonName.MENU, "volup": ButtonName.VOL_UP, "voldn": ButtonName.VOL_DOWN, "mute": ButtonName.MUTE, "chup": ButtonName.CH_UP, "chdn": ButtonName.CH_DOWN, "guide": ButtonName.GUIDE, "dvr": ButtonName.DVR, "play": ButtonName.PLAY, "exit": ButtonName.EXIT, "rew": ButtonName.REW, "pause": ButtonName.PAUSE, "fwd": ButtonName.FWD, "red": ButtonName.RED, "green": ButtonName.GREEN, "yellow": ButtonName.YELLOW, "blue": ButtonName.BLUE, "a": ButtonName.A, "b": ButtonName.B, "c": ButtonName.C}
# Default (user-device) slot count. Per-record slot counts ride the store
# payload's `slot_count` (the Wifi Events record uses 25); the long-record
# id offset always equals the record's slot count (long = short + N,
# live-validated at N=6/10/50 — docs/internal/wifi-events-plan.md §11).
_WIFI_COMMAND_SLOT_COUNT = 10
# How long the deploy's test press may take to reach Home Assistant.
WIFI_PROBE_TIMEOUT_S = 10.0


# Why a Wifi Commands sync stopped: one code the control panel localizes for
# the dock, and one concise sentence stored with the sync's progress. The
# exception's own message keeps the full English detail for the log and for
# automations calling the action; it never reaches the control panel.
WIFI_SYNC_FAILURE_MESSAGES: dict[str, str] = {
    "sync_in_progress": "Another Wifi Commands sync is already running.",
    "port_in_use": "The Wifi Device could not be enabled: its port is in use.",
    "activities_changed": (
        "Activities on the hub changed. Re-select this Wifi Device's activities, save, and sync again."
    ),
    "hub_no_answer": "The hub did not answer. Sync again.",
    "device_ambiguous": "More than one Wifi Device on the hub matches this one.",
    "invalid_power_command": "The power on or off command is not one of this device's commands.",
    "delete_failed": "The hub did not delete the previous Wifi Device.",
    "create_failed": "The hub did not create the Wifi Device.",
    "readback_failed": "The hub did not store the commands as sent; the previous Wifi Device was kept.",
    "attach_failed": "The Wifi Device could not be added to every activity.",
    "retarget_failed": (
        "The activity references could not be moved to the new Wifi Device; the previous one was kept."
    ),
    "writes_refused": "The hub refused some changes. Sync again to repair the Wifi Device.",
    "inplace_failed": "The hub refused a change. Sync again.",
    "mqtt_not_connected": "Home Assistant's MQTT integration is not connected to a broker.",
    "hub_mqtt_not_connected": "The hub is not connected to an MQTT broker.",
    "redeploy_needed": "This Wifi Device must be synced again before it can be tested.",
    "remote_syncing": "The hub is updating its remote. Wait until the remote is done, then sync again.",
    "upgrade_changed": "This Wifi Device changed since the preview. Open the upgrade again.",
    "already_upgraded": "This Wifi Device is already upgraded.",
    "sync_failed": "The sync stopped. Sync again.",
}


def _refused_during_remote_sync(proxy: object, started: float) -> bool:
    check = getattr(proxy, "refused_during_remote_sync", None)
    return bool(check(started)) if callable(check) else False


class WifiSyncError(HomeAssistantError):
    """A Wifi Commands sync that stopped, with a code from
    :data:`WIFI_SYNC_FAILURE_MESSAGES`."""

    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code if code in WIFI_SYNC_FAILURE_MESSAGES else "sync_failed"


def wifi_sync_failure(err: BaseException) -> tuple[str, str]:
    """The (code, concise message) the control panel gets for a failed sync."""

    code = err.code if isinstance(err, WifiSyncError) else "sync_failed"
    return code, WIFI_SYNC_FAILURE_MESSAGES[code]


def _parse_managed_wifi_brand(brand: str) -> tuple[str | None, str | None]:
    text = str(brand or "").strip()
    suffix = ""
    for prefix_value in (COMMAND_BRAND_PREFIX, LEGACY_COMMAND_BRAND_PREFIX):
        prefix = f"{prefix_value}-"
        if text.startswith(prefix):
            suffix = text[len(prefix):].strip()
            break
    if not suffix:
        return None, None
    if "-" not in suffix:
        return None, suffix
    device_key, command_hash = suffix.split("-", 1)
    device_key = "".join(ch for ch in str(device_key).lower() if ch.isalnum())
    return (device_key or DEFAULT_WIFI_DEVICE_KEY), command_hash.strip()


@dataclass
class _DeployRun:
    """What one Wifi Commands deploy carries between its phases."""

    commands: list[Any]
    command_payload: dict[str, Any]
    normalized_device_key: str
    slot_count: int
    configured_slots: int
    commands_hash: str
    deployed_commands_hash: str
    deployed_device_id: Any
    brand_name: str
    selected_transport: str
    total_steps: int
    store: Any
    request_port: int
    device_name: str
    referenced_activity_ids: set[int] = field(default_factory=set)
    managed: list[Any] = field(default_factory=list)
    activity_input_command_ids: dict[int, int] = field(default_factory=dict)
    wifi_device_id: int = 0
    activity_ids: set[int] = field(default_factory=set)
    add_results: dict[int, bool] = field(default_factory=dict)
    delete_confirmed_acts: set[int] = field(default_factory=set)
    activities_with_favorites: set[int] = field(default_factory=set)
    failed_writes: list[str] = field(default_factory=list)
    # A transport switch (wifi-events-transport-plan §4): the transport the
    # managed device is deployed with now, when it differs from
    # selected_transport. None for every other deploy.
    transport_switch_from: str | None = None
    # What the deploy's test press found (see async_probe_wifi_delivery).
    delivery: dict[str, Any] | None = None
    # Replace path: the live activity reads taken before the new device
    # joined (old device present), the activities that referenced the old
    # device, the references the move carried over that already are the
    # config's own (so the config-driven favorite and binding writes below
    # do not add them a second time), and per old device the references
    # left behind for its delete (made by the last deploy, no longer
    # wanted by the config, or about to be rewritten by it).
    pre_add_entries: list[dict[str, Any]] = field(default_factory=list)
    old_device_ids: list[int] = field(default_factory=list)
    referencing_act_ids: list[int] = field(default_factory=list)
    fold_long_ids_at: int | None = None
    moved_favorites: set[tuple[int, int]] = field(default_factory=set)
    moved_bindings: set[tuple[int, int]] = field(default_factory=set)
    kept_refs: dict[int, Any] = field(default_factory=dict)
    # One record per command (redesign plan R3c): the device's normalised
    # ``wifi`` record. None on the 10-slot layout.
    model: dict[str, Any] | None = None


class WifiDeployMixin:
    """Wifi Commands deploy for SofabatonHub (R6, CR-H1-13)."""

    @property
    def is_sync_in_progress(self) -> bool:
        return self._command_sync_lock.locked()

    def is_long_running_task_active(self) -> bool:
        """True while a backup, restore, sync or other hub work is running.

        Wired into the transport bridge as the CALL_ME busy gate so proxy
        clients are ignored without tearing down mDNS/broadcast discovery.
        """

        if self.hub_work_active:
            return True
        try:
            from .operations import _backup_operation_registry  # local import to avoid cycle
        except Exception:
            return False
        try:
            registry = _backup_operation_registry(self.hass)
        except Exception:
            return False
        return bool(registry.has_running_for_entry(self.entry_id))

    def get_command_sync_progress(self, device_key: str | None = None) -> dict[str, Any]:
        normalized_key = "".join(ch for ch in str(device_key or DEFAULT_WIFI_DEVICE_KEY).lower() if ch.isalnum()) or DEFAULT_WIFI_DEVICE_KEY
        progress = self._command_sync_progress.get(normalized_key)
        if isinstance(progress, dict):
            return dict(progress)
        return {"status": "idle", "current_step": 0, "total_steps": 0, "message": "Idle"}

    def _set_command_sync_progress(self, *, device_key: str | None = None, **payload: Any) -> None:
        normalized_key = "".join(ch for ch in str(device_key or DEFAULT_WIFI_DEVICE_KEY).lower() if ch.isalnum()) or DEFAULT_WIFI_DEVICE_KEY
        next_payload = self.get_command_sync_progress(normalized_key)
        next_payload.update(payload)
        self._command_sync_progress[normalized_key] = next_payload
        async_dispatcher_send(self.hass, signal_command_sync(self.entry_id))

    def _drop_running_sync_progress(self, device_key: str) -> None:
        """Back to idle when ``device_key`` still reads as running: work that
        ended without an outcome of its own. An earlier run's outcome is not
        put back, open control panels would announce it as this one's."""

        if self.get_command_sync_progress(device_key).get("status") != "running":
            return
        key = "".join(ch for ch in str(device_key).lower() if ch.isalnum()) or DEFAULT_WIFI_DEVICE_KEY
        self._command_sync_progress.pop(key, None)
        async_dispatcher_send(self.hass, signal_command_sync(self.entry_id))

    def _managed_wifi_devices(
        self, devices: dict[int, dict[str, Any]] | None = None
    ) -> list[tuple[int, str | None, str, str]]:
        managed: list[tuple[int, str | None, str, str]] = []
        for dev_id, device in (devices or self.devices).items():
            brand = str(device.get("brand") or "").strip()
            device_key, command_hash = _parse_managed_wifi_brand(brand)
            if command_hash:
                managed.append((int(dev_id), device_key, command_hash, brand))
        return managed

    def _match_managed_wifi_devices(
        self,
        *,
        managed_devices: list[tuple[int, str | None, str, str]],
        stored_devices: list[dict[str, Any]] | None = None,
        device_key: str | None = None,
        deployed_device_id: Any = None,
        deployed_commands_hash: str = "",
        commands_hash: str = "",
    ) -> tuple[list[tuple[int, str | None, str, str]], bool]:
        if isinstance(deployed_device_id, int):
            matches = [row for row in managed_devices if row[0] == int(deployed_device_id)]
            return matches, len(matches) > 1

        deployed_hash = str(deployed_commands_hash or "").strip()
        if deployed_hash:
            matches = [row for row in managed_devices if row[2] == deployed_hash]
            if len(matches) == 1:
                return matches, False
            if len(matches) > 1:
                return [], True

        current_hash = str(commands_hash or "").strip()
        if current_hash:
            matches = [row for row in managed_devices if row[2] == current_hash]
            if len(matches) == 1:
                return matches, False
            if len(matches) > 1:
                return [], True

        normalized_device_key = (
            "".join(ch for ch in str(device_key or DEFAULT_WIFI_DEVICE_KEY).lower() if ch.isalnum())
            or DEFAULT_WIFI_DEVICE_KEY
        )
        matches = [
            row
            for row in managed_devices
            if row[1] is not None and row[1] == normalized_device_key
        ]
        if len(matches) == 1:
            return matches, False
        if len(matches) > 1:
            return [], True

        # Last resort for a device deployed before brands carried a key
        # (``m3-<hash>``): the hub's only managed device is taken as ours
        # when Home Assistant holds at most one. A device whose brand names
        # a key belongs to that key's record (another Wifi Device, the Wifi
        # Events device, another Home Assistant): never adopt it, or the
        # sync would carry its records over and delete it (R6 finding F-2).
        if len(managed_devices) == 1 and managed_devices[0][1] is None and (
            stored_devices is None or len(stored_devices) <= 1
        ):
            return [managed_devices[0]], False

        return [], False

    async def _async_reconcile_deployed_wifi_device_ids(self) -> None:
        store = await async_get_command_config_store(self.hass)
        managed_devices = self._managed_wifi_devices()
        stored_devices = await store.async_list_hub_devices(self.entry_id)
        stored_by_key = {
            str(device.get("device_key") or "").strip(): device
            for device in stored_devices
            if str(device.get("device_key") or "").strip()
        }
        assignments: list[tuple[str, int | None, str]] = []
        assigned_keys: set[str] = set()

        def _pick_unique(matches: list[dict[str, Any]]) -> dict[str, Any] | None:
            remaining = [
                device for device in matches
                if str(device.get("device_key") or "").strip() not in assigned_keys
            ]
            if len(remaining) == 1:
                return remaining[0]
            return None

        for managed_device_id, managed_device_key, managed_hash, _brand in managed_devices:
            owner: dict[str, Any] | None = None

            if managed_device_key:
                device = stored_by_key.get(managed_device_key)
                if device is not None and managed_device_key not in assigned_keys:
                    owner = device

            if owner is None:
                owner = _pick_unique(
                    [
                        device for device in stored_devices
                        if str(device.get("deployed_commands_hash") or "").strip() == managed_hash
                    ]
                )

            if owner is None:
                owner = _pick_unique(
                    [
                        device for device in stored_devices
                        if str(device.get("commands_hash") or "").strip() == managed_hash
                    ]
                )

            if owner is None:
                owner = _pick_unique(
                    [
                        device for device in stored_devices
                        if device.get("deployed_device_id") == managed_device_id
                    ]
                )

            # Only a device deployed before brands carried a key may pair
            # with the only stored record; a keyed one belongs to its key
            # (R6 finding F-2).
            if owner is None and not managed_device_key and len(stored_devices) == 1 and len(managed_devices) == 1:
                only_device_key = str(stored_devices[0].get("device_key") or "").strip()
                if only_device_key and only_device_key not in assigned_keys:
                    owner = stored_devices[0]

            if owner is None:
                continue

            owner_device_key = str(owner.get("device_key") or "").strip()
            if not owner_device_key:
                continue
            assignments.append((owner_device_key, managed_device_id, managed_hash))
            assigned_keys.add(owner_device_key)

        changed = await store.async_reconcile_deployed_wifi_devices(self.entry_id, assignments)

        if changed:
            async_dispatcher_send(self.hass, signal_command_sync(self.entry_id))

    def get_managed_command_hashes(self, device_key: str | None = None) -> list[str]:
        normalized_key = "".join(ch for ch in str(device_key or "").lower() if ch.isalnum())
        hashes: set[str] = set()
        for _dev_id, managed_key, command_hash, _brand in self._managed_wifi_devices():
            if normalized_key and managed_key != normalized_key:
                continue
            if command_hash:
                hashes.add(command_hash)
        return sorted(hashes)

    def _select_wifi_command_transport(self, command_payload: dict[str, Any]) -> str:
        """Pick the transport this deploy writes.

        ``requested_transport`` is the desired transport
        (wifi-events-transport-plan §2). A deployed record keeps its
        ``deployed_transport`` unless the desired one differs AND can be
        deployed (MQTT needs an X2 with the MQTT integration loaded); then
        this deploy is a transport switch and the caller forces the replace
        path. A wish for MQTT on a hub where it is unavailable is kept in
        the store and ignored here, so the record keeps working over HTTP.
        Fresh deploys honour the desired transport under the same
        availability rule; everything else is HTTP. A device the 0.7.2 test
        releases deployed as X2 "Direct" (a webhook, since removed) is
        always a switch: it is replaced over the desired transport.
        """

        requested = normalize_wifi_transport(command_payload.get("requested_transport"))
        mqtt_ok = requested != WIFI_TRANSPORT_MQTT or self.wifi_mqtt_available()
        already_deployed = isinstance(
            command_payload.get("deployed_device_id"), int
        ) or bool(str(command_payload.get("deployed_commands_hash") or "").strip())
        if already_deployed:
            # Absent ⇒ HTTP: every record that predates the MQTT work
            # deployed over HTTP.
            deployed = normalize_deployed_transport(command_payload.get("deployed_transport"))
            if deployed == WIFI_TRANSPORT_LEGACY_WEBHOOK:
                return requested if mqtt_ok else WIFI_TRANSPORT_HTTP
            if requested != deployed and mqtt_ok:
                return requested
            return deployed
        if not mqtt_ok:
            return WIFI_TRANSPORT_HTTP
        return requested

    async def _async_wifi_delivery_target(self, transport: str, *, request_port: int) -> str:
        """What the hub calls for a transport, safe to show: the listener's
        address and port, or Home Assistant's MQTT broker."""

        if transport == WIFI_TRANSPORT_MQTT:
            broker = hub_mqtt_link.ha_mqtt_broker(self.hass)
            return f"{broker['host']}:{broker['port']}" if broker and broker["host"] else ""
        address = await self.hass.async_add_executor_job(self.local_address_in_use)
        return f"http://{address}:{int(request_port)}"

    async def async_probe_wifi_delivery(
        self,
        *,
        device_key: str,
        hub_device_id: int,
        transport: str,
        target: str = "",
        timeout: float = WIFI_PROBE_TIMEOUT_S,
        probe: tuple[int, set[tuple[int, str]]] | None = None,
    ) -> dict[str, Any]:
        """Press slot 1 of a deployed Wifi Device and wait for it to arrive.

        ``probe`` presses another record instead: ``(record id, {(callback
        index, press type), ...})``, the paths its arrival may carry (a
        device on the one-record-per-command model may have no record 1).

        The press runs over our own hub connection; the ingress it arrives
        at (listener, MQTT subscription) hands it to the waiting
        test instead of running the slot's Action. The result is stored on
        the device: a failed test lights a warning until a test passes or a
        real press arrives. Never raises for a press that did not arrive:
        that is a network problem the result describes, not a failed deploy.
        """

        dev_id = int(hub_device_id)
        loop = asyncio.get_running_loop()
        future: asyncio.Future = loop.create_future()
        probes = self.__dict__.setdefault("_wifi_probes", {})
        probes[dev_id] = future
        command_id, expect = probe if probe is not None else (WIFI_PROBE_COMMAND_ID, {(0, "short")})
        self.__dict__.setdefault("_wifi_probe_expect", {})[dev_id] = set(expect)
        started = loop.time()
        arrival: dict[str, Any] | None = None
        sent = False
        try:
            sent = bool(
                await self.hass.async_add_executor_job(
                    self._proxy.send_command, dev_id, command_id
                )
            )
            if sent:
                try:
                    arrival = await asyncio.wait_for(future, timeout)
                except asyncio.TimeoutError:
                    arrival = None
        finally:
            if probes.get(dev_id) is future:
                probes.pop(dev_id, None)
            if not future.done():
                future.cancel()
        status = "delivered" if arrival is not None else ("not_delivered" if sent else "not_sent")
        delivery: dict[str, Any] = {
            "status": status,
            "transport": transport,
            "target": target,
            "hub_ip": str(self.host or ""),
            "source_ip": str((arrival or {}).get("source_ip") or ""),
            "latency_s": round(loop.time() - started, 2) if arrival is not None else None,
            "checked_at": datetime.now(timezone.utc).isoformat(),
            "via": "test",
        }
        self._log.info(
            "[%s] delivery test of Wifi Device %s (%s): %s",
            self.entry_id, device_key, transport, status,
        )
        store = await async_get_command_config_store(self.hass)
        try:
            await store.async_set_delivery(self.entry_id, device_key, delivery)
        except KeyError:
            pass
        async_dispatcher_send(self.hass, signal_command_sync(self.entry_id))
        return delivery

    async def async_test_wifi_delivery(self, device_key: str) -> dict[str, Any]:
        """ "Test again": the deploy's test press on its own, for a
        deployed Wifi Device (the Wifi Events device included)."""

        if self._command_sync_lock.locked():
            raise WifiSyncError("sync_in_progress", "sync_in_progress")
        async with self._command_sync_lock:
            store = await async_get_command_config_store(self.hass)
            payload = await store.async_get_hub_config(self.entry_id, device_key=device_key)
            dev_id = payload.get("deployed_device_id")
            if not isinstance(dev_id, int):
                raise KeyError(device_key)
            if normalize_deployed_transport(payload.get("deployed_transport")) == WIFI_TRANSPORT_LEGACY_WEBHOOK:
                # Its records call a webhook that is gone: nothing can arrive
                # until the Sync that replaces it.
                raise WifiSyncError("redeploy_needed", "The Wifi Device needs a Sync before a test")
            transport = normalize_wifi_transport(payload.get("deployed_transport"))
            if transport == WIFI_TRANSPORT_MQTT:
                await self.async_update_wifi_mqtt_ingress()
            probe = None
            deployed_port = payload.get("deployed_request_port")
            if payload.get("model") == wifi_model.WIFI_MODEL and isinstance(payload.get("wifi"), dict):
                # One record per command: press a record the device still has.
                model = wifi_model.normalize_wifi_model(payload["wifi"])
                probe = wifi_model.probe_target(model)
                deployed_port = model.get("deployed_request_port")
            target = await self._async_wifi_delivery_target(
                transport,
                request_port=int(deployed_port or 0) or self._listener_port(),
            )
            return await self.async_probe_wifi_delivery(
                device_key=str(payload.get("device_key") or device_key),
                hub_device_id=dev_id,
                transport=transport,
                target=target,
                probe=probe,
            )

    # ── The upgrade to one record per command (redesign plan R3d) ──────

    async def async_plan_wifi_upgrade(self, device_key: str) -> dict[str, Any]:
        """The upgrade preview of a 10-slot Wifi Device (plan 4.2). A
        device on the hub is read fresh first: the hub's command order, and
        what outside Wifi Commands points at its records (D5). Raises
        KeyError for an unknown device."""

        if self._command_sync_lock.locked():
            raise WifiSyncError("sync_in_progress", "sync_in_progress")
        store = await async_get_command_config_store(self.hass)
        plan = await self._async_build_wifi_upgrade_plan(store, device_key)
        return plan.as_preview()

    async def async_upgrade_wifi_device(
        self,
        device_key: str,
        *,
        request_port: int,
        source_fingerprint: str | None = None,
        names: dict[str, str] | None = None,
    ) -> dict[str, Any]:
        """Upgrade one 10-slot Wifi Device: a fresh plan (refused when the
        device changed since the preview the user confirmed; ``names`` are
        theirs for the commands its long presses become), the upgraded
        store record, then, for a device on the hub, the sync that deletes
        the records the plan removed. The upgrade stands when that sync
        stops; its failure is part of the result and the device asks for a
        Sync, which finishes the job.

        A device on the hub reads as running from the start: the plan reads
        it and every activity, which takes seconds, and the control panel
        shows its progress view from this status."""

        if self._command_sync_lock.locked():
            raise WifiSyncError("sync_in_progress", "sync_in_progress")
        store = await async_get_command_config_store(self.hass)
        current = await store.async_get_hub_config(self.entry_id, device_key=device_key)
        progress_key = str(current.get("device_key") or device_key)
        if current.get("model") != wifi_model.WIFI_MODEL and isinstance(current.get("deployed_device_id"), int):
            self._set_command_sync_progress(
                device_key=progress_key,
                status="running",
                current_step=0,
                total_steps=0,
                phase="reading_device",
                step_kind=None,
                step_name=None,
                message="Reading the deployed Wifi Device",
                error_code=None,
                transport_switch=None,
                delivery=None,
            )
        try:
            return await self._async_apply_wifi_upgrade(
                store,
                device_key,
                request_port=request_port,
                source_fingerprint=source_fingerprint,
                names=names,
            )
        finally:
            # The sync leaves its own outcome; a refused plan has none.
            self._drop_running_sync_progress(progress_key)

    async def _async_apply_wifi_upgrade(
        self,
        store: Any,
        device_key: str,
        *,
        request_port: int,
        source_fingerprint: str | None,
        names: dict[str, str] | None,
    ) -> dict[str, Any]:
        plan = await self._async_build_wifi_upgrade_plan(store, device_key)
        if source_fingerprint and plan.source_fingerprint != str(source_fingerprint):
            raise WifiSyncError("upgrade_changed", "The Wifi Device changed since the preview")
        wifi_model.name_long_presses(plan, names)
        try:
            await store.async_apply_device_upgrade(self.entry_id, device_key, plan, roku_listen_port=request_port)
        except ValueError as err:
            raise WifiSyncError(
                "already_upgraded" if str(err) == "already_upgraded" else "upgrade_changed", str(err)
            ) from err
        result: dict[str, Any] = {"status": "success", "upgraded": True, "preview": plan.as_preview(), "sync": None}
        if not plan.deployed:
            return result
        payload = await store.async_get_hub_config(self.entry_id, device_key=device_key, roku_listen_port=request_port)
        try:
            result["sync"] = await self.async_sync_command_config(
                command_payload=payload,
                request_port=request_port,
                device_key=str(payload.get("device_key") or device_key),
                device_name=str(payload.get("device_name") or "").strip() or "Home Assistant",
            )
        except Exception as err:  # noqa: BLE001 - the upgrade stands; the sync reports
            code, message = wifi_sync_failure(err)
            self._log.warning(
                "[%s] Wifi Device %s upgraded; its sync stopped (%s): %s",
                self.entry_id, device_key, code, err,
            )
            result["sync"] = {"status": "failed", "error_code": code, "message": message}
        return result

    async def _async_build_wifi_upgrade_plan(self, store: Any, device_key: str) -> Any:
        payload = await store.async_get_hub_config(self.entry_id, device_key=device_key)
        if payload.get("model") == wifi_model.WIFI_MODEL:
            raise WifiSyncError("already_upgraded", "already_upgraded")
        events = is_wifi_events_device_key(str(payload.get("device_key") or device_key))
        dev_id = payload.get("deployed_device_id")
        hub_order: list[int] | None = None
        foreign: dict[int, list[dict[str, Any]]] | None = None
        hub_labels: dict[int, str] | None = None
        if isinstance(dev_id, int):
            read = await self._async_read_upgrade_refs(store, int(dev_id), payload)
            if read is None:
                raise WifiSyncError("hub_no_answer", "Failed reading the Wifi Device for its upgrade")
            hub_order, foreign, hub_labels = read
        try:
            if events:
                return store.plan_events_upgrade(self.entry_id, hub_order=hub_order, hub_labels=hub_labels)
            return store.plan_device_upgrade(
                self.entry_id, device_key, hub_order=hub_order, foreign_refs=foreign, hub_labels=hub_labels
            )
        except ValueError as err:
            raise WifiSyncError("already_upgraded", str(err)) from err

    async def _async_read_upgrade_refs(
        self, store: Any, dev_id: int, payload: dict[str, Any]
    ) -> tuple[list[int], dict[int, list[dict[str, Any]]], dict[int, str]] | None:
        """The deployed device's command order, the references outside Wifi
        Commands to its records and the records' labels, from live reads;
        ``None`` when a read came back incomplete."""

        activity_ids = sorted(int(a) for a in self.activities)

        def _read():
            device_entry = self._proxy.backup_device(dev_id, include_blobs=False)
            self._proxy._refresh_catalog("activities", timeout=5.0)
            entries = []
            for act_id in activity_ids:
                entry = self._proxy.backup_activity(act_id, refresh_catalog=False)
                if isinstance(entry, dict):
                    entries.append(entry)
            return device_entry, entries

        try:
            device_entry, entries = await self.hass.async_add_executor_job(_read)
        except Exception:  # noqa: BLE001 - the caller reports an unanswered read
            self._log.debug("[%s] upgrade read failed", self.entry_id, exc_info=True)
            return None
        if not isinstance(device_entry, dict) or len(entries) < len(activity_ids):
            return None
        if int((device_entry.get("device") or {}).get("device_id") or 0) != dev_id:
            return None
        slot_count = int(payload.get("slot_count") or _WIFI_COMMAND_SLOT_COUNT)
        deployed = store.get_deployed_wifi_commands(self.entry_id, hub_device_id=dev_id)
        owned = (
            without_inputs(
                desired_snapshot_from_config(
                    {"commands": deployed},
                    device_id=dev_id,
                    device_name="",
                    brand="",
                    hard_button_codes=_HARD_BUTTON_TO_CODE,
                    slot_count=slot_count,
                    long_press_offset=slot_count,
                )
            )
            if deployed
            else None
        )
        refs = foreign_record_refs(entries, device_entry, device_id=dev_id, owned=owned)
        labels = {
            int(row["command_id"]): str(row.get("command_label") or row.get("name") or "")
            for row in device_entry.get("commands") or []
            if isinstance(row, dict) and row.get("command_id") is not None
        }
        return command_order_of(device_entry), refs, labels

    def _listener_port(self) -> int:
        from .runtime import _resolve_roku_listen_port  # local import: runtime imports hub

        return _resolve_roku_listen_port(self.hass, self.entry_id)

    async def async_delete_wifi_event_records(
        self,
        *,
        device_id: int,
        command_ids: list[int],
    ) -> bool:
        """Family-0x10 record deletes for a freed Wifi Event slot (its one
        record). The hub cascades referencing favorites/bindings and
        removes the step from macros in place — a macro left with no steps
        is removed (live-validated both hubs, wifi-events-plan §11 W0.2).

        Runs AFTER the freed slot's placeholder sync; the records
        resurrect as (ref-less) placeholders on the next full sync, which
        is harmless — the point of the delete is the reference cascade.
        """

        # One write batch (joins the caller's hub work when there is one):
        # remote syncs wait until every write of the run has landed (#328).
        async with self._command_sync_lock, self.async_write_batch():
            ok = True
            for command_id in command_ids:
                result = await self.hass.async_add_executor_job(
                    partial(
                        self._proxy._sync_step_command_delete,
                        {"device_id": int(device_id), "command_id": int(command_id)},
                    )
                )
                ok = ok and bool(result)
            # Cascade epilogue: the deletes rewrote referencing activities'
            # key rows hub-side; re-warm them + the device catalog so the
            # cached views (favorite/binding labels, macro steps) follow.
            await self.async_fetch_device_commands(int(device_id))
            for act_id in sorted(self._proxy.activities_referencing_device(int(device_id))):
                await self._async_fetch_activity_commands(act_id)
            await self._async_warm_devices_snapshot()
            self._bump_cache_generation()
            async_dispatcher_send(self.hass, signal_commands(self.entry_id))
            try:
                await self._async_persist_cache_if_enabled()
            except Exception:  # noqa: BLE001 - persist is best-effort
                self._log.debug(
                    "[%s] post-event-delete cache persist failed", self.entry_id, exc_info=True
                )
            return ok

    async def _async_rewarm_after_inplace(
        self, plan: Any, dev_id: int, referencing_before: set[int]
    ) -> list[int]:
        """Re-read what an in-place plan wrote; returns the touched activities."""

        # A device-page binding step carries the device itself as its
        # "activity" (the keymap entity is the device); re-reading that as
        # an activity wiped the device's command table (journey bench W-3).
        dev_lo = int(dev_id) & 0xFF
        touched_acts = sorted(
            {
                int(step.payload.get("activity_id"))
                for step in plan.steps
                if step.payload.get("activity_id") is not None
                and int(step.payload.get("activity_id")) & 0xFF != dev_lo
            }
        )
        favorite_acts = {
            int(step.payload.get("activity_id"))
            for step in plan.steps
            if step.kind in ("favorite_add", "favorite_delete")
        }
        refresh_acts: set[int] = set(touched_acts)
        if plan.steps:
            # The device's whole record (commands, keymap, key sort): any
            # step may have touched one of them.
            await self.async_fetch_device_commands(dev_id)
        if any(step.kind in REFERENCED_RECORD_STEP_KINDS for step in plan.steps):
            # Record rewrites change labels that other activities' cached
            # favorite label maps still hold (they are resolved
            # copies, not references into the device catalog). Re-warm
            # every activity referencing the managed device, not just the
            # ones the plan wrote to directly — mirroring what a full
            # cache refresh would do for them.
            refresh_acts.update(referencing_before)
            refresh_acts.update(self._proxy.activities_referencing_device(dev_id))
        refresh_acts.discard(dev_lo)
        refresh_acts.discard(int(dev_id))
        for act_id in sorted(refresh_acts):
            await self._async_fetch_activity_commands(act_id)
            if act_id in favorite_acts:
                await self.async_request_favorites_order(act_id)
        return touched_acts

    async def _async_fill_wifi_command_adds(
        self, plan: Any, *, dev_id: int, live_ids: set[int], slot_count: int
    ) -> Any:
        """Give each ``command_add`` step the record it writes.

        The full-table deploy only adds a record the hub no longer has (one
        a device-editor sync or a Wifi Event delete removed). The generic
        add step needs the record bytes; a managed Wifi record is a
        sibling's record with its own callback, so one live sibling is
        fetched and cloned per added id. A step left without bytes fails
        as before rather than writing a record with a foreign callback.
        """

        def _launch_tail(command_id: int) -> str:
            if command_id <= slot_count:
                index, press = command_id - 1, "short"
            else:
                index, press = command_id - 1 - slot_count, "long"
            return self._proxy._build_launch_action_path(
                device_id=dev_id, command_index=index, press_type=press
            )

        added = {
            int(step.payload.get("command_id") or 0)
            for step in plan.steps
            if step.kind == "command_add"
        }
        template_id = min((cid for cid in live_ids if cid not in added), default=None)
        if template_id is None:
            return plan
        fetched = await self.async_fetch_blob(dev_id, template_id)
        rows = [
            row for row in (fetched or {}).get("commands") or []
            if int(row.get("command_id") or 0) == template_id
        ]
        template = rows[0].get("decoded") if rows else None
        if not isinstance(template, dict):
            _LOGGER.warning(
                "[%s] no decodable template record %d on device %d to re-add records from",
                self.entry_id, template_id, dev_id,
            )
            return plan
        steps = []
        for step in plan.steps:
            if step.kind == "command_add":
                command_id = int(step.payload.get("command_id") or 0)
                restore_data = clone_wifi_record_for_add(
                    template,
                    template_tail=_launch_tail(template_id),
                    new_tail=_launch_tail(command_id),
                    command_id=command_id,
                )
                if restore_data is not None:
                    step = replace(step, payload={**step.payload, "restore_data": restore_data})
                else:
                    _LOGGER.warning(
                        "[%s] template record %d on device %d has an unexpected shape; "
                        "record %d cannot be re-added in place",
                        self.entry_id, template_id, dev_id, command_id,
                    )
            steps.append(step)
        return replace(plan, steps=tuple(steps))

    def _raise_if_remote_syncing(self, started: float) -> None:
        """A write the hub refused while it was updating its remote (a
        STATUS_ACK 0x04 soon after this engine's last remote-sync trigger)
        stops the sync with the code that says so: wait, then sync again."""

        if _refused_during_remote_sync(self._proxy, started):
            raise WifiSyncError(
                "remote_syncing",
                "The hub refused a write while it was still updating its remote",
            )

    async def _async_try_inplace_command_sync(
        self,
        *,
        managed_device_id: int,
        commands: list[dict[str, Any]],
        command_payload: dict[str, Any],
        normalized_device_key: str,
        brand_name: str,
        device_name: str,
        commands_hash: str,
        request_port: int,
        store: Any,
        slot_count: int = _WIFI_COMMAND_SLOT_COUNT,
        selected_transport: str | None = None,
    ) -> dict[str, Any] | None:
        """Attempt an in-place re-sync of the matched managed Wifi Device.

        Returns a result dict on success, or ``None`` when the in-place path
        declines (no deployed snapshot, port change, drift, planner fallback)
        — the caller then falls through to the replace path. Raises once
        writes have started and one fails: the brand-hash head commit is the
        LAST step, so an interrupted run leaves the device reading
        out-of-step and the next sync re-offers (no rollback needed; see
        docs/internal/wifi-inplace-deploy-plan.md).
        """
        dev_id = int(managed_device_id)
        deployed_transport = normalize_wifi_transport(command_payload.get("deployed_transport"))
        if selected_transport is None:
            selected_transport = deployed_transport

        # Gate 1: the callback port is baked into the deployed listener
        # records; only the replace path can change it. None = pre-upgrade
        # deploy with no recorded port — one replace-path sync backfills it.
        # MQTT records carry no port at all, so the gate does not apply to
        # them.
        deployed_request_port = command_payload.get("deployed_request_port")
        if selected_transport == WIFI_TRANSPORT_HTTP and deployed_request_port != request_port:
            _LOGGER.info(
                "[%s] in-place sync declined: request_port %s != deployed %s",
                self.entry_id, request_port, deployed_request_port,
            )
            return None

        # Gate 2: a deployed snapshot must exist to derive the expected
        # hub-side labels from (drift detection base).
        deployed_slots = (
            store.get_deployed_wifi_commands(self.entry_id, hub_device_id=dev_id)
            if store is not None
            else []
        )
        if not deployed_slots:
            _LOGGER.info("[%s] in-place sync declined: no deployed snapshot", self.entry_id)
            return None

        read = await self._async_read_inplace_baseline(dev_id, normalized_device_key)
        if read is None:
            return None
        device_entry, activity_entries = read

        baseline = baseline_snapshot_from_bundle(device_entry, activity_entries)
        if baseline.device_id != dev_id:
            return None

        # The Wifi Events device holds one record per event. Its deployed
        # expansion keeps the long records: a deploy from before that
        # layout still has them on the hub, so they are neither drift nor
        # foreign, and the diff against the 25-record desired snapshot
        # retires them (wifi-events-single-record-plan §3.3). Once gone they
        # only read as "missing", which is no reason to decline.
        single_record = is_wifi_events_device_key(normalized_device_key)

        # Gate 3: drift detection — the live records must still match the
        # deployed snapshot's expansion (labels per command id). A user who
        # edited the managed device in the Sofabaton app invalidates the
        # in-place base; replace re-establishes it.
        expected_labels: dict[int, str] = {}
        for idx, slot in enumerate(deployed_slots[:slot_count]):
            name = str(slot.get("name") or f"Command {idx + 1}").strip() or f"Command {idx + 1}"
            expected_labels[idx + 1] = name
            expected_labels[idx + 1 + slot_count] = f"{name} Long Press"
        desired = desired_snapshot_from_config(
            command_payload,
            device_id=dev_id,
            device_name=device_name,
            brand=brand_name,
            hard_button_codes=_HARD_BUTTON_TO_CODE,
            slot_count=slot_count,
            long_press_offset=slot_count,
            long_records=not single_record,
        )
        # Inputs are set in the activity editor: a sync keeps what the hub has.
        desired = with_live_inputs(without_inputs(desired), baseline)

        # Classify every live record that disagrees with the deployed
        # snapshot's expansion. A record that instead matches the DESIRED
        # expansion is our own interrupted in-place run (the brand hash is
        # only committed last, so a failed run leaves already-applied edits
        # ahead of the snapshot) — the planner diffs against the live read,
        # so re-running simply resumes: applied steps no-op, the rest
        # re-emit. Only records matching NEITHER side are foreign edits
        # (the Sofabaton app) and force the replace-path rebase.
        # Labels are compared as the hub stores them: the slot is 30
        # characters, so "<20-char name> Long Press" legitimately reads
        # back one character short and is not drift.
        # Missing records are no reason to decline here: the planner diffs
        # against the live read and re-adds them.
        live = classify_live_slots(
            baseline.slots, expected_labels, desired.slots, label_key=self._hub_command_label
        )
        if live.drift:
            _LOGGER.info(
                "[%s] in-place sync declined: live records drifted from the deployed "
                "snapshot (command ids %s)", self.entry_id, list(live.drift),
            )
            return None
        if live.resumed:
            _LOGGER.info(
                "[%s] in-place sync resuming an interrupted apply (command ids %s "
                "already match the desired config)", self.entry_id, list(live.resumed),
            )
        # The deployed expansion scopes reference OWNERSHIP: only favorites /
        # bindings / memberships the last deploy created may be cleaned up;
        # references made outside the config (the app, the activity editor)
        # are never planned away. Desired values are written regardless.
        deployed_config = {
            "commands": deployed_slots,
            "power_on_command_id": None,
            "power_off_command_id": None,
        }
        deployed_snapshot = without_inputs(
            desired_snapshot_from_config(
                deployed_config,
                device_id=dev_id,
                device_name="",
                brand="",
                hard_button_codes=_HARD_BUTTON_TO_CODE,
                slot_count=slot_count,
                long_press_offset=slot_count,
            )
        )
        plan = build_wifi_inplace_plan(
            baseline,
            desired,
            deployed=deployed_snapshot,
            kept=kept_presses(activity_entries, {dev_id: deployed_snapshot}),
            label_key=self._hub_command_label,
        )
        if plan.is_fallback:
            _LOGGER.info(
                "[%s] in-place sync declined by planner: %s",
                self.entry_id, plan.fallback_reason,
            )
            return None
        if single_record and any(
            step.kind == "command_delete" and int(step.payload.get("command_id") or 0) > slot_count
            for step in plan.steps
        ):
            # Retiring the long records of the old Wifi Events layout: move
            # every reference to one onto its event's record BEFORE the
            # deletes, or the hub cascades it away
            # (wifi-events-single-record-plan §3.3). Same walk, so the
            # progress feed, the read-back and the one remote resync cover
            # these writes too.
            try:
                retarget = wifi_events_retarget_steps(
                    activity_entries, device_id=dev_id, slot_count=slot_count
                )
            except ValueError as err:
                raise WifiSyncError(
                    "inplace_failed",
                    f"Could not move long-press assignments onto their Wifi Events: {err}",
                ) from err
            if retarget:
                _LOGGER.info(
                    "[%s] moving %d long-press assignment write(s) onto Wifi Event records",
                    self.entry_id, len(retarget),
                )
                plan = replace(plan, steps=(*retarget, *plan.steps))
        if any(step.kind == "command_add" for step in plan.steps):
            plan = await self._async_fill_wifi_command_adds(
                plan,
                dev_id=dev_id,
                live_ids=set(baseline.slots),
                slot_count=slot_count,
            )

        total_steps = len(plan.steps) + 2
        item_synced, touched_acts, repaired_order = await self._async_apply_inplace_plan(
            plan,
            dev_id=dev_id,
            normalized_device_key=normalized_device_key,
            total_steps=total_steps,
            repair_activities=set(desired.activities),
        )

        if store is not None:
            await store.async_save_deployed_wifi_commands(
                self.entry_id,
                normalized_device_key,
                list(commands[:slot_count]),
                deployed_device_id=dev_id,
                commands_hash=commands_hash,
                request_port=request_port if selected_transport == WIFI_TRANSPORT_HTTP else None,
            )

        return await self._async_finish_inplace_sync(
            plan,
            dev_id=dev_id,
            normalized_device_key=normalized_device_key,
            selected_transport=selected_transport,
            request_port=request_port,
            commands_hash=commands_hash,
            total_steps=total_steps,
            item_synced=item_synced,
            touched_acts=touched_acts,
            repaired_order=repaired_order,
        )

    async def _async_read_inplace_baseline(
        self, dev_id: int, normalized_device_key: str
    ) -> tuple[dict[str, Any], list[dict[str, Any]]] | None:
        """Fresh live baseline for an in-place sync: the device's structural
        backup plus every activity (membership is only discoverable by
        reading them). ``None`` when a read came back incomplete."""

        activity_ids = sorted(int(a) for a in self.activities)

        # `phase` is the stable, translatable name of this stage; `message` is
        # the English rendering kept for logs and for any consumer that has no
        # localization table. The control panel localizes `phase` and only
        # falls back to `message` for stages it does not know.
        #
        # The baseline read is the long pole of an in-place sync (one hub
        # exchange per activity), so it counts its reads up through
        # current_step/total_steps instead of sitting silent until the plan
        # runs.
        total_reads = 1 + len(activity_ids)
        loop = self.hass.loop

        def _report_read_progress(completed_reads: int) -> None:
            def _report() -> None:
                self._set_command_sync_progress(
                    device_key=normalized_device_key,
                    current_step=completed_reads,
                    total_steps=total_reads,
                    phase="reading_device",
                    message=f"Reading the deployed Wifi Device ({completed_reads} of {total_reads})",
                )

            loop.call_soon_threadsafe(_report)

        self._set_command_sync_progress(
            device_key=normalized_device_key,
            current_step=0,
            total_steps=total_reads,
            phase="reading_device",
            message="Reading the deployed Wifi Device",
        )

        def _read_baseline():
            device_entry = self._proxy.backup_device(dev_id, include_blobs=False)
            # One activity catalog read for the loop (best effort, as each
            # per-activity read's own refresh was), not one per activity.
            self._proxy._refresh_catalog("activities", timeout=5.0)
            activity_entries = []
            for idx, act_id in enumerate(activity_ids):
                _report_read_progress(idx + 1)
                payload = self._proxy.backup_activity(act_id, refresh_catalog=False)
                if isinstance(payload, dict):
                    activity_entries.append(payload)
            return device_entry, activity_entries

        device_entry, activity_entries = await self.hass.async_add_executor_job(_read_baseline)
        if not isinstance(device_entry, dict) or len(activity_entries) < len(activity_ids):
            _LOGGER.info("[%s] in-place sync declined: baseline read incomplete", self.entry_id)
            return None
        return device_entry, activity_entries

    async def _async_apply_inplace_plan(
        self,
        plan: Any,
        *,
        dev_id: int,
        normalized_device_key: str,
        total_steps: int,
        repair_activities: set[int],
    ) -> tuple[set[Any], list[int], bool]:
        """Run an in-place plan and re-read what it wrote. Returns the
        entities the walk already synced to the remotes, the activities it
        wrote to, and whether an X1 quick-access order was repaired. Raises
        once a write was rejected (never a replace on top of a half-applied
        edit: the brand hash stays unwritten, so the device re-offers Sync)."""

        loop = self.hass.loop
        # Scanned before the write: a failed record delete may already have
        # cascaded the references a later scan would miss.
        referencing_before: set[int] = (
            set(self._proxy.activities_referencing_device(dev_id))
            if any(step.kind in REFERENCED_RECORD_STEP_KINDS for step in plan.steps)
            else set()
        )
        if plan.steps:

            def _progress(**data: Any) -> None:
                message = str(data.get("message") or "")
                completed = int(data.get("completed_steps") or 0)
                step_kind = data.get("step_kind")
                step_name = data.get("step_name")

                def _inner() -> None:
                    # The planner names its steps after the user's own data
                    # ("Adding command "Kitchen lights"…"), so there is no
                    # fixed phase to report — phase=None clears the stale
                    # "reading_device" left by the merge in
                    # _set_command_sync_progress. step_kind/step_name are the
                    # structured form the control panel localizes; `message`
                    # stays the English fallback.
                    self._set_command_sync_progress(
                        device_key=normalized_device_key,
                        current_step=completed + 1,
                        total_steps=total_steps,
                        phase=None,
                        step_kind=step_kind,
                        step_name=step_name,
                        message=message,
                    )

                loop.call_soon_threadsafe(_inner)

            plan_started = time.monotonic()
            result = await self.hass.async_add_executor_job(
                partial(self._proxy.run_wifi_inplace_plan, plan, progress_callback=_progress)
            )
            if not isinstance(result, dict) or result.get("status") != "success":
                # Writes started and one was rejected. Do NOT fall back to the
                # replace path on top of a half-applied edit; the brand hash is
                # unwritten so the device reads out-of-step and re-offers sync.
                message = str((result or {}).get("message") or "The hub rejected an in-place write")
                # The steps before the rejection landed: read back what the
                # plan touched so the cache shows the hub, not what the
                # aborted run left cleared (CR-X1-1).
                try:
                    await self._async_rewarm_after_inplace(plan, dev_id, referencing_before)
                    await self._async_persist_cache_if_enabled()
                except Exception:  # noqa: BLE001 - the read-back is best-effort
                    self._log.warning(
                        "[%s] read-back after a failed in-place sync failed",
                        self.entry_id,
                        exc_info=True,
                    )
                self._raise_if_remote_syncing(plan_started)
                raise WifiSyncError("inplace_failed", f"In-place sync failed: {message}")
            item_synced = set(result.get("item_synced") or ())
        else:
            item_synced = set()

        # X1: heal order tables that leave a live favorite or macro out
        # (see _async_repair_x1_quick_access), before the re-warm reads them.
        repaired_order = await self._async_repair_x1_quick_access(
            set(repair_activities) | set(referencing_before or ())
        )
        # Post-write cache refresh, mirroring the replace path's epilogue.
        touched_acts = await self._async_rewarm_after_inplace(plan, dev_id, referencing_before)
        if plan.steps or repaired_order:
            await self._async_warm_devices_snapshot()
            self._bump_cache_generation()
            async_dispatcher_send(self.hass, signal_commands(self.entry_id))
            try:
                await self._async_persist_cache_if_enabled()
            except Exception:  # noqa: BLE001 - persist is best-effort
                self._log.debug(
                    "[%s] post-inplace cache persist failed", self.entry_id, exc_info=True
                )
        return item_synced, touched_acts, repaired_order

    async def _async_finish_inplace_sync(
        self,
        plan: Any,
        *,
        dev_id: int,
        normalized_device_key: str,
        selected_transport: str,
        request_port: int,
        commands_hash: str,
        total_steps: int,
        item_synced: set[Any],
        touched_acts: list[int],
        repaired_order: bool,
        probe: tuple[int, set[tuple[int, str]]] | None = None,
        extra: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        """The in-place sync's end, once the store has the deploy: the test
        press, the remote sync, the result. ``probe`` names the record the
        test presses (default: record 1)."""

        # The test press runs before the remote sync: the hub runs Wifi
        # commands itself, and no write may land mid-sync.
        delivery = await self._async_deploy_delivery_test(
            device_key=normalized_device_key,
            hub_device_id=dev_id,
            transport=selected_transport,
            request_port=request_port,
            current_step=total_steps - 1,
            total_steps=total_steps,
            probe=probe,
        )

        if plan.steps or repaired_order:
            self._set_command_sync_progress(
                device_key=normalized_device_key,
                current_step=total_steps - 1,
                total_steps=total_steps,
                phase="resyncing_remote",
                step_kind=None,
                step_name=None,
                message="Resyncing physical remote",
            )
            # A per-item sync of each entity the plan changed for the remotes
            # (seconds, bench_333); renames reach them alone, and a favorite
            # or keymap step or an X1 order repair synced its activity itself.
            touched = [e for e in entities_touched_by(plan.steps, dev_id) if e not in item_synced]
            await self.async_sync_remotes_after_write(touched=touched)

        self._set_command_sync_progress(
            device_key=normalized_device_key,
            status="success",
            current_step=total_steps,
            total_steps=total_steps,
            phase="updated_in_place" if plan.steps else "already_current",
            message="Wifi Device updated in place"
            if plan.steps
            else "Wifi Device already up to date",
            wifi_device_id=dev_id,
            commands_hash=commands_hash,
            delivery=delivery,
        )
        _LOGGER.info(
            "[%s] in-place sync applied %d step(s) to device %d (activities %s)",
            self.entry_id, len(plan.steps), dev_id, touched_acts,
        )
        return {
            "status": "success",
            "wifi_device_id": dev_id,
            "commands_hash": commands_hash,
            "activities": touched_acts,
            "inplace": True,
            "steps": len(plan.steps),
            "delivery": delivery,
            **(extra or {}),
        }

    async def _async_deploy_delivery_test(
        self,
        *,
        device_key: str,
        hub_device_id: int,
        transport: str,
        request_port: int,
        current_step: int,
        total_steps: int,
        probe: tuple[int, set[tuple[int, str]]] | None = None,
    ) -> dict[str, Any] | None:
        """The deploy's test press (every deploy, every transport). Its
        result is reported, never raised: a press that does not arrive is a
        network problem, and the records are on the hub either way.
        ``probe`` is the record to press and the callback paths it may
        arrive on (default: record 1, slot 0 short)."""

        self._set_command_sync_progress(
            device_key=device_key,
            current_step=current_step,
            total_steps=total_steps,
            phase="testing_delivery",
            step_kind=None,
            step_name=None,
            message="Testing that button presses reach Home Assistant",
        )
        try:
            if transport == WIFI_TRANSPORT_MQTT:
                await self.async_update_wifi_mqtt_ingress()
            target = await self._async_wifi_delivery_target(transport, request_port=request_port)
            return await self.async_probe_wifi_delivery(
                device_key=device_key,
                hub_device_id=hub_device_id,
                transport=transport,
                target=target,
                probe=probe,
            )
        except Exception:  # noqa: BLE001 - the test never fails a deploy
            self._log.warning(
                "[%s] delivery test of Wifi Device %s could not run",
                self.entry_id,
                device_key,
                exc_info=True,
            )
            return None

    async def async_sync_command_config(
        self,
        *,
        command_payload: dict[str, Any],
        request_port: int,
        device_key: str = DEFAULT_WIFI_DEVICE_KEY,
        device_name: str = "Home Assistant",
    ) -> dict[str, Any]:
        """Deploy one Wifi Device's config to the hub and test delivery."""

        if self._command_sync_lock.locked():
            raise WifiSyncError("sync_in_progress", "sync_in_progress")

        # One write batch for the whole deploy (joins the caller's hub work
        # when there is one): the favorite, keymap, order and create syncs
        # go out once, after the last write and read (#328).
        async with self._command_sync_lock, self.async_write_batch():
            commands = list(command_payload.get("commands") or [])
            normalized_device_key = "".join(ch for ch in str(device_key or DEFAULT_WIFI_DEVICE_KEY).lower() if ch.isalnum()) or DEFAULT_WIFI_DEVICE_KEY
            if command_payload.get("model") == wifi_model.WIFI_MODEL and isinstance(
                command_payload.get("wifi"), dict
            ):
                # One record per command (redesign plan R3c), the Wifi
                # Events device after its upgrade included (plan 4.6).
                return await self._async_sync_wifi_model_device(
                    command_payload=command_payload,
                    request_port=request_port,
                    normalized_device_key=normalized_device_key,
                    device_name=device_name,
                )
            # Per-record slot count (store payloads carry it; default 10).
            # The Wifi Events record deploys 25 slots, one record each
            # (wifi-events-single-record-plan); user devices deploy a short
            # and a long record per slot.
            try:
                slot_count = int(command_payload.get("slot_count"))
            except (TypeError, ValueError):
                slot_count = _WIFI_COMMAND_SLOT_COUNT
            if not (1 <= slot_count <= 100):
                slot_count = _WIFI_COMMAND_SLOT_COUNT
            configured_slots = count_configured_command_slots(
                commands,
                slot_count=slot_count,
                single_record=is_wifi_events_device_key(normalized_device_key),
            )
            commands_hash = str(command_payload.get("commands_hash") or "")
            deployed_commands_hash = str(command_payload.get("deployed_commands_hash") or "")
            deployed_device_id = command_payload.get("deployed_device_id")
            selected_transport = self._select_wifi_command_transport(command_payload)
            # A transport switch: the record is deployed over the other
            # transport (wifi-events-transport-plan §4).
            transport_switch_from: str | None = None
            already_deployed = isinstance(deployed_device_id, int) or bool(
                deployed_commands_hash.strip()
            )
            if already_deployed:
                deployed_transport_now = normalize_deployed_transport(
                    command_payload.get("deployed_transport")
                )
                if deployed_transport_now != selected_transport:
                    transport_switch_from = deployed_transport_now
                    self._log.info(
                        "[%s] Wifi Device %s switches delivery from %s to %s",
                        self.entry_id,
                        normalized_device_key,
                        deployed_transport_now,
                        selected_transport,
                    )
            # The store's commands_hash follows the record's stored transport
            # (deployed, else requested); this deploy may write another one
            # (a switch, an HTTP deploy that falls back from an unavailable
            # MQTT wish), whose listener-port rule then decides (MQTT hashes
            # with port 0). The brand and the deployed hash written below
            # match what the store computes once deployed_transport has moved
            # (wifi-events-transport-plan §4, §5).
            target_hash_port = 0 if selected_transport == WIFI_TRANSPORT_MQTT else int(request_port)
            if target_hash_port != record_hash_listen_port(command_payload, request_port):
                commands_hash = compute_commands_hash(
                    commands,
                    device_name=device_name,
                    roku_listen_port=target_hash_port,
                    power_on_command_id=command_payload.get("power_on_command_id"),
                    power_off_command_id=command_payload.get("power_off_command_id"),
                    slot_count=slot_count,
                    single_record=is_wifi_events_device_key(normalized_device_key),
                )
            brand_name = f"{COMMAND_BRAND_PREFIX}-{normalized_device_key}-{commands_hash}"
            total_steps = 8 if configured_slots > 0 else 7
            store = await async_get_command_config_store(self.hass)
            self._set_command_sync_progress(
                device_key=normalized_device_key,
                status="running",
                current_step=0,
                total_steps=total_steps,
                phase="starting",
                message="Starting sync",
                error_code=None,
                # Carried across every later step so the control panel can
                # label the whole run as a delivery switch; cleared on
                # every other deploy.
                transport_switch=(
                    selected_transport if transport_switch_from is not None else None
                ),
                # The test press's result, set when the deploy ends.
                delivery=None,
            )
            run = _DeployRun(
                commands=commands,
                command_payload=command_payload,
                normalized_device_key=normalized_device_key,
                slot_count=slot_count,
                configured_slots=configured_slots,
                commands_hash=commands_hash,
                deployed_commands_hash=deployed_commands_hash,
                deployed_device_id=deployed_device_id,
                brand_name=brand_name,
                selected_transport=selected_transport,
                total_steps=total_steps,
                store=store,
                request_port=request_port,
                device_name=device_name,
                transport_switch_from=transport_switch_from,
            )

            try:
                await self._deploy_preflight(run)
                if run.configured_slots == 0:
                    return await self._deploy_teardown_zero_slots(run)

                # ── In-place re-sync: with exactly one managed device
                # matched, edit it in place so its device id (and everything
                # the user attached to it in the app) survives. Declines —
                # port change, drift, planner fallback, no snapshot — fall
                # through to the replace path below. A failure AFTER writes
                # started raises instead (never replace on top of a
                # half-applied edit). docs/internal/wifi-inplace-deploy-plan.md
                # A transport switch never runs in place: the device class
                # is fixed at create (wifi-events-transport-plan §4), so it
                # takes the replace path, whose retarget step keeps the
                # references.
                if len(run.managed) == 1 and run.transport_switch_from is None:
                    inplace_result = await self._async_try_inplace_command_sync(
                        managed_device_id=run.managed[0][0],
                        commands=commands,
                        command_payload=command_payload,
                        normalized_device_key=normalized_device_key,
                        brand_name=brand_name,
                        device_name=device_name,
                        commands_hash=commands_hash,
                        request_port=request_port,
                        store=store,
                        slot_count=slot_count,
                        selected_transport=selected_transport,
                    )
                    if inplace_result is not None:
                        return inplace_result
                await self._deploy_replace_create_and_verify(run)
                await self._deploy_attach(run)
                return await self._deploy_epilogue(run)
            except Exception as err:
                code, message = wifi_sync_failure(err)
                self._log.warning(
                    "[%s] Wifi Commands sync of %s stopped (%s): %s",
                    self.entry_id,
                    normalized_device_key,
                    code,
                    err,
                )
                self._set_command_sync_progress(
                    device_key=normalized_device_key,
                    status="failed",
                    error_code=code,
                    message=message,
                )
                raise

    # ── One record per command (redesign plan R3c) ─────────────────────

    async def _async_sync_wifi_model_device(
        self,
        *,
        command_payload: dict[str, Any],
        request_port: int,
        normalized_device_key: str,
        device_name: str,
    ) -> dict[str, Any]:
        """Deploy a device on the one-record-per-command model: in place
        when its device is on the hub and nothing outside Home Assistant
        changed its records, otherwise a new device that takes over the
        old one's references (runs inside the sync lock and write batch)."""

        model = wifi_model.normalize_wifi_model(command_payload.get("wifi"))
        commands = wifi_model.ordered_commands(model)
        deployed_commands_hash = str(command_payload.get("deployed_commands_hash") or "")
        deployed_device_id = command_payload.get("deployed_device_id")
        selected_transport = self._select_wifi_command_transport(command_payload)
        transport_switch_from: str | None = None
        if isinstance(deployed_device_id, int) or deployed_commands_hash.strip():
            deployed_transport_now = normalize_deployed_transport(command_payload.get("deployed_transport"))
            if deployed_transport_now != selected_transport:
                transport_switch_from = deployed_transport_now
        hash_port = 0 if selected_transport == WIFI_TRANSPORT_MQTT else int(request_port)
        commands_hash = wifi_model.compute_wifi_model_hash(
            model, device_name=device_name, roku_listen_port=hash_port
        )
        total_steps = 8 if commands else 7
        store = await async_get_command_config_store(self.hass)
        self._set_command_sync_progress(
            device_key=normalized_device_key,
            status="running",
            current_step=0,
            total_steps=total_steps,
            phase="starting",
            message="Starting sync",
            error_code=None,
            transport_switch=selected_transport if transport_switch_from is not None else None,
            delivery=None,
        )
        run = _DeployRun(
            commands=commands,
            command_payload=command_payload,
            normalized_device_key=normalized_device_key,
            slot_count=len(commands),
            configured_slots=len(commands),
            commands_hash=commands_hash,
            deployed_commands_hash=deployed_commands_hash,
            deployed_device_id=deployed_device_id,
            brand_name=f"{COMMAND_BRAND_PREFIX}-{normalized_device_key}-{commands_hash}",
            selected_transport=selected_transport,
            total_steps=total_steps,
            store=store,
            request_port=request_port,
            device_name=device_name,
            transport_switch_from=transport_switch_from,
            model=model,
        )
        try:
            await self._deploy_preflight(run)
            if not commands:
                return await self._deploy_teardown_zero_slots(run)
            if len(run.managed) == 1 and run.transport_switch_from is None:
                result = await self._async_try_inplace_model_sync(run)
                if result is not None:
                    return result
            return await self._async_build_model_device(run)
        except Exception as err:
            code, message = wifi_sync_failure(err)
            self._log.warning(
                "[%s] Wifi Commands sync of %s stopped (%s): %s",
                self.entry_id,
                normalized_device_key,
                code,
                err,
            )
            self._set_command_sync_progress(
                device_key=normalized_device_key,
                status="failed",
                error_code=code,
                message=message,
            )
            raise

    def _device_page_long_press(self) -> bool:
        """The X2's device page ignores long presses (bench_359)."""

        return self.version != HUB_VERSION_X2

    @staticmethod
    def _events_legacy_long_from(run: _DeployRun) -> int | None:
        """For the Wifi Events device while the hub may still hold long
        records of the two-record layout: the slot count above which a
        record id is such a long record (its references fold onto the
        event's own record). None otherwise."""

        if not is_wifi_events_device_key(run.normalized_device_key):
            return None
        deployed = (run.model or {}).get("deployed")
        if isinstance(deployed, dict) and "legacy_commands" in deployed:
            return int(deployed.get("legacy_slot_count") or 0) or None
        return None

    def _model_desired_snapshot(self, model: dict[str, Any], device_id: int, run: _DeployRun) -> ManagedWifiSnapshot:
        """The config's side of a sync. Its inputs are not in it: they are
        set in the activity editor, and an ``input_activity_id`` a command
        still carries from before 0.7.5 no longer writes anything."""

        return without_inputs(
            desired_snapshot_from_wifi_model(
                model,
                device_id=device_id,
                device_name=run.device_name,
                brand=run.brand_name,
                hard_button_codes=_HARD_BUTTON_TO_CODE,
                device_page_long_press=self._device_page_long_press(),
            )
        )

    def _model_owned_snapshot(self, model: dict[str, Any], device_id: int) -> ManagedWifiSnapshot | None:
        """What the last sync put on the hub, for the ownership rule: the
        10-slot layout right after an upgrade, else the deployed model.
        Inputs are never owned, so a sync never cleans one up."""

        deployed = model.get("deployed")
        if not isinstance(deployed, dict):
            return None
        if "legacy_commands" in deployed:
            count = int(deployed.get("legacy_slot_count") or _WIFI_COMMAND_SLOT_COUNT)
            return without_inputs(
                desired_snapshot_from_config(
                    {"commands": deployed.get("legacy_commands") or []},
                    device_id=device_id,
                    device_name="",
                    brand="",
                    hard_button_codes=_HARD_BUTTON_TO_CODE,
                    slot_count=count,
                    long_press_offset=count,
                )
            )
        return without_inputs(
            desired_snapshot_from_wifi_model(
                deployed,
                device_id=device_id,
                device_name="",
                brand="",
                hard_button_codes=_HARD_BUTTON_TO_CODE,
                device_page_long_press=self._device_page_long_press(),
            )
        )

    @staticmethod
    def _keep_referenced_records(
        desired: ManagedWifiSnapshot,
        live_slots: Any,
        refs: dict[int, list[dict[str, Any]]],
    ) -> tuple[ManagedWifiSnapshot, dict[int, str], dict[int, list[dict[str, Any]]]]:
        """A record the config dropped that something outside it points at
        stays on the hub (D5): returns the desired snapshot with those
        records, their labels, and why each stays."""

        kept = {
            cid: str(live_slots[cid].label)
            for cid in sorted(set(live_slots) - set(desired.slots))
            if refs.get(cid)
        }
        if not kept:
            return desired, {}, {}
        slots = {**desired.slots, **{cid: WifiCommandSlot(command_id=cid, label=label) for cid, label in kept.items()}}
        return replace(desired, slots=slots), kept, {cid: refs[cid] for cid in kept}

    @staticmethod
    def _kept_report(kept: dict[int, str], reasons: dict[int, list[dict[str, Any]]]) -> list[dict[str, Any]]:
        return [
            {"command_id": cid, "name": label, "reasons": list(reasons.get(cid) or [])}
            for cid, label in sorted(kept.items())
        ]

    @staticmethod
    def _model_probe(model: dict[str, Any], kept: dict[int, str]) -> tuple[int, set[tuple[int, str]]] | None:
        return wifi_model.probe_target(wifi_model.record_deploy(model, model, kept_labels=kept))

    async def _async_fill_model_command_adds(
        self, plan: Any, *, dev_id: int, live_ids: set[int], legacy_slot_count: int | None
    ) -> Any:
        """Give each ``command_add`` of a one-record-per-command device its
        record: a live sibling cloned with the new record's callback
        ``/<slot>/short``. A long-press twin kept from the 10-slot layout
        still calls back ``/<i>/long``, so that form is tried too."""

        def _tail(index: int, press: str) -> str:
            return self._proxy._build_launch_action_path(device_id=dev_id, command_index=index, press_type=press)

        added = {int(step.payload.get("command_id") or 0) for step in plan.steps if step.kind == "command_add"}
        template_id = min((cid for cid in live_ids if cid not in added), default=None)
        if template_id is None:
            return plan
        fetched = await self.async_fetch_blob(dev_id, template_id)
        rows = [row for row in (fetched or {}).get("commands") or [] if int(row.get("command_id") or 0) == template_id]
        template = rows[0].get("decoded") if rows else None
        if not isinstance(template, dict):
            _LOGGER.warning(
                "[%s] no decodable template record %d on device %d to add records from",
                self.entry_id, template_id, dev_id,
            )
            return plan
        tails = [_tail(template_id - 1, "short")]
        if isinstance(legacy_slot_count, int) and template_id > legacy_slot_count:
            tails.append(_tail(template_id - 1 - legacy_slot_count, "long"))
        steps = []
        for step in plan.steps:
            if step.kind == "command_add":
                command_id = int(step.payload.get("command_id") or 0)
                restore_data = None
                for tail in tails:
                    restore_data = clone_wifi_record_for_add(
                        template, template_tail=tail, new_tail=_tail(command_id - 1, "short"), command_id=command_id
                    )
                    if restore_data is not None:
                        break
                if restore_data is not None:
                    step = replace(step, payload={**step.payload, "restore_data": restore_data})
                else:
                    _LOGGER.warning(
                        "[%s] template record %d on device %d has an unexpected shape; record %d cannot be added",
                        self.entry_id, template_id, dev_id, command_id,
                    )
            steps.append(step)
        return replace(plan, steps=tuple(steps))

    async def _async_try_inplace_model_sync(self, run: _DeployRun) -> dict[str, Any] | None:
        """The in-place sync of a one-record-per-command device, or ``None``
        when it declines (port change, no deployed snapshot, an incomplete
        read, records edited outside Home Assistant, a planner fallback).
        Raises once a write was rejected."""

        model = run.model or {}
        dev_id = int(run.managed[0][0])
        key = run.normalized_device_key
        if run.selected_transport == WIFI_TRANSPORT_HTTP and model.get("deployed_request_port") != run.request_port:
            _LOGGER.info(
                "[%s] in-place sync declined: request_port %s != deployed %s",
                self.entry_id, run.request_port, model.get("deployed_request_port"),
            )
            return None
        expected = wifi_model.deployed_label_map(model)
        owned = self._model_owned_snapshot(model, dev_id)
        if not expected or owned is None:
            _LOGGER.info("[%s] in-place sync declined: no deployed snapshot", self.entry_id)
            return None
        read = await self._async_read_inplace_baseline(dev_id, key)
        if read is None:
            return None
        device_entry, activity_entries = read
        baseline = baseline_snapshot_from_bundle(device_entry, activity_entries)
        if baseline.device_id != dev_id:
            return None
        desired = self._model_desired_snapshot(model, dev_id, run)
        live = classify_live_slots(baseline.slots, expected, desired.slots, label_key=self._hub_command_label)
        if live.drift:
            _LOGGER.info(
                "[%s] in-place sync declined: records changed outside Home Assistant (command ids %s)",
                self.entry_id, list(live.drift),
            )
            return None
        if live.resumed:
            _LOGGER.info(
                "[%s] in-place sync resuming an interrupted apply (command ids %s)",
                self.entry_id, list(live.resumed),
            )
        events = is_wifi_events_device_key(key)
        # Every reference to a Wifi Event comes from the activity editor, and
        # removing an event removes them (plan 4.6): no D5 for that device.
        refs = {} if events else foreign_record_refs(activity_entries, device_entry, device_id=dev_id, owned=owned)
        desired, kept, kept_reasons = self._keep_referenced_records(desired, baseline.slots, refs)
        desired = with_live_inputs(desired, baseline)
        if kept:
            _LOGGER.info(
                "[%s] keeping records %s that something outside Wifi Commands points at",
                self.entry_id, sorted(kept),
            )
        plan = build_wifi_inplace_plan(
            baseline,
            desired,
            deployed=owned,
            kept=kept_presses(activity_entries, {dev_id: owned}),
            label_key=self._hub_command_label,
        )
        if plan.is_fallback:
            _LOGGER.info("[%s] in-place sync declined by planner: %s", self.entry_id, plan.fallback_reason)
            return None
        long_from = self._events_legacy_long_from(run)
        if long_from is not None and any(
            step.kind == "command_delete" and int(step.payload.get("command_id") or 0) > long_from
            for step in plan.steps
        ):
            # Long records of the two-record Wifi Events layout: their
            # references move onto the event's own record before the
            # deletes would cascade them away (single-record plan §3.3).
            try:
                retarget = wifi_events_retarget_steps(activity_entries, device_id=dev_id, slot_count=long_from)
            except ValueError as err:
                raise WifiSyncError(
                    "inplace_failed", f"Could not move long-press assignments onto their Wifi Events: {err}"
                ) from err
            if retarget:
                plan = replace(plan, steps=(*retarget, *plan.steps))
        if any(step.kind == "command_add" for step in plan.steps):
            plan = await self._async_fill_model_command_adds(
                plan, dev_id=dev_id, live_ids=set(baseline.slots), legacy_slot_count=model.get("legacy_slot_count")
            )
        total_steps = len(plan.steps) + 2
        item_synced, touched_acts, repaired_order = await self._async_apply_inplace_plan(
            plan,
            dev_id=dev_id,
            normalized_device_key=key,
            total_steps=total_steps,
            repair_activities=set(desired.activities),
        )
        if run.store is not None:
            await run.store.async_save_deployed_wifi_model(
                self.entry_id,
                key,
                model,
                deployed_device_id=dev_id,
                commands_hash=run.commands_hash,
                kept_labels=kept,
                request_port=run.request_port if run.selected_transport == WIFI_TRANSPORT_HTTP else None,
            )
        return await self._async_finish_inplace_sync(
            plan,
            dev_id=dev_id,
            normalized_device_key=key,
            selected_transport=run.selected_transport,
            request_port=run.request_port,
            commands_hash=run.commands_hash,
            total_steps=total_steps,
            item_synced=item_synced,
            touched_acts=touched_acts,
            repaired_order=repaired_order,
            probe=self._model_probe(model, kept),
            extra={"kept_records": self._kept_report(kept, kept_reasons)},
        )

    async def _async_create_model_device(self, run: _DeployRun) -> int:
        """Create the hub device with the leading run of records (slots
        0..k-1, numbered by write order, bench_350), or one placeholder
        record the plan then deletes when slot 0 is not a command
        (bench_351). The plan adds the rest."""

        model = run.model or {}
        names = {int(c["slot"]): str(c["name"]) for c in model.get("commands") or []}
        leading: list[int] = []
        for slot in sorted(names):
            if slot != len(leading):
                break
            leading.append(slot)
        defs = [
            {"display_name": names[slot], "press_type": "short", "command_index": slot} for slot in leading
        ] or [{"display_name": "Command 1", "press_type": "short", "command_index": 0}]
        self._set_command_sync_progress(
            device_key=run.normalized_device_key,
            current_step=2,
            phase="creating_device",
            message="Creating Wifi Device on Hub",
        )
        create_started = time.monotonic()
        if run.selected_transport == WIFI_TRANSPORT_MQTT:
            created = await self.async_create_wifi_mqtt_device(
                device_name=run.device_name,
                commands=defs,
                brand_name=run.brand_name,
                power_on_command_id=None,
                power_off_command_id=None,
                input_command_ids=None,
            )
        else:
            created = await self.async_create_wifi_device(
                device_name=run.device_name,
                commands=defs,
                request_port=run.request_port,
                brand_name=run.brand_name,
                power_on_command_id=None,
                power_off_command_id=None,
                input_command_ids=None,
                send_remote_sync=False,
            )
        if not created or not created.get("device_id"):
            self._raise_if_remote_syncing(create_started)
            raise WifiSyncError("create_failed", "Failed creating Wifi Device")
        new_id = int(created["device_id"])
        cached = self._proxy.state.entities("device").get(new_id & 0xFF)
        self.devices[new_id & 0xFF] = (
            dict(cached) if isinstance(cached, dict) else {"brand": run.brand_name, "name": run.device_name}
        )
        self._devices_generation += 1
        self._bump_cache_generation()
        async_dispatcher_send(self.hass, signal_devices(self.entry_id))
        return new_id

    async def _async_run_model_steps(self, steps: list[Any], key: str) -> dict[str, Any]:
        if not steps:
            return {"status": "success"}
        loop = self.hass.loop

        def _progress(**data: Any) -> None:
            def _inner() -> None:
                self._set_command_sync_progress(
                    device_key=key,
                    step_kind=data.get("step_kind"),
                    step_name=data.get("step_name"),
                    message=str(data.get("message") or ""),
                )

            loop.call_soon_threadsafe(_inner)

        result = await self.hass.async_add_executor_job(
            partial(self._proxy.run_wifi_inplace_plan, WifiInplacePlan(steps=tuple(steps)), progress_callback=_progress)
        )
        self._set_command_sync_progress(device_key=key, step_kind=None, step_name=None)
        return result if isinstance(result, dict) else {"status": "failed", "message": "no result"}

    def _read_activity_rows(self, act_ids: list[int]) -> list[Any]:
        """Live reads of some activities, one per id; ``None`` for one that
        gave no answer."""

        # One activity catalog read for the loop (best effort), not one each.
        self._proxy._refresh_catalog("activities", timeout=5.0)
        return [self._proxy.backup_activity(act_id, refresh_catalog=False) for act_id in act_ids]

    async def _async_read_button_activities(
        self, run: _DeployRun, entries: list[dict[str, Any]]
    ) -> list[dict[str, Any]]:
        """*entries* plus a live read of each activity a button of this
        Wifi Device goes in and that is not among them. A button's row holds
        its short and its long press, so the write has to know the other
        one; without an answer nothing is written."""

        wanted = self._model_desired_snapshot(run.model or {}, 0, run)
        have = {int((entry.get("device") or {}).get("device_id") or 0) for entry in entries}
        missing = [
            act_id
            for act_id, refs in sorted(wanted.activities.items())
            if refs.bindings and act_id not in have and (not self.activities or act_id in self.activities)
        ]
        if not missing:
            return entries

        read = await self.hass.async_add_executor_job(self._read_activity_rows, missing)
        if not all(isinstance(entry, dict) for entry in read):
            raise WifiSyncError(
                "hub_no_answer",
                "Failed reading the buttons of the activities this Wifi Device goes in; nothing was written",
            )
        return [*entries, *read]

    async def _async_build_model_device(self, run: _DeployRun) -> dict[str, Any]:
        """A new hub device for a one-record-per-command config: the first
        deploy, or a rebuild when the in-place sync declined (a delivery
        switch, a listener port change, records edited outside Home
        Assistant). A rebuild joins every activity the old device was in,
        brings the records something else points at (D5), moves the old
        device's references over as the replace path does, then deletes it."""

        model = run.model or {}
        key = run.normalized_device_key
        old_ids = [int(row[0]) for row in run.managed]
        device_entries: list[Any] = []
        act_entries: list[dict[str, Any]] = []
        if old_ids and self.activities:
            pre = await self._async_read_replace_baseline(old_ids)
            if pre is None:
                if run.transport_switch_from is not None:
                    raise WifiSyncError(
                        "hub_no_answer",
                        "Failed reading the activities that reference the Wifi Device; "
                        "the delivery method was not changed",
                    )
                _LOGGER.info(
                    "[%s] activity reads unavailable; references to the replaced Wifi Device are not carried over",
                    self.entry_id,
                )
            else:
                device_entries, act_entries = pre
        button_entries = await self._async_read_button_activities(run, act_entries)

        new_id = await self._async_create_model_device(run)
        run.wifi_device_id = new_id
        desired = self._model_desired_snapshot(model, new_id, run)
        kept: dict[int, str] = {}
        kept_reasons: dict[int, list[dict[str, Any]]] = {}
        owned_by_old: dict[int, ManagedWifiSnapshot | None] = {}
        known = set(self.activities)
        for entry in device_entries:
            if not isinstance(entry, dict):
                continue
            old_id = int((entry.get("device") or {}).get("device_id") or 0)
            if not old_id:
                continue
            old = baseline_snapshot_from_bundle(entry, act_entries)
            owned = self._model_owned_snapshot(model, old_id)
            owned_by_old[old_id] = owned
            activities = dict(desired.activities)
            for act_id in old.activities:
                if act_id in activities or (known and act_id not in known):
                    continue
                activities[act_id] = WifiActivityRefs(activity_id=act_id)
            desired = replace(desired, activities=activities)
            if not is_wifi_events_device_key(key):  # no D5 for the Wifi Events device (plan 4.6)
                desired, more, reasons = self._keep_referenced_records(
                    desired, old.slots, foreign_record_refs(act_entries, entry, device_id=old_id, owned=owned)
                )
                kept.update(more)
                kept_reasons.update(reasons)
            if old.input_command_ids:
                reachable = {a: refs for a, refs in old.activities.items() if not known or a in known}
                desired = with_live_inputs(desired, replace(old, activities=reachable), rebuild=True)

        new_entry = await self.hass.async_add_executor_job(
            partial(self._proxy.backup_device, new_id, include_blobs=False)
        )
        if not isinstance(new_entry, dict):
            await self.async_delete_device(new_id)
            raise WifiSyncError("readback_failed", "The new Wifi Device could not be read back")
        baseline = baseline_snapshot_from_bundle(new_entry, [])
        plan = build_wifi_inplace_plan(
            baseline,
            desired,
            kept=kept_presses(button_entries, owned_by_old, moved_to=new_id),
            label_key=self._hub_command_label,
        )
        if plan.is_fallback:
            await self.async_delete_device(new_id)
            raise WifiSyncError("create_failed", f"Failed planning the new Wifi Device: {plan.fallback_reason}")
        if any(step.kind == "command_add" for step in plan.steps):
            plan = await self._async_fill_model_command_adds(
                plan, dev_id=new_id, live_ids=set(baseline.slots), legacy_slot_count=None
            )

        def _activity_ref(step: Any) -> bool:
            if step.kind in ("favorite_add", "favorite_delete"):
                return True
            return step.kind in ("binding_write", "binding_delete") and int(
                step.payload.get("activity_id") or 0
            ) != new_id

        # The device's own substance and its memberships first; favorites
        # and activity buttons after the old device's references moved, so
        # a reference carried with its place is not added a second time.
        self._set_command_sync_progress(
            device_key=key, current_step=3, phase="adding_to_activities", message="Adding Wifi Device to Activities"
        )
        steps_started = time.monotonic()
        result = await self._async_run_model_steps([s for s in plan.steps if not _activity_ref(s)], key)
        if result.get("status") != "success":
            await self.async_delete_device(new_id)
            self._raise_if_remote_syncing(steps_started)
            raise WifiSyncError(
                "attach_failed", f"Failed setting up the new Wifi Device: {result.get('message') or 'a write failed'}"
            )

        failed_writes: list[str] = []
        delete_confirmed_acts: set[int] = set()
        if old_ids:
            for old_id in old_ids:
                dispositions = replace_ref_dispositions(
                    act_entries, old_device_id=old_id, owned=owned_by_old.get(old_id), desired=desired
                )
                run.kept_refs[old_id] = dispositions.keep
                run.moved_favorites |= dispositions.carried_favorites
                run.moved_bindings |= dispositions.carried_bindings
            fold = self._events_legacy_long_from(run)
            referencing = sorted(
                {
                    int((entry.get("device") or {}).get("device_id") or 0)
                    for entry in act_entries
                    for old_id in old_ids
                    if retarget_device_refs(
                        entry, old_device_id=old_id, new_device_id=new_id, fold_long_ids_at=fold
                    )[1]
                }
                - {0}
            )
            run.pre_add_entries = act_entries
            run.old_device_ids = old_ids
            run.referencing_act_ids = referencing
            run.fold_long_ids_at = fold
            if referencing:
                await self._async_move_references_to_replacement(
                    run, old_device_ids=old_ids, referencing_act_ids=referencing, fold_long_ids_at=fold
                )
            self._set_command_sync_progress(
                device_key=key, current_step=4, phase="deleting_device", message="Deleting existing managed Wifi Device"
            )
            for old_id in old_ids:
                deleted = await self.async_delete_device(old_id, refresh_impacted_activities=False)
                if not deleted:
                    await self.async_delete_device(new_id)
                    raise WifiSyncError("delete_failed", f"Failed deleting managed device {old_id}")
                delete_confirmed_acts.update(
                    int(act) & 0xFF
                    for act in (
                        deleted.get("impacted_activities")
                        if deleted.get("impacted_activities") is not None
                        else deleted.get("confirmed_activities") or []
                    )
                )
            if referencing:
                await self._async_restore_membership_order(run, failed_writes)

        self._set_command_sync_progress(
            device_key=key, current_step=5, phase="applying_favorites", message="Applying activity favorites"
        )
        ref_steps = [
            step
            for step in plan.steps
            if _activity_ref(step)
            and not (
                step.kind == "favorite_add"
                and (int(step.payload["activity_id"]), int(step.payload["command_id"])) in run.moved_favorites
            )
            and not (
                step.kind == "binding_write"
                and (int(step.payload["activity_id"]), int(step.payload["button_id"])) in run.moved_bindings
            )
        ]
        if (await self._async_run_model_steps(ref_steps, key)).get("status") != "success":
            failed_writes.append("favorites and buttons")

        return await self._async_finish_model_build(
            run,
            new_id=new_id,
            desired=desired,
            kept=kept,
            kept_reasons=kept_reasons,
            delete_confirmed_acts=delete_confirmed_acts,
            failed_writes=failed_writes,
        )

    async def _async_finish_model_build(
        self,
        run: _DeployRun,
        *,
        new_id: int,
        desired: ManagedWifiSnapshot,
        kept: dict[int, str],
        kept_reasons: dict[int, list[dict[str, Any]]],
        delete_confirmed_acts: set[int],
        failed_writes: list[str],
    ) -> dict[str, Any]:
        """Re-warm, persist, save the deploy, test, resync the remote."""

        model = run.model or {}
        key = run.normalized_device_key
        self._set_command_sync_progress(
            device_key=key, current_step=7, phase="refreshing_maps", message="Refreshing activity maps and buttons"
        )
        try:
            await self.hass.async_add_executor_job(
                partial(self._proxy.backup_device, new_id, include_blobs=False, reuse_commands=False)
            )
        except Exception:  # noqa: BLE001 - warm is best-effort tail work
            self._log.warning("[%s] deploy finished, but the post-deploy device warm failed", self.entry_id, exc_info=True)
        touched = set(desired.activities) | set(run.referencing_act_ids)
        await self._async_repair_x1_quick_access(
            sorted(touched | {act for act in delete_confirmed_acts if act in self.activities})
        )
        favorite_acts = {act for act, refs in desired.activities.items() if refs.favorites}
        for act_id in sorted(touched | delete_confirmed_acts):
            if self.activities and act_id not in self.activities:
                continue
            await self._async_fetch_activity_commands(act_id)
            if act_id in favorite_acts:
                await self.async_request_favorites_order(act_id)
        self._bump_cache_generation()
        async_dispatcher_send(self.hass, signal_devices(self.entry_id))
        async_dispatcher_send(self.hass, signal_commands(self.entry_id))
        try:
            await self._async_persist_cache_if_enabled()
        except Exception:  # noqa: BLE001 - persist is best-effort
            self._log.debug("[%s] post-deploy cache persist failed", self.entry_id, exc_info=True)

        if run.store is not None:
            await run.store.async_save_deployed_wifi_model(
                self.entry_id,
                key,
                model,
                deployed_device_id=new_id,
                # An empty hash reads as "sync needed" in the card.
                commands_hash="" if failed_writes else run.commands_hash,
                kept_labels=kept,
                request_port=run.request_port if run.selected_transport == WIFI_TRANSPORT_HTTP else None,
                deployed_transport=run.selected_transport,
            )
        await self.async_update_wifi_mqtt_ingress()
        delivery = None
        if not failed_writes:
            delivery = await self._async_deploy_delivery_test(
                device_key=key,
                hub_device_id=new_id,
                transport=run.selected_transport,
                request_port=run.request_port,
                current_step=8,
                total_steps=run.total_steps,
                probe=self._model_probe(model, kept),
            )
        self._set_command_sync_progress(
            device_key=key, current_step=8, phase="resyncing_remote", message="Resyncing physical remote"
        )
        referencing_now = await self.hass.async_add_executor_job(self._proxy.activities_referencing_device, new_id)
        await self.async_sync_remotes_after_write(
            created=(new_id,), touched=tuple(dict.fromkeys((*run.referencing_act_ids, *referencing_now)))
        )
        if (
            run.selected_transport != WIFI_TRANSPORT_HTTP
            and self.roku_server_enabled
            and not await self._async_wifi_listener_needed()
        ):
            await self.async_set_roku_server_enabled(False)
        if failed_writes:
            raise WifiSyncError(
                "writes_refused",
                f"Failed applying {len(failed_writes)} hub write(s) ({', '.join(failed_writes)}); "
                "the Wifi Device is deployed, sync again to repair it",
            )
        self._set_command_sync_progress(
            device_key=key,
            status="success",
            current_step=8,
            total_steps=run.total_steps,
            phase="complete",
            message="Sync complete",
            wifi_device_id=new_id,
            commands_hash=run.commands_hash,
            delivery=delivery,
        )
        return {
            "status": "success",
            "wifi_device_id": new_id,
            "commands_hash": run.commands_hash,
            "activities": sorted(desired.activities),
            "delivery": delivery,
            "kept_records": self._kept_report(kept, kept_reasons),
        }

    async def _deploy_preflight(self, run: _DeployRun) -> None:
        """Step 1: the listener, the activity check against a fresh hub read,
        and the managed device(s) this deploy replaces or edits."""

        commands = run.commands
        command_payload = run.command_payload
        normalized_device_key = run.normalized_device_key
        slot_count = run.slot_count
        configured_slots = run.configured_slots
        commands_hash = run.commands_hash
        deployed_commands_hash = run.deployed_commands_hash
        deployed_device_id = run.deployed_device_id
        selected_transport = run.selected_transport
        store = run.store
        request_port = run.request_port

        self._set_command_sync_progress(
            device_key=normalized_device_key,
            current_step=1,
            phase="enabling_device",
            message="Ensuring Wifi Device is enabled",
        )
        if (
            configured_slots > 0
            and selected_transport == WIFI_TRANSPORT_MQTT
            and normalize_wifi_transport(command_payload.get("deployed_transport"))
            != WIFI_TRANSPORT_MQTT
        ):
            await self._async_mqtt_precheck(normalized_device_key)
        if (
            configured_slots > 0
            and selected_transport == WIFI_TRANSPORT_HTTP
            and not self.roku_server_enabled
        ):
            await self.async_set_roku_server_enabled(True)
            from .roku_listener import async_get_roku_listener

            listener = await async_get_roku_listener(self.hass)
            listener_error = listener.get_last_start_error()
            if listener_error:
                raise WifiSyncError(
                    "port_in_use",
                    "Unable to enable Wifi Device (Roku/HTTP Listener): "
                    f"port {request_port} may already be in use"
                )

        referenced_activity_ids: set[int] = set()
        for slot in commands[:slot_count]:
            if not isinstance(slot, dict):
                continue
            # A slot's activities list only means something for
            # favorites and hard-button bindings. The command editor
            # auto-selects a default activity and hides (without
            # clearing) the selection when both toggles are off, so an
            # orphaned list must not pull the device into activities
            # the user never sees referenced (issue #258).
            slot_activities_active = bool(slot.get("add_as_favorite")) or bool(
                str(slot.get("hard_button") or "").strip()
            )
            raw_activities = slot.get("activities")
            if slot_activities_active and isinstance(raw_activities, list):
                for act in raw_activities:
                    try:
                        referenced_activity_ids.add(int(act))
                    except (TypeError, ValueError):
                        continue
            # Only the 10-slot replace path still writes a stored input.
            raw_input_activity_id = "" if run.model else str(slot.get("input_activity_id") or "").strip()
            if raw_input_activity_id:
                try:
                    referenced_activity_ids.add(int(raw_input_activity_id))
                except (TypeError, ValueError):
                    pass

        # Validate the configured activities against a fresh hub read
        # BEFORE the destructive delete/recreate below. The hub reuses
        # freed activity ids, so an id picked earlier can silently come
        # to mean a different activity after the user deletes/recreates
        # activities in the Sofabaton app (issue #258). The label
        # snapshot taken at configuration time lets us tell "renamed or
        # reused" apart from "unchanged"; on any mismatch we abort with
        # an actionable message instead of deploying into the wrong
        # activity. Skipped when the proxy cannot issue commands (hub
        # link down or the Sofabaton app attached): the deploy cannot
        # proceed there anyway and fails on its first write.
        if (
            configured_slots > 0
            and referenced_activity_ids
            and self._proxy.can_issue_commands()
        ):
            self._set_command_sync_progress(
                device_key=normalized_device_key,
                phase="validating_activities",
                message="Validating Activities against the hub",
            )
            try:
                activity_snapshot = await self.async_request_catalog("activities")
            except TimeoutError as err:
                raise WifiSyncError(
                    "hub_no_answer",
                    "Failed to refresh the Activity list from the hub; "
                    "sync aborted rather than deploying against a stale catalog"
                ) from err
            stored_activity_labels = command_payload.get("activity_labels")
            if isinstance(stored_activity_labels, dict):
                label_mismatches: list[str] = []
                for act_id in sorted(referenced_activity_ids):
                    stored_label = str(
                        stored_activity_labels.get(str(act_id)) or ""
                    ).strip()
                    if not stored_label:
                        continue
                    # Validate against the snapshot the refresh
                    # returned, not self.activities: the burst
                    # callback that updates the latter may still
                    # be queued behind an older one.
                    entry = activity_snapshot.get(act_id)
                    if entry is None:
                        # Deleted activities are dropped from the
                        # deploy further down, matching the existing
                        # recover-from-missing-target behavior.
                        continue
                    hub_label = str(entry.get("name") or "").strip()
                    if hub_label and hub_label != stored_label:
                        label_mismatches.append(
                            f'Activity {act_id} was "{stored_label}" when this '
                            f'Wifi Device was configured but is now "{hub_label}"'
                        )
                if label_mismatches:
                    raise WifiSyncError(
                        "activities_changed",
                        "Failed Activity validation: "
                        + "; ".join(label_mismatches)
                        + ". Activities on the hub changed since this Wifi Device "
                        "was configured (deleting and recreating an Activity reuses "
                        "its id). Re-select the Activities in the Wifi Command "
                        "configuration, save, and sync again."
                    )

        try:
            device_snapshot = await self._async_refresh_devices_snapshot()
        except TimeoutError as err:
            raise WifiSyncError(
                "hub_no_answer",
                "Failed to refresh the Device list from the hub; "
                "sync aborted rather than deploying against a stale catalog"
            ) from err
        managed_devices = self._managed_wifi_devices(device_snapshot)
        stored_devices = await store.async_list_hub_devices(self.entry_id) if store is not None else None
        managed, ambiguous = self._match_managed_wifi_devices(
            managed_devices=managed_devices,
            stored_devices=stored_devices,
            device_key=normalized_device_key,
            deployed_device_id=deployed_device_id,
            deployed_commands_hash=deployed_commands_hash,
            commands_hash=commands_hash,
        )
        if ambiguous:
            raise WifiSyncError(
                "device_ambiguous",
                "Unable to safely identify existing managed Wifi Device; multiple matches found"
            )

        run.referenced_activity_ids = referenced_activity_ids
        run.managed = managed


    async def _async_mqtt_precheck(self, device_key: str) -> None:
        """Both ends of the broker link, before an MQTT deploy writes a
        device that could not work: Home Assistant's MQTT integration
        connected, and the hub's own broker link (when the hub answers;
        an unknown answer deploys and lets the test press tell)."""

        self._set_command_sync_progress(
            device_key=device_key,
            phase="checking_broker",
            message="Checking the MQTT broker link",
        )
        if hub_mqtt_link.ha_mqtt_connected(self.hass) is False:
            raise WifiSyncError(
                "mqtt_not_connected",
                "Home Assistant's MQTT integration is not connected to a broker",
            )
        if await hub_mqtt_link.async_hub_mqtt_status(self.hass, self) is False:
            raise WifiSyncError(
                "hub_mqtt_not_connected",
                "The hub reports no MQTT broker connection; set its broker first",
            )

    async def _deploy_teardown_zero_slots(self, run: _DeployRun) -> dict[str, Any]:
        """No configured slots: delete the managed device and forget the deploy."""

        normalized_device_key = run.normalized_device_key
        managed = run.managed
        store = run.store
        total_steps = run.total_steps
        commands_hash = run.commands_hash

        self._set_command_sync_progress(
            device_key=normalized_device_key,
            current_step=2,
            phase="deleting_device",
            message="Deleting existing managed Wifi Device",
        )
        for dev_id, _managed_key, _managed_hash, _brand in managed:
            result = await self.async_delete_device(dev_id)
            if not result:
                raise WifiSyncError(
                    "delete_failed", f"Failed deleting managed device {dev_id}"
                )

        if store is not None and run.model is not None:
            await store.async_save_deployed_wifi_model(
                self.entry_id, normalized_device_key, None, deployed_device_id=None, commands_hash=""
            )
        elif store is not None:
            await store.async_save_deployed_wifi_commands(
                self.entry_id,
                normalized_device_key,
                [],
                deployed_device_id=None,
                commands_hash="",
            )
        await self.async_update_wifi_mqtt_ingress()

        if self.roku_server_enabled and not await self._async_wifi_listener_needed():
            self._set_command_sync_progress(
                device_key=normalized_device_key,
                current_step=3,
                phase="disabling_device",
                message="Disabling Wifi Device",
            )
            await self.async_set_roku_server_enabled(False)

        self._set_command_sync_progress(
            device_key=normalized_device_key,
            status="success",
            current_step=7,
            total_steps=total_steps,
            phase="device_removed",
            message="No configured slots; managed Wifi Device removed",
            wifi_device_id=None,
            commands_hash=commands_hash,
        )
        return {
            "status": "success",
            "wifi_device_id": None,
            "commands_hash": commands_hash,
            "activities": [],
            "deleted_managed_devices": len(managed),
        }


    async def _deploy_replace_create_and_verify(self, run: _DeployRun) -> None:
        """Step 2 (replace path): create the new device and, when it replaces
        one, verify its command table before anything else is touched."""

        commands = run.commands
        command_payload = run.command_payload
        normalized_device_key = run.normalized_device_key
        slot_count = run.slot_count
        brand_name = run.brand_name
        selected_transport = run.selected_transport
        device_name = run.device_name
        request_port = run.request_port
        managed = run.managed

        command_defs: list[dict[str, Any]] = []
        input_command_ids: list[int] = []
        activity_input_command_ids: dict[int, int] = {}
        max_power_command_id = min(len(commands), _WIFI_COMMAND_SLOT_COUNT)
        raw_power_on_command_id = command_payload.get("power_on_command_id")
        raw_power_off_command_id = command_payload.get("power_off_command_id")
        power_on_command_id = normalize_power_command_id(
            raw_power_on_command_id,
            max_command_id=max_power_command_id,
        )
        power_off_command_id = normalize_power_command_id(
            raw_power_off_command_id,
            max_command_id=max_power_command_id,
        )
        if raw_power_on_command_id is not None and power_on_command_id is None:
            raise WifiSyncError(
                "invalid_power_command",
                f"power_on_command_id must be between 1 and {max_power_command_id}"
            )
        if raw_power_off_command_id is not None and power_off_command_id is None:
            raise WifiSyncError(
                "invalid_power_command",
                f"power_off_command_id must be between 1 and {max_power_command_id}"
            )
        for idx, slot in enumerate(commands[:slot_count]):
            raw_input_activity_id = str(slot.get("input_activity_id") or "").strip()
            if not raw_input_activity_id:
                continue
            try:
                input_activity_id = int(raw_input_activity_id)
            except (TypeError, ValueError):
                continue
            command_id = idx + 1
            input_command_ids.append(command_id)
            activity_input_command_ids.setdefault(input_activity_id, command_id)
        for idx, slot in enumerate(commands[:slot_count]):
            name = str(slot.get("name") or f"Command {idx + 1}").strip() or f"Command {idx + 1}"
            command_defs.append(
                {
                    "display_name": name,
                    "press_type": "short",
                    "command_index": idx,
                }
            )
        # The Wifi Events device gets no long records: an event is one
        # record (wifi-events-single-record-plan).
        long_slots = (
            [] if is_wifi_events_device_key(normalized_device_key) else commands[:slot_count]
        )
        for idx, slot in enumerate(long_slots):
            name = str(slot.get("name") or f"Command {idx + 1}").strip() or f"Command {idx + 1}"
            command_defs.append(
                {
                    "display_name": f"{name} Long Press",
                    "press_type": "long",
                    "command_index": idx,
                }
            )

        self._set_command_sync_progress(
            device_key=normalized_device_key,
            current_step=2,
            phase="creating_device",
            message="Creating Wifi Device on Hub",
        )
        create_started = time.monotonic()
        if selected_transport == WIFI_TRANSPORT_MQTT:
            created = await self.async_create_wifi_mqtt_device(
                device_name=device_name,
                commands=command_defs,
                brand_name=brand_name,
                power_on_command_id=power_on_command_id,
                power_off_command_id=power_off_command_id,
                input_command_ids=input_command_ids or None,
            )
        else:
            created = await self.async_create_wifi_device(
                device_name=device_name,
                commands=command_defs,
                request_port=request_port,
                brand_name=brand_name,
                power_on_command_id=power_on_command_id,
                power_off_command_id=power_off_command_id,
                input_command_ids=input_command_ids or None,
                # The deploy keeps writing after the create
                # (memberships, favorites, bindings); the single
                # terminal resync at the end of this pipeline
                # covers the remote. A mid-batch trigger here
                # aborts/restarts the remote's multi-minute full
                # sync (bench 2026-08-27).
                send_remote_sync=False,
            )
        if not created or not created.get("device_id"):
            self._raise_if_remote_syncing(create_started)
            raise WifiSyncError("create_failed", "Failed creating Wifi Device")

        wifi_device_id = int(created["device_id"])
        # An ACK only proves the hub accepted each frame. Verify that
        # every command row survived the create transaction before
        # touching activities or deleting the old managed device.
        if managed:
            await self.async_fetch_device_commands(wifi_device_id)
            command_rows, commands_ready = (
                await self.hass.async_add_executor_job(
                    partial(
                        self._proxy.get_commands_for_entity,
                        wifi_device_id,
                        fetch_if_missing=False,
                    )
                )
            )
            # Compare labels as the hub stores them (fixed-width
            # slot): a 31-character "<name> Long Press" comes back
            # cut to 30 and is still the row we wrote.
            actual_commands = {
                int(command_id) & 0xFF: self._hub_command_label(str(label))
                for command_id, label in dict(command_rows or {}).items()
            }
            expected_commands = {
                idx + 1: self._hub_command_label(str(command["display_name"]))
                for idx, command in enumerate(command_defs)
            }
            if not commands_ready or actual_commands != expected_commands:
                mismatched = sorted(
                    cid
                    for cid in set(actual_commands) | set(expected_commands)
                    if actual_commands.get(cid) != expected_commands.get(cid)
                )
                _LOGGER.warning(
                    "[%s] sync_command_config: replacement Wifi Device %d failed "
                    "command readback (table complete=%s, %d rows read, %d expected); "
                    "mismatched ids: %s",
                    self.entry_id,
                    wifi_device_id,
                    commands_ready,
                    len(actual_commands),
                    len(expected_commands),
                    "; ".join(
                        f"{cid}: hub={actual_commands.get(cid)!r} "
                        f"expected={expected_commands.get(cid)!r}"
                        for cid in mismatched[:10]
                    )
                    or "none",
                )
                await self.async_delete_device(wifi_device_id)
                raise WifiSyncError(
                    "readback_failed",
                    "The replacement Wifi Device did not pass command "
                    "readback; the existing device was kept unchanged"
                )
        cached_created_device = self._proxy.state.entities("device").get(wifi_device_id & 0xFF)
        if isinstance(cached_created_device, dict):
            self.devices[wifi_device_id & 0xFF] = dict(cached_created_device)
        else:
            self.devices[wifi_device_id & 0xFF] = {
                "brand": brand_name,
                "name": device_name,
            }
        self._devices_generation += 1
        self._bump_cache_generation()
        async_dispatcher_send(self.hass, signal_devices(self.entry_id))

        run.activity_input_command_ids = activity_input_command_ids
        run.wifi_device_id = wifi_device_id


    async def _deploy_attach(self, run: _DeployRun) -> None:
        """Steps 3-6: join the activities, delete the old device, favorites and
        their order, activity and device-page bindings."""

        commands = run.commands
        normalized_device_key = run.normalized_device_key
        slot_count = run.slot_count
        referenced_activity_ids = run.referenced_activity_ids
        managed = run.managed
        wifi_device_id = run.wifi_device_id
        activity_input_command_ids = run.activity_input_command_ids

        # Validated against a fresh hub catalog in the preflight above.
        activity_ids: set[int] = set(referenced_activity_ids)

        # Drop activity ids that no longer exist on this hub (e.g. the
        # user deleted an activity that a previous deploy linked to).
        # Without this filter async_add_device_to_activity fails on the
        # missing target and rolls back the entire deploy, leaving the
        # user no way to recover from the UI.
        known_activity_ids = set(self.activities.keys())
        if known_activity_ids:
            stale_activity_ids = activity_ids - known_activity_ids
            if stale_activity_ids:
                _LOGGER.info(
                    "[%s] sync_command_config: dropping stale activity ids %s (no longer on hub)",
                    self.entry_id,
                    sorted(stale_activity_ids),
                )
                activity_ids &= known_activity_ids

        # The device being replaced: which activities it is a member of
        # and which of them reference its commands, from live reads. The
        # slot config only knows the memberships and references it made
        # itself; the activity editor (every Wifi Event reference, macro
        # steps, favorites and bindings added there) and the Sofabaton app
        # make the rest, and the delete below would cascade them away. The
        # new device joins every activity the old one was in, and the
        # references move onto it before the delete
        # (wifi-events-transport-plan §4).
        old_device_ids = [int(row[0]) for row in managed]
        pre_add_entries: list[dict[str, Any]] = []
        fold_long_ids_at = slot_count if is_wifi_events_device_key(normalized_device_key) else None
        if old_device_ids and self.activities:
            baseline = await self._async_read_replace_baseline(old_device_ids)
            if baseline is None:
                if run.transport_switch_from is not None:
                    # A switch must not lose a single reference; without the
                    # reads there is nothing to move them with.
                    await self.async_delete_device(wifi_device_id)
                    raise WifiSyncError(
                        "hub_no_answer",
                        "Failed reading the activities that reference the Wifi Device; "
                        "the delivery method was not changed",
                    )
                _LOGGER.info(
                    "[%s] sync_command_config: activity reads unavailable; references "
                    "to the replaced Wifi Device are not carried over",
                    self.entry_id,
                )
            else:
                device_entries, pre_add_entries = baseline
                for device_entry in device_entries:
                    if not isinstance(device_entry, dict):
                        continue
                    snapshot = baseline_snapshot_from_bundle(device_entry, pre_add_entries)
                    for act_id, refs in snapshot.activities.items():
                        if act_id not in known_activity_ids and known_activity_ids:
                            continue
                        activity_ids.add(act_id)
                        ordinal = int(refs.input_ordinal or 0)
                        if 0 < ordinal <= len(snapshot.input_command_ids):
                            # The old membership's input: same command id on
                            # the new device (the layout is fixed). The slot
                            # config's own input assignment wins.
                            activity_input_command_ids.setdefault(
                                act_id, snapshot.input_command_ids[ordinal - 1]
                            )

        add_results: dict[int, bool] = {}
        self._set_command_sync_progress(
            device_key=normalized_device_key,
            current_step=3,
            phase="adding_to_activities",
            message="Adding Wifi Device to Activities",
        )
        for act_id in sorted(activity_ids):
            result = await self.async_add_device_to_activity(
                act_id,
                wifi_device_id,
                input_cmd_id=activity_input_command_ids.get(act_id),
            )
            add_results[act_id] = bool(result)

        if activity_ids and not all(add_results.values()):
            await self.async_delete_device(wifi_device_id)
            raise WifiSyncError("attach_failed", "Failed adding Wifi Device to all activities")

        # Move every reference from the old device onto the new one, planned
        # against a FRESH read of the referencing activities: the adds above
        # changed them (membership, the input step in the power macro), and
        # a plan built on the pre-add read would write that back out.
        referencing_act_ids = sorted(
            {
                int((entry.get("device") or {}).get("device_id") or 0)
                for entry in pre_add_entries
                for old_id in old_device_ids
                if retarget_device_refs(
                    entry,
                    old_device_id=old_id,
                    new_device_id=wifi_device_id,
                    fold_long_ids_at=fold_long_ids_at,
                )[1]
            }
            - {0}
        )
        run.pre_add_entries = pre_add_entries
        run.old_device_ids = old_device_ids
        run.referencing_act_ids = referencing_act_ids
        run.fold_long_ids_at = fold_long_ids_at
        # Which references move as they are and which stay behind: the
        # in-place path's ownership rule (only what the last deploy made may
        # be planned away), so a slot-config edit synced through a replace
        # lands like it does in place.
        desired_snapshot = self._replace_ref_snapshot(run.command_payload, slot_count)
        owned_by_old: dict[int, ManagedWifiSnapshot | None] = {}
        for old_id in old_device_ids:
            deployed_slots = (
                run.store.get_deployed_wifi_commands(self.entry_id, hub_device_id=old_id)
                if run.store is not None
                else []
            )
            owned_by_old[old_id] = (
                self._replace_ref_snapshot({"commands": deployed_slots}, slot_count) if deployed_slots else None
            )
            dispositions = replace_ref_dispositions(
                pre_add_entries,
                old_device_id=old_id,
                owned=owned_by_old[old_id],
                desired=desired_snapshot,
            )
            run.kept_refs[old_id] = dispositions.keep
            run.moved_favorites |= dispositions.carried_favorites
            run.moved_bindings |= dispositions.carried_bindings
        if referencing_act_ids:
            await self._async_move_references_to_replacement(
                run,
                old_device_ids=old_device_ids,
                referencing_act_ids=referencing_act_ids,
                fold_long_ids_at=fold_long_ids_at,
            )

        # Delete the previous managed device only now, after the
        # replacement has joined its activities. The hub's delete
        # sweep purges any activity left with zero member devices,
        # so a delete-before-create order destroyed activities whose
        # sole member was the managed Wifi Device.
        self._set_command_sync_progress(
            device_key=normalized_device_key,
            current_step=4,
            phase="deleting_device",
            message="Deleting existing managed Wifi Device",
        )
        # Activities the hub rewrote while deleting the old managed
        # device. Their per-activity cache is cleared by the delete;
        # the step-7 re-warm below refetches them (including ones the
        # new config no longer references, which would otherwise stay
        # cold until a full cache refresh).
        delete_confirmed_acts: set[int] = set()
        for dev_id, _managed_key, _managed_hash, _brand in managed:
            result = await self.async_delete_device(
                dev_id, refresh_impacted_activities=False
            )
            if not result:
                # Roll back to the pre-sync hub state: the store still
                # points at the old device id, so leaving the new
                # device behind would orphan it on the next sync.
                await self.async_delete_device(wifi_device_id)
                raise WifiSyncError(
                    "delete_failed", f"Failed deleting managed device {dev_id}"
                )
            delete_confirmed_acts.update(
                int(act) & 0xFF
                for act in (
                    result.get("impacted_activities")
                    if result.get("impacted_activities") is not None
                    else result.get("confirmed_activities") or []
                )
            )

        # Binding and favorite-order writes the hub refused. The
        # deploy still finishes (the device exists and owns its
        # activities), but it reads as out of date and fails, so the
        # next sync repairs it in place (CR-H1-4). A refused
        # favorite add stays tolerated (L-H1).
        failed_writes: list[str] = []

        # The old device's membership rows left the power sequences with its
        # delete; the new device's rows sit at the end. Put them where the
        # old ones stood (wifi-events-transport-plan §4).
        if run.referencing_act_ids:
            await self._async_restore_membership_order(run, failed_writes)

        self._set_command_sync_progress(
            device_key=normalized_device_key,
            current_step=5,
            phase="applying_favorites",
            message="Applying activity favorites",
        )

        # Track the hub-assigned fav_id for every successfully added favorite,
        # keyed by activity and ordered by command slot (add order).  We use
        # these tracked ids in the post-hoc reorder rather than a pre-existing
        # snapshot so that fav_id recycling (the hub reusing freed ids) cannot
        # cause old scrambled orders to be mistaken for "existing to preserve".
        activities_new_fav_ids: dict[int, list[int]] = {}

        activities_with_favorites: set[int] = set()
        for slot_idx, slot in enumerate(commands[:slot_count]):
            if not slot.get("add_as_favorite"):
                continue
            command_id = slot_idx + 1
            for act in slot.get("activities", []):
                try:
                    act_id = int(act)
                except (TypeError, ValueError):
                    continue
                if not add_results.get(act_id, False):
                    continue
                if (act_id, command_id) in run.moved_favorites:
                    # Carried over from the old device with its position;
                    # adding it again would double it and append the copy.
                    continue
                result = await self.async_command_to_favorite(
                    act_id,
                    wifi_device_id,
                    command_id,
                    refresh_after_write=False,
                    # The reorder below rewrites each activity's
                    # order once and puts back any record it left
                    # out (X1); one read per activity, not per add.
                    repair_order=False,
                )
                activities_with_favorites.add(act_id)
                if result and result.get("fav_id") is not None:
                    activities_new_fav_ids.setdefault(act_id, []).append(
                        result["fav_id"]
                    )

        # Explicitly reorder so that all favorites (including the 5th+) get
        # a display slot on the physical remote.  Without this step the
        # stage payload sent by command_to_favorite may leave favorites beyond
        # the 4th without a slot assignment on X1S/X2, making them invisible
        # on the remote's touch screen.
        #
        # Desired order: pre-existing entries (macros, other-device favorites)
        # in their current slot order, followed by the newly-added wifi-command
        # favorites in command-slot order (i.e. the order they were added).
        #
        # We identify "new" favorites by the fav_id returned from each
        # command_to_favorite call.  This is robust against hub fav_id
        # recycling: when the hub reuses an id that was freed by a prior
        # managed-device deletion, the recycled id still lands in
        # activities_new_fav_ids and is correctly treated as a new add.
        for act_id in sorted(activities_with_favorites):
            all_order = await self.async_request_favorites_order(act_id)
            if not all_order:
                continue
            new_fav_id_list = activities_new_fav_ids.get(act_id, [])
            new_fav_id_set = set(new_fav_id_list)
            # Pre-existing = everything in current slot order that is NOT
            # one of the newly-added wifi-command favorites.
            pre_existing = [
                fav_id
                for fav_id, _slot in sorted(all_order, key=lambda x: x[1])
                if fav_id not in new_fav_id_set
            ]
            final_order = pre_existing + new_fav_id_list
            if not await self.async_reorder_favorites(
                act_id, final_order, refresh_after_write=False
            ):
                failed_writes.append(f"favorite order in activity {act_id}")

        self._set_command_sync_progress(
            device_key=normalized_device_key,
            current_step=6,
            phase="applying_bindings",
            message="Applying activity button mappings",
        )
        kept, unread_acts = await self._async_slot_kept_presses(
            commands[:slot_count],
            add_results,
            entries=pre_add_entries,
            owned_by_old=owned_by_old,
            new_device_id=wifi_device_id,
        )
        for slot_idx, slot in enumerate(commands[:slot_count]):
            hard_button = str(slot.get("hard_button") or "").strip().lower()
            if not hard_button:
                continue
            button_id = _HARD_BUTTON_TO_CODE.get(hard_button)
            if not button_id:
                continue
            command_id = slot_idx + 1
            long_press_enabled = bool(slot.get("long_press_enabled"))
            long_press_command_id = (
                # long-record id law: long = short + slot_count
                slot_idx + 1 + slot_count
                if long_press_enabled
                else None
            )
            for act in slot.get("activities", []):
                try:
                    act_id = int(act)
                except (TypeError, ValueError):
                    continue
                if not add_results.get(act_id, False):
                    continue
                if (act_id, button_id) in run.moved_bindings:
                    # Carried over from the old device (both legs).
                    continue
                if act_id in unread_acts and not long_press_enabled:
                    # The write replaces the whole row, and what the long
                    # press does is not known: left for the next sync.
                    failed_writes.append(f"button {hard_button} in activity {act_id}")
                    continue
                kept_long = (kept.get(act_id, {}).get(button_id) or (None, None))[1]
                long_press = (wifi_device_id, long_press_command_id) if long_press_enabled else kept_long
                if not await self.async_command_to_button(
                    act_id,
                    button_id,
                    wifi_device_id,
                    command_id,
                    long_press_device_id=long_press[0] if long_press else None,
                    long_press_command_id=long_press[1] if long_press else None,
                    refresh_after_write=False,
                ):
                    failed_writes.append(f"button {hard_button} in activity {act_id}")

        # Device-page key rows for unambiguously-claimed hard buttons:
        # they make the Wifi Device selectable as a role-group
        # controller (volume/navigation/…) in activity editors and
        # respond to direct presses on the remote's device page. The
        # binding table is uniform, so the same binding write applies
        # with the device's own id as the keymap entity.
        for dev_button_id, dev_command_id, dev_long_id in derive_device_level_bindings(
            commands[:slot_count],
            hard_button_codes=_HARD_BUTTON_TO_CODE,
            slot_count=slot_count,
            long_press_offset=slot_count,
        ):
            if not await self.async_command_to_button(
                wifi_device_id,
                dev_button_id,
                wifi_device_id,
                dev_command_id,
                long_press_device_id=wifi_device_id if dev_long_id else None,
                long_press_command_id=dev_long_id,
                refresh_after_write=False,
            ):
                failed_writes.append(f"button 0x{dev_button_id:02X} on the device page")

        run.activity_ids = activity_ids
        run.add_results = add_results
        run.delete_confirmed_acts = delete_confirmed_acts
        run.activities_with_favorites = activities_with_favorites
        run.failed_writes = failed_writes


    async def _async_slot_kept_presses(
        self,
        commands: list[dict[str, Any]],
        add_results: dict[int, bool],
        *,
        entries: list[dict[str, Any]],
        owned_by_old: dict[int, ManagedWifiSnapshot | None],
        new_device_id: int,
    ) -> tuple[Any, set[int]]:
        """The long presses a 10-slot deploy leaves next to its own short
        presses, and the activities that gave no answer. *entries* are the
        reads from before the old device left; an activity that is not
        among them is read here."""

        wanted: set[int] = set()
        for slot in commands:
            if not str(slot.get("hard_button") or "").strip() or slot.get("long_press_enabled"):
                continue
            for act in slot.get("activities", []):
                with contextlib.suppress(TypeError, ValueError):
                    if add_results.get(int(act), False):
                        wanted.add(int(act))
        have = {int((entry.get("device") or {}).get("device_id") or 0) for entry in entries}
        missing = sorted(wanted - have)

        read = await self.hass.async_add_executor_job(self._read_activity_rows, missing) if missing else []
        unread = {act_id for act_id, entry in zip(missing, read, strict=True) if not isinstance(entry, dict)}
        known = [*entries, *(entry for entry in read if isinstance(entry, dict))]
        return kept_presses(known, owned_by_old, moved_to=new_device_id), unread

    @staticmethod
    def _replace_ref_snapshot(config: dict[str, Any], slot_count: int) -> Any:
        """A slot config's favorites and bindings as a snapshot (the device
        fields are unused: only the per-activity references are compared)."""

        return desired_snapshot_from_config(
            config,
            device_id=0,
            device_name="",
            brand="",
            hard_button_codes=_HARD_BUTTON_TO_CODE,
            slot_count=slot_count,
            long_press_offset=slot_count,
        )

    async def _async_read_replace_baseline(
        self, old_device_ids: list[int]
    ) -> tuple[list[dict[str, Any] | None], list[dict[str, Any]]] | None:
        """Live structural reads for a replace: the old device(s) and every
        activity on the hub (membership and references are only
        discoverable by reading them). ``None`` when the reads fail."""

        activity_ids = sorted(int(a) for a in self.activities)

        def _read():
            device_entries = [
                self._proxy.backup_device(dev_id, include_blobs=False)
                for dev_id in old_device_ids
            ]
            try:
                self._proxy._refresh_catalog("activities", timeout=5.0)
            except Exception:  # noqa: BLE001 - best effort, as the in-place path
                pass
            activity_entries: list[dict[str, Any]] = []
            for act_id in activity_ids:
                payload = self._proxy.backup_activity(act_id, refresh_catalog=False)
                if isinstance(payload, dict):
                    activity_entries.append(payload)
            return device_entries, activity_entries

        try:
            device_entries, activity_entries = await self.hass.async_add_executor_job(_read)
        except Exception:  # noqa: BLE001 - the caller decides what a failed read means
            self._log.debug("[%s] replace baseline read failed", self.entry_id, exc_info=True)
            return None
        if not any(isinstance(entry, dict) for entry in device_entries):
            return None
        if len(activity_entries) < len(activity_ids):
            return None
        return device_entries, activity_entries

    async def _async_run_retarget_steps(
        self,
        run: _DeployRun,
        *,
        act_ids: list[int],
        old_device_id: int,
        new_device_id: int,
        fold_long_ids_at: int | None,
    ) -> dict[str, Any]:
        """Re-read *act_ids*, plan the moves old → new and run them. Returns
        the walker's result dict; raises ``ValueError`` from the planner."""

        def _read():
            entries: list[dict[str, Any]] = []
            for act_id in act_ids:
                payload = self._proxy.backup_activity(act_id, refresh_catalog=False)
                if isinstance(payload, dict):
                    entries.append(payload)
            return entries

        entries = await self.hass.async_add_executor_job(_read)
        if len(entries) < len(act_ids):
            return {"status": "failed", "message": "activity read incomplete"}
        steps = wifi_device_retarget_steps(
            entries,
            old_device_id=old_device_id,
            new_device_id=new_device_id,
            fold_long_ids_at=fold_long_ids_at,
            keep=run.kept_refs.get(old_device_id),
        )
        if not steps:
            return {"status": "success", "completed_steps": 0, "total_steps": 0}
        plan = WifiInplacePlan(steps=steps)
        loop = self.hass.loop
        normalized_device_key = run.normalized_device_key

        def _progress(**data: Any) -> None:
            message = str(data.get("message") or "")
            step_kind = data.get("step_kind")
            step_name = data.get("step_name")

            def _inner() -> None:
                self._set_command_sync_progress(
                    device_key=normalized_device_key,
                    step_kind=step_kind,
                    step_name=step_name,
                    message=message,
                )

            loop.call_soon_threadsafe(_inner)

        result = await self.hass.async_add_executor_job(
            partial(self._proxy.run_wifi_inplace_plan, plan, progress_callback=_progress)
        )
        return result if isinstance(result, dict) else {"status": "failed", "message": "no result"}

    async def _async_move_references_to_replacement(
        self,
        run: _DeployRun,
        *,
        old_device_ids: list[int],
        referencing_act_ids: list[int],
        fold_long_ids_at: int | None,
    ) -> None:
        """Step 3b (replace path): move every activity reference from the
        old device(s) onto the replacement, before the delete cascades them
        away. On a rejected write the moves already made are reversed and
        the replacement is deleted, so the hub is back where it started."""

        normalized_device_key = run.normalized_device_key
        wifi_device_id = run.wifi_device_id
        self._set_command_sync_progress(
            device_key=normalized_device_key,
            phase="moving_references",
            message="Moving activity references to the new Wifi Device",
        )
        failure: str | None = None
        for old_id in old_device_ids:
            try:
                result = await self._async_run_retarget_steps(
                    run,
                    act_ids=referencing_act_ids,
                    old_device_id=old_id,
                    new_device_id=wifi_device_id,
                    fold_long_ids_at=fold_long_ids_at,
                )
            except ValueError as err:
                failure = str(err)
                break
            if result.get("status") != "success":
                failure = str(result.get("message") or "the hub rejected a write")
                break
        self._set_command_sync_progress(
            device_key=normalized_device_key, step_kind=None, step_name=None
        )
        if failure is None:
            _LOGGER.info(
                "[%s] sync_command_config: moved references in activities %s onto Wifi Device %d",
                self.entry_id,
                referencing_act_ids,
                wifi_device_id,
            )
            return
        _LOGGER.warning(
            "[%s] sync_command_config: moving references onto Wifi Device %d failed (%s); "
            "reversing and keeping the previous device",
            self.entry_id,
            wifi_device_id,
            failure,
        )
        # Best-effort reversal of whatever landed: the same move, ids swapped,
        # planned against a fresh read so only moved rows are touched.
        for old_id in old_device_ids:
            try:
                await self._async_run_retarget_steps(
                    run,
                    act_ids=referencing_act_ids,
                    old_device_id=wifi_device_id,
                    new_device_id=old_id,
                    fold_long_ids_at=None,
                )
            except Exception:  # noqa: BLE001 - reversal is best effort
                self._log.warning(
                    "[%s] reversing the reference move onto device %d failed",
                    self.entry_id,
                    old_id,
                    exc_info=True,
                )
        await self.async_delete_device(wifi_device_id)
        raise WifiSyncError(
            "retarget_failed",
            f"Failed moving activity references onto the new Wifi Device: {failure}",
        )

    async def _async_restore_membership_order(
        self, run: _DeployRun, failed_writes: list[str]
    ) -> None:
        """Step 4b (replace path): after the old device is gone, rewrite the
        power sequences so the new device's membership rows take the old
        device's positions. Order only; a failure is reported through
        ``failed_writes`` (the device still works, the sequence order is
        the hub's default until the user edits it)."""

        act_ids = list(run.referencing_act_ids)

        def _read():
            entries: list[dict[str, Any]] = []
            for act_id in act_ids:
                payload = self._proxy.backup_activity(act_id, refresh_catalog=False)
                if isinstance(payload, dict):
                    entries.append(payload)
            return entries

        try:
            post_entries = await self.hass.async_add_executor_job(_read)
        except Exception:  # noqa: BLE001 - order only
            self._log.warning(
                "[%s] could not re-read activities %s to restore the power sequence order",
                self.entry_id,
                act_ids,
                exc_info=True,
            )
            failed_writes.append("power sequence order")
            return
        steps: list[Any] = []
        for old_id in run.old_device_ids:
            try:
                steps.extend(
                    wifi_membership_order_steps(
                        run.pre_add_entries,
                        post_entries,
                        old_device_id=old_id,
                        new_device_id=run.wifi_device_id,
                        fold_long_ids_at=run.fold_long_ids_at,
                    )
                )
            except ValueError as err:
                self._log.warning(
                    "[%s] power sequence order could not be planned: %s", self.entry_id, err
                )
                failed_writes.append("power sequence order")
                return
        if not steps:
            return
        self._set_command_sync_progress(
            device_key=run.normalized_device_key,
            phase="moving_references",
            message="Restoring the power sequence order",
        )
        result = await self.hass.async_add_executor_job(
            partial(self._proxy.run_wifi_inplace_plan, WifiInplacePlan(steps=tuple(steps)))
        )
        self._set_command_sync_progress(
            device_key=run.normalized_device_key, step_kind=None, step_name=None
        )
        if not isinstance(result, dict) or result.get("status") != "success":
            self._log.warning(
                "[%s] restoring the power sequence order failed: %s",
                self.entry_id,
                (result or {}).get("message") if isinstance(result, dict) else result,
            )
            failed_writes.append("power sequence order")

    async def _deploy_epilogue(self, run: _DeployRun) -> dict[str, Any]:
        """Steps 7-8: re-warm, persist, resync the remote, save the deploy."""

        commands = run.commands
        normalized_device_key = run.normalized_device_key
        slot_count = run.slot_count
        commands_hash = run.commands_hash
        selected_transport = run.selected_transport
        total_steps = run.total_steps
        store = run.store
        request_port = run.request_port
        managed = run.managed
        wifi_device_id = run.wifi_device_id
        activity_ids = run.activity_ids
        add_results = run.add_results
        delete_confirmed_acts = run.delete_confirmed_acts
        activities_with_favorites = run.activities_with_favorites
        failed_writes = run.failed_writes

        self._set_command_sync_progress(
            device_key=normalized_device_key,
            current_step=7,
            phase="refreshing_maps",
            message="Refreshing activity maps and buttons",
        )
        # Backup-grade re-warm of the deployed device, before the
        # activity re-warms so their favorite/binding label
        # resolution reads a populated command catalog. The binding
        # writes above cleared the device's cached key rows, and the
        # create pipeline never fetched key-sort/inputs/idle at all;
        # this is the same fetch as the Hub tab's per-device refresh,
        # so the editor baseline and the persisted cache leave the
        # deploy bundle-grade instead of needing a manual row
        # refresh. On the replace path the readback guard above
        # already verified the command table, so it is reused; first
        # deploys still hold the unverified create-time echo and
        # fetch a real one.
        try:
            await self.hass.async_add_executor_job(
                partial(
                    self._proxy.backup_device,
                    wifi_device_id,
                    include_blobs=False,
                    reuse_commands=bool(managed),
                )
            )
        except Exception:  # noqa: BLE001 - warm is best-effort tail work
            self._log.warning(
                "[%s] deploy finished, but the post-deploy device warm failed",
                self.entry_id,
                exc_info=True,
            )
        # Re-warm every touched activity with the same clear-then-fetch
        # sequence as the Hub tab's per-activity refresh. The write
        # steps above (managed-device delete, activity re-add, favorite
        # writes, the family-0x61 reorder and keymap writes) each
        # invalidate parts of the per-activity cache, and a partial
        # refetch here used to leave favorites and buttons cold after
        # every deploy.
        # X1: heal order tables that leave a live favorite or macro
        # out (see _async_repair_x1_quick_access), before the re-warm
        # reads them; the remote resync below carries the result.
        await self._async_repair_x1_quick_access(
            [act for act in activity_ids if add_results.get(act, False)]
            + [act for act in delete_confirmed_acts if act in self.activities]
        )
        warmed_act_los: set[int] = set()
        for act_id in sorted(activity_ids):
            if not add_results.get(act_id, False):
                continue
            warmed_act_los.add(int(act_id) & 0xFF)
            await self._async_fetch_activity_commands(act_id)
            if act_id in activities_with_favorites:
                # reorder_favorites dropped the cached family-0x61
                # display order; re-read it so the cache view sorts
                # favorites the way the remote now shows them.
                await self.async_request_favorites_order(act_id)

        # Activities the managed-device delete rewrote but the new
        # config no longer references: their cache was cleared by the
        # delete, so re-warm them too. Skip ids the hub's delete sweep
        # purged (single-member activities no longer in the catalog).
        for act_lo in sorted(delete_confirmed_acts - warmed_act_los):
            if act_lo not in self.activities:
                continue
            await self._async_fetch_activity_commands(act_lo)

        # Unconditional: every deploy that reaches here changed the
        # device catalog (create + managed delete), and the only
        # earlier generation bump fired mid-pipeline, before the
        # cache was warm. Gating this on activity references froze
        # the frontend on that mid-deploy snapshot (a device with an
        # empty command table) and skipped the disk persist entirely
        # for activity-less deploys.
        self._bump_cache_generation()
        async_dispatcher_send(self.hass, signal_devices(self.entry_id))
        async_dispatcher_send(self.hass, signal_commands(self.entry_id))
        try:
            await self._async_persist_cache_if_enabled()
        except Exception:  # noqa: BLE001 - persist is best-effort
            self._log.debug(
                "[%s] post-deploy cache persist failed",
                self.entry_id,
                exc_info=True,
            )

        # Persist the command list that was just synced to the hub.
        # Callbacks will resolve command indices against this frozen snapshot,
        # independently of any subsequent staged-config edits. Saved before
        # the test press: every ingress resolves the press against it.
        if store is not None:
            await store.async_save_deployed_wifi_commands(
                self.entry_id,
                normalized_device_key,
                list(commands[:slot_count]),
                deployed_device_id=wifi_device_id,
                # An empty hash reads as "sync needed" in the card.
                commands_hash="" if failed_writes else commands_hash,
                # Only listener records carry a port; storing None keeps
                # listener-port changes from ever forcing a replace.
                request_port=(
                    request_port if selected_transport == WIFI_TRANSPORT_HTTP else None
                ),
                deployed_transport=selected_transport,
            )

        await self.async_update_wifi_mqtt_ingress()
        # The test press runs before the remote sync: the hub runs Wifi
        # commands itself, and no write may land mid-sync.
        if not failed_writes:
            run.delivery = await self._async_deploy_delivery_test(
                device_key=normalized_device_key,
                hub_device_id=wifi_device_id,
                transport=selected_transport,
                request_port=request_port,
                current_step=8,
                total_steps=total_steps,
            )

        self._set_command_sync_progress(
            device_key=normalized_device_key,
            current_step=8,
            phase="resyncing_remote",
            message="Resyncing physical remote",
        )
        # A create: the order-only sync then per-item syncs of the device and
        # the activities it is used in on the X2, the full sync on the X1/X1S.
        referencing = await self.hass.async_add_executor_job(
            self._proxy.activities_referencing_device, wifi_device_id
        )
        await self.async_sync_remotes_after_write(
            created=(wifi_device_id,),
            touched=tuple(dict.fromkeys((*run.referencing_act_ids, *referencing))),
        )

        # The HTTP listener follows the store the same way the zero-slot
        # teardown already does: a deploy that moved the last listener
        # record elsewhere leaves nothing for it to serve (bench_311: it
        # stayed on after the Wifi Events device switched). The reverse is
        # handled by the preflight, which enables it before a listener
        # deploy.
        if (
            selected_transport != WIFI_TRANSPORT_HTTP
            and self.roku_server_enabled
            and not await self._async_wifi_listener_needed()
        ):
            await self.async_set_roku_server_enabled(False)

        if failed_writes:
            _LOGGER.warning(
                "[%s] sync_command_config: the hub refused %d write(s): %s",
                self.entry_id,
                len(failed_writes),
                ", ".join(failed_writes),
            )
            raise WifiSyncError(
                "writes_refused",
                f"Failed applying {len(failed_writes)} hub write(s) "
                f"({', '.join(failed_writes)}); the Wifi Device is deployed, "
                "sync again to repair it"
            )

        self._set_command_sync_progress(
            device_key=normalized_device_key,
            status="success",
            current_step=8,
            total_steps=total_steps,
            phase="complete",
            message="Sync complete",
            wifi_device_id=wifi_device_id,
            commands_hash=commands_hash,
            delivery=run.delivery,
        )
        return {
            "status": "success",
            "wifi_device_id": wifi_device_id,
            "commands_hash": commands_hash,
            "activities": sorted(activity_ids),
            "delivery": run.delivery,
        }


    async def _async_repair_x1_quick_access(self, activity_ids: Iterable[int]) -> bool:
        """X1: rewrite each activity's quick-access order that leaves out a
        live favorite or macro (an older restore wrote such tables; the
        remote then covers an entry and shows an empty row). Runs at the end
        of a Wifi Commands sync, so affected setups heal on their next sync.
        Best effort; True when any activity was rewritten."""

        if self.version != HUB_VERSION_X1:
            return False
        repaired = False
        for act_id in sorted({int(act) & 0xFF for act in activity_ids}):
            if act_id not in self.activities:
                continue
            try:
                result = await self.hass.async_add_executor_job(
                    self._proxy.repair_x1_quick_access_order, act_id
                )
            except Exception:  # noqa: BLE001 - the repair never fails a sync
                self._log.warning(
                    "[%s] quick-access order repair failed for activity %s",
                    self.entry_id,
                    act_id,
                    exc_info=True,
                )
                continue
            repaired = repaired or result is True
        return repaired
