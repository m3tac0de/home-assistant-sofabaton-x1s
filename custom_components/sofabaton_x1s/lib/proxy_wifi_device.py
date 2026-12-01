"""Wifi-device create flow mixin for :class:`X1Proxy`.

Provides the user-facing ``create_wifi_device`` entry point together
with the multi-step orchestration helpers it relies on (input
configuration writes, power-button bindings, IP-callback finalize).
The X1 and X1S/X2 variants share the high-level shape but differ in
the family-0x08 finalize and the slot stride; the variant branch is
taken in :meth:`create_wifi_device` based on ``self.hub_version``
rather than from any payload heuristic.

The constants near the top of the module describe the wire layout of
the user-defined wifi command slots and the X1S/X2 finalize bookends.
Everything else in this file is high-level orchestration that delegates
its wire-building back to :mod:`lib.inputs`, :mod:`lib.macros` and the
``_build_wifi_device_payload`` helper preserved on the mixin.

HTTP request text for the ``DEFINE_IP_CMD`` payloads is rendered via
:func:`lib.blob_decoders.render_wifi_ip_http_text`, the same canonical
writer the backup encoder uses, so wifi-create output and backup-decoder
round-trip stay byte-aligned by construction.
"""

from __future__ import annotations

import ipaddress
import re
import time
from typing import Any, TYPE_CHECKING

from .ack import AckOutcome
from .hub_versions import HUB_VERSION_X1, HUB_VERSION_X1S, HUB_VERSION_X2
from .blob_decoders import render_wifi_ip_http_text, render_wifi_roku_blob_body
from .device_create import DeviceCreateRequest, DeviceCreateResult, run_device_create
from .devices import DeviceConfig, build_device_create_payload
from .inputs import InputEntry, build_inputs_write
from .macros import MacroKeyEntry, build_macro_save_payload
from .wire_schema import encode_label_slot
from .protocol_const import (
    ButtonName,
    DEVICE_CLASS_WIFI_IP,
    DEVICE_CLASS_WIFI_ROKU,
    OP_REQ_BLOB,
)
from .state_helpers import normalize_device_entry

if TYPE_CHECKING:
    from .proxy_host import _ProxyHost


def _hex_to_bytes(raw_hex: str) -> bytes:
    return bytes.fromhex(raw_hex)


def _validate_wifi_input_ids(
    raw_ids: list[int] | None, *, max_command_id: int
) -> list[int] | None:
    """Range-check the input_command_ids surface of the wifi profile.

    Raises ``ValueError`` if any id falls outside 1..max_command_id.
    Returns ``None`` for ``None`` input so the profile dict carries
    "leave inputs unconfigured" through the orchestrator unchanged.
    """

    if raw_ids is None:
        return None
    normalized: list[int] = []
    for raw in raw_ids:
        command_id = int(raw)
        if command_id < 1 or command_id > max_command_id:
            raise ValueError(
                f"Unsupported input command_id {command_id}; expected 1..{max_command_id}"
            )
        normalized.append(command_id)
    return normalized


def _wifi_command_label(command_spec: Any, idx: int) -> str:
    if isinstance(command_spec, dict):
        return (
            str(
                command_spec.get("display_name")
                or command_spec.get("name")
                or f"Command {idx + 1}"
            ).strip()
            or f"Command {idx + 1}"
        )
    return str(command_spec or f"Command {idx + 1}").strip() or f"Command {idx + 1}"


# Per-slot (key_id, command_code) pairs assigned to the user-defined wifi
# command buttons. The 0x4E2X codes mirror the synthetic codes the
# keymap layer writes for the same slots so the binding rows can be
# round-tripped against the records the hub stores.
#
# The 0x18.. key ids exist only inside the X1 family-0x0E write payloads:
# the hub re-exposes the records in its command table as ids 1..N in
# write order (live-validated X1 2026-07-12 at N=20), the same numbering
# the X1S/X2 virtual-ip flow writes directly — and that 1..N space is
# what REQ_ACTIVATE and the power/input binding rows address on both
# variants.
#
# Historically a literal 20-entry table (the vendor scheme's 10 short +
# 10 long ceiling); the contiguous extension to 100 records (keys
# 0x18..0x7B, codes 0x4E21..0x4E84) was live-validated on X1 AND X1S
# 2026-07-22 (bench_140: all ACKs, exact 1..100 re-exposure, callbacks for
# high ids incl. long records — docs/internal/wifi-events-plan.md §11 W0.4).
# The Wifi Events record only uses the first 50 (25 short + 25 long); the
# full table is kept so the validated headroom stays available.
MAX_WIFI_DEVICE_RECORDS = 100
_ROKU_APP_SLOTS: list[tuple[int, int]] = [
    (0x18 + idx, 0x4E21 + idx) for idx in range(MAX_WIFI_DEVICE_RECORDS)
]


_ROKU_X1S_INPUT_FINALIZE_HEADER = _hex_to_bytes(
    "01 00 01 01 00 01 00 0b 01 0b 1c 10 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00"
)

_ROKU_X1S_INPUT_FINALIZE_TAIL = _hex_to_bytes(
    "fc 00 01 fc 01 01 01 00 fc 01 fc 01 "
    "00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 "
    "00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 "
    "00"
)


def utf16be_label_slot(text: str, size: int) -> bytes:
    """Encode ``text`` as a fixed-width X1S/X2 label slot: UTF-16BE, cut to
    whole code units (never half a surrogate pair), zero-padded.

    Every X1S/X2 label slot is UTF-16BE, Wifi command and device names
    included: the hub stores the bytes as sent, and the remote and all our
    readers decode them big-endian (bench_270, 2026-09-29). The earlier
    one-byte-shifted UTF-16LE form matched only for Latin-1 text and
    garbled everything else.
    """

    return encode_label_slot(text, size, "utf-16-be")


class WifiDeviceMixin(_ProxyHost if TYPE_CHECKING else object):
    """Mixin providing the wifi-command and IP-button create flows."""

    def _build_wifi_device_payload(
        self,
        *,
        device_name: str,
        ip_address: str,
        state_byte: int,
        device_id: int = 0xFF,
        device_class_byte: int = 0x01,
        ip_device: bool = False,
        brand_name: str = "m3tac0de",
        wifi_power_state: tuple[int, int, int] | None = None,
        icon: int = 1,
        color_id: int = 0,
    ) -> bytes:
        """Serialise a wifi-callback device record into the family-0x07 body.

        Wifi devices share the same on-the-wire body shape as IR/BT/RF
        devices (120 bytes on X1, 210 bytes on X1S/X2 -- terminated by a
        body-checksum byte and wrapped in the standard ``[01][seq_be]``
        page header). This routes wifi creates through the canonical
        :func:`build_device_create_payload` so the same builder/parser
        round-trip applies, instead of hand-patching offsets into a
        captured hex blob.

        The Roku-on-X1 and IP-generic-on-X1S/X2 variants differ in three
        structured fields rather than in body shape:

        - ``code_type`` -- ``0x0A`` for the Roku launcher class,
          ``0x1C`` for the IP-generic class.
        - tail IP marker -- present (``fc 55 [ip]``) on Roku, suppressed
          on IP-generic (the destination address is carried inside each
          command payload instead of the device record).
        - the ``state_byte`` argument maps onto ``power_mode`` for the
          Roku flow (the X1 power-mode default of ``1`` for the
          ``tail_marker`` is preserved) and onto ``tail_marker`` for the
          IP-generic flow (which leaves ``power_mode`` / ``power_style``
          at zero). ``wifi_power_state`` overrides both with an explicit
          ``(power_mode, power_style, tail_marker)`` triple, used when
          the caller is committing a fully-configured device record.

        ``icon`` and ``color_id`` carry the icon and tile color of an
        existing head through a rewrite (the app lets the user pick an
        icon, and on the X2 a color); creates leave them at ``1`` (the TV)
        and ``0``.

        ``device_class_byte`` is accepted for caller-shape parity but
        no longer affects the wire body; the body's sub-marker is
        always ``0x01`` per the canonical schema.
        """

        del device_class_byte  # legacy parameter; the body sub-marker is fixed.

        if wifi_power_state is not None:
            power_mode = wifi_power_state[0] & 0xFF
            power_style = wifi_power_state[1] & 0xFF
            tail_marker = wifi_power_state[2] & 0xFF
        elif ip_device:
            # IP-generic devices keep the power fields at zero; the
            # state byte drives the commit marker (``tail_marker``).
            power_mode = 0
            power_style = 0
            tail_marker = state_byte & 0xFF
        else:
            # Roku-on-X1 flow: the state byte drives the power-mode
            # field. The commit marker stays at the X1 firmware's
            # historical default of ``1`` for this device class.
            power_mode = state_byte & 0xFF
            power_style = 2
            tail_marker = 1

        config = DeviceConfig(
            name=device_name,
            brand=brand_name,
            device_id=device_id & 0xFF,
            record_kind=0,
            icon=icon & 0xFF,
            sort=0,
            code_type=(0x1C if ip_device else 0x0A),
            device_type=0x10,
            code_id=b"\x00" * 16,
            hide=0,
            input_flag=0,
            channel=0,
            power_state=0,
            ip_address=(None if ip_device else ip_address),
            poll_time=0,
            input_mode=2,
            power_mode=power_mode,
            power_style=power_style,
            share_mode=0,
            tail_marker=tail_marker,
            color_id=color_id & 0xFF,
        )
        return build_device_create_payload(config, hub_version=self.hub_version)

    def _cache_created_wifi_device(
        self,
        *,
        device_id: int,
        device_name: str,
        brand_name: str,
        device_class: str,
        device_class_code: int,
        commands: list[Any] | None = None,
    ) -> None:
        dev_lo = device_id & 0xFF
        self.state.devices[dev_lo] = normalize_device_entry(
            {"brand": brand_name, "name": device_name},
            default_class=device_class,
            default_class_code=device_class_code,
        )
        # Seed the command-name catalog with the records just written. The
        # hub re-exposes wifi records as command ids 1..N in write order on
        # every variant (the X1 0x18.. key ids exist only inside the 0x0E
        # payloads), so favorites and bindings created right after the
        # deploy resolve real labels instead of falling back to
        # placeholders until a full cache refresh.
        if commands:
            self.state.commands[dev_lo] = {
                idx + 1: _wifi_command_label(spec, idx)
                for idx, spec in enumerate(commands)
            }

    def _build_device_power_binding_payload(
        self,
        *,
        device_id: int,
        button_id: int,
        command_id: int | None,
    ) -> bytes:
        """Build the family-0x12 payload that binds a wifi device's POWER button.

        The wire layout is identical to the standard macro-save body used by
        the activity power-macro flow: a one-row binding keyed on the
        device id and the POWER_ON / POWER_OFF button, optionally pointing
        at a wifi command slot to invoke. When command_id is None the body
        carries an empty key sequence: an unbound slot. Writers send it
        for an unset button instead of skipping the row, because the hub
        only tracks a device as on once it has a POWER_ON row, and skips
        the POWER_OFF of a device it thinks is off (#335). The empty row
        also clears a command that was set before.

        The X1 firmware variant carries the slot's command code embedded in
        the row's fid field; the newer firmware variant looks the code up
        by slot id internally and the fid is left zero.
        """

        label = "POWER_ON" if button_id == ButtonName.POWER_ON else "POWER_OFF"

        if command_id is None:
            key_sequence: list[MacroKeyEntry] = []
        else:
            if command_id < 1 or command_id > len(_ROKU_APP_SLOTS):
                raise ValueError(f"Unsupported power command_id {command_id}")

            _slot_id, command_code = _ROKU_APP_SLOTS[command_id - 1]
            # Per-variant schema property: on X1 the row's fid field
            # carries the synthetic command code; on X1S/X2 the hub
            # looks the code up by slot id and the fid is zero. The
            # same convention appears in the wifi-inputs entry build
            # path in :mod:`lib.inputs` (see ``InputEntry.fid`` use in
            # ``_apply_wifi_input_configuration``).
            row_fid = command_code if self.hub_version == HUB_VERSION_X1 else 0
            key_sequence = [
                MacroKeyEntry(
                    device_id=device_id & 0xFF,
                    key_id=command_id & 0xFF,
                    fid=row_fid,
                    duration=0,
                    delay=0xFF,
                )
            ]

        return build_macro_save_payload(
            activity_id=device_id,
            key_id=button_id,
            key_sequence=key_sequence,
            label=label,
            hub_version=self.hub_version,
        )

    def _build_virtual_ip_wifi_input_finalize_payload(
        self,
        *,
        device_id: int,
        device_name: str,
        brand_name: str,
    ) -> bytes:
        """Build the X1S/X2 wifi-create finalize payload.

        Despite the historical name (it was once filed under the
        family-0x46 "inputs" umbrella) this is a family-0x08 step that
        commits the new wifi device's identity and signals the hub to
        publish it. Phase 7 of the protocol refactor folds this into
        the unified ``run_device_create`` orchestrator; it lives here
        in the meantime so the wifi-create flow keeps working.
        """

        payload = bytearray()
        payload.extend(_ROKU_X1S_INPUT_FINALIZE_HEADER)
        payload[7] = device_id & 0xFF
        payload[9] = device_id & 0xFF
        payload.extend(b"\x4d\x00")
        payload.extend(utf16be_label_slot(device_name, 60))
        payload.extend(utf16be_label_slot(brand_name, 60))
        payload.extend(_ROKU_X1S_INPUT_FINALIZE_TAIL)
        payload[-1] = (sum(payload[:-1]) - 0x02) & 0xFF
        return bytes(payload)

    def _send_virtual_ip_wifi_publish_finalize(
        self,
        *,
        device_id: int,
        device_name: str,
        brand_name: str,
    ) -> bool:
        """Send the X1S/X2 wifi-device "publish identity" finalize (0xD508).

        Despite living near the inputs flow historically, this step is
        what flips the hub-side "device configured" flag on X1S/X2 and
        must run on every wifi-create regardless of whether the caller
        configured any input slots. (The canonical family-0x08 device
        record finalize sent earlier in the create flow is not enough on
        these variants -- the firmware also needs this identity-publish
        body, which carries a fixed bookend header/tail wrapped around
        the device_id, name, and brand.)
        """

        finalize_payload = self._build_virtual_ip_wifi_input_finalize_payload(
            device_id=device_id,
            device_name=device_name,
            brand_name=brand_name,
        )
        self._log.info(
            "[WIFI][STEP] publish-finalize tx opcode=0x%04X expect_ack=0x0103 first_byte=* attempt=1/1",
            0xD508,
        )
        outcome = self._status_exchange("publish_finalize", 0xD508, finalize_payload)
        if outcome is not AckOutcome.acked:
            self._log.warning("[WIFI][STEP] publish-finalize %s (ack=0x0103)", outcome.value)
            return False
        self._log.info("[WIFI][STEP] publish-finalize acked via 0x0103")
        return True

    def _wait_for_wifi_input_refresh(
        self,
        *,
        device_id: int,
        command_id: int,
        timeout: float = 5.0,
    ) -> bool:
        dev_lo = device_id & 0xFF
        deadline = time.monotonic() + timeout
        while time.monotonic() < deadline:
            device_commands = self.state.commands.get(dev_lo, {})
            if command_id in device_commands:
                return True
            time.sleep(0.05)
        self._log.warning(
            "[WIFI] timeout waiting for input refresh dev=0x%02X slot=%d",
            dev_lo,
            command_id,
        )
        return False

    def _apply_wifi_input_configuration(
        self,
        *,
        device_id: int,
        device_name: str,
        ip_address: str,
        brand_name: str,
        commands: list[Any],
        input_command_ids: list[int] | None,
    ) -> bool:
        if not input_command_ids:
            return True

        if self.hub_version not in (HUB_VERSION_X1, HUB_VERSION_X1S, HUB_VERSION_X2):
            self._log.info(
                "[WIFI] input configuration is not yet implemented for hub version %s; skipping ids=%s",
                self.hub_version,
                input_command_ids,
            )
            return True

        # One scope over the inputs read, the paged saves, and the
        # REQ_BLOB refresh loop: the whole configuration is one wire
        # transaction. The _send_step calls inside nest harmlessly
        # (reentrant exchange).
        with self.exchange("wifi_input_config"):
            # The hub must answer for the device before the page is written.
            # A callback-class device created through DEFINE_IP_CMD answers
            # with its candidate page; a wifi_mqtt device created through
            # the restore pipeline holds no inputs page yet and answers a
            # bare 0x07 (X2, bench_310 2026-10-06). Both are "ready": only
            # an unanswered request stops the write. The page written below
            # is built from the wifi entries alone either way.
            record = self.fetch_device_input_record(
                device_id & 0xFF, timeout=5.0, absent_as_empty=True
            )
            if record is None:
                self._log.warning(
                    "[WIFI] no answer to the inputs request before input config dev=0x%02X",
                    device_id & 0xFF,
                )
                return False

            wifi_entries: list[InputEntry] = []
            for ordinal, command_id in enumerate(input_command_ids, start=1):
                label = _wifi_command_label(commands[command_id - 1], command_id - 1)
                _slot_id, command_code = _ROKU_APP_SLOTS[command_id - 1]
                # On X1 the entry's fid field carries the same code byte the
                # keymap layer would; X1S/X2 keeps the field zero (the wide
                # ordinal byte already disambiguates entries).
                row_fid = command_code if self.hub_version == HUB_VERSION_X1 else 0
                wifi_entries.append(
                    InputEntry(
                        key_id=command_id & 0xFF,
                        fid=row_fid,
                        ordinal=ordinal,
                        label=label,
                    )
                )

            input_config_payload = build_inputs_write(
                hub_version=self.hub_version,
                device_id=device_id,
                entries=wifi_entries,
            )

            page_payloads = self._build_paged_macro_save_payloads(input_config_payload)
            for seq, page_payload in enumerate(page_payloads, start=1):
                _step = self._send_step(
                    step_name=f"input-config-save[{seq}/{len(page_payloads)}]",
                    family=0x46,
                    payload=page_payload,
                    ack_opcode=0x0103,
                )
                if not _step.ok:
                    return False

            for command_id in input_command_ids:
                dev_commands = self.state.commands.get(device_id & 0xFF)
                if isinstance(dev_commands, dict):
                    dev_commands.pop(command_id, None)
                self._log.info(
                    "[WIFI] refresh input-config entry dev=0x%02X slot=%d",
                    device_id & 0xFF,
                    command_id,
                )
                self._send_cmd_frame(OP_REQ_BLOB, bytes([device_id & 0xFF, command_id & 0xFF]))
                if not self._wait_for_wifi_input_refresh(
                    device_id=device_id,
                    command_id=command_id,
                    timeout=5.0,
                ):
                    return False

            # X1 re-runs the canonical family-0x08 device-record finalize
            # after writing inputs; the X1S/X2 identity-publish finalize
            # (0xD508 with a different body shape) is sent unconditionally
            # by :meth:`_run_wifi_create_virtual_ip` so it also fires when
            # no inputs are configured.
            if self.hub_version == HUB_VERSION_X1:
                finalize_payload = self._build_wifi_device_payload(
                    device_name=device_name,
                    ip_address=ip_address,
                    state_byte=0x01,
                    device_id=device_id,
                    brand_name=brand_name,
                )
                _step = self._send_step(
                    step_name="input-config-finalize",
                    family=0x08,
                    payload=finalize_payload,
                    ack_opcode=0x0103,
                )
                if not _step.ok:
                    return False

        return True

    def _apply_wifi_power_configuration(
        self,
        *,
        device_id: int,
        device_name: str,
        ip_address: str,
        brand_name: str,
        power_on_command_id: int | None,
        power_off_command_id: int | None,
    ) -> bool:
        if power_on_command_id is None and power_off_command_id is None:
            return True

        payload_7b08 = self._build_wifi_device_payload(
            device_name=device_name,
            ip_address=ip_address,
            state_byte=0x01,
            device_id=device_id,
            brand_name=brand_name,
            wifi_power_state=(0x01, 0x03, 0x01),
        )
        _step = self._send_step(
            step_name="power-config-7b08",
            family=0x08,
            payload=payload_7b08,
            ack_opcode=0x0103,
        )
        if not _step.ok:
            return False

        _step = self._send_step(
            step_name="power-config-enable",
            family=0x41,
            payload=bytes([device_id, 0x01]),
            ack_opcode=0x0103,
        )
        if not _step.ok:
            return False

        for button_id, command_id, name in (
            (ButtonName.POWER_ON, power_on_command_id, "POWER_ON"),
            (ButtonName.POWER_OFF, power_off_command_id, "POWER_OFF"),
        ):
            payload = self._build_device_power_binding_payload(
                device_id=device_id,
                button_id=button_id,
                command_id=command_id,
            )
            _step = self._send_step(
                step_name=f"power-config[{name}]",
                family=0x12,
                payload=payload,
                ack_opcode=0x0112,
                ack_first_byte=button_id,
                ack_fallback_opcodes=(0x0103,),
            )
            if not _step.ok:
                return False

        return True

    def _apply_virtual_ip_wifi_power_configuration(
        self,
        *,
        device_id: int,
        device_name: str,
        ip_address: str,
        brand_name: str,
        power_on_command_id: int | None,
        power_off_command_id: int | None,
    ) -> bool:
        if power_on_command_id is None and power_off_command_id is None:
            return True

        payload_d508 = self._build_wifi_device_payload(
            device_name=device_name,
            ip_address=ip_address,
            state_byte=0x01,
            device_id=device_id,
            ip_device=True,
            brand_name=brand_name,
        )
        _step = self._send_step(
            step_name="power-config-d508",
            family=0x08,
            payload=payload_d508,
            ack_opcode=0x0103,
        )
        if not _step.ok:
            return False

        _step = self._send_step(
            step_name="power-config-enable",
            family=0x41,
            payload=bytes([device_id, 0x01]),
            ack_opcode=0x0103,
        )
        if not _step.ok:
            return False

        # Both rows, an unset one as an empty row (the X1 path's and the
        # app's form). Without a POWER_ON row the hub never tracks the
        # device as on, so an activity off skips its POWER_OFF (#335,
        # bench_345 on the X1S).
        for button_id, command_id, name in (
            (ButtonName.POWER_ON, power_on_command_id, "POWER_ON"),
            (ButtonName.POWER_OFF, power_off_command_id, "POWER_OFF"),
        ):
            payload = self._build_device_power_binding_payload(
                device_id=device_id,
                button_id=button_id,
                command_id=command_id,
            )
            _step = self._send_step(
                step_name=f"power-config[{name}]",
                family=0x12,
                payload=payload,
                ack_opcode=0x0112,
                ack_first_byte=button_id,
                ack_fallback_opcodes=(0x0103,),
            )
            if not _step.ok:
                return False

        return True

    def create_wifi_device(
        self,
        device_name: str = "Home Assistant",
        commands: list[Any] | None = None,
        request_port: int = 8060,
        brand_name: str = "m3tac0de",
        power_on_command_id: int | None = None,
        power_off_command_id: int | None = None,
        input_command_ids: list[int] | None = None,
        send_remote_sync: bool = True,
        ip_address: str | None = None,
    ) -> dict[str, Any] | None:
        """Build a network-callback :class:`DeviceCreateRequest` and run it.

        Thin adapter over :func:`run_device_create`; the dict return
        value preserves the legacy contract used by service / WS
        callers. ``send_remote_sync=False`` skips the pipeline's
        app-parity remote-sync tail -- batch orchestrators that keep
        writing after the create pass this and send one terminal
        trigger themselves (bench 2026-08-27: mid-batch triggers
        abort/restart the remote's multi-minute full sync).
        ``ip_address`` pins the callback target the records (X1S/X2) or
        the head (X1) carry; ``None`` uses the routed local IP, which is
        what a consumer running on the hub's LAN wants.
        """

        if not self.can_issue_commands():
            self._log.info("[WIFI] create_wifi_device ignored: proxy client is connected")
            return None
        normalized_commands = list(commands or [])
        request = DeviceCreateRequest(
            transport="network_callback",
            network_callback_profile={
                "device_name": device_name,
                "brand_name": brand_name,
                "ip_address": str(ip_address or "").strip() or self.get_routed_local_ip(),
                "request_port": request_port,
                "slots": normalized_commands,
                "power_on_command_id": power_on_command_id,
                "power_off_command_id": power_off_command_id,
                "input_command_ids": _validate_wifi_input_ids(
                    input_command_ids, max_command_id=len(normalized_commands)
                ),
                "send_remote_sync": bool(send_remote_sync),
            },
        )
        result = run_device_create(self, request)
        if not result.success or result.device_id is None:
            return None
        return {"device_id": result.device_id, "status": "success"}

    def create_wifi_mqtt_device(
        self,
        device_name: str = "Home Assistant",
        commands: list[Any] | None = None,
        brand_name: str = "m3tac0de",
        power_on_command_id: int | None = None,
        power_off_command_id: int | None = None,
        input_command_ids: list[int] | None = None,
    ) -> dict[str, Any] | None:
        """Create a ``wifi_mqtt`` (X2 virtual MQTT) device from wifi command defs.

        Takes the same ``commands`` rows :meth:`create_wifi_device` takes
        (``display_name`` / ``press_type`` / ``command_index``) so the
        deploy layer can branch on transport without reshaping its
        inputs. Records land at the standard slot layout — shorts at
        ``1..N``, longs at ``N + 1..2N`` — via the generic restore
        pipeline (record bodies are inert;
        live-validated by bench_90). Power and input configuration reuse
        the in-place sync's step writers, keeping one code path for
        first deploy and later edits.
        """

        from .wifi_mqtt_profile import build_wifi_mqtt_device_payload

        defs = [row for row in (commands or []) if isinstance(row, dict)]
        shorts = [row for row in defs if str(row.get("press_type") or "short") == "short"]
        longs = [row for row in defs if str(row.get("press_type") or "") == "long"]
        slot_count = len(shorts)
        if not slot_count:
            self._log.info("[WIFI] create_wifi_mqtt_device ignored: no command defs")
            return None
        names: dict[int, str] = {}
        for row in shorts:
            index = int(row.get("command_index", 0))
            names[index + 1] = str(row.get("display_name") or f"Command {index + 1}")
        for row in longs:
            index = int(row.get("command_index", 0))
            names[slot_count + index + 1] = str(
                row.get("display_name") or f"Command {index + 1} Long Press"
            )

        payload = build_wifi_mqtt_device_payload(
            device_name=device_name,
            brand_name=brand_name,
            command_names=names,
        )
        result = self.restore_device(payload)
        if not result or result.get("status") != "success" or result.get("device_id") is None:
            return None
        device_id = int(result["device_id"]) & 0xFF

        def _abandon(what: str) -> None:
            # The device exists on the hub from the restore above; a create
            # that fails after it must not leave it behind (the deploy
            # layer reports "not created" and the store never learns the
            # id, so nothing else would ever delete it: bench_310).
            self._log.warning(
                "[WIFI] create_wifi_mqtt_device: %s failed for dev=0x%02X; deleting the device again",
                what,
                device_id,
            )
            try:
                self.delete_device(device_id)
            except Exception:  # noqa: BLE001 - best effort, the create already failed
                self._log.warning(
                    "[WIFI] create_wifi_mqtt_device: could not delete dev=0x%02X after the failed create",
                    device_id,
                    exc_info=True,
                )

        if power_on_command_id is not None or power_off_command_id is not None:
            if not self._sync_step_wifi_power_config(
                {
                    "device_id": device_id,
                    "power_on_command_id": power_on_command_id,
                    "power_off_command_id": power_off_command_id,
                }
            ):
                _abandon("power config")
                return None
        validated_inputs = _validate_wifi_input_ids(
            input_command_ids, max_command_id=slot_count
        )
        if validated_inputs:
            if not self._sync_step_wifi_input_config(
                {"device_id": device_id, "input_command_ids": validated_inputs}
            ):
                _abandon("input config")
                return None
        # The new device last in the display order (see _settle_order); the
        # deploy's own trigger tells the remotes.
        self._settle_order("devices", [device_id])
        return {"device_id": device_id, "status": "success"}

    def _run_network_callback_create(
        self, request: DeviceCreateRequest
    ) -> DeviceCreateResult:
        """Dispatch the WiFi-create pipeline by hub variant.

        Both per-variant pipelines (Roku-on-X1, IP-generic-on-X1S/X2)
        read their inputs from ``request.network_callback_profile``;
        the variant selection itself is local to this method so the
        :class:`DeviceCreateRequest` surface stays variant-agnostic.

        Each internal pipeline still returns the legacy
        ``{"device_id": ..., "status": "success"} | None`` shape; the
        conversion to :class:`DeviceCreateResult` lives here so the
        wifi-write bodies can stay focused on wire orchestration. The
        ``restored_inputs`` counter reflects the input slots requested
        by the caller (non-zero only when input switching was wired in
        via ``input_command_ids``); the wifi pipelines do not write
        backup-style ``commands`` / ``button_bindings`` / ``macros``
        rows so the other counters stay at zero.
        """

        profile = request.network_callback_profile or {}
        if self.hub_version in (HUB_VERSION_X1S, HUB_VERSION_X2):
            legacy = self._run_wifi_create_virtual_ip(profile)
        else:
            legacy = self._run_wifi_create_x1_roku(profile)
        if not legacy or legacy.get("device_id") is None:
            return DeviceCreateResult(
                success=False,
                failed_step_label="network-callback-create",
            )
        input_ids = profile.get("input_command_ids") or []
        return DeviceCreateResult(
            success=True,
            device_id=int(legacy["device_id"]) & 0xFF,
            restored_inputs=len(input_ids),
        )

    def _run_wifi_create_x1_roku(
        self, profile: dict[str, Any]
    ) -> dict[str, Any] | None:
        """Run the X1 Roku-style WiFi-create sequence.

        Body relocated from the previous public ``create_wifi_device``
        method; inputs flow in through the network-callback profile
        dict carried on :class:`DeviceCreateRequest`.
        """

        device_name = str(profile.get("device_name") or "Home Assistant")
        brand_name = str(profile.get("brand_name") or "m3tac0de")
        ip_address = str(profile.get("ip_address") or self.get_routed_local_ip())
        normalized_commands = list(profile.get("slots") or [])
        power_on_command_id = profile.get("power_on_command_id")
        power_off_command_id = profile.get("power_off_command_id")
        normalized_input_command_ids = profile.get("input_command_ids")

        self.reset_ack_queues()
        self._log.info("[WIFI] starting exact Wifi Device create replay sequence")

        _step = self._send_step(
            step_name="create-device",
            family=0x07,
            payload=self._build_wifi_device_payload(device_name=device_name, ip_address=ip_address, state_byte=0x00, brand_name=brand_name),
            ack_opcode=0x0107,
        )
        if not _step.ok:
            return None

        device_id = self.wait_for_assigned_device_id(timeout=5.0)
        if device_id is None:
            self._log.warning("[WIFI] hub did not provide device id after create request")
            return None
        self._log.info("[WIFI] hub assigned device id=0x%02X", device_id)

        command_defs: list[tuple[int, int, str, str]] = []

        if normalized_commands:
            for idx, command_spec in enumerate(normalized_commands[: len(_ROKU_APP_SLOTS)]):
                slot, code = _ROKU_APP_SLOTS[idx]
                if isinstance(command_spec, dict):
                    command_name = _wifi_command_label(command_spec, idx)
                    press_type = str(command_spec.get("press_type") or "short").strip().lower()
                else:
                    command_name = _wifi_command_label(command_spec, idx)
                    press_type = "short"
                command_index = int(command_spec.get("command_index", idx)) if isinstance(command_spec, dict) else idx
                action = self._build_launch_action_path(
                    device_id=device_id,
                    command_index=command_index,
                    press_type=press_type,
                )
                command_defs.append((slot, code, command_name, action))

        for slot, code, name, action in command_defs:
            # Only X1 hubs take the Roku flow (X1S/X2 use the virtual-IP one).
            name_blob = encode_label_slot(name, 30, "ascii")
            # Cap the path at 255 bytes so render_wifi_roku_blob_body's
            # 1-byte length prefix never overflows. The canonical
            # writer in blob_decoders is what backups round-trip
            # against, so going through it here keeps wifi-create
            # output and backup-decoder input byte-identical for the
            # same path string.
            safe_action = action.encode("ascii", errors="ignore")[:255].decode(
                "ascii", errors="ignore"
            )
            roku_blob_body = render_wifi_roku_blob_body(path=safe_action)
            payload_base = (
                bytes([slot, 0x00, 0x01, 0x21, 0x00, 0x01, device_id, 0x00, 0x0A, 0x00, 0x00, 0x00, 0x00])
                + code.to_bytes(2, "big")
                + name_blob
                + roku_blob_body
            )
            payload_token = (sum(payload_base) - (slot + 1)) & 0xFF
            payload = payload_base + bytes([payload_token])
            _step = self._send_step(
                step_name=f"define-command[{slot:02d}] {name}",
                family=0x0E,
                payload=payload,
                ack_opcode=0x0103,
            )
            if not _step.ok:
                return None

        for button_id, name in (
            (ButtonName.POWER_ON, "POWER_ON"),
            (ButtonName.POWER_OFF, "POWER_OFF"),
        ):
            payload = self._build_device_power_binding_payload(
                device_id=device_id,
                button_id=button_id,
                command_id=None,
            )
            _step = self._send_step(
                step_name=f"configure-power[{name}]",
                family=0x12,
                payload=payload,
                ack_opcode=0x0112,
                ack_first_byte=button_id,
                ack_fallback_opcodes=(0x0103,),
            )
            if not _step.ok:
                return None

        # Phase 10: the wifi-create "sync stage" mid-flow write is an
        # empty/disabled family-0x46 inputs page. Route through the
        # canonical builder so every family-0x46 send in the
        # integration originates from :func:`build_inputs_write`.
        _step = self._send_step(
            step_name="sync-stage-7746",
            family=0x46,
            payload=build_inputs_write(
                hub_version=self.hub_version,
                device_id=device_id,
                source_id_byte=0,
            ),
            ack_opcode=0x0103,
        )
        if not _step.ok:
            return None

        _step = self._send_step(
            step_name="confirm-power-config",
            family=0x41,
            payload=bytes([device_id, 0x04]),
            ack_opcode=0x0103,
        )
        if not _step.ok:
            return None

        payload_7b08 = self._build_wifi_device_payload(
            device_name=device_name,
            ip_address=ip_address,
            state_byte=0x01,
            device_id=device_id,
            brand_name=brand_name,
        )
        _step = self._send_step(
            step_name="finalize-device-7b08",
            family=0x08,
            payload=payload_7b08,
            ack_opcode=0x0103,
        )
        if not _step.ok:
            return None

        # The new device last in the display order before the remotes hear
        # of it (the X1S keeps the create's sort byte, 0; see _settle_order).
        self._settle_order("devices", [device_id])

        # App-parity save tail: skipped when the deploy pipeline owns the
        # batch -- a mid-batch remote-sync trigger aborts and restarts
        # the remote's multi-minute full sync (bench 2026-08-27); the
        # pipeline sends its own single terminal trigger after all
        # writes.
        if profile.get("send_remote_sync", True):
            if not self.sync_remotes_after_write(created=(device_id,), origin="save-tail"):
                return None

        self._cache_created_wifi_device(
            device_id=device_id,
            device_name=device_name,
            brand_name=brand_name,
            device_class=DEVICE_CLASS_WIFI_ROKU,
            device_class_code=0x0A,
            commands=normalized_commands[: len(_ROKU_APP_SLOTS)],
        )

        if not self._apply_wifi_power_configuration(
            device_id=device_id,
            device_name=device_name,
            ip_address=ip_address,
            brand_name=brand_name,
            power_on_command_id=power_on_command_id,
            power_off_command_id=power_off_command_id,
        ):
            return None

        if not self._apply_wifi_input_configuration(
            device_id=device_id,
            device_name=device_name,
            ip_address=ip_address,
            brand_name=brand_name,
            commands=normalized_commands,
            input_command_ids=normalized_input_command_ids,
        ):
            return None

        self._log.info("[WIFI] replayed Wifi Device create sequence for dev=0x%02X", device_id)
        return {"device_id": device_id, "status": "success"}

    def _run_wifi_create_virtual_ip(
        self, profile: dict[str, Any]
    ) -> dict[str, Any] | None:
        """Run the X1S/X2 virtual-IP WiFi-create sequence.

        Companion to :meth:`_run_wifi_create_x1_roku`; same dispatch
        surface (a network-callback profile dict), different on-the-
        wire shape (IP-generic family-0x0E payloads, the X1S/X2
        finalize step, and the IP power configuration pass).
        """

        device_name = str(profile.get("device_name") or "Home Assistant")
        brand_name = str(profile.get("brand_name") or "m3tac0de")
        ip_address = str(profile.get("ip_address") or self.get_routed_local_ip())
        commands = profile.get("slots")
        request_port = int(profile.get("request_port") or 8060)
        power_on_command_id = profile.get("power_on_command_id")
        power_off_command_id = profile.get("power_off_command_id")
        input_command_ids = profile.get("input_command_ids")

        self.reset_ack_queues()
        self._log.info("[WIFI] starting virtual IP Wifi Device create replay sequence")

        _step = self._send_step(
            step_name="create-device",
            family=0x07,
            payload=self._build_wifi_device_payload(device_name=device_name, ip_address=ip_address, state_byte=0x00, ip_device=True, brand_name=brand_name),
            ack_opcode=0x0107,
        )
        if not _step.ok:
            return None

        device_id = self.wait_for_assigned_device_id(timeout=5.0)
        if device_id is None:
            self._log.warning("[WIFI] hub did not provide device id after create request")
            return None

        request_ip = ipaddress.IPv4Address(ip_address).packed
        for idx, command_spec in enumerate((commands or [])[: len(_ROKU_APP_SLOTS)]):
            slot = (idx + 1) & 0xFF
            if isinstance(command_spec, dict):
                command_name = _wifi_command_label(command_spec, idx)
                press_type = str(command_spec.get("press_type") or "short").strip().lower()
            else:
                command_name = _wifi_command_label(command_spec, idx)
                press_type = "short"
            # The command label is a 60-byte UTF-16BE slot at payload offset 15
            # (the byte before it is the last of the zero run). Its width keeps
            # the request bytes after it aligned, so the method parses as POST.
            command_slot = utf16be_label_slot(command_name, 60)
            command_index = int(command_spec.get("command_index", idx)) if isinstance(command_spec, dict) else idx
            request_blob = self._build_virtual_ip_http_request(
                host=ip_address,
                port=request_port,
                path=self._build_launch_action_path(
                    device_id=device_id,
                    command_index=command_index,
                    press_type=press_type,
                ),
            )
            payload_base = (
                bytes([slot, 0x00, 0x01, 0x03, 0x00, 0x01, device_id, 0x00, 0x1C])
                + (b"\x00" * 6)
                + command_slot
                + request_ip
                + int(request_port & 0xFFFF).to_bytes(2, "big")
                + b"\x00"
                + bytes([len(request_blob) & 0xFF])
                + request_blob
            )
            payload_token = (sum(payload_base) - (slot + 1)) & 0xFF
            payload = payload_base + bytes([payload_token])
            _step = self._send_step(
                step_name=f"define-ip-command[{slot:02d}] {command_name}",
                family=0x0E,
                payload=payload,
                ack_opcode=0x0103,
            )
            if not _step.ok:
                return None

        _step = self._send_step(
            step_name="post-map-commit",
            family=0x41,
            payload=bytes([device_id, 0x04]),
            ack_opcode=0x0103,
        )
        if not _step.ok:
            return None

        # Phase 10: the wifi-create "sync stage" mid-flow write is an
        # empty/disabled family-0x46 inputs page. Route through the
        # canonical builder so every family-0x46 send in the
        # integration originates from :func:`build_inputs_write`.
        _step = self._send_step(
            step_name="sync-stage-7746",
            family=0x46,
            payload=build_inputs_write(
                hub_version=self.hub_version,
                device_id=device_id,
                source_id_byte=0,
            ),
            ack_opcode=0x0103,
        )
        if not _step.ok:
            return None

        payload_7b08 = self._build_wifi_device_payload(
            device_name=device_name,
            ip_address=ip_address,
            state_byte=0x01,
            device_id=device_id,
            ip_device=True,
            brand_name=brand_name,
        )
        _step = self._send_step(
            step_name="finalize-device-7b08",
            family=0x08,
            payload=payload_7b08,
            ack_opcode=0x0103,
        )
        if not _step.ok:
            return None

        self._settle_order("devices", [device_id])

        # App-parity save tail: skipped when the deploy pipeline owns the
        # batch -- see the note in :meth:`_run_wifi_create_x1_roku`. This
        # path also runs on the X2: the create gets the order-only sync and
        # the new device's per-item sync there, the full sync elsewhere.
        if profile.get("send_remote_sync", True):
            if not self.sync_remotes_after_write(created=(device_id,), origin="save-tail"):
                return None

        self._cache_created_wifi_device(
            device_id=device_id,
            device_name=device_name,
            brand_name=brand_name,
            device_class=DEVICE_CLASS_WIFI_IP,
            device_class_code=0x1C,
            commands=list(commands or [])[: len(_ROKU_APP_SLOTS)],
        )

        if not self._apply_virtual_ip_wifi_power_configuration(
            device_id=device_id,
            device_name=device_name,
            ip_address=ip_address,
            brand_name=brand_name,
            power_on_command_id=power_on_command_id,
            power_off_command_id=power_off_command_id,
        ):
            return None

        if not self._apply_wifi_input_configuration(
            device_id=device_id,
            device_name=device_name,
            ip_address=ip_address,
            brand_name=brand_name,
            commands=list(commands or []),
            input_command_ids=input_command_ids,
        ):
            return None

        # X1S/X2 firmware only marks the device as "configured" once the
        # identity-publish finalize lands, regardless of whether any
        # input slots were configured. Always run it after power and
        # input writes so it observes their final state.
        if not self._send_virtual_ip_wifi_publish_finalize(
            device_id=device_id,
            device_name=device_name,
            brand_name=brand_name,
        ):
            return None

        self._log.info("[WIFI] replayed virtual IP Wifi Device create sequence for dev=0x%02X", device_id)
        return {"device_id": device_id, "status": "success"}

    def _build_launch_action_path(
        self,
        *,
        device_id: int,
        command_index: int,
        press_type: str = "short",
    ) -> str:
        hub_action_id = self._stable_hub_action_id()
        normalized_press_type = "long" if str(press_type).lower() == "long" else "short"
        return f"launch/{hub_action_id}/{device_id}/{command_index}/{normalized_press_type}"

    def _build_virtual_ip_http_request(self, host: str, port: int, path: str) -> bytes:
        # Specialization of the canonical wifi_ip HTTP-text writer for
        # the "launch app" command pattern this flow uses (POST,
        # x-www-form-urlencoded Content-Type, no body). Both this site
        # and the backup encoder route through render_wifi_ip_http_text
        # so the bytes the hub stores after wifi-create are guaranteed
        # to be the same bytes the backup decoder round-trips.
        return render_wifi_ip_http_text(
            host=host,
            port=int(port) & 0xFFFF,
            method="POST",
            path=f"/{path.lstrip('/')}",
            header="",
            content_type="application/x-www-form-urlencoded",
            body="",
        )

    def _stable_hub_action_id(self) -> str:
        """Return a stable hub identifier for WiFi command actions: the hub's MAC.

        The banner the hub sends on connect carries its own MAC and is the
        ground truth; the mDNS TXT record is the same value when the
        consumer registered the hub from an advertisement. A consumer that
        registered by host alone has no TXT record, and before this read
        the banner every such hub fell back to the proxy id, which two
        hubs on one host share (bench_220, 2026-09-11). The proxy id is
        the last resort only.
        """

        banner_mac = ""
        getter = getattr(self, "get_banner_info", None)
        if callable(getter):
            try:
                banner_mac = str((getter() or {}).get("mac") or "").strip()
            except Exception:  # noqa: BLE001
                banner_mac = ""
        for raw_mac in (banner_mac, str(self.mdns_txt.get("MAC") or self.mdns_txt.get("mac") or "").strip()):
            if raw_mac:
                normalized_mac = re.sub(r"[^0-9A-Fa-f]", "", raw_mac).lower()
                if normalized_mac:
                    return normalized_mac

        return str(self.proxy_id).strip()


__all__ = ["WifiDeviceMixin"]
