"""Network devices for the Harmony import (H4): Roku, Sonos and Hue.

Two halves:

* **Commands** (pure): what a Harmony ``Roku IP`` / ``Sonos IP`` action, a Hue
  light or a Hue scene becomes as a :class:`~.payloads.NetworkCommand` on the
  hub's ``wifi_roku`` / ``wifi_sonos`` / ``wifi_hue`` classes.
* **Host helpers** (network I/O, run by HA, the server or the CLI, never by the
  hub): :func:`ssdp_search` finds a Roku or Sonos by the USN the backup names,
  and :func:`pair_hue` gets a Hue app key after the user presses the bridge's
  link button. The import never reads a key from the backup (plan D2).

Roku commands follow the key in the keycode, never the command's name (Harmony's
``OK`` sends ``Select``). Hue records mirror the ones the SofaBaton app writes
(``api/<key>/groups/<n>/action`` with a ``Content-Length`` block counted with
CRLF line ends). The Sonos SOAP blocks are our own reading of the UPnP services:
no app-written Sonos record has been captured yet, so they wait for a bench (U6).

Provisional API: not exported from the package root yet.
"""

from __future__ import annotations

import ipaddress
import json
import re
import socket
import time
import urllib.error
import urllib.parse
import urllib.request
from dataclasses import dataclass
from typing import Any, Optional

from .harmony_backup import HarmonyCommand, HueBridge
from .payloads import NetworkCommand

# --------------------------------------------------------------------------
# Roku
# --------------------------------------------------------------------------

#: SSDP search targets per class.
SSDP_TARGET_ROKU = "roku:ecp"
SSDP_TARGET_SONOS = "urn:schemas-upnp-org:device:ZonePlayer:1"


def network_action(command: HarmonyCommand) -> Optional[str]:
    """The action a ``Roku IP`` / ``Sonos IP`` keycode sends (``(Key)(<action>)``)."""

    code = command.code
    repeat = getattr(code, "repeat", ())
    if repeat and repeat[0].value is None and repeat[0].segment:
        return repeat[0].segment
    return None


def roku_command(action: str) -> NetworkCommand:
    """A Roku ECP keypress (the hub POSTs it to port 8060 of the device's IP)."""

    return NetworkCommand.roku(f"keypress/{action}")


# --------------------------------------------------------------------------
# Hue
# --------------------------------------------------------------------------

#: Brightness step for Brighter / Dimmer (of 254).
HUE_BRIGHTNESS_STEP = 25


def _block(body: str, headers: tuple[str, ...] = ()) -> str:
    """A body block as the app writes it: header lines, ``Content-Length``
    (counted as sent, with CRLF line ends), a blank line, the body."""

    length = len(body.replace("\n", "\r\n").encode("ascii"))
    return "\n".join((*headers, f"Content-Length:{length}", "", body))


def _hue_body(key: str, value: Any) -> str:
    return "{\n" + f'"{key}": {json.dumps(value)}' + "\n}"


def hue_command(app_key: str, resource: str, key: str, value: Any) -> NetworkCommand:
    """``api/<app key>/<resource>`` with ``{"<key>": <value>}``."""

    return NetworkCommand.hue(f"api/{app_key}/{resource}", _block(_hue_body(key, value)))


def hue_bridge_commands(bridge: HueBridge, app_key: str) -> list[tuple[str, NetworkCommand]]:
    """Every command a Hue bridge's device gets: all lights on and off, each
    scene (recalled on the bridge), then per light on, off, brighter, dimmer."""

    out: list[tuple[str, NetworkCommand]] = [
        ("All On", hue_command(app_key, "groups/0/action", "on", True)),
        ("All Off", hue_command(app_key, "groups/0/action", "on", False)),
    ]
    for scene in bridge.scenes:
        out.append((scene.name or scene.scene_id, hue_command(app_key, "groups/0/action", "scene", scene.scene_id)))
    for light in bridge.lights:
        resource = f"lights/{light.bridge_light_id}/state"
        name = light.name or f"Light {light.bridge_light_id}"
        out += [
            (f"{name} On", hue_command(app_key, resource, "on", True)),
            (f"{name} Off", hue_command(app_key, resource, "on", False)),
            (f"{name} Brighter", hue_command(app_key, resource, "bri_inc", HUE_BRIGHTNESS_STEP)),
            (f"{name} Dimmer", hue_command(app_key, resource, "bri_inc", -HUE_BRIGHTNESS_STEP)),
        ]
    return out


def hue_bridge_host(url_base: str) -> Optional[str]:
    """The bridge's IPv4 address from the automation config's ``urlBase``."""

    host = urllib.parse.urlsplit(str(url_base or "")).hostname or ""
    try:
        return str(ipaddress.IPv4Address(host))
    except ValueError:
        return None


# --------------------------------------------------------------------------
# Sonos
# --------------------------------------------------------------------------

_AVT = ("MediaRenderer/AVTransport/Control", "urn:schemas-upnp-org:service:AVTransport:1")
_RC = ("MediaRenderer/RenderingControl/Control", "urn:schemas-upnp-org:service:RenderingControl:1")
#: Relative volume step (of 100).
SONOS_VOLUME_STEP = 2
#: Harmony actions with no Sonos counterpart, and why.
SONOS_SKIPPED = {
    "Repeat": "needs_state",
    "Shuffle": "needs_state",
    "Crossfade": "needs_state",
    "Off": "no_off",
}


def _soap(service: tuple[str, str], action: str, args: str) -> NetworkCommand:
    path, urn = service
    body = ('<?xml version="1.0" encoding="utf-8"?>'
            '<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" '
            's:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/"><s:Body>'
            f'<u:{action} xmlns:u="{urn}"><InstanceID>0</InstanceID>{args}</u:{action}>'
            '</s:Body></s:Envelope>')
    headers = (f'SOAPACTION:"{urn}#{action}"', 'Content-Type:text/xml; charset="utf-8"')
    return NetworkCommand.sonos(path, _block(body, headers))


def rincon_id(usn: Optional[str]) -> Optional[str]:
    """``RINCON_...`` from a Sonos USN (``uuid:RINCON_...::urn:...``)."""

    found = re.search(r"RINCON_[0-9A-Za-z]+", str(usn or ""))
    return found.group(0) if found else None


def sonos_commands(action: str, name: str, *, usn: Optional[str]) -> tuple[list[tuple[str, NetworkCommand]], Optional[str]]:
    """``(commands, reason)``: the commands a Harmony ``Sonos IP`` action becomes
    (``Mute`` becomes a mute and an unmute), or none and the reason."""

    if action in SONOS_SKIPPED:
        return [], SONOS_SKIPPED[action]
    simple = {
        "Play": (_AVT, "Play", "<Speed>1</Speed>"),
        "Pause": (_AVT, "Pause", ""),
        "SkipForward": (_AVT, "Next", ""),
        "SkipBack": (_AVT, "Previous", ""),
        "VolumeUp": (_RC, "SetRelativeVolume", f"<Channel>Master</Channel><Adjustment>{SONOS_VOLUME_STEP}</Adjustment>"),
        "VolumeDown": (_RC, "SetRelativeVolume", f"<Channel>Master</Channel><Adjustment>-{SONOS_VOLUME_STEP}</Adjustment>"),
    }
    if action in simple:
        service, soap_action, args = simple[action]
        return [(name, _soap(service, soap_action, args))], None
    if action == "Mute":
        return [
            (name, _soap(_RC, "SetMute", "<Channel>Master</Channel><DesiredMute>1</DesiredMute>")),
            (f"{name} Off", _soap(_RC, "SetMute", "<Channel>Master</Channel><DesiredMute>0</DesiredMute>")),
        ], None
    if action == "localInput":
        rincon = rincon_id(usn)
        if rincon is None:
            return [], "no_rincon_id"
        uri = f"x-sonos-htastream:{rincon}:spdif"
        return [(name, _soap(_AVT, "SetAVTransportURI",
                             f"<CurrentURI>{uri}</CurrentURI><CurrentURIMetaData></CurrentURIMetaData>"))], None
    return [], "unknown_action"


# --------------------------------------------------------------------------
# Host helpers: SSDP and Hue pairing
# --------------------------------------------------------------------------


@dataclass(frozen=True)
class SsdpDevice:
    usn: str
    ip: str
    location: str = ""
    server: str = ""


def _headers(packet: bytes) -> dict[str, str]:
    out: dict[str, str] = {}
    for line in packet.decode("latin-1", "replace").split("\r\n")[1:]:
        name, sep, value = line.partition(":")
        if sep:
            out[name.strip().lower()] = value.strip()
    return out


def ssdp_search(target: str, *, timeout: float = 2.0, interface_ip: Optional[str] = None) -> list[SsdpDevice]:
    """Send one SSDP M-SEARCH for ``target`` and collect the answers for
    ``timeout`` seconds. ``interface_ip`` picks the interface on a multi-homed
    host. Each device once, by USN."""

    message = ("M-SEARCH * HTTP/1.1\r\nHOST: 239.255.255.250:1900\r\nMAN: \"ssdp:discover\"\r\n"
               f"MX: {max(1, int(timeout))}\r\nST: {target}\r\n\r\n").encode("ascii")
    found: dict[str, SsdpDevice] = {}
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM, socket.IPPROTO_UDP) as sock:
        sock.setsockopt(socket.IPPROTO_IP, socket.IP_MULTICAST_TTL, 2)
        if interface_ip:
            sock.setsockopt(socket.IPPROTO_IP, socket.IP_MULTICAST_IF, socket.inet_aton(interface_ip))
            sock.bind((interface_ip, 0))
        sock.sendto(message, ("239.255.255.250", 1900))
        deadline = time.monotonic() + timeout
        while (left := deadline - time.monotonic()) > 0:
            sock.settimeout(left)
            try:
                packet, (sender, _port) = sock.recvfrom(4096)
            except (socket.timeout, OSError):
                break
            headers = _headers(packet)
            usn = headers.get("usn", "")
            if not usn:
                continue
            location = headers.get("location", "")
            host = urllib.parse.urlsplit(location).hostname or sender
            found.setdefault(usn, SsdpDevice(usn, host, location, headers.get("server", "")))
    return list(found.values())


def usn_key(usn: Optional[str]) -> str:
    """A USN's device part (``uuid:...`` before any ``::`` service suffix), case-folded."""

    return str(usn or "").split("::", 1)[0].strip().casefold()


def match_usn(usn: Optional[str], devices: list[SsdpDevice]) -> Optional[SsdpDevice]:
    """The discovered device the backup's USN names, if it answered."""

    key = usn_key(usn)
    return next((d for d in devices if key and usn_key(d.usn) == key), None)


class HuePairingError(RuntimeError):
    """Pairing failed: ``code`` is ``link_button`` (not pressed yet), ``unreachable``
    or ``refused``."""

    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code


#: The name the bridge lists the key under.
HUE_DEVICE_TYPE = "sofabaton_x#harmony_import"


def pair_hue(ip: str, *, devicetype: str = HUE_DEVICE_TYPE, timeout: float = 5.0) -> str:
    """Ask the bridge at ``ip`` for a new app key (``POST /api``). The user must
    have pressed the bridge's link button in the last 30 seconds. Returns the
    key; raises :class:`HuePairingError`."""

    address = str(ipaddress.IPv4Address(str(ip).strip()))
    request = urllib.request.Request(f"http://{address}/api", data=json.dumps({"devicetype": devicetype}).encode(),
                                     headers={"Content-Type": "application/json"}, method="POST")
    try:
        with urllib.request.urlopen(request, timeout=timeout) as response:  # noqa: S310 - a LAN address we were given
            answer = json.loads(response.read().decode("utf-8", "replace"))
    except (urllib.error.URLError, OSError, ValueError) as err:
        raise HuePairingError("unreachable", f"no answer from a Hue bridge at {address}") from err
    item = answer[0] if isinstance(answer, list) and answer else {}
    key = (item.get("success") or {}).get("username") if isinstance(item, dict) else None
    if isinstance(key, str) and key:
        return key
    error = (item.get("error") or {}) if isinstance(item, dict) else {}
    if error.get("type") == 101:
        raise HuePairingError("link_button", "press the link button on the bridge, then try again")
    raise HuePairingError("refused", "the bridge refused the request")


__all__ = [
    "HUE_DEVICE_TYPE",
    "HuePairingError",
    "SSDP_TARGET_ROKU",
    "SSDP_TARGET_SONOS",
    "SsdpDevice",
    "hue_bridge_commands",
    "hue_bridge_host",
    "match_usn",
    "network_action",
    "pair_hue",
    "rincon_id",
    "roku_command",
    "sonos_commands",
    "ssdp_search",
    "usn_key",
]
