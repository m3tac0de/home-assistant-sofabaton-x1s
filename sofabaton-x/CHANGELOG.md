# Changelog

Changes to the standalone `sofabaton-x` library, with migration guidance
for applications using its public API. Server changes are documented
separately in the [server changelog](../sofabaton-x-server/CHANGELOG.md).

<!-- Keep release notes here. Before pushing a release tag, add the version
and date, update the README notice and install instructions, and start a new
Unreleased section. Link breaking releases to their migration guidance.
Preserve previous entries. Tags trigger PyPI publication, not GitHub Releases. -->

## Unreleased

### Added

- Command order: `edits.command_order(bundle, device_id)` returns a device's
  command ids in the order the remote shows them, and
  `edits.set_command_order(bundle, device_id, ordered)` puts them in a new
  order for `sync_device`, which writes it in one step. The X1, X1S and X2
  remotes show the new order without a remote sync, so none is sent. A
  device with no stored order shows its commands by id. A failed order
  write fails the sync (the order after a command delete stays
  best-effort, as before).
- `AsyncXProxy.command_order(device_id)`: a device's command ids in the
  order the remote lists them. The stored order is read from the hub once
  and kept with the cache; without one (or without an answer) the ids come
  back in id order. `commands()` stays sorted by id.
- Wifi Devices with one record per command (Home Assistant's Wifi Commands
  0.7.5): `wifi_inplace_plan.desired_snapshot_from_wifi_model(model, *,
  device_id, device_name, brand, hard_button_codes,
  device_page_long_press=True)` builds the desired
  `ManagedWifiSnapshot` of such a device. Record id = slot + 1 and label =
  name. A button's short press and long press share one binding row, and a
  long press without a short press gets a row with an empty short leg.
  With `device_page_long_press=False` (the X2, whose device page ignores
  long presses) the device page gets no long presses.
- `wifi_inplace_plan.foreign_record_refs(activity_entries, device_entry, *,
  device_id, owned)`: what outside a Wifi Commands configuration points at
  each of a device's records, from live reads (a favorite, a button press,
  a device-page row, a macro step or an activity's input that the last
  deploy did not make).
  A caller keeps such a record when the configuration removes it.
- `wifi_inplace_plan.with_live_inputs(desired, live, *, rebuild=False)` and
  `without_inputs(snapshot)`: for a consumer that leaves a Wifi Device's
  inputs to the activity editor, as Home Assistant's Wifi Commands does
  from 0.7.5. The plan then keeps the device's input list, the input each
  activity selects and the membership of an activity that selects one.
  `create_wifi_device` and its input slots are unchanged.
- `wifi_inplace_plan.kept_presses(activity_entries, owned_by_device, *,
  moved_to=None)` and `build_wifi_inplace_plan(..., kept=...)`: the button
  presses a Wifi Device's sync leaves as they are, from the activity reads
  the plan is made of. See the fix below; without `kept` a row is written
  as before.
- `ManagedWifiSnapshot.command_order`: a device's command display order.
  `baseline_snapshot_from_bundle` reads it from the bundle, and
  `build_wifi_inplace_plan` plans one `command_sort_rewrite` step when the
  desired order differs.

### Fixed

- With several proxied hubs, an app asking for a hub another app is
  connected to is no longer connected to a different hub. A hub leaves the
  shared discovery listener during an app session, so with two hubs the
  other one looked like the only proxy and took any request.
  `NotifyDemuxer.unregister_proxy(proxy_id, in_use=True)` now keeps the hub
  known by its MAC, and a request for it is ignored until the session ends.
  Covered by tests, not by a run with two apps.
- Power commands added to a Wifi Device after it was created without any
  now play at activity start and stop. The hub ignores a device's power
  rows until its power is set up, and only the create path did that. The
  in-place power step now switches such a device from idle mode 4 ("no
  power key") to mode 1 (auto off) before writing the rows, as the create
  does. A device that already has a power mode (1-3) keeps it. A device
  that got its power commands before this fix is healed by its next
  in-place sync: `ManagedWifiSnapshot.power_not_enabled` (baseline only)
  flags power commands at idle mode 0 or 4, and the planner rewrites the
  power rows. Seen and checked on the X1S.
- Updating a Wifi Device no longer removes another device's press from a
  button they share. An activity's button row holds a short and a long
  press, each with a device of its own, and the in-place plan wrote the row
  for its own device only. `update_wifi_device` now carries the other press
  along, and hands the button back to it when the Wifi Device leaves the
  button or the activity. `baseline_snapshot_from_bundle` reads only the
  device's own presses: a row whose other press is another device's shows 0
  or `None` there. The hub's own behavior was checked on the X1S.
- Button rows with only a long press (an empty short press, a bound long
  press): `command_to_button` and restore now write the empty short leg as
  all zeros, device 0 included. The X1S and the X2 store a short leg that
  names a device with command 0 as command 1 and run it on a short press.
  The activity export keeps such a row when its short leg reads device 0,
  and bundle validation accepts device 0 there. Checked on the X1, X1S and
  X2 with presses on the physical remotes.
- A keymap of exactly 14 rows (an activity's favorites and buttons
  together, or a device's buttons) keeps its last row. The hub splits that
  row over two pages, and the second page, nine bytes long (0x0C3D), was
  taken for a marker without row data. The last button read as command 0,
  so bundles and backups left it out. Seen and checked on the X1S; tests
  cover a captured X1S keymap and 1 to 60 rows for each hub model.
  `protocol_const.OP_MARKER` is now `OP_KEYMAP_ROW_TAIL`, and
  `ButtonBurstFrame.is_marker` is gone.
- An activity with a long macro keeps its macros when it is read. The hub
  sends a macro in several frames, and a macro of three or more frames (43
  steps and up on the X2, waits included) was not recognized, so the
  activity came back with no macros at all. Seen on an X2 and checked
  against a capture from it; tests cover macros of 2, 3 and 6 frames.

## 0.2.9 (2026-12-18)

Adds the Harmony backup import and the hub model gate, and fixes backups
past odd command records (issue #339) and activity input steps on trimmed
input lists (issue #340). No API change needs migration:
`HubNotIdentifiedError` subclasses `HubNotConnectedError`, so existing
`except` clauses catch it. A caller that sends right after the hub
connects gets it until the hub has named its model.

### Added

- `sofabaton harmony inspect FILE`: reads a Logitech Harmony Hub backup,
  offline, and reports what an import would find. It reads a Melodious
  owner bundle, a stock hub tar (plain or gzip) or a bare
  `DeviceList.json`.
  - The report counts devices, commands, protocols, power and input
    styles, with each device's manufacturer, model and type.
  - The diagnostic report includes protocol names and omits user-assigned
    device and command names, command codes and network addresses. Review
    it before sharing. `--json` prints the report as JSON. Keep the full
    `--model` output private.
  - The reader processes archives in memory without extracting files to
    disk or following links. It uses device and protocol data from the
    backup and ignores Wifi passwords, account keys and Harmony's Hue automation.
  - The modules behind it, `sofabaton.harmony_backup` and
    `sofabaton.harmony_report`, are provisional and not exported from the
    package root yet.
- `sofabaton.harmony_ir` renders Harmony keycodes and learned codes as IR
  timings, one press per command, ready for `IrPayload.from_raw_timings`.
  It is provisional and not exported from the package root.
  - One renderer plays every keycode from a protocol definition. The
    definitions come from the backup's own `ProtocolList.json` or the
    built-in ones in `sofabaton.harmony_protocols`. Those are written from
    public IRP specifications for the 40 Harmony protocol names that carry
    about 94% of the Harmony catalogue's IR commands: the NEC family
    (NEC1, NECx, NECx1, NEC-f16, Pioneer, Aiwa, G.I.Cable, Audiovox,
    Samsung36), Kaseikyo (Panasonic, Denon-K), Sony 12/15/20, JVC, Denon,
    RCA, Mitsubishi, Panasonic_Old, Emerson, Thomson7, RECS80, Dish, RC5,
    RC6 and MCE, Nokia32 and DirecTV.
  - A press sends what a Harmony Hub sends: the start, the repeat group as
    often as the device's repeat count (at least three frames for Sony),
    then the finish. A toggle bit is written as 0.
  - A command whose protocol has no definition is reported as
    `unrenderable:unknown_protocol` (use Learn to add the command). A keycode naming
    a segment its protocol lacks is reported as `malformed:keycode`, and a
    device whose power commands cannot be sent is flagged.
- `sofabaton harmony convert FILE --hub X1|X1S|X2 [--out BUNDLE]` turns a
  Harmony backup's IR and network devices into a devices-only
  `hub_bundle`, for a merge restore. Conversion leaves the Sofabaton hub unchanged.
  Behind it are `sofabaton.harmony_import.build_harmony_import` and
  `sofabaton.harmony_network`, which are provisional and not exported from
  the package root.
  - Each device keeps Harmony's command names, fitted to the hub's limits:
    30 characters, the X1's letters, digits and spaces only, and a number
    added to a duplicate. Harmony import keeps up to 196 commands per device
    in Harmony's order.
  - Power sequences become the `POWER_ON` / `POWER_OFF` device sequences,
    with waits and the power-on delay in 0.5 s steps. Direct-select inputs
    become the input list. Recognized commands are assigned to
    Sofabaton buttons for the target model.
  - Rokus send each command's ECP key. Sonos speakers get UPnP calls for
    play, pause, next, previous, relative volume, mute and unmute, and the
    TV input when the backup supplies the speaker identifier. The importer
    skips repeat, shuffle, crossfade and off.
  - Basic conversion runs offline. `--discover` can find Roku and Sonos
    devices on the LAN via SSDP when the backup includes their USN.
    Use `--answers` to supply IPv4 addresses by `needs[].id`. Invalid
    addresses stop conversion and identify the setup ID to correct.
    With `--json`, progress goes to stderr.
  - The text summary counts imported Harmony commands and generated
    Sofabaton commands separately and explains omissions. The importer
    skips Bluetooth and RF commands, activities, custom button layouts and
    Harmony's Hue automation.
  - `sofabaton.harmony_session.HarmonySessions` keeps what a host needs
    between an upload and the restore: the parsed backup (never the file),
    the conversions and USN lookups by session id. Sessions
    expire after 15 minutes and at most four are kept.
- `X1Proxy.identify_hub()` and `X1Proxy.hub_identified`: on every hub
  connection the engine reads the hub's banner, which names its model,
  before it sends anything else. `identify_hub` makes up to 3 requests, one
  at a time, each waiting up to 15 s with 2 s between attempts. It logs
  one ERROR when the hub never answers. That ERROR and the per-attempt warnings come once per
  connection: later calls on the same connection log at DEBUG, so a caller
  that keeps asking a silent hub does not flood the log. The facade runs it
  during connection sync (with a 5 s pause between failed rounds while
  the hub remains connected and unidentified) and before every hold or
  on-demand fetch.
- `HubNotIdentifiedError`, a subclass of `HubNotConnectedError`: the hub is
  connected but did not name its model on this connection. Code that
  catches `HubNotConnectedError` keeps working.
- `X1Proxy.request_device_command_dump()`: requests a full snapshot and
  retries missing or incomplete commands individually (issue #331).
  Without a cached command list it retries only incomplete records in the
  snapshot. Two consecutive empty responses or loss of hub control stop
  retries. `refetched_command_ids` lists successful recoveries only.
  `missing_command_ids` includes unresolved IDs even when no individual
  retry ran. With a command list, `complete` means nothing is missing.
  `backup_device` (and so `backup_hub_bundle` and the facade's
  `backup`) uses it.
- A device backup that still lacks commands lists them as
  `missing_commands` (`command_id`, `name`), and the hub bundle collects
  them with `device_id` and `device_name` under `missing_commands`.
  Names and IDs alone cannot restore these commands. Both keys are
  omitted when all command data is present.
- `normalize_dump_to_blobs` marks each command `complete`: every page
  arrived and the record is long enough to hold a body next to its replay
  tail byte. It passes `refetched_command_ids` and `missing_command_ids`
  through.

### Changed

- Nothing reaches the hub on a guessed model. Until the hub has identified
  itself on the current connection, the engine refuses every request
  except the banner request (one WARNING per connection), also when the
  model was passed in, advertised over mDNS or cached from an earlier
  session. A wrong model corrupts reads and writes, because the record
  layouts of the X1, X1S and X2 differ. The live banner now also corrects
  the model when it equals a cached banner. Based on an idea and a first
  version by jhsimms.
- A read that ends on the burst scheduler's silence window (5 s with no
  frame from the hub) instead of on its own end detection now logs one
  line at INFO, with the read, how long the hub was silent, how long since
  the request, and whether the hub sent anything at all. A healthy hub
  never logs it; the line is evidence of a slow hub, or of a read whose
  end detection missed a case. No timeout values changed.
- A device or activity list waits up to 15 s (`LIST_ROW_GAP_S`) for its
  next row while rows the hub announced are still missing. Before, it was
  discarded after 5 s of silence, while the rest was still on its way: an
  X2 paused 7.4 s between rows 5 and 6 of 10 and then sent the rest (logs
  from PR #342 by MasterDevwi). The wait for the first row stays 5 s.
- A wait for a list commit ends with the read: `wait_for_list_commit`
  returns False once the read is over without a complete list, instead of
  at its deadline, and `catalog_read_outstanding(kind)` says whether a
  read is still queued, on the wire or about to be retried. The list
  re-reads before and after writes (device delete, reorders, assignment)
  default to a 60 s ceiling (`LIST_READ_CEILING_S`) instead of 15 s.
- A write waits for a device or activity list the hub is still sending,
  also past the 8 s wire-claim wait, instead of sending into the middle of
  the reply.
- X2 MQTT device creation waits up to 15 s for each command
  acknowledgement (was 5 s), and adding a device to an activity waits up
  to 30 s for the activity map, the membership confirmations and the power
  macros (was 5 s). A complete reply still returns at once. Contributed
  by MasterDevwi (PR #342).

### Fixed

- X2 URL commands saved by the Sofabaton iOS app now decode correctly.
  Previously, decoding could fail or the end of the request body could
  be missing because iOS stores the lengths differently.

- Adding a device to an activity no longer confirms membership against an
  incomplete activity map. A map read that ended on silence counted as
  complete, so a slow hub could have the write drop members whose rows had
  not arrived. A map now counts as complete once rows 1 to N have arrived,
  and a STATUS_ACK 0x07 after member rows ends the read as incomplete (the
  byte is still consumed, never left for the next request). Contributed by
  MasterDevwi (PR #342).
- The silence log line for a device or activity list said the hub sent
  nothing and counted from the last row. It now counts from the request
  and names the window that ran out.

- A command record of 1 byte no longer aborts a whole backup with "blob is
  too short to contain a replay-tail checksum" (issue #339).
  `normalize_dump_to_blobs` keeps such a record without a `command_blob`
  and marks it incomplete, and a device backup leaves out every record
  that is incomplete or missing pages instead of writing a broken payload
  into the backup.
- A dump page that arrives without its command's first page is dropped.
  Before, it was filed under its response index as if that were a command
  id, which added a phantom command or replaced a page of the real command
  with that id. The dump result counts dropped pages as `orphan_pages`.
- A device whose inputs read timed out no longer counts as complete in a
  backup. A timed-out read and a device without an inputs page both
  stored nothing; now the engine records the pages the hub refuses
  (`_input_records_absent`, kept in the cache document like the absent
  idle records), and a device with neither a record nor that mark is
  incomplete. By jhsimms.
- An activity's input step selects the input at its position in the
  device's inputs list, which is how the hub reads it. The library used
  each entry's own number on the X1S and X2 instead (`input_index` in a
  backup's `input_record`). The two agree until inputs are removed in the
  app, which keeps the remaining entries' numbers (issue #340). Before,
  on such a list:
  - `query_device_input_index` returned the entry's number, so adding a
    device to an activity with an input (`sync_activity`) could write a
    different input;
  - a restore listed the inputs sorted by those numbers and resolved the
    activities' input steps by them, so the activities could switch to
    other inputs after the restore;
  - adding a new input in `sync_activity` was taken for a reorder and
    skipped, while the sync reported success.

  `input_index` is still written back unchanged, and inputs keep the
  hub's order. X1 hubs store no such number and were not affected.
- A read in flight when the hub connection changes no longer holds the
  wire on the new connection. It ends at once (an INFO line says it was
  abandoned) and what was queued for the old connection is dropped. Before,
  the new connection's first request, the banner, waited up to 5 s for the
  silence window to end the dead read.

## 0.2.8 (2026-12-04)

A fix release for the remote syncs that follow a write (issue #328). No
API change needs migration.

### Changed

- A write batch logs its close at INFO only when the batch had remote-sync
  requests, and names the entities that got a per-item sync. Opening a
  batch logs at DEBUG.
- On the X2, a per-item or order-only remote sync the hub does not
  acknowledge no longer falls back to the full sync, which rebuilds the
  remote for about 4.5 minutes (issue #328). A WARNING says the remote was
  not updated, `sync_remotes_after_write` still reports the write as done,
  and a write batch reports its `remote_sync` as `failed`; the remote keeps
  its old state until the next sync or `resync_remote`. The X1 and X1S
  still fall back to the full sync.
- Each `AsyncXProxy` write that can reach the remotes (`sync_activity`,
  `sync_device`, `add_device`, `add_activity`, `remove_device`,
  `remove_activity`, `deploy_wifi_device`, `update_wifi_device`,
  `reorder_devices`, `reorder_activities`) runs as one flow: it holds the
  hub from its engine call through its read-back, in one engine write
  batch, so its remote syncs go out once at its end, one per changed device
  or activity, after its last write and read (issue #328). Before, a sync
  went out after each favorite, binding or key write, and the read-back
  followed while the remote was syncing. Inside `batch_writes()` a write
  joins that batch as before, and a `batch_writes()` block opened while
  another task's write runs now waits for it.

### Fixed

- A closing write batch waits for the reads its work queued, up to 15 s,
  before it sends its remote syncs. A read-back that was queued rather than
  awaited, such as `command_to_button`'s, used to be overtaken by the sync,
  so the hub got the sync between the work's own reads (issue #328).

## 0.2.7 (2026-12-01)

A fix release with the X2's Matter device. No API change needs
migration.

### Fixed

- A Wifi device with only an OFF command (or only an ON command) on an X1S
  or X2 is written with both power rows, the unset one empty, as the X1
  path and the Sofabaton app write them. The hub counts a device as on
  only after its POWER_ON row ran, and skips the POWER_OFF of a device it
  thinks is off, so an activity's power-off never sent a lone OFF command
  (issue #335). Clearing a power command now clears it on the hub too;
  the old row used to stay and keep firing. A device deployed before this
  fix is repaired on its next sync: the baseline read notes a device with
  one power row, and the planner rewrites both.
- `backup_hub_bundle(device_ids=...)` refuses activity ids with a
  `ValueError` that names them, before anything is sent. A device read of
  an activity id used to wait out every timeout and then fail, with hub
  traffic the whole time (issue #331). Omit `device_ids` to back up the
  whole hub, activities included.
- A hub that closes its session (family `0x67`) is no longer locked out for
  five minutes. The X2 sends this frame when its back button starts
  Bluetooth setup and dials straight back in; the transport refused every
  one of those connections until the pause ran out (about ten a second).
  The pause now only stops CALL_ME, and the hub's own reconnect ends it.

- An idle-mode reply for a device the catalog doesn't list no longer adds
  a nameless device to it. The vendor app asks the X2's Matter device for
  its idle mode, which put a "Device 51" without a class in the catalog,
  where the hub-owned guards didn't recognise it.

### Added

- The X2's Matter device joins the device catalog once a Matter controller
  has linked the hub. REQ_DEVICES never lists it, so every devices read on
  an X2 is followed by `REQ_MATTER_DEVICE` (`0x0072`, the new
  `X1Proxy.refresh_matter_device`): the linked reply (`0xD572`, one row in
  the device-row layout) puts device 51 in the catalog by its Matter class,
  which keeps it read-only, out of activities and out of the device order;
  an unlinked reply (`0x0103 07`) removes it. Committed devices snapshots
  carry it over. `X1Proxy.matter_device` holds the last linked row.
- The Matter device's button names and device-level button bindings can be
  edited, the two things the vendor app allows: `build_device_sync_plan`
  admits only `command_rename`, `binding_write` and `binding_delete` steps
  on it and refuses everything else (its name, icon, commands, power and
  inputs stay the hub's). Button names must be non-empty and unique.
  Binding rows that target a Matter button carry the button's own code.
  A read of the device counts as complete without the key sort, idle byte
  and macros it skips, so a snapshot of it is editable.
- Activities can't use the Matter device, as in the vendor app. An activity
  edit that adds a Matter button as a binding, long press, shortcut, macro
  step or power step is refused, both by `build_activity_sync_plan` and by
  `validate_hub_bundle_for_model` ("the hub's own Matter device can't be
  used in an activity"). The hub refuses the device as an activity member.
  A Matter reference the hub already holds passes through untouched and
  never asks for power rows.
- The Matter device (class `matter`) belongs to the hub. A restore never
  creates it: it asks the destination hub for the device (after the erase
  of a replacing restore), keeps the activities' references to it when the
  hub has it, and skips and reports them when it does not. A backup reads
  only its button names and bindings. Debug wire dumps mask the hub's
  Matter pairing reply (family `0x81`), as they mask the MQTT broker setup.

### Changed

- Every lost hub session logs one INFO line: the reason (the hub closed
  the connection, a socket error by name, a failed send, or the hub
  closing its session), how long the connection lasted and how long ago
  the hub last sent data. A hub that dials in while its old session still
  looks alive logs the old one at WARNING. Each session ends with exactly
  one line. The transport's `get_bridge_stats()` includes
  `hub_connection_age_s`.
- The shared hub listener and the app's UDP listener take a new port once
  no hub is registered on them, so an application can change those ports
  without restarting its process. A listener in use keeps its port, since
  the hubs were told to dial back to it.

## 0.2.6 (2026-10-28)

Changes since `sofabaton-x-v0.2.5`. Backward-compatible additions and
fixes; applications can use `sofabaton-x>=0.2.6,<0.3`. Every write now
ends with the cheapest remote sync that reaches the remotes, activities
and devices read and write their icon (and X2 color), and X2 devices
gain IR emitter routing. Wifi Devices can test that presses reach the
consumer, and X2 Wifi commands can be URL records.

### Changed

- Every write now ends with the cheapest remote sync that brings it to the
  remotes, instead of a full rebuild (X1 about 30 seconds, X1S about a
  minute, X2 about 4.5 minutes) or no sync at all. Three syncs exist: a
  per-item sync (the remotes re-read one device or activity, seconds), the
  X2's order-only sync (the device and activity lists, about 10 seconds)
  and the full sync. Measured on all three models:
  - device and activity renames, and on the X2 deletes, reach the remotes
    on their own and send nothing;
  - content changes (commands, favorites, bindings, membership, macros,
    inputs) end with a per-item sync of each changed device or activity;
  - a create (device, activity, Wifi Device) ends with the order-only sync
    and per-item syncs of the new device and the activities it is used in
    on the X2, and with the full sync on the X1 and X1S;
  - a delete through `remove_device()` / `remove_activity()` ends with the
    full sync on the X1 and X1S, which list a deleted entity until then,
    and per-item syncs of the activities it cascaded into on the X2;
  - X2 reorders end with the order-only sync (set the engine's
    `order_sync_form` to `"full"` for the old trigger); X1 reorders send
    none (its remote takes a new device or activity order on its own;
    `"full"` restores the trigger there too); the X1S keeps the full sync.
  A per-item or order-only sync the hub does not acknowledge falls back to
  the full sync. The engine gains `sync_remotes_after_write(created=,
  touched=, deleted=)` and `sync_remote_entity(entity_id)`.
- `sync_device()` and `sync_activity()` end with that per-item sync, once
  per entity (a favorite or keymap write's own sync counts). Before,
  they sent no remote sync, so a renamed command, a favorite added on an X2
  or a membership change reached the remotes only with the next full sync.
- A write batch defers per-item and order-only syncs too and sends the
  cheapest covering set when it closes: the full sync if any write asked
  for one, otherwise the order-only sync first, then one per-item sync per
  entity (none for an entity a later write in the batch deleted). The engine's `end_write_batch()` summary gains
  `remote_sync_kind` (`"full"`, `"order"`, `"item"` or None) and
  `item_syncs`; the facade's `BatchOutcome` is unchanged.
- The X2's recommended firmware floor is now 9, the firmware URL Wifi
  records and the order-only and per-item syncs were validated on:
  `firmware_outdated` is true for an X2 below it. The supported floor
  (`firmware_unsupported`) is unchanged.
- A new X2 IR device (`add_device(name, "ir")`) now sends its IR from all
  of the hub's emitters, the built-in one and both IR ports (routing
  `00 00 07`), as the Sofabaton app's database create does. It used to be
  the built-in emitter only (`00 00 01`), so a device created here never
  fired from a port cable.

### Added

- `Device.emitters`: an X2 device's IR emitter routing, the record's
  three bytes `(a, b, c)` (decode with `EmitterRouting.decode`); None on
  the X1 and X1S.
- `sync_device()` changes an X2 device's IR emitter routing: edit
  `device.extras` (`{"a", "b", "c"}`) in the bundle, or use
  `edits.set_device_emitters(bundle, device_id, routing)` with an
  `EmitterRouting`. It rides the same record write as a rename (no remote
  sync: the hub updates the remotes itself). The sync refuses a routing
  change on the X1 and X1S, one with no emitter left, one that changes
  the RF-button byte, and a hub mix other than all, built-in, port 1 or
  port 2 (a mix already on the record may stay). Commands sent to the
  device follow the routing; one-shot plays (`play`) use the hub's
  emitters whatever it says.

- `Activity.icon` / `Device.icon` (the hub's icon id) and
  `Activity.color_id` / `Device.color_id` (the X2 palette id, `0` when none
  was picked, `None` on other hubs). Both are `None` when the record is not
  cached.
- `edits.set_activity_appearance()` / `edits.set_device_appearance()`.
  `sync_activity()` / `sync_device()` write an icon or color change in the
  same record write as a rename, after checking it against the hub line:
  icons 1-25 on the X1, 1-16 on the X1S, 1-45 on the X2; colors 1-12, X2
  only. A document's icon and color reach the hub through `sync_hub()`,
  created entities included. Until a bench shows the remotes pick an icon
  change up on their own, it ends with a per-item remote sync.
- `add_device()` / `add_activity()` take `icon` and `color_id`, and
  `validate_appearance(hub_version, icon=, color_id=)` checks a pair against
  the hub line without touching the hub (a `ValueError` names the reason).
- `WifiDeviceSpec.icon` and `WifiDeviceSpec.color_id`: the managed Wifi
  Device's icon and X2 color. `deploy_wifi_device()` writes them with its
  first update and `update_wifi_device()` with its head commit; `None` (the
  default, and what older stored specs read as) keeps what the hub has.
- `RemoteSyncInProgressError`, a `HubRejectedError`: for a few seconds after
  a remote-sync trigger the hub still takes writes, then it refuses them
  (STATUS_ACK 0x04) until its remote has the update (about a minute on the
  X1S, up to a few minutes for an X2 full sync). A write refused that way
  within 5 minutes of this proxy's own trigger raises this error instead of
  a bare `HubRejectedError`, and a sync reports it as
  `SyncResult.reason == "remote_syncing"`. Nothing waits or retries: wait
  until the remote is done, then write again.
- `EmitterRouting`: the X2's per-device IR emitter routing, the three bytes
  after the `0xFC` at tail[18] (`DeviceConfig.extra_a/b/c`). It decodes the
  hub's choice (`all`, `builtin`, `port1`, `port2`, or `custom` for another
  mix, kept as it is), remotes 1-5 and repeaters 1-4 (`all`, `builtin`,
  `port`), and changes one of them at a time with every other bit kept.
  Bench-validated on the X2: commands sent to a device follow it; one-shot
  plays (`play`) use the hub's emitters whatever it says.
- `ir_emitter_status(refresh=True)` (X2): the paired remotes and repeaters
  a device's IR can be routed to, with their online state, as an
  `IrEmitterStatus` of `IrEmitterDevice` rows (the hub's own emitters and
  both IR ports are always available, so they are not read). A refresh
  asks the hub for its paired-device list after it polls its devices (a
  few seconds); `refresh=False` returns the last read without asking.
  `None` on the X1 and X1S.
- `probe_wifi_delivery(deployment, arrived=, timeout=10.0)` presses slot 1
  (`WIFI_PROBE_COMMAND_ID`) of a deployed Wifi Device over the hub
  session and waits for `arrived`, an awaitable the consumer completes
  when its own listener, webhook or MQTT subscription sees that press.
  It returns a `WifiDeliveryProbe` (`sent`, `delivered`, `latency_s`). A
  press that was sent but never arrived means the hub cannot reach the
  consumer: a firewall, a VLAN, a wrong address or port, or a broker the
  consumer does not share. Inside `batch_writes()` it runs before the
  batch's remote sync.
- `hub_mqtt_status()` and `set_hub_mqtt_broker(host=, port=, username=,
  password=)` (X2): whether the hub reports a connected MQTT broker
  (`None` when it does not answer), and pointing it at a broker, which
  returns whether the hub connected. The hub cannot report which broker
  it uses, so a broker set here replaces the old one for good. The
  password is never logged.
- `NetworkCommand.url(url=, method=, headers=, body=)` and
  `NetworkCommand.is_url` (X2): a `wifi_ip` command stored as a URL
  record (code type 0x21), the way the Sofabaton app writes X2 Wifi
  commands. The hub requests the URL itself, `http` or `https` (it checks
  no certificate), with GET, POST or PUT, ordered header pairs and a
  body. A `wifi_ip` command read from the hub decodes either kind; a
  `url` field names a URL record.

### Fixed

- A Wifi Device's in-place deploy rewrote its head record with the TV icon;
  it keeps the device's icon now, as it already kept the color.
- An X1 activity rename rewrote the activity with the TV icon; it keeps the
  activity's icon now.
- X2 `find_remote()` addresses the remotes actually paired with the hub,
  read from its paired-device list (once, when none is cached), instead of
  a fixed target that only reached the first remote slot.
- The X2 paired-device list is decoded per row type (remote, repeater,
  single-button RF device); the remote target it caches was built from the
  row count byte and addressed nothing. The rows are available from the
  engine's `x2_paired_devices()`.
- `validate_hub_bundle_for_model` accepts macro delay rows whose unused
  device byte is 0, the way the SofaBaton app on iPad writes them (the
  Android app and this library write 0xFF). One such delay in any activity
  failed the whole bundle with `device_id: must be between 1 and 255`, so
  every edit validated against that hub's bundle was refused. A command
  step with device 0 is still rejected.

- Devices and activities keep their color (X2) and Bluetooth link mode
  through every record rewrite and through backup and restore. A rename,
  an IP edit, a Wifi Device update or a restore rebuilt the record with
  zeros in tail bytes 22-23, which reset a color picked in the app and
  could change how the hub links a BLE device. `DeviceConfig` gains
  `color_id` and `bt_mode`, and the backup device block gains the matching
  `color_id` and `bt_mode` fields. Older backups restore as before. X1
  records have no such bytes and are unchanged.
- RF devices (433 MHz and 315 MHz) are recognized: their class codes
  (`0x1D`, `0x1E`) map to `rf_433mhz` and `rf_315mhz`. Before, an RF
  device came out class-less, so a backup kept only its command labels
  (no signal data) and any restore containing it was refused, a whole-hub
  restore included. Backups now capture each RF command record and
  restore replays it. A backup taken before this release still holds no
  RF signal data: take a new one. Restore also classifies a device block
  that has a class code but no class name.
- Restore writes a macro that does not fit one frame (more than 18 steps
  on the X1S and X2, 21 on the X1) as several pages, the way the app does.
  Before, such a macro stopped the device or activity restore at that
  macro, and a whole-hub restore with it; `sync_device()` had the same
  limit for device macros. `device_create.build_macro_steps()` returns the
  paged write; `build_macro_step()` stays the single-page form.

## 0.2.5 (2026-10-17)

Changes since `sofabaton-x-v0.2.4`. Backward-compatible additions and
fixes; applications can use `sofabaton-x>=0.2.5,<0.3`. This release is
mostly about display order: restores, creates and shortcut edits now
keep the order the user sees on the remote, and the X2 remote picks up
reorders.

### Added

- `AsyncXProxy.cache_generation` (a pure state read of the cache
  generation, which moves whenever the cache may have changed) and
  `AsyncXProxy.peek_snapshot()`, the `snapshot()` projection for an
  observer: it does not count as handed out, so the next write still
  announces its move with `snapshot_changed`. Together they let a
  consumer keep a cache version current (the server's `HubView.cache`)
  without holding back the events other consumers rely on.

### Fixed

- X2: `reorder_devices()`, `reorder_activities()` and a Wifi Device deploy
  without references send the X2's own remote-sync trigger. They sent the
  X1/X1S trigger (`0x0064`), which was never seen to start a sync on the
  X2. They now send the all-remotes broadcast that `resync_remote()`
  already uses. X1 and X1S are unchanged.
- `restore()` gives the restored devices and activities the backup's
  display order. The hub numbers what a restore creates itself (an erased
  X1 put everything in id order), so a backup in any other order came back
  reordered. Existing devices and activities keep their order; restored
  entities follow them in the backup's display order. On an empty hub,
  this reproduces the backup's order. The restore writes each list's
  order only when needed. `restore_hub_bundle()` reports what it did
  under `display_order`.
- `restore()` sends its one remote-sync trigger after everything it
  writes, a replacing restore's hub name included. It went out after the
  devices and activities, so the remotes started syncing while the
  restore was still writing. `restore_hub_bundle()` holds its trigger in
  the caller's write batch when one is open, and opens its own otherwise.
- X1S and X2: adding a favorite keeps the activity's shortcut order and
  puts the new favorite last. It rewrote the order as plain id order,
  which undid a custom order and could drop shortcuts with a higher id.
- `restore()` and `restore_activity()` put an activity's shortcuts
  (favorites and macro shortcuts) back in the backup's order on every
  hub; this was done on the X1 only. An activity with macro shortcuts and
  no favorites gets its order written too.
- New devices and activities go last in the display order:
  `add_device()`, `add_activity()`, `deploy_wifi_device()` and a merging
  `restore()` write the order after the create when the hub did not
  already put them there. The X1S kept a created device unpositioned (or
  tied with another one), and a later delete then shifted the whole list.
- Updating a Wifi Device that removes commands also updates the device's
  command display order, as editing any other device does.
- X1: writes that rewrite an activity's shortcut order (`sync_activity()`,
  Wifi Device deploys and updates, `restore()`) leave out ids that no
  favorite or macro holds any more, and write a refused order once more
  from a fresh read. The X1 keeps the order slot of a macro removed by its
  key delete and refuses an order that lists that id again (status
  `0x06`): a `sync_activity()` that removed a macro and then a favorite
  failed although both had landed, and every later order write failed the
  same way.
- `add_device()` reads the new device's idle behavior, so the cache and
  `snapshot()` have it without a device refresh.
- A committed device or activity catalog forgets what the cache held for
  every id it no longer lists, and a create forgets what the cache held for
  the id the hub hands out. The hub reuses freed ids: an activity the hub
  removed on its own (its last member deleted) kept its cached shortcut
  order, and the next activity created with that id showed it.
- `sync_device()` adding or removing commands keeps the device's cached
  command display order in step with the order it wrote. It wrote a new
  order to the hub but kept the one it had read before.

## 0.2.4 (2026-10-10)

Changes since `sofabaton-x-v0.2.3`. Backward-compatible additions and
fixes; applications can use `sofabaton-x>=0.2.4,<0.3`. Applications
upgrading from older releases should also read their migration notes below.

### Added

- A manual local address per hub: `local_address=` on `AsyncXProxy` and
  `X1Proxy`, `HubConfig.local_address`, and `set_local_address()` to change
  or clear it while running. `local_address_is_manual()` tells the two
  apart. It is what the hub is told to connect back to.
- Internal planning and record handling for X2 HTTP/MQTT Wifi Device
  replacement, including moving activity references between device classes.
  The Home Assistant integration provides the delivery-switch workflow;
  this does not add a transport-switch method to the public async facade.

### Fixed

- The app connects again to a hub whose advertised MAC is not the one the
  app names in its `CALL_ME`. In 0.2.3 a `CALL_ME` hint that matched no
  registered proxy was ignored, which broke hubs added by IP (their TXT
  record carries a synthetic MAC) when the app sent the hub's real MAC: the
  app listed the hub and the connect timed out, with
  `[DEMUX] CALL_ME ... ignored (no proxy match, ...)` in the log. The MAC
  the hub reports in its banner is now accepted as a hint too, and an
  unknown hint is only refused when more than one proxy is registered (one
  proxy cannot be the wrong hub). Every routed `CALL_ME` now logs the hint
  it carried.
- Multi-homed hosts: when OS routing picks a source address that is not on
  the hub's subnet while another local address is (source-based policy
  routing, for example), that address is advertised in `CALL_ME`, mDNS and
  Wifi callbacks, and outgoing packets are sent from it. Hosts where OS
  routing already picks the right address behave as before. Contributed by
  @jkoelker.

## 0.2.3 (2026-10-02)

Changes since `sofabaton-x-v0.2.2`. This release is mostly fixes from a
whole-codebase review: hub writes that failed or were reported wrongly,
backup and restore safety, and cache consistency.

### Upgrade notes

- Update dependency pins to `sofabaton-x>=0.2.3,<0.3` after reviewing
  the compatibility change below. Package-root exports are unchanged;
  the async facade removes two compatibility delegates.
- **`AsyncXProxy.restore_device()` and `restore_activity()` are no longer
  available.** These delegates bypassed the facade's exclusive hub hold,
  read-back and snapshot events. Use `await proxy.restore(bundle)` with
  a `hub_bundle` document instead; `backup(device_ids=[...])` creates a
  device-only bundle. A per-entity backup document is not a `hub_bundle`
  and cannot be passed directly to `restore()`. The synchronous engine
  methods remain reachable through `proxy.sync`, an internal API whose
  callers must provide their own coordination. Review this migration
  even when upgrading from 0.2.2.
- **New and changed names must fit the hub.** Document applies and
  `sync_device()` / `sync_activity()` now refuse a new or changed device
  or activity name the hub cannot store, with the same rule as bundle
  validation: at most 30 characters (UTF-16 code units), and only plain
  ASCII letters, digits and spaces on an X1. X1S/X2 validation accepts
  letters, digits and combining marks from any script plus ASCII
  punctuation, but not emoji. Document applies previously allowed 64
  characters, and entity syncs did not enforce the name rules. Names the
  baseline already holds pass unchanged.
- **A bundle in which one activity references another activity is
  refused** (an activity's macro, button binding or favorite pointing at
  a different activity), before anything is written. The official app
  never creates these. An activity may still reference its own id.
- `BatchOutcome.remote_sync` gains the value `"skipped"`: writes asked
  for a remote sync but the caller passed
  `batch_writes(send_remote_sync=False)`. It was reported as
  `"not_needed"`. Code that switches on the literal should handle the
  new value.
- `RestoreResult` gains `partial_device_ids`, `hub_name` and
  `hub_name_restored`; `from_engine()` populates them and `to_dict()`
  includes them. `wrote_nothing` is now false when a failed restore left
  a half-made device behind.
- `sofabaton.protocol_const` (not a package-root export) drops
  `FAMILY_STATUS_ACK` and `group_known_opcodes_by_family()`; its
  `__all__` lists more of the opcode and idle-behaviour constants.

### Added

- `AsyncXProxy.apply_external_activity_state(activity_id)` is on the
  facade (it was engine-only). It feeds an activity change learned
  outside the hub session, such as the X2's MQTT activity topic
  (`None` for powered off): the state flips and `activity_changed`
  fires at once, the session's own refresh reconciles afterwards, and
  `send()` and the activity controls are held until the hub reports
  ready (at most 60 seconds). Returns `False` when nothing was applied.
  The library still carries no MQTT client; the consumer subscribes and
  checks the payload.
- `AsyncXProxy.hub_info(cached_only=True)` returns what the session
  already knows without reaching the hub (`known=False` when nothing is
  known yet). Status pages can use it without waiting on a busy hub.

### Fixed

Hub writes and sync:

- Wifi command and device names outside Latin-1 (accents, Cyrillic, CJK,
  emoji) were garbled on the X1S and X2. They now arrive intact.
- A Wifi Device sync could delete the wrong favorites, because it
  resolved deletes against favorite ids left over from an earlier run.
- X1: a favorite added through a Wifi Device could show as an empty last
  row on the physical remote. Syncs and restores now rewrite the
  quick-access order with every favorite and macro, which also repairs
  affected activities. Adding a favorite after a timed-out order read no
  longer rewrites the order table with only that favorite.
- X1S/X2: favorites for command ids 224 and up failed to write. Favorite
  writes now stop at command id 199, the hub's limit.
- X1S/X2: writing an activity whose row was not cached used the X1 layout.
- Writes sent while the hub was still streaming a list could be dropped
  by the hub and time out (on the X1S, 20 out of 20 under steady list
  reads). A waiting write now goes ahead of queued reads, and identical
  queued reads are merged.
- A device sync's idle-behaviour step could make the hub drop the next
  power-macro page (X1S). Idle-behaviour writes now wait for their
  acknowledgement.
- An interrupted macro read corrupted every later macro read for that
  activity.
- A failed or interrupted list read could leave a flag set that stopped
  later refreshes from ever loading that data.
- A failed keymap read was treated as "no favorites", and writes then
  acted on that. Activity writes now take no action after a failed read.
- The hub rejecting an activity rename, or the first page of an inputs
  write, was reported as success.
- Deleting a device was reported as failed although the hub had deleted
  it.
- A device's inputs read could return an incomplete page as if it were
  complete.
- X1S/X2: an odd byte in a device name could make every device refresh
  incomplete.
- Hub names with Chinese characters were written in one encoding and
  read back in another. Hub names are now read as GB2312.
- Idle behaviour (auto power-off) of a deleted device showed on a new
  device that reused its id, and after an erase.
- When the hub reused the id of a deleted activity or device, the old
  entity's keymap, favorites order and macros could show on the new one
  until a full refresh.
- Renaming an activity could drop the cached commands of devices whose
  power macros had been read.
- While the official app was connected, its traffic could be misread and
  rename cached devices to "Virtual HTTP" with a bogus button.
- Long-press-only button bindings (nothing on the short press) were
  dropped from backups and restores.
- A Wifi command with fields the hub cannot store failed halfway through
  a sync instead of being refused up front.
- Hub names in discovery could be cut in the middle of a character.
- The official app could not find the proxy on networks that are not a
  /24. With several hubs, its connection could be routed to the wrong hub.
- After the hub reconnected, the bridge could drop the new connection.
  After a network error, the listener could stop accepting the hub's
  connections.

Backup, restore and erase:

- A hub that refused the erase was treated as erased.
- A device deleted outside the library broke whole-hub backups.
- A failed restore that had written to the hub did not tell the remotes
  to sync, so they kept the old configuration.
- A restore that left a half-made device behind reported "hub unchanged".
- Expanded restore preflight checks device payloads and activity
  references before a replacing restore erases the hub, so an invalid
  bundle is refused before destructive work starts.
- A successful `restore(bundle, replace=True)` now applies the bundle's
  nonempty hub name. An additive restore keeps the current name. Check
  `hub_name_restored` separately: a refused rename is reported as `False`
  without changing a successful entity restore to a failure.
- Backups and restores read the whole device or activity list again for
  every entity, which made them much slower.
- Exporting the cache or taking a backup could fail with "dictionary
  changed size during iteration".
- A backup of an empty device selection became a backup of the whole hub.
- A raising progress callback could break `restore()`.
- A resumed apply always stopped with "entity diverged" for an entity
  the apply itself had created, and could create a device or activity a
  second time.

Facade and API:

- Concurrent facade writes could interleave. Exclusive hub operations
  now queue; cancelling an awaiting task keeps the hub held until the
  in-flight engine call finishes, then propagates cancellation. It does
  not interrupt or roll back writes already sent. Creates reported as
  failed are checked against the hub before deciding whether they landed.
- The official app could take the hub in the middle of a restore or apply.
- `SyncResult` after a failure reported `total_steps=0` and dropped the
  counts of what had landed.
- An async `on_state` callback could lose the final apply record.
- Validation grandfathering let an edit add new dangling rows.
- The default long label overflowed for 26 to 30 character slot labels.
- `find_remote()` overwrote the engine's hub version.
- The facade now pauses reconnects for five minutes when the hub
  announces a firmware update, matching the Home Assistant integration.
- The CLI printed a success line after a refused hub rename.
- Every log record claimed to come from `hub_logging.py`; records now
  name their own module. Frame-handler errors were logged only at DEBUG,
  surfacing as unexplained timeouts; they are now logged once at WARNING.

## 0.2.2 (2026-09-25)

Changes since `sofabaton-x-v0.2.1`.

### Upgrade notes

- Update dependency pins to `sofabaton-x>=0.2.2,<0.3` after reviewing
  the changes below. This patch release adds optional fields and button
  constants without removing or renaming public methods or changing
  required arguments. Catalog ordering is corrected as described below.
- `activities()` and `devices()` now return display order. If your
  application needs ID order, sort explicitly by `activity_id` or
  `device_id`. Their `to_dict()` results gain `sort`; status and identity
  dictionaries gain the firmware fields below.
- The firmware verdicts are advisory in the library. Applications should
  block configuration editing when `firmware_unsupported` is true and
  suggest an update when only `firmware_outdated` is true. Neither the
  library nor the server API automatically enforces these verdicts.
- Consumers upgrading from 0.2.0 must also apply the
  [0.2.1 payload migration](#021-2026-09-22); consumers on 0.1.x also need
  the [0.2.0 migration](#020-2026-09-16).

### Added

- **X2 on-screen number keys.** `ButtonName.NUM_0` through `NUM_9`,
  `NUM_DASH` and `NUM_ENTER` identify the X2 keypad. Keymap reads now
  retain these bindings, and bundle validation accepts them for X2
  device/activity edits and restores while rejecting them for X1/X1S.
  `X2_NUMPAD_BUTTON_CODES` lives in `sofabaton.protocol_const`; it is
  not a package-root export.
- **Firmware floor verdicts on `HubStatus` and `HubInfo`.** Both expose
  `firmware_version`, `firmware_min_supported`, `firmware_unsupported`
  (the hub's firmware is below the supported floor: older firmware can ACK
  writes and silently drop them, so a client should block its write
  surfaces) and `firmware_outdated` (below the recommended floor: ask for
  an update, block nothing); `HubInfo` also carries
  `firmware_min_recommended`. They apply the existing
  `MIN_SUPPORTED_FIRMWARE` / `MIN_RECOMMENDED_FIRMWARE` tables to the
  banner, classified the way the engine classified the hub. The verdict
  flags stay `False` without a known version and hub line; unavailable
  version/floor values are `None`. Existing fields retain their meanings;
  `to_dict()` includes the new fields.
- Debug logs identify unrecognized keymap button codes that are omitted
  from the modeled button list, including currently unmodeled X2 power keys.

### Fixed

- **`activities()` and `devices()` now list in the hub's display order**
  (the stored sort byte that `reorder_activities` / `reorder_devices`
  write, rows without one after them by id), the order the physical
  remote, the app and the Home Assistant integration's remote entity
  show. Both were sorted by id, so a hub whose activities or devices had
  been reordered came out in the wrong sequence. `Activity` and `Device`
  gain a `sort` field (`0` when the record carries none); `to_dict()`
  includes it. Callers that relied on id order should sort by
  `activity_id` / `device_id` themselves.

## 0.2.1 (2026-09-22)

Changes since `sofabaton-x-v0.2.0`. This patch release includes a public
return-type correction; review the migration below even if you already
use 0.2.0.

### Migration from 0.2.0

**`AsyncXProxy.read_payload()` no longer treats every command as IR.** Its
return type is `CommandPayload | None`, where `CommandPayload` is the union
of `IrPayload`, `NetworkCommand` and the new `CommandRecord`.

- IR/RF bodies of at least 10 bytes remain `IrPayload`.
- Decodable `wifi_ip`, `wifi_roku`, `wifi_hue` and `wifi_sonos` bodies are
  `NetworkCommand`, preserving their opaque `trailer_hex` bytes.
- Bluetooth, `wifi_mqtt`, undecodable network bodies and other bodies
  shorter than 10 bytes are `CommandRecord`. Previously Bluetooth/MQTT
  records could appear as `None`, and network records as misleading IR.
- An unknown class with a body at least 10 bytes long falls back to
  `IrPayload`; no stored body still returns `None`.

Check the type before accessing `kind`, `descriptor`, `carrier_hz` or
calling `play()`. All three payload types expose `blob`, `hex`, `to_dict()`
and `to_command_row()`:

```python
from sofabaton import IrPayload

payload = await proxy.read_payload(device_id, command_id)
if payload is None:
    print("No stored payload")
elif isinstance(payload, IrPayload):
    print(payload.kind, payload.carrier_hz)
else:
    print(payload.device_class, payload.hex)
```

`edits.add_command()` and `edits.set_command_payload()` accept
`CommandRecord` when its class matches the target device. Passing an
`IrPayload` to a Bluetooth device is now refused. `NetworkCommand.to_dict()`
includes `trailer_hex`; `from_dict()` accepts it, defaulting to empty for
older documents. `NetworkCommand.hex` is also available.

`WifiDeployment.target` is now optional: it is `None` for MQTT deployments.
Check `deployment.transport` before using HTTP target fields. Stored HTTP
deployments without a transport field continue to load as HTTP.

### Added

- **X2 MQTT Wifi Devices:** `deploy_wifi_device(spec, transport="mqtt")`
  creates a `wifi_mqtt` device without a callback host or port. The hub
  publishes presses to `<MAC>/up` on the broker configured in the Sofabaton
  app; the consumer must subscribe. The library does not connect to MQTT.
- **Slot assignments in managed Wifi Devices:** `WifiSlotSpec` accepts
  `favorite`, `button`, `long_press`, `activities` and `input_activity_id`.
  `snapshot_from_spec()` derives favorites, device/activity button bindings,
  memberships and activity inputs. Deploy applies references after creating
  the device; update writes them in place. Removal is based on references
  owned by the previous spec. Removing a spec-owned activity membership
  also makes the hub drop that device's other rows in that activity.
- `WifiDeviceSpec.has_references`, `without_references()` and
  `WifiUpdateDeclined.reason == "activity"` for missing activities.
  `input_slots_from_spec`, `BINDABLE_BUTTON_CODES` and transport constants
  live in `sofabaton.wifi_device`; they are not package-root exports.
- **Command removal:** `sync_device(..., allow_command_removal=True)` and
  `build_device_sync_plan(..., allow_command_removal=True)` delete omitted
  commands, let the hub cascade references and rewrite display order once.
  Both default to refusing removals.
- `RestoreResult.erased` records whether a replacing restore wiped the hub.
  `wrote_nothing` is false after an erase even if no entity was restored.

### Fixed

- On-demand reads wait while backup, restore, erase, refresh or a
  configuration write holds the hub, avoiding requests between write pages.
  A replacing restore holds it across both erase and rebuild. Complete
  cached reads still work; a wait that times out raises `FetchTimeoutError`.
- Input edits now enable inputs on an unconfigured device, append new
  entries to its existing inputs page and verify by reading it back.
  **Existing input removals/reorders remain unapplied**, even when sync
  reports success, because activities address inputs by position.
- An empty button-binding reply no longer incorrectly rejects the next
  inputs request, which could hide configured inputs and stall later reads.
- Managed Wifi Device writes now end with one physical remote-sync trigger,
  after every write. `update_wifi_device()` sent none, an MQTT deploy sent
  none, and an HTTP deploy with slot assignments sent its trigger after the
  create and then kept writing. An update that writes nothing sends none;
  inside `batch_writes()` the trigger is coalesced with the batch's own.
- Managed MQTT updates preserve the hub's `wifi_mqtt` head/class and icon
  when changing name or brand. A missing cached head fails the step rather
  than constructing an HTTP callback head.
- Every `AsyncXProxy` write reads back what it changed before it returns,
  so the cache matches the hub afterwards. The engine's one-shot writes
  (favorites, memberships, device removal, the create pipelines) drop the
  tables they invalidate and leave the re-read to their caller; the facade
  had no such step, so a `deploy_wifi_device()` with slot assignments left
  its activities reporting zero favorites while still `complete`. A device
  write that renames, re-codes or deletes a command also re-reads every
  activity naming that device. Progress reports carry a new `reading_back`
  phase. An entity that cannot be read back is invalidated (it reads as
  not fetched) rather than failing the write.
- X1 favorites order. The X1 keeps the quick-access order slot of a
  favorite that a cascade removed (a device delete, a membership removal)
  and hands the freed id out again, and `command_to_favorite()` wrote the
  stale slot back next to the new one, so one id came to hold several
  slots and the table grew on every cycle. The order table is now read
  with one slot per id, the X1 add no longer writes the stale slot back,
  and ids naming neither a favorite nor a macro are left out of the
  activity projection once both tables are read. `delete_favorite()` waits
  30 s for the key-delete ack (was 12 s): the X1 answers after a
  consistency sweep, 21 s with 11 devices, and the timeout skipped the
  order rewrite that follows. The X1S cleans its own table; the X2 was
  not checked.

Hardware coverage and remaining limits are recorded in the
[live-hub notes](../docs/protocol/live-hub-testing.md). These changes do not
make writes atomic or add rollback after a partial failure.

## 0.2.0 (2026-09-16)

`AsyncXProxy` now provides typed reads, status, events and configuration
editing so applications can use the supported facade for common hub
operations. This release also brings IR learning and conversion, managed
callback devices, whole-document editing, and connection/recovery fixes
that had not previously reached PyPI.

**Breaking changes from 0.1.x:** the migration guidance below uses 0.1.5
as its baseline. Before 1.0, minor releases may change the public API;
pin to `sofabaton-x>=0.2,<0.3` until ready to adopt the next minor version.

### Breaking changes and migration

**Catalog reads return typed objects.** `activities()` and `devices()`
now return lists of `Activity` and `Device` objects, sorted by ID, instead
of dictionaries keyed by ID. `commands()`, `buttons()`, `macros()` and
`favorites()` return lists of typed objects instead of dictionaries.
Use attributes for fields and `.to_dict()` when you need a dictionary.

```python
# 0.1.x
activities = await proxy.activities()
for activity_id, activity in activities.items():
    print(activity_id, activity["name"])

# 0.2.0
for activity in await proxy.activities():
    print(activity.activity_id, activity.name)
```

`current_activity()` still returns a dictionary or `None`.

**Reads can raise typed errors.** A read that needs hub traffic raises
`HubBusyError` when the official app owns control, `HubNotConnectedError`
when disconnected, or `FetchTimeoutError` when the reply does not arrive.
They inherit from `RuntimeError` or `TimeoutError`, so handlers for those
base classes continue to work. Cached reads can still work in observe mode.

**Sync uses typed progress and results.** For `sync_activity()` and
`sync_device()`, replace `progress_callback=` with `progress=`. The callback
receives one `WriteProgress` object instead of keyword arguments. The
return value is a `SyncResult`, so use `result.ok` instead of
`result["status"] == "success"`.

```python
def on_progress(event):
    print(event.to_dict())

result = await proxy.sync_activity(
    baseline=snapshot.bundle,
    edited=edited_bundle,
    activity_id=activity_id,
    snapshot_id=snapshot.snapshot_id,
    strict=True,
    progress=on_progress,
)
if not result.ok:
    print(result.failed_at)
```

Sync requires a complete, editable snapshot of the target. Refresh the
target before editing if needed. Pass the snapshot's `snapshot_id` to
reject changes based on an outdated revision. Handle
`SnapshotIncompleteError` and `SnapshotOutdatedError` as well as checking
`result.ok`. A disconnected hub or an app-held hub now raises
`HubNotConnectedError` or `HubBusyError` instead of returning an
`"unavailable"` result. See the [editing example](examples/edit_activity.py) for the
snapshot, preview and apply flow.

The live preflight compares selected bindings, macros and favorites; it
does not detect every outside edit. `strict=True` also refuses an unreadable
or incomplete preflight; the default is `False`. Neither setting makes a
write atomic or rolls back a partial result.

**Initial catalog sync is enabled by default.** `AsyncXProxy(...)` and
`AsyncXProxy.from_config(...)` now read hub identity, devices and activities
when the hub connects. Pass `initial_sync=False` if your application owns
that work. `AsyncXProxy.wrap(...)` still defaults to `initial_sync=False`.
Use `wait_until_ready()` to wait for the automatic sync and check its
boolean result before using the catalogs.

**Write methods raise on failure.** `set_hub_name()` and
`reorder_activities()` now return `None` on success. Remove checks that
treat a falsey return value as failure; handle the documented exceptions
instead. Sync and restore retain explicit result objects whose `.ok`
must be checked.

**Several engine delegates are no longer exposed on `AsyncXProxy`.** Use
the facade operations below. These are migration paths; argument and
return types can differ from the old methods.

| Removed facade delegate | Migration path |
| --- | --- |
| `get_banner_info()` | `hub_info()` returns a typed `HubInfo`. |
| `backup_hub_bundle()` | `backup()` returns a bundle. |
| `restore_hub_bundle()` | `restore(bundle)` returns a `RestoreResult`; use `replace=True` when replacing the hub configuration. |
| `erase_configuration()` | `erase()`. |
| `create_activity()` | `add_activity(name)` returns the new activity ID. |
| `delete_device()` | `remove_device(device_id)`. |
| `play_ir_blob()` | `play(payload)` accepts an `IrPayload` or bytes. |
| `request_ir_command_dump()` | `read_payload(device_id, command_id)` returns an `IrPayload` or `None`. |
| `persist_ir_blob()` | Apply `edits.add_command()` to a bundle, then `sync_device()`. |
| `command_to_button()` | Apply `edits.bind_button()` to a bundle, then `sync_activity()`. |
| `command_to_favorite()`, `delete_favorite()`, `reorder_favorites()` | Apply `edits.add_favorite()`, `edits.remove_favorite()` or `edits.reorder_favorites()` to a bundle, then `sync_activity()`. |
| `add_device_to_activity()` | Edit activity membership in a bundle, then `sync_activity()`. |
| `create_wifi_device()` | Use `deploy_wifi_device(WifiDeviceSpec(...))` for managed callback devices. For generic network devices, use `add_device()` plus `NetworkCommand`/edit helpers, or `restore(bundle)` for complete provisioning. |

The [library README](README.md) documents the current facade and its
exceptions. Direct engine access through `.sync` is internal and has no
compatibility guarantee.

### Added

- **Hub configuration:** `HubConfig` accepts manual addresses, library
  discovery results, foreign mDNS advertisements and dictionaries.
  `is_proxy` identifies proxy advertisements; `AsyncXProxy.from_config()`
  creates the connection from the record.
- **Status and identity:** `status()` returns `HubStatus`, including
  connection state, control mode, running activity and catalog readiness.
  `hub_info()` returns typed banner information. `Device` includes power
  state as of the last devices fetch, device class and idle behavior.
- **Events:** `events()` yields typed `HubEvent` objects for activity,
  connection, mode, catalog, snapshot and OTA changes. Consumers have
  bounded queues; dropped events are counted in `events_dropped` and
  visible as sequence gaps. Existing `on_*` callbacks remain available.
- **Catalog readiness and refresh:** automatic initial sync reads hub
  identity, devices and activities. `wait_until_ready()` reports completion;
  `activities(refresh=True)` and `devices(refresh=True)` re-read their lists.
- **Snapshots and persistence:** `snapshot()` projects cached structural
  configuration without hub traffic. `snapshot_id` is its content revision;
  entity completeness, editability and `fetched_at` describe the cached copy,
  not guaranteed freshness. `refresh()` explicitly reads one entity or the
  whole hub, with progress and cancellation between entities. Detailed
  catalog reads, backups and write reconciliation also populate the cache.
  `export_state()` / `import_state()` carry an opaque, versioned cache
  document across restarts; the application owns storage.
- **Configuration edits:** pure helpers in `sofabaton.edits` cover names,
  bindings, favorites, command payloads and idle behavior. Entity plan
  builders preview changes before `sync_activity()` / `sync_device()` apply
  them. Facade methods also create, remove and reorder devices/activities,
  rename the hub, and perform backup, restore and erase.
- **Whole-document writes:** `build_hub_sync_plan()` previews and
  `sync_hub()` applies changes across a hub bundle, resolving negative
  placeholder IDs for new entities. `ApplyState` records progress and ID
  mappings; applications must persist checkpoints themselves. Resume has
  [known limitations](README.md#current-document-write-limitations), including
  possible duplicate creates after uncertain writes. There is no rollback.
  `batch_writes()` coalesces requested remote-sync triggers and snapshot
  notifications. An unchanged document need not trigger either; use the
  returned result to determine completion.
- **IR payloads:** `IrPayload` converts Pronto hex, raw timings, descriptive
  IR codes and stored payload bytes. `read_payload()`, `play()`, `learn_ir()`
  and `cancel_learn()` provide reads, playback and capture through the facade.
  The edit helpers save new or replacement command payloads.
- **Network commands and callbacks:** `NetworkCommand` builds HTTP, Roku,
  Hue and Sonos payloads for the edit helpers, with device-class validation.
  `deploy_wifi_device(WifiDeviceSpec(...))` creates a ten-slot callback device
  with short/long commands and supported power/input hooks;
  `update_wifi_device()` updates it while preserving generic bindings,
  favorites and memberships. Keep the returned `WifiDeployment` and handle
  `WifiUpdateDeclined` / `WifiUpdateFailed`. The application supplies the
  callback listener; `sofabaton-x-server` provides one for server clients.
  `local_address()` returns the routed local IPv4 address toward the hub.
- **Long presses:** `Button.long_press_device_id` and
  `Button.long_press_command_id` identify the held command, or are both
  `None` when absent. These fields also appear in `to_dict()`.
- **Hub release:** `stop(release_hub=True)` releases a hub for direct use
  by the official app while established sessions for other hubs remain
  connected through the shared listener.
- **CLI and examples:** the shell gains `snapshot`, `refresh`, `rename`,
  `bind`, `unbind`, `hubname` and document `apply`; `status` includes identity
  and mode. Backup, restore and IR playback use the facade. New examples
  cover [typed events](examples/watch_events.py),
  [platform discovery](examples/from_platform_discovery.py) and
  [previewing/applying an activity edit](examples/edit_activity.py).

### Fixed

- Initial sync retries after an incomplete attempt and restarts correctly
  after a quick disconnect/reconnect. An old session cannot mark a new one
  ready.
- Refused or timed-out catalog refreshes preserve the previously committed
  catalog instead of clearing it before a successful response.
- Saved state preserves activity quick-access display order, keeping the
  corresponding snapshot revision stable across export/import.
- Missing key-sort replies for supported network devices no longer leave
  them permanently incomplete and uneditable. This includes Sonos on X1.
- Cancelling a whole-hub refresh waits for the current entity read to finish
  before releasing the operation.
- Reorders fetch missing catalogs and refuse unknown device record types.
  Command creation reads an incomplete command table before allocating an
  ID, preventing accidental reuse of occupied slots after a cold start.
- Replacing restore validates the bundle before erasing. This catches
  invalid input before destructive work, but cannot guarantee hub acceptance
  or prevent a later failure. `RestoreResult` correctly carries restored
  counts, per-entity records and engine failure information. Partial restores
  are not rolled back; retrying an additive restore can create duplicates.
- X1 callback-device renames preserve the deployed address; the X1 still
  requires callback port 8060. Bulk writes coalesce remote-sync requests.
- Shared-listener shutdown takes effect promptly, and warnings for
  unrecognized hub connections are rate-limited.
- Transport monitoring handles high file-descriptor numbers instead of
  silently stalling ([#279](https://github.com/m3tac0de/home-assistant-sofabaton-x1s/issues/279)).
  The X2 external activity-state path preserves a queued acknowledgement
  refresh, avoiding unnecessary command delays
  ([#282](https://github.com/m3tac0de/home-assistant-sofabaton-x1s/issues/282)).
  Shutdown avoids closing sockets while the bridge is registering them
  ([#283](https://github.com/m3tac0de/home-assistant-sofabaton-x1s/issues/283)).
  External activity-state ingestion remains an engine-level integration
  hook; it is not a named `AsyncXProxy` method.

### Removed

- The old facade delegates listed in the migration table above. The engine
  still has those operations, but direct `.sync` access is internal.
- The CLI `addir` command and `add_ir_command.py` example. Use `IrPayload`
  with `edits.add_command()` and `sync_device()` to save an IR command.
  `testir` remains available for one-time playback.

### Packaging

- The source distribution includes this changelog, and package metadata
  links to it. Removed an obsolete source-distribution entry for an internal
  document that was not packaged.

## Earlier releases

Published versions are listed in the
[PyPI release history](https://pypi.org/project/sofabaton-x/#history).
Their source is identified by repository tags named `sofabaton-x-vX.Y.Z`.
