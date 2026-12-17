from __future__ import annotations

import asyncio
import contextlib
import logging
import time
from collections import deque
from functools import partial
from typing import Any, Dict, Optional

from homeassistant.components.zeroconf import async_get_instance
from homeassistant.core import HomeAssistant
from homeassistant.exceptions import HomeAssistantError
from homeassistant.helpers.dispatcher import async_dispatcher_send

from .const import (
    DOMAIN,
    CONF_HEX_LOGGING_ENABLED,
    CONF_LOCAL_ADDRESS,
    CONF_PROXY_ENABLED,
    CONF_ROKU_SERVER_ENABLED,
    HUB_VERSION_X1,
    classify_hub_version,
    signal_settings,
    signal_wifi_device,
    signal_hub,
    signal_panel_state,
)
from .diagnostics import async_disable_hex_logging_capture, async_enable_hex_logging_capture
from .logging_utils import get_hub_logger
from .lib.x1_proxy import X1Proxy
from .lib.timeouts import DEFAULT_HUB_TIMEOUTS, EXTENDED_HUB_TIMEOUTS

# Re-exported: __init__.py and the tests read these from .hub.
from .wifi_deploy import (  # noqa: F401
    WifiDeployMixin,
    _HARD_BUTTON_TO_CODE,
    _WIFI_COMMAND_SLOT_COUNT,
    _parse_managed_wifi_brand,
)

from .hub_cache_view import HubCacheViewMixin
# Re-exported: the entity platforms import these from .hub.
from .hub_identity import (  # noqa: F401
    HubIdentityMixin,
    get_hub_display_name,
    get_hub_model,
    hub_device_info,
    real_hub_mac,
)
from .wifi_ingress import WifiIngressMixin
from .hub_fetch import HubFetchMixin
from .hub_ops import HubOpsMixin
from .hub_proxy_events import HubProxyEventsMixin
from .hub_matter_events import HubMatterEventsMixin
_LOGGER = logging.getLogger(__name__)

#: Pause between identification rounds while a connected hub has not named
#: its model (one round is up to 3 banner requests, lib/proxy_identity.py).
#: Connect-time traffic only: it stops once the hub answers, disconnects or
#: the Sofabaton app takes it.
HUB_IDENTIFY_RETRY_S = 5.0


class SofabatonHub(HubProxyEventsMixin, HubMatterEventsMixin, WifiDeployMixin, HubOpsMixin, HubFetchMixin, WifiIngressMixin, HubIdentityMixin, HubCacheViewMixin):
    def __init__(
        self,
        hass: HomeAssistant,
        entry_id: str,
        name: str,
        host: str,
        port: int,
        mdns_txt: dict[str, str],
        proxy_udp_port: int,
        hub_listen_base: int,
        proxy_enabled: bool,
        hex_logging_enabled: bool,
        roku_server_enabled: bool = False,
        version: str | None = None,
        local_address: str | None = None,
    ) -> None:
        self.hass = hass
        self.entry_id = entry_id
        self.name = name
        self.host = host
        self.port = port
        self.mdns_txt = dict(mdns_txt or {})
        self.mdns_txt["HA_PROXY"] = "1"
        if version:
            self.version = version
        else:
            try:
                self.version = classify_hub_version(self.mdns_txt)
            except ValueError:
                # Manual entry or pre-handshake: variant is unknown
                # until the connect banner identifies it. Pin to the
                # narrow-line layout in the meantime so wire-schema
                # lookups stay valid; a real-hub mismatch is corrected
                # by ``_apply_banner_identity`` on first connect.
                self.version = HUB_VERSION_X1

        self._proxy_udp_port = proxy_udp_port
        self._hub_listen_base = hub_listen_base
        self.activities: Dict[int, Dict[str, Any]] = {}
        self.devices: Dict[int, Dict[str, Any]] = {}
        self.current_activity: Optional[int] = None
        # Hub-level event hooks stay disarmed until the initial activity
        # state is established after (re)creating the proxy — the first
        # complete activities read, or the first change callback if one
        # lands earlier — so a restart that merely discovers an
        # already-running activity doesn't fire user actions.
        self._hub_event_hooks_armed = False
        self.client_connected: bool = False
        self.hub_connected: bool = False
        # Counts hub connects and disconnects as HA sees them: work started
        # for one connection stops when it ends (_async_identify_while_connected).
        self._hub_session: int = 0
        self._identify_task: asyncio.Task[bool] | None = None
        self._identify_task_session: int = -1
        self._identify_retry_s: float = HUB_IDENTIFY_RETRY_S
        self.banner_model: str | None = None
        # The hub's self-reported MAC from the connect banner — ground
        # truth for the MQTT press topic (see _wifi_mqtt_mac).
        self.banner_mac: str | None = None
        self.hub_firmware_version: int | None = None
        self.production_batch: str | None = None
        self.activities_ready: bool = False
        self.devices_ready: bool = False
        # Set after the hub's session-close push (family 0x67), sent before
        # a firmware update and on the back-button Bluetooth setup. The
        # transport stops soliciting the hub; the notification waits
        # _ota_notice_delay_s, so a hub that comes straight back never
        # shows one. Cleared on the next successful hub connection.
        self._ota_in_progress: bool = False
        self._ota_notification_id = f"sofabaton_x1s_ota_{entry_id}"
        self._ota_pause_seconds: float = 300.0
        self._ota_notice_delay_s: float = 60.0
        self._ota_notice_unsub: Any = None
        # One REQ_MATTER_DEVICE exchange at a time (X2 only, after each
        # committed devices read; see _async_refresh_matter_device).
        self._matter_refresh_running: bool = False
        self._matter_events_init()
        self._devices_generation: int = 0
        self._activities_generation: int = 0
        self._cache_generation: int = 0
        # The generation restarts at 0 with every hub object (HA restart,
        # entry reload); the epoch tells an open card that a lower
        # generation is newer, not older.
        self._cache_epoch: int = int(time.time() * 1000)
        self.proxy_enabled: bool = proxy_enabled
        # Manual "Home Assistant IP address" for this hub; None = automatic.
        self.local_address: str | None = local_address
        self.hex_logging_enabled: bool = hex_logging_enabled
        self.roku_server_enabled: bool = roku_server_enabled
        # store mac so service can find us by mac
        self.mac = mdns_txt.get("MAC") or mdns_txt.get("mac") or None

        # track which activities we already asked buttons for
        self._pending_button_fetch: set[int] = set()
        self._command_entities: set[int] = set()
        self._buttons_ready_for: set[int] = set()
        self._commands_in_flight: set[int] = set()    # entities we are currently fetching
        self._last_ip_command: dict[str, Any] | None = None
        self._ir_emissions: deque[dict[str, Any]] = deque(maxlen=20)
        # MQTT press ingress: one subscription on
        # <MAC>/up, established only while a record is deployed over MQTT.
        self._mqtt_press_unsub: Any = None
        self._mqtt_press_topic: str | None = None
        # MQTT activity-state ingress: one subscription on
        # activity/<MAC>/activity_control_up, on whenever the hub is an
        # X2 with the MQTT integration loaded (no store refcount).
        self._mqtt_activity_unsub: Any = None
        self._mqtt_activity_topic: str | None = None
        # Delivery tests waiting for their press, by hub device id.
        self._wifi_probes: dict[int, asyncio.Future] = {}
        # When this hub last connected to a broker we pointed it at.
        self._hub_mqtt_connected_at: float | None = None
        self._last_hub_event: dict[str, Any] | None = None
        self._button_waiters: dict[int, list] = {}
        self._command_sync_lock = asyncio.Lock()
        # Hub work in flight: registry operations, immediate writes and the
        # write services all run inside async_hub_work. The busy guard, the
        # CALL_ME gate and the on-demand reads consult it, and unload waits
        # for it to drain (the HA side of the facade's hub hold).
        self._hub_work = 0
        self._extended_timeouts = False
        self._hub_idle = asyncio.Event()
        self._hub_idle.set()
        self._command_sync_progress: dict[str, dict[str, Any]] = {}
        self._log = get_hub_logger(_LOGGER, self.entry_id)

        self._log.debug(
            "[%s] Creating X1Proxy for hub %s (%s:%s)",
            self.entry_id,
            name,
            host,
            port,
        )
        self._proxy = self._create_proxy()

        if self.hex_logging_enabled:
            async_enable_hex_logging_capture(self.hass, self.entry_id)

    @property
    def cache_generation(self) -> int:
        return self._cache_generation

    @property
    def cache_epoch(self) -> int:
        """When this hub object (and its generation count) started, in ms."""

        return getattr(self, "_cache_epoch", 0)

    @property
    def listener_ports(self) -> tuple[str, str]:
        """The app UDP and hub TCP listener ports this hub's proxy was made
        with, as strings (options may hold either type)."""

        return (str(self._proxy_udp_port), str(self._hub_listen_base))

    @property
    def bridge_stats(self) -> dict[str, Any] | None:
        """Bridge-loop health counters for diagnostics (issue #279)."""

        try:
            return self._proxy.transport.get_bridge_stats()
        except Exception:
            return None

    def _bump_cache_generation(self) -> int:
        self._cache_generation += 1
        # Open control panels follow the generation (hub_state/subscribe).
        # Every bump runs on the loop today; going through
        # call_soon_threadsafe keeps a future off-loop caller safe too.
        loop = getattr(self.hass, "loop", None)
        if loop is not None:
            try:
                loop.call_soon_threadsafe(
                    async_dispatcher_send, self.hass, signal_panel_state(self.entry_id)
                )
            except RuntimeError:
                pass  # the loop is closed (shutdown): nobody is listening
        return self._cache_generation

    def _create_proxy(self) -> X1Proxy:
        proxy = X1Proxy(
            real_hub_ip=self.host,
            real_hub_udp_port=self.port,
            mdns_instance=self.name,
            mdns_txt=self.mdns_txt,
            proxy_id=self.entry_id,
            diag_dump=self.hex_logging_enabled,
            diag_parse=True,
            proxy_udp_port=self._proxy_udp_port,
            hub_listen_base=self._hub_listen_base,
            proxy_enabled=self.proxy_enabled,
            hub_version=self.version,
            local_address=self.local_address,
        )

        proxy.on_activity_change(self._on_activity_change)
        proxy.on_activity_list_update(self._on_activity_list_update)
        proxy.on_burst_end("activities", self._on_activities_burst)
        proxy.on_burst_end("buttons", self._on_buttons_burst)
        proxy.on_client_state_change(self._on_client_state_change)
        proxy.on_hub_state_change(self._on_hub_state_change)
        proxy.on_ota_update(self._on_ota_update)
        proxy.on_burst_end("devices", self._on_devices_burst)
        proxy.on_burst_end("commands", self._on_commands_burst)
        proxy.on_burst_end("macros", self._on_macros_burst)
        proxy.on_redundant_off_press(self._on_redundant_off_press)
        proxy.transport.set_busy_gate(self.is_long_running_task_active)
        self._hub_event_hooks_armed = False
        proxy.timeouts = EXTENDED_HUB_TIMEOUTS if self._extended_timeouts else DEFAULT_HUB_TIMEOUTS
        return proxy

    def set_extended_timeouts(self, enabled: bool) -> None:
        """Apply between operations, leaving an active sync's deadlines alone."""
        self._extended_timeouts = enabled
        if self._hub_work == 0:
            self._proxy.timeouts = EXTENDED_HUB_TIMEOUTS if enabled else DEFAULT_HUB_TIMEOUTS

    async def async_start(self) -> None:
        self._log.debug("[%s] Starting proxy threads", self.entry_id)
        zc = await async_get_instance(self.hass)
        self._proxy.set_zeroconf(zc)
        await self.hass.async_add_executor_job(self._proxy.start)
        self._start_matter_events()

    async def async_stop(self) -> None:
        self._log.debug("[%s] Stopping proxy", self.entry_id)
        self._cancel_ota_notice()
        self._stop_matter_events()
        await self.hass.async_add_executor_job(self._proxy.stop)

    async def async_apply_new_settings(
        self,
        *,
        host: str,
        port: int | str,
        proxy_udp_port: int | str,
        hub_listen_base: int | str,
    ) -> None:
        if self.hass.data.get(DOMAIN, {}).get(self.entry_id) is not self:
            # Unloaded (or replaced by a reload) while the update listener
            # was queued: starting a proxy here would orphan it.
            return
        changed = (
            str(host) != str(self.host)
            or str(port) != str(self.port)
            or str(proxy_udp_port) != str(self._proxy_udp_port)
            or str(hub_listen_base) != str(self._hub_listen_base)
        )
        if not changed:
            return

        self._log.debug(
            "[%s] Updating hub settings to %s:%s (proxy_udp_port=%s, hub_listen_base=%s)",
            self.entry_id,
            host,
            port,
            proxy_udp_port,
            hub_listen_base,
        )

        self.host = host
        self.port = port
        self._proxy_udp_port = proxy_udp_port
        self._hub_listen_base = hub_listen_base

        # The new engine starts from the old one's cache, the way setup
        # starts from the persisted one: the initial sync below persists
        # right after its banner read, and an empty engine would replace
        # every fetched detail in the store (CR-H1-3).
        cache_state = await self.async_export_cache_state()
        await self.async_stop()
        self._proxy = self._create_proxy()
        await self.async_restore_persistent_cache(cache_state)
        await self.async_start()
        self.hass.async_create_task(self._async_initial_sync())

    # ------------------------------------------------------------------
    # async helpers
    # ------------------------------------------------------------------
    async def _async_initial_sync(self) -> None:
        # Every connection reads the model from the hub before anything else;
        # the engine sends nothing else until it has (lib/proxy_identity.py).
        if not await self._async_identify_while_connected():
            # The connection ended or the Sofabaton app took the hub before
            # the hub answered; the next connect, or the app letting go,
            # identifies it. No catalog reads on a hub whose model is not known.
            self._log.debug(
                "[%s] initial_sync: hub not identified; no catalog reads", self.entry_id
            )
            return
        banner_info, banner_ready = await self.hass.async_add_executor_job(
            partial(self._proxy.fetch_banner_info, force_refresh=False)
        )
        banner_changed = await self._async_sync_authoritative_identity(
            banner_info if banner_ready else {}
        )
        self._log.debug(
            "[%s] initial_sync: got banner ready=%s model=%s batch=%s fw=%s",
            self.entry_id,
            banner_ready,
            self.banner_model,
            self.production_batch,
            self.hub_firmware_version,
        )
        if banner_changed:
            self._bump_cache_generation()
            async_dispatcher_send(self.hass, signal_hub(self.entry_id))
        await self._async_persist_cache_if_enabled()

        # A forced refresh only requests the catalog (it answers ({}, False));
        # the burst callbacks (_on_devices_burst, _on_activities_burst)
        # commit what lands.
        await self.hass.async_add_executor_job(
            partial(self._proxy.get_devices, force_refresh=True)
        )
        self.devices_ready = False
        await self.hass.async_add_executor_job(
            partial(self._proxy.get_activities, force_refresh=True)
        )
        self.activities_ready = False
        self._log.debug("[%s] initial_sync: catalog reads requested", self.entry_id)

        if self.current_activity is not None:
            self._log.debug(
                "[%s] initial_sync: priming buttons for current activity %s",
                self.entry_id,
                self.current_activity,
            )
            await self._async_prime_buttons_for(self.current_activity)

    async def _async_identify_while_connected(self) -> bool:
        """Identify the hub, asking again while it stays connected. True once identified.

        Connecting is the one exception to "every hub request is user
        initiated": a hub that has not named its model keeps its controls
        unavailable (``controls_available``), so nobody could ask it, and
        each failed round is followed by a ``HUB_IDENTIFY_RETRY_S`` pause
        before the next round. It stops when the connection ends or the Sofabaton app
        takes the hub; the next connect, or the app letting go, asks again.
        One series runs per connection: a second caller waits for it.
        """

        session = getattr(self, "_hub_session", 0)
        task = getattr(self, "_identify_task", None)
        if task is None or task.done() or getattr(self, "_identify_task_session", -1) != session:
            # A background task: HA's startup does not wait for a hub that
            # stays silent, and HA's shutdown cancels it.
            task = self.hass.async_create_background_task(
                self._async_identify_rounds(session),
                f"sofabaton_x1s identify hub {self.entry_id}",
            )
            self._identify_task = task
            self._identify_task_session = session
        return await asyncio.shield(task)

    async def _async_identify_rounds(self, session: int) -> bool:
        """The rounds behind ``_async_identify_while_connected`` for one connection."""

        retrying = False
        while True:
            proxy = self._proxy
            identified = await self.hass.async_add_executor_job(proxy.identify_hub)
            if session != self._hub_session or proxy is not self._proxy:
                return False  # that connection is over; the next one asks again
            if identified:
                # The controls follow the identification (controls_available).
                async_dispatcher_send(self.hass, signal_hub(self.entry_id))
                return True
            if not proxy.can_issue_commands():
                # Not connected, or the Sofabaton app holds the hub (the engine
                # sent nothing then).
                return False
            if not retrying:
                retrying = True
                self._log.info(
                    "[%s] the hub has not named its model; its controls stay unavailable "
                    "while connected, with a %gs pause between identification rounds",
                    self.entry_id,
                    self._identify_retry_s,
                )
            await asyncio.sleep(self._identify_retry_s)
            if session != self._hub_session:
                return False

    def _looks_like_activity(self, ent_id: int) -> bool:
        ent_lo = ent_id & 0xFF
        return ent_lo in self._proxy.state.entities("activity")

    def _release_button_waiters(self, ent_id: int | None = None) -> None:
        """Wake every wait on ``ent_id`` (all entities when None). A waiter
        must never be dropped unresolved: nothing would ever wake it."""
        keys = list(self._button_waiters) if ent_id is None else [ent_id]
        for key in keys:
            for waiter in self._button_waiters.pop(key, []):
                if not waiter.done():
                    waiter.set_result(None)

    def _activity_favorites_ready(self, act_id: int) -> bool:
        _, ready = self._proxy.ensure_commands_for_activity(
            act_id,
            fetch_if_missing=False,
        )
        return ready

    # ------------------------------------------------------------------
    # helpers for entities
    # ------------------------------------------------------------------

    @contextlib.asynccontextmanager
    async def async_hub_work(self):
        """Mark the hub busy for one operation, write or write service.

        The work also runs in one write batch (``async_write_batch``): the
        remote syncs its writes ask for go out once, at the end, while the
        hub still counts as busy, so no other work starts mid-sync.
        """

        self._hub_work += 1
        self._hub_idle.clear()
        if self._hub_work == 1:
            # Open control panels lock while the hub works (hub_state).
            async_dispatcher_send(self.hass, signal_panel_state(self.entry_id))
        try:
            await self._async_ensure_hub_identified()
            async with self.async_write_batch():
                yield
        finally:
            self._hub_work -= 1
            if self._hub_work == 0:
                self.set_extended_timeouts(self._extended_timeouts)
                self._hub_idle.set()
                async_dispatcher_send(self.hass, signal_panel_state(self.entry_id))

    async def _async_ensure_hub_identified(self) -> None:
        """Before hub work: make sure the hub named its model on this connection.

        The engine sends nothing but the banner request until it has
        (lib/proxy_identity.py). Ask once more (several attempts) before
        refusing the work with a clear error. While the hub is not
        controllable at all, the work's own checks report that instead.
        """

        proxy = self._proxy
        if proxy is None or getattr(proxy, "hub_identified", False):
            return
        identify = getattr(proxy, "identify_hub", None)
        if identify is None or not proxy.can_issue_commands():
            return
        if await self.hass.async_add_executor_job(identify):
            # The controls follow the identification (controls_available).
            async_dispatcher_send(self.hass, signal_hub(self.entry_id))
            return
        raise HomeAssistantError(
            "hub_not_identified: the hub has not identified its model on this connection, "
            "so nothing is sent to it (a guessed model corrupts reads and writes). "
            "Check that the hub is powered and reachable, then try again."
        )

    @property
    def hub_identified(self) -> bool:
        """True once the hub named its model on the current connection.

        Until then the engine sends it nothing but the banner request
        (lib/proxy_identity.py). The engine's live value: the banner may also
        arrive in reply to the Sofabaton app's own request.
        """

        return bool(getattr(getattr(self, "_proxy", None), "hub_identified", False))

    @property
    def controls_available(self) -> bool:
        """Whether the hub's controls can act on it now.

        The hub is connected, the Sofabaton app does not hold it, and it named
        its model on this connection. The remote, the activity select, the
        buttons and the IR emitter are available only then; a hub that has
        not named its model would refuse their presses.
        """

        return self.hub_connected and not self.client_connected and self.hub_identified

    @property
    def hub_write_active(self) -> bool:
        """True while hub work (an immediate write, a write service, a
        registry operation) runs; a Wifi Command sync reports its own."""

        return getattr(self, "_hub_work", 0) > 0

    @property
    def hub_work_active(self) -> bool:
        """True while hub work or a Wifi Command sync is running."""

        return self._hub_work > 0 or self._command_sync_lock.locked()

    async def async_wait_until_idle(self, timeout: float) -> bool:
        """Wait up to ``timeout`` s for running hub work to finish."""

        loop = asyncio.get_running_loop()
        deadline = loop.time() + timeout
        while self.hub_work_active:
            remaining = deadline - loop.time()
            if remaining <= 0:
                return False
            if self._hub_work > 0:
                with contextlib.suppress(asyncio.TimeoutError):
                    await asyncio.wait_for(self._hub_idle.wait(), min(remaining, 1.0))
            else:
                await asyncio.sleep(min(remaining, 0.25))
        return True

    def get_activity_name_by_id(self, act_id: int) -> Optional[str]:
        act = self.activities.get(act_id)
        return act.get("name") if act else None

    def get_id_by_activity_name(self, name: str) -> Optional[int]:
        for act_id, act in self.activities.items():
            if act.get("name") == name:
                return act_id
        return None

    def _async_update_options(self, key: str, value: Any) -> None:
        """Update a key in the ConfigEntry options."""
        entry = self.hass.config_entries.async_get_entry(self.entry_id)
        if entry:
            new_options = entry.options.copy()
            new_options[key] = value
            self.hass.config_entries.async_update_entry(entry, options=new_options)

    async def async_set_proxy_enabled(self, enable: bool) -> None:
        self._log.debug("[%s] Setting proxy enabled=%s", self.entry_id, enable)
        if enable:
            await self.hass.async_add_executor_job(self._proxy.enable_proxy)
        else:
            await self.hass.async_add_executor_job(self._proxy.disable_proxy)
        self.proxy_enabled = enable
        self.hass.loop.call_soon_threadsafe(
            self._async_update_options, CONF_PROXY_ENABLED, enable
        )
        async_dispatcher_send(self.hass, signal_settings(self.entry_id))

    def local_address_in_use(self) -> str:
        """The local IPv4 address in use toward the hub (blocking lookup)."""

        return self._proxy.get_routed_local_ip()

    async def async_set_local_address(self, address: str | None) -> None:
        """Set the manual local address; None or blank returns to automatic.

        Raises ValueError for anything but a dotted-decimal IPv4 address.
        """

        await self.hass.async_add_executor_job(self._proxy.set_local_address, address)
        self.local_address = self._proxy.local_address
        self._log.debug(
            "[%s] Local address set to %s", self.entry_id, self.local_address or "automatic"
        )
        entry = self.hass.config_entries.async_get_entry(self.entry_id)
        if entry:
            new_options = entry.options.copy()
            if self.local_address is None:
                new_options.pop(CONF_LOCAL_ADDRESS, None)
            else:
                new_options[CONF_LOCAL_ADDRESS] = self.local_address
            if new_options != entry.options:
                self.hass.config_entries.async_update_entry(entry, options=new_options)
        async_dispatcher_send(self.hass, signal_hub(self.entry_id))

    async def async_set_roku_server_enabled(self, enable: bool) -> None:
        self._log.debug("[%s] Setting WiFi device enabled=%s", self.entry_id, enable)
        self.roku_server_enabled = enable
        self.hass.loop.call_soon_threadsafe(
            self._async_update_options, CONF_ROKU_SERVER_ENABLED, enable
        )
        async_dispatcher_send(self.hass, signal_wifi_device(self.entry_id))
        from .roku_listener import async_get_roku_listener

        listener = await async_get_roku_listener(self.hass)
        await listener.async_set_hub_enabled(self.entry_id, enable)

    async def async_set_hex_logging_enabled(self, enable: bool) -> None:
        self._log.debug("[%s] Setting hex logging enabled=%s", self.entry_id, enable)
        await self.hass.async_add_executor_job(self._proxy.set_diag_dump, enable)
        self.hex_logging_enabled = enable
        if enable:
            async_enable_hex_logging_capture(self.hass, self.entry_id)
        else:
            async_disable_hex_logging_capture(self.hass, self.entry_id)
        self.hass.loop.call_soon_threadsafe(
            self._async_update_options, CONF_HEX_LOGGING_ENABLED, enable
        )
        async_dispatcher_send(self.hass, signal_settings(self.entry_id))


