# Server API reference

Reference for HTTP/WebSocket clients. Start with
[Build an integration](first-integration.md) for a working client, or
[Getting started](getting-started.md) to use the management application.
The API generation is **1**; see the [changelog](../CHANGELOG.md) for release changes.

[API](#api) · [Access](#access) · [Snapshot](#snapshot) · [Jobs](#jobs) · [Writes](#writes) ·
[Whole-document writes](#whole-document-writes) · [Recovery](#recovery-and-retention) ·
[IR and backups](#ir-payloads-backup-restore) · [Button events](#button-events) ·
[Wifi Commands](#wifi-commands) · [Discovery](#discovery) · [Events](#events-websocket)

## API

For a minimal client, use hub selection, status, control and events as
described in the [integration guide](https://github.com/m3tac0de/home-assistant-sofabaton-x1s/blob/main/sofabaton-x-server/docs/first-integration.md).
The sections below are a reference for optional features as well as the
core API; implementing the full surface is not required.

`GET /api/v1/server` identifies the server; its `auth.claimed` says
whether writes need a credential (see [Access](#access)). The OpenAPI document is at
`/api/v1/openapi.json` (interactive docs at `/api/v1/docs`). Every
operation has a stable `operationId`, and public models are named
components. Job results and editable entity tables contain open objects;
clients must interpret them according to the operation. Errors are one shape,
`Problem` (`type`, `title`, `status`, `detail`, `hub_id`, `mode`).

`GET /server/updates` reports the last update check against PyPI
(installed and newest release, `status` one of `not_checked`,
`up_to_date`, `update_available`, `failed`, and the daily schedule);
`POST /server/updates/check` performs one check now, and `PUT
/server/updates` with `{"automatic": true|false}` turns the daily check on
or off (saved to `server.json`; 409 `setting_pinned` when the environment
set it). `GET /server` carries the same block as `update`. Notification
only: nothing is downloaded or installed, and a check sends nothing about
the installation to PyPI. See [Update check](running-server.md#update-check).

Paths beginning `/hubs`, `/server` or `/events` below are relative to
`/api/v1`. `{id}` and `{hub_id}` both mean the registered hub ID, not a
device or activity ID. An ellipsis (`...`) abbreviates the preceding
hub/entity path; it is not an executable URL.
For an executable refresh/preview/apply workflow, see
[the integration guide](https://github.com/m3tac0de/home-assistant-sofabaton-x1s/blob/main/sofabaton-x-server/docs/platform-integration.md#8-complete-edit-workflow).

Catalog reads (`.../activities`, `.../devices`, `.../devices/{did}/commands`,
`.../entities/{eid}/buttons`, `.../activities/{aid}/macros` and `/favorites`)
serve cached data when available and fetch missing detail when needed;
an uncached read therefore requires control mode. `.../activities` and
`.../devices` list in the hub's display order (what `PUT .../order` writes,
as the remote and the app show it), each row carrying that position as
`sort` (`0` when the record has none). `GET .../devices?refresh=true`
re-reads the device list. `GET .../devices/{did}/power-state` is the one
read that always goes to the hub: it re-reads the list and returns that
device's power byte (`0` / `1`, `null` when the row has no parseable
record, `504` when the hub never answers), which is what a remote UI needs
before it fires a power toggle. `Button` rows carry the hub's long-press
pair (`long_press_device_id` / `long_press_command_id`, both `null` when
the button has none); send the pair like any other command.

### Firmware status

`GET /hubs/{id}/status` and the `status` in hub views and stream hub rows
include `firmware_version`, `firmware_min_supported`,
`firmware_unsupported` and `firmware_outdated`. `GET /hubs/{id}/info`
also includes `firmware_min_recommended`. Versions and floors are nullable
integers; verdict flags default to false when the hub line or version is
unknown. They describe hub firmware, independently of server update checks.

Use `firmware_unsupported` to block configuration editing in your client:
older firmware can acknowledge writes without retaining them. The bundled
panel blocks its device/activity editors, Wifi Commands and Backup views.
The REST API does not enforce a firmware block. `firmware_outdated` alone
is an update recommendation, not a reason to block writes. See the
[firmware guide](managing-hubs.md#hub-firmware) for this release's floors.

### X2 number keys

X2 button reads and edits include `NUM_0`–`NUM_9`, `NUM_DASH` and
`NUM_ENTER`, with numeric codes in `button_code`. These are ordinary
button bindings and can include long-press device/command pairs.
Use the returned code for button control, or the bound device/command
pair for direct command control. Device/activity documents and backups
accept these keys for X2; validation rejects them for X1/X1S.

### X2 IR emitters

An X2 device's IR can go out of the hub's built-in emitter, its two IR
ports, and any paired remote or repeater. Device list rows carry the
routing as `emitters`, the record's three bytes `[a, b, c]` (`null` on
X1/X1S); in the snapshot it is the element's `device.extras`. The last
byte holds the hub (bit 0 built-in, bit 1 port 1, bit 2 port 2) and remotes
1-5 (bits 3-7); the middle byte holds repeaters (repeater n's built-in
emitter is bit 2(n-1), its port the next bit); the first byte belongs to
single-button RF devices and is never changed.

`GET /hubs/{id}/ir-emitters` lists the paired remotes and repeaters
(`paired`: `kind`, `number`, `name`, `online`, `port_cable`) with
`read_at`. It returns the last read without hub traffic (both `null`
before the first); `?refresh=true` reads the hub's list now (a few
seconds, control mode). `paired` is `null` when the hub did not answer.
Other hubs answer `409 not_x2`.

Change the routing with a device row edit (`PUT .../devices/{did}` with
the new `device.extras`): one record update, no remote sync. It is
refused with `422 out_of_scope` when no emitter is left, the first byte
changes, the hub bits change to a mix other than all, built-in, port 1,
port 2 or none, or the hub is not an X2. The routing applies to commands sent to the device; a
payload play always fires from the hub's own emitters.

## Access

Every route has exactly one access class. The operator's side (setting
up access, making tokens, recovery) is in
[Security](running-server.md#security).

| class | routes | credential |
| --- | --- | --- |
| read | `GET`/`HEAD` except the admin routes below, including `GET /auth`, and the `/events` WebSocket | none |
| control | operation ids `startActivity`, `stopActivity`, `sendCommand`, `findRemote`, `resyncRemote`, `playPayload`, `scanForHubs` | none |
| public | `POST /auth/setup`, `POST /auth/login`, `POST /auth/logout` | none |
| write | routes outside the other classes, including the `.../plan` previews, `POST .../snapshot/refresh`, `POST .../learn` and job cancel | a token or the panel's session, once claimed |
| admin | `PUT /auth/admin`, `/auth/tokens...`, `/auth/sessions...` (**their `GET`s included**), `PUT`/`DELETE /server/mqtt/config` and `POST /server/mqtt/test` | the panel's session only |

The server is **unclaimed** until someone creates the admin account
(a new installation, or one upgraded from 0.2.1 or earlier). While unclaimed, writes
need no credential, exactly as before, and admin routes answer `409
not_claimed`. `GET /server` reports `auth: {"claimed": true|false}` and
the mDNS TXT carries `auth=1` once claimed. The OpenAPI document
declares the security schemes `bearerAuth`, `tokenHeader` and
`sessionCookie` and sets `security` per operation (an empty list on free
operations); since it cannot know whether a server is claimed, a write
operation's security only applies once it is.

**Credentials.** A token (`sbx_...`) goes in
`Authorization: Bearer <token>`, or in `X-Sofabaton-Token: <token>` when
a reverse proxy's basic auth already uses `Authorization`. Any other
`Authorization` scheme is ignored and counts as no credential. A request
on a write-class route that carries a token is judged by the token alone.
Admin routes require a valid session. The control panel
uses its session cookie `sbx_session_<install id>` (`HttpOnly`,
`SameSite=Strict`, path `<root path>/api/`, `Secure` when the request
reached the server over https). Tokens are made in the panel; they never
expire and a token cannot call admin routes (`403 admin_required`).

**Origin guard.** Every request other than `GET`, `HEAD` or `OPTIONS`,
control and public routes included, that carries an `Origin` header must
come from the server's
own host and port (the `Host` header, or `X-Forwarded-Host` when
`--trusted-proxy` is set; the scheme is not compared), from
`--advertise-url`'s origin, or from an origin listed in
`allowed_origins`; anything else is `403 cross_origin_refused`, whose
detail names the Origin and Host it saw. Requests without `Origin`
(non-browser clients) skip this check. It applies before and after access
setup; upgrading can therefore affect cross-origin browser clients immediately.

**CORS.** Only origins in `allowed_origins` get CORS headers: preflights
are answered, responses carry `Access-Control-Allow-Origin` and expose
`ETag`, `Location`, `Retry-After` and `WWW-Authenticate`, and
`Authorization` and `X-Sofabaton-Token` are allowed request headers.
`Access-Control-Allow-Credentials` is never sent, and the server ignores
the session cookie on guarded writes from a listed origin, so such a page can
read, call control routes and, once claimed, write only with a token. Unlisted origins
get no CORS headers. The `/events` WebSocket is not subject to CORS.
Two exceptions: the embeddable remote's script, `/ui/embed/sofabaton-remote.js`,
is served with `Access-Control-Allow-Origin: *` to every origin (a
module script only runs cross-origin with it, and the element is what
tells an unlisted dashboard which origin to list); and a listed origin's
preflight carrying `Access-Control-Request-Private-Network: true`
(Chrome, public page to a LAN address) is answered with
`Access-Control-Allow-Private-Network: true`.
`GET /server/settings` returns `{"allowed_origins": {"value": [...],
"pinned": false}}` alongside the port settings. To change the list, send
`PUT /server/settings` with `{"allowed_origins": ["http://nas:8123"]}`
(or an empty list to remove all entries). A change applies at once;
the API returns `422 invalid_origin` for a value that
is not a bare `scheme://host[:port]`, `409 setting_pinned` when set by
the environment or a flag.

### Auth routes

Under `/api/v1/auth`, tag `auth`:

| method and path | class | body and answer |
| --- | --- | --- |
| `GET /auth` | read | `{claimed, signed_in, username, via}`: `via` is `"session"` for the panel's sign-in, `"token"` for a valid token, else `null` |
| `POST /auth/setup` | public, only while unclaimed | `{username, password, remember}`; creates the admin account, sets the cookie, answers the status |
| `POST /auth/login` | public | `{username, password, remember}`; sets the cookie, answers the status |
| `POST /auth/logout` | public | `204`; ends this browser's session and clears the cookie |
| `PUT /auth/admin` | admin | `{current_password, username?, new_password?}`; signs out every other session |
| `GET /auth/tokens` | admin | `[{id, name, hint, created_at, last_used_at}]`; `hint` is the token's last four characters |
| `POST /auth/tokens` | admin | `{name}` → `201` with the same fields plus `token`, the secret, returned only here |
| `PATCH /auth/tokens/{id}` | admin | `{name}`: rename |
| `DELETE /auth/tokens/{id}` | admin | `204`; revoke |
| `GET /auth/sessions` | admin | `[{id, remember, created_at, last_seen_at, expires_at, user_agent, current}]` |
| `DELETE /auth/sessions` | admin | `204`; sign out every session except the caller's |
| `DELETE /auth/sessions/{id}` | admin | `204`; sign out one session |

`remember: true` makes a session last 90 days, renewed with use;
otherwise the cookie ends with the browser and the server drops the
session after 12 hours without a request. Setup is accepted only from a
loopback, private or link-local client address, after trusted-proxy
resolution. Passwords need at least 8 characters. Token names are
unique (ignoring case) and at most 64 characters. Open panels learn of
a claim, an account change or a remote sign-out from a `server_event`
of kind `auth`.

### Access problems

| status | type | meaning |
| --- | --- | --- |
| 401 | `auth_required` | a write (or admin route) without a credential on a claimed server; carries `WWW-Authenticate: Bearer realm="sofabaton-x-server"` |
| 401 | `invalid_credentials` | an unknown or revoked token, an ended session, or a wrong username or password at sign-in |
| 403 | `admin_required` | a token on an admin route |
| 403 | `cross_origin_refused` | a browser request from an origin that is neither the server nor listed in `allowed_origins` |
| 403 | `setup_local_only` | `POST /auth/setup` from an address that is not loopback, private or link-local |
| 403 | `wrong_password` | `PUT /auth/admin` with the wrong current password |
| 404 | `token_not_found`, `session_not_found` | the id is unknown |
| 409 | `already_claimed` | `POST /auth/setup` when the admin account exists |
| 409 | `not_claimed` | an admin route or sign-in before the admin account exists |
| 409 | `token_name_taken` | another token has that name |
| 422 | `weak_password` | a password shorter than 8 characters |
| 422 | `invalid_origin` | an `allowed_origins` entry that is not a bare origin |
| 429 | `login_throttled` | too many failed sign-ins from this address; wait `Retry-After` seconds (five free failures, then a doubling wait capped at 60 s; never a lockout) |

## Web remote configuration

The server stores a per-hub JSON document for the web remote's layout:

```text
GET    /hubs/{id}/ui/remote-card        the document (null until one is stored)
PUT    /hubs/{id}/ui/remote-card        {"document": {...}} replaces it (64 KB max)
DELETE /hubs/{id}/ui/remote-card        back to the card's defaults
```

The document holds the same keys as the Home Assistant card's YAML,
minus `entity`, `theme` and Home Assistant actions (custom favourites
that call a Home Assistant action are dropped; those that name a hub
command stay). See the [web remote guide](web-remote.md) for the visual
editor and URL parameters. `PUT` and `DELETE` are writes (a token or the
panel's session once access is set up); the remote page itself only
reads and uses control routes. The UI pages and their assets are outside the
API contract; the configuration document routes are in OpenAPI.
The control panel lives at `/ui/`; `/` and legacy `/harness` redirect there.

## Snapshot

`GET /api/v1/hubs/{id}/snapshot` is the hub's structural configuration
(devices, activities, commands, bindings, macros, favorites; no IR
payloads) projected from the library's cache with **no hub traffic**.
`snapshot_id` identifies the configuration content and is stable when that
content survives a restart. Send this revision, quoted, as `If-Match` when
editing. The response's HTTP `ETag` is an opaque cache validator: retain it
verbatim for `If-None-Match`, which returns 304 only when the whole
representation is unchanged. Do not assume the ETag and configuration
revision are equal; provenance (`fetched_at`, `complete`, `editable`)
changes the ETag without changing the configuration revision, so a poll
that gets 200 with the same `snapshot_id` is a provenance change.
Every entity carries `complete`,
`editable` and `fetched_at`. These describe the server's copy, not the
hub: the hub can be edited outside this server at any time (the vendor
app, another client) and does not say so, so the server gives no
freshness verdict. Show `fetched_at` and offer a refresh; the
`app_state` event with `connected: false` (a vendor-app session through
the proxy just ended) is one good moment for that offer.

The library reads initial catalogs automatically when the hub connects.
`POST /hubs/{id}/snapshot/refresh` with
`{"device_id": 5}` or `{"activity_id": 101}` re-reads one entity; an
empty body re-reads the whole hub, which can take tens of seconds to
minutes depending on its configuration. Treat it as a user action.
Detailed refreshes are explicit; backups and write reconciliation also
read hub data. The server saves the library's state document on
`snapshot_changed` and when stopping a hub, and imports it before starting
the hub. This preserves previously fetched detail and its completeness
flags. A partial cache remains partial; absent or unreadable state starts
cold. Check `editable` before editing rather than assuming a restart made
the snapshot complete.

| Document | Use |
| --- | --- |
| Snapshot | Cached structural configuration; edit a copy and sync. It is not restorable. |
| Full backup bundle | Configuration plus command payloads; retain the whole bundle for restore. |
| State document | Opaque library cache persisted by the server; do not edit or submit it to restore. |
| Job | In-memory progress and outcome of one operation; lost on restart. |
| Apply record | Persistent documents, item outcomes and ID mappings for a document write; recovery and retention limits apply below. |

## Jobs

Anything that holds the hub for more than a moment answers `202` with a
job record: structural refresh, configuration writes, learn, backup,
restore and erase. Follow
it on the event stream (`job_event` messages carry the full record:
`status`, the last `progress`, the `result` or a `Problem` in `error`)
or poll `GET /hubs/{id}/jobs/{job_id}`; `GET /hubs/{id}/jobs` lists
recent ones, and every hub view (`GET /hubs`, `GET /hubs/{id}`) carries
`active_job` (queued or running now) and `last_job` (the newest finished
one, whatever its outcome), so one list call tells a client what each
hub is doing. A hub view also carries `cache`, the cache version
(`epoch`: when this hub's proxy started, ms; `generation`: the library's
cache generation; `snapshot_id`: the content id `If-Match` takes), null
while no proxy runs: rows holding another `snapshot_id` are out of date
when this version is newer than theirs (a newer `epoch`, or the same
`epoch` and a higher `generation` than the snapshot's `engine_generation`). One exception to "the full record": a backup's `bundle`
runs to megabytes, so only `GET /hubs/{id}/jobs/{job_id}` and the
download route carry it; the stream, the job list and the hub views show
the rest of that result (see [IR payloads, backup, restore](#ir-payloads-backup-restore)).
A finished backup job is announced again on the stream when its bundle is
downloaded, dropped or expires. One job runs per hub at a time (`409 hub_job_running`). Reads
are not rejected merely because a job runs, but a read that needs hub
traffic can wait or fail; keep the hub idle during IR learning.
Check the job's `cancellable` field before requesting cancellation with
`DELETE /hubs/{id}/jobs/{job_id}`:

| Operation | Cancellable | Stopping point |
| --- | --- | --- |
| Whole-hub refresh | yes | after the entity in flight |
| Single-entity refresh | no | runs to completion |
| IR learn | yes | ends the capture wait |
| Whole-document `sync_hub` / `resume_apply` | yes | after draining the item in flight |
| Row edits, intents, callback writes, backup, restore, erase | no | runs to completion |

Cancellation can remain pending while the current entity/item finishes.
Repeating the request while cancellation is pending changes nothing. Wait
for terminal status before another operation; disable/remove is refused
while a job holds the hub.

`202` means accepted, not successful. Terminal states are `done`, `failed`
and `cancelled`. On failure inspect both `error` and `result`, which may
describe partial changes. Job records are in memory and only recent ones
are retained; after a server restart, reconcile against a fresh snapshot
rather than assuming a lost job succeeded or failed.

## Writes

Two shapes, both jobs:

- **Intents** say what to change and the server derives the edit from
  the current snapshot: `POST .../activities/{aid}/rename`, `PUT
  .../activities/{aid}/buttons/{button}` (a code or a `ButtonName`
  alias such as `VOL_UP`, with an optional long press) and `DELETE` on
  the same path, `POST` / `DELETE` / `PUT .../favorites[/order]`,
  `POST .../devices/{did}/rename`, `POST .../commands/{cid}/rename`,
  `PUT .../devices/{did}/idle-behavior`; and the whole-entity ones:
  `POST /hubs/{id}/devices` (empty device of a class the hub can create), `POST
  /hubs/{id}/activities`, `DELETE /hubs/{id}/devices/{did}`, `DELETE /hubs/{id}/activities/{aid}`,
  `PUT /hubs/{id}/devices/order`, `PUT /hubs/{id}/activities/order`, `PUT /hubs/{id}/name`.
  `If-Match` is optional and honours the snapshot's `snapshot_id` revision.
- **Row edits** for an editor that works on the document: change one
  `activities[]` or `devices[]` element of the snapshot, preview with
  `POST .../plan`, then `PUT` it back with `If-Match` (required: `428`
  without it, `412` when the snapshot moved). Only the named entity may
  differ from the snapshot (`422 out_of_scope`). One exception: an
  activity edit that picks an input for a device appends to that
  device's `input_record`, so `PUT /activities/{aid}` (and its plan
  route) accepts an optional `devices` list next to the activity's own
  fields, holding the `devices[]` elements the edit touched. They are
  applied with the activity in the same job; only a device's input
  record, idle behaviour and command names may differ. A device PUT and
  its plan preview allow command removal: omitted commands are deleted,
  their references are cascaded by the hub and display order is rewritten.
  Input writes append entries; removal and reordering of existing input
  entries are not applied, even if the job succeeds.

`If-Match` compares the cached configuration revision. Sync-based row edits
and intents also re-read the target before writing, but compare only
device bindings/macros and activity bindings/macros/favorites, with
normalization exceptions. Names, payloads and device-head fields are not
fully compared. A detected difference fails with `sync_failed` at
`stale_check`. These routes use the library's `strict=False` default, so an
unreadable or incomplete preflight can allow the write to proceed. There is
no REST strict-mode option for row edits. Whole-document sync requires
complete live reads, but uses the same limited comparison tables.
Whole-entity operations (create, delete, reorder, hub rename, restore) use their own validation;
they do not all perform this live baseline comparison. Configuration writes
are refused up front while an app holds the hub (`409 hub_busy`).

The `device_class` on create is a protocol class, not an appliance category
such as TV or receiver:

| Hub | Creatable classes |
| --- | --- |
| X1 | `ir`, `wifi_roku`, `wifi_hue`, `wifi_sonos` |
| X1S | X1 classes plus `wifi_ip` |
| X2 | X1S classes plus `wifi_mqtt` |

Payloads and device fields must match the class/model. This table describes
implemented create support; see the [bench notes](https://github.com/m3tac0de/home-assistant-sofabaton-x1s/blob/main/docs/protocol/live-hub-testing.md)
for which workflows have been tested on hardware.

## Whole-document writes

An editor that changes many things at once puts the whole edited
snapshot back: `PUT /api/v1/hubs/{id}/snapshot` with the document
`GET /hubs/{id}/snapshot` returned, edited, and the quoted `snapshot_id` in `If-Match`
(required). New devices and activities carry a negative placeholder id
of the client's choosing (every reference to them uses the same negative
id; the hub assigns the real one and the result's `id_map` says which);
a removed entity must be removed from every activity in the same
document; array order is display order. `POST /hubs/{id}/snapshot/plan` previews
the ordered items without writing and performs structural validation
shared with `PUT` (`422 dangling_reference` / `out_of_scope` /
`invalid_request`, `409 entity_not_editable` / `snapshot_incomplete`).

A successful preview does not validate every command's wire encoding or
guarantee hub acceptance. The [integration guide](https://github.com/m3tac0de/home-assistant-sofabaton-x1s/blob/main/sofabaton-x-server/docs/platform-integration.md#editing-the-whole-document)
shows the distinct REST payload and document `restore_data` formats.

The `PUT` answers `202` with a cancellable `sync_hub` job. The server
requires live reads of affected entities before the first write, then runs
items in order in one batch. Requested remote-sync triggers and snapshot
notifications are coalesced: at most one explicit trigger when required;
an unchanged document can finish without a change event. Follow the job's
terminal status to determine completion.

Apply records are saved under `data/applies/<hub_id>/` after each item and
when a created ID becomes known. Read them with `GET /hubs/{id}/applies`
or `GET /hubs/{id}/applies/{apply_id}`; `DELETE` on the latter forgets the
record, not the hub changes.

### Recovery and retention

| Outcome | Job status | Apply status | Next step |
| --- | --- | --- | --- |
| All items completed | `done` | `success` | adopt the resulting snapshot |
| Partial, uncertain or refused item | `failed`, error `apply_stopped` | `stopped` | inspect item outcomes and hub state before recovery |
| Cancellation drained by the apply runner | `cancelled` | `cancelled` | inspect the drained item's outcome before recovery |
| Abrupt server restart | in-memory job lost | last persisted status, possibly `queued`/`running` | refresh and reconcile; no automatic restart recovery |

`POST /hubs/{id}/applies/{apply_id}/resume` accepts stopped or cancelled
records. **Resume is not currently duplicate-safe for uncertain creates**:
lost acknowledgements/readback can cause a create to repeat, and a crash
checkpoint can omit an in-flight write. Do not automatically resume these
cases. Preserve the record, refresh and inspect the hub, and construct a
new edit from that reconciled state when the intended changes are clear.
Records left `queued` or `running` by an abrupt restart are not reconciled
on startup and the resume endpoint rejects them. See the
[library limitations](https://github.com/m3tac0de/home-assistant-sofabaton-x1s/blob/main/sofabaton-x/README.md#current-document-write-limitations).

An `Idempotency-Key` can make a repeated `PUT` of the same document return
the existing job view (`200`), but **control and `If-Match` checks run before
key lookup**. The original retry can therefore return `412` after the first
write changes the revision. Check jobs and apply records after a timeout;
do not blindly resubmit the old document with a newer revision. Once those
checks pass, reusing a key with a different document returns
`409 apply_key_reused`. Keys cease to protect against repeated submission
when their apply record is deleted or pruned.

`apply_keep` (default 20) limits terminal records per hub: **`success`,
`stopped` and `cancelled` all count**, so even a resumable record can be
pruned. `queued`/`running` records are not automatically pruned. Export any
record needed for diagnosis before deleting it or allowing retention to
remove it.

## IR payloads, backup, restore

A code in any format your platform has (`{"pronto": ...}`,
`{"descriptor": "P:NEC1 D:4 S:5 F:21"}`, `{"timings_us": [...],
"carrier_hz": 38000}`, or the hub's own `{"hex": ...}`) can be fired
once with `POST /hubs/{id}/play`, saved as a new command with `POST
.../devices/{did}/commands`, or written over an existing one with `PUT
.../commands/{cid}/payload`; `GET .../commands/{cid}/payload` reads what
the hub holds for a command of any device class, with `kind` `raw` or
`descriptive` (IR), `network` (a decoded wifi request) or `record` (a
Bluetooth key, a `wifi_mqtt` record). Only IR payloads play. `POST /hubs/{id}/learn` arms the hub's receiver and
returns the captured code as the job result. The play, command-create and
command-payload PUT routes accept **IR formats only**; the GET payload
response is not a valid write body. For non-IR edits, use command-row
`restore_data` in a device or whole-document PUT, preserving the stored
metadata and class-appropriate fields.

`POST /hubs/{id}/backup` reads a full, restorable bundle as a job
(minutes). The server keeps no backup archive: it holds the finished
bundle in memory for **five minutes** so the client can take it, and the
file the client saves is the backup. While it is held, read it from the
job record (`GET /hubs/{id}/jobs/{job_id}`, `result.bundle`) or download
it as a file with `GET /hubs/{id}/jobs/{job_id}/bundle` (an attachment
named `<date>_<time>_<hub name>.json`; as often as needed). Drop it early
with `DELETE /hubs/{id}/jobs/{job_id}/bundle` once saved. Another backup
on the same hub replaces it at once, so a hub never holds more than one
bundle. Next to `bundle`, the result carries `filename`, `activities` and
`devices` (counts), `captured_at`, `payload_profile`, `bundle_available`,
`bundle_expires_at`, `bundle_downloaded` and `bundle_expired`; after the
bundle is gone the download route answers `410 bundle_expired`.
`POST /hubs/{id}/restore` with
`{"bundle": ..., "replace": true}` erases first and then writes the
bundle back. The bundle and its entity references are validated before erase.
With `replace` omitted or false, restore is additive and assigns new ids.
Structural snapshots and backups made with `include_blobs: false` are not
restorable. Keep the complete full-backup bundle, not just its job header.

`POST /hubs/{id}/erase` and a replacing restore are whole-hub destructive
operations. Device/activity deletion and payload replacement can also remove
existing configuration. A failed restore is not rolled back: inspect its
result (`failed_at`, restored counts, `device_id_map`, `snapshot_id`, and
`erased`: a replacing restore that fails after its erase leaves an empty or
partial hub, reported as `502`) and the current snapshot before recovery.
Choose recovery after inspecting that state. Repeating a replacing restore
erases again; an additive retry can duplicate entities. While a restore,
sync or another exclusive configuration operation holds a hub, a read that
needs hub traffic waits instead of interrupting it. The read answers
`504 hub_timeout` if that wait times out. If a write request times out, check the hub's jobs
before submitting it again.

## Button events

The hubs never report presses of IR or Bluetooth commands, but a Wifi
device's commands call an address when pressed. The server turns that
into button events: it deploys a **callback device** on a hub, a managed
Wifi device whose commands call the server's own listener, and relays
every press to your platform.

```
POST /hubs/{id}/callback-device        {"name": "Server", "slots": [{"label": "Play"}, {"label": "Pause"}]}
GET  /hubs/{id}/callback-device        the record: device_id, labels, target, stale, effective_destination
PUT  /hubs/{id}/callback-device        rename slots or change the power / input hooks in place (a job)
DELETE /hubs/{id}/callback-device      remove it from the hub and forget it (409 while activities reference it; ?force=true)
POST /hubs/{id}/callback-device/redeploy   deploy a stale one again from its stored spec
GET  /hubs/{id}/presses?after=<seq>    the catch-up view of the press stream
GET  /server/callback-listener         the listener's state; POST .../retry tries to bind it now
```

`PUT /hubs/{id}/callback-device` replaces the **complete desired spec**.
Omitted slots become defaults; omitted power/input hooks are cleared. To
rename safely, copy `name`, `slots`, `power_on_slot`, `power_off_slot` and
`input_slots` from the GET response's `spec`, change the intended fields,
and PUT all five back. Preserved IDs and generic bindings do not imply
preservation of omitted spec fields. The integration guide includes a
[copy-and-edit example](https://github.com/m3tac0de/home-assistant-sofabaton-x1s/blob/main/sofabaton-x-server/docs/platform-integration.md#10-button-events).

Hook slots are one-based (`1..10`); the callback URL uses a zero-based
index (`0..9`). The `press.slot` field is one-based when resolved.

Every deploy writes all ten slots (unnamed ones are `Button n`), each as
a short and a long press record: command ids `1..10` and `11..20`. Bind
them like any command with the generic routes (`PUT
/hubs/{id}/activities/{aid}/buttons/{button}`, favorites, activity membership); an
in-place update preserves independently created bindings except when a
new slot assignment replaces the same button, or removing a spec-owned
activity membership makes the hub drop that device's rows. On the X1S and X2,
`power_on_slot` / `power_off_slot` fire when an activity powers on or
off and `input_slots` are offered as activity-start inputs; the X1
ignores both (its firmware fires one power and one input callback per
transition regardless) and always calls port 8060.

Presses arrive as `press` messages on `/events` and in `GET
/hubs/{id}/presses`. Both carry `device_key` and the same `seq`, a counter of this server
instance; de-duplicate across the two channels by it, and after a
reconnect or a `dropped` message fetch `?after=<last seq you saw>`.
`expired: true` means presses newer than that were already evicted from
the ring (100 per hub); accept the gap. The `hello` message and `GET
/server` carry an `instance_id`: when it changes the server restarted,
the ring is empty and the sequence started over. `resolution` says how a
press matched the record: `deployed`, `stale` (the record is flagged
stale, see below), `unknown_slot`, `unknown_device`; nothing is dropped.

The listener is a separate plain-HTTP port (8060 by default, the same
default as the Home Assistant integration and Emulated Roku, so only
one of them can own it on a host). It runs while any hub has a callback
device, accepts only the hub's own address (or the forwarded client when
the peer is a `--trusted-proxy`) and answers every request at once; the
hub retries anything it dislikes. A port in use is not fatal: the deploy
still succeeds, `callback_listener_failed` is announced, `GET
/server/callback-listener` shows the error and the next retry, the
server keeps retrying with backoff, and `POST
/server/callback-listener/retry` tries at once.

Failures split two ways. An immediate `409` is something the record
alone decides: `callback_device_exists`, `callback_device_stale`,
`callback_device_not_stale`, `callback_device_referenced` (the detail
names the activities and reference kinds; an activity the server has not
read yet is named too, as "not read yet", because it may hold a
reference; pass `?force=true` to delete anyway), `callback_port_x1`. Anything
that needs the hub happens inside the accepted job and fails it with a
coded error: `callback_update_declined` (a record's label matches
neither what was deployed nor what you asked, so the device was edited
elsewhere; or the planner refused the diff; nothing was written) and
`callback_update_failed` (the hub rejected a step; the next update with
the same spec resumes).

If the device disappears from the hub (deleted in the Sofabaton app, an
erase), the record is marked `stale` (`callback_device_stale` server
event), presses that still arrive are tagged `resolution: "stale"`, and
`redeploy` creates it again from the stored spec. The server verifies
identity (brand, name and the callback path inside the first record)
before it clears the flag on its own. Every create, update and delete
writes its intent to `hubs.json` before the hub is touched; at boot and
before every deploy the server reconciles it, and a device it created
but forgot (a crash before the save, a lost data directory) is adopted
by that same identity check instead of being created twice
(`adopted: true` on the record).

## Wifi Commands

A hub can hold several of these managed devices. The callback device
above is one of them, under the reserved key `default`; the others are
**Wifi Devices**, each under a key the server mints, and the control
panel's Wifi Commands tab is built on them:

```
GET  /hubs/{id}/wifi-devices                  {devices, max_devices, transports, kinds, effective_destination}
POST /hubs/{id}/wifi-devices                  deploy a new one (a job); the result is its record, with its `key`
GET  /hubs/{id}/wifi-devices/{key}            one record
PUT  /hubs/{id}/wifi-devices/{key}            the complete desired spec, in place (a job)
DELETE /hubs/{id}/wifi-devices/{key}          remove it (409 while activities reference it; ?force=true)
POST /hubs/{id}/wifi-devices/{key}/redeploy   a stale one again from its stored spec
```

Bodies, records, jobs, problem types, stale detection and recovery are
the callback device's, per key; `/wifi-devices/default` and
`/callback-device` are the same record. What the keys add:

- A hub holds at most `max_devices` records (5, the callback device
  included); one more is a `409 wifi_device_limit`.
- A keyed device carries the brand `c0-<key>` on the hub. The Home
  Assistant integration marks its own Wifi Devices `m3-<key>-<hash>`, so
  a hub that has met both never has one side adopt, edit or delete the
  other's devices. The two are not interchangeable: a device made here
  does nothing in Home Assistant and the reverse.
- A `press` carries `device_key`, the key of the device it resolved to
  (`null` for an `unknown_device`), next to `device_id` and `slot`.
- A slot can say where its command goes, as a slot of the Home Assistant
  card does. Next to `label` and `long_label`: `favorite` and `button` (a
  hub button code, the `button_code` of `GET .../buttons`) apply in every
  activity of `activities`; `long_press` also binds the slot's long
  record (command `slot + 10`) to that button's long press;
  `input_activity_id` makes the command that activity's input, performed
  while it starts (X1S/X2). One slot per button and one slot per input
  activity; a power slot cannot also be an input. Invalid IDs and
  conflicting claims are `422`. Normalization clears `activities` when
  neither `favorite` nor `button` is set, and clears `long_press` without
  a button. The update writes these in place with the rest of the spec: the device
  joins the activities it names, and its own page gets the buttons, which
  is what lets an activity pick it as its volume or navigation device.
  Ownership is by history: the server removes a favorite, a button or a
  membership only when an earlier spec of this device put it there. A new
  slot assignment can replace an existing button assignment. One consequence to
  know: a spec that stops naming an activity leaves it, and the hub then
  drops every row of the device in that activity. An activity id the hub
  does not have fails the job with `callback_update_declined`
  (`activity: ...`). `DELETE` asks for `?force=true` only for references
  the device's own slots did not make.
- Every record and the create body carry `transport`: `"http"` or
  `"mqtt"`. The list's `transports` says what a new device on this hub
  may use, the preferred one first; see [MQTT](#mqtt). It is fixed at
  deploy: changing it is a delete and a new device. The POST default is
  `"http"`, even when `transports` lists MQTT first; send `"transport":
  "mqtt"` explicitly. PUT ignores `transport` and retains the deployed one.
  `POST /callback-device` always deploys HTTP.
- Every record and the create body also carry `kind`: `"commands"` (the
  default) or `"homekit"`, a device whose ten slots are also the ten
  buttons of a switch in [Apple Home](#apple-home). The list's `kinds`
  says what a new device may be; `"homekit"` only when the server has
  HomeKit (`homekit` in `GET /server`'s `features`), otherwise a create
  asking for it is a `409 homekit_unavailable`. For a `homekit` device the
  server picks the transport, the first of `transports`, and ignores the
  body's. Like the transport, the kind is fixed at deploy.

### MQTT

An X2 can deliver presses through an MQTT broker instead of calling the
server. It needs
no callback listener, no callback address and no port 8060 involved. The
device's command records are inert; at press time the hub publishes
`{"device_id": <hub device id>, "key_id": <command id>}` to `<MAC>/up`
(the MAC in upper-case hex, QoS 0, not retained) on **the broker set in
the Sofabaton app**. Give the server the same broker (in the control
panel under **Server settings → MQTT broker**, or with `--mqtt-host`, see
[Settings](running-server.md#settings)) and:

- `GET /hubs/{id}/wifi-devices` answers `transports: ["mqtt", "http"]`
  for an X2 whose MAC is known, `["http"]` for every other hub and for a
  server without a broker. `POST /wifi-devices` with `"transport":
  "mqtt"` anywhere else is a `409 mqtt_unavailable` that says why.
- An mqtt record has `target: null` and `mqtt_topic: "<MAC>/up"`. The
  callback listener is only wanted while an `http` device exists.
- The server subscribes to the topic while a device uses it (one
  connection, one subscription per hub; `GET /server/mqtt` and the `mqtt`
  block of `GET /server` show `configured`, `connected`, the topics and
  the last error). It never publishes. It reconnects with backoff.
- A press comes out as the same `press` message with `transport:
  "mqtt"` and an empty `source`. `key_id` 1..10 is a short press of that
  slot, 11..20 the long press. A retained message is never a press and is
  dropped; so is a publish from a device the server does not manage (your
  own MQTT devices made in the Sofabaton app share the topic).
- The broker settings: `GET /server/mqtt/config` (free; `source` is
  `none`, `panel` or `startup`, `editable`, the fields, `password_set`,
  `devices_using`, never the password). `PUT /server/mqtt/config` stores
  them in `mqtt.json` and reconnects at once; leave `password` out to keep
  the stored one (only while host, port, user name and TLS settings stay
  the same: otherwise it is dropped and the answer says
  `password_dropped: true`), send it empty or null to remove it. The body
  is the complete desired broker configuration: omitted non-password
  fields take their schema defaults. `DELETE
  /server/mqtt/config` forgets it. `POST /server/mqtt/test` takes the same
  body, connects once and answers `{ok, error, elapsed_ms}` without
  saving. These three are admin routes (the panel's sign-in; a token gets
  `403 admin_required`, an unclaimed server `409 not_claimed`). PUT and
  DELETE return `409 setting_pinned` while flags or the environment set
  the broker. An admin may still call the test API with supplied settings;
  the panel displays startup settings read-only.
  Invalid settings are `422 invalid_mqtt_config`.
- **Activity state.** The X2 also publishes every activity transition
  to `activity/<MAC>/activity_control_up` (`{"activity_id", "state"}`,
  `255` = everything off), early in its power sequence. The server
  subscribes to it for every enabled X2 whose MAC is known, device or no
  device, and feeds the change to the library the way the Home Assistant
  integration does: `activity_changed` fires and `GET /hubs/{id}/activity`
  flips at once, the hub session's own refresh reconciles afterwards, and
  commands sent before the hub reports ready are held (at most 60 s;
  a command into a running power macro fails and can interrupt it).
  Retained messages are dropped; pushes while the hub session is down or
  before its first activities read are ignored; an individual `off`
  counts only for the running activity. The activity topic shows in
  `GET /server/mqtt` `topics`. Removing the broker ends it.
- Saving or removing the broker emits `server_event` kind `mqtt_config`
  with an empty `hub_id`. Removing it stops MQTT press reception for
  existing MQTT Wifi Devices; it does not delete or convert those devices.
- Everything else is the same: in-place updates, slot bindings, stale and
  redeploy, delete. The broker test checks the server's connection only;
  whether the hub reaches the broker is between the hub, the app and
  the broker. If presses do not
  arrive, check the broker settings in the app first.

In the panel, **Add** deploys an empty device at once and opens it. The
detail view edits a draft (the device's name, the power ON / OFF commands
and, per slot, the card's dialog: name, favorite, physical button, long
press, activities, activity input) and **Sync to Hub** writes it in place
with one `PUT`. Taking a button another slot holds moves it; taking one
another Wifi Device holds also clears it from that device, with a second
`PUT` after the first. A slot nobody touched (`Button n`) shows as **Make
Command**; clearing a slot returns it to that. The tiles carry the card's
meta line: a heart, the button's icon, the long-press icon and "in N
activities", or the power or input role. A device the hub lost shows **Missing from hub** and
offers **Redeploy**. The line under the slots says which address the
device calls; when the server's address has changed since the deploy, or
the listener is not running, the view says so there.

## Apple Home

The server can run HomeKit accessories in-process (HAP-python, the
server's `homekit` extra; the container image has it): a TV per
hub, and one bridge for every `homekit` Wifi Device. The user guide is
[Apple Home](apple-home.md). `GET /server` lists `homekit` in `features`
when the server has it.

```
GET  /hubs/{id}/homekit            the hub's TV: {hub_id, enabled, running, waiting, paired, controllers, name, inputs, port, last_error, next_retry_at}
PUT  /hubs/{id}/homekit            {"enabled": true|false}: the TV switch; answers the view
GET  /hubs/{id}/homekit/setup      {hub_id, setup_code, setup_uri, paired}
POST /hubs/{id}/homekit/reset      forget every pairing of the TV; answers the view
GET  /server/homekit               the bridge: {wanted, running, paired, controllers, name, devices, port, last_error, next_retry_at}
GET  /server/homekit/setup         {setup_code, setup_uri, paired}
POST /server/homekit/reset         forget every pairing of the bridge; answers the view
```

- **The TV** runs while its switch is on and the hub is enabled. `waiting`
  is true until the hub has shown its activities, which become the
  inputs. Pairings survive the switch going off.
- **The bridge** has no switch. It carries the `homekit` Wifi Devices
  (with a hub device id) of every registered hub, a disabled hub's
  included, so disabling a hub leaves its switches and their automations
  in Apple Home; it runs while any enabled hub has one. `devices` counts
  them. A
  device's switch has ten `StatelessProgrammableSwitch` services, named
  after its slot labels, in slot order; a `press` with `press_type:
  "short"` fires a single press of its slot's button, `"long"` a long
  press. Accessory ids are kept per device, so automations stay bound
  across renames and restarts.
- **Setup codes are credentials.** Both `setup` routes are write class:
  once access is set up they answer a token or the panel's session only.
  The server never logs or prints a setup code. `setup_uri` is the
  `X-HM://` payload of the QR code.
- **Ports:** each accessory takes the next free TCP port from
  `homekit_port` (21064) once and keeps it; `port` says which.
  `last_error` and `next_retry_at` describe a start that failed and its
  next try.
- `server_event` says `homekit_enabled`, `homekit_disabled` and
  `homekit_reset` with the hub's id, and `homekit_bridge_reset` with an
  empty `hub_id`.

## Discovery

The physical hub stops advertising while the official app is connected
directly to it. Close the app before discovery and initial registration;
repeated scans cannot find a hub that is not advertising. A previously
seen entry can remain in the discovery table, so `present: false` does not
by itself mean the hub is offline. Use registered hub status for availability.

The server browses for hubs for as long as it runs and keeps a table of
what it has seen: `GET /api/v1/discovery/hubs` lists physical hubs
(`key` is the MAC when the advertisement carries one, else the host),
whether each is currently advertised (`present`), and the configured
hub it matches (`registered_hub_id`) if any. `POST /api/v1/discovery/scan`
with `{"timeout": 5}` listens for that long and returns the table, for
platforms that want a synchronous answer. Advertisements from this
server's own proxies are recognised and left out. New and vanished hubs
arrive on the event stream as `hub_discovered` / `hub_lost`.

To register a discovered hub, `POST /api/v1/hubs` with the entry's
`config` object. A record from your platform's own mDNS stack works the
same way: pass `host`, and `mac`, `name`, `txt` and `hub_version` when
you have them; filter out advertisements carrying `HA_PROXY=1` (they
are proxies, and the server refuses them with a pointer to the hub they
front).

The server advertises itself as `_sofabaton-x._tcp.local.` with TXT
`version`, `api`, `path`, `hubs` (count), `base_url` when `--advertise-url`
is set, and `auth=1` once access is set up (writes then need a token;
see [Access](#access)). Use `base_url` when present, otherwise
`http://<SRV host>:<SRV port>`, as the **server base URL**. Append `path` to
obtain the **API root** for hand-written calls. Generated clients use the
server base URL because OpenAPI operation paths already include `/api/v1`.
Preserve a reverse-proxy prefix and avoid appending `/api/v1` twice.

## Events (WebSocket)

`ws://<server>:8480/api/v1/events` streams every hub's events on one
connection; add `?hub_id=<id>` (repeatable) to narrow it. Messages are
JSON objects discriminated by `type`:

| type | payload |
| --- | --- |
| `hello` | once on connect: `server_version`, `api_version`, `instance_id`, `hubs` (`hub_id`, `enabled`) |
| `hub_event` | `hub_id` and the library `event` (`seq`, `kind`, `payload`): `activity_changed`, `activity_list_updated`, `hub_state`, `app_state`, `status_changed`, `catalog_ready`, `snapshot_changed`, `ota` |
| `server_event` | `hub_id` and `kind`: hub lifecycle/discovery events (`hub_added`, `hub_removed`, `hub_enabled`, `hub_disabled`, `hub_proxy_enabled`, `hub_proxy_disabled`, `hub_local_address_changed`, `hub_rekeyed`, `hub_host_changed`, `hub_discovered`, `hub_lost`), callback events (`callback_device_stale`, `callback_device_restored`, `callback_listener_started`, `callback_listener_failed`) and Apple Home events (`homekit_enabled`, `homekit_disabled`, `homekit_reset`, and `homekit_bridge_reset` with an empty `hub_id`); `update_check` with an empty `hub_id` says an update check finished (re-read `GET /server` or `GET /server/updates`); `auth` with an empty `hub_id` says access was set up, the admin account changed or sessions were signed out (re-read `GET /auth`); `mqtt_config` with an empty `hub_id` says the broker was saved or removed (re-read `GET /server/mqtt/config` and `GET /server/mqtt`) |
| `job_event` | `hub_id` and the `job` record, excluding a backup's `result.bundle`, on every transition: queued, running, each progress report, done / failed / cancelled |
| `press` | a button press delivered over HTTP or MQTT: `device_key`, `seq` (the server-instance press sequence, shared with `GET /hubs/{id}/presses`), `hub_id`, `device_id`, `command_id`, `slot`, `label`, `press_type` (`short` / `long`), `resolution`, `transport`, `source`, `received_at` (see Button events) |
| `hub_update` | only with `?hub_updates=true`: `hub_id`, `seq` and `hub`, the hub's whole view as `GET /hubs/{id}` returns it (`cache` included); one per hub right after `hello`, then whenever the hub, its jobs or its cache changed, coalesced per hub (0.15 s after the last change, at most 0.5 s after the first). `seq` counts across the connection's hub updates: drop one older than the last seen for its hub |
| `dropped` | `count` of older messages discarded because this client fell behind; sent before the next message that gets through |

`hub_event.event.seq` is the library's per-proxy counter, passed through
untouched. A gap means events were lost in a bounded queue; either the
library's consumer or the WebSocket client can fall behind. `press.seq` is
a separate server-instance-wide counter shared with press history; use
`(instance_id, seq)` to de-duplicate presses.
`hub_rekeyed` is the one to watch after registering by host: the id
becomes the hub's MAC once its banner is read. `hub_host_changed` says the
server saw the hub advertised from another address and followed it:
`config.host` changed and a running proxy was rebuilt there (re-read the
hub); the id, name, cache and layouts stay. Disabling a hub is
announced by `hub_disabled` alone (its proxy is gone before any link
event could be relayed); enabling it creates a new proxy whose
`hub_event.event.seq` starts over. A hub transport reconnect alone does not
reset that proxy counter. On reconnect, a `dropped` message or a sequence gap,
re-read the hub list, status, relevant snapshots and outstanding jobs;
hub and job events have no replay history. Presses have the bounded
catch-up history described above. Inbound text is ignored.
The message types are published as components in the OpenAPI document
(`WsHello`, `WsHubEvent`, `WsServerEvent`, `WsJobEvent`, `WsPress`, `WsHubUpdate`, `WsDropped`)
for generators.

Writing a platform integration? Start with
[docs/platform-integration.md](https://github.com/m3tac0de/home-assistant-sofabaton-x1s/blob/main/sofabaton-x-server/docs/platform-integration.md): finding
the server and the hubs, the endpoint rule, the error table, the event
stream, pairing with registered hubs, and optional snapshot, job and editing
flows.
