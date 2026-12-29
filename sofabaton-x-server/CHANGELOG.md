# Changelog

Changes to `sofabaton-x-server`, compared against its own release tags.
Protocol-library changes are recorded in the
[library changelog](../sofabaton-x/CHANGELOG.md).

## Unreleased

### Added

- The control panel's device editor puts a device's commands in a new
  order: drag a command by its handle, or use the arrow keys on it. Sync
  writes the order in one step, and the remotes follow it without a remote
  sync. Not offered on the X2's Matter device or a callback device this
  server manages.

### Changed

- **Backup → Restore** has one file picker for Sofabaton and Harmony
  backups; the panel recognizes the file by its content. A Harmony
  backup's devices go straight into the list of items to restore, with the
  Roku and Sonos addresses, the device details and the reasons for
  omissions in the list. The separate import screen is gone. The REST
  routes are unchanged.
- `GET /hubs/{hub_id}/devices/{device_id}/commands` lists a device's
  commands in the order the remote shows them (the hub's stored order,
  then the rest by id), no longer by id. The web remote's command list
  follows it instead of sorting alphabetically (Virtual Remote card
  0.3.1), and the control panel's device editor lists commands in that
  order too. Needs the library's `command_order()`.

## 0.4.0 (2026-12-18)

Changes since `sofabaton-x-server-v0.3.0`. Requires **sofabaton-x
>=0.2.9,<0.3** (the Harmony import, and the library changes listed under
Changed); publish the library first. The API prefix and advertised API
generation remain `/api/v1` and `1`.

Import from Harmony is new in this release and in beta; the control panel
marks it Beta.

### Upgrade notes

- Existing registrations, access settings, Wifi Devices, Apple Home
  pairings and remote layouts carry forward. Reload browser pages after
  updating.
- `pipx upgrade sofabaton-x-server` moves to 0.4.0. With pip, install
  `"sofabaton-x-server>=0.4.0,<0.5"`.
- With the `homekit` extra, name it when upgrading so meteorjson is
  installed (see Security): `pipx install --force
  "sofabaton-x-server[homekit]"`, or
  `python -m pip install --upgrade "sofabaton-x-server[homekit]>=0.4.0,<0.5"`.
  The container image includes it.
- 0.4.0 adds no settings: going back to 0.3.0 needs no restore of the data
  directory.
- The API changes are additions: the Harmony routes and the backup job's
  `missing_commands`. Regenerate clients from `openapi.json`.
- Until a hub has named its model on the current connection, a request
  that needs the hub answers 503, as for a hub that is not connected (see
  Changed).

### Added

- **Import from Harmony (Beta)** under **Backup → Restore** and over REST.
  Convert supported devices for the target hub and merge the selection
  with existing devices and activities. **Find on network** can look up a
  Roku or Sonos device if the backup includes its network identifier.
  Otherwise, enter its IPv4 address and choose **Use this address**.
  The Sonos TV input also requires the speaker identifier in the backup.
  - `POST /harmony/upload` discards the uploaded file after extracting
    device and protocol data for a temporary session. The importer ignores
    Wifi passwords, account keys and Harmony's Hue automation.
  - Upload, `POST /hubs/{hub_id}/harmony/convert`, `POST /harmony/discover`
    and `DELETE /harmony/sessions/{session_id}` need no token. Restore with
    `POST /hubs/{hub_id}/restore`.
- Incomplete backups list commands whose restore data is missing. The
  `backup` job result lists `device_id`, `device_name`, `command_id` and
  `name` in `missing_commands`, empty for a complete backup. Affected
  devices list `command_id` and `name` in their own `missing_commands`.
- The control panel's remote layout editor has a Touchpad switch on the
  Direction pad row, on by default, as in the Home Assistant card's
  editor. The web remote and the embedded remote then show the direction
  pad's touchpad face: a swipe moves one step in its direction and a tap
  is OK. A device with a touchscreen gets a toggle in the direction pad's
  corner. With the Direction pad switched off, the remote shows only the
  touchpad, which then also works on a computer with the mouse, the arrow
  keys and Enter.

### Changed

- Requires sofabaton-x 0.2.9, which brings these changes to the server:
  - Nothing reaches a hub until it has named its model on the current
    connection, also when the model was cached or advertised over mDNS.
    A wrong model corrupts reads and writes, because the record layouts
    of the X1, X1S and X2 differ. Until then a request that needs the
    hub answers 503.
    Based on an idea and a first version by jhsimms.
  - A device or activity list waits up to 15 s for its next row while
    rows the hub announced are still missing (was 5 s), the list re-reads
    around writes wait up to 60 s (was 15 s), and a write waits for a
    list the hub is still sending.
  - On an X2, creating a device over MQTT waits up to 15 s for each
    command acknowledgement (was 5 s), and adding a device to an activity
    waits up to 30 s (was 5 s); a complete reply still returns at once.
    Adding a device to an activity no longer confirms membership against
    an incomplete activity map. Contributed by MasterDevwi (PR #342).
  - X2 URL commands saved by the Sofabaton iOS app decode correctly.
  - A read in flight when the hub connection changes ends at once
    instead of holding the new connection for up to 5 s.
- Updated the shared Virtual Remote bundle to 0.3.0 and the embedded
  package build to 0.1.5.

### Fixed

- One odd command record no longer stops a whole backup (issue #339), and
  the library retries missing or incomplete commands one at a time.
  Retries stop after two consecutive empty responses or loss of hub control.
- The control panel's activity editor shows and saves the input at its
  position in the device's inputs list, which is how the hub reads it
  (issue #340). On an X1S or X2 whose inputs were trimmed in the app, it
  used each input's own number instead: the power-on sequence named the
  wrong input, and choosing an input could save a different one. Restores
  and syncs take the matching fix from the library (see its changelog).
- The control panel's device editor shows and keeps the Delay after the
  last step of a device's power-on or power-off sequence, as the SofaBaton
  app does (issue #341). An activity plays that sequence in the middle of
  its own start-up, so this delay holds back the activity's next step, such
  as selecting the input, until a slow device has booted. The hub plays a
  device's power-on sequence only when the device is off, so the delay adds
  no wait when the device is already on. Before, the editor hid that field,
  and any edit to the sequence reset a delay set in the app to 0. Activity
  sequences and macros still hide the Delay after their last step, because
  nothing follows it.
- The control panel's delete dialogs count a step and its delay as one
  step, as the step editor shows them. Before, deleting a command with a
  delay after it reported two steps, for example "2 power sequence steps
  will be cleared".

### Security

- The `homekit` extra, which the container image installs, now also
  installs `meteorjson[orjson]`. HAP-python, the Apple Home library,
  imports orjson, which has unpatched critical vulnerabilities (disclosed
  by Trail of Bits on 2026-12-10). meteorjson is their fixed fork, and its
  `orjson` extra makes `import orjson` load the fork, so HAP-python runs on
  it. orjson itself stays installed because HAP-python still requires it,
  so image scanners keep listing it; Home Assistant handles it the same
  way. An install without the `homekit` extra has no orjson at all.

## 0.3.0 (2026-12-04)

Changes since `sofabaton-x-server-v0.2.7`; 0.3.0b1 was a beta of this
release. Requires **sofabaton-x >=0.2.8,<0.3** (the X2's Matter device,
and the library changes listed under Changed); publish the library first.
The API prefix and advertised API generation remain `/api/v1` and `1`.

Apple Home is new in this release and in beta. It is off until you turn
it on, and the control panel marks it Beta, with a link for reports.

### Upgrade notes

- Existing registrations, access settings, Wifi Devices and remote
  layouts carry forward. Reload browser pages after updating.
- `pipx upgrade sofabaton-x-server` moves to 0.3.0. With pip, install
  `"sofabaton-x-server>=0.3.0,<0.4"`.
- Apple Home needs the server's `homekit` extra (HAP-python). The
  container image includes it. A pipx install adds it with
  `pipx install --force "sofabaton-x-server[homekit]"`, a pip install
  with `python -m pip install "sofabaton-x-server[homekit]"`. Without it
  the server runs as before, and its Apple Home page says how to add it.
  The extra keeps `cryptography` out of the default install: it has no
  prebuilt package for some platforms the server runs on (Intel Macs,
  32-bit x86, older ARM Linux).
- Apple Home connects to the server on TCP ports from 21064 up, which a
  firewall between them must allow (see
  [ports and network](docs/apple-home.md#ports-and-network)).
- Keep a copy of the data directory from before the upgrade. To go back
  to 0.2.7, restore that copy: 0.2.7 refuses settings it does not know,
  such as the Apple Home port.
- From 0.3.0b1: move a container back to the `latest` tag. A pipx or pip
  install keeps HAP-python, so Apple Home keeps working.
- The API changes are additions. Regenerate clients from `openapi.json`
  for the Apple Home routes and fields.
- On an X2 that a Matter controller has linked, the device list includes
  the hub's own Matter device (id 51, `device_class` `"matter"`).

### Added

- Apple Home (HomeKit, beta): a hub can appear in Apple Home as a TV. Turn it
  on per hub with `PUT /hubs/{id}/homekit`. The hub's activities become
  the TV's inputs, its power button starts the last activity used or
  powers off, and the iPhone's Control Center Remote and the volume keys
  send the hub's buttons to the running activity. Pressing the physical
  remote updates Apple Home. The TV starts once the hub has shown its
  activities and follows the hub being disabled, enabled or removed;
  pairings survive switching it off and a restart. `GET .../homekit/setup`
  serves the setup code; it is write class, so a claimed server shows it
  only to a token or the control panel's session. The code is never
  printed or logged. `POST .../homekit/reset` forgets every pairing.
- The control panel has an Apple Home page under Hub settings. It shows
  the switch, what runs for it, the setup code and its QR code until
  Apple Home pairs, the pairing count once it has, and a reset that asks
  first. A claimed server shows the setup code only to a signed-in panel.
- Each TV listens on its own TCP port, from 21064 up (`--homekit-port`,
  `SOFABATON_HOMEKIT_PORT`), and is advertised over mDNS with the
  server's other records. Needs the `homekit` extra (HAP-python), which
  the container image includes.
- Apple Home buttons (beta): a Wifi Device can be created with `kind: "homekit"`.
  Its 10 commands are then also the 10 buttons of a programmable switch
  in Apple Home, named after the commands: a short press is a single
  press, a long press a long press. All such devices share one bridge,
  "Sofabaton Wifi Commands", paired once. It runs while any enabled hub
  has one, on its own port from 21064 up, and keeps its pairing when it
  stops. A disabled hub's buttons stay on it, so their Apple Home
  automations survive the hub being disabled. The server picks the
  device's transport (MQTT on an X2 with a broker, else HTTP).
  `GET /wifi-devices` lists the kinds on offer;
  `GET /server/homekit`, `GET /server/homekit/setup` (write class) and
  `POST /server/homekit/reset` serve the bridge. The control panel offers
  Apple Home in the Add device dialog and shows the bridge's pairing on
  the device.
- Apple Home ports: a new accessory takes the first port from 21064 up
  that nothing else holds (another HomeKit bridge on the same host, say),
  and one whose port another program took moves to a free one when it
  starts; the pairing stays. The control panel's Server settings lists
  which accessory holds which port and edits the first port
  (`homekit_port` in `GET`/`PUT /server/settings`).
- The TV's inputs carry the hub's display order for Apple Home too
  (DisplayOrder), as the physical remote shows the activities.
- The control panel marks Apple Home Beta (its page, the Apple Home choice
  in the Add device dialog and the device's Apple Home card), with a link
  for reports.
- The [Apple Home guide](docs/apple-home.md) covers the TV and the
  buttons: pairing, ports and firewall, Docker, security and what to check
  when something does not work. The API reference has the
  [Apple Home routes](docs/api-reference.md#apple-home).
- The X2's Matter device. Once a Matter controller has linked an X2, the
  catalog lists the hub's own Matter device. As in the Sofabaton app, it
  belongs to the hub: the control panel shows it read-only apart from its
  button names and button bindings, and activities cannot use it.
- **Set input** in an activity's power-on steps lists the device's
  configured inputs first, under their names on the hub with the IR
  database name in parentheses, and every other command in a group below.

### Changed

- Requires sofabaton-x 0.2.8, which brings these changes to the server:
  - Each write's remote syncs go out once, after its last write and
    read-back, one per changed device or activity, instead of after every
    favorite, binding or key write (issue #328).
  - On the X2, a remote sync the hub does not acknowledge no longer falls
    back to the full sync, which rebuilds the remote for about 4.5
    minutes; the remote keeps its old state until the next sync
    (issue #328).
  - A Wifi Device with only a power-off (or only a power-on) command now
    powers off (or on) with its activity, and one deployed earlier is
    repaired the next time it is updated (issue #335).
  - An X2 that starts Bluetooth setup from its back button is no longer
    locked out for five minutes.
  - Every lost hub session logs one INFO line with the reason and how
    long the connection lasted.

### Fixed

- The callback listener closes when only disabled hubs have HTTP Wifi
  Devices; their presses were refused anyway.
- Open dropdown menus (the role menu, **Copy shortcuts from**, the macro
  picker, the IR emitter and HTTP/MQTT pills) stay on their trigger when
  the window resizes or the page moves under them.

## 0.2.7 (2026-10-28)

Changes since `sofabaton-x-server-v0.2.6`. Requires
**sofabaton-x >=0.2.6,<0.3** (`validate_appearance()`, the `icon` and
`color_id` arguments of `add_device()` / `add_activity()`,
`ir_emitter_status()`, `Device.emitters` and `probe_wifi_delivery()`);
publish the library first. The API prefix and advertised API generation
remain `/api/v1` and `1`.

### Upgrade notes

- Existing registrations, access settings, Wifi Devices and remote
  layouts carry forward. Reload browser pages after updating.
- The API changes are additions, with one exception: a write the hub
  refuses while it updates its remote answers 409 `remote_syncing` where
  it answered 502 `hub_rejected`. Regenerate clients from `openapi.json`
  for the new routes and fields.

### Added

- Every deploy, update and redeploy of a Wifi Device or the callback
  device ends with a delivery test, as in Home Assistant: the hub
  presses slot 1 and the server's listener or MQTT path claims it before
  it becomes a press event, so no client sees it. The verdict is stored
  on the device record as `delivery` (`status` `delivered`,
  `not_delivered` or `not_sent`, with `transport`, `target`, `source`,
  `hub_ip`, `latency_s`, `via` and `checked_at`) and returned with the
  job. A real press marks a failed check delivered, and a test that
  cannot run never fails the deploy.
  `POST /hubs/{id}/wifi-devices/{key}/test-delivery`
  (`testWifiDeviceDelivery`) runs it again on request, as a job.
- `GET /hubs/{id}/ir-emitters` (`getIrEmitters`, X2 only): the paired
  remotes and repeaters an X2 can send a device's IR from (`kind`,
  `number`, `name`, `online`, `port_cable`) and `read_at`. Without
  `refresh` it returns the last read without asking the hub (both fields
  null before the first one); `?refresh=true` reads the hub's
  paired-device list now (a few seconds, control mode). 409 `not_x2` on an
  X1 or X1S. A free read, like the other reads.
- Device list rows (`GET .../devices`) carry `emitters`: an X2 device's IR
  emitter routing, the record's three bytes `[a, b, c]`; null on the X1
  and X1S, or when the record is not cached.
- `PUT /devices/{id}` (and its plan preview) takes a changed IR emitter
  routing on an X2, as the element's `device.extras` (`a`, `b`, `c`), and
  writes it as one record update with no remote sync (the hub updates its
  remotes itself). The routing applies to commands sent to the device; a
  payload play always fires from the hub's own emitters. A routing the hub
  cannot take is a 422 `out_of_scope` before any job: no emitter left, a
  changed RF-button byte `a`, hub emitters changed to a mix other than all,
  built-in, port 1, port 2 or none, a dropped routing, or a routing change
  off the X2.

- Activities and devices carry `icon` (the hub's icon id) and `color_id`
  (the X2 palette id, `0` when none was picked) in the catalog and the
  snapshot, when the record is cached.
- `POST /activities` and `POST /devices` take `icon` and `color_id`.
  `PUT /activities/{id}` and `PUT /devices/{id}` write an element's changed
  `icon` / `color_id` with the rest of the edit. An icon or color the hub
  line lacks (icons 1-25 on the X1, 1-16 on the X1S, 1-45 on the X2;
  colors 1-12, X2 only) is a 422 `invalid_appearance` before any job.
- The control panel shows the hub's own icons: on a tile in the Hub tab's
  activity and device rows (colored on an X2), with a corner badge for a
  device's IR, Bluetooth, Wifi or RF link, and beside the editor's title.
  The editors' rename dialog becomes Edit activity / Edit device, with the
  icon (and X2 color) picker on demand; the change goes to the hub with the
  editor's Sync. Add activity and Add device take an icon and color.
- Wifi Devices (`POST /wifi-devices`, `PUT /wifi-devices/{key}` and the
  callback device) take `icon` and `color_id` in their spec; null keeps
  the hub's. The control panel's Wifi Device view shows the device's icon
  beside its name, and its Edit device dialog edits the icon and color in
  the device's draft; the Sync writes them with the rest.

### Changed

- A write the hub refuses while it is updating its remote (soon after an
  earlier write sent the remote its update) answers 409 `remote_syncing`
  instead of 502 `hub_rejected`: wait until the remote is done, then send
  it again.
- `POST /devices` creates an X2 IR device that sends from all of the hub's
  emitters (built-in and both IR ports, `00 00 07`), as the Sofabaton app
  does; it used to be the built-in emitter only (`00 00 01`).
- Every write ends with the cheapest remote sync that reaches the
  remotes (library 0.2.6): renames send none, content edits re-sync just
  the device or activity they changed, and X2 creates and reorders send
  the order-only sync. A full rebuild (about 30 seconds on an X1, a
  minute on an X1S, 4.5 minutes on an X2) is left for X1 and X1S creates
  and deletes and X1S reorders.
- The control panel's Wifi Devices view shows the delivery test as an
  HTTP or MQTT pill beside the device, with the flow to allow when the
  test failed and Test again. Sync and Redeploy show the deploy
  animation in place of the detail, and a deploy whose test press did
  not arrive is an error notice in the dock.
- The control panel shows "Hub unavailable" in place of a view whose hub
  is unavailable, and progress reads the same everywhere ("Refreshing
  device 13 (1/4)").
- Wifi commands open in one HTTP form that reads the request back as one
  URL. X2 commands made in the Sofabaton app (URL records) open with
  their host, port and path, and edits to them reach the hub (issue
  #317). On an X2 the form adds a Protocol select and takes a host name.
  An empty Method saves as GET.
- Updated the shared Virtual Remote bundle to 0.2.9 and the embedded
  package build to 0.1.4.

### Fixed

- Activities containing a macro delay written by the SofaBaton app on
  iPad no longer fail validation, which refused every edit of that hub
  (issue #319, library 0.2.6).
- Macros longer than one frame (more than 18 steps on the X1S and X2, 21
  on the X1) restore and sync in pages instead of stopping the restore
  (issue #315, library 0.2.6).
- RF devices (433 and 315 MHz) are backed up with their signal data and
  restored; before, any restore containing one was refused (library
  0.2.6). Take a new backup to capture them.
- Renames, IP edits, Wifi Device updates and restores keep a device's or
  activity's X2 color and Bluetooth link mode, and Wifi Device updates
  and X1 activity renames keep its icon (library 0.2.6).

## 0.2.6 (2026-10-17)

Changes since `sofabaton-x-server-v0.2.5`. Requires
**sofabaton-x >=0.2.5,<0.3**; publish the library first.
The API prefix and advertised API generation remain `/api/v1` and `1`.

### Upgrade notes

- Existing registrations, access settings, Wifi Devices and remote layouts
  carry forward. Reload browser pages after updating.
- The API changes are additions. Regenerate clients from `openapi.json`
  to read the hub view's `cache` field and the `WsHubUpdate` message.
  `hub_update` messages only arrive on a stream opened with
  `?hub_updates=true`, so existing clients see no new message type.

### Added

- Every hub view (`GET /hubs`, `GET /hubs/{id}`) carries `cache`: the
  cache version (`epoch`, `generation`, `snapshot_id`). A client that
  holds rows from another `snapshot_id` with an older version re-reads
  them. The id only moves when the content does.
- `/api/v1/events?hub_updates=true` adds `hub_update` messages: the hub's
  whole view, one per hub right after `hello`, then whenever the hub, its
  jobs or its cache changed, coalesced per hub (0.15 s after the last
  change, at most 0.5 s after the first). A cache that moves without an
  event (another client's first look at a device, the vendor app's
  session) is found by a watcher while such a client is connected.

### Changed

- The control panel follows changes made elsewhere, using the
  `hub_update` push. Open tabs lock within a fraction of a second when
  another client starts a job, and the Hub tab lists, Wifi Devices and the
  Backup tab's device list follow changes made elsewhere.
- An open device or activity editor carries a change made elsewhere into
  its working copy. The user's edit wins where both changed the same
  thing, and one line says so. Lists inside a device or activity merge
  row by row: renaming one command here and another one elsewhere keeps
  both. While a job runs on the hub the editor waits, and follows once
  after the job's last changes have landed. A draft from an older snapshot
  is carried over the same way when the editor opens; the "older
  snapshot" prompt in the dock is gone. A Sync refused because the
  snapshot moved is carried over and sent once more.
- Updated the shared Virtual Remote bundle to 0.2.8 and the embedded
  package build to 0.1.3. The shared translation changes are for the Home
  Assistant sidebar; the web and embedded remotes' interfaces are unchanged.
- Translation updates in the control panel.

### Fixed

- Wifi Commands: assigning a remote button to a command on one Wifi
  Device no longer removes that button from another Wifi Device used in
  separate activities (issue #306). For example, VOL+ can run an Amp
  command in Cinema and a Soundbar command in TV. Previously, saving the
  Soundbar assignment also removed the Amp assignment in Cinema.
  If the assignments overlap in an activity, the new assignment replaces
  the old one there. If the old command is also a favorite, its button
  assignment is cleared in all its activities; its favorite assignments
  remain. The editor shows which assignments will be replaced. Within one
  Wifi Device, a button still belongs to one command.
- Restoring a backup keeps its display order, and the remotes only start
  syncing once the whole restore has finished (library 0.2.5, issue #307).
- New devices, activities and Wifi Devices go last in the display order;
  on the X1S, deleting a device no longer shifts the rest of the list.
  Adding a favorite or restoring an activity keeps the activity's shortcut
  order, and removing commands from a Wifi Device keeps the command order
  on the remote (library 0.2.5).
- X2: reordering devices or activities, or creating a Wifi Device, makes
  the X2 remote sync the change (library 0.2.5).
- X1: an activity edit that removes a macro and then a favorite no longer
  fails, and later edits of that activity no longer fail the same way
  (library 0.2.5).
- RTL languages: the activity editor's role menu opens under its button
  instead of past the edge of the panel.

## 0.2.5 (2026-10-10)

Changes since `sofabaton-x-server-v0.2.4`. Requires
**sofabaton-x >=0.2.4,<0.3**; publish the library first.
The API prefix and advertised API generation remain `/api/v1` and `1`.

### Upgrade notes

- Existing registrations, access settings, Wifi Devices and remote layouts
  carry forward. Reload browser pages after updating.
- Regenerate clients from `openapi.json` for the local-address route,
  fields and event described below. The library now supplies the per-hub
  address override and multi-interface routing fixes.
- Changing an existing Wifi Device between HTTP and MQTT is a Home
  Assistant feature in this release; the server retains its deployed transport.
- Server 0.2.4 ran on library 0.2.3, which carried a connect regression:
  the app listed a hub that was added by IP, but connecting to it timed out
  and the server log showed `[DEMUX] CALL_ME ... ignored (no proxy match,
  ...)`. Library 0.2.4 fixes it; this release requires that library, and
  the container images are rebuilt on it.

### Added

- **Server IP address** per hub in the control panel's Hub settings: shows
  the address of the server the hub is told to connect back to, and lets
  you set one by hand or return to automatic. API:
  `PUT /hubs/{hub_id}/local-address`, `config.local_address`, the hub
  view's `local_address`, and the `hub_local_address_changed` event.
- Copy missing favorites and macros from another activity in the activity
  editor, then review and sync the draft.

### Changed

- Clearer add/edit dialogs and a physical remote sync shortcut in the
  control panel's bottom dock.
- Updated shared Virtual Remote to 0.2.7 and the embedded package build
  to 0.1.2, including theme contrast, dropdown and EXIT-button fixes.

### Fixed

- The app connects again to hubs added by IP (library 0.2.4, see the
  upgrade notes). The server log now also shows the MAC hint the app sent
  with each connect request.
- Panel and remote readability with glass themes, plus translated labels
  and editor layout details.

## 0.2.4 (2026-10-02)

Changes since `sofabaton-x-server-v0.2.3`. Requires
**sofabaton-x >=0.2.3,<0.3**; publish the library first.
The API prefix and advertised API generation remain `/api/v1` and `1`.

This release is mostly fixes from a whole-codebase review. The library
fixes it picks up (hub writes that failed or were reported wrongly,
backup and restore safety, Wifi names outside Latin-1 on the X1S and X2)
are listed in the [library changelog](../sofabaton-x/CHANGELOG.md#023-2026-10-02).

### Added

- **Published container images.** Each release is pushed to Docker Hub
  (`m3tac0de/sofabaton-x-server`) and GHCR
  (`ghcr.io/m3tac0de/sofabaton-x-server`) for `linux/amd64` and
  `linux/arm64`, tagged with the release, its minor line and `latest`.
  The image installs the wheel the release published to PyPI. The
  Compose file now names the Docker Hub image; building from a checkout
  stays possible (`WHEEL_SOURCE=checkout`, the Dockerfile's default).
  Synology Container Manager offers updates for the Docker Hub image on
  its own. See [Docker](docs/running-server.md#docker).
- **Built-in TLS reloads a renewed certificate without a restart.** With
  `--tls-cert` / `--tls-key` the server now owns its TLS context and
  watches the two files; a changed pair is loaded within a minute and
  new connections present it. A pair it cannot load (half-written, key
  mismatch) keeps the running certificate and is retried, with one
  warning. A container with the certificate directory mounted therefore
  follows renewals on its own, which is what an https dashboard
  embedding the web remote needs. The image's health check follows the
  scheme. Requires uvicorn 0.47 or newer (the package now says so). The
  running guide gained [TLS without a proxy](docs/running-server.md#tls-without-a-proxy)
  and reverse-proxy recipes for Traefik, Nginx Proxy Manager and
  Synology DSM.
- **The update check says how the server was installed.** `GET
  /server/updates` (and the `update` block of `GET /server`) carries
  `install_kind`: `container`, `pipx`, `pip`, `checkout` or `unknown`,
  detected at startup and overridable with `SOFABATON_INSTALL`. The
  control panel shows it and words the next step once a newer release
  is known: pull the new image, `pipx upgrade`, or the pip line. The
  `upgrade_url` of a container points at the Docker recipe. The server
  still never installs anything.
- **X2 activity changes arrive over MQTT.** With a broker set, the server
  subscribes to `activity/<MAC>/activity_control_up` for every enabled
  X2 whose MAC is known, whether or not it has MQTT Wifi Devices, and
  applies the change the way the Home Assistant integration does: the
  `activity_changed` event and `GET /hubs/{id}/activity` reflect a change
  made on the remote early in the hub's power sequence, the hub session
  reconciles afterwards, and commands sent before the hub reports ready
  are held (at most 60 seconds). Retained messages are dropped; pushes
  while the hub is disconnected or before its first activities read are
  ignored. The topic shows in `GET /server/mqtt`. See
  [MQTT](docs/api-reference.md#mqtt).
- **A hub that changes IP address is followed.** When a registered hub
  advertises itself from another address (a new DHCP lease), the server
  matches it by MAC, updates the registration and rebuilds its proxy on
  the new address, as the Home Assistant integration does on a zeroconf
  rediscovery. The event stream announces it as the `server_event` kind
  `hub_host_changed`. Hubs registered by address are followed once their
  MAC is known (the first ready sync).
- **Control panel: hubs no longer read as connected while the server is
  unreachable.** The hub picker and the dock's Hub/App pill showed each
  hub's last status while the panel could not reach the server at all.
  They now read "status unknown" with a dark dot until the server
  answers again, and a dropped event stream asks REST at once instead of
  waiting for the next poll.
- The record's hub model (`config.hub_version`) follows the hub's banner
  on every ready sync, not only when a host-registered hub is re-keyed
  to its MAC.

### Upgrade notes

- Update the server to `sofabaton-x-server>=0.2.4,<0.3` with the same data
  directory, then reload open panel and remote pages. No manual
  conversion of registrations, access settings, Wifi Devices or saved
  layouts is needed.
- **Docker users can switch to the published image.** Replace the
  `build:` block in your Compose file with
  `image: m3tac0de/sofabaton-x-server:latest` (or a release tag) and keep
  the `./data` volume; nothing in the data directory changes. A locally
  built image keeps working.
- **Device, activity and command rename requests accept at most 30
  characters**, down from 64, which the hub silently truncated. Device
  and activity creation already had a 30-character request limit. The
  hub rename keeps its 64-character limit and now has its own
  `HubRenameRequest` schema. Snapshot applies and entity syncs validate
  new or changed device/activity names against the hub's limit of 30
  UTF-16 code units and supported character set; X1 accepts only ASCII
  letters, digits and spaces.
- **A backup or snapshot in which one activity references another
  activity is refused** before anything is written. The official app
  never creates these. An activity may still reference its own id.
- The OpenAPI document no longer lists a `428` answer on the routes that
  never send it. A non-numeric entity id in the row-edit routes answers
  `422` instead of `500`, and a coded refusal inside a job keeps its code
  instead of becoming `internal_error`. Regenerate clients from this
  release's `openapi.json` for the updated response lists, name limits,
  `HubRenameRequest` and update-status `install_kind` field.
- The npm package `sofabaton-x-remote` 0.1.1 carries the same remote
  fixes; it is released separately and still works with server 0.2.2
  and later.

### Changed

- **Documentation: one install path per kind of host.** The README,
  getting-started guide and running guide now start from where the
  server will run: a NAS or Docker host (the published image), a
  computer running Windows, macOS or Linux (pipx recommended, pip as the
  alternative, a fixed data directory), or a source checkout. Hub
  registration moved from the running guide to the hub guide; the
  troubleshooting table gained the port clash with a Home Assistant
  integration on the same host.
- **Button assignments in the activity editor create at most one new
  macro.** While one press creates a new macro, the other press offers
  existing macros only.
- **Add Shortcut hides commands and Wifi Events already used as
  shortcuts in that activity.** Adding a macro shortcut creates a new
  macro; existing macros remain available for button assignments.
- Unknown hub versions keep the Wifi power and input options in the
  editors, as in the Home Assistant control panel.
- Remote → Layout uses the panel's language (English) instead of
  following the browser.

### Fixed

Server:

- Removing a stale Wifi Device deleted whatever device had since taken
  its old id.
- Wifi Device records could be lost or orphaned when redeploying an MQTT
  device while MQTT was down, when a create landed while the hub was
  still connecting, when deleting a device whose create was still
  pending, and when switching MQTT brokers during a reconnect.
- Presses that arrived while a Wifi Device was being updated were lost.
- Resuming an interrupted apply always stopped with "entity diverged",
  and could create a device or activity a second time. Replaying an
  apply after a server restart reported an interrupted apply as done.
- The official app could take the hub in the middle of a restore or apply.
- After the server renamed a hub to its MAC, a running job was not seen,
  so the hub could be disabled or removed during it.
- Concurrent panel actions could interleave their writes. Cancelling an
  awaiting task now waits for the in-flight engine call to finish before
  releasing the hub; it does not undo writes already sent.
- One persistence error could stop a hub's events for good, with nothing
  logged.
- Stopping the server during IR learn waited up to 60 seconds. A hub
  renamed during shutdown was never stopped.
- Adding, removing or claiming a hub froze the server for about half a
  second. Status reads could wait up to 2 seconds on the hub.
- The hub's firmware-update reconnect pause did not work.
- Adding a hub with a malformed MAC created a hub no route could reach.
- Errors inside Wifi Device jobs came back as a bare "internal error".
- The Wifi Device delete guard did not warn about activities whose
  details were not loaded yet.
- A client that disconnected before the event stream's hello leaked its
  subscription.

Control panel:

- Browser Back, or editing the URL, dropped unsynced Wifi Device edits
  and editor drafts without asking.
- Deleting a second Wifi Event in the device editor removed a
  neighbouring event's long-press action.
- Editing a keyed Wifi Device in the device editor made its later Wifi
  Device syncs fail.
- An editor sync, refresh or delete that finished after you moved to
  another entity acted on that entity. Catalog refreshes, reorders and
  adds could act on a hub you had switched to.
- An editor that failed to load stayed on "Loading..." for good. Leaving
  during an editor's own sync showed a false "Unsynced changes" dialog
  afterwards. Opening an editor discarded an older draft before the
  "Keep editing / Discard" prompt was answered.
- The selected hub jumped to the first hub when it was renamed to its MAC.
- The Remote → Layout draft was dropped on a hub switch or reload.
- A running job was reported as failed after one missed poll, or after
  600 polls.
- A stopped apply's Resume / Discard banner did not appear.
- The Wifi Devices view showed the stale flag and Redeploy late, and its
  leave dialog's "Sync now" was enabled for a device still being created.
- Backup: switching hubs deleted the other hub's saved edit session, the
  device list was never re-read after devices changed, finishing on one
  hub dismissed the other hubs' notices, and the Backup editor's "Rename
  hub" was ignored on restore. A backup of an empty device selection
  became a backup of the whole hub.
- The Events view's filter and pause changed the stream the rest of the
  panel relies on.
- The Server → Status ports and MQTT broker forms lost their edits when
  the view came back.
- The API console's "Follow job" flooded the history and could not be
  stopped.
- An enabled hub whose proxy failed to start said "This hub is disabled".
- The account form reported every refusal as a wrong current password.
- Catalog rows can be opened from the keyboard. "Up to date" and test
  success texts meet contrast on the dark palette.

Web remote and embed:

- Device mode could fetch a keymap in a tight endless loop; a failed
  fetch now backs off.
- The web remote could get stuck loading after a reload during a page read.
- The web remote and embed kept polling a dead hub id after the server
  renamed the hub to its MAC.
- Failed button presses showed no message, and after one retry succeeded
  the remote kept waiting longer and longer between later retries.
- Embed: setting the `config` property was ignored while a `config`
  attribute was present.
- A device cache miss showed Home Assistant recovery advice.
- Macro, favorite and device-command buttons work from the keyboard. The
  X2 number pad can be closed from the keyboard and keeps focus.
- The X2 Exit key and the key names were always English; zh-CN browsers
  got English, and the remote's own notices stayed English.

## 0.2.3 (2026-09-28)

Changes since `sofabaton-x-server-v0.2.2`. Requires
**sofabaton-x >=0.2.2,<0.3**; no new library release is required.
The API prefix and advertised API generation remain `/api/v1` and `1`.

### Added

**The remote as a web component for other dashboards.** The server
serves `<sofabaton-remote>` at `/ui/embed/sofabaton-remote.js`: place
the element on any page whose origin is in `allowed_origins`, and the
card loads that hub's saved layout, inherits the page's colours and
follows the event stream. The same element is packaged separately as
`sofabaton-x-remote` for npm distribution. See
[Embed the remote](docs/web-remote.md#embed-the-remote-in-your-own-dashboard).

- The embed script is the one asset served with
  `Access-Control-Allow-Origin: *`, so an unlisted dashboard still gets
  the notice that names the origin to add; the API keeps the
  listed-origin rule.
- A listed origin's CORS preflight that asks for Chrome's Private
  Network Access is granted.
- **Copy embed HTML** in the control panel's Remote → Layout: the
  arrow next to **Save** opens a menu containing this action. It copies
  the current layout into the markup, including unsaved edits, so the
  dashboard owns that copy of the layout.

### Changed

- The remote layout's **Save** button is enabled only when the layout
  differs from the saved configuration. **Reset to defaults** is in the
  same arrow menu as **Copy embed HTML**.
- The panel retains views when switching tabs, reducing placeholder flashes
  and unnecessary reloads. The Backup view refreshes its staged-download
  expiry tracking when reopened.
- The bottom status bar stays on one line, with full text available on
  hover. Click a persistent notice, or focus it and press Enter or Space,
  to dismiss it. The bar no longer has separate **Cancel** or **Dismiss**
  buttons; cancellable jobs can still be cancelled through the API.
- Refined the panel's spacing and frame on wide screens.

### Fixed

- The remote layout editor now offers the DVR switch only for X2 hubs,
  matching the Home Assistant card editor.

### Upgrade notes

- Update the server to `sofabaton-x-server>=0.2.3,<0.3` with the same data
  directory, then reload open panel and remote pages. No manual conversion
  of registrations, access settings or saved layouts is needed.
- The server-hosted embed script requires 0.2.3. Add the dashboard's exact
  origin under **Server settings → Access → Browser origins** before using
  the element. Existing standalone remote and iframe URLs continue to work.
- Embeds without a `config` override load the hub's saved layout. **Copy
  embed HTML** includes an override: later server-side layout edits do not
  update that copy until you export and paste it again.
- The npm package has its own version and release tag. Its minimum server
  version remains 0.2.2; publishing the server does not publish the npm package.
- REST and WebSocket operations are unchanged. For upgrades from 0.2.1 or
  earlier, also follow the [0.2.2 upgrade notes](#022-2026-09-25), including
  access setup and browser-origin configuration.

## 0.2.2 (2026-09-25)

Changes since `sofabaton-x-server-v0.2.1`. Requires
**sofabaton-x >=0.2.2,<0.3**; publish the library first.
The API prefix and advertised API generation remain `/api/v1` and `1`.

**Access control: an admin account for the control panel and write
tokens for integrations.** Existing configuration writes remain open until
you set up access; browser-origin checks apply immediately. See
[Security](docs/running-server.md#security) and the
[API reference](docs/api-reference.md#access).

- **Hub/server reads stay free**, as does the `/api/v1/events` stream.
  Token and session lists require the admin's panel sign-in.
- **Control stays free:** start and stop an activity, send a command,
  find remote, resync remote, play an IR payload, the discovery scan. The
  web remote needs no token.
- **Configuration writes** need a token or the panel's sign-in once access
  is set up. Account/token/session management and MQTT broker changes or
  tests require the panel's sign-in; integration tokens cannot use them.
- **Web pages on other origins can no longer fire requests at the
  server.** Browser requests that change state or start operations,
  control included, must come from the server's own origin or one listed
  in the new `allowed_origins`
  setting.

### Upgrade notes

- **Access setup is optional.** A server upgraded from 0.2.1 or earlier
  has no admin account, and existing configuration writes still need no
  credential. Browser-origin checks apply even before setup. The panel
  shows a banner; **Set up access** there (or **Server settings →
  Access**) creates the account. Setup is accepted only from a loopback,
  private or link-local address. Behind a reverse proxy, set it up before
  you expose the server, and set `--advertise-url` and `--trusted-proxy`
  as the proxy section already asks.
- **Integrations that write need a token after that.** Make one in
  **Server settings → Access** and send it as `Authorization: Bearer
  sbx_...`, or as `X-Sofabaton-Token` when a proxy's basic auth holds the
  `Authorization` header. Writes include snapshot refresh, the `.../plan`
  previews, learn, backup, hub registration and enable/disable, and
  callback and Wifi Device provisioning. Control-only integrations need
  nothing. The Python examples read `SOFABATON_TOKEN` from the environment.
- **A browser UI on another origin** (a dashboard calling the API from
  its own page) must be listed in `allowed_origins`; until then its
  state-changing requests get `403 cross_origin_refused`. Framing the web
  remote needs no change. Listed origins get CORS headers without
  credentials, so they read and use control calls; configuration writes
  need a token once access is set up.
- Plain HTTP carries tokens and the sign-in cookie in the clear; use
  `--tls-cert` / `--tls-key` or a TLS reverse proxy where that matters.
  Exposure beyond the LAN still needs the proxy's own authentication,
  because reads and control stay free.
- Update installation pins to `sofabaton-x-server>=0.2.2,<0.3` and restart
  with the same data directory. Pip installs the required library version.
  Reload open panel and remote pages to load the new frontend.
- Regenerate clients from this release's `openapi.json` for firmware
  status, catalog `sort` fields, update checks, app-proxy controls, MQTT
  broker configuration/test routes, `ServerSettingsView.allowed_origins` and
  access (the security schemes `bearerAuth`, `tokenHeader` and
  `sessionCookie`, `security` per operation, `401` / `403` on writes, the
  `auth` routes and `ServerInfo.auth`).
  Activities and devices now arrive in display order; sort explicitly
  by ID if your client requires the previous order.
- The panel blocks device/activity editors, Wifi Commands and Backup on
  firmware below the supported floor. Update the hub through the official
  app. API clients must enforce the firmware verdict themselves; the
  server API does not reject requests based on it.
- Update checks are optional and off by default. Existing hub registrations,
  saved layouts and callback devices need no manual conversion.
- When upgrading from 0.2.0, also follow the
  [0.2.1 upgrade notes](#021-2026-09-22), especially payload response types,
  backup expiry and complete-device PUT behavior.

### Added

- `/api/v1/auth` routes: `GET /auth` (`claimed`, `signed_in`,
  `username`, `via`), `POST /auth/setup`, `POST /auth/login`
  (`remember`: 90 days, renewed with use; otherwise the browser session
  and 12 hours idle), `POST /auth/logout`, `PUT /auth/admin` (signs out
  every other session), `GET` / `POST /auth/tokens`, `PATCH` / `DELETE
  /auth/tokens/{id}`, `GET` / `DELETE /auth/sessions` and `DELETE
  /auth/sessions/{id}`. Account, token and session routes take the
  panel's sign-in only; a token gets `403 admin_required`.
- **The MQTT broker in the control panel.** **Server settings → MQTT
  broker** sets, tests and removes the broker for X2 Wifi Devices on the
  mqtt transport, applied at once. Admin only (the panel's sign-in, never a
  token, nothing before access is set up). Stored in `mqtt.json` (0600 on
  filesystems that support it) in
  the data directory with the password **in plain text**, so backups of
  the data directory contain it; flags and `SOFABATON_MQTT_*` still win and
  make the page read-only. The password is write-only, and changing where
  it is sent without entering it again drops it. Routes: `GET` / `PUT` /
  `DELETE /server/mqtt/config`, `POST /server/mqtt/test`; Problem type
  `422 invalid_mqtt_config`.
- A `server_event` of kind `mqtt_config` (empty `hub_id`) announces a
  saved or removed broker. Re-read `/server/mqtt/config` and `/server/mqtt`.
- `auth.json` in the data directory: the admin password (scrypt), tokens
  and sessions (SHA-256), never in the clear. Tokens (`sbx_...`) are shown
  once and never expire.
- The panel's **Server settings → Access**: set up access, change the
  username and password, create, rename and revoke tokens (with a
  ready-made `curl` line), list and sign out sessions, edit the allowed
  origins. A claimed panel shows a sign-in screen first.
- `allowed_origins` setting: `server.json`, `SOFABATON_ALLOWED_ORIGINS`
  (comma separated), `--allowed-origin` (repeatable), and `GET` / `PUT
  /server/settings`. Applies live; pinned when set by the environment or
  a flag.
- `--reset-password`: prints a new generated admin password, signs every
  browser out, keeps the username and the tokens, and exits. Works while
  the server runs, and in Docker as `docker exec <container>
  sofabaton-x-server --reset-password`. Deleting `auth.json` is the last
  resort and reopens writes until access is set up again.
- `GET /server` carries `auth: {claimed}`; the mDNS TXT carries `auth=1`
  once claimed. A `server_event` of kind `auth` (empty `hub_id`) tells
  open panels to re-read `GET /auth`.
- Configuration writes are logged with who made them (`by token '<name>'`, `by
  admin`). Secrets, the `Authorization` header and the cookie are never
  logged.
- Problem types: `401 auth_required` (with `WWW-Authenticate: Bearer
  realm="sofabaton-x-server"`), `401 invalid_credentials`, `403
  admin_required`, `403 cross_origin_refused`, `403 setup_local_only`,
  `403 wrong_password`, `404 token_not_found` / `session_not_found`,
  `409 already_claimed` / `not_claimed` / `token_name_taken`, `422
  weak_password` (fewer than 8 characters) / `invalid_origin`, `429
  login_throttled` (with `Retry-After`; five free failures, then a
  doubling wait capped at 60 s, never a lockout).
- **X2 number pad in the web remote and editors.** Number keys 0–9,
  dash and Enter are available for X2 button assignments. The remote
  shows a dialpad toggle on the Direction Pad when number keys are bound;
  tap it to open the keypad and tap outside to return. The keypad can be
  disabled per layout and appears on its own when the Direction Pad is
  hidden. See the [web remote guide](docs/web-remote.md#x2-number-pad).
- **Firmware floor on the hub row.** `HubStatus` (in `GET /hubs`,
  `GET /hubs/{id}/status` and the stream's hub rows) carries the
  library's `firmware_version`, `firmware_min_supported`,
  `firmware_unsupported` and `firmware_outdated`; `GET /hubs/{id}/info`
  adds `firmware_min_recommended`. The server refuses nothing on them:
  older firmware can ACK writes and drop them, so a
  client should block its own write surfaces. The panel now does, like
  the Home Assistant card: the device and activity editors, the Wifi
  Commands tab and the Backup tab show "update the hub" in their place
  while `firmware_unsupported` is set (the editors previously compared
  `/info` against a copy of the floor table; the two tabs were open).
- **Update check.** `GET /server/updates`, `POST /server/updates/check`
  and `PUT /server/updates` (and **Updates** on the panel's Server page:
  **Check for updates**, **Automatically check once a day**) ask PyPI
  whether a newer `sofabaton-x-server` release exists and compare versions
  locally. Off by default; the daily check is the `update_check` setting
  (`server.json`, `SOFABATON_UPDATE_CHECK`), kept with its last outcome
  in `update-check.json`. A check sends nothing about the installation,
  installs nothing, and a failed one never reads as up to date. `GET
  /server` carries the result as `update`; a finished check is announced
  as a `server_event` of kind `update_check` with an empty `hub_id`. A
  found update shows as a dot on the panel's cog menu.
- **App proxy switch per hub.** `POST /hubs/{id}/proxy/disable` and
  `/proxy/enable` (and **Turn app proxy off/on** in the panel's Hub
  settings) decide whether the official app can reach a hub through the
  server, without disconnecting the hub. Stored as the record's
  `config.proxy_enabled`, announced as `hub_proxy_disabled` /
  `hub_proxy_enabled`. With the proxy off for every hub, the app
  discovery listener (UDP 8102) closes.

### Changed

- The Python writing examples accept `SOFABATON_TOKEN` and refuse to
  edit or provision a hub that reports unsupported firmware. The starter
  and Hubitat control flows still need no server token.
- Favorites in the web remote can show their device names to distinguish
  commands with the same label. The panel's remote layout editor has
  clearer grouping and drag handles, and hub removal uses an inline
  confirmation.
- **Documentation:** lead with browser-based hub management, add a user
  getting-started guide and management guide, and separate the integration
  starter, deployment and API references. The integration guide now follows
  activity controls and state synchronization before optional commands and
  triggers. Its Python client adds activity start/stop and status inspection;
  legacy callback setup moves to `examples/provision_callback.py` for the
  Hubitat example (replacing the starter's `setup-presses` action).

### Fixed

- **`GET .../activities` and `GET .../devices` list in the hub's display
  order** (what `PUT .../order` writes, as the remote and the app show
  it) instead of id order, and each row carries that position as `sort`
  (`0` when the record has none). The bundled web remote showed
  reordered hubs in id order because it renders these lists as-is; it now
  matches the physical remote and the Home Assistant card. Regenerate
  clients from `openapi.json` to pick up the field; it is optional in
  the schema so existing clients keep working.
- **The official app finds the server's proxies again.** The server never
  asked a hub's proxy to advertise itself over mDNS, so a hub fronted by
  the server disappeared from the Sofabaton app. Each proxy now publishes
  its advertisement once the hub's connect-time sync has read the banner,
  the same way the Home Assistant integration does.
- Panel layout and editor behavior, including remote preview sizing,
  selection styling and touch reordering.

## 0.2.1 (2026-09-22)

Changes since `sofabaton-x-server-v0.2.0`. Requires
**sofabaton-x >=0.2.1,<0.3**; publish the library first.
The API prefix and advertised API generation remain `/api/v1` and `1`.

### Upgrade notes

- **Regenerate clients from this release's `openapi.json`.** Stored payload
  GET responses can now have `kind: "network"` or `"record"`, as well as
  `"raw"` / `"descriptive"`, and include nullable `decoded` fields.
  Bluetooth/MQTT records can now return a payload where 0.2.0 returned 404.
  Only IR formats are accepted by `/play`, command-create and command-payload
  PUT. Edit non-IR command rows through device/document PUT routes.
- **Download backups promptly.** Fetch `result.bundle` from the individual
  job GET, or the bundle itself from the new download route. WebSocket job events,
  job lists and embedded hub jobs omit it. Bundles are held in memory for
  five minutes, or until a new backup starts on that hub or the client drops
  the bundle. Check `bundle_available`; expired downloads return
  `410 bundle_expired`. There is no server-side backup archive.
- **Device PUT can delete commands.** Omitted command rows are removed and
  the hub cascades their references. Send the complete edited device
  element, preserving commands you want to keep.
- **Callback records have transport and key fields.** `target` and
  `effective_destination` are null for MQTT. Presses include `device_key`
  and may have `transport: "mqtt"` with an empty `source`. The existing
  `/callback-device` routes still address only key `default` and create
  HTTP devices. Existing stored HTTP records remain readable.
- Job progress events can report `phase: "reading_back"` after the write
  phases, while the server reads the changed entities back from the hub.
  Treat the phase word as open-ended.
- A replacing restore that erases the hub and then fails before rebuilding
  any entity now reports `error.status: 502`, `error.type: "restore_failed"`
  and `result.erased: true`, instead of a 409 implying
  nothing was written. Inspect both job error and partial result.

### Added

- **Control panel editing:** device and activity editors, command/payload
  editing, command deletion, favorites, buttons, macros, membership,
  power sequences and activity inputs. The Hub view replaces the old
  read-only Catalog view; registration/discovery live in the hub picker.
- **Backup panel:** create and download whole-hub or device-only backups,
  edit a backup locally, select entities for restore and optionally erase
  before restoring. A selected activity brings its required devices.
- `GET` / `DELETE /hubs/{id}/jobs/{job_id}/bundle`, download filenames and
  backup availability/expiry/download metadata. Bundle availability changes
  are announced on the job stream.
- **Wifi Commands panel and API:** up to five managed Wifi Devices per hub,
  including `default`; keyed create/read/update/delete/redeploy routes;
  per-slot favorites, buttons, long presses, activities and activity inputs.
  Managed references update with the spec. Preserve the complete spec on PUT.
- **X2 MQTT presses:** optional broker configuration through flags or
  environment, credentials/password-file and TLS options, reconnect/backoff,
  and `GET /server/mqtt`. The server subscribes to managed devices' hub
  topics and ignores retained presses and unrecognized devices. It does
  not publish commands. MQTT settings are not accepted in `server.json`.
- Hub views include `hub_name`, `active_job` and `last_job`. The hub name
  learned from its banner is retained for display while disabled.
- Host-side listener ports can be changed through `GET` / `PUT
  /server/settings` and the panel's Server page. Changes apply on restart;
  environment/CLI overrides are pinned and cannot be changed through the API.
- Activity edit and plan bodies accept a `devices` list for associated input
  records, idle behavior and command-name edits in the same job.
- `POST /hubs/{id}/resync-remote` makes the physical remotes run a full sync
  with the hub, and the panel's hub settings have a **Sync remote** button.
  The hub pushes writes to its remotes on its own; this is the manual
  trigger for a remote that missed them. Refused with `409 hub_job_running`
  while a job holds the hub.

### Fixed

- Control-panel layout, remote-layout editing, job/status reconciliation,
  device/activity editing and payload displays for non-IR classes.
- New activity inputs are written and verified on the hub through the
  library fix. Removing/reordering existing input entries remains unapplied,
  even if the job succeeds; activities reference inputs by position.
- Uncached reads wait for exclusive configuration operations rather than
  interrupting restore/write pages; a timeout reports `504 hub_timeout`.
- MQTT device updates preserve the hub's class and icon.
- Wifi Device deploys and updates end with one remote-sync trigger after
  their last write, through the library fix. Updates and MQTT deploys sent
  none before; an HTTP deploy with slot assignments sent it too early.
- Every write job reads the entities it changed back from the hub before
  it completes, so hub views and snapshots match the hub. A Wifi Device
  deploy with slot assignments previously left its activities showing
  zero favorites in the Hub view until a manual refresh.
- X1 activities no longer list a favorite twice, or carry the order slots
  of favorites removed by a cascade, after Wifi Device and favorite edits;
  a favorite delete waits 30 s for the hub's ack instead of reporting
  failure while the hub applied it.

The [guides](docs/first-integration.md) and examples target this release.
The Hubitat example still consumes only the default callback device;
it does not create button devices for the keyed Wifi Devices.
See the [live-hub notes](../docs/protocol/live-hub-testing.md) for hardware
coverage, including the X1S activity-input editor and X2 MQTT lifecycle.

## 0.2.0 (2026-09-16)

First standalone server release, based on sofabaton-x 0.2.x.

- REST API 1 and a committed OpenAPI document for hub discovery,
  registration, enable/disable, catalogs, status and control.
- WebSocket hub, job and server events; managed HTTP callback device,
  short/long press events and bounded press history.
- Cached snapshots, entity editing, whole-document plans and writes,
  persistent apply records, jobs and cancellation where supported.
- IR payload conversion/play/learn/save, backup, restore and erase.
- Persistent hub registrations and library cache documents; configurable
  server settings, mDNS advertisement and reverse-proxy support.
- Browser control panel and web remote with a saved per-hub layout.
- Python starter/edit examples and a Hubitat integration example.
- PyPI packaging, Docker/Compose setup, tests and generated-client smoke checks.
