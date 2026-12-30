# const.py
# Hub-version classification, mDNS service types, backup schema versions
# and default ports moved into the standalone library; they are
# re-exported here so integration call sites keep importing from const.
from .lib.hub_versions import (  # noqa: F401
    ACTIVITY_BACKUP_SCHEMA_VERSION,
    DEFAULT_HUB_LISTEN_BASE,
    DEFAULT_PROXY_UDP_PORT,
    DEVICE_BACKUP_SCHEMA_VERSION,
    HUB_BUNDLE_SCHEMA_VERSION,
    HUB_VERSION_BY_HVER,
    HUB_VERSION_X1,
    HUB_VERSION_X1S,
    HUB_VERSION_X2,
    HVER_BY_HUB_VERSION,
    HVER_X1,
    HVER_X1S,
    HVER_X2,
    MIN_RECOMMENDED_FIRMWARE,
    MIN_SUPPORTED_FIRMWARE,
    firmware_is_outdated,
    firmware_is_unsupported,
    MDNS_SERVICE_TYPE_BY_VERSION,
    MDNS_SERVICE_TYPE_X1,
    MDNS_SERVICE_TYPE_X2,
    MDNS_SERVICE_TYPES,
    classify_hub_version,
    mdns_service_type_for_props,
)

DOMAIN = "sofabaton_x1s"

CONF_MAC = "mac"
CONF_HOST = "host"
CONF_PORT = "port"
CONF_NAME = "name"
# The hub's SELF-REPORTED MAC from the connect banner (payload[0:6]),
# persisted so MQTT ingress can subscribe before the first TCP connect
# after a restart. Never used for entry identity or entity unique_ids —
# CONF_MAC (which may be the manual-add synthetic value) keeps that
# role so nothing existing re-keys.
CONF_BANNER_MAC = "banner_mac"
CONF_MDNS_TXT = "mdns_txt"
CONF_MDNS_VERSION = "mdns_version"
CONF_PROXY_ENABLED = "proxy_enabled"
# Manual local IPv4 address for this hub; absent selects automatically.
CONF_LOCAL_ADDRESS = "local_address"
CONF_HEX_LOGGING_ENABLED = "hex_logging_enabled"
CONF_ROKU_SERVER_ENABLED = "roku_server_enabled"
CONF_ROKU_LISTEN_PORT = "roku_listen_port"
CONF_ENABLE_X2_DISCOVERY = "enable_x2_discovery"
CONF_PERSISTENT_CACHE_ENABLED = "persistent_cache_enabled"

DEFAULT_ROKU_LISTEN_PORT = 8060
WIFI_DEVICE_ENABLE_DOCS_URL = (
    "https://github.com/m3tac0de/home-assistant-sofabaton-x1s/blob/main/docs/wifi_commands.md"
)
# The port table: what each port is for and what moving it off its default breaks.
PORTS_DOCS_URL = (
    "https://github.com/m3tac0de/home-assistant-sofabaton-x1s/blob/main/docs/networking.md"
    "#-complete-port-reference"
)

PLATFORMS = [
    "select",
    "switch",
    "binary_sensor",
    "button",
    "sensor",
    "remote",
    "text",
]


def signal_activity(entry_id: str) -> str:
    return f"{DOMAIN}_{entry_id}_activity"


def signal_client(entry_id: str) -> str:
    return f"{DOMAIN}_{entry_id}_client"


def signal_hub(entry_id: str) -> str:
    return f"{DOMAIN}_{entry_id}_hub"


def signal_buttons(entry_id: str) -> str:
    return f"{DOMAIN}_{entry_id}_buttons"


def signal_devices(entry_id: str) -> str:
    return f"sofabaton_x1s_devices_{entry_id}"


def signal_commands(entry_id: str) -> str:
    return f"sofabaton_x1s_commands_{entry_id}"


def signal_macros(entry_id: str) -> str:
    return f"sofabaton_x1s_macros_{entry_id}"


def signal_ip_commands(entry_id: str) -> str:
    return f"sofabaton_x1s_ip_commands_{entry_id}"


def signal_matter_link(entry_id: str) -> str:
    """The hub's Matter buttons were looked up again (hub_matter_events)."""

    return f"sofabaton_x1s_matter_link_{entry_id}"


def signal_hub_events(entry_id: str) -> str:
    return f"sofabaton_x1s_hub_events_{entry_id}"


def signal_settings(entry_id: str) -> str:
    """Proxy and hex-logging toggles (the tools card flips them too)."""

    return f"sofabaton_x1s_settings_{entry_id}"


def signal_wifi_device(entry_id: str) -> str:
    return f"sofabaton_x1s_wifi_device_{entry_id}"


def signal_ir_intercept(entry_id: str) -> str:
    return f"sofabaton_x1s_ir_intercept_{entry_id}"


def infrared_platform_available() -> bool:
    """Whether this HA core ships the ``infrared`` building-block domain.

    The infrared platform is new (HA ~2026.5); on older cores the import
    fails, the emitter entity is skipped, and the intercept sensor
    (useless without an emitter feeding it) is not created either.
    """

    try:
        import homeassistant.components.infrared  # noqa: F401
    except ImportError:
        return False
    return True


def signal_command_sync(entry_id: str) -> str:
    return f"sofabaton_x1s_command_sync_{entry_id}"


def signal_panel_state(entry_id: str) -> str:
    """Something the control panel shows for this hub changed: the cache
    generation moved or an operation started, progressed or ended. The
    ``hub_state/subscribe`` channel pushes the hub's state on it."""

    return f"sofabaton_x1s_panel_state_{entry_id}"


#: The command-config store (Wifi Commands, Wifi Events, hub event
#: actions) was saved; its revision moved. Not per hub: one store.
SIGNAL_PANEL_STORE = "sofabaton_x1s_panel_store"


def format_hub_entry_title(version: str | None, host: str | None, mac: str | None) -> str:
    """Return a consistent config-entry title for integration cards."""

    display_version = (version or "unknown").strip() or "unknown"
    display_host = (host or "unknown").strip() or "unknown"
    display_mac = (mac or "unknown").strip() or "unknown"
    return f"Sofabaton {display_version} ({display_host} / {display_mac})"
