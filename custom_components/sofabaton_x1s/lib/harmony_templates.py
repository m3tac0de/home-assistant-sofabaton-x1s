"""HTTP templates for the Harmony import (H4b): network control for devices Harmony
drove by IR (or by IP), from each maker's public control protocol.

A template turns a Harmony device's commands into plain-HTTP ``wifi_ip`` commands
(X1S and X2) by matching each command's ``CommandTypeId``, then its name, against
the template's command names (the names Harmony's catalogue uses for these
devices, measured on the Harmony IR archive). Nothing here comes from Harmony:
the requests are each protocol's own.

* **Denon / Marantz** receivers: the AVR control protocol's commands over HTTP,
  ``GET /goform/formiPhoneAppDirect.xml?<command>`` (port 80; AVR-X models from
  2016 onwards may need port 8080).
* **Yamaha** receivers with MusicCast (2016 on): the Yamaha Extended Control API,
  ``GET /YamahaExtendedControl/v1/...``.

The registry is data: add a family by adding an :class:`HttpTemplate`. Templates
are offered, never forced: the user picks the network device over the IR one and
gives its address.

Provisional API: not exported from the package root yet.
"""

from __future__ import annotations

import urllib.parse
from dataclasses import dataclass
from typing import Optional

from .harmony_backup import HarmonyCommand, HarmonyDevice

#: Harmony device types a receiver template applies to.
RECEIVER_TYPES = ("amplifier", "av receiver", "audio video receiver", "stereo receiver", "receiver")
#: A template is offered when at least this many of the device's commands match.
MIN_MATCHED = 3


def _key(text: str) -> str:
    return "".join(c for c in str(text or "").casefold() if c.isalnum())


@dataclass(frozen=True)
class TemplateCommand:
    """The Harmony command names it stands for, its request path, and commands
    it brings along (``also``: ``(label, path)``, such as the unmute that
    follows a mute)."""

    names: tuple[str, ...]
    path: str
    also: tuple[tuple[str, str], ...] = ()


@dataclass(frozen=True)
class HttpTemplate:
    family: str
    title: str
    manufacturers: tuple[str, ...]
    port: int
    commands: tuple[TemplateCommand, ...]
    #: The commands that power the device on and off (Harmony names).
    power_on: str = "PowerOn"
    power_off: str = "PowerOff"
    #: Model prefixes that mark a receiver when Harmony's device type does not.
    model_prefixes: tuple[str, ...] = ()
    note: str = ""
    #: SSDP search target that lists candidates (the backup names no unit for an IR device).
    ssdp_target: str = "urn:schemas-upnp-org:device:MediaRenderer:1"

    def match(self, command: HarmonyCommand) -> Optional[TemplateCommand]:
        """The template command for a Harmony command: by its type, then its name."""

        for key in (_key(command.type_id), _key(command.name)):
            if not key:
                continue
            for template_command in self.commands:
                if key in {_key(n) for n in template_command.names}:
                    return template_command
        return None

    def command(self, name: str) -> Optional[TemplateCommand]:
        key = _key(name)
        return next((c for c in self.commands if key in {_key(n) for n in c.names}), None)

    def applies_to(self, device: HarmonyDevice) -> bool:
        if _key(device.manufacturer) not in {_key(m) for m in self.manufacturers}:
            return False
        kind = " ".join(device.display_type.casefold().split())
        receiver = kind in RECEIVER_TYPES or device.model.upper().startswith(self.model_prefixes or ("\0",))
        return receiver and sum(1 for c in device.commands if self.match(c)) >= MIN_MATCHED


def _denon(command: str) -> str:
    return "/goform/formiPhoneAppDirect.xml?" + urllib.parse.quote(command, safe="")


def _t(names: str, path: str, *also: tuple[str, str]) -> TemplateCommand:
    return TemplateCommand(tuple(n.strip() for n in names.split("|")), path, tuple(also))


DENON_MARANTZ = HttpTemplate(
    family="denon_marantz",
    title="Denon / Marantz receiver (HTTP)",
    manufacturers=("Denon", "Marantz"),
    port=80,
    model_prefixes=("AVR", "AVC", "SR", "NR"),
    note="AVR-X models from 2016 onwards may need port 8080",
    commands=(
        _t("PowerOn", _denon("PWON")),
        _t("PowerOff", _denon("PWSTANDBY")),
        _t("VolumeUp", _denon("MVUP")),
        _t("VolumeDown", _denon("MVDOWN")),
        _t("Mute", _denon("MUON"), ("Mute Off", _denon("MUOFF"))),
        _t("InputCd", _denon("SICD")),
        _t("InputTuner|InputFm|InputAm", _denon("SITUNER")),
        _t("InputDvd", _denon("SIDVD")),
        _t("InputBluray|InputBd|InputBluRay", _denon("SIBD")),
        _t("InputPhono", _denon("SIPHONO")),
        _t("InputGame", _denon("SIGAME")),
        _t("InputTv|InputTelevision|InputTvAudio", _denon("SITV")),
        _t("InputCbl/Sat|InputCbl|InputSat|InputCblSat|InputDbs/Sat|InputTv/Dbs", _denon("SISAT/CBL")),
        _t("InputMediaPlayer", _denon("SIMPLAY")),
        _t("InputBluetooth", _denon("SIBT")),
        _t("InputAux|InputAux1|InputV-Aux|InputVAux", _denon("SIAUX1")),
        _t("InputAux2", _denon("SIAUX2")),
        _t("InputNetwork|InputNet|InputHeos", _denon("SINET")),
        _t("InputInternetRadio", _denon("SIIRADIO")),
        _t("InputUsb|InputUsb/Ipod", _denon("SIUSB/IPOD")),
        _t("DirectionUp", _denon("MNCUP")),
        _t("DirectionDown", _denon("MNCDN")),
        _t("DirectionLeft", _denon("MNCLT")),
        _t("DirectionRight", _denon("MNCRT")),
        _t("Select|Enter|OK", _denon("MNENT")),
        _t("Return|Back|Exit", _denon("MNRTN")),
        _t("Menu|SetUp|Setup", _denon("MNMEN ON")),
        _t("Info|Display", _denon("MNINF")),
        _t("Option|Options", _denon("MNOPT")),
        _t("ModeStereo|Stereo", _denon("MSSTEREO")),
        _t("ModeDirect|Direct", _denon("MSDIRECT")),
        _t("PureDirect", _denon("MSPURE DIRECT")),
        _t("ModeMusic|Music", _denon("MSMUSIC")),
        _t("ModeMovie|Movie|Cinema", _denon("MSMOVIE")),
        _t("ModeGame", _denon("MSGAME")),
        _t("Auto|ModeAuto", _denon("MSAUTO")),
        _t("PresetNext", _denon("TPANUP")),
        _t("PresetPrev|PresetPrevious", _denon("TPANDOWN")),
        _t("TuneUp", _denon("TFANUP")),
        _t("TuneDown", _denon("TFANDOWN")),
        _t("Play", _denon("NS9A")),
        _t("Pause", _denon("NS9B")),
        _t("Stop", _denon("NS9C")),
        _t("SkipForward|ChapterNext|Next", _denon("NS9D")),
        _t("SkipBack|SkipBackward|ChapterPrev|Previous", _denon("NS9E")),
    ),
)


def _yxc(path: str) -> str:
    return "/YamahaExtendedControl/v1/" + path


YAMAHA_MUSICCAST = HttpTemplate(
    family="yamaha_musiccast",
    title="Yamaha MusicCast receiver (HTTP)",
    manufacturers=("Yamaha",),
    port=80,
    model_prefixes=("RX-", "TSR", "R-N", "CX-A"),
    note="MusicCast models (2016 and later) only",
    commands=(
        _t("PowerOn", _yxc("main/setPower?power=on")),
        _t("PowerOff", _yxc("main/setPower?power=standby")),
        _t("PowerToggle", _yxc("main/setPower?power=toggle")),
        _t("VolumeUp", _yxc("main/setVolume?volume=up")),
        _t("VolumeDown", _yxc("main/setVolume?volume=down")),
        _t("Mute", _yxc("main/setMute?enable=true"), ("Mute Off", _yxc("main/setMute?enable=false"))),
        _t("InputTuner", _yxc("main/setInput?input=tuner")),
        _t("InputPhono", _yxc("main/setInput?input=phono")),
        _t("InputCd", _yxc("main/setInput?input=cd")),
        _t("InputTv", _yxc("main/setInput?input=tv")),
        *(_t(f"InputAv{n}", _yxc(f"main/setInput?input=av{n}")) for n in range(1, 8)),
        *(_t(f"InputAudio{n}", _yxc(f"main/setInput?input=audio{n}")) for n in range(1, 5)),
        *(_t(f"InputHdmi{n}", _yxc(f"main/setInput?input=hdmi{n}")) for n in range(1, 8)),
        _t("InputV-Aux|InputVAux|InputAux", _yxc("main/setInput?input=aux")),
        _t("InputUsb", _yxc("main/setInput?input=usb")),
        _t("InputNet|InputNetwork|InputNetRadio", _yxc("main/setInput?input=net_radio")),
        _t("InputBluetooth", _yxc("main/setInput?input=bluetooth")),
        _t("InputOptical", _yxc("main/setInput?input=optical")),
        _t("InputCoaxial", _yxc("main/setInput?input=coaxial")),
        _t("DirectionUp", _yxc("main/controlCursor?cursor=up")),
        _t("DirectionDown", _yxc("main/controlCursor?cursor=down")),
        _t("DirectionLeft", _yxc("main/controlCursor?cursor=left")),
        _t("DirectionRight", _yxc("main/controlCursor?cursor=right")),
        _t("Select|Enter|OK", _yxc("main/controlCursor?cursor=select")),
        _t("Return|Back", _yxc("main/controlCursor?cursor=return")),
        _t("PureDirect", _yxc("main/setPureDirect?enable=true")),
        _t("PresetNext|PresetUp", _yxc("tuner/switchPreset?dir=next")),
        _t("PresetPrev|PresetPrevious|PresetDown", _yxc("tuner/switchPreset?dir=previous")),
        _t("Play", _yxc("netusb/setPlayback?playback=play")),
        _t("Pause", _yxc("netusb/setPlayback?playback=pause")),
        _t("Stop", _yxc("netusb/setPlayback?playback=stop")),
        _t("SkipForward|Next", _yxc("netusb/setPlayback?playback=next")),
        _t("SkipBack|SkipBackward|Previous", _yxc("netusb/setPlayback?playback=previous")),
    ),
)

#: Every template, by family.
TEMPLATES: dict[str, HttpTemplate] = {t.family: t for t in (DENON_MARANTZ, YAMAHA_MUSICCAST)}


def template_for(device: HarmonyDevice) -> Optional[HttpTemplate]:
    """The template that applies to a Harmony device, if any."""

    return next((t for t in TEMPLATES.values() if t.applies_to(device)), None)


__all__ = ["DENON_MARANTZ", "HttpTemplate", "MIN_MATCHED", "TEMPLATES", "TemplateCommand", "YAMAHA_MUSICCAST",
           "template_for"]
