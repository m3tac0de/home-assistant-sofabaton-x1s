"""Timeout profiles for normal and slow hub connections."""

from dataclasses import dataclass


@dataclass(frozen=True)
class HubTimeouts:
    catalog_grace: float | None = None
    catalog_refresh: float = 15.0
    catalog_request: float = 30.0
    mqtt_command_ack: float = 5.0
    activity_assignment: float = 5.0


DEFAULT_HUB_TIMEOUTS = HubTimeouts()
EXTENDED_HUB_TIMEOUTS = HubTimeouts(
    catalog_grace=300.0,
    catalog_refresh=300.0,
    catalog_request=300.0,
    mqtt_command_ack=15.0,
    activity_assignment=30.0,
)
