"""Common protocol constants shared by the Sofabaton proxy helpers."""

from __future__ import annotations

from typing import Any, Dict, Mapping

# Frame markers used by the hub protocol
SYNC0, SYNC1 = 0xA5, 0x5A

# Frame invariant: opcode_hi == payload_length
# ---------------------------------------------
# The byte at offset [2] (which is also the high byte of the 16-bit BE opcode)
# equals the number of payload bytes between the opcode and the checksum.
# Total frame length is therefore always `5 + (opcode >> 8)`.
#
# Companion-client framing relies on this directly instead of
# sync-scanning. Every opcode in this file obeys the invariant; if you
# add a new opcode constant whose high byte does not match the payload size in
# the comment, suspect the comment first.
#
# Example: OP_REQ_BUTTONS = 0x023C carries a 2-byte payload [act_lo, 0xFF];
# the frame is 7 bytes total: A5 5A 02 3C XX XX SUM.


class ButtonName:
    """Enumeration of known Sofabaton button codes."""

    # X2-only / extended keys (below 0xAE)
    C = 0x97
    B = 0x98
    A = 0x99
    EXIT = 0x9A
    DVR = 0x9B
    PLAY = 0x9C
    GUIDE = 0x9D

    # X2-only on-screen numeric keypad (E, 0, -, then 9 down to 1). The
    # remote shows it behind a soft button; the app binds every key like a
    # hard button and the hub stores them as ordinary keymap rows (bench
    # capture of a bound device, 2026-09-23).
    NUM_ENTER = 0x9E
    NUM_0 = 0x9F
    NUM_DASH = 0xA0
    NUM_9 = 0xA1
    NUM_8 = 0xA2
    NUM_7 = 0xA3
    NUM_6 = 0xA4
    NUM_5 = 0xA5
    NUM_4 = 0xA6
    NUM_3 = 0xA7
    NUM_2 = 0xA8
    NUM_1 = 0xA9

    # Shared X1/X1S/X2 keys (existing)
    UP = 0xAE
    DOWN = 0xB2
    LEFT = 0xAF
    RIGHT = 0xB1
    OK = 0xB0
    HOME = 0xB4
    BACK = 0xB3
    MENU = 0xB5
    VOL_UP = 0xB6
    VOL_DOWN = 0xB9
    MUTE = 0xB8
    CH_UP = 0xB7
    CH_DOWN = 0xBA
    REW = 0xBB
    PAUSE = 0xBC
    FWD = 0xBD
    RED = 0xBE
    GREEN = 0xBF
    YELLOW = 0xC0
    BLUE = 0xC1
    POWER_ON = 0xC6
    POWER_OFF = 0xC7


BUTTONNAME_BY_CODE = {
    v: k
    for k, v in ButtonName.__dict__.items()
    if isinstance(v, int) and k.isupper() and not k.startswith("_")
}

#: The X2 numeric keypad, in keypad order (1-9, 0, -, E).
X2_NUMPAD_BUTTON_CODES = (
    ButtonName.NUM_1,
    ButtonName.NUM_2,
    ButtonName.NUM_3,
    ButtonName.NUM_4,
    ButtonName.NUM_5,
    ButtonName.NUM_6,
    ButtonName.NUM_7,
    ButtonName.NUM_8,
    ButtonName.NUM_9,
    ButtonName.NUM_0,
    ButtonName.NUM_DASH,
    ButtonName.NUM_ENTER,
)


# A→H requests (from client to hub)
OP_REQ_BANNER = 0x0001  # yields family-0x02 banner reply with model/batch/hub-fw
OP_REQ_DEVICES = 0x000A  # yields CATALOG_ROW_DEVICE rows (0xD50B)
OP_REQ_ACTIVITIES = 0x003A  # yields CATALOG_ROW_ACTIVITY rows (0xD53B)
OP_REQ_BUTTONS = 0x023C  # payload: [act_lo, 0xFF]
OP_REQ_COMMANDS = 0x025C  # payload: [dev_lo, cmd] (1-byte) or [dev_lo, 0xFF] for full list
OP_REQ_BLOB = 0x020C  # payload: [dev_lo, item_lo] or [dev_lo, 0xFF] for full blob/object dump
OP_REQ_ACTIVATE = 0x023F  # payload: [id_lo, key_code] (activity or device ID)
OP_REQ_ACTIVITY_MAP = 0x016C  # payload: [act_lo] request activity favorites mapping (X1)
OP_DELETE_DEVICE = 0x0109  # payload: [dev_lo] delete an existing device (observed X1)
OP_SET_HUB_NAME = 0x0030  # payload: GB2312-encoded hub name bytes
FAMILY_HUB_NAME_REPLY = 0x31  # H→A variable-length hub-name reply family
# X2: asks for the hub-name reply (family 0x31) without renaming. That reply
# starts with two bytes the vendor app reads as IR port 1 and 2 cable
# plugged, but they flip between 00 00 and 01 01 on their own with both
# cables plugged (bench 2026-10-28): not used.
OP_REQ_HUB_NAME = 0x0032
# X2 hub's own MQTT broker link (not benched yet, see the Wifi webhook
# transport plan, gates B5/B11). Setup payload: [len BE16] + broker IPv4 +
# port BE16 + hub MAC + username and password, each a char count and
# UTF-16BE text. The hub answers family 0x74 [1 connected | 0 failed].
FAMILY_HUB_MQTT_SETUP = 0x73
FAMILY_HUB_MQTT_STATUS = 0x74  # A→H empty: is the hub connected to a broker?
OP_HUB_MQTT_STATUS_QUERY = 0x0074
# X2 Matter link (bench 2026-11-01, firmware 9, read-only). The hub keeps a
# Matter device of its own at MATTER_DEVICE_ID; 0x0072 (empty) answers with
# its device row once the hub is linked to a Matter controller, ack 7 while
# it is not. Family 0x81 (empty request) answers with the pairing data: a
# length byte, the QR text, CR, the manual pairing code. That reply is a
# credential: wire dumps mask it (redact_wire_hex) and nothing stores it.
OP_REQ_MATTER_DEVICE = 0x0072
# The linked reply to 0x0072: one paged row in the X2 device-row layout
# (OP_CATALOG_ROW_DEVICE), MATTER_DEVICE_ID with class 0x1F (live X2
# 2026-11-06). REQ_DEVICES never lists this device, linked or not.
OP_MATTER_DEVICE_ROW = 0xD572
FAMILY_MATTER_DEVICE = 0x72
FAMILY_MATTER_PAIRING = 0x81
OP_FIND_REMOTE = 0x0023  # payload: empty; triggers the remote buzzer (X1/X1S)
OP_ERASE_CONFIGURATION = 0x001D  # payload: empty; wipes all devices/activities/macros/favorites/inputs.
# Identical across X1, X1S, X2. The hub commonly disconnects after the ack; clients
# must reconnect and re-fetch the catalogs from scratch. See docs/protocol/erase.md.
OP_FIND_REMOTE_X2 = 0x0323  # payload: [0x00, 0x00, 0x08] observed on X2 hubs
OP_REMOTE_SYNC = 0x0064  # payload: empty; force remote<->hub sync on X1/X1S
OP_X2_REMOTE_LIST = 0x012E  # payload: [0x00]; request connected remotes on X2
OP_REQ_REMOTE_STATUS = OP_X2_REMOTE_LIST  # X2: remote status rows; replies family 0x2F
OP_X2_REMOTE_LIST_ROW = 0x332F  # payload includes 3-byte remote id and remote metadata
# Historical constant from early captures. Bench 2026-08-27 (live X2):
# this form is ACKed with STATUS_ACK 0x00 but starts NO sync -- an
# accepted no-op. Kept for capture decoding only; senders must use
# OP_X2_REMOTE_SYNC_ALL.
OP_X2_REMOTE_SYNC = 0x0464  # payload: [remote_id:3][0x01]; accepted no-op (see above)
# The no-op target above was read from row bytes p[1:4], which start with the
# row COUNT. With the device's own bit (remote 1 = 00 00 08, layout in
# remote_sync_frames) the per-remote form starts a full sync of that remote
# (bench_333 C1, 2026-10-24). [00 00 FF][00] is the order-only sync (C3).
# Senders keep OP_X2_REMOTE_SYNC_ALL unless order_sync_form says otherwise.
# The working X2 sync trigger (bench-validated live 2026-08-27): payload
# FF FF FF = all paired remotes. Instant STATUS_ACK 0x00 means queued,
# not completed; the hub SERIALIZES triggers (a second one runs after
# the current pass ends; ~5 min full sync observed) and emits no
# TCP-visible completion or busy signal.
OP_X2_REMOTE_SYNC_ALL = 0x0364  # payload: [0xFF, 0xFF, 0xFF]; sync all remotes
OP_CREATE_DEVICE_HEAD = 0x07D5  # payload includes UTF-16LE device name
OP_DEFINE_IP_CMD = 0x0ED3  # payload includes HTTP method/URL/headers
OP_DEFINE_IP_CMD_EXISTING = 0x0EAE  # payload defines IP command for an existing device
OP_PREPARE_SAVE = 0x4102  # payload triggers save transaction start
OP_FINALIZE_DEVICE = 0x4677
OP_DEVICE_SAVE_HEAD = 0x8D5D  # hub assigns device id
OP_SAVE_COMMIT = 0x6501
# ACK family — dispatch by opcode-lo only
# ----------------------------------------
# ACK dispatch reads
# opcode-lo and ignores opcode-hi entirely when classifying ACKs.
# Because of the opcode-hi == payload-length invariant, `0x0103`, `0x0203`,
# `0x0303`, etc. are all the **same** "status ack" family with progressively
# larger payloads — only the payload-0 byte is the verdict.
#
# Success/failure rule (binary):
#   payload[0] == 0x00  →  success
#   payload[0] != 0x00  →  failure
#
# Other ACK / event opcode-lo families observed in the dispatcher:
#   0x15  batch-resume cursor: `cursor = BE(payload[1..4]) - 1`, re-emit
#   0x3E  bare progression ack (no status byte; just "advance")
#   0x42  device power-state / idle-behavior reply family (status byte at payload offset 1)
#   0x45  one-shot status return (status byte at payload offset 1)
#   0x57  one-shot status return (status byte at payload offset 2)
#   0x60  ACK_READY family — posts "activity_update" event globally
#   0x67  session-close push from hub (before a firmware update, and on the
#         back-button hold that starts Bluetooth setup)
#
# `ACK_SUCCESS = 0x0301` is NOT a status frame: its low byte is 0x01, so it is
# its own family-0x01 save ack (3-byte payload; handled by SaveCommitHandler).
# Only opcodes with low byte 0x03 (`OP_STATUS_ACK = 0x0103` and friends) are
# the status/ack family.
ACK_SUCCESS = 0x0301
OP_STATUS_ACK = 0x0103  # H→A generic status/ack frame; payload[0] carries the status byte
# Status-ack family identifier (low byte). Use `opcode & 0xFF == FAMILY_STATUS_ACK`.
FAMILY_STATUS_ACK = 0x03

# IP command synchronization (existing devices)
OP_REQ_IPCMD_SYNC = 0x0C02
OP_IPCMD_ROW_A = 0x0DD3
OP_IPCMD_ROW_B = 0x0DAC
OP_IPCMD_ROW_C = 0x0D9B
OP_IPCMD_ROW_D = 0x0DAE

# H→A responses (from hub to app/client)
OP_ACK_READY = 0x0160
# H→A session-close push (family 0x67; the X2 sends it bare as 0x0067). The
# hub ends the client session with it before a firmware update, when it then
# stays away for a few minutes, and when its back button starts Bluetooth
# setup, when it dials straight back in. Receivers drop the session and stop
# soliciting the hub for a while, but accept the hub's own reconnect.
OP_OTA_UPDATE = 0x0167
OP_KEYMAP_ROW_TAIL = 0x0C3D  # H→A: page 2 of a 14-row keymap, the last nine bytes of its last row

OP_CATALOG_ROW_DEVICE = 0xD50B  # Row from list of devices
OP_CATALOG_ROW_ACTIVITY = 0xD53B  # Row from list of activities
OP_DEVBTN_HEADER = 0xD95D  # H→A: REQ_COMMANDS header page on X1S/X2
OP_DEVBTN_PAGE = 0xD55D  # H→A: REQ_COMMANDS body page on X1S/X2
OP_DEVBTN_SINGLE = 0x4D5D  # H→A: single-command metadata page (response to targeted REQ_COMMANDS)
OP_DEVBTN_TAIL = 0x495D  # H→A: REQ_COMMANDS final page variant on X1S/X2
OP_KEYMAP_EXTRA = 0x303D  # H→A: small follow-up page sometimes present (REQ_BUTTONS family)
OP_DEVBTN_MORE = 0x8F5D  # H→A: REQ_COMMANDS final page variant on X1S/X2
OP_DEVBTN_PAGE_ALT1 = 0xF75D  # H→A: REQ_COMMANDS header page on X1
OP_DEVBTN_PAGE_ALT2 = 0xA35D  # H→A: REQ_COMMANDS final page variant on X1
OP_DEVBTN_PAGE_ALT3 = 0x2F5D  # H→A: REQ_COMMANDS page variant on X1
OP_DEVBTN_PAGE_ALT4 = 0xF35D  # H→A: REQ_COMMANDS body page on X1
OP_DEVBTN_PAGE_ALT5 = 0x7B5D  # H→A: REQ_COMMANDS final/page variant on X1
OP_DEVBTN_PAGE_ALT6 = 0xCB5D  # H→A: REQ_COMMANDS final page variant on X1
OP_DEVBTN_PAGE_ALT7 = 0x535D  # H→A: REQ_COMMANDS final page variant on X1

# X1 hub responses
OP_X1_DEVICE = 0x7B0B  # Row from list of devices (X1 firmware)
OP_X1_ACTIVITY = 0x7B3B  # Row from list of activities (X1 firmware)

OP_KEYMAP_TBL_A = 0xF13D
OP_KEYMAP_TBL_B = 0xFA3D
OP_KEYMAP_TBL_C = 0x3D3D  # Returned when Hue buttons requested
OP_KEYMAP_TBL_D = 0x1E3D  # Observed keymap table variant
OP_KEYMAP_TBL_F = 0x783D  # Observed keymap table variant
OP_KEYMAP_TBL_E = 0xBB3D  # Observed keymap table variant
OP_KEYMAP_TBL_G = 0xCD3D  # Observed keymap table variant
OP_KEYMAP_CONT = 0x543D  # Observed continuation page after MARKER
OP_KEYMAP_FINAL_X1S = 0x233D  # H→A: short final REQ_BUTTONS page on X1S/X2
OP_KEYMAP_PAGE_X2_C03D = 0xC03D  # H→A: REQ_BUTTONS continuation/data page on X2
OP_KEYMAP_PAGE_X1_663D = 0x663D  # H→A: REQ_BUTTONS page variant on X1
OP_KEYMAP_OVERLAY_X1 = 0x733D  # H→A: single-page REQ_BUTTONS overlay burst on X1
OP_KEYMAP_PAGE_X1_AE3D = 0xAE3D  # H→A: REQ_BUTTONS page variant on X1
OP_KEYMAP_PAGE_X1_E43D = 0xE43D  # H→A: REQ_BUTTONS page variant on X1

# UDP CALL_ME (same frame used both directions over UDP)
OP_CALL_ME = 0x0CC3

# X1 activity mapping pages (favorites)
OP_ACTIVITY_MAP_PAGE = 0x7B6D

# noise we're not using (kept for reference)
OP_REQ_VERSION = 0x0058  # yields WIFI_FW (0x0359) then INFO_BANNER (0x112F)
OP_REQ_IDLE_BEHAVIOR = 0x0140  # payload: [dev_lo]; query device idle/power behavior
OP_REQ_ACTIVITY_INPUTS = 0x0148  # payload: [0x01] request activity input candidates
OP_SET_IDLE_BEHAVIOR = 0x0241  # payload: [dev_lo, mode]; update device idle/power behavior
OP_IDLE_BEHAVIOR = 0x0242  # H→A payload: [dev_lo, mode] current device idle/power behavior

# Idle-behavior ``mode`` byte values (the 0x0242 reply / 0x0241 write).
# This single byte encodes the whole "Power On/Off Setup" + "Idle Behavior"
# story from the app: when automatic power control is disabled the app skips
# the idle screen entirely and the hub reports ``DISABLED``. Confirmed by
# wire capture against an X1 hub.
IDLE_BEHAVIOR_AUTO_OFF = 1  # power on; turn off when not in use (app default)
IDLE_BEHAVIOR_ALWAYS_ON = 2  # power on; always keep on
IDLE_BEHAVIOR_STAY_ON = 3  # power on; stay on when switching activities
IDLE_BEHAVIOR_DISABLED = 4  # automatic power control disabled (Power On/Off = OFF)
OP_ACTIVITY_DEVICE_CONFIRM = 0x024F  # payload: [dev_lo, include_flag]
OP_REQ_MACRO_LABELS = 0x024D  # payload: [act_lo, 0xFF]
OP_REQ_MACROS = OP_REQ_MACRO_LABELS  # backward-compat alias
OP_MACROS_A1 = 0x6E13
OP_MACROS_B1 = 0x5A13
OP_MACROS_A2 = 0x8213
OP_MACROS_B2 = 0x6413
OP_ACTIVITY_INPUTS_PAGE_A = 0xFA47  # H→A activity-input candidates page (X1S/X2)
OP_ACTIVITY_INPUTS_PAGE_B = 0xC947  # H→A final activity-input candidates page (X1S/X2)
OP_ACTIVITY_ASSIGN_FINALIZE = 0xD538  # A→H post-macro activity assignment save (X1S/X2)
OP_ACTIVITY_ASSIGN_COMMIT = 0x0265  # A→H post-save commit marker (observed on X2)
# Payload [entity_id][0x01]: the X2 per-entity remote sync (a 1/1 sync of
# that device or activity), the X2 form of 0x0165 [entity_id]; both work on
# the X2 (remote_sync_frames.entity_sync_frame; bench_333 C4, 2026-10-24).
OP_ACTIVITY_CONFIRM = 0x7B38  # A→H activity confirmation row write (observed X1)
OP_ACTIVITY_CREATE_ACK = 0x0137  # H→A assigned activity id after family-0x37 create write (X1)
OP_ACTIVITY_MAP_PAGE_X1S = 0xD56D  # H→A activity mapping page variant (X1S/X2)
OP_BANNER = 0x1D02  # representative family-0x02 banner reply with hub ident/name/batch/fw
OP_WIFI_FW = 0x0359  # WiFi firmware ver (Vx.y.z)
OP_INFO_BANNER = 0x112F  # vendor tag, batch date, remote fw byte, etc.

# IR learn mode (the hub's on-board IR receiver). Both commands are
# zero-payload and the hub ACKs each with STATUS_ACK 0x00 (wire capture
# X1S 2026-08-31, which also shows the app's teardown-then-arm ordering:
# EXIT for the previous learn session immediately followed by ENTER for
# the new one). Once armed the hub waits until a button press is
# captured, then streams the learned code back as paged family-0x06
# frames (FAMILY_IR_LEARN_DATA).
#
# Live semantics (two-hub bench, 2026-09-01): the hub NEVER signals
# leaving learn mode. It exits silently after ~60 s, and on ANY wire
# traffic in either direction regardless of origin (the captured payload
# itself counts; HTTP/MQTT traffic does not). It can also end up
# believing it is armed while the receiver is not actually listening --
# in that state a bare ENTER is accepted but inert, so arming must
# always send EXIT first (the app does the same). The H→A expiry/failure
# pushes suggested by protocol research (0x0005 expired, 0x0068 failed)
# were never observed live.
OP_IR_LEARN_ENTER = 0x0004  # A→H: arm IR learn mode (len 0); always preceded by EXIT
OP_IR_LEARN_EXIT = 0x0005  # A→H: exit/cancel IR learn mode (len 0)
OP_IR_LEARN_FAILED = 0x0068  # H→A: learn-failure push per research; not observed live

# RF learning is one two-byte command: payload [enter_flag, band] where
# enter_flag 0x01 arms and 0x00 exits, band 0x00 = 433 MHz, 0x01 = 315 MHz
# (RF_LEARN_BAND_BY_MHZ). A capture streams back as paged family-0x06
# frames like an IR one. Bench-validated at 433 MHz on the X1S and X2
# (2026-10-29): every toggle is acked 0x0103 [00]. The learner also
# handles OP_LEARN_EXPIRED (the hub closed its own window; it arms again)
# and OP_IR_LEARN_FAILED, but no bench window, up to 75 s, saw either.
OP_RF_LEARN = 0x0270  # A→H payload: [enter_flag, band]
# H→A: the hub's RF learn window closed. Same value as OP_IR_LEARN_EXIT in
# the other direction, so it has no OPNAMES entry of its own.
OP_LEARN_EXPIRED = 0x0005


# Backward-compatible aliases retained for older call sites and docs.
OP_PING2 = OP_REQ_IDLE_BEHAVIOR
OP_PING2_ACK = OP_IDLE_BEHAVIOR

OPNAMES: Dict[int, str] = {
    OP_CALL_ME: "CALL_ME",
    OP_REQ_BANNER: "REQ_BANNER",
    OP_REQ_ACTIVITIES: "REQ_ACTIVITIES",
    OP_REQ_DEVICES: "REQ_DEVICES",
    OP_REQ_BUTTONS: "REQ_BUTTONS",
    OP_REQ_COMMANDS: "REQ_COMMANDS",
    OP_REQ_BLOB: "REQ_BLOB",
    OP_REQ_ACTIVATE: "REQ_ACTIVATE",
    OP_REQ_ACTIVITY_MAP: "REQ_ACTIVITY_MAP",
    OP_DELETE_DEVICE: "DELETE_DEVICE",
    OP_SET_HUB_NAME: "SET_HUB_NAME",
    OP_REQ_HUB_NAME: "REQ_HUB_NAME",
    OP_FIND_REMOTE: "FIND_REMOTE",
    OP_HUB_MQTT_STATUS_QUERY: "HUB_MQTT_STATUS_QUERY",
    OP_REQ_MATTER_DEVICE: "REQ_MATTER_DEVICE",
    OP_MATTER_DEVICE_ROW: "MATTER_DEVICE_ROW",
    OP_ERASE_CONFIGURATION: "ERASE_CONFIGURATION",
    OP_FIND_REMOTE_X2: "FIND_REMOTE_X2",
    OP_REMOTE_SYNC: "REMOTE_SYNC",
    OP_X2_REMOTE_LIST: "X2_REMOTE_LIST",
    OP_X2_REMOTE_LIST_ROW: "X2_REMOTE_LIST_ROW",
    OP_X2_REMOTE_SYNC: "X2_REMOTE_SYNC",
    OP_X2_REMOTE_SYNC_ALL: "X2_REMOTE_SYNC_ALL",
    OP_CREATE_DEVICE_HEAD: "CREATE_DEVICE_HEAD",
    OP_DEFINE_IP_CMD: "DEFINE_IP_CMD",
    OP_DEFINE_IP_CMD_EXISTING: "DEFINE_IP_CMD_EXISTING",
    OP_PREPARE_SAVE: "PREPARE_SAVE",
    OP_FINALIZE_DEVICE: "FINALIZE_DEVICE",
    OP_DEVICE_SAVE_HEAD: "DEVICE_SAVE_HEAD",
    OP_SAVE_COMMIT: "SAVE_COMMIT",
    OP_REQ_IPCMD_SYNC: "REQ_IPCMD_SYNC",
    OP_IPCMD_ROW_A: "IPCMD_ROW_A",
    OP_IPCMD_ROW_B: "IPCMD_ROW_B",
    OP_IPCMD_ROW_C: "IPCMD_ROW_C",
    OP_IPCMD_ROW_D: "IPCMD_ROW_D",
    ACK_SUCCESS: "ACK_SUCCESS",
    OP_STATUS_ACK: "STATUS_ACK",
    OP_ACTIVITY_CREATE_ACK: "ACTIVITY_CREATE_ACK",
    OP_ACK_READY: "ACK_READY",
    OP_OTA_UPDATE: "OTA_UPDATE",
    OP_KEYMAP_ROW_TAIL: "REQ_BUTTONS_ROW_TAIL",
    OP_CATALOG_ROW_DEVICE: "CATALOG_ROW_DEVICE",
    OP_CATALOG_ROW_ACTIVITY: "CATALOG_ROW_ACTIVITY",
    OP_KEYMAP_TBL_A: "REQ_BUTTONS_PAGE_A",
    OP_KEYMAP_TBL_B: "REQ_BUTTONS_HEADER_OR_PAGE",
    OP_KEYMAP_TBL_C: "REQ_BUTTONS_PAGE_C",
    OP_KEYMAP_TBL_D: "REQ_BUTTONS_PAGE_D",
    OP_KEYMAP_TBL_F: "REQ_BUTTONS_PAGE_F",
    OP_KEYMAP_TBL_E: "REQ_BUTTONS_PAGE_E",
    OP_KEYMAP_TBL_G: "REQ_BUTTONS_PAGE_G",
    OP_KEYMAP_CONT: "REQ_BUTTONS_PAGE_X1S_X2",
    OP_KEYMAP_FINAL_X1S: "REQ_BUTTONS_FINAL_X1S_X2_233D",
    OP_KEYMAP_PAGE_X2_C03D: "REQ_BUTTONS_PAGE_X1S_X2_C03D",
    OP_KEYMAP_PAGE_X1_663D: "REQ_BUTTONS_PAGE_X1_663D",
    OP_KEYMAP_OVERLAY_X1: "REQ_BUTTONS_OVERLAY_X1",
    OP_KEYMAP_PAGE_X1_AE3D: "REQ_BUTTONS_PAGE_X1_AE3D",
    OP_KEYMAP_PAGE_X1_E43D: "REQ_BUTTONS_PAGE_X1_E43D",
    OP_ACTIVITY_MAP_PAGE: "ACTIVITY_MAP_PAGE",
    OP_DEVBTN_HEADER: "REQ_COMMANDS_HEADER_X1S_X2",
    OP_DEVBTN_PAGE: "REQ_COMMANDS_PAGE_X1S_X2",
    OP_DEVBTN_SINGLE: "REQ_COMMANDS_SINGLE",
    OP_DEVBTN_TAIL: "REQ_COMMANDS_FINAL_X1S_X2_495D",
    OP_KEYMAP_EXTRA: "REQ_BUTTONS_PAGE_EXTRA",
    OP_DEVBTN_MORE: "REQ_COMMANDS_FINAL_X1S_X2_8F5D",
    OP_DEVBTN_PAGE_ALT1: "REQ_COMMANDS_HEADER_X1",
    OP_DEVBTN_PAGE_ALT2: "REQ_COMMANDS_FINAL_X1_A35D",
    OP_DEVBTN_PAGE_ALT3: "REQ_COMMANDS_PAGE_X1_2F5D",
    OP_DEVBTN_PAGE_ALT4: "REQ_COMMANDS_PAGE_X1",
    OP_DEVBTN_PAGE_ALT5: "REQ_COMMANDS_PAGE_OR_FINAL_X1_7B5D",
    OP_DEVBTN_PAGE_ALT6: "REQ_COMMANDS_FINAL_X1_CB5D",
    OP_DEVBTN_PAGE_ALT7: "REQ_COMMANDS_FINAL_X1_535D",
    OP_X1_DEVICE: "X1_DEVICE",
    OP_X1_ACTIVITY: "X1_ACTIVITY",
    # The rest are unused but kept for completeness
    OP_BANNER: "BANNER",
    OP_WIFI_FW: "WIFI_FW",
    OP_INFO_BANNER: "INFO_BANNER",
    OP_MACROS_A1: "MACROS_A1",
    OP_MACROS_B1: "MACROS_B1",
    OP_MACROS_A2: "MACROS_A2",
    OP_MACROS_B2: "MACROS_B2",
    OP_ACTIVITY_DEVICE_CONFIRM: "ACTIVITY_DEVICE_CONFIRM",
    OP_REQ_ACTIVITY_INPUTS: "REQ_ACTIVITY_INPUTS",
    OP_IDLE_BEHAVIOR: "IDLE_BEHAVIOR",
    OP_REQ_MACRO_LABELS: "REQ_MACRO_LABELS",
    OP_ACTIVITY_INPUTS_PAGE_A: "ACTIVITY_INPUTS_PAGE_A",
    OP_ACTIVITY_INPUTS_PAGE_B: "ACTIVITY_INPUTS_PAGE_B",
    OP_ACTIVITY_ASSIGN_FINALIZE: "ACTIVITY_ASSIGN_FINALIZE",
    OP_ACTIVITY_ASSIGN_COMMIT: "ACTIVITY_ASSIGN_COMMIT",
    OP_ACTIVITY_CONFIRM: "ACTIVITY_CONFIRM",
    OP_ACTIVITY_MAP_PAGE_X1S: "ACTIVITY_MAP_PAGE_X1S",
    OP_REQ_VERSION: "REQ_VERSION",
    OP_REQ_IDLE_BEHAVIOR: "REQ_IDLE_BEHAVIOR",
    OP_SET_IDLE_BEHAVIOR: "SET_IDLE_BEHAVIOR",
    OP_IR_LEARN_ENTER: "IR_LEARN_ENTER",
    OP_IR_LEARN_EXIT: "IR_LEARN_EXIT",
    OP_IR_LEARN_FAILED: "IR_LEARN_FAILED",
    OP_RF_LEARN: "RF_LEARN",
}


def opcode_hi(opcode: int) -> int:
    """Return the high byte of an opcode."""

    return (opcode >> 8) & 0xFF


def opcode_lo(opcode: int) -> int:
    """Return the low byte of an opcode."""

    return opcode & 0xFF


def opcode_family(opcode: int) -> int:
    """Return the low-byte "family" for list/table opcodes."""

    return opcode_lo(opcode)


# Known opcode families (low byte) grouped by semantic row/page type
# (FAMILY_STATUS_ACK, the generic status / ack family 0x03, is defined above.)
FAMILY_DEV_ROW = 0x0B  # device catalog rows (OP_CATALOG_ROW_DEVICE, OP_X1_DEVICE)
FAMILY_ACT_ROW = 0x3B  # activity catalog rows (OP_CATALOG_ROW_ACTIVITY, OP_X1_ACTIVITY)
FAMILY_REMOTE_STATUS = 0x2F  # remote/hub status rows; opcode high byte varies by payload length
FAMILY_MACROS = 0x13  # macro pages (OP_MACROS_A1/B1/A2/B2)
FAMILY_KEYMAP = 0x3D  # keymap / continuation / devbtn-extra pages
FAMILY_DEVBTNS = 0x5D  # device button pages (header, body, tail, variants)

# Favorites reorder / delete families (observed in app traffic)
FAMILY_FAV_DELETE = 0x10      # A→H: delete a single favorite from an activity (opcode 0x0210)
FAMILY_FAV_ORDER_REQ = 0x62   # A→H: request current favorites ordering (opcode 0x0162)
FAMILY_FAV_ORDER_RESP = 0x63  # H→A: hub returns current favorites ordering (opcode variable)

# Activity display-order write (observed in app traffic, X1S bench capture
# 2026-07-14). One frame carries the full new order as (0x00, activity_id,
# sort_position) rows inside the canonical paged-write body; the hub replies
# STATUS_ACK 0x00 and the app follows with REMOTE_SYNC. Example (3
# activities): opcode 0x1051, payload
#   01 00 01 | 01 00 01 | 00 67 01 00 66 02 00 65 03 | 3a
FAMILY_ACTIVITY_SORT = 0x51   # A→H: rewrite the stored activity display order

# Device display-order write: the device-list analog of FAMILY_ACTIVITY_SORT
# with the identical paged-write body, except each row leads with the device
# record's kind byte (record body[3]) instead of 0x00:
#   (record_kind, device_id, sort_position)
# The hub replies STATUS_ACK 0x00 and restamps each device record's sort byte
# (body[6]); the app follows with REMOTE_SYNC.
FAMILY_DEVICE_SORT = 0x11     # A→H: rewrite the stored device display order

FAMILY_KEY_SORT_REQ = 0x62
FAMILY_KEY_SORT_RESP = 0x63

# IR blob playback.
# Each frame carries a 247-byte slice of a single contiguous body buffer.
# The body buffer is laid out as:
#   body[0]     = 0x01
#   body[1..2]  = total_pages BE
#   body[3..5]  = 0x00 0x00 0x00
#   body[6..11] = 0x00 * 6
#   body[12..]  = library_data
#   body[-1]    = sum8 over the preceding bytes
# Every wire frame prepends a 3-byte page header [0x01, 0x00, page_no_lo] to
# its slice. Frame opcode_hi is the resulting payload length (full chunks are
# OP_FA0F = 250B payload).
FAMILY_PLAY_BLOB = 0x0F
PLAY_BLOB_MAX_PAYLOAD = 0xFA          # 250B — full-chunk payload size
PLAY_BLOB_PAGE_HEADER_LEN = 3         # [0x01, 0x00, page_no_lo] preface per frame
PLAY_BLOB_BODY_HEADER_LEN = 12        # body bytes preceding library_data
PLAY_BLOB_CHUNK_SIZE = PLAY_BLOB_MAX_PAYLOAD - PLAY_BLOB_PAGE_HEADER_LEN  # 247B body slice per frame

FAMILY_BLOB_ROW = 0x0D  # IP-command sync rows, input-config refresh, REQ_BLOB dump pages

# Learned-IR capture upload (H→A, paged). Streamed by the hub after an
# armed learn window (OP_IR_LEARN_ENTER) captures a button press. Each
# frame's payload is [key_index, page_no BE16, record slice...]; page 1's
# slice opens with the record header (key count, total page count BE16)
# followed by the same command-record body that family-0x0E saves carry
# (ids, codec byte, fixed-width name, then the raw learned blob:
# pulse-block length BE16, repeat-block length BE16, sign byte, 3-byte
# carrier in Hz, 4-byte BE durations). The app saves a learned code by
# echoing the reassembled record back verbatim as a family-0x0E write --
# byte-identical payloads on the wire capture.
FAMILY_IR_LEARN_DATA = 0x06

# Per-command record writes (A→H, paged). IR-DB, BT, RF and learned
# codes all share this family; the codec is selected by the body's
# ``library_type`` field. The step builders live in ``lib.device_create``
# (which also defines this constant for its own doc block).
FAMILY_COMMAND_WRITE = 0x0E

FAMILY_NAMES: Dict[int, str] = {
    FAMILY_STATUS_ACK: "STATUS_ACK",
    FAMILY_HUB_NAME_REPLY: "HUB_NAME_REPLY",
    FAMILY_DEV_ROW: "DEVICE_ROW",
    FAMILY_BLOB_ROW: "BLOB_ROW",
    FAMILY_IR_LEARN_DATA: "IR_LEARN_DATA",
    FAMILY_COMMAND_WRITE: "COMMAND_WRITE",
    FAMILY_REMOTE_STATUS: "REMOTE_STATUS",
    FAMILY_PLAY_BLOB: "PLAY_BLOB",
    FAMILY_FAV_DELETE: "FAV_DELETE",
    FAMILY_ACTIVITY_SORT: "ACTIVITY_SORT",
    FAMILY_DEVICE_SORT: "DEVICE_SORT",
    FAMILY_MACROS: "MACROS",
    FAMILY_KEYMAP: "KEYMAP",
    FAMILY_ACT_ROW: "ACTIVITY_ROW",
    FAMILY_DEVBTNS: "COMMANDS",
    FAMILY_FAV_ORDER_REQ: "FAV_ORDER_REQ",
    FAMILY_FAV_ORDER_RESP: "FAV_ORDER_RESP",
    FAMILY_HUB_MQTT_SETUP: "HUB_MQTT_SETUP",
    FAMILY_HUB_MQTT_STATUS: "HUB_MQTT_STATUS",
    FAMILY_MATTER_PAIRING: "MATTER_PAIRING",
}


DEVICE_CLASS_IR = "ir"
DEVICE_CLASS_BLUETOOTH = "bluetooth"
DEVICE_CLASS_WIFI_HUE = "wifi_hue"
DEVICE_CLASS_WIFI_ROKU = "wifi_roku"
DEVICE_CLASS_WIFI_IP = "wifi_ip"
DEVICE_CLASS_WIFI_MQTT = "wifi_mqtt"
DEVICE_CLASS_WIFI_SONOS = "wifi_sonos"
DEVICE_CLASS_RF_315 = "rf_315mhz"
DEVICE_CLASS_RF_433 = "rf_433mhz"
DEVICE_CLASS_MATTER = "matter"

DEVICE_CLASS_CODE_BLUETOOTH = 0x03
DEVICE_CLASS_CODE_WIFI_ROKU = 0x0A
DEVICE_CLASS_CODE_IR = 0x0D
DEVICE_CLASS_CODE_WIFI_HUE = 0x1A
DEVICE_CLASS_CODE_WIFI_SONOS = 0x1B
DEVICE_CLASS_CODE_WIFI_IP = 0x1C
# RF devices: the record's code-type byte names the band. Each command
# record carries its own type byte too (0x1D / 0x1E for an RF command),
# and its signal data after the record header is opaque.
DEVICE_CLASS_CODE_RF_433 = 0x1D
DEVICE_CLASS_CODE_RF_315 = 0x1E
# RF bands as the hub addresses them, keyed by MHz: the band byte of an
# OP_RF_LEARN frame, and the code type an RF command record and a one-shot
# play body carry.
RF_LEARN_BAND_BY_MHZ: Dict[int, int] = {433: 0x00, 315: 0x01}
RF_CODE_TYPE_BY_MHZ: Dict[int, int] = {
    433: DEVICE_CLASS_CODE_RF_433,
    315: DEVICE_CLASS_CODE_RF_315,
}
RF_MHZ_BY_CODE_TYPE: Dict[int, int] = {
    code: mhz for mhz, code in RF_CODE_TYPE_BY_MHZ.items()
}
# The X2's own Matter device (bench 2026-11-01): the hub creates it at
# MATTER_DEVICE_ID, past the 50 ordinary device slots, with one command per
# Matter button. It is hidden from the device list until the hub is linked.
DEVICE_CLASS_CODE_MATTER = 0x1F
MATTER_DEVICE_ID = 51
DEVICE_CLASS_CODE_WIFI_MQTT = 0x20
# Not a device class: the code type of an X2 URL command record, stored on
# an ordinary wifi_ip device (bench-validated 2026-10-24).
WIFI_URL_RECORD_CODE = 0x21

DEVICE_CLASS_BY_CODE: Dict[int, str] = {
    DEVICE_CLASS_CODE_BLUETOOTH: DEVICE_CLASS_BLUETOOTH,
    DEVICE_CLASS_CODE_WIFI_ROKU: DEVICE_CLASS_WIFI_ROKU,
    DEVICE_CLASS_CODE_IR: DEVICE_CLASS_IR,
    DEVICE_CLASS_CODE_WIFI_HUE: DEVICE_CLASS_WIFI_HUE,
    DEVICE_CLASS_CODE_WIFI_SONOS: DEVICE_CLASS_WIFI_SONOS,
    DEVICE_CLASS_CODE_WIFI_IP: DEVICE_CLASS_WIFI_IP,
    DEVICE_CLASS_CODE_RF_433: DEVICE_CLASS_RF_433,
    DEVICE_CLASS_CODE_RF_315: DEVICE_CLASS_RF_315,
    DEVICE_CLASS_CODE_WIFI_MQTT: DEVICE_CLASS_WIFI_MQTT,
    DEVICE_CLASS_CODE_MATTER: DEVICE_CLASS_MATTER,
}

DEVICE_CLASS_ALIASES: Dict[str, str] = {
    "bt": DEVICE_CLASS_BLUETOOTH,
    "bluetooth": DEVICE_CLASS_BLUETOOTH,
    "device_type_bluetooth": DEVICE_CLASS_BLUETOOTH,
    "hue": DEVICE_CLASS_WIFI_HUE,
    "ip": DEVICE_CLASS_WIFI_IP,
    "ir": DEVICE_CLASS_IR,
    "rf": DEVICE_CLASS_RF_433,
    "rf/315": DEVICE_CLASS_RF_315,
    "rf/433": DEVICE_CLASS_RF_433,
    "rf315": DEVICE_CLASS_RF_315,
    "rf315mhz": DEVICE_CLASS_RF_315,
    "rf_315": DEVICE_CLASS_RF_315,
    "rf_315mhz": DEVICE_CLASS_RF_315,
    "rf433": DEVICE_CLASS_RF_433,
    "rf433mhz": DEVICE_CLASS_RF_433,
    "rf_433": DEVICE_CLASS_RF_433,
    "rf_433mhz": DEVICE_CLASS_RF_433,
    "roku": DEVICE_CLASS_WIFI_ROKU,
    "sonos": DEVICE_CLASS_WIFI_SONOS,
    "mqtt": DEVICE_CLASS_WIFI_MQTT,
    "matter": DEVICE_CLASS_MATTER,
    "315": DEVICE_CLASS_RF_315,
    "315mhz": DEVICE_CLASS_RF_315,
    "433": DEVICE_CLASS_RF_433,
    "433mhz": DEVICE_CLASS_RF_433,
    "virtual_http": DEVICE_CLASS_WIFI_IP,
    "wifi/hue": DEVICE_CLASS_WIFI_HUE,
    "wifi/ip": DEVICE_CLASS_WIFI_IP,
    "wifi/mqtt": DEVICE_CLASS_WIFI_MQTT,
    "wifi/roku": DEVICE_CLASS_WIFI_ROKU,
    "wifi/sonos": DEVICE_CLASS_WIFI_SONOS,
    "wifi_hue": DEVICE_CLASS_WIFI_HUE,
    "wifi_ip": DEVICE_CLASS_WIFI_IP,
    "wifi_mqtt": DEVICE_CLASS_WIFI_MQTT,
    "wifi_roku": DEVICE_CLASS_WIFI_ROKU,
    "wifi_sonos": DEVICE_CLASS_WIFI_SONOS,
}

PUBLIC_DEVICE_CLASSES: tuple[str, ...] = (
    DEVICE_CLASS_IR,
    DEVICE_CLASS_BLUETOOTH,
    DEVICE_CLASS_WIFI_HUE,
    DEVICE_CLASS_WIFI_ROKU,
    DEVICE_CLASS_WIFI_IP,
    DEVICE_CLASS_WIFI_MQTT,
    DEVICE_CLASS_WIFI_SONOS,
    DEVICE_CLASS_RF_315,
    DEVICE_CLASS_RF_433,
    DEVICE_CLASS_MATTER,
)

#: Classes the hub owns: it creates and removes these devices itself, so a
#: client never creates, deletes, edits or restores one. Activities may
#: still bind their commands.
HUB_OWNED_DEVICE_CLASSES: frozenset[str] = frozenset({DEVICE_CLASS_MATTER})


def classify_device_class_code(device_class_code: Any) -> str | None:
    """Map an observed device-class code to a stable normalized string."""

    try:
        code = int(device_class_code) & 0xFF
    except (TypeError, ValueError):
        return None
    return DEVICE_CLASS_BY_CODE.get(code)


def normalize_device_class(value: Any) -> str | None:
    text = str(value or "").strip().lower()
    if not text:
        return None
    return DEVICE_CLASS_ALIASES.get(text, text)


def known_public_device_classes() -> tuple[str, ...]:
    """Return the normalized public device classes we intentionally model."""

    return PUBLIC_DEVICE_CLASSES


def is_hub_owned_device(device: Any) -> bool:
    """Whether a device row or ``device`` block belongs to the hub.

    Takes the cached catalog row, a backup's ``device`` block, or a whole
    ``device_backup`` payload; the class name wins over the class code.
    """

    if not isinstance(device, Mapping):
        return False
    nested = device.get("device")
    block = nested if isinstance(nested, Mapping) else device
    device_class = normalize_device_class(block.get("device_class"))
    if device_class is None:
        device_class = classify_device_class_code(block.get("device_class_code"))
    return device_class in HUB_OWNED_DEVICE_CLASSES


def opcode_family_name(opcode: int) -> str | None:
    """Return a human-friendly name for an opcode family, if known."""

    return FAMILY_NAMES.get(opcode_family(opcode))


__all__ = [
    "SYNC0",
    "SYNC1",
    "ButtonName",
    "BUTTONNAME_BY_CODE",
    "X2_NUMPAD_BUTTON_CODES",
    "DEVICE_CLASS_IR",
    "DEVICE_CLASS_BLUETOOTH",
    "DEVICE_CLASS_WIFI_HUE",
    "DEVICE_CLASS_WIFI_ROKU",
    "DEVICE_CLASS_WIFI_IP",
    "DEVICE_CLASS_WIFI_MQTT",
    "DEVICE_CLASS_WIFI_SONOS",
    "DEVICE_CLASS_RF_315",
    "DEVICE_CLASS_RF_433",
    "DEVICE_CLASS_MATTER",
    "DEVICE_CLASS_CODE_BLUETOOTH",
    "DEVICE_CLASS_CODE_WIFI_ROKU",
    "DEVICE_CLASS_CODE_IR",
    "DEVICE_CLASS_CODE_WIFI_HUE",
    "DEVICE_CLASS_CODE_WIFI_SONOS",
    "DEVICE_CLASS_CODE_WIFI_IP",
    "DEVICE_CLASS_CODE_RF_433",
    "DEVICE_CLASS_CODE_RF_315",
    "DEVICE_CLASS_CODE_WIFI_MQTT",
    "DEVICE_CLASS_CODE_MATTER",
    "MATTER_DEVICE_ID",
    "WIFI_URL_RECORD_CODE",
    "DEVICE_CLASS_BY_CODE",
    "DEVICE_CLASS_ALIASES",
    "PUBLIC_DEVICE_CLASSES",
    "HUB_OWNED_DEVICE_CLASSES",
    "classify_device_class_code",
    "is_hub_owned_device",
    "known_public_device_classes",
    "normalize_device_class",
    "OP_REQ_BANNER",
    "OP_REQ_DEVICES",
    "OP_REQ_ACTIVITIES",
    "OP_REQ_BUTTONS",
    "OP_REQ_COMMANDS",
    "OP_REQ_BLOB",
    "OP_REQ_ACTIVATE",
    "OP_REQ_ACTIVITY_MAP",
    "OP_DELETE_DEVICE",
    "OP_SET_HUB_NAME",
    "OP_REQ_HUB_NAME",
    "FAMILY_HUB_MQTT_SETUP",
    "FAMILY_HUB_MQTT_STATUS",
    "OP_HUB_MQTT_STATUS_QUERY",
    "OP_REQ_MATTER_DEVICE",
    "OP_MATTER_DEVICE_ROW",
    "FAMILY_MATTER_DEVICE",
    "FAMILY_MATTER_PAIRING",
    "OP_FIND_REMOTE",
    "OP_FIND_REMOTE_X2",
    "OP_REMOTE_SYNC",
    "OP_X2_REMOTE_LIST",
    "OP_REQ_REMOTE_STATUS",
    "OP_X2_REMOTE_LIST_ROW",
    "OP_X2_REMOTE_SYNC",
    "OP_X2_REMOTE_SYNC_ALL",
    "OP_CREATE_DEVICE_HEAD",
    "OP_DEFINE_IP_CMD",
    "OP_DEFINE_IP_CMD_EXISTING",
    "OP_PREPARE_SAVE",
    "OP_FINALIZE_DEVICE",
    "OP_DEVICE_SAVE_HEAD",
    "OP_SAVE_COMMIT",
    "ACK_SUCCESS",
    "OP_STATUS_ACK",
    "OP_REQ_IPCMD_SYNC",
    "OP_IPCMD_ROW_A",
    "OP_IPCMD_ROW_B",
    "OP_IPCMD_ROW_C",
    "OP_IPCMD_ROW_D",
    "OP_ACK_READY",
    "OP_OTA_UPDATE",
    "OP_KEYMAP_ROW_TAIL",
    "OP_CATALOG_ROW_DEVICE",
    "OP_CATALOG_ROW_ACTIVITY",
    "OP_DEVBTN_HEADER",
    "OP_DEVBTN_PAGE",
    "OP_DEVBTN_SINGLE",
    "OP_DEVBTN_TAIL",
    "OP_KEYMAP_EXTRA",
    "OP_DEVBTN_MORE",
    "OP_DEVBTN_PAGE_ALT1",
    "OP_DEVBTN_PAGE_ALT2",
    "OP_DEVBTN_PAGE_ALT3",
    "OP_DEVBTN_PAGE_ALT4",
    "OP_DEVBTN_PAGE_ALT5",
    "OP_DEVBTN_PAGE_ALT6",
    "OP_X1_DEVICE",
    "OP_X1_ACTIVITY",
    "OP_KEYMAP_TBL_A",
    "OP_KEYMAP_TBL_B",
    "OP_KEYMAP_TBL_C",
    "OP_KEYMAP_TBL_D",
    "OP_KEYMAP_TBL_F",
    "OP_KEYMAP_TBL_E",
    "OP_KEYMAP_TBL_G",
    "OP_KEYMAP_CONT",
    "OP_KEYMAP_FINAL_X1S",
    "OP_KEYMAP_PAGE_X2_C03D",
    "OP_KEYMAP_PAGE_X1_663D",
    "OP_KEYMAP_OVERLAY_X1",
    "OP_KEYMAP_PAGE_X1_AE3D",
    "OP_KEYMAP_PAGE_X1_E43D",
    "OP_CALL_ME",
    "OP_ACTIVITY_MAP_PAGE",
    "OP_REQ_VERSION",
    "OP_REQ_IDLE_BEHAVIOR",
    "OP_SET_IDLE_BEHAVIOR",
    "OP_IDLE_BEHAVIOR",
    "OP_PING2",
    "OP_PING2_ACK",
    "OP_ACTIVITY_DEVICE_CONFIRM",
    "OP_REQ_ACTIVITY_INPUTS",
    "OP_REQ_MACRO_LABELS",
    "OP_MACROS_A1",
    "OP_MACROS_B1",
    "OP_MACROS_A2",
    "OP_MACROS_B2",
    "OP_ACTIVITY_INPUTS_PAGE_A",
    "OP_ACTIVITY_INPUTS_PAGE_B",
    "OP_ACTIVITY_ASSIGN_FINALIZE",
    "OP_ACTIVITY_CONFIRM",
    "OP_ACTIVITY_MAP_PAGE_X1S",
    "OP_BANNER",
    "OP_WIFI_FW",
    "OP_INFO_BANNER",
    "OP_IR_LEARN_ENTER",
    "OP_IR_LEARN_EXIT",
    "OP_IR_LEARN_FAILED",
    "OP_RF_LEARN",
    "OP_LEARN_EXPIRED",
    "RF_LEARN_BAND_BY_MHZ",
    "RF_CODE_TYPE_BY_MHZ",
    "RF_MHZ_BY_CODE_TYPE",
    "OPNAMES",
    "opcode_hi",
    "opcode_lo",
    "opcode_family",
    "opcode_family_name",
    "FAMILY_NAMES",
    "FAMILY_STATUS_ACK",
    "FAMILY_HUB_NAME_REPLY",
    "FAMILY_DEV_ROW",
    "FAMILY_ACT_ROW",
    "FAMILY_REMOTE_STATUS",
    "FAMILY_MACROS",
    "FAMILY_KEYMAP",
    "FAMILY_DEVBTNS",
    "FAMILY_FAV_DELETE",
    "FAMILY_ACTIVITY_SORT",
    "FAMILY_DEVICE_SORT",
    "FAMILY_FAV_ORDER_REQ",
    "FAMILY_FAV_ORDER_RESP",
    "FAMILY_IR_LEARN_DATA",
    "FAMILY_COMMAND_WRITE",
    "FAMILY_BLOB_ROW",
    "FAMILY_KEY_SORT_REQ",
    "FAMILY_KEY_SORT_RESP",
    "FAMILY_PLAY_BLOB",
    "IDLE_BEHAVIOR_ALWAYS_ON",
    "IDLE_BEHAVIOR_AUTO_OFF",
    "IDLE_BEHAVIOR_DISABLED",
    "IDLE_BEHAVIOR_STAY_ON",
    "OP_ACTIVITY_ASSIGN_COMMIT",
    "OP_ACTIVITY_CREATE_ACK",
    "OP_DEVBTN_PAGE_ALT7",
    "OP_ERASE_CONFIGURATION",
    "OP_REQ_MACROS",
    "PLAY_BLOB_BODY_HEADER_LEN",
    "PLAY_BLOB_CHUNK_SIZE",
    "PLAY_BLOB_MAX_PAYLOAD",
    "PLAY_BLOB_PAGE_HEADER_LEN",
]
