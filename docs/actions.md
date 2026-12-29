# Actions reference (Sofabaton X1/X1S/X2)

This page documents the custom actions exposed by the integration.
Find them in Home Assistant at **Settings -> Developer Tools -> Actions**, then
filter by `sofabaton_x1s`.

> Terminology: "blob" in the action names and fields below means a **command
> payload** — the data the hub stores for a command. See
> [command_payloads.md](./command_payloads.md).

---

## ◇ Quick reference

| Action | What it does | Returns data? |
| ------ | ------------ | :-----------: |
| `sofabaton_x1s.fetch_device_commands` | Fetch command list for a device or activity into the Index sensor | No |
| `sofabaton_x1s.dump_ir_commands` | Read raw `0x020C` blob pages for one command or a full device | Yes |
| `sofabaton_x1s.fetch_blob` | Read normalized IR blob bodies suitable for replay or save | Yes |
| `sofabaton_x1s.play_ir_blob` | One-shot test-play an IR blob without saving it | No |
| `sofabaton_x1s.set_ir_learn_mode` | Arm or disarm the hub's IR learning mode | No |
| `sofabaton_x1s.ir_learn_command` | Learn one IR command from a physical remote | Yes |
| `sofabaton_x1s.persist_ir_blob` | Save a new IR command blob onto an existing IR device | Yes |
| `sofabaton_x1s.get_favorites` | Read the current ordered favorites list for an activity | Yes |
| `sofabaton_x1s.command_to_button` | Map a command, with optional long-press, to a physical button | No |
| `sofabaton_x1s.command_to_favorite` | Add a command as a quick-access favorite in an activity | No |
| `sofabaton_x1s.reorder_favorites` | Change the display order of an activity's favorites | No |
| `sofabaton_x1s.delete_favorite` | Remove a single favorite from an activity | No |
| `sofabaton_x1s.create_wifi_device` | Create a Wifi Device on the hub | No |
| `sofabaton_x1s.sync_command_config` | Deploy the saved Wifi Commands configuration to the hub | No |
| `sofabaton_x1s.device_to_activity` | Add a device to an activity | No |
| `sofabaton_x1s.delete_device` | Delete a device from the hub | No |
| `sofabaton_x1s.create_activity` | Create an empty activity and return its id | Yes |
| `sofabaton_x1s.delete_activity` | Delete an activity from the hub | No |
| `sofabaton_x1s.create_device` | Create an empty device of a chosen class and return its id | Yes |
| `sofabaton_x1s.set_wifi_command` | Write the HTTP request of one command on a Generic HTTP (`wifi_ip`) device | Yes |
| `sofabaton_x1s.set_mqtt_command` | Add or rename one command on an MQTT (`wifi_mqtt`) device | Yes |
| `sofabaton_x1s.export_snapshot` | Return the cached structural `hub_bundle` and its cache generation | Yes |
| `sofabaton_x1s.sync_from_snapshot` | Apply a targeted Activity or Device edit from baseline and edited snapshots | Yes |
| `sofabaton_x1s.backup_bundle` | Read a `hub_bundle` JSON payload covering devices and (optionally) all activities | Yes |
| `sofabaton_x1s.restore_backup` | Restore a `hub_bundle` payload onto the live hub | Yes |

> **Busy guard:** every action that talks to the hub raises an error while
> another backup, restore, sync or hub write is running for that hub (from an
> action or from the Control Panel). Wait for it to finish, then retry.

> **Refused calls:** a call refused for what it asks (an invalid field value,
> an edit a sync cannot make, a snapshot the hub has moved past) fails
> as a validation error: HTTP 400 with the reason over the REST API. A busy or
> unreachable hub, or a hub that fails during a write, is an error: HTTP 500
> with the reason.

---

## ◇ `sofabaton_x1s.fetch_device_commands`

Fetches the command list for a single device or activity and stores the result
in `sensor.<hub>_index`.

Commands are not fetched automatically on startup because that is too slow and
too noisy, so this action is the on-demand trigger.

| Parameter | Type | Required | Description |
| --------- | ---- | :------: | ----------- |
| `device` | HA Device | Yes | Select your Sofabaton hub from the dropdown. |
| `ent_id` | int (1-255) | Yes | Sofabaton entity id: device id (1-99) or activity id (101+). |

```yaml
action: sofabaton_x1s.fetch_device_commands
data:
  device: 89c3874a93f1e9ee0f49e24a2710535e
  ent_id: 5
```

After it completes, inspect `sensor.<hub>_index` attributes for the populated
command, macro, and favorites lists.

---

## ◇ `sofabaton_x1s.dump_ir_commands`

Requests the raw `0x020C [device_id, command_id]` dump flow and returns the
parsed page structure for the selected device.
Leave `command_id` empty to request the full blob snapshot for that device.
The integration compares a full snapshot with the cached command list and
retries missing or incomplete commands one at a time. Without a command list
it can retry only incomplete records seen in the snapshot. Retries stop
after two consecutive empty responses or if the integration loses control
of the hub.

This action returns data and is mainly useful for low-level troubleshooting.

| Parameter | Type | Required | Description |
| --------- | ---- | :------: | ----------- |
| `device` | HA Device | Yes | Your Sofabaton hub. |
| `device_id` | int (1-255) | Yes | Hub device id to query through `0x020C [device_id, command_id]`. |
| `command_id` | int (1-255) | No | Optional command id. Omit to request all blob records using `0xFF`. |

**Response**

| Field | Description |
| ----- | ----------- |
| `device_id` | Device id the dump was requested from. |
| `requested_command_id` | Requested command id, or `null` when the full device snapshot was requested. |
| `total_commands` | Command count reported by the snapshot header, when available. |
| `received_command_count` | Number of command records assembled from the dump pages. |
| `complete` | Whether all expected dump pages were received. For a full device snapshot with a cached command list: whether every command on that list arrived whole. |
| `commands` | List of parsed raw dump records. |
| `refetched_command_ids` | IDs recovered in full by individual retries during a full device snapshot. |
| `missing_command_ids` | IDs still missing or incomplete in a full device snapshot, including commands never retried. |

Each `commands[]` entry includes raw page details such as `command_id`,
`label`, `format_marker`, `expected_page_count`, `page_count`, `complete`,
`ir_blob_hex`, and `pages`.

```yaml
action: sofabaton_x1s.dump_ir_commands
data:
  device: 89c3874a93f1e9ee0f49e24a2710535e
  device_id: 5
response_variable: dump
```

---

## ◇ `sofabaton_x1s.fetch_blob`

Fetches normalized command blob records suitable for later use with
`play_ir_blob` or `persist_ir_blob`.

Compared with `dump_ir_commands`, this action strips the replay-tail checksum
byte, classifies descriptive blobs, and returns a cleaner payload for
automations.

This action returns data and can be used inline in scripts and automations.

| Parameter | Type | Required | Description |
| --------- | ---- | :------: | ----------- |
| `device` | HA Device | Yes | Your Sofabaton hub. |
| `device_id` | int (1-255) | Yes | Hub device id to query through `0x020C [device_id, command_id]`. |
| `command_id` | int (1-255) | No | Optional command id. Omit to request all blob records using `0xFF`. |

**Response**

| Field | Description |
| ----- | ----------- |
| `device_id` | Device id the blob fetch was requested from. |
| `requested_command_id` | Requested command id, or `null` when the full device snapshot was requested. |
| `total_commands` | Command count reported by the snapshot header, when available. |
| `received_command_count` | Number of command records returned. |
| `complete` | Whether the blob snapshot completed successfully. |
| `commands` | List of normalized command blob records. |
| `refetched_command_ids` | IDs recovered in full by individual retries during a full device snapshot, as in `dump_ir_commands`. |
| `missing_command_ids` | IDs still missing or incomplete in a full device snapshot, including commands never retried. |

Each `commands[]` entry includes:

| Field | Description |
| ----- | ----------- |
| `command_label` | Best-known label for the command. |
| `device_id` | Owning device id. |
| `command_id` | Hub command id. |
| `device_class` | Cached device class such as `ir`, `wifi_ip`, or `wifi_roku`. |
| `blob_kind` | `raw` or `descriptive`. |
| `command_blob` | Canonical blob body as a spaced hex string, without the final replay-tail checksum byte. |
| `parsed_blob` | Human-readable descriptor text when the blob is descriptive. |
| `replay_tail_checksum` | Removed trailing checksum byte from the stored blob, useful for debugging. |
| `complete` | `false` when the record arrived without all its pages, or too short to hold a blob body. Such a record has no `command_blob`, or only part of one: do not replay or save it. |

```yaml
action: sofabaton_x1s.fetch_blob
data:
  device: 89c3874a93f1e9ee0f49e24a2710535e
  device_id: 5
  command_id: 7
response_variable: blobs
```

Tip: the returned `command_blob` value is the canonical input for
`play_ir_blob` and `persist_ir_blob`.

---

## ◇ `sofabaton_x1s.play_ir_blob`

Streams one canonical IR blob body to the hub for one-shot playback.
Nothing is persisted on the hub.

Input can be either:
- a hex string containing the canonical blob body without the final replay-tail
  checksum byte
- a descriptive protocol string beginning with `P:`, such as
  `P:Sony12 R:40000 D:1 F:18 MUL:2` (supported on **X2 hubs only**)

| Parameter | Type | Required | Description |
| --------- | ---- | :------: | ----------- |
| `device` | HA Device | Yes | Your Sofabaton hub. |
| `blob` | string | Yes | Blob body as hex, or a descriptor string beginning with `P:`. Whitespace is ignored for hex input. |

```yaml
action: sofabaton_x1s.play_ir_blob
data:
  device: 89c3874a93f1e9ee0f49e24a2710535e
  blob: "00 00 00 1f 00 00 11 00 94 70 50 3a 53 6f 6e 79 31 32 20 52 3a 34 30 30 30 30 20 44 3a 31 20 46 3a 31 38 20 4d 55 4c 3a 32 00 00 00 00"
```

Or with a descriptor:

```yaml
action: sofabaton_x1s.play_ir_blob
data:
  device: 89c3874a93f1e9ee0f49e24a2710535e
  blob: "P:Sony12 R:40000 D:1 F:18 MUL:2"
```

---

## ◇ `sofabaton_x1s.set_ir_learn_mode`

Arms or disarms the hub's IR learning mode, the same mode the official app
uses when it learns a code from a source IR remote. While armed, the hub's
IR receiver waits for a button press from that remote.

For the complete learn flow (arm, wait, and get the captured payload back),
use [`ir_learn_command`](#-sofabaton_x1sir_learn_command) instead. This
action is the low-level toggle.

| Parameter | Type | Required | Description |
| --------- | ---- | :------: | ----------- |
| `device` | HA Device | Yes | Your Sofabaton hub. |
| `enabled` | boolean | Yes | `true` arms learning mode, `false` exits it. |

```yaml
action: sofabaton_x1s.set_ir_learn_mode
data:
  device: 89c3874a93f1e9ee0f49e24a2710535e
  enabled: true
```

Notes:

- Arming always sends an exit first and then the arm, mirroring the official
  app: the hub can end up believing it is in learning mode while its receiver
  is not actually listening, and in that state a bare arm command is accepted
  but does nothing.
- The hub never announces that it left learning mode. It exits silently after
  about 60 seconds, and whenever ANY traffic appears on its control
  connection, in either direction and regardless of who initiated it. The
  captured code itself counts as such traffic. HTTP and MQTT traffic does not
  end the window.
- The hub answers the toggle with a status ack; the action raises an error
  if the hub rejects it or does not answer.
- Learning mode occupies the hub's app session. Do not run it while the
  official app is connected.

---

## ◇ `sofabaton_x1s.ir_learn_command`

Learns one IR command from a source IR remote, end to end: exits any stale
learning session, arms learning mode, waits for a button press, and returns
the result. No manual mode switching is needed around this action.

The response's `state` field tells you what happened:

| `state` | Meaning |
| ------- | ------- |
| `learned` | A code was captured; `payload_hex` holds the payload. |
| `timed_out` | Nothing was received within the timeout. |
| `interrupted` | Other hub traffic ended the learning window before a code arrived (for example a button press on the paired remote); `interrupted_by` names the frame that did it. |

On `learned`, the response also carries `carrier_hz` and `duration_count`
decoded from the payload header. The payload is a canonical blob body: feed
it straight to [`play_ir_blob`](#-sofabaton_x1splay_ir_blob) to test it, or
to [`persist_ir_blob`](#-sofabaton_x1spersist_ir_blob) to save it onto an IR
device.

| Parameter | Type | Required | Description |
| --------- | ---- | :------: | ----------- |
| `device` | HA Device | Yes | Your Sofabaton hub. |
| `timeout` | int (5-120) | No | Seconds to wait for a button press. Default 60. The hub's own window closes after about 60 seconds regardless. |

```yaml
action: sofabaton_x1s.ir_learn_command
data:
  device: 89c3874a93f1e9ee0f49e24a2710535e
  timeout: 30
response_variable: learn_result
```

Example response:

```yaml
state: learned
payload_hex: "02 20 00 00 00 00 96 07 00 00 11 b4 ..."
carrier_hz: 38407
duration_count: 136
```

Notes:

- While this action waits, it holds the integration's write path so that
  nothing of its own can end the learning window. Other write actions issued
  meanwhile are delayed until it finishes.
- `interrupted` is normal behavior, not an error: any wire traffic ends the
  hub's learning window.
- Point the source remote close to the hub and press the button briefly. On
  a timeout the action disarms learning mode explicitly on its way out.

---

## ◇ `sofabaton_x1s.persist_ir_blob`

Adds a new command to an existing **IR** device by uploading a canonical blob
body and saving it on the hub.

This action is intended for learned or synthesized IR commands. It rejects
non-IR devices when the integration already knows the device class.

Input can be either:
- a hex string containing the canonical blob body without the final replay-tail
  checksum byte
- a descriptive protocol string beginning with `P:` (supported on **X2 hubs
  only**)

This action returns data and can be used inline in scripts and automations.

| Parameter | Type | Required | Description |
| --------- | ---- | :------: | ----------- |
| `device` | HA Device | Yes | Your Sofabaton hub. |
| `device_id` | int (1-255) | Yes | Existing IR device id that should receive the new command. |
| `command_name` | string | Yes | Label to save on the hub for the new command. |
| `blob` | string | Yes | Blob body as hex, or a descriptor string beginning with `P:`. Whitespace is ignored for hex input. |

**Response**

| Field | Description |
| ----- | ----------- |
| `status` | `success` on a completed save. |
| `device_id` | Device id that received the new command. |
| `command_id` | Newly assigned hub command id. |
| `command_name` | Saved display label. |
| `page_count` | Number of upload pages sent to the hub. |

```yaml
action: sofabaton_x1s.persist_ir_blob
data:
  device: 89c3874a93f1e9ee0f49e24a2710535e
  device_id: 5
  command_name: Input Blu-ray
  blob: "P:Sony12 R:40000 D:1 F:18 MUL:2"
response_variable: saved_blob
```

---

## ◇ `sofabaton_x1s.get_favorites`

Reads the current ordered favorites list for an activity directly from the hub.
This action returns data and can be used inline in scripts and automations.

| Parameter | Type | Required | Description |
| --------- | ---- | :------: | ----------- |
| `device` | HA Device | Yes | Your Sofabaton hub. |
| `activity_id` | int (101-255) | Yes | Sofabaton activity id. |

**Response** - a `favorites` list where each entry contains:

| Field | Description |
| ----- | ----------- |
| `fav_id` | Hub-order id used for `reorder_favorites` and `delete_favorite`. |
| `slot` | Display slot or position within the activity's quick-access list. |
| `type` | Entry type, either `favorite` or `macro`. |
| `label` | Best-known display name. May be absent if not yet cached. |

```yaml
action: sofabaton_x1s.get_favorites
data:
  device: 89c3874a93f1e9ee0f49e24a2710535e
  activity_id: 103
response_variable: favs
```

Use the returned `fav_id` values as input to `reorder_favorites` and
`delete_favorite`.

---

## ◇ `sofabaton_x1s.command_to_button`

Maps a command to a physical button for a given activity.
Optionally a second command can be assigned to a long-press on the same button.

| Parameter | Type | Required | Description |
| --------- | ---- | :------: | ----------- |
| `device` | HA Device | Yes | Your Sofabaton hub. |
| `activity_id` | int (101-255) | Yes | Activity id the mapping is created in. |
| `button_id` | int (1-255) | Yes | Physical button code. See [Button ID reference](#-button-id-reference). |
| `device_id` | int (1-99) | Yes | Device id the command belongs to. |
| `command_id` | int (1-255) | Yes | Command id within that device. |
| `long_press_device_id` | int (1-99) | No | Device id for the long-press command. Must be used together with `long_press_command_id`. |
| `long_press_command_id` | int (1-255) | No | Command id for the long-press action. Must be used together with `long_press_device_id`. |

```yaml
action: sofabaton_x1s.command_to_button
data:
  device: 89c3874a93f1e9ee0f49e24a2710535e
  activity_id: 103
  button_id: 182
  device_id: 2
  command_id: 5
  long_press_device_id: 2
  long_press_command_id: 8
```

---

## ◇ `sofabaton_x1s.command_to_favorite`

Adds a command as a quick-access favorite for an activity.

| Parameter | Type | Required | Description |
| --------- | ---- | :------: | ----------- |
| `device` | HA Device | Yes | Your Sofabaton hub. |
| `activity_id` | int (101-255) | Yes | Activity id to add the favorite to. |
| `device_id` | int (1-99) | Yes | Device id the command belongs to. |
| `command_id` | int (1-255) | Yes | Command id within that device. |
| `slot_id` | int (0-255) | No | Optional slot or index for the favorite order position in the hub mapping payload. Default `0`, which puts it at the top. |

```yaml
action: sofabaton_x1s.command_to_favorite
data:
  device: 89c3874a93f1e9ee0f49e24a2710535e
  activity_id: 103
  device_id: 2
  command_id: 5
```

---

## ◇ `sofabaton_x1s.reorder_favorites`

Changes the display order of favorites within an activity.
Use `get_favorites` first to retrieve the `fav_id` values, then supply them in
the desired order.

| Parameter | Type | Required | Description |
| --------- | ---- | :------: | ----------- |
| `device` | HA Device | Yes | Your Sofabaton hub. |
| `activity_id` | int (101-255) | Yes | Activity id. |
| `ordered_fav_ids` | list of int | Yes | Hub-order `fav_id` values in the desired display order. |

```yaml
action: sofabaton_x1s.reorder_favorites
data:
  device: 89c3874a93f1e9ee0f49e24a2710535e
  activity_id: 103
  ordered_fav_ids: [3, 1, 2]
```

---

## ◇ `sofabaton_x1s.delete_favorite`

Removes a single favorite from an activity.
Use `get_favorites` first to find the correct `fav_id`.

| Parameter | Type | Required | Description |
| --------- | ---- | :------: | ----------- |
| `device` | HA Device | Yes | Your Sofabaton hub. |
| `activity_id` | int (101-255) | Yes | Activity id. |
| `fav_id` | int (1-255) | Yes | Hub-order id of the favorite to delete, from `get_favorites`. |

```yaml
action: sofabaton_x1s.delete_favorite
data:
  device: 89c3874a93f1e9ee0f49e24a2710535e
  activity_id: 103
  fav_id: 2
```

---

## ◇ `sofabaton_x1s.create_wifi_device`

Low-level action that creates a Wifi Device on the hub with a set of named
command slots.
The Sofabaton hub then calls back into the integration's HTTP listener whenever
one of those commands is triggered.

> **Note:** If you are using the **Wifi Commands** feature through the Control
> Panel, you do not need to call this action directly.
> `sync_command_config` handles the full lifecycle.

| Parameter | Type | Required | Description |
| --------- | ---- | :------: | ----------- |
| `device` | HA Device | Yes | Your Sofabaton hub. |
| `device_name` | string | Yes | Name for the Wifi Device as it will appear on the hub. Default `Home Assistant`. X1S and X2 hubs accept unicode names; older hubs are more restrictive. |
| `commands` | list of string | Yes | 1-10 command names. X1S and X2 hubs accept unicode labels; older hubs are more restrictive. |
| `power_on_command_id` | int (1-10) | No | 1-based position in `commands` to use as the device power-on command. Not a final hub command id. |
| `power_off_command_id` | int (1-10) | No | 1-based position in `commands` to use as the device power-off command. Not a final hub command id. |
| `input_command_ids` | list of int | No | Ordered list of 1-based positions in `commands` to register as input switchers. Not final hub command ids. |

```yaml
action: sofabaton_x1s.create_wifi_device
data:
  device: 89c3874a93f1e9ee0f49e24a2710535e
  device_name: Home Assistant
  commands:
    - Scene Movie
    - Scene Gaming
    - Lights Off
  input_command_ids:
    - 2
    - 3
```

See [wifi_commands.md](./wifi_commands.md) for the full
Wifi Commands guide.

---

## ◇ `sofabaton_x1s.sync_command_config`

Deploys the saved Wifi Commands configuration to the hub.
This brings the managed Wifi Device on the hub in line with its saved commands
and applies its activity favorites and button mappings.

Normally triggered by the **Sync** button in the Control Panel's
Wifi Commands tab, but can also be called directly from automations or scripts.

> This operation reconfigures the hub. It can take several minutes.
> All other hub interactions are blocked while it runs.
> The physical remote is automatically instructed to sync at the end.

| Parameter | Type | Required | Description |
| --------- | ---- | :------: | ----------- |
| `device` | HA Device | Yes | Your Sofabaton hub. |
| `wifi_device` | string | When the hub has more than one Wifi Device | The Wifi Device to deploy, by the name the Wifi Commands tab shows. |
| `device_name` | string | No | Optional new name for the Wifi Device on the hub. Default: its saved name. |

```yaml
action: sofabaton_x1s.sync_command_config
data:
  device: 89c3874a93f1e9ee0f49e24a2710535e
  wifi_device: Home Assistant
```

---

## ◇ `sofabaton_x1s.device_to_activity`

Adds a device to an activity on the hub, so the activity can use that device's
commands.

| Parameter | Type | Required | Description |
| --------- | ---- | :------: | ----------- |
| `device` | HA Device | Yes | Your Sofabaton hub. |
| `activity_id` | int (101-255) | Yes | Activity id. |
| `device_id` | int (1-99) | Yes | Device id. |
| `input_command_id` | int (1-255) | No | Optional device command id to set as the input for the activity. |

```yaml
action: sofabaton_x1s.device_to_activity
data:
  device: 89c3874a93f1e9ee0f49e24a2710535e
  activity_id: 103
  device_id: 2
  input_command_id: 4
```

---

## ◇ `sofabaton_x1s.delete_device`

Deletes a device from the hub and confirms all impacted activities.

> This is a destructive hub operation. Use with caution.

| Parameter | Type | Required | Description |
| --------- | ---- | :------: | ----------- |
| `device` | HA Device | Yes | Your Sofabaton hub. |
| `device_id` | int (1-99) | Yes | Device id to delete. |

```yaml
action: sofabaton_x1s.delete_device
data:
  device: 89c3874a93f1e9ee0f49e24a2710535e
  device_id: 5
```

---

## ◇ `sofabaton_x1s.create_activity`

Creates an empty activity, the same as **Add Activity** in the Control Panel's
Activities tab: no devices, buttons or favorites yet. The new activity is read
into the cache straight away, so the next `export_snapshot` includes it. Fill
it in with `sync_from_snapshot` on the returned `activity_id`.

| Parameter | Type | Required | Description |
| --------- | ---- | :------: | ----------- |
| `device` | HA Device | Yes | Your Sofabaton hub. |
| `name` | string | Yes | Activity name, at most 30 characters. X1 names take letters, digits and spaces only. |
| `icon` | int | No | Number of one of the activity icons the hub offers. Default icon when omitted. |
| `color_id` | int | No | X2 only. Color number; `0` is no color. |

**Response**

| Field | Description |
| ----- | ----------- |
| `activity_id` | Id the hub assigned to the new activity (101 or higher). |

```yaml
action: sofabaton_x1s.create_activity
data:
  device: 89c3874a93f1e9ee0f49e24a2710535e
  name: Movie night
response_variable: created
```

---

## ◇ `sofabaton_x1s.delete_activity`

Deletes an activity from the hub, the same as deleting it in the Control
Panel.

> This is a destructive hub operation. Use with caution.

| Parameter | Type | Required | Description |
| --------- | ---- | :------: | ----------- |
| `device` | HA Device | Yes | Your Sofabaton hub. |
| `activity_id` | int (101-255) | Yes | Activity id to delete. |

```yaml
action: sofabaton_x1s.delete_activity
data:
  device: 89c3874a93f1e9ee0f49e24a2710535e
  activity_id: 104
```

---

## ◇ `sofabaton_x1s.create_device`

Creates an empty device, the same as **Add device** in the Control Panel's Hub
tab. The new device is read into the cache straight away. Add its commands
afterwards: with `set_wifi_command` on a Generic HTTP (`wifi_ip`) device, with
`set_mqtt_command` on an MQTT (`wifi_mqtt`) device, with `persist_ir_blob` on
an IR device.

| Parameter | Type | Required | Description |
| --------- | ---- | :------: | ----------- |
| `device` | HA Device | Yes | Your Sofabaton hub. |
| `name` | string | Yes | Device name, at most 30 characters. |
| `device_class` | string | Yes | `ir`, `wifi_ip` (Generic HTTP, X1S and X2), `wifi_roku`, `wifi_hue`, `wifi_sonos`, or `wifi_mqtt` (X2 only). |
| `icon` | int | No | Number of one of the device icons the hub offers. Default icon when omitted. |
| `color_id` | int | No | X2 only. Color number; `0` is no color. |

**Response**

| Field | Description |
| ----- | ----------- |
| `device_id` | Id the hub assigned to the new device. |

```yaml
action: sofabaton_x1s.create_device
data:
  device: 89c3874a93f1e9ee0f49e24a2710535e
  name: Projector
  device_class: wifi_ip
response_variable: created
```

---

## ◇ `sofabaton_x1s.set_wifi_command`

Writes the HTTP request of one command on a Generic HTTP (`wifi_ip`) device,
the same as the HTTP form of the Control Panel's device editor. With
`command_id` it overwrites that command; without it, it adds a new command
named `name`. `fetch_blob` shows what a command holds now.

The hub stores two kinds of HTTP command, and the action picks the kind the
way the editor does:

- An `http://` URL to an IPv4 address is stored as a plain HTTP request. Every
  hub with Generic HTTP devices (X1S and X2) runs it.
- An `https://` URL or a host name needs a URL command, which only the X2
  stores. Other hubs refuse it.
- An existing URL command stays a URL command.

On X2, you can replace a URL command even if its stored request can't be
decoded. Supply the entire request. If you omit the method, headers or body,
the replacement uses `GET`, no headers and an empty body, respectively.
An unreadable plain HTTP request still can't be overwritten.

The write runs through the same checks as `sync_from_snapshot`, against the
cached snapshot. It is refused when the device changed on the hub since the
cache last read it. Wifi Devices that the integration deploys (the Wifi
Commands tab) are refused too; change those in the Wifi Commands tab.

Persistent cache must be enabled and populated, as for `export_snapshot`.

| Parameter | Type | Required | Description |
| --------- | ---- | :------: | ----------- |
| `device` | HA Device | Yes | Your Sofabaton hub. |
| `device_id` | int | Yes | Id of the Generic HTTP device. |
| `command_id` | int | No | Command to overwrite. Omit to add a new command. |
| `name` | string | No | Name of the new command; required when adding. When overwriting, renames the command. |
| `url` | string | Yes | Full request URL, e.g. `http://192.168.1.20:8080/api/power`. The port defaults to 80 (443 for https), the path to `/`. |
| `method` | string | No | HTTP method, `GET` when omitted. URL commands take `GET`, `POST` or `PUT`. |
| `headers` | object or list | No | Request headers: a mapping of name to value, a list of `Name: value` lines, or a list of `[name, value]` pairs. A plain HTTP request sets `Host` and `Content-Length` itself. |
| `body` | string | No | Request body. A plain HTTP request takes ASCII text only. |

**Response**

| Field | Description |
| ----- | ----------- |
| `device_id` | The device written. |
| `command_id` | The command written; for an added command, the id the new command got. |
| `record` | `request_text` (plain HTTP request) or `url` (URL command). |
| `status` | The sync engine's result, as `sync_from_snapshot` returns it. |

```yaml
action: sofabaton_x1s.set_wifi_command
data:
  device: 89c3874a93f1e9ee0f49e24a2710535e
  device_id: 7
  name: Scene movie
  url: https://homeassistant.local:8123/api/services/scene/turn_on
  method: POST
  headers:
    Authorization: Bearer <long-lived token>
    Content-Type: application/json
  body: '{"entity_id": "scene.movie"}'
response_variable: written
```

> **Writes in a row:** after every action on this page that writes, the
> remote syncs: once, after all of the action's own writes and reads, for
> each activity or device it changed. That takes a few seconds. After a
> create, a delete or a reorder the remote rebuilds itself, which takes up
> to a few minutes.
>
> While its remote rebuilds, an X1S refuses further writes for up to about
> a minute. The next write then fails;
> `sync_from_snapshot`, `set_wifi_command` and `set_mqtt_command` say the hub
> is still updating its remote. Wait, then run it again. An X2 accepts writes
> and reads while its remote syncs, but the remote can then end up with
> activities, devices or commands missing. The hub keeps them, and the
> **Synchronize remote** button (`button.<hub>_synchronize_remote`) brings
> them back. When a script makes several writes, leave about two minutes
> between them.

---

## ◇ `sofabaton_x1s.set_mqtt_command`

Adds a command to an MQTT (`wifi_mqtt`) device, an X2 device class, or renames
one of its commands. Without `command_id` it adds a new command named `name`
at the device's lowest free command id; with `command_id` it renames that
command.

A command on an MQTT device holds nothing to configure. When it runs, the hub
publishes `{"device_id": <device id>, "key_id": <command id>}` to the
`<hub MAC>/up` topic on its MQTT broker, so the name and the id the command
gets are all there is to it. Listen for that id in whatever handles the
message.

The write runs through the same checks as `set_wifi_command`, against the
cached snapshot, and is refused the same way: when the device changed on the
hub since the cache last read it, or when it is a Wifi Device the integration
deploys (change those in the Wifi Commands tab).

Persistent cache must be enabled and populated, as for `export_snapshot`.

| Parameter | Type | Required | Description |
| --------- | ---- | :------: | ----------- |
| `device` | HA Device | Yes | Your Sofabaton hub. |
| `device_id` | int | Yes | Id of the MQTT device. |
| `command_id` | int | No | Command to rename. Omit to add a new command. |
| `name` | string | Yes | Name of the new command, or the new name of the command to rename. |

**Response**

| Field | Description |
| ----- | ----------- |
| `device_id` | The device written. |
| `command_id` | The command written; for an added command, the id the new command got. This is the `key_id` its presses publish. |
| `status` | The sync engine's result, as `sync_from_snapshot` returns it. |

```yaml
action: sofabaton_x1s.set_mqtt_command
data:
  device: 89c3874a93f1e9ee0f49e24a2710535e
  device_id: 8
  name: Media input 1
response_variable: written
```

---

## ◇ `sofabaton_x1s.export_snapshot`

Returns the cached structural `hub_bundle` used by the Control Panel's live Activity and Device editors. This is a cache-only read: it does not contact the hub and does not download command payload blobs.

Persistent cache must be enabled and populated. Switching the cache on in the Control Panel fetches the full hub catalog right away; if the cache was emptied since, run a whole-hub cache refresh (Hub tab, Refresh all) before calling this action.

| Parameter | Type | Required | Description |
| --------- | ---- | :------: | ----------- |
| `device` | HA Device | Yes | Your Sofabaton hub. |

**Response**

| Field | Description |
| ----- | ----------- |
| `bundle` | Cached structural `hub_bundle` containing the current Activities and Devices. |
| `generation` | Cache generation at the time of export. Pass this to `sync_from_snapshot` as `expected_generation` to reject a stale baseline before any write. |

```yaml
action: sofabaton_x1s.export_snapshot
data:
  device: 89c3874a93f1e9ee0f49e24a2710535e
response_variable: snapshot
```

---

## ◇ `sofabaton_x1s.sync_from_snapshot`

Applies one targeted Activity or Device edit using the same validation, locking, diff planning, paging, acknowledgement handling, and cache refresh path as the Control Panel's live editor.

Pass the untouched exported bundle as `baseline` and a complete edited copy as `edited`. Both values must be valid `hub_bundle` objects; this action does not accept a partial Activity or Device object. Only the entity selected by `entity_kind` and `entity_id` may differ.

This is an advanced hub-write action. Keep an untouched baseline and use `expected_generation` whenever possible. If the cache has changed since the export, the generation guard rejects the call before any hub write.

| Parameter | Type | Required | Description |
| --------- | ---- | :------: | ----------- |
| `device` | HA Device | Yes | Your Sofabaton hub. |
| `entity_kind` | `activity` or `device` | Yes | Type of existing hub entity to edit. |
| `entity_id` | int (1-255) | Yes | Hub id of the selected Activity or Device. |
| `expected_generation` | int | No | Generation returned by `export_snapshot`. When supplied, a mismatch rejects the write as stale. |
| `baseline` | object | Yes | Untouched structural `hub_bundle` used as the diff baseline. |
| `edited` | object | Yes | Complete edited copy of the same `hub_bundle`. |

The action returns the sync engine's result. A failed validation, stale generation, busy hub, or failed write raises an action error instead of returning a successful result.

```yaml
# `snapshot` is the response from export_snapshot.
# Build `edited_bundle` as a complete modified copy of snapshot.bundle.
action: sofabaton_x1s.sync_from_snapshot
data:
  device: 89c3874a93f1e9ee0f49e24a2710535e
  entity_kind: device
  entity_id: 5
  expected_generation: "{{ snapshot.generation }}"
  baseline: "{{ snapshot.bundle }}"
  edited: "{{ edited_bundle }}"
response_variable: sync_result
```

---

## ◇ `sofabaton_x1s.backup_bundle`

Builds a single `hub_bundle` JSON payload covering either a subset of
devices or the entire hub (every device plus every activity). The bundle
is the only backup unit -- there is no standalone device or activity
backup.

| Parameter | Type | Required | Description |
| --------- | ---- | :------: | ----------- |
| `device` | HA Device | Yes | Your Sofabaton hub. |
| `device_ids` | list of int (1-255) | No | Devices to back up. Omit (or pass an empty list) to back up the whole hub (all devices + all activities). When supplied, activities are not included. |

**Response (top-level fields)**

| Field | Description |
| ----- | ----------- |
| `kind` | Always `"hub_bundle"`. |
| `schema_version` | Always `5`. Restore requires this exact schema version; bundles with any other schema version -- older or newer -- are rejected, and no migrator is provided. |
| `captured_at` | ISO 8601 timestamp. |
| `complete` | `true` when every per-entity backup inside the bundle is complete. |
| `hub` | `{entry_id, name, version}` of the source hub. |
| `devices` | List of per-device backup payloads. |
| `activities` | List of per-activity backup payloads. Empty when `device_ids` was supplied. |
| `missing_commands` | When command data is missing or incomplete, the bundle lists `{device_id, device_name, command_id, name}` for each affected command. Each affected device lists `{command_id, name}` under its own `missing_commands`. Names and IDs alone cannot restore the commands. |

```yaml
action: sofabaton_x1s.backup_bundle
data:
  device: 89c3874a93f1e9ee0f49e24a2710535e
  # device_ids: [5, 6, 7]   # uncomment to back up only these devices
response_variable: bundle
```

---

## ◇ `sofabaton_x1s.restore_backup`

Restores a `hub_bundle` payload (schema_version 5) onto the live hub.
Devices are restored first; the action auto-builds the
`source_device_id -> new_device_id` map. Activities are restored second
using that map.

The bundle also records the source hub model in `backup.hub.version`
(`X1`, `X1S`, or `X2`). In the Control Panel UI, compatibility is checked
against the destination hub before restore starts: restoring to the same
model is allowed, restoring to a newer model is allowed, and restoring to
an older model is blocked.

There are two modes, picked automatically from the bundle's contents:

- **Append mode** -- bundle has `activities: []`. The listed devices are
  added alongside any pre-existing devices; existing content is left
  untouched.
- **Replace mode** -- bundle has any activities. The hub must be erased
  first so referenced device ids land predictably. The integration now
  performs that erase automatically before restoring any devices or
  activities. If the erase step fails, the restore aborts before any
  bundle writes are issued.

| Parameter | Type | Required | Description |
| --------- | ---- | :------: | ----------- |
| `device` | HA Device | Yes | Your Sofabaton hub. |
| `backup` | object | Yes | Full `hub_bundle` payload returned by `backup_bundle`. |

**Response (top-level fields)**

| Field | Description |
| ----- | ----------- |
| `status` | `"success"` or `"failed"`. |
| `device_id_map` | Mapping from source device id (string) to assigned device id (int). |
| `restored_devices` | Per-device summary (source_device_id, assigned device_id, restored_commands). |
| `restored_activities` | Per-activity summary (source_activity_id, assigned activity_id, skipped_input_ordinals). |
| `hub_name` | Present when replace mode also restores the bundle's saved hub name. |
| `hub_name_restored` | `true` when that optional hub-name restore step succeeded. |
| `failed_at` | When `status="failed"`, a `[kind, source_id]` pair pointing at the device or activity that didn't complete. No rollback is attempted; earlier entries remain on the hub. |

```yaml
action: sofabaton_x1s.restore_backup
data:
  device: 89c3874a93f1e9ee0f49e24a2710535e
  backup: !input bundle_payload
response_variable: result
```

---

## ◇ Button ID reference

Used by `command_to_button`.
Buttons marked **X2 only** are not present on X1 or X1S remotes.

| Button | ID (decimal) | X2 only |
| ------ | :----------: | :-----: |
| C | 151 | Yes |
| B | 152 | Yes |
| A | 153 | Yes |
| EXIT | 154 | Yes |
| DVR | 155 | Yes |
| PLAY | 156 | Yes |
| GUIDE | 157 | Yes |
| NUM_ENTER | 158 | Yes |
| NUM_0 | 159 | Yes |
| NUM_DASH | 160 | Yes |
| NUM_9 | 161 | Yes |
| NUM_8 | 162 | Yes |
| NUM_7 | 163 | Yes |
| NUM_6 | 164 | Yes |
| NUM_5 | 165 | Yes |
| NUM_4 | 166 | Yes |
| NUM_3 | 167 | Yes |
| NUM_2 | 168 | Yes |
| NUM_1 | 169 | Yes |
| UP | 174 | |
| LEFT | 175 | |
| OK | 176 | |
| RIGHT | 177 | |
| DOWN | 178 | |
| BACK | 179 | |
| HOME | 180 | |
| MENU | 181 | |
| VOL_UP | 182 | |
| CH_UP | 183 | |
| MUTE | 184 | |
| VOL_DOWN | 185 | |
| CH_DOWN | 186 | |
| REW | 187 | |
| PAUSE | 188 | |
| FWD | 189 | |
| RED | 190 | |
| GREEN | 191 | |
| YELLOW | 192 | |
| BLUE | 193 | |
| POWER_ON | 198 | |
| POWER_OFF | 199 | |

---

## ◇ Workflows

### Build a custom button layout for an activity

The Control Panel's **Hub** tab is the recommended way to find Device, Activity,
and command ids and configure button assignments. For a scripted workflow, use
those ids with `command_to_button`. The `fetch_device_commands` Action remains
available when command lists need to be loaded programmatically.

```yaml
action: sofabaton_x1s.fetch_device_commands
data:
  device: <hub_device_id>
  ent_id: 2

action: sofabaton_x1s.command_to_button
data:
  device: <hub_device_id>
  activity_id: 103
  button_id: 182
  device_id: 2
  command_id: 5
  long_press_device_id: 2
  long_press_command_id: 6
```

---

### Fetch, test, then save an IR blob

Use `fetch_blob` to retrieve a canonical blob body from an existing command,
`play_ir_blob` to verify it immediately, and `persist_ir_blob` to save it as a
new command.

```yaml
action: sofabaton_x1s.fetch_blob
data:
  device: <hub_device_id>
  device_id: 5
  command_id: 7
response_variable: blob_result

action: sofabaton_x1s.play_ir_blob
data:
  device: <hub_device_id>
  blob: "{{ blob_result.commands[0].command_blob }}"

action: sofabaton_x1s.persist_ir_blob
data:
  device: <hub_device_id>
  device_id: 5
  command_name: New Learned Command
  blob: "{{ blob_result.commands[0].command_blob }}"
```

---

### Manage favorites programmatically

Read the current state, remove a stale favorite, add a new one, then put them
in the right order.

```yaml
action: sofabaton_x1s.get_favorites
data:
  device: <hub_device_id>
  activity_id: 103
response_variable: result

action: sofabaton_x1s.delete_favorite
data:
  device: <hub_device_id>
  activity_id: 103
  fav_id: 2

action: sofabaton_x1s.command_to_favorite
data:
  device: <hub_device_id>
  activity_id: 103
  device_id: 2
  command_id: 7

action: sofabaton_x1s.reorder_favorites
data:
  device: <hub_device_id>
  activity_id: 103
  ordered_fav_ids: [4, 1, 3]
```

---

### Trigger a hub resync after modifying Wifi Commands

If you update Wifi Command configuration outside the Control Panel, call
`sync_command_config` to push the changes to the hub.

```yaml
action: sofabaton_x1s.sync_command_config
data:
  device: <hub_device_id>
```
