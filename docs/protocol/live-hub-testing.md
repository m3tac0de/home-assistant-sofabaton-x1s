# Live Hub Protocol Testing

This note is for future debugging sessions that need to validate a wire-level
idea against a real hub without first wiring it into Home Assistant.

## ◇ Setup

Use a hub IP on the local network and run experiments from the repository root.
Keep Home Assistant actions, backups, and command syncs idle while testing so
the hub sees only the frame under test.

```python
import time

from custom_components.sofabaton_x1s.lib.x1_proxy import X1Proxy
from custom_components.sofabaton_x1s.const import HUB_VERSION_X1S

proxy = X1Proxy(
    "192.168.x.y",
    hub_version=HUB_VERSION_X1S,
    proxy_enabled=False,
    diag_dump=True,
    diag_parse=True,
)

proxy.start()
try:
    time.sleep(2.0)
    print(proxy.get_devices(force_refresh=True))
finally:
    proxy.stop()
```

For product code, keep hub requests flowing through `enqueue_cmd` or a higher
level hub method that uses it. Direct `_send_cmd_frame` calls are useful for
short experiments only.

### Capturing what the official app does (app-attached proxy)

To learn an opcode the app uses but we don't, run the proxy with mDNS
mirroring so the official app attaches *through* us, and log every frame.
The proxy relays app↔hub traffic transparently while `diag_dump=True`
records hex + parsed frames. Use the `sofabaton-x` async facade:

```python
import asyncio
from custom_components.sofabaton_x1s.lib.aio import AsyncXProxy, async_discover_hubs
from custom_components.sofabaton_x1s.lib.hub_versions import HVER_BY_HUB_VERSION

async def main():
    # Mirror the hub's own mDNS instance name + TXT so the app treats the
    # proxy as its paired hub (else the app finds the real hub directly).
    inst, txt = "X1-HUB-PROXY", {"HVER": HVER_BY_HUB_VERSION["X1"]}
    for h in await async_discover_hubs(timeout=6.0):
        if h.host == "192.168.x.y" and not h.is_proxy:
            inst, txt = h.name, dict(h.txt); break
    proxy = AsyncXProxy(hub_ip="192.168.x.y", hub_version="X1",
                        mdns_instance=inst, mdns_txt=txt,
                        diag_dump=True, diag_parse=True)
    async with proxy:
        await proxy.wait_connected(timeout=120)
        await proxy.wait_until_discoverable(timeout=10.0)
        # ... now open the app; it lists "X1 HUB" = us. Perform the edit.
        # While the app is attached the proxy is in OBSERVE mode
        # (can_issue_commands()==False); detach the app to regain control
        # and read state back (e.g. get_macros_for_activity + _macros_complete).
        while True:
            await asyncio.sleep(2)

asyncio.run(main())
```

The library needs Python ≥ 3.11 and `zeroconf`. Frames log at DEBUG under
logger `x1proxy`; `[WIRE]` lines are raw hex, `[FRAME]` lines are the
proxy's own decode (opcode name + family). Detach the app before any
proxy-issued read/write — `can_issue_commands()` is false while the app
owns the session.

## ◇ X2 Remote Status Row (battery)

X2 hubs expose a remote status row through `OP_REQ_REMOTE_STATUS` with payload
`00`; byte 9 of the reply is a battery percentage. A remote-battery sensor
built on this was removed in 2026-07 because the hub does not reliably provide
the data. The opcode constants and the `REMOTE_STATUS` reply decode remain in
`protocol_const.py` / `opcode_handlers.py` as protocol knowledge.

X1 and X1S hubs do not expose a confirmed live remote battery value through
the same request path. Do not surface a battery sensor for any model unless a
separate live network behavior is verified.

## ◇ Logging Checklist

- Capture request opcode, payload, and raw reply hex.
- Record hub model, hub firmware version when known, and whether a mobile app
  or Home Assistant operation was connected.
- Repeat the same request after a known state change when testing a value that
  should vary, such as battery level.
- Prefer neutral field names in notes and code until the field meaning is
  validated by behavior.

## ◇ Validated: activity-edit write flows (X1, 2026-07-07)

Captured by attaching the official app through the proxy (method above)
and performing each edit on a sacrificial activity, then reading state
back with the app detached. These back the live-activity-editor sync
engine (`docs/internal/live-activity-editor-plan.md`, items V1–V6). Hub
model X1 (firmware 17); byte layouts below are X1 — X1S/X2 use UTF-16BE
names and larger fixed records.

Frame recap: `a5 5a <len> <family> <payload...> <sum8>`; opcode high byte
= payload length, so the full opcode changes with payload size. Write
acks: `0x0112` (echoes macro key id) or the generic `0x0103`
(`payload[0]==0x00` = accepted). Hub delays on deletes were multi-second
(~8 s observed) — budget generous ack timeouts.

### Macro save = whole-record replace (family 0x12)

Payload = `[0x01][outer_seq_be2]` then body
`[0x01][total_pages_be2][act_id][key_id][step_count]` + N×10-byte step
rows + label slot (30 B X1, ASCII) + 1 B body checksum. Step row (10 B) =
`[device_id][key_id][00 00 00 00 00][fid][hold][delay]`.

- **Create** a user macro: write with `key_id = 0x00` ("assign one").
  The hub assigns a real key and **returns it in the `0x0112` ACK
  payload byte** (observed: assigned `0x04`). The app then writes a
  family-0x61 key-sort page and commits (`0x0165`).
- **Replace / shrink**: write again addressing the assigned `key_id`
  with a shorter body. Confirmed truncating: a 5-step macro rewritten to
  2 steps read back as exactly 2 steps, no stale tail. So the sync
  engine may rewrite POWER_ON/OFF and user macros at any length ≤ hub
  max with no separate "trim" step. (Item V1.)

Example (create then shrink, act 0x65, assigned key 0x04):
```
A→H a5 5a 5a 12 01 00 01 01 00 01 65 00 05 <5 rows> "test 5 step" ...   (create, key_id 0x00, count 5)
H→A a5 5a 01 12 04 16                                                     (0x0112 ACK, assigned key = 0x04)
A→H a5 5a 3c 12 01 00 01 01 00 01 65 04 02 <2 rows> "test 5 step" ...     (replace, key_id 0x04, count 2)
```

### Delete a key-row = 0x0210 (+ 0x61 reorder + 0x65 commit)

One primitive covers **button-binding removal, favorite removal, and
user-macro deletion** — the hub's binding table is uniform, so all
three are "delete the row for (activity, key code)".

- `0x0210` (family `0x10`, `FAMILY_FAV_DELETE`) payload `[act][key]`,
  ACK `0x0103`.
- If the deleted key participated in the favorite/macro sort order, a
  family-`0x61` key-sort rewrite of the *remaining* keys follows, then a
  family-`0x65` commit (`0x0165`). A plain hard-button binding removal
  needs no reorder (nothing in the sort changed) — just the delete +
  commit.

```
Button binding (UP=0xAE) removed from act 0x67:
  A→H a5 5a 02 10 67 ae 26     0x0210 delete [act 0x67][key 0xAE]   → 0x0103
  A→H a5 5a 01 65 67 cc        0x0165 commit                        → 0x0103

User macro (key 0x04) deleted from act 0x65:
  A→H a5 5a 01 62 65 c7                              0x0162 read current order
  A→H a5 5a 02 10 65 04 7a                           0x0210 delete [act][key]   → 0x0103
  A→H a5 5a 0e 61 01 00 01 01 00 01 65 01 01 02 02 03 03  family 0x61 key-sort (keys 1,2,3) → 0x0103
  A→H a5 5a 01 65 65 ca                              0x0165 commit               → 0x0103
```

`delete_favorite` (`proxy_activity_ops.py`) already sends exactly this
3-step sequence; it just restricts the id to favorites via
`_validate_favorite_fav_id`. Generalizing that guard to accept any key
id (button code or macro id) yields binding/macro delete for free.
(Items V2, V3.)

### Membership removal = rewrite power macros (no 0x024F)

Removing a device from an activity is **not** a dedicated opcode. The
app re-reads and **rewrites POWER_ON and POWER_OFF via family 0x12**,
dropping that device's power/input ref steps (`key 0xC6` power-on,
`0xC5` input, `0xC7` power-off). Observed: removing device `0x09`
dropped POWER_ON 8→6 steps and POWER_OFF 4→3 steps. Any bindings or
favorites pointing at the device would additionally be removed via the
`0x0210` delete above.

Note the add/remove asymmetry: **add** uses `0x024F`
`OP_ACTIVITY_DEVICE_CONFIRM` (full ordered member replay, see
`add_device_to_activity`); **remove** is pure reference rewriting.
Membership is derived from references, matching the offline
`reconcileActivityPowerMacros` model. (Item V4.)

2026-07-11 addendum: the hub does the reference cleanup itself.
Rewriting **one** power macro so it no longer references a device is
enough — the firmware cascade-removes the device from the activity,
stripping its rows from the *other* power macro and deleting its
keymap bindings, and acks that save with an off-key `0x0112` (see
"Validated: activity-edit engine emissions" below). The app's rewrite
of both macros + explicit `0x0210` deletes is thus belt-and-braces on
top of firmware behavior.

### Activity rename = 0x7B38 full-record write

`OP_ACTIVITY_CONFIRM` (`0x7B38`) writes the whole fixed-size activity
record (128 B on X1) with the new name in the label field. It is a
read-modify-write: preserve the trailing `fc XX fc YY` tail-token block
(needs-confirm flag etc.) or the hub rejects the save. Name is ASCII on
X1, UTF-16BE on X1S/X2. ACK `0x0103`.

```
A→H a5 5a 7b 38 01 00 01 01 00 01 00 65 01 01 00...00 "Watch Apple TV rename" 00... fc 00 fc 00 ... <sum>
```
(Item V5.)

### Command rename: unsupported by the app

The official app exposes no command-rename affordance, so there is no
trace to derive an in-place `0x0E` update opcode. Live editing hides the
command/favorite-rename affordance; offline backup editing keeps it
(restore rewrites the whole family-0x0E command record). (Item V6 —
resolved as "not offered live".)

## ◇ Validated: device-edit write flows (X1 + X1S, 2026-07-11)

Bench-validated the live *device* sync engine (`sync_device`,
`build_device_sync_plan`) end-to-end against both hub models by issuing
each write through the production engine on a sacrificial device
(X1 fw dev `0x09`, X1S dev `0x0A`) and re-reading the device
(`backup_device`, blob-free) after every leg. Both devices were synced
back to their pre-bench baselines and verified equal. Full frame logs
were captured with `diag_dump=True`.

Confirmed on **both** X1 and X1S:

- **Binding upsert on an existing device** — the family-`0x3E` keymap row
  write addressed with the device id as the entity id, including the
  long-press pair and in-place overwrite of an existing row. Stored rows
  read back as `{device_id: <self>, command_id, long_press_device_id:
  <self>, long_press_command_id}` — identical in shape to app-created
  reference rows.
- **Key-row delete at device scope** — `0x0210 [dev][key]` + `0x0165`
  commit, previously proven only for activities. The hub's binding
  table treats device and activity ids uniformly (split purely by the
  id range, `>= 0x65` = activity).
- **Device macro writes (power sequences 198/199)** — the single-page
  family-`0x12` write (`build_macro_step`, the device-create/restore
  builder; *not* the paged activity macro save). Step rows carry the
  device's own id as the device byte and the synthetic `0x4E20 + cmd`
  code as the 48-bit fid — app-written X1S baseline steps carry exactly
  that synthetic code, confirming the convention. Delay rows are the
  all-`0xFF` sentinel with the pause length in the final byte; they
  round-trip through write → hub → re-read. Grow, truncating shrink,
  and zero-step writes all land exactly; the label slot (30 B ASCII on
  X1, 60 B UTF-16BE on X1S) is preserved across rewrites. Since issue
  #315, a macro past one page (18 rows on X1S/X2, 21 on X1) goes out
  through the same builder as several pages (`build_macro_steps`, the
  paged activity save's layout); that paged create-step form is not yet
  benched.
- **Idle / automatic-power byte** — `0x0241` per-device write, both
  directions.
- **Multi-category plans** — one sync carrying macro + binding + idle
  writes executes serially ack-gated in plan order, and the differ
  emits only steps that actually changed.

Notes:

- Devices with no input record / key-sort configured capture as
  `complete=False`, which makes the stale pre-flight log a "skipped"
  warning instead of comparing. Harmless for the write paths, but such
  devices get a weaker pre-flight.
- The scope guard's immutable signature must exclude capture metadata
  (`captured_at`, `fetched_at`, `complete`, `payload_profile`,
  `key_sort`) — two captures of identical hub state differ in those.

## ◇ Validated: activity-edit engine emissions (X1 + X1S, 2026-07-11)

Bench-validated the live *activity* sync engine (`sync_activity`,
`build_activity_sync_plan`) end-to-end against both hub models — the
engine's **own emissions**, closing the §10 gate left open when the
opcodes/shapes were proven from app traces (2026-07-07). Every write
went through the production engine against a sacrificial activity
("Bench Test", `0x68` on both hubs, itself created live through
`restore_activity` — which validated the family-0x37 activity-create
path as a bonus) and was verified by re-reading the activity
(`backup_activity`) after each leg. Both hubs were synced back to their
captured baselines and verified equal (X1 byte-equal; X1S equal except
hub-stamped label-slot trailer metadata, below). Harness:
`scripts/hub-bench/bench_{10,11,20,30,40,50}_*.py`; frame logs captured
with `diag_dump=True`.

Confirmed on **both** X1 and X1S:

- **Favorites** — add (`command_to_favorite`; the hub assigns the next
  free fav_id from 1, and the engine's post-add re-read resolution maps
  content → live fav_id correctly), delete, and reorder
  (`favorite_order` content pairs resolved to current fav_ids; hub 0x63
  order table confirms the new order).
- **Paged activity macro save** (`build_macro_save_payload` →
  `_send_paged_macro_save`) — POWER_ON grow/shrink with a delay row
  (all-0xFF sentinel + pause byte) round-trips exactly; 48-bit step
  fids round-trip intact; `raw_label_slot` passthrough for 198/199 is
  byte-preserved across every save (X1 30 B ASCII, X1S 60 B UTF-16BE).
- **User-macro creation via direct fresh-key write** — writing the
  editor's `button_id` as-is (e.g. key `0x01`) is accepted by both
  hubs; the app's key-`0x00` assign-one path (hub assigns the key in
  the 0x0112 ack) is NOT required. User-macro delete via
  `0x0210 [act][key]` + `0x65` commit removes the row cleanly.
- **Bindings at activity scope** — write, in-place overwrite (incl.
  adding a long-press pair), and delete through the family-0x3E /
  0x0210 primitives round-trip exactly.
- **`member_replay`** (`add_device_to_activity`) — 0x024F member
  confirms + power-macro replays land; combined multi-category plans
  (member_replay → macro_write ×2 → binding_write → favorite_add →
  remote_sync) execute serially ack-gated in plan order.

Hub behaviors discovered (both firmwares unless noted):

- **Cascading member removal**: a macro save that drops a device's
  last power-macro reference makes the hub remove that device from the
  activity entirely — it strips the device's rows from the *other*
  power macro and deletes its keymap bindings, then acks `0x0112` with
  a payload byte that is NOT the macro key (observed `0x01`, ~1.2 s
  late). The final-page ack waiter must accept any `0x0112`;
  rejections still arrive as `0x0103` with a non-zero status.
- Keymap-derived favorites do not appear in the 0x63 favorites-order
  table until a reorder writes them; an activity whose favorites are
  all keymap-derived gets no 0x63 reply at all. Read favorites via the
  keymap; use 0x63 only as ordering evidence.
- **X1S only**: the duration byte on power-ref macro rows (0xC5/0xC6/
  0xC7) is hub-owned — the firmware rewrites it from the target
  device's power config (wrote 0, read back 1). Diffs must not treat
  that byte as editor-controlled on power-ref rows.
- **X1S only**: member operations stamp non-zero metadata into the
  reserved trailer of the 198/199 label slots (observed `d4 d4`); the
  raw_label_slot passthrough preserves it through subsequent saves, and
  baseline comparisons must treat the trailer region as hub-owned.

Engine bugs the bench caught (all fixed 2026-07-11):

1. `_activity_sync_current_favorite_fav_ids` refreshed the mapping
   fire-and-forget; the in-flight burst collided with the 0x0162 order
   request sent next and the hub dropped it (no 0x63 reply → spurious
   `favorite_order` failure). Now a synchronous keymap re-read.
2. `_macro_key_sequence_from_steps` truncated 48-bit step fids to one
   byte (`& 0xFF`).
3. `_send_paged_macro_save` pinned the final-page 0x0112 ack payload to
   the macro key, failing successful cascade-removal saves (above).

## ◇ Validated: backup/restore write flows (X1 + X1S, 2026-07-11/12)

Bench-validated the whole backup → restore pipeline live on both hub
models (`restore_device` for every present device class,
`restore_activity` rich, `restore_hub_bundle` append and replace modes,
`delete_device`, activity delete, `erase_configuration`). Program plan
and per-chunk logs: `docs/internal/backup-restore-bench-plan.md`;
harness `scripts/hub-bench/bench_6x/7x_*.py`. Every restore was verified
by re-reading the restored entity and comparing content against the
source with ids remapped and hub-owned bytes excluded
(`scripts/hub-bench/bench_compare.py`).

Confirmed:

- **Device restore round-trip byte-perfect** on X1 `ir` + `wifi_roku`
  and X1S `wifi_ip`: command blobs byte-equal, bindings (incl.
  long-press), power macros, input page, idle byte, key-sort.
- **`delete_device` (family 0x09)** — the per-activity confirm sweep is
  a correct no-op for a device in no activity; **the same family with
  an id >= 0x65 deletes that activity** (the delete path used for all
  bench cleanup; see opcodes.md).
- **Rich activity restore round-trip byte-perfect** (multi-member,
  14–18 bindings, up to 17 favorites, delay rows, user macros).
  Favorites replay through the live add path (0x3E map → 0x61 stage →
  0x65 commit); display slots are assigned dense over the lowest FREE
  keys — user macros share the favorite key space, so slots must skip
  macro/binding keys or the 0x3E map overwrites the macro row (live
  finding, chunk 6).
- **Bundle restore, append mode**: device-id remap, per-device
  command-id maps, dependency-ordered activities, `0xC5` "set input"
  ordinal re-resolution through source input → command map →
  destination input index.
- **Cross-activity chain steps (former item V7)**: a POWER_OFF step
  whose device byte references another activity is accepted by the
  family-0x12 write and restores with the byte remapped through
  `activity_id_map` (proven non-trivially: source 0x80 → assigned
  0x69). Runtime behavior (ending A actually starting B) has not been
  behaviorally observed live — only the write/remap path is validated.
  Known gap: the bundle orchestrator builds `activity_id_map` from
  in-bundle activities only, so a bundle activity chaining to an
  activity already on the hub but absent from the bundle is rejected;
  standalone `restore_activity` handles it via an explicit
  `activity_id_map={id: id}`.
  **Removed 2026-09-30 (CR-F3-19):** one activity never references
  another (ledger L-B25), so the remap, the dependency order and
  `activity_id_map` are gone; restore and the document planner now
  refuse such a row before any write.
- **HA-action blobs without inner-record trailer (former pending
  gate)**: the hub accepts the editor's trailer-less `wifi_ip` records
  as-is — every family-0x0E page acked `0x0103/0x00`, the record is
  stored verbatim (re-read byte-equal, still trailer-less; the 0x020C
  dump adds only the persist tail), and triggering the restored command
  fires the HTTP POST at the configured `host:port` with the exact
  `/launch/ha/...` path. No writer change needed on either side.
- **`erase_configuration` (0x001D)**: acked in ~20 s on both hubs,
  catalogs empty afterwards, no session drop observed (the documented
  reconnect tolerance went unused). Replace-mode bundle restore onto
  the erased hub rebuilt both hubs fully (X1 9 devices + 4 activities,
  X1S 13 + 4) with every entity content-equal to the pre-erase capture;
  on an empty hub the allocators reproduce the source ids exactly.

Hub behaviors discovered:

- **Single-member activities are GC'd by the device-delete sweep**:
  deleting *any* device purges every activity with exactly one member
  device, app-created or restored, regardless of binding count. Real
  multi-member activities are untouched. The purge can land *after* an
  immediately-post-delete catalog snapshot — don't trust one for purge
  conclusions.
- **`REQ_ACTIVATE` (0x023F) on a `wifi_ip` command delivers exactly
  one HTTP callback per frame — the earlier "infinite repeat" was a
  delivery-retry loop, not key-repeat** (settled X1S 2026-07-12,
  wifi-commands bench chunk 2, response-mode matrix). Against the
  integration's exact response shape (`HTTP/1.1 200` + body +
  `Connection: close`): one callback, then silence. Against the
  chunk-5 replica (`HTTP/1.0 200`, empty body): the storm reproduces
  (83 identical POSTs in 10 s, ~8.3/s) and **stops within ~5 s of the
  live listener switching to the accepted shape** — the hub retries
  delivery of the *same* callback until it gets a response it
  accepts. A well-formed `HTTP/1.1 404` + body is accepted as
  delivered (single callback — status code is not the criterion).
  Connection refused: the hub gives up, no queue — nothing arrived
  after the port reopened 15 s later. The exact accept discriminator
  (HTTP version vs body vs headers) was not isolated.
- The hub silently **drops any frame sent while it is streaming a read
  burst** — every write must quiesce reads first
  (`wait_for_read_burst_quiesce`).
- Family-0x0E saved records persist as `blob_body + 1-byte
  write-context tail`; backups must split the tail off `data_hex` or
  every backup→restore cycle grows the record by one byte
  (data-structures.md "Save-specific trailing checksum").

Engine bugs the program caught (all fixed, regression-tested):

1. Empty-keymap devices stamped `complete=False` on good captures
   (bare STATUS_ACK 0x07 never recorded the entity in
   `state.buttons`).
2. A dropped catalog request was committed as an *empty* catalog,
   wiping local state.
3. Write steps fired mid read-burst were silently dropped by the hub
   (device-create 0x0107 timeout).
4. Backup→restore grew non-IR records one byte per cycle (persist
   tail replayed verbatim).
5. X1S favorite restore rejected non-sequential display slots
   (0x013E echoes the slot; the 0x61 stage length derives from it).
6. `0xC5` input re-resolution never ran on real bundles (resolver read
   a `payload["inputs"]` key no producer emits; a unit test faked it).
7. Dense favorite-slot reassignment clobbered user macros at keys 1–2
   (favorite 0x3E map writes a keymap row at the slot's key; slots now
   skip occupied keys).

## ◇ Validated: Wifi Commands deploy pipeline (X1 + X1S, 2026-07-12)

Bench-validated the whole Wifi Commands hub-facing pipeline live on
both hub models: per-variant `create_wifi_device` (X1 Roku-replay,
X1S/X2 virtual-IP), the full `hub.async_sync_command_config` deploy
wire order (create → `add_device_to_activity` → `command_to_favorite`
+ `reorder_favorites` → `command_to_button` → `resync_remote`), the
re-sync/rollback cycle, and HTTP callback delivery. Program plan and
per-chunk logs: `docs/internal/wifi-commands-bench-plan.md`; harness
`scripts/hub-bench/bench_8x_*.py`, callback listener
`scripts/hub-bench/bench_wifi_listener.py` (mirrors
`roku_listener._write_response` byte-for-byte). Deploy-side
verification was by re-read (`backup_device` for the created device,
`backup_activity` for every touched activity); untouched activities
were required byte-identical.

Confirmed:

- **`create_wifi_device` both variants**: the full deploy profile
  (10 named slots → 20 command records with short + long-press,
  `power_on/off_command_id`, `input_command_ids`) writes and re-reads
  correctly. X1S virtual-IP records carry the callback `host:port`;
  the X1 Roku device record carries the callback IP. Every record's
  path is `/launch/<hub_action_id>/<device_id>/<command_index>/<short
  |long>`. Live-firing a command produces exactly one callback.
- **X1 command-id remapping**: the X1 Roku pipeline *writes* its
  family-0x0E records at key ids `0x18..0x2B`, but the hub re-exposes
  them in the command table as ids `1..20` — the same numbering the
  X1S writes directly, and the id space `REQ_ACTIVATE` and the
  power/input binding rows address on both variants.
- **Full deploy interplay** (both hubs): the device joins each
  activity's member table (prior members preserved); the activity
  POWER_ON/POWER_OFF macros gain `(dev, 0xC6)` / `(dev, 0xC7)` steps
  resolved through the device's family-0x12 power bindings; the
  POWER_ON macro also gains a `(dev, 0xC5, input_index)` step for
  every member (index 0 = no input); favorites beyond the 4th get a
  display slot via the explicit reorder (new favorites tail the
  pre-existing ones in add order); short + long-press button bindings
  land. Untouched activities stay byte-identical.
- **Re-sync heals exactly**: after the managed-device delete that
  opens a re-sync, recreate + re-deploy restores the activities with
  no duplicate members, exactly the deployed favorites/bindings, and
  correct macro step counts.
- **Rollback is clean**: `add_device_to_activity` against a
  nonexistent activity fails without partial writes; deleting the
  half-deployed device returns the catalog to baseline.

Hub behaviors discovered:

- **`REQ_ACTIVATE` runs the activity power macros, but only on a real
  state transition.** Driving activity on/off over TCP (`send_command
  [act, POWER_ON/OFF]`, HA's own production path) delivers the wifi
  device's power-on + input callbacks on idle→active and the power-off
  callback on active→idle — one each. A `REQ_ACTIVATE` that does not
  change state (already-active activity) is a no-op and emits nothing.
- **The activity input fires on a direct A→B switch of a shared
  device** (`bench_107_input_switch`, X1S 2026-07-15). With one wifi
  device a member of both activities (input cmd 3 on A, cmd 4 on B):
  idle→A delivers power-on + input-3; **A→B delivers only input-4 —
  no power rows**, the shared device is not power-cycled across the
  switch; B→idle delivers power-off. Per-activity inputs therefore
  cover the "always-on device, per-activity source" use case
  (issue #258) at the hub level. Reproduction note: the realtime
  current-activity emit (`proxy.state.current_activity`) is the only
  reliable activation signal for TCP-driven transitions — the catalog
  rows' `state` field reads empty on X1S, and an unverified first
  activation can silently no-op, turning an intended A→B probe into
  idle→B.
  Every re-sync begins by deleting the managed device, and any device
  delete GC's every one-device activity (backup/restore finding,
  re-confirmed here on both hubs). See the user-facing caveat in
  `docs/wifi_commands.md`.
- **The delete sweep does not restore overwritten bindings.** Deploy
  overwrites whatever a target hard button held; the subsequent
  re-sync delete removes the row, leaving the button unbound rather
  than returning it to its old function — a pre-existing binding on a
  deploy-target button is permanently lost across a re-sync cycle.
- **X1 quick-access order table keeps dangling ids after a delete.**
  The 0x0162 order table still lists a deleted device's favorite ids;
  a re-deploy's favorite-stage (family 0x61) is rejected `status=0x06`
  until the 0x3E map steps re-bind every dangling id, after which the
  stage + explicit reorder commit correct slots. X1S assigns fresh
  fav ids and shows none of this. Untested watch item: an X1 re-sync
  deploying *fewer* favorites than the prior deploy could leave order
  ids dangling with no map step to re-bind them.

Engine bug the program caught (fixed, regression-tested):

1. `_flush_buffer` sent directly from the shared `_local_to_hub`
   bytearray; `socket.send(bytearray)` holds a buffer-protocol export
   for the syscall, so a concurrent `send_local()` → `extend()` on
   another thread died with `BufferError: Existing exports of data:
   object cannot be re-sized`. Now sends from a snapshot copy
   (`transport_bridge._flush_buffer`).

## ◇ Validated: live-editor rename executors (X1 + X1S, 2026-07-13)

The Activities-tab live editor grew in-place rename of an activity or
device (deployed through the normal Sync) and immediate delete of either
(a device-delete family-0x09 write by id — activities live in the same
id table, so the one primitive covers both). Delete reused the existing
`delete_device`; the two rename executors were built and bench-validated
here against the sacrificial `Bench Test` activity and `test` device on
both hubs (rename → re-read → assert only the name changed, every sibling
and every other record field byte-identical → restore).

### Activity rename — `_sync_step_activity_rename`

Read-modify-write of the activity row the confirm/finalize opcode carries.
The name field sits at **offset 32** in the row payload — ASCII on X1
(60-byte field), UTF-16BE on X1S/X2 (the zero-padded region up to the tail
token block at offset 152). Patch the name in place, clear the X1S
needs-confirm flag, send via `OP_ACTIVITY_CONFIRM 0x7B38` (X1) /
`OP_ACTIVITY_ASSIGN_FINALIZE 0xD538` (X1S/X2), ACK `0x0103`. (Item V5,
now implemented.)

### Device rename — `_sync_step_device_rename`

Device rename is a device-record update via `FAMILY_DEVICE_UPDATE`
(`0x7B08` — the same commit the create flow ends with). The catalog
read-row body (120 B X1 / 210 B X1S) is **not** a drop-in write body: the
canonical write body is 123 B (X1), so the opcode-hi (= payload length)
only lands on `0x7B` when the full body is rebuilt. The reliable path is
therefore `parse_device_record` → swap the name → `build_device_create_payload`
(which reseals the trailing body checksum), then send for the device's own
id. Name at offset 29, ASCII on X1 / UTF-16BE on X1S. ACK `0x0103`. A raw
byte-patch of the read-row body is rejected (wrong length → wrong opcode);
the parser/builder round-trip is the fix. (Resolves the open device-rename
opcode item.)

## ◇ Validated: in-place command-payload overwrite (X1 + X1S, 2026-07-13)

Re-issuing a family-`0x0E` command-record write to an **already-occupied**
`(device_id, command_id)` **overwrites that command's payload in place** — it
does not allocate a new slot or duplicate the command. This is the write that
backs live command-payload editing (Hub tab → Devices → Edit → Commands → edit
payload, folded into device Sync). It settles item **V6**: while the app has no
command *rename* affordance to trace, the in-place `0x0E` *payload* update is now
directly proven, so the earlier "no way to derive an in-place `0x0E` update"
caveat no longer blocks a payload overwrite.

Bench-validated via the production primitive `IrBlobMixin.overwrite_command_payload`
(`bench_93_command_payload_overwrite.py`) on the X1 `Xbox` device (`0x06`) and the
X1S `Sonytst` device (`0x09`):

- **Idempotent overwrite** — writing a command's own bytes back leaves the whole
  device byte-identical (every command's `data_hex`, `button_code`,
  `library_type`, name) and creates no new slot.
- **Content overwrite** — writing a *different* real IR blob (sourced from another
  command on the same device) into the slot changes **only** the target's
  `data_hex`; its `button_code`, `library_type`, name, the command-id set, and
  every other command stay identical. Preserving the 48-bit `button_code` is what
  keeps bindings/macros that reference the command resolving.
- **Restore** — writing the original bytes back returns the device to baseline.

Preservation mechanics: the write reuses `build_command_write_steps` with
`button_id = command_id` (the device-command convention) and the command's
existing `button_code` / `library_type` read from `state.command_metadata`
(populated by the command-list fetch), with the label from the command label
map. `overwrite_command_payload` deliberately skips `_allocate_command_id` (which
refuses an existing id) and the sort-registration step (the slot already has a
display position). Observed `button_code` values are small ids (e.g. `0x01` for
`Power`), not the `0x4E20 + id` synthetic codes; both hubs preserved them
exactly.

The full device-Sync chain was also validated end-to-end
(`bench_94_command_payload_sync.py`, X1 + X1S): a blob-free structural baseline
plus an edited bundle carrying a `restore_data.edited` marker, run through the
production `sync_device` (`build_device_sync_plan` →
`_device_immutable_signature` scope guard → stale pre-flight →
`_sync_step_command_payload`). One `command_payload` step is planned and
dispatched, the target payload lands, everything else is preserved, and a
fetched-but-unedited payload (no marker) produces an empty plan — confirming the
planner keys on the edit marker, not a baseline-vs-edited byte diff.

**Non-IR classes overwrite the same way (X1 + X1S, 2026-07-13).** The full sync
chain was re-run on the sacrificial **wifi** devices (X1S `0x0A` wifi_ip, X1
`0x09` wifi_roku) and lands identically: overwriting by `command_id` hits the
right slot and changes `data_hex`, everything else preserved. This refutes the
earlier worry that X1's wifi records (stored at hub keys `0x18..` but re-exposed
as command ids `1..20`) would need special addressing — both the read and the
`0x0E` write go through the `1..20` command-table space, so they stay
consistent. Live payload editing is therefore offered for **all** device classes
(raw hex, or the structured form where a parser exists); only the *Test* button
stays IR-only (it uses `play_ir_blob`). One shape note: the wifi restore_data
export does not carry `button_code`, so the executor reads it (and
`library_type`) from `state.command_metadata`, not from the bundle row.

### Command rename rides the same record write (X1 + X1S, 2026-07-13)

The `0x0E` record carries the command's **label** slot alongside the payload
(30-byte ASCII on X1, 60-byte UTF-16BE on X1S/X2), so a rename is the identical
in-place rewrite with a *changed label and unchanged payload*.
`bench_95_command_rename_probe.py` rewrote one command's record with a new name
and its original bytes on both hubs: the hub **re-exposes the new label** (round-
trips through UTF-16BE on X1S) while the payload, `button_code`, `library_type`,
the command-id set, and every other command stay intact. Restore returns the
original name. Because bindings/macros reference the 48-bit `button_code`, not
the label, a rename cannot break references — it is reference-safe.

This settles item **V6** (command rename). Live command rename now ships:
`_sync_step_command_rename` fetches the command's current blob
(`request_ir_command_dump` + `split_play_blob_tail` — the record rewrite needs
the existing `library_data`, which the command-list fetch does not carry), reads
`button_code`/`library_type` from `state.command_metadata`, and rewrites the
record with the new label via `overwrite_command_payload`. The full Sync chain
(`sync_device` → `command_rename` step → fetch → relabel) is validated on both
hubs (`bench_96_command_rename_sync.py`, X1 `Xbox`/`0x06` + X1S `Sonytst`/`0x09`):
one `command_rename` step lands, the hub re-exposes the new name, and the
payload / code / type / id-set / other commands are untouched. A command with
*both* a rename and a payload edit is written once — the `command_payload` step
carries the new label — so no double write.

## ◇ Validated: command_add — new command via device Sync (X1 + X1S, 2026-07-13)

Persisting a **brand-new command record** from the live device editor's
"Add command" dialog is validated end-to-end through the production
`sync_device` chain (`build_device_sync_plan` → scope guard → stale
pre-flight → `_sync_step_command_add`). All runs were isolated on a
*clone* of a sacrificial device (`restore_device` → adds → `delete_device`),
so nothing permanent changed on either hub
(`bench_98_command_add_sync.py`: X1 `TCL C8K 2`/`0x07` clone + X1S
`Sonytst`/`0x09` clone; `bench_99_command_add_wifi.py`: X1 `test`/`0x09`
wifi_roku clone + X1S `Lights`/`0x0A` wifi_ip clone; 50/50 checks OK):

- **IR descriptor add** — a new-flagged row whose `restore_data.decoded`
  carries `class: ir` + a descriptor synthesizes the record via
  `build_descriptive_ir_blob_body` and lands through `persist_ir_blob` at
  the frontend's provisional command id. The stored bytes read back equal
  the synthesized body exactly (declared-length + magic + descriptor +
  four trailing nulls), `library_type` is IR-DB `0x0D`, and every
  pre-existing command stays byte-identical.
- **Raw-hex add** — a new-flagged row with only `data_hex` lands through
  `persist_command_record` with `library_type` **cloned from an existing
  command's cached metadata** (a device's commands share one codec) and
  `command_code 0` (no canonical button code asserted; the hub assigns on
  accept — readback shows `button_code 0` until then). The executor then
  runs the family-0x61 sort registration explicitly (persist_command_record,
  unlike persist_ir_blob, leaves it to the caller).
- **Decoded wifi add (cloned trailer)** — a new-flagged row whose decoded
  block carries the class fields plus a template command's `trailer_hex`
  re-encodes through `encode_decoded_blob` (round-trip verified by
  `_edited_command_data_hex`) and lands correctly for both `wifi_roku`
  (edited ECP path) and `wifi_ip` (full HTTP request shape). Readback
  decodes to the edited fields with the template trailer byte-for-byte.
  Shape note: captured wifi records on both hubs carry an **empty**
  trailer (the canonical backup body already strips the per-record
  checksum), so the template-trailer clone is a fidelity safeguard, not a
  load-bearing requirement in practice.
- **Display-sort registration** — after each add, the hub's family-0x61
  key-sort blob (read back via `fetch_device_key_sort`) lists the new
  command id. Devices without a prior key-sort blob get one created by
  the write: existing commands appear as `(id, 0xFF)` ("unset" — id-order
  display) and the new commands take positions `0, 1, …`. This matches
  the behavior the shipped `persist_ir_blob` service always had.
- **Scope guard** — an added command row *without* the dialog's
  `restore_data.new` flag fails the plan
  ("outside the live-editable fields"), on the hub, before any write.
  Command deletes still trip the guard (deleting stays in Backup → Edit).

## ◇ Validated: device head IP edit via device Sync (X1 + X1S, 2026-07-14)

The live device editor's Network-section IP edit is validated end-to-end
through the production `sync_device` chain (`build_device_sync_plan` →
scope guard → stale pre-flight → `_sync_step_device_ip`) with
`bench_100_device_ip_sync.py` — X1 `test`/`0x09` (wifi_roku) and X1S
`Philips hue 2`/`0x02` (wifi_hue, restored byte-identically). On both hubs:

- **Head IP rewrite** — the same `parse_device_record` → swap
  `ip_address` → `build_device_create_payload` → `FAMILY_DEVICE_UPDATE`
  record rewrite as device rename. The re-read record body differs from
  the original **only** in the tail IP marker window (6 bytes at
  `29 + 2*slot`: `FC 55` + 4 IP bytes) plus the trailing checksum; name,
  commands, and every other device are byte-identical.
- **No-op plan** — an identical baseline/edited pair plans zero steps.
- **Rename + IP compose** — one plan carrying `device_rename` *then*
  `device_ip` lands both head writes: each executor writes its rebuilt
  body back to the cached `raw_body`, so the second record rewrite builds
  on the first instead of a stale snapshot.
- **Round-trip restore** — syncing the original IP (and name) back leaves
  the record body byte-identical to the pre-bench baseline.

## ◇ Validated: activity display-order write — family 0x51 (X1 + X1S, 2026-07-14)

The activity list re-order (tools-card "Change order") is validated
end-to-end with `bench_101_reorder_capture.py` (app capture through the
proxy) and `bench_102_reorder_write.py` (our own write + read-back):

- **App capture (X1S)** — the official app's re-order sends ONE frame,
  opcode `0x1051` (family `0x51`, `FAMILY_ACTIVITY_SORT`), not
  per-activity row rewrites: 3-byte outer wrapper `01 00 01`, body header
  `01 00 01`, one `(0x00, activity_id, sort_position)` row per activity in
  display order, trailing body checksum (`sum(body[:-1]) & 0xFF`). Hub
  answers `STATUS_ACK 0x00`; the app follows with `REMOTE_SYNC (0x0064)`.
  Captured example (order 0x67→1, 0x66→2, 0x65→3):
  `a5 5a 10 51 01 00 01 01 00 01 00 67 01 00 66 02 00 65 03 3a d6`.
- **Sort byte read-back** — after the write, `CATALOG_ROW_ACTIVITY` rows
  report the new positions in the record's sort byte (body[6], i.e.
  payload[9]); the persistent cache and the frontend list order follow it.
- **Our writer (X1S + X1)** — `X1Proxy.reorder_activities` reproduces the
  frame byte-identically (golden-tested against the capture). Live: X1S
  write + read-back MATCH (and restored the pre-bench order); X1 reverse →
  MATCH, restore → MATCH. Same opcode works on both firmware generations;
  X1 rows carry the same sort byte.
- **Guards** — partial orders (not covering every catalog activity) and
  unknown ids are refused before any write; live-confirmed on X1.

**Blank activity create (X1S)** — `X1Proxy.create_activity` (the
tools-card "Add Activity" flow; `restore_activity` with an empty
synthetic payload) validated live: hub assigned the next id, the catalog
re-reported the new name, and the hub itself stamped the next sort
position (existing 1..3 → new row sort=4), so a fresh activity lands at
the end of the display order. Cleaned up via the standard delete. The
underlying family-0x37 create pipeline was already validated on X1 in
the backup/restore program; the zero-member variant has only been
exercised on X1S.

## ◇ Validated: device display-order write — family 0x11 (X1 + X1S, 2026-07-16)

The device list re-order (tools-card "Change order" under Hub → Devices)
is validated with `bench_110_device_reorder_write.py` (our own write +
read-back on both hubs):

- **Frame** — the device-side analog of the family-`0x51` activity write:
  ONE frame, family `0x11` (`FAMILY_DEVICE_SORT`), identical paged-write
  body, except each row leads with the device record's kind byte
  (record body[3], `0x00` on every record observed on X1/X1S — including
  Wifi devices) instead of the activities' fixed `0x00`:
  `(record_kind, device_id, sort_position)`. Hub answers
  `STATUS_ACK 0x00`; followed by `REMOTE_SYNC (0x0064)`. Live X1 example
  (reverse order 0x06→1 … 0x01→6):
  `a5 5a 19 11 01 00 01 01 00 01 00 06 01 00 05 02 00 04 03 00 03 04 00 02 05 00 01 06 2c 83`.
- **Sort byte read-back** — after the write, `CATALOG_ROW_DEVICE` rows
  report the new positions in the record's sort byte (body[6]); the
  persistent cache and the frontend list order follow it.
- **Our writer (X1 + X1S)** — `X1Proxy.reorder_devices` golden-tested
  against the live frame. X1: reverse → MATCH, restore → MATCH. X1S
  (13 devices, IR + BLE + Wifi mix): permute → MATCH, restore → MATCH.
- **Ties** — hubs that were never (or only partially) reordered carry
  duplicate sort bytes (devices added since the last reorder all share
  the next value); the write restamps every record with unique 1-based
  positions, so a full-coverage write "normalizes" ties. Display-order
  ties resolve by id, which matches the observed remote behavior.
- **Guards** — same as activities: partial orders and unknown ids are
  refused before any write.
- **A restore does not carry the order (issue #307, found 2026-10-13 in
  the saved bench_323 run of 2026-10-11, X1, erasing restore through HA).**
  The device create carries the backup's sort byte, yet the rebuilt X1
  numbered every device by creation position (1..12, the restore's id
  order): the backup's "Wifi Events" (id 12, sort 10) ahead of id 11
  came back after it. Every bench check passed, because
  `bench_compare.py` excluded `sort` and no restore bench compared the
  order. The restore now writes the bundle's order with these frames
  when the hub holds exactly what it restored, and `bench_288` /
  `bench_compare.py` compare display order (bench_288 reverses both
  lists first, so a hub already in id order cannot pass by accident).
  Validated live on the X1 the same day (bench_288, 12 devices and 3
  activities, fully reversed): the restore wrote both orders, the
  compare found no problems, and the one remote-sync trigger went out
  after the hub name (batch closed with 3 requests: both reorders and
  the restore's own). Also through Home Assistant (`bench_331`, same
  scramble, erasing restore from HA's Backup path): order kept for both
  lists, progress `erase > device > activity > hub > cache_warm >
  remote_sync`, the batch opened before the erase and the one
  `REMOTE_SYNC` went out after the hub name and the cache warm.

## ◇ Validated: display order on create, delete and shortcut add (X1 + X1S, 2026-10-14)

Ordering audit after issue #307, `bench_332_order_probe.py` (creates
throwaway devices, an activity and copies of one activity, deletes them
after; the real entities are only read).

What the hubs do, before the fixes:

- **Device create.** The X1 appends the device (sort N+1) whatever sort
  byte the create carries (asked for 1, got 14). The X1S stores the
  create's byte verbatim and renumbers nothing: an empty create
  (`create_device`, sort 0) stays unpositioned, a create carrying sort 1
  ties with the device already at 1.
- **Activity create.** Both append (sort N+1), also on the X1S.
- **Device delete (X1S).** Every sort above the deleted device's drops by
  one. Deleting an unpositioned (sort 0) device therefore shifted the whole
  list, and the first two devices fell to 0 (seen live; the X1S order was
  put back with a family-0x11 write the same day).
- **Shortcut add (X1S).** The X1S/X2 favorite stage was the identity table
  `(i, i)` for 1..new id: on an activity whose shortcuts were reordered it
  reset the table to id order (12 shortcuts reversed, one add, read back
  1..13). The X1 stage (the current table plus the new id) kept it.
- **Shortcut restore (X1S).** The activity restore wrote no order on the
  X1S/X2, so a reordered activity came back in id order.

The fixes (one display-order rule for every create: what was there keeps
its place, the new entity goes last): `create_device`, `create_activity`
and the Wifi creates write the order after the create when the stored
positions are not already 1..N (no write on the X1, one on the X1S); a
merging restore puts the restored entities after the existing ones; the
favorite stage lists the current table plus the new id on every hub; the
activity restore writes the captured shortcut order on every hub. Live
re-run on both hubs, all checks green: new devices and activities last
with positions 1..N, a merged restore of one device last (the X1S tie
renumbered in the same write), the deletes leave the order as it was, a
reversed shortcut order survives one favorite add and a restore of the
reordered activity, every shortcut listed. The X2 is not run yet.

## ◇ Role-page keymap slots are hub-derived and bistable (X1S, 2026-07-14)

Investigation of UI-bench BUG #4 (activity 107, FWD `0xBD`, FireTV dev 4:
slot flipped `(4,0)` → `(4,21)` → `(4,0)` over minutes, false-positiving
the activity stale preflight). Benches `bench_103_roleslot_recon.py`,
`bench_104_roleslot_probe.py`, `bench_105_roleslot_fwd_write.py`,
`bench_106_roleslot_member_add.py` on the sacrificial X1S.

**What the slots are.** An activity keymap "role page" slot is a row the
hub maintains for a role-assigned device: it mirrors that device's own
device-mode keymap page for the same button. The BUG #4 flip values
bracket exactly dev 4's device page (`0xBD → cmd 21`, present in the P0
recovery bundle and in every capture today): `(4,0)` is the unmaterialized
placeholder (dropped from bundle exports since the BUG #3 fix), `(4,21)`
the materialized mirror. Device-page rows carry real BT button codes in
bytes [7..8] of the 18-byte record; rows written by our 0x3E writer carry
synthetic `0x4E xx` codes.

**What does NOT trigger the recompute** (all probed live, 10–25 min
observation windows, 15 s keymap polls):

- bare `0x3E` binding writes (with and without a follow-up
  `REMOTE_SYNC`) — rows store immediately and exactly as written,
  including an explicit `0xBD → (4,21)` that matched the device page
  (never demoted to `(4,0)`);
- key-row deletes (`0x0210` + `0x65` commit) of sibling role-group rows;
- an unrelated channel-group binding add + remove (the exact BUG #4
  perturbation) — the FireTV playback rows never moved;
- `add_device_to_activity` member replay + `REMOTE_SYNC`;
- keymap reads themselves. The FireTV device-mode page also stayed
  byte-stable throughout.

**Conclusion.** The recompute is not reachable from the TCP client. The
remaining trigger — consistent with every BUG #4 observation happening
while the physical remote was actively syncing after editor writes, and
with nothing flipping during today's harness-only session — is the
remote's BLE sync processing BT-profile keymap pages: the hub
re-derives role-page slots from the role device's page when the remote
syncs, on the remote's own schedule (minutes, or never while the remote
is idle). The settled state therefore cannot be modeled or awaited by
the integration.

**Fix.** The activity stale preflight and the post-sync settle loop
(`lib/proxy_activity_sync.py`) now exclude binding rows that mirror the
target device's own device-mode page (same button → same command,
long-press consistent, reference built from the baseline bundle's device
blocks merged with live proxy state) from the staleness comparison, on
both sides. Favorites, macros, and any binding that does not mirror a
device page still compare byte-for-byte, so real foreign edits stay
caught; a vendor-app edit that exactly reproduces a device-page mapping
is indistinguishable from the hub's own derivation by construction and
is deliberately tolerated.

## ◇ Validated: UI end-to-end bench (X1S, 2026-07-14/15) — programs P0–P6

Browser-driven end-to-end bench against a live HA instance and the
sacrificial X1S: every flow exercised through the tools card exactly as
a user would, verified against the wire log and hub read-backs. Plan and
per-chunk log: `docs/internal/ui-bench-plan.md` (gitignored). Programs:
P0 bootstrap/baseline, P1 cache & capture surfaces, P2 activity
lifecycle, P3 activity content editing, P4 device editing, P5 backup &
restore UI (+ editor-correctness extension), P6 Wifi Commands deploy.
P7 (remote surfaces smoke) deliberately skipped — proven in the field,
may be revisited. X1 was baselined in P0 and verified untouched at
close-out (fresh export identical to the P0 bundle modulo capture
timestamps); the X1S closed each program restored, and closed P6
bit-exact at its recovery baseline (same modulo).

**Bug ledger** (all eight fixed and re-verified live on the X1S):

1. `reset_ack_queues()` wiped the shared macro cache hub-wide on every
   write flow (root cause of bystander-validation failures on fresh
   activities). Fix: transient wait-map split from persistent
   `_macro_records_cache`.
2. Post-sync stale false-positives: local baseline promotion missed the
   hub's async power-duration canonicalization. Fix: backend rebase from
   a settled post-sync capture + duration-normalized signatures.
3. Export emitted keymap placeholder rows (`command_id == 0`). Fix:
   skipped in `build_activity_button_rows`.
4. Role-page keymap slots are hub-derived and bistable (see the
   dedicated section above). Fix: preflight/settle tolerance for
   device-page-mirroring rows.
5. Favorites and macro shortcuts share one fav-id namespace per activity
   on the hub, but the card renumbers client-side → a new macro shortcut
   silently overwrote a favorite. Fix: executor-side allocation against
   live hub occupancy, plus content-checked favorite/macro deletes.
6. Device restore failed on a degenerate key-sort table (all
   `0xFF`/`0x00` "unpositioned" sentinels rejected by the hub with
   status 0x06) and left a partial device. Fix: skip the key-sort
   finalize write for position-free tables (positions are 1-based;
   `0x00` = unset) + rollback of the created device on finalize failure.
7. Backup-editor command delete cascaded bindings but not the owning
   device's own power/user macros (dangling steps, no impact warning).
   Fix: device-macro pruning + "power sequence step" impact count.
8. New-member sync dropped the chosen input: `member_replay` carried no
   `input_cmd_id`, and fresh-activity power macros were mis-flagged as
   new. Fix: input ordinal resolved from the edited bundle and threaded
   through `add_device_to_activity`; power macros (198/199) exempt from
   quick-access id allocation.

**Wifi Commands deploy through the UI (P6, X1S).** Full pipeline
validated: device + command creation in the card, deploy (8 steps,
hub device created with 10 short + 10 long-press command records),
callback delivery (`REQ_ACTIVATE` → hub HTTP POST to the listener →
sensor pulse → 200), three re-syncs, UI delete, hub restored bit-exact.
Findings:

- **Device-delete GC semantics sharpened** (three data points, plus one
  from P5): the hub sweeps only activities left with **zero devices**
  after a delete. An activity whose sole member was the deleted wifi
  device is removed; unrelated single-member activities survive.
  `docs/wifi_commands.md` corrected accordingly (its earlier wording —
  any single-device activity dies — was overbroad).
- **Overwritten-binding drop confirmed exactly as documented**: deploying
  a wifi command onto a bound button overwrites the binding; unassigning
  and re-syncing leaves the button unbound — the original binding is not
  restored.
- Immediately after a deploy's closing remote-resync, an activity's
  role-page rows can read back empty until the remote's BLE sync
  rematerializes them (the bug-#4 bistability window); the shipped
  tolerance covers it.
- A stale/unknown activity id in the command config is defended:
  `sync_command_config` drops it with an info log and deploys cleanly,
  so a mid-deploy activity-add failure is not reachable via that vector
  (failure rollback remains covered by the 2026-07-12 lib-level
  program).
- Minor, tracked as tasks: a leftover `[WIFI_ACTION_DEBUG]` warning logs
  on every callback (`hub.py`), and the editor's hard-button conflict
  hint checks other wifi slots but not existing hub bindings in the
  target activities.

**Hub facts collected along the way** (details in the plan's chunk log):
hub reuses freed device/activity ids; activity catalog rows stay in
creation order with display order carried by the per-row sort token
(family 0x51); key-sort positions are 1-based with `0x00` and `0xFF`
both meaning "unpositioned"; non-erase device restore is additive
(erase mode is the replace path); the wifi-commands sensor pulse resets
after 0.3 s by design.

## ◇ Validated: quick-access reorder with macro shortcuts (X1 + X1S, 2026-07-16)

The live Activities editor's quick-access list mixes command favorites and
macro shortcuts, which share **one** fav-id/key-id namespace on the hub. The
reorder fix (matches editable macros baseline↔edit by content, so a pure move
emits no macro rewrite; carries the whole mixed order through the family-0x61
sort page) is validated end-to-end. Plan:
`docs/internal/macro-reorder-bench-plan.md`. Benches
`bench_108_macro_order_probe.py` (protocol probe) and
`bench_109_macro_reorder_sync.py` (`sync_activity` S1–S5), on the sacrificial
Bench Test activity (`0x68`).

- **Mixed family-0x61 sort page is accepted written by us.** A page listing a
  macro **key id** alongside favorite **fav_ids** (`reorder_favorites(act,
  [macro, fav1, fav2])`) → `STATUS_ACK 0x00` + `0x65` commit. The 0x0162
  order read-back is `[(macro,1),(fav1,2),(fav2,3)]` on BOTH hubs — the macro
  takes slot 1. Our writer previously sent favorite-only pages, silently
  dropping macros from the order table; it no longer does.
- **0x61 is slot-table, NOT renumber (ids stable).** Across a non-identity
  reorder the macro key id and the favorite fav_ids are unchanged; only the
  slot assignment moves. Cached macro key ids and macro-target binding refs
  therefore stay valid after our reorder — **no cache-refresh / binding-rewrite
  follow-up is needed.** (0x0162 returns only favorites, so a *macro-only*
  single-entry page reads back as an empty favorites order — and an empty
  order makes `request_favorites_order` return `None`, which trips the
  order-fetch guard in `reorder_favorites`/`delete_favorite`; only reachable by
  writing a macro-only page, benign for the fix, worked around in the benches.)
- **Single-entry 0x61 page is accepted** (new-macro registration when the macro
  is the only editable quick-access entry).
- **`sync_activity` engine (S1–S5, X1 + X1S), asserted at plan and hub level:**
  - *Pure move* — no `macro_write`/`macro_delete`; only `favorite_order` +
    `remote_sync`; the macro record is byte-identical (key id, label slot, step
    count unchanged).
  - *Move + rename* — exactly one `macro_write` at the **baseline** key id (not
    a delete+recreate at a new id), no delete; steps byte-identical.
  - *New macro mid-list at a proposal id already held by a live favorite* — the
    executor allocates a **free** id (never the favorite's), the record is
    readable, and the `new` order entry follows the allocator's remap to its
    slot.
  - *Macro-target binding* (`command_to_button` UP→macro) survives a reorder:
    no `binding_write`, the hub row still reads `device_id=activity,
    command_id=<macro key>`.
  - *Stale regression (the reported symptom)* — a move followed immediately by
    a recapture + second sync no longer fails at `stale_check`; the old
    delete+recreate that mutated the activity is gone.
- **X1 quirk:** `command_to_favorite`/`delete_favorite` occasionally return
  `None` even though the write lands — verify favorite ops by re-read on X1,
  not by the return value.

## ◇ Validated: in-place wifi-device edit primitives (X1 + X1S, 2026-07-16/17)

`bench_111_inplace_recon.py` plus follow-up probes `bench_111b`–`bench_111f`
(in-place deploy program chunk 1, `docs/internal/wifi-inplace-deploy-plan.md`).
Full bench deploy the shipped way first (20 slots, power 1/2, input [3], two
activities, 2 favorites + RED short+long binding), live-fire baseline, then
the plan's three 🟡 rows executed in place against the deployed device:

- **Bare family-0x12 power-row rewrite works.** POWER_ON re-keyed 1→4 with a
  single `_build_device_power_binding_payload` write (no 7b08/d508 head write,
  no 0x41 enable, no activity writes). ACKed on both hubs; head record and
  member activities byte-identical afterwards. Live proof: X1S activity
  transition fires cmd 4 (+ input cmd); X1 device-scope fire
  (`send_command(dev, 0xC6)`) resolves the rewritten row to cmd 4 — the same
  0x12 lookup the activity engine's `(dev, 198)` step uses.
- **Input-record rewrite works.** Re-running `_apply_wifi_input_configuration`
  with input [3]→[5]: accepted on both hubs, member activities byte-identical
  (the `(dev, 0xC5, ordinal)` macro steps are untouched when the ordinal is
  unchanged), and the transition (X1S) / direct fire (X1) delivers the NEW
  input command. On X1 the helper's family-0x08 finalize reproduces the
  post-create head record byte-for-byte.
- **Brand head rewrite works — with an X1S builder caveat.**
  `_sync_step_device_rename` with a `brand` payload lands on both hubs; the
  catalog re-read shows the new `m3-…` brand (the `get_managed_command_hashes`
  source) and callbacks keep firing. **Caveat:** on X1S the generic
  `parse_device_record` → `build_device_create_payload` roundtrip drops an
  unmodeled wifi-identity byte block at tail[0..9] and re-encodes two flag
  bytes (parsed fields identical, callbacks unaffected, but the record is not
  byte-preserved). On X1 the roundtrip is byte-exact (diff = the single brand
  char + nothing else). The in-place executor's brand step must build the head
  through the wifi-aware `_build_wifi_device_payload` path on X1S/X2 (as the
  X1 input finalize already does), or `devices.py` must learn to round-trip
  unmodeled tail bytes.
- **Drift-check tolerance:** `(dev, 0xC5)` steps inside POWER_ON macros with
  **no input selected** lazily normalize `duration` 0→255 hub-side (observed
  on X1S activity 0x65 between captures with zero intervening writes) — same
  family as the known 0xC6/0xC7 duration canonicalization; the in-place
  planner's byte-compare must treat 0 and 255 as equivalent there.
- **X1 collapses roku-class activity-macro callbacks to one per transition
  (user-confirmed 2026-07-17; pre-existing, hits the shipped replace deploy
  identically).** On an activity transition the X1 fires **exactly one
  power-on callback and one input callback total, regardless of how many
  roku-class wifi devices are members of the startup sequence** — it behaves
  as if all roku-class members are a single device. Bench evidence that led
  here: with two wifi-callback members (dev 0x07 first, our dev 0x08 second)
  the ON/OFF windows delivered only dev 0x07's callback and never dev 0x08's,
  across 60s windows, while (a) direct fire of dev 0x08's commands delivers
  instantly, (b) dev 0x07's callback was delivered and accepted (+0.4s) with
  dev 0x08 still skipped, and (c) the c4-era single-wifi-member run
  (2026-07-12) delivered fine. **Direct presses / favorites / bindings are
  unaffected — only the activity power-on/off and input macro callbacks
  collapse.** X1S is unaffected (fires every member's callback). This is a
  hub-firmware limitation, not an integration or deploy bug; the in-place work
  changes nothing about it. Product decision deferred (candidate: drop the
  power/input feature on X1 hubs) — until then keep supporting X1 as if it
  delivered per-device. (Probes: `bench_111c` direct-fire + long windows,
  `bench_111d`/`bench_111e` head-IP redirect of dev 0x07 with byte-identical
  restore, `bench_111f` device-scope power fire.)

Deployment intentionally left in place on both hubs for chunk 2
(dev 0x08, brand `m3-benchwifi-inplace0000002`, power 4/2, input [5]).

**Addendum 2026-07-17 (user-tested):** the X1 activation caveat above is
broader than first characterized — the X1 hub treats ALL roku-class wifi
devices in an activity as a single logical callback target: one power-ON
callback and one input callback per activity startup, regardless of how many
roku-class members the startup sequence contains. X1S is unaffected. Product
decision pending (possibly drop the power/input feature on X1); integration
support continues unchanged for now. The X1 bench hub was subsequently
restored from a different backup, so the chunk-1 deployment listed above no
longer exists on the X1.

## ◇ Validated: single-command delete from a device (X1 + X1S, 2026-07-17)

`bench_112_command_delete.py` (in-place deploy program chunk 2; recovery
`bench_112b_cleanup.py`). Deploys a fresh sacrificial managed wifi device
(6 short + 6 long slots, power 1/2, input on 6) on ACT_A with a favorite +
RED short/long binding on command 3, then deletes commands and verifies
the fallout. 16/16 both hubs.

- **Delete frame (bench-captured, both variants):**
  `A5 5A 02 10 <dev> <command_id> <cksum>` — family `0x10`
  (`FAMILY_FAV_DELETE`, the same opcode we already send to delete an
  activity favorite/key), payload `[device_id, command_id]`, single frame,
  ACK `0x0103` status `0x00`. **No `0x65` commit and no `0x61` sort rewrite
  are needed** — the bare frame removes the slot on the first try; the
  helper's commit and raw-key fallbacks never fired.
- **command_id is the 1..20 command-table id on BOTH X1 and X1S** — the
  X1 stored-key form (`0x18..`) is NOT used for delete, matching the 0x0E
  overwrite finding. (Deploy assigns 6 short → ids 1..6 and 6 long → ids
  7..12; the long record's id is `short_id + slot_count`, not a fixed +10.)
- **Deleting a referenced command cascades the cleanup.** Removing cmd 3,
  which had both a favorite and a RED hard-button binding, left **zero
  dangling** favorite or binding rows in the activity (re-read confirmed) —
  the hub drops the dependent favorite/binding itself, so a command-delete
  step needs no separate favorite/binding teardown.
- **Long-press record deletes identically** (cmd 9 = the long of slot 3),
  same bare frame.
- **Freed ids are inert:** a direct `send_command(dev, deleted_id)` fires
  no callback, while a surviving id still fires — the record is genuinely
  gone, not just hidden.
- **key-sort:** these create_wifi_device devices carry an empty key-sort
  blob to begin with; delete leaves it untouched (app does the same). A
  delete step therefore never rewrites family 0x61.
- **delete_device timing:** a `delete_device` issued immediately after the
  post-delete `resync_remote` can no-op; re-sending it while polling a
  fresh catalog (GC lands late) removes it reliably. Not a delete-path
  issue — the standalone cleanup from a fresh connection deletes first try.

This closes the plan's ❌ "Remove a command slot" row: the primitive is a
device-scoped reuse of the existing `_send_step(family=FAMILY_FAV_DELETE,
payload=[dev, cmd])` sender, no commit. Both hubs left clean (no bench
devices remain).

## ◇ Validated: command removal from any device via the live device editor (X1 + X1S + X2, 2026-09-16)

`bench_240_command_delete_ha.py` (HA WS driver: sends exactly what the Hub
tab's device editor sends — the edited bundle with the hub's reference
cascade mirrored in, through `device/sync_plan` + `device/sync` — then
reads the hub back). Follow-up to PR #287, which proposed a standalone
per-command delete endpoint; the capability shipped through the batched
plan instead (`allow_command_removal` opened to every device).

- **X1S** device 10 "Soundbar" (IR) cmd 2 "Mute": 3 activity bindings +
  1 device binding → plan `binding_delete, command_delete`; 17/17.
- **X2** device 1 "MQTT test" (`wifi_mqtt`) cmd 1: no refs → plan
  `command_delete`; 16/16. First family-0x10 command delete sent to an
  X2; bare frame, ACK, six-command device read back as five.
- **X1** device 8 "Emulated Roku" (wifi_roku, 47 commands) cmd 11 "Home":
  activity binding + activity macro step (+ a device binding) → first run
  FAILED at the device-scoped `binding_delete`: the 0x0210 key delete
  acked after **12.08 s** (11-device catalog), past the 12 s window, and
  the hub applied it anyway (binding gone on re-read, command still
  there — the delete is last, so nothing else had been written).
  `_ACTIVITY_SYNC_DELETE_ACK_TIMEOUT` raised to 30 s (the command delete
  now shares it); rerun 16/16, and device 10 "Sonos Arc" cmd 2 (6
  activity bindings + device binding) 17/17 with the binding delete
  acking at 11.2 s.
- **X1** device 8 cmd 2 "PowerOff" (device power row): plan
  `macro_write, command_delete` — the emptied POWER_OFF macro (0 steps)
  is accepted by the hub; 17/17.
- **X1** device 1 "Avstar" cmd 4 (inputs-page entry): plan `inputs_write,
  command_delete`. The command is gone but the **inputs page keeps the
  entry**: the live `inputs_write` step is a logged no-op (the page is a
  restore-only family-0x46 write), and the hub does not cascade input
  entries on a command delete. Known limitation; the editor still prunes
  the entry in its working bundle (sync validation insists) and the
  post-sync rebase shows the hub's entry again.
- Every run: every other command survived, every activity read back
  exactly as staged (favorites / binding legs / macro steps cascaded by
  the hub, membership and power rows untouched), `blobs/fetch` agrees
  with the structural bundle.
- **Display-sort table (family 0x61) is NOT pruned by the hub on a
  command delete** (`probe_x2_sort_after_delete.py`, X2 device 1): after
  deleting command 2 the table still read `(2, 255) ...`. Two fixes:
  (a) the add-side registration took the command-list record's 0xFF
  "unpositioned" byte for a real position and wrote an all-0xFF table
  with the new command at 0x00 (orders nothing); it now treats 0xFF like
  0x00, and an add on a device with no positions writes `1..n` with the
  new command last (verified: `(3,1) (4,2) (5,3) (6,4) (7,5) (8,6)`).
  (b) a `command_sort_rewrite` plan step follows the deletes: re-read
  the table, drop the removed ids, keep the surviving order, fold in any
  unpositioned survivor, renumber `1..n`; a table that orders nothing is
  left alone; a rejected write is logged, not fatal. Verified: deleting
  command 3 from the table above read back `(4,1) (5,2) (6,3) (7,4)
  (8,5)`. Positions only: command ids and every reference to them are
  untouched (same shape as the activity-scope key-delete capture above,
  "0x0210 + 0x61 reorder"). Only the X2 was available for this pass
  (X1 + X1S entries were disabled in HA at the time); every device on
  the X1 and X1S carries an empty table anyway, so the step no-ops there.

## ◇ Validated: remove device from one activity — power-macro rewrite (X1 + X1S, 2026-07-17)

`bench_113_membership_remove.py` (in-place deploy program chunk 3).
Deploys a fresh managed wifi device T into TWO activities (ACT_A 0x65 with
an input on T + a favorite + a RED short/long binding; ACT_B 0x66 plain),
then removes T from ACT_A by rewriting **only its POWER_ON macro** (family
0x12) without T's rows, preserving the raw label slot. X1 21/21, X1S 22/22.

- **A single POWER_ON rewrite triggers a full firmware cascade — both
  hubs.** Dropping T's `(T,0xC6)` power row and `(T,0xC5)` input row from
  POWER_ON (14→12 / 12→10 rows) removed T from the **member table**, from
  **POWER_OFF** (never rewritten by us), from its **hard-button binding**,
  AND from its **favorite** — no explicit POWER_OFF rewrite, no `0x0210`
  binding/favorite deletes needed. The save is acked with the predicted
  off-key `0x0112` (payload `0x01`, not the macro button `0xC6`).
  - This clarifies the 2026-07-07/-11 capture notes: favorites cascade too,
    not just bindings — a membership-remove step needs no favorite teardown.
- **Surviving members are byte-stable** in both power macros (compared with
  the known 0xC5 no-input duration 0↔255 normalization excluded).
- **The other activity is byte-identical** (T remains its member) and **T
  the device plus all 12 commands survive** — membership removal is not a
  delete.
- **Label slot must be preserved verbatim.** The rewrite reads the source
  `MacroRecord` and passes `raw_label_slot` to `build_macro_save_payload`;
  rebuilding the label from the string would drop the hub's trailing
  metadata and the save is rejected `0x0c`.

Implementation shape for the in-place planner: a membership-remove step is
"fetch the activity's POWER_ON `MacroRecord`, drop every entry whose
`device_id` is the target, re-save via the paged family-0x12 write." No new
wire code — `_send_paged_macro_save` already exists.

**Not tested here:** removing the *last* member of an activity. Prior
programs established the hub GCs single-member activities; the planner must
**refuse** a membership-remove that would empty an activity (delete the
whole managed device instead, or leave it). Left for a targeted probe or
the planner's guard.

Both hubs left clean (bench device deleted, catalog back to baseline).

## ◇ Validated: end-to-end in-place re-sync composition (X1 + X1S, 2026-07-17)

`bench_114_inplace_resync.py` (in-place deploy program chunk 4). Replays
the executor's planned step order at lib level against ONE deployed managed
wifi device that also carries app-style manual references, proving every
diff dimension composes with no cross-interference and — the whole point of
in-place vs replace — that user-made references survive. X1 32/32, X1S 31/31.

Six dimensions applied in executor order, all accepted and verified:
command rename (in-place 0x0E) → command delete (cmd + its long record) →
power-row rewrite (POWER_ON 1→7) → input-record rewrite (3→8) → membership
removal (device dropped from a second activity via POWER_ON macro rewrite) →
head rename + brand commit (last, the commit marker).

- **Manual references survive the whole re-sync — both hubs.** A favorite
  and a GREEN hard-button binding the deploy never created (simulating
  app-side user edits on the activity the device stays in) are byte-present
  and correct after all six steps. This is the core in-place thesis: because
  the device id never changes, references keyed on it keep working, where the
  old create→add→delete replace path would break them.
- **Command edits are reference-safe in composition.** Renaming cmd 1 and
  deleting cmd 6 (+ its long record 14) left the manual favorite (cmd 4) and
  binding (cmd 5) untouched; survivors + power/input targets (cmd 7/8) all
  present.
- **The brand/head commit needs the power tail carried — P2 recipe.** The
  final head commit must rebuild via `_build_wifi_device_payload` passing
  `wifi_power_state=(power_mode, power_style, tail_marker)` read from the
  device's *current* head. The naive call (defaults) flips
  `is_power_configured` True→False and **breaks activity-driven power/input
  callback delivery** on X1S (the raw family-0x12 power row still fires on a
  direct device-scope press, so the break is invisible to anything but an
  activity transition — a nasty latent bug). With the tail carried, a
  post-commit ACT transition still delivers both power (cmd 7) and input
  (cmd 8). X1 round-trips the head byte-exact; X1S normalizes `input_mode`
  252→2 (functionally benign — delivery confirmed), and full byte-identity
  would need `devices.py` to round-trip the unmodeled tail bytes.
- **No interference:** untouched activity byte-identical; the device and its
  surviving commands intact; membership removal cascades as in chunk 3.

Bench notes: on X1S validate the power+input rewrites via a real transition
on activity 0x66 (0x65 "Watch a movie" did not produce a clean transition in
this harness — a state-tracking quirk, not a hub fault); on X1 the roku
callback-collapse blocks activity delivery, so power is checked by
device-scope fire and the input target by direct fire. Both hubs left clean.

## ◇ In-place wifi deploy — bench program COMPLETE (X1 + X1S, 2026-07-17)

All four discovery/validation chunks are closed (sections above): chunk 1
in-place primitives (power-row, input-record, brand head), chunk 2
single-command delete, chunk 3 remove-device-from-activity, chunk 4
end-to-end composition + manual-reference survival. Every primitive the
in-place diff planner needs is live-validated on both hub models, and the
full re-sync composes without interference.

Two implementation constraints carried forward to integration (P2/P3):
- the head/brand commit MUST carry `wifi_power_state` from the current head
  (else X1S activity delivery breaks silently — chunk 4);
- drift/byte comparisons must treat the POWER_ON `(dev,0xC5)` no-input
  duration as 0↔255 equivalent (hub canonicalizes lazily — chunk 1).

No lib/integration code was changed during the bench program (bench scripts
+ docs only); the last-member-removal GC guard is the one item deferred to
the planner rather than live-tested. Both hubs left at baseline.

## ◇ Validated: in-place re-sync end-to-end via Home Assistant (X1 + X1S, 2026-07-17)

`bench_116_ha_inplace_e2e.py` — drives the deployed dev HA instance's own
APIs only (WS `command_config/set` + the `sync_command_config` service +
`command_devices/list`), no direct hub connection. X1 11/11; X1S 10/11 with
the sole FAIL a bench-config bug (a cleanup slot set `add_as_favorite:
False` where the store default is True, so the config counted as configured
and the cleanup ran in-place instead of zero-slot delete; the record-delete
WS removed the hub device anyway, and the corrected X1 run proves the
zero-slot path).

Validated through the REAL production path on both hubs:

- **Replace deploy backfills `deployed_request_port`** (8060) — the gate
  field the in-place path requires.
- **The second sync goes IN-PLACE**: progress message "Wifi Device updated
  in place", the hub device id UNCHANGED across the re-sync (the entire
  point vs the replace path), the deployed hash advanced, the port
  persisted. 8 steps applied on X1S, matching the v1→v2 diff (command
  rename, power row, input record, two member replays, favorite delete/add,
  binding write, head commit).
- **The drift gate works live**: a half-applied earlier run (see below) left
  renamed records; the next sync logged "in-place sync declined: live
  records drifted from the deployed snapshot (command ids [1, 11])" and
  correctly rebased via replace.
- **Failure semantics work live**: an in-place step's macro-save ack timed
  out under HA background traffic on the first X1S attempt; the sync raised
  ("In-place sync failed: The hub rejected: Updating input selection…"),
  did NOT fall back to replace on the half-applied edit, and left the brand
  hash unwritten so the device read out-of-step. Hardening added from this:
  `run_wifi_inplace_plan` retries a failed step once (idempotent rewrites)
  before failing.
- **Zero-slot cleanup** deletes the managed device via the pre-existing
  branch ("No configured slots; managed Wifi Device removed").

Notes: HA must be restarted after deploying — the first attempt ran a
stale process (files newer than the loaded code) which manifested as the
port never persisting; a `deploy-ha.ps1 -SkipBuild` restart fixed it. The
wifi-commands sensor appeared silent during the E2E, but a follow-up probe
resolved it: **delivery works** (idle→ON transition: the hub POSTed
`/launch/<mac>/11/4/short`, the listener logged received → mapped
(`testing / Command 5 / short`) → status 200) and the sensor is a
**0.3-second momentary pulse by design** (`_reset_state` via
`async_call_later(0.3)`) built for automation triggers — polling misses it.
Observation artifact, not a regression. Minor curiosity: the hub
occasionally opens a listener connection that never completes a request
("[WIFI_HTTP] request timed out", 2 in ~25 min); real deliveries all
completed 200.

P2 is now fully validated: planner + adapters + executors + hub branch +
gates, live on both hub models through the real HA path.

## ◇ Validated: exchange() sequencer consolidation (X1 + X1S, 2026-07-18)

Post-refactor wire validation for the sequencer consolidation (all
blocking request/response helpers now hold an `exchange()` scope —
exclusive, quiesced wire access with an `exchange:<name>` pseudo-burst;
fire-and-forget reads unchanged through the BurstScheduler). Four
programs, all through the new lib code:

- **Recon + structural backups** (`bench_01_recon`, both hubs): X1 9/9
  devices `complete=True`, zero warnings; X1S catalog matches the
  pre-refactor 2026-07-14 baseline exactly, including the pre-existing
  `complete=False` trio (hue/PS5/Switch — those devices answer the
  family-0x62 key-sort query with a family-0x47 inputs-shaped record,
  identical before and after the refactor).
- **Favorites add + reorder + delete** (`bench_20_favorites`, X1 act
  0x66, production sync engine): all legs `success`, hub 0x63 order
  matches after reorder, content byte-restored to baseline. This is the
  flow whose FAV_ORDER drop (read sent 4 ms after a macro-labels fetch)
  motivated the whole program; the probe run intentionally repeated the
  macro-fetch→fav-order sequence back-to-back with no drop.
- **Membership remove + full wifi deploy** (`bench_113_membership_remove`,
  X1S): 22/22 — fresh managed wifi device deployed end-to-end
  (create sequence, input config, publish finalize, power macros), added
  to two activities, favorite + RED binding, POWER_ON-rewrite removal
  with the full firmware cascade confirmed, other activity byte-identical,
  clean delete back to baseline.
- **Device backup/restore round-trip** (`bench_121_seq_devrt`, X1 dev
  0x08): backup with blobs → restore as copy → re-read → `bench_compare`
  byte-equality (0 problems) → delete → catalog back to baseline. 7/7.

One live bug was found by the first recon run and fixed before the rest
of the program: the inputs-pending flag was armed **before** the exchange
scope, so a finishing macros burst's terminal STATUS_ACK 0x07 ("macro
table empty") arriving during the quiesce wait was misattributed as a
rejection of the not-yet-sent inputs request; the fetch bailed early,
released the wire, and the following key-sort send was silently dropped
inside the hub's orphaned inputs response (X1 dev 0x04,
`complete=False`). The arming now happens inside the exchange scope,
after entry — the same placement rule as `reset_ack_queues` — with a
regression test in `tests/lib/test_exchange_guard.py`.

Both hubs left clean (bench devices deleted, catalogs at baseline;
the X1 act-0x66 favorite set byte-restored).

## ◇ Validated: Wifi Commands on the exchange() sequencer (X1 + X1S, 2026-07-18)

`bench_114_inplace_resync.py` re-run on the consolidated sequencer —
X1S 32/32, X1 31/31 (`skipbundle` re-run). Covers the full Wifi Commands
surface end-to-end: deploy (16 slots, power 1/2, input), REQ_ACTIVATE
live-fire with HTTP delivery verified through `BenchWifiListener`
before AND after the re-sync (`/launch/<mac>/<dev>/<idx>/short` received
for both the power and input targets), all six in-place re-sync
dimensions (command rename, command delete, power-row rewrite, input
rewrite, membership drop, head+brand commit), manual favorite + GREEN
binding survival, untouched activity byte-identical, clean delete back
to baseline. The realtime REQ_ACTIVATE path (deliberately NOT wrapped in
an exchange) delivers correctly alongside exchange-scoped writes.

Timing finding (fix shipped): the X1's device-scoped `0x0210` command
delete runs a hub-side consistency sweep before acking, and its latency
scales with catalog size — 4.2 s on the 7-device July-17 catalog,
5.1 s (measured repeatedly) on today's 10-record catalog. The step's
old 5 s ack timeout was always marginal and now flaked deterministically.
`_sync_step_command_delete` waits 20 s now (same rationale as the 120 s
family-0x09 device-delete window), and the bench drives the production
step instead of a bench-local copy of the old timeout. Not a sequencer
regression — the pre-refactor 2026-07-17 log shows the same sweep at
4.2 s.

## ◇ Validated: sequencer gap-closure benches (X1 + X1S, 2026-07-18)

Four follow-up programs covering the exchanges and behaviors the first
validation pass had not touched:

- **Hub-name round-trip** (`bench_122_seq_hubname`, X1S, 5/5): first
  live run of the `hub_name` exchange — rename to a temp name, echoed
  name verified, original restored.
- **IR blob playback** (`bench_123_seq_playblob`, X1, 3/3 twice): first
  live run of the `play_blob` exchange — 0x020C dump of a stored blob,
  replayed twice via the family-0x0F chunk stream + final-ack window in
  one scope. Both available bench-device blobs are 31 B (single chunk);
  the chunk loop is code-identical for N≥1 and multi-chunk playback of
  the same loop was validated pre-refactor, so single-chunk coverage of
  the scope semantics is accepted.
- **Concurrency stress** (`bench_124_seq_stress`, X1): the production
  HA shape — a 1 Hz catalog-poll thread against continuous blocking
  exchanges (key-sort, inputs, favorites-order, activity backups).
  The FIRST run failed 5 of 18 cycles and exposed a real race: a
  favorites-order exchange's "empty table" STATUS_ACK 0x07 was ALSO
  claimed by `note_catalog_status_ack` as an empty activities/devices
  catalog (the poller's request was in flight bookkeeping-wise), which
  committed a bogus rows=0 snapshot and finished the catalog burst the
  exchange-exit drain had just started — releasing the wire while the
  hub streamed rows ("ghost row" warnings), so the next exchange's send
  was silently dropped. Fixed twofold: `notify_ack` classifies a
  non-zero status BEFORE the ack becomes consumable, and
  `note_catalog_status_ack` bails when the wire is held by an
  `exchange:` pseudo-burst (queued catalog reads are not in flight on a
  held wire). Post-fix: 54 cycles / 88 polls, zero timeouts, zero
  quiesce-cap warnings — triple the pre-fix throughput.
- **Erase + full-bundle rebuild** (`bench_70_replace_restore`, X1,
  20/20): first live run of the `erase` exchange through the new
  sequencer. Fresh full bundle captured (gated on every entity
  `complete`), 0x001D erase acked, hub verified empty, full replace-mode
  `restore_hub_bundle`, then every device and activity re-captured and
  content-compared: 9/9 devices and 2/2 activities round-trip with 0
  problems (favorite slot ids hub-renumbered, expected). The hub ends
  at its full pre-erase baseline.

Bench program total for the sequencer consolidation: **three real bugs
found and fixed** (inputs-pending arming, 0x0210 delete-sweep timeout,
catalog 0x07 misattribution) — all in the ack-attribution/timing class
the consolidation targets, none in the exchange guard itself.

## ◇ Validated: Control Panel card backend path on the sequencer (HA, X1 + X1S, 2026-07-18)

Deployed the sequencer build to the HA dev instance (`deploy-ha.ps1
-SkipBuild`) with both hubs re-enabled and drove the card's real WS
surface (`bench_130_ha_ws_smoke`, `bench_131_ha_ws_contention` —
scripts/hub-bench, need scripts/.ha-config.json + .ha-token):

- **Per-tab read paths, both hubs, 11/11**: control_panel/state,
  catalog/refresh (devices + activities, 0.2–0.9 s on the wire),
  cache/structural_bundle (cache-assembled, ~0 s), plus back-to-back
  contention pairs in both orders — all clean.
- **Long-operation contention (X1)**: a full backup/export operation
  (hub-reading bundle, 76 s — matches the 74 s lib-level capture, so
  the HA path adds no sequencer overhead) while hammering the card
  paths at ~1 Hz. The pre-existing HA operation gate refused
  catalog/refresh 72× with a clean `backup_operation_in_progress`
  error while the op ran (correct card UX — refused, not queued),
  cache reads stayed ~0 s throughout (337 calls), the gate lifted on
  completion, and 265 subsequent refreshes all hit the live hub at
  1 Hz without a single failure. Backup status: success.

UI-risk conclusion: the card's long operations are serialized by the
HA-layer operation registry (refusal with a typed error, which the
card already renders), and short operations ride the exchange guard
invisibly. The readiness-window staleness scenario from the risk
assessment is precluded for backups by the gate; for non-gated
overlaps the lib-level stress bench (54 cycles / 88 polls, zero
timeouts) covers the shape.

## ◇ Validated: Wifi Events (X1S via live HA, 2026-07-22)

W6 program (wifi-events-plan §9-W6) driven entirely through the
DEPLOYED Home Assistant instance's WS API — the shipped card backend
path, no direct hub access (bench_142 / 142c / 142d; W0's protocol
gates bench_140/141 ran earlier the same day on X1 + X1S raw):

- **Create**: first `wifi_event/create` built the 100-record events
  device via the replace path in **54 s** (listener auto-enabled);
  the second create took the in-place path in **16 s**. Law ids
  confirmed through the stack (short = slot+1, long = short+50,
  device id from the sync result). Reserved device absent from
  `command_devices/list` throughout.
- **Actions**: short/long actions + the standalone long-press toggle
  staged with ZERO deploys; runtime read the staged slot.
- **References**: favorite, RED binding short leg, RED long leg
  (long record id 51), and a macro step — all written by the real
  `activity/sync` engine against a member-less device (plan shape
  identical to the W0.2 gate).
- **Presses on the physical remote**: RED short → callback routed to
  slot 0 → **short action executed** (persistent notification;
  observed 3× across runs). RED hold → **long record delivered,
  long_press_enabled gated, long action executed**. The wifi sensor
  is a 0.3 s pulse by design — poll-based probes cannot see it; the
  notification is the delivery proof.
- **§6a reconcile**: renaming command 2 in the live device editor
  (device/sync) mirrored into the store slot + deployed snapshot;
  the record stayed in sync (name followed, no redeploy prompt).
- **Delete cascade**: deleting an event removed its macro step on the
  hub (single-step macro pruned — matches W0.2), via the new real
  record-delete pass; favorites/bindings on other commands untouched.
- **Zero-slot teardown**: last delete removed the hub device, emptied
  the list, dropped the store record; a leftover-sweep rerun earlier
  exercised the same path twice.
- **Restore**: ACT_A surgically restored (bench refs removed, RED
  re-bound to its pre-bench target from the morning's recovery
  bundle); hub left clean.

Open findings (not Wifi-Events-specific machinery):

1. **Empty quick-access row for an engine-created macro on the
   remote's screen** — the macro's key row + steps + name round-trip
   correctly in structural reads, but the remote renders a label-less
   row (user-observed on X1S). Affects the generic live-editor
   new-macro path (macro label-slot / label-page delivery), not the
   wifi-event step content. Needs its own repro + fix program.
2. **Favorite tap unconfirmed** — the favorite's press windows saw no
   callback in two attempts; entangled with finding 1's rendering
   question (whether the row appeared at all is pending user
   confirmation). RED-button referencing of the same command worked
   throughout, so the record itself is sound.

Artifacts: scripts/hub-bench/out/evE2E-X1S*.json / evE2E-press-check.json.

## ◇ Measured: MQTT vs HTTP callback latency (X2, 2026-08-10)

Reproduction tooling: [`bench_90_mqtt_vs_http_latency.py`](../../scripts/hub-bench/bench_90_mqtt_vs_http_latency.py)
with the dependency-free subscriber in
[`bench_mqtt_client.py`](../../scripts/hub-bench/bench_mqtt_client.py).
X2 at .123, broker (Mosquitto) at
.77, listener on the bench PC. Two scratch devices restored (a
`wifi_ip` HA-action host aimed at the bench listener, and a `wifi_mqtt`
device synthesized from the profile documented in
[wifi-commands.md](wifi-commands.md#-virtual-mqtt-devices-wifi_mqtt-class-0x20-x2-only)), 40 timed rounds per
transport, both arms fired per round via `REQ_ACTIVATE`, arm order
alternating per round. Cleanup deleted both devices; device and
activity catalogs verified back at baseline.

Results (ms, activation to delivery, n=40 each, zero misses):

| transport | min | p50 | mean | p95 | max | stdev |
| --- | --- | --- | --- | --- | --- | --- |
| HTTP | 158.5 | 447.2 | 398.6 | 505.7 | 516.5 | 95.2 |
| MQTT | 39.1 | 259.3 | 263.3 | 343.7 | 345.3 | 83.5 |

Paired per-round diff (mqtt - http): p50 **-131 ms**, mean -135 ms.
**MQTT wins clearly at the median.** Not every round: phase effects
occasionally invert a pair (one round measured http 171 / mqtt 339).

Findings beyond the headline number:

- **Latencies are quantized, not noise-shaped.** MQTT samples cluster
  at ~210 ms or ~341 ms (occasional dips to 39-57 ms); HTTP at ~340 ms
  or ~470 ms; which cluster a trial lands in correlates with arm order
  within the round. Consistent with a periodic outbound-queue service
  tick in hub firmware (~130-150 ms grain), phase-dependent on prior
  activity. The floor values (39 ms MQTT, 158 ms HTTP) show the
  best-case when the tick aligns.
- **Exactly one delivery per activation on both arms** (no HTTP
  delivery retries with the integration-shape 200 response, no MQTT
  duplicates).
- **Publish facts:** topic is the UPPERCASE MAC (`FC012C39D390/up`;
  the lowercase subscription stayed silent), QoS 0, retain false,
  dup false. Payload carries the hub-assigned ids.
- **Partial M0.2 evidence:** a `wifi_mqtt` device synthesized from the
  §4 profile (not a captured bundle) restored through the generic
  `hub_code_record` replay path and published correctly with the
  hub's own ids (F2 confirmed on a from-scratch record). Delete was
  clean.

Caveats: absolute numbers include the common trigger leg (TCP
`REQ_ACTIVATE` enqueue + hub handling), so the pure hub-to-HA leg is
smaller for both; the measured MQTT path was hub -> broker -> bench PC,
an upper bound vs the production loopback (broker on the HA box). The
differential is the robust claim. Physical-remote presses were not
timed (no way to timestamp the press itself); the trigger leg is
identical either way.

The summary statistics and observed publish facts from the retained
run are recorded above; the raw bench-network artifact is not part of
the repository.

## ◇ Validated: MQTT activity-state fast path (X2 via live HA, 2026-08-17)

Design + implementation notes:
[mqtt-activity-state.md](../internal/mqtt-activity-state.md). Deployed
2026-08-16 to the live HA instance; validated on the production X2 by
real activity switches from the remote.

- **Works on real hardware**: the setup-time subscription on
  `activity/FC012C39D390/activity_control_up` (persisted banner MAC,
  established before the hub's first TCP connect) received every
  transition; state flipped from the push with the TCP path
  reconciling behind it. No issues observed.
- **Id space**: the payload's `activity_id` matches the TCP catalog
  ids directly (no mapping needed).
- **Timing**: the hub publishes the MQTT event early in the power-on
  sequence, while ACK_READY arrives only after the power macro has
  completed. The gain scales with the macro; even small activities
  gain an easily noticeable 1 to 1.5 s. This confirms the settling
  gate (hold hub-bound commands until the companion ACK_READY) is
  load-bearing: without it, automations firing on the early state
  change would reach the hub mid-macro.
- **Redundant OFF**: the hub does NOT publish on an OFF press while
  already off; that signal exists only on TCP. The AckReadyHandler's
  externally_applied guard (skip redundant-OFF arming when the settle
  gate was armed) is consistent with either behavior.

## ◇ Validated: MQTT activity-state fast path via sofabaton-x-server (X2, 2026-10-01)

Reproduction tooling:
[`bench_291_mqtt_activity_state.py`](../../scripts/hub-bench/bench_291_mqtt_activity_state.py)
(`ha` and `server` legs; its own subscriber on the activity topic
timestamps the hub's publish independently of the consumer). Production
X2 at .123, broker at .77, activity 105 "Play Steamdeck" started and
stopped by the consumer (`remote.turn_on`/`turn_off` on HA, `POST
/activities/105/start|stop` on the server), one transition each way per
leg.

- **Server leg (15/15 checks)**: a bench server registered the X2 by
  address; the ready sync re-keyed the record to `fc012c39d390` with
  model `X2`, and the server subscribed to
  `activity/FC012C39D390/activity_control_up` with **no Wifi Device
  deployed** (the activity topic alone brings the broker connection up).
  Both pushes (`{"activity_id":105,"state":"on"}`, then
  `{"activity_id":255,"state":"off"}`) were applied through
  `AsyncXProxy.apply_external_activity_state` within 1 ms of the
  publish; `hub_event`/`activity_changed` reached the WebSocket stream
  1 ms after the publish and `GET /hubs/{id}/activity` flipped
  accordingly. Close-out re-enabled the HA entry and HA held the hub
  again.
- **HA leg (same transitions)**: the integration applied both pushes
  (`[MQTT_ACT] applied`) and the activity sensor flipped; same timings.
- **Timing finding (consumer-triggered changes)**: in all ten
  transitions of the day (105 on/off on both legs, then the sequence
  off → 101 "Watch a movie" → 102 "Play Xbox" → off on both legs, with
  power sequences of 2.1 to 3.5 s) ACK_READY arrived **about 70 ms
  before** the MQTT push, whatever the macro length. The hub finishes
  the macro, acknowledges on the TCP session, then publishes. Both
  consumers therefore took the engine's "hub already ready" branch:
  state applied from the push without arming the settling gate, the
  ACK_READY-triggered refresh reconciling behind it. This differs from
  the 2026-08-17 observation (push early in the power sequence, 1 to
  1.5 s before ACK_READY), where the trigger was the **physical remote**;
  today's trigger was the consumer's own `REQ_ACTIVATE` over TCP. The
  working hypothesis is that the ordering depends on the trigger source
  (a remote-initiated change publishes at macro start, a TCP-initiated
  one after ACK_READY); a remote-triggered run with the same bench
  (`--trigger remote`) is the open comparison. Not a regression: HA's
  path is unchanged by the 2026-10-01 work and shows the same ordering.
  The hub also published the `255` all-off on every OFF transition, so
  an OFF initiated through the consumer is announced on the topic (the
  earlier finding that a *redundant* OFF is not published still
  stands). A direct switch 101 → 102 produced a single
  `{"activity_id":102,"state":"on"}` publish, no `off` for 101.

## ◇ Measured: MQTT vs TCP command-send latency (X2, 2026-08-17)

Reproduction tooling:
[`bench_150_mqtt_vs_tcp_send_latency.py`](../../scripts/hub-bench/bench_150_mqtt_vs_tcp_send_latency.py)
(the send-side companion to bench_90, which measured the delivery
side). X2 at .123, broker at .77. One scratch `wifi_mqtt` device
restored (no activity membership, no bindings); its command activated
40 rounds per arm, arm order alternating per round, both arms timed to
the same `FC012C39D390/up` echo so the shared delivery tail cancels:

- **TCP arm**: `REQ_ACTIVATE` (`0x023F`) through the sequencer, as HA
  sends today.
- **MQTT arm**: publish to `device/FC012C39D390/keys_control` with the
  vendor payload shape `{"data": {"device_id": N, "key_id": M}}`.

Cleanup deleted the scratch device; device and activity catalogs
verified back at baseline.

**M0.9 device-scope answer (headline finding): the hub DOES honor
`device/<MAC>/keys_control`** — first probe variant (uppercase MAC,
vendor payload shape) executed immediately, every round, zero misses.
The vendor integration ships this topic disabled
(`DEVICE_DISABLED` in their api.py), but the firmware itself accepts
it. Lowercase/bare-payload variants were not reached (probe stops at
the first working variant).

Results (ms, send to `/up` echo, n=40 each, zero misses):

| arm | min | p50 | mean | p95 | max | stdev |
| --- | --- | --- | --- | --- | --- | --- |
| TCP | 38.3 | 178.7 | 203.8 | 341.5 | 348.0 | 103.6 |
| MQTT | 149.6 | 343.3 | 336.7 | 354.9 | 372.4 | 36.7 |

Paired per-round diff (mqtt - tcp): p50 **+168 ms**, mean +133 ms.
**TCP send is clearly faster at the median.** The MQTT arm is tightly
clustered at ~343 ms (stdev 37) — consistent with the same firmware
service-tick quantization bench_90 observed, plus the extra broker hop
on the inbound leg (bench -> broker -> hub before the hub even starts).
The TCP arm is bimodal (~180 / ~340 ms with dips to 38 ms), matching
bench_90's tick-alignment picture.

Interpretation for the v2 outbound-over-MQTT question
([mqtt-transport-plan.md](../internal/mqtt-transport-plan.md) §6b):
speed is NOT an argument for sending over MQTT — TCP wins the send leg
by ~170 ms at the median on top of carrying acks and error reporting.
The remaining case for outbound MQTT is availability only (sending
while the Sofabaton app owns the TCP session), now with the
device-scope coverage gap closed by this bench's probe finding.

Caveats: the MQTT arm's echo transits the broker twice (control in,
`/up` out) but the echo tail is shared, so only the inbound broker leg
is charged to the arm — which is exactly the leg a real send would
pay. Both arms ran while this bench held the hub's TCP session, i.e.
the MQTT dispatch was measured on an otherwise-idle hub; contention
behavior during an app session was not measured.

## ◇ Validated: remote-sync model — silent deltas vs 0x64 full sync (X1S + X2, 2026-08-27)

Bench program for the remote-sync collision investigation (users left
with incomplete remotes after long batch writes). Scripts:
`bench_154_remote_sync_probe.py` (0x64 kick, collision probes, frame
tape), `bench_155_scoped_sync_probe.py` (0x65 device-scoped probe,
device list), `bench_156_rename_sync_attribution.py` (visible-change
attribution with a pre-write round-trip gate),
`bench_157_x2_sync_recon.py` (X2 status rows + sync reply timing).
All runs with an operator watching the physical remote; wall-clock
frame tapes in `out/`.

**The hub keeps the remote current through two distinct paths:**

1. **Silent incremental push.** After a device-record write the hub
   pushes the change to the remote on its own: an X1S rename landed on
   the remote in 63 s (observed live while the remote's device list
   was on screen: the list re-renders, jumping back to its top, and
   shows the new data; no sync UI at any point). Works while a TCP
   client holds the app session. Confirmed twice more on X1S
   (rename-back) and twice on X2 (rename + rename-back, remote asleep
   during the write, name present on wake, no sync UI). A bare
   device-record update does NOT trigger the visible full sync.
2. **Full re-sync (`REMOTE_SYNC` 0x64).** The visible progress-bar
   rebuild on the remote (2 m 12 s on the bench X1S config, roughly
   linear progress). The trigger is acked with STATUS_ACK 0x00 in
   40-80 ms in every observed state; the ack means "accepted", not
   "completed".

**0x64 collision semantics (X1S, observed on the physical remote):**

- A 0x64 sent while a full sync is running is NOT dropped: it acks
  0x00 and the running sync aborts and restarts from zero ~11 s later
  (probes at +20 s and +75 s both restarted it; the final pass then
  ran uninterrupted to completion).
- One additional restart occurred with no trigger on the wire (sync
  restarted on its own at 15% after a probe-driven restart), so the
  abort/restart path has some instability of its own.
- **No TCP-visible boundary signal exists.** Across three capture
  windows (8 min unobserved, full observed sync, 3.5 min post-
  completion) the hub emitted exactly one frame per trigger: the
  STATUS_ACK. Nothing at sync start, during, or at completion. No
  0x0160 ACK_READY, no 0x2F rows, nothing.

**Integration implication:** the damage vector is our own mid-batch
0x64s (per-activity restore tails, the wifi-create save-tail), which
repeatedly abort/restart multi-minute rebuilds during long flows; an
aborted rebuild is exactly a "vanished activity" / "commandless
device" remote state, and a later clean pass (manual resync) fixes
it. The correct shape is: no 0x64 mid-batch, at most one terminal
0x64 after all writes, and nothing after it that can retrigger. The
live editor's sync path (which sends no 0x64 at all) is correct as
is; the silent delta path keeps remotes current for ordinary edits.

**0x65 [device_id] probe (X1S):** acked 0x00, produced no observable
remote effect in 3 min (no UI, no wire frames). With the silent delta
path existing, this opcode's remote-facing semantics remain open; do
not rely on it as a sync trigger.

**X2 specifics:**

- Remote/emitter status list: request `0x012E [type]` (0 remotes,
  1 RF emitters), reply family 0x2F rows. Observed payload layout:
  p[0] row index, p[1] total, p[2]/p[3] id slots (slot depends on the
  type byte), p[5] battery percent, p[6] hardware code, p[7:11]
  production batch (BCD date), p[11] firmware code, p[12] type,
  p[13] online flag, p[14] emitter-line flag, name from p[21]
  (UTF-8, null-padded). Battery refreshes on request (0 stale-asleep
  reading, then 59 on the next fetch); the online flag stayed 1 with
  the remote asleep, so the X2 remote holds a standing link.
- Sync triggers, RESOLVED same day after the operator noticed the
  official app's Sync Remote wakes the X2 remote into a visible sync
  UI (which none of our frames had done):
  - **Accepted no-ops** (ack 0x00 instantly, nothing happens): the
    shipping remote-list + `0x0464 [01 00 00][0x01]` flow, bare
    `0x0364 [00 00 00]`, and `0x0364 [08 00 00]`. An 0x00 ack on
    these opcodes does NOT mean a sync began — the integration's X2
    resync button had been a silent no-op until the 2026-08-27 fix.
  - **The working trigger is `0x0364 [FF FF FF]`** (all-remotes
    broadcast): remote wakes into the visible sync UI, full pass
    ~5 min on the bench config. Ack is still an instant 0x00
    ("queued", not "completed").
  - **Collision semantics: the X2 SERIALIZES triggers.** A second
    broadcast sent ~3 min into a running sync did not reset the
    progress; the second pass started immediately after the first
    completed. No abort/restart (unlike X1S), no drop.
  - **No completion or busy signal on TCP**: the requesting session
    received nothing at either sync completion (capture ran through
    both passes plus margin), and a status-row poll taken mid-sync
    was byte-identical to idle. (The app's own Syncing screen does
    resolve at completion, so the app tracks it via some other
    channel — untraced, optional future chunk.)
  The silent delta finding (renames propagating with no UI) is
  unaffected by the correction.

**Device-record storage vs write form (found via the pre-write
round-trip gate):** the hub-stored record body differs from the write
form in two hub-maintained spots. body[0] is restamped in storage
(0x09 observed on X2 where every writer sends 0x01), and the trailing
checksum byte keeps its write-time value when the hub later flips
state bytes in storage. The captured X2 record stores tail[15]=1 with
a checksum that only matches tail[15]=0 content. tail[15] is a real
hub-maintained state flag (also set on the 2026-07 X1 Denon captures
in `tests/test_devices.py`); the serializer used to hardcode it to 0
on rewrite and now round-trips it (`DeviceConfig.tail_flag`,
regression-locked by `test_real_x2_capture_round_trips_to_write_form`
with the captured record). Any future stored-vs-rebuilt comparison
must normalize body[0] to 0x01 and recompute the trailer.

Open items for a later chunk: X1 replication of the collision runs, a
late-phase (~90%) 0x64 probe, reproducing the spontaneous restart,
and 0x65 semantics.

## ◇ Validated: IR loopback round trips, X1 <-> X1S (2026-09-03)

Rig: the X1 (192.168.2.108) and X1S (192.168.2.151) face each other, so
either can emit while the other is in IR learn mode. Harness:
`scripts/hub-bench/bench_160_ir_loopback.py` renders a source to the raw
blob, plays it on the emitter via `play_ir_blob`, captures it on the
learner via `ir_learn_command` (own connection, exchange held in a
thread), then compares timings, carrier and learned-blob shape, and
decodes both sequences with IrpTransmogrifier at the requested carrier.
Full findings: docs/internal/ha-infrared-plan.md, "IR loopback bench,
chunk 1".

| Source | Direction | Loops | Decode |
| --- | --- | --- | --- |
| Library Samsung POWER (NECx-f16) | X1 -> X1S | 3/3 | match |
| Library Samsung POWER | X1S -> X1 | 3/3 | match |
| UC HEX `3;0x4B36D32C;32;0` (NEC) | X1 -> X1S | 2/2 | match |
| UC HEX NEC | X1S -> X1 | 1/1 | match |
| Pronto (rendered Samsung VOLUME_UP) | X1 -> X1S | 2/2 | match |
| Pronto | X1S -> X1 | 1/1 | match |
| Sony20 NUM_1, 3 frames | X1S -> X1 | 2/2 | match, reps=3 |
| Sony20 NUM_1, 3 frames | X1 -> X1S | 2/2 learned | content ok at 40k, carrier read 35.0k |

Validated:

- the raw blob layout (`build_raw_ir_blob_body`) produces photons whose
  timing content survives an independent receiver + decoder, on both
  hub generations, for library, UC HEX and Pronto sources;
- `ir_learn_command` returns a parseable capture for single- and
  multi-frame emissions on both hubs (multi-frame lands in the pulse
  block, repeat block 0, sign 0);
- the X1S emitter follows any requested carrier from 33 to 56 kHz (read
  +1.6..3.8 % by the X1 learner).

Found:

- the X1 never writes the terminator word after a learned capture; the
  slot holds stale RAM from an earlier, longer capture (each stale value
  matched an earlier capture's word at the same index). Parsers now use
  the declared block lengths first (Python + TS, golden vector added);
- the X1 emitter reproduces a 40 kHz request at ~35 kHz, and after a
  56 kHz request it stopped producing decodable output (X1S learner:
  timeouts, then the `IR_LEARN_FAILED 0x0068` push, first live sighting).
  Re-test after a power cycle is pending; carrier sweep results above
  38 kHz on the X1 are void until then.

### Chunk 2 (2026-09-03, after an X1 power cycle)

| Probe | Direction | Result |
| --- | --- | --- |
| 38 kHz control, Samsung POWER | X1 -> X1S | 2/2 match |
| 40 kHz (x4) and the 33/36/40/56 kHz sequence | X1 -> X1S | all learned; 56k read 56 010 Hz; controls after it pass |
| Odd-count body, unpadded (`--gap none`) | X1 -> X1S, X1S -> X1 | 2/2 + 2/2, full frame emitted, decode match |
| HA `button.press button.samsung_tv_x1_info` via `infrared.x1_hub_ir_emitter` | X1 (HA) -> X1S | 2/2; intercept sensor payload == photons (NECx-f16 F=31) |
| `sofabaton_x1s/ir_learn/subscribe` (payload editor learn backend) | X1 -> X1S (HA) | 3/3 learned ~0.25 s after play; cancel-on-unsubscribe leaves hub re-armable |

Validated: the HA emitter entity produces the photons the intercept
sensor records; the IR9 learn websocket delivers a parseable capture
through HA; both hubs accept mark-terminated odd-count bodies.

Resolved: the chunk-1 X1 emitter failure (40 kHz read as 35 kHz, then
no output) did not return after a power cycle and could not be
reproduced with the same carrier sequence, 56 kHz included. Treated as
a degraded hub state, cause unknown.

### Chunk 3: X2 joins the rig, descriptive payload sweep (2026-09-03)

| Probe | Result |
| --- | --- |
| Line of sight, six directed pairings, Samsung POWER | all pass (X1S -> X2 marginal until the X1S was nudged: 4/6, then 5/5) |
| First X2 learn | works; X2 receiver reads carriers within 0.2-0.4 % |
| `P:` descriptor sweep, X2 -> X1S, ~120 plays over 8 sweeps | 16 tokens photon-verified exact; Samsung32/Kaseikyo silent; Panasonic+MUL:1 rejected; Sharp3 mapping wrong on-air |
| Parser state | descriptor fields persist across one-shot plays; a raw blob play clears them |

Validated: `render_ir_descriptive_blob_body` + `play_ir_blob` drive the
X2's descriptive engine; IrpTransmogrifier decodes of the learned
photons match the descriptor parameters for NECx, NEC, Sony12/15/20,
JVC, RC6, RC6-6-20, DirecTV1, Denon-K, Samsung20, Samsung36,
Samsung-SMT-G, Logitech, Panasonic (no MUL:1), Bose (no F_CHECKSUM).

Found (details in IrScrutinizer/x2-protocols.md, "Photon-verified
results"): the X2 descriptor parser keeps S/F/repeat state across plays
and several cloud-sample forms wedge it; `P:Samsung32` is dead;
`P:Panasonic ... MUL:1` is never acked; Sharp3 D/F are bit-shifted wire
fields, not IRP parameters.

### Chunk 4: cloud Sharp devices, mapping solved (2026-09-03)

| Probe | Result |
| --- | --- |
| 3 cloud Sharp devices dumped from the X2 (`bench_162_x2_cloud_dump.py`) | 69 distinct `P:Sharp2` + 66 `P:SharpDVD` strings |
| all distinct cloud strings played X2 -> X1S | 125/125 learned; 63 Sharp2 decode as Sharp, 6 (`C0:3`) carry the complemented half first; 28 SharpDVD decode exactly |
| bit-level fit of X2 fields vs transmitted bits | Sharp2/Sharp = one-bit-offset reading, token pins the first bit (Sharp2 -> odd D Sharp, Sharp -> even D Denon) |
| synthesized Sharp2 / Sharp / SharpDVD strings, canary-checked | 5/5 Sharp, 4/4 Denon, 3/3 SharpDVD exact; Sharp2 and Sharp leave the parser clean, SharpDVD wedges it |
| exporter output (XSLT via .NET) for Sharp, Denon, SharpDVD Girr inputs | 8/8 lines decode exactly; even-D Sharp and odd-D Denon produce no line (raw fallback) |

Validated: the X2 exporter's Sharp2, Sharp (Denon) and SharpDVD
emissions; details in IrScrutinizer/x2-protocols.md "Sharp family,
solved".

### Chunk 5: is the X2 descriptor parser state confined to one-shot plays? (2026-09-03)

Interleaved stored cloud commands (`send_command`, the remote's path) with
one-shot descriptor plays, X2 -> X1S, 12/12 captured:

| Step | Result |
| --- | --- |
| stored Sharp2 TV Power, stored SharpDVD Power, stored Sharp2 again | all exact |
| one-shot NECx after the stored SharpDVD | exact (stored multi-field command does not wedge plays) |
| one-shot SharpDVD, then stored Sharp2 (two different keys) | stored commands exact (wedge does not touch them) |
| one-shot NECx after those stored commands | still wedged (stored commands do not clear it) |

Conclusion: the stateful parser is a property of the family-0x0F
one-shot play path only. Remote use and the HA emitter entity (raw
blobs) are unaffected; the payload editor's Test button on the X2 is the
only integration surface that sees it.

Reboot check (X2 power-cycled): first one-shot play clean, one-shot
SharpDVD wedges the next play, stored Sharp2 exact and does not clear
it, raw play clears it. 7/7 captured. Not a corrupted state.

### Chunk 6: a silent reset for the X2 descriptor parser (2026-09-03)

| Candidate raw play (after a SharpDVD wedge) | Learner saw | Next play clean? |
| --- | --- | --- |
| 1 word (1 us or 20 us) + gap, 1 us/1 us, empty body | energy / nothing | no |
| 4 words, 6 words | energy | no |
| 8, 10, 12 words of 300 us | frame captured | **yes** |
| 12-word NEC fragment at 20 kHz / 65 kHz | frame captured | **yes** |
| 12 x 1 us marks (dense or 5 ms apart) | energy | canary itself undecodable: avoid 1 us marks |
| **4 x 20 us blips, 5 ms apart, 65 kHz (8 words)** | energy, undecodable | **yes, 3/3**; harmless when clean; NECx and Sony12 exact afterwards |

Rule: the family-0x0F play path re-initialises the descriptor parser
when a raw body carries >= 8 timing words. Payload hex in
IrScrutinizer/x2-protocols.md "Parser state".

### Chunk 7: auto-reset shipped and validated through HA (2026-09-03)

`play_ir_blob` now plays the 8-word reset blips before every descriptor
payload on the X2. Deployed to the live HA; X2 in HA, X1S learning on
the bench, `sofabaton_x1s.play_ir_blob` action: SharpDVD -> NECx ->
Sony12 -> NECx all decode exactly (full 100/68-word captures), where the
NECx after SharpDVD came out as SharpDVD's fields before the change.
The learner needs `--rearm-on-failed` and a negative `--lead` (arm ~0.45 s
after the action call) because the blips end its first learn window.

## ◇ Validated: device create from the Control Panel (X1 + X1S, 2026-09-05)

Bench-validated the Hub tab "Add device" path (docs/internal/add-device-plan.md)
on both hub lines, first through the direct harness
(`scripts/hub-bench/bench_180_device_create.py`, HA entries disabled) and
then through the deployed HA integration
(`scripts/hub-bench/bench_181_device_create_ha.py`, HA entries enabled):
`device/create` → `persistent_cache/refresh` → `cache/structural_bundle`
→ `device/sync` with the first command (add-command planner) and, for
the network head classes, the head IP → `blobs/fetch` readback →
`backup/export` readback → `device/delete`. Counts: X1S direct 82/82
and via HA 118/118 (ir, wifi_roku, wifi_hue, wifi_sonos, wifi_ip); X1
direct 66/66 (re-run) and via HA 95/95 (ir, wifi_roku, wifi_hue,
wifi_sonos). Logs under `scripts/hub-bench/out/logs/bench18*`.

Findings:

- **Empty create bytes are accepted as planned** on both lines: the hub
  stores exactly the per-class head bytes of the plan's §2a table
  (class code, `device_type` 2 for IR / 0x10 for wifi, icon 1,
  `input_mode`, `power_style`, `share_mode`, channel 0, no head IP, zero
  commands), the catalog refresh lands the row, and family-0x11 reorder
  accepts the new id right after create.
- **X1 refuses the default inputs page for an empty Roku record.** The
  X1 import path writes an empty family-0x46 inputs page after create;
  for a `wifi_roku` record with no commands the hub answers STATUS_ACK
  0x04 (ir / wifi_hue / wifi_sonos accept the same page). The create
  rolled back cleanly (delete + catalog re-read). Fix: skip that page
  for an empty Roku record on X1 (the editor's later sync writes the
  real input configuration); re-run green.
- **First command on an empty device works with an EMPTY trailer** for
  every wifi class: the record persists with `library_type` taken from
  the device class (nothing to clone), reads back as the same class with
  the same decoded fields, and the hub reports its own per-record tail
  checksum (`trailer_hex` '' on readback; tail checksums Roku 126/127,
  Hue 72/73, Sonos 14/15, IP 214 on X1/X1S). The 3-byte Hue and 1-byte
  Sonos trailers seen in app-created captures are therefore not needed
  on the write side.
- **Head IP + channel**: setting the IP through the device sync writes
  `fc 55 <ip>` and `channel` = last octet (250 for 192.168.2.250) on
  both lines, matching app-created records.
- Not exercised: pressing the new commands on a real target (needs a
  physical remote / real Hue bridge), the browser click-through against
  live HA (covered by the Playwright harness test instead), and X2
  (MQTT class) — the X2 was not part of this program.


## ◇ Validated: sofabaton-x facade, phase 1 acceptance (X1 + X1S, 2026-09-09)

Bench-validated the library facade built under
docs/internal/sofabaton-x-phase1-facade-plan.md on both hub lines with
`scripts/hub-bench/bench_190_facade.py` (HA entries disabled per run,
re-enabled after). The bench is the plan's "server sketch": it uses
root exports only, never `.sync`, and walks config record → proxy →
connect-time initial sync → `status()` / `hub_info()` → the six typed
reads → the event stream while the first activity is started and
stopped → device power state through a forced catalog refresh → a
read of a non-existent device for the typed error shape. Both runs
ended with `problems: none`; reports in `scripts/hub-bench/out/
bench_190_x1s.json` and `bench_190_x1.json`, logs under
`out/logs/bench_190_*`.

| measure | X1S | X1 |
| --- | --- | --- |
| hub connected after start | 0.07 s | 0.18 s |
| initial sync (banner + devices + activities) ready | 1.64 s | 1.75 s |
| catalog | 6 activities, 11 devices | 4 activities, 12 devices |
| first device detail (commands + buttons) | 0.29 s | 0.65 s |
| first activity detail (macros + favorites + buttons) | 0.47 s | 1.30 s |
| forced devices refresh through `clear_devices_catalog` + `devices()` | 0.89 s | 1.02 s |
| events over the run, dropped | 7, 0 | 8, 0 |

Findings:

- **The review findings of 2026-09-09 were real and are fixed.** All
  five reproduced against the real engine in unit tests before the
  bench ran (`tests/lib/test_aio_real_engine.py`): a burst ending on
  the engine's idle timeout no longer counts as a reply (the getter's
  ready flag and the catalog commit flag are re-checked, with a short
  grace window because an empty-keymap ACK finishes the burst a few
  instructions before it marks the entity); a cancelled fetch releases
  its in-flight key; `power_state` is projected from the engine's
  unstripped state rows instead of the export view; a drop-and-
  reconnect that lands before the loop runs bumps a session
  generation and resyncs; `status()` reads counts from state and sends
  nothing.
- **The bench found a sixth, a shutdown deadlock.** The first X1S run
  hung on exit: `TransportBridge.stop()` notifies hub state while
  holding its socket lock, and the facade's event listener read
  `can_issue_commands()` on that engine thread, which takes the same
  lock. Rule now enforced in the facade: engine-thread callbacks never
  touch the transport; the mode is derived on the loop after the
  callback returns (regression test on the real engine). Every consumer
  of `events()` would have hung the same way on `stop()`.
- **Initial sync behaves as designed on both lines.** Banner, devices
  and activities land in under two seconds from connect, the catalog is
  served from cache afterwards (catalog read 1 ms), and `status()`
  reported the X1's already-running activity (103, "play xbox", left
  on by the HA session) before any read.
- **Power state is live and per device.** After starting the X1S
  "Xbox" activity the Xbox Series X read 1, after stopping it 0, with
  every other device unchanged; on the X1 the bytes did not change
  across the "Watch Apple TV" start/stop, which is the hub's own
  bookkeeping (its power-off macro left the devices' bytes at 1), not
  a projection error. The bench reads it through the public
  `clear_devices_catalog` delegate plus `devices()`; a facade-level
  refresh read is a phase 3 candidate.
- **Typed errors on the wire.** A commands read for device 0xEE ends
  with the hub never answering; the facade raises `FetchTimeoutError`
  ("ended without a complete reply") after the burst's idle end rather
  than returning an empty list.
- **Events.** Exactly one `activity_changed` per start and per stop on
  both lines, plus `hub_state`, `status_changed` and `catalog_ready`
  at connect; nothing dropped.

## ◇ Validated: sofabaton-x-server live program, S6 (X1 + X1S, 2026-09-09)

`scripts/hub-bench/bench_200_server.py` drives a real server process
(docs/internal/sofabaton-x-server-plan.md) over HTTP and WebSocket with
both hubs in one instance, HA entries disabled for the run and
re-enabled after. Four runs (`out/bench_200_run1..4.json`, server logs
under `out/logs/bench_200_run*-server.log`); run 4 is the reference.
Everything passed except the one check that a Windows host cannot make
(below).

| step | X1S (`e26a44861b45`) | X1 (`cb383539684b`) |
| --- | --- | --- |
| seen by the server's discovery after release from HA | 3.4 s after start | 3.4 s |
| registered | from the discovery table's `config` | by host only, re-keyed to MAC |
| initial sync (`catalog_ready`) | 6.4 s after start, both | |
| catalog | 6 activities, 11 devices | 4 activities, 12 devices |
| detail reads (commands, buttons, macros, favorites) + a 404 for device 238 | 0.66 s | 1.76 s |
| start / stop the first activity | accepted, `activity_changed` x2, running tracked, power refreshed | same |
| disable X1S while X1 stays | X1: mode control, no link event on its stream | |
| read on a disabled hub | 409 `hub_disabled` | |
| enable X1S | ready again | |
| remove X1 | 204 | |
| WebSocket | 21 messages, 0 dropped | |

Findings:

- **The release did not make the hub give up, and the reason is the
  host, not the library.** After `stop(release_hub=True)` the shared
  listener closed its port for the window and reopened, and each time
  the released hub dialled back within half a second of the reopen,
  got accepted-and-dropped as unrecognised, and carried on. Three
  library fixes came out of chasing it before the real cause showed:
  (1) a listening socket closed while another thread sits in `accept()`
  stays open at the kernel level until that call returns and keeps
  completing handshakes into its backlog, so the stop now wakes the
  accept thread with a loopback connection and the loop discards
  connections after the stop flag; (2) the release is a feedback loop
  (`HubListener.release_hub`): a released hub that dials back triggers
  another bounce, bounded and time-limited, and a backlog leftover
  arriving during a bounce does not spend one; (3) the release window
  is 4 s (`DEFAULT_RELEASE_DOWNTIME_S`) because both hubs dial back on
  a fixed 3.0 s timer (first attempt ~2.7 s after the drop) and a 2.5 s
  window closed and reopened between two attempts every time. The
  integration's plain `bounce_hub_listener` keeps 2.5 s. With all three
  in place the log shows eight clean bounce cycles and the hub still
  returning 0.5 s after every reopen: it never received a refusal.
  **This Windows host answers no SYN to a closed port** (firewall
  stealth mode, all profiles; verified with a loopback probe: every
  closed port times out instead of refusing), and a refused connection
  is the only signal the hub gives up on. The check is therefore
  unverifiable here; `bench_200` records it as a caveat on `win32`. It
  must be run on a Linux host (the server's target; Home Assistant OS
  is where the integration's bounce has always been used) before the
  server's release semantics count as validated.
- **Stale wheel.** Runs 1 and 2 exercised the library wheel installed
  in the dev venv during S0, not the working tree: the server process
  imports `sofabaton` from site-packages. Rebuild and reinstall the
  wheel after every library change before a server live run (recorded
  in memory).
- **Everything else on the server side held on both hubs**: discovery
  keyed by MAC, registration from the table and by host, re-keying
  with `hub_rekeyed` on the stream, all reads with real data, typed
  404s, control with events, the sibling hub untouched by a release
  (mode control, no link events), disabled reads refused as 409,
  enable restoring readiness, removal, and a clean WebSocket with
  nothing dropped.
- **`hub_lost` at connect time** is expected: a hub stops advertising
  itself the moment it is in session, so the table marks it absent
  right after registration.

### Linux run: the release check passes (DiskStation, 2026-09-09)

Same program on Marcel's Synology DiskStation (Linux 4.4 x86_64,
python3.13; Home Assistant runs there in a host-mode container, so the
bench hubs were registered on TCP 8201 / UDP 8103 while the enabled X2
entry held 8200 / 8102). `scripts/hub-bench/run_bench_200_linux.sh`
built both wheels on the host; its closed-port probe answered "refused"
in under a millisecond. Result: **problems: none**, every step green,
29 WebSocket messages, 0 dropped.

| release step | what the log shows |
| --- | --- |
| X1S disabled while the X1 stays | unregistered 14:55:33.634, one 4.0 s bounce, hub advertising itself again at :34.802 (1.2 s later), zero unrecognised dial-backs; X1 in control mode with no link event |
| X1 removed while the X1S stays | unregistered :41.728, one 4.0 s bounce, advertising again at :43.025 (1.3 s) |

So on a host where a closed port refuses, the hub gives up on its very
first refused retry and the feedback loop never has to fire; the 4 s
window alone covers the 3.0 s dial-back timer. The Windows result was
the host, not the library. The server's release semantics count as
validated.

## ◇ Validated: sofabaton-x-server writes, phase 3 (X1 + X1S, 2026-09-10)

`scripts/hub-bench/bench_210_server_writes.py` drives a real server
process (docs/internal/sofabaton-x-phase3-writes-plan.md, S12) over
HTTP and WebSocket against one hub per run, HA entries disabled for the
runs and re-enabled after (the X2 was not in the program). Reference
runs: `out/bench_210_x1s.json` (X1S, one run after three bench-side
fixes) and `out/bench_210_x1c.json` (X1, third run). Both finished with
`problems: none`. Neither the `--app-session` leg (needs the vendor app
in hand) nor the `--destructive` leg (backup, erase, restore) was run.

| step | X1S (`e26a44861b45`, 11 devices, 6 activities) | X1 (`cb383539684b`, 12 devices, 4 activities) |
| --- | --- | --- |
| cold snapshot after register + initial sync | complete false, 0 editable | same |
| whole-hub refresh job (structural) | 24.6 s, 20 progress events, 1 `snapshot_changed`, complete true | 36.6 s, 19 progress events, complete true (after the key-sort fix below) |
| `If-None-Match` with the current ETag | 304 | 304 |
| server restart with the state file | complete true, same ETag, before and after the initial sync | same (after the favorites-order fix below) |
| rename activity (intent) then `PUT` it back | 428 without `If-Match`, 412 with the old ETag, plan = rename + remote sync, then done | same |
| bind button C with a long press, re-read from the hub, clear | binding present on the hub; cleared | same |
| add favorite, remove it | back to the starting set | skipped: the command was already a favorite |
| rename device and back, rename command and back | done (about 14 s each, remote sync included) | done |
| read payload, play, overwrite with itself, add as a new command | raw, 38 368 Hz; played; byte-identical after the overwrite; added as id 5 and read back identical | raw, 38 179 Hz; same, added as id 21 |
| add device (class `ir`), reorder devices and activities, rename hub and back, remove the device | ids 12 / 107; all done; removed | ids 13 / 105; all done; removed |
| delete the added activity through the API | not exercised (the run predates the endpoint; the hub had swept it) | done, gone from the snapshot |

**Two library bugs found and fixed.** The state document did not carry
the activities' quick-access display order (`activity_favorites_order`),
so after a restart the projected bundle lacked `favorites_order` and
the snapshot id moved (only visible on the X1, whose first activity has
favorites); export and import now carry it, with a round-trip test. And
the X1 never answers a family-0x62 key-sort request for a `wifi_sonos`
device (three consecutive 5 s timeouts, not even the STATUS_ACK it
sends for "no key sort"; an IR device on the same hub answers in under
three seconds), which left that device incomplete on every read and
therefore never editable; a timed-out key-sort read on a network device
class is now recorded as the empty row the STATUS_ACK path produces.

**Hub facts.** The hub sweeps an activity with no members on its next
delete cascade: the activity created by the API was gone by the time
the device removal had finished, so the activity delete must come
first (as the bench now does) or it reports 404. A command added
through the API has no REST delete (the live editor removes commands
only on the events device); the bench undoes it with the engine's
bench-validated delete step on a separate session after the server
released the hub. Every write lands within a few seconds; the device
and command renames take about 14 s because each carries a remote
sync. Whole-hub refresh times above are with the per-entity catalog
read skipped (one catalog read per hub).



## ◇ Validated: sofabaton-x-server callback device (X1 + X1S, 2026-09-11)

`scripts/hub-bench/bench_220_callbacks.py` drives a real server process
(docs/internal/sofabaton-x-server-callbacks-plan.md, C6) over HTTP and
WebSocket with both hubs in one instance, HA entries disabled for the run
and re-enabled after. Three runs (`out/bench_220_c6a..c6c.json`, server
logs under `out/logs/bench_220_c6*-server.log`); run c6c is the reference
with **problems: none**. Presses were produced with `POST /send` on the
callback commands (`REQ_ACTIVATE`, which the hub answers with exactly
one HTTP callback each) rather than the physical remote.

| step | X1S (`e26a44861b45`, device 12) | X1 (`cb383539684b`, device 13) |
| --- | --- | --- |
| deploy with port 8060 held by another socket | 202, job done in 14 s; record `deployed`, listener `bound: false` with the bind error and `callback_listener_failed` on the stream | deploy in 13 s |
| `POST /server/callback-listener/retry` after freeing the port | bound on 8060, `callback_listener_started` | |
| record vs hub | 20 records, labels `Play` / `Play Long` / `Hold pause`, brand `m3tac0de`, target = effective destination `192.168.2.197:8060`, action id = the hub MAC | same; the Roku head carries `ip_address 192.168.2.197` after a catalog refresh |
| hooks | `power_on_slot 1`, `input_slots [2]` written | ignored with the logged reason |
| presses for commands 1, 11, 12 | each within 1 s of the send, right slot / label / press type, `resolution deployed`, `source` = the hub, exactly one per activation | same |
| `GET /presses?after=` | the one newer press, `expired false` | same |
| bind VOL_UP (with long press) and a favorite through the generic routes, then rename slot 1 in place | both kept; hub labels `Start` / `Start Long`; the next press carries `Start` | same, with the device renamed to `Bench renamed` in the same update |
| X1 head address after the device rename | | `192.168.2.197` (the pinned target, not the routed IP) |
| a label edited outside the record (rename command 3, then update) | job failed, 409 `callback_update_declined`, `drift: command ids [3]`, nothing written | same |
| activity 101 start / stop (the device is a member through the binding) | one press: slot 1 short `Start` from the power-on hook | n/a |
| `DELETE /callback-device` while referenced | | 409 `callback_device_referenced`: activity 101 (member, favorite, binding, macro) |
| `DELETE ?force=true` | | job done, device gone from the snapshot, record 404 |
| purge from outside the server (`DELETE /devices/12`) | `stale: true` within a few seconds, `callback_device_stale` on the stream, listener still bound; `PUT` refused 409 `callback_device_stale` | |
| `POST /callback-device/redeploy` | new device 12 with the renamed labels, `stale false` | |
| server restart with `callback_device` wiped from `hubs.json`, then `POST /callback-device` | `adopted: true`, device 12 re-used, device count unchanged (12), the next press `deployed` with label `Start` | |
| cleanup | forced delete, listener `wanted false`, no device left | |
| WebSocket | 184 messages, 10 presses, 0 dropped | |

Findings:

- **Library defect, fixed in the run.** The callback path's action id
  came from `_stable_hub_action_id()`, which read the MAC from the mDNS
  TXT record and fell back to the proxy id. A hub registered by host has
  no TXT record, so both hubs got `X1-HUB-PROXY` and the listener could
  not tell them apart (run c6a). It now prefers the banner MAC the hub
  sends on connect, then the TXT record, then the proxy id
  (`tests/lib/test_aio_real_engine.py::test_action_id_prefers_the_banner_mac_over_the_proxy_id`).
  The Home Assistant path is unchanged (its TXT record carries the same
  MAC). Not for a hub added by IP: its TXT record holds the synthetic
  `generate_static_mac` identity, so the banner MAC the library now
  writes no longer matched the HA listener, and every press answered
  404 (issue #308). The listener accepts both ids since.
- **Projection, not the hub.** Right after a deploy the snapshot's device
  block has no `ip_address` on the X1: the create seeds the cache without
  the raw record. `GET /devices?refresh=true` reads the catalog and the
  head address appears. The driver refreshes before reading the block.
- **Driver artifacts** (runs c6a and c6b): the WebSocket collector only
  receives while the asyncio loop is spun; a plain `time.sleep` during
  job waits starved it and the first press after a long job was lost to a
  reconnect. Every such press was in the server log within 1 s of the
  send. Both waits now spin the loop.
- Not covered here: the X2, and the container runs on the DiskStation
  (host networking with defaults, bridge networking with
  `--callback-host` set), plan C6 steps 9 and 10.
- Observed during the session, unrelated to the server: disabling the X1S
  and X1 entries through `ha_entry.py` left the X2 entry `disabled_by:
  user` as well (re-enabled at once, loaded again). Worth a look at the
  integration's disable path.

## ◇ Validated: whole-document writes, phase 4 (X1 + X1S, 2026-09-12)

`scripts/hub-bench/bench_230_document_writes.py <ip> <X1|X1S> <tag>`,
through root exports only (`AsyncXProxy.sync_hub`, `build_hub_sync_plan`,
`ApplyState`, `PlaceholderMap`, `edits`). One run per hub, the HA entry
disabled for it and re-enabled afterwards (all three entries verified
`disabled_by: null` at close-out). The engine's `enqueue_cmd` is wrapped
to count physical remote-sync triggers (`0x0064` / `0x0364`) on the wire.

The program, per hub: a whole-hub refresh; a preparatory apply (a bench
IR device with two commands whose payloads are copied from a real
device with `read_payload`, a bench activity bound to it and to an
existing device); the plan's main document (hub rename, two device
renames, a second new device with payloads, a second new activity using
it and an existing device, the first activity's `VOL_UP` moved off the
first bench device, that device deleted, both tables reversed); the
unchanged document; a stage B refusal after an outside binding change
written through `sync_activity`; an `uncertain` item forced by raising
after the engine's real write and its resume from the serialised
`ApplyState`; a cancel between items (the task cancelled from
`on_state` after the first item) and its resume; the original document
applied back; and finally the display order put back to ascending ids.
Leftovers of an interrupted run (entities named `bench230 …`) are deleted
at the start.

| | X1S (192.168.2.151), run 9 | X1 (192.168.2.108), run 1 |
| --- | --- | --- |
| whole-hub refresh | 25 s, 12 devices / 7 activities, complete | 36 s, 12 devices / 4 activities, complete |
| prep apply | 6 items, 10 writes, 1 trigger, 22 s, nothing left to do | 6 items, 9 writes, 1 trigger, 20 s, nothing left |
| main document | 11 items, 20 writes, **exactly 1 trigger**, 80 s, nothing left | 11 items, 20 writes, **exactly 1 trigger**, 73 s, nothing left |
| unchanged document | 0 items, 0 writes, 0 triggers | same |
| stage B after an outside binding change | stopped at `live_check`, 0 writes, hub name untouched | same |
| uncertain item -> resume | `[uncertain]`, `needs_refresh` = the activity, resumable; resume: desired state already held, 0 steps | same |
| cancel between items -> resume | `[done, not_attempted]`; resume finished both (4 writes) | same |
| restore of the original document | 8 items, 8 writes, 1 trigger, nothing left | 8 items, 8 writes, 1 trigger, nothing left; final `snapshot_id` == baseline id |
| problems | none | none |

Nine runs were needed on the X1S; the first eight found and fixed six
defects (three in the engine, older than phase 4; three in the phase 4
code), recorded in the plan's section 15
([sofabaton-x-phase4-document-writes-plan.md](../internal/sofabaton-x-phase4-document-writes-plan.md)):
an idle read answered "no record" left a fresh device incomplete; a
burst-terminating `STATUS_ACK 0x07` stayed consumable and the next
exchange stole it (root cause of a wrongly emptied activity catalog, an
unanswered idle read and a refused delete); an empty-catalog answer is
now verified once over a non-empty cache; the reference rewriter added
`device_id: None` to rows that carry no such key; derived binding labels
counted as a change; and the projection listed entities by id, not by
the hub's display order. Observed hub behaviour: a created
device takes sort position 0 (first) and a created activity the last
position; `sort` is renumbered on every create and delete; a rename made
outside the library is invisible to the stage B check (the preflight
signature covers bindings, macros and favorites, by design).

Reads during a remote sync are fine (probe 2026-09-12, X1S: after a
`0x64` trigger, the device and activity catalogs and a full activity
re-read answered within ~2.5 s every 8 s for a minute; only the read
issued in the same instant as the trigger got no reply, the usual
"request arriving mid-burst is dropped" behaviour). Marcel's word that
the hub never blocks reads while a remote syncs holds. The two probes
that saw no catalog rows for minutes were explained the same evening and
the hub was never involved: they constructed the engine with
`diag_parse=False`, and handler dispatch (the banner, acks, catalog rows)
lived under that flag inside `_log_frames` since the first commit, so
such an engine never processed an inbound frame. Nobody real runs that
way (the integration passes `diag_parse=True`, the server and the benches
default to it), which is why no bench ever saw it. Fixed the same day:
dispatch always runs, `diag_parse` gates only the decoded summaries;
a real-engine test feeds a captured banner frame under all four flag
combinations, and the four combinations were re-probed on the X1S
(devices in 0.8 s each). Reconnecting immediately after a session ends
was also probed (seven back-to-back sessions, all ready within 2 s): no
lingering-session effect.

The X1 ran the final bench unchanged on its first attempt. Not run: the
X2 (not offered for this program), the server routes against a live hub
(the library runner underneath is what they call; the server suite
drives them through a fake that runs the real planner).

## ◇ Validated: web remote, R7 (X1S, 2026-09-15)

The remote card served by sofabaton-x-server (docs/internal/web-remote-plan.md),
driven in a real browser against the X1S through a real server process
on the dev box (launch config `sofabaton-x-server`, port 8482; the X1 and
X2 records in the harness data dir were disabled for the run so only the
X1S proxy started; the HA X1S entry disabled for the run and re-enabled
after, `disabled_by` null verified). No bench script: the page was
exercised by hand in the Browser pane, the server log is the witness.

| step | what happened |
| --- | --- |
| open `/ui/remote/` without `hub=` | instruction page listing the registered hub with a link |
| open `/ui/remote/?hub=e26a44861b45` | card renders "Powered Off", every key dimmed, device-mode toggle shown; no console errors beyond the version banner |
| pick "Watch TV" | `POST /activities/102/start` accepted, hub reports `Watch TV` ACTIVE on the next activities burst, the page's select follows from the stream; only VOL_UP / MUTE / VOL_DOWN light up, exactly the hub's 3-row keymap for that activity |
| tap VOL_UP; tap the disabled OK | `send 102/182` accepted; nothing sent for OK |
| write a long-press pair onto VOL_UP through the server (`PUT .../buttons/182` with `long_press` 10/2) | job `done` in 3 s; the page picked the pair up from `snapshot_changed` without a reload |
| hold VOL_UP 900 ms; then tap it | exactly one `send 10/2` (the pair, device scope); then exactly one `send 102/182` |
| add favourite "Input" (10/1) through the server | job `done`; the Favourites drawer showed "Input"; tapping it sent `10/1` |
| device mode, pick Soundbar | keymap fetched (`/entities/10/buttons` + `/devices/10/commands`); VOL_UP / VOL_DOWN / MUTE enabled, 17 keys disabled, Commands drawer lists the 4 commands with the filter; tapping "Mute" sent `10/2` |
| power button | not offered: every device on this hub has `idle_behavior` null, the same gate as the HA projection |
| pick "Powered Off" | `POST /activities/102/stop`; hub idle; all keys dimmed |
| `POST .../disable` with the page open | banner shown; first run blamed connectivity ("GET /activity -> 409"), fixed the same session (see below); after the fix the banner reads "not controllable", the catalog is kept |
| `POST .../enable` | the page recovered by itself from `hub_enabled` on the stream; select and keys back within the hub's reconnect |
| server stopped and started with the page open (headless observer sampling every second) | socket closed at t=12 s, the page kept its last state with no false alarm, one failed reconnect attempt while the server was down, reconnected at t=19 s and reloaded |
| cleanup | long-press pair and favourite removed through the server; `/entities/102/buttons` and favourites back to the starting state |

One defect found and fixed: the adapter read `/activity` alongside
`/status` on every status refresh and on load, and a disabled hub
answers 409 to everything but `/status`, so the page reported the hub
as unreachable instead of disabled. The adapter now reads `/status`
first and touches the catalog and running activity only while the hub
is enabled (an app-held hub still answers reads from the cache and is
read, so the greyed card keeps its catalog); a hub that becomes enabled
with nothing loaded triggers the full load. Covered by
`tests/frontend/remote-card-server-backend.test.ts`. Two tooling notes:
the Browser pane's screenshot moves focus and closes the shimmed
select's menu (the HA select closes on blur too), and `preview_start`
navigates the pane's tab, which is why the restart was observed from a
separate headless browser.

Not covered: macros (this hub has none on Watch TV), X1 and X2 (not in
the run), a phone or tablet (desktop browser only), and a wheel install
(the server ran from the editable install).

## ◇ Validated: live inputs write, "Set input" on a new input (X1 + X1S, 2026-09-19)

Found while live-checking the server panel's activity editor on the X1S
and reproduced in the Home Assistant card: "Set input" in an activity's
power-on sequence offers every command of the device. When the picked
command was not yet on the device's inputs page, the editor appended an
entry to the device's `input_record`, the plan carried `inputs_write`,
and that step was a logged no-op. The sync reported success, the
power-on macro got the input ordinal, the hub never got the entry. On a
device that was never configured for inputs (`input_mode` 0) the hub
also rejected the member step's inputs query ("input_cmd_id not found;
proceeding without input").

`_sync_step_inputs_write` now writes, in the restore path's order:

1. `input_mode` 0 becomes 1 (direct inputs) through the head record
   rewrite a rename uses (family `0x08` update for the device's own id);
   the hub rejects every inputs request until then;
2. the hub's own page is read and the new entries are appended to it, so
   existing entries, control-key rows and favorite rows go back as the
   hub holds them;
3. the family-`0x46` page is written and read back; the step fails when
   the read-back does not list the new entries (an ack is not proof).

Only an append is written. Activities address an input by its position
in this list, so a removal or a reorder would re-point other
activities' input steps; those edits stay a logged no-op, which keeps
the known limitation that a deleted command's entry stays on the page.

`bench_241_inputs_write.py` (a trimmed clone of an IR device, forced to
"inputs not configured" and without button bindings, deleted at the
end), through `sync_device` so the planner runs too:

| check | X1 (clone of "Fosmon") | X1S (clone of "TV") |
| --- | --- | --- |
| first input: one `inputs_write` step, success | ok | ok |
| the hub's page lists the entry (isolated read) | `[(1, 1, 'Power')]` | `[(1, 1, '0')]` |
| a full device capture reads the same page | ok | ok |
| the head reads back `input_mode` 1, name and commands untouched | ok | ok |
| append a second entry: both listed, in order | ok | ok |
| an edit that removes an entry: success, page unchanged | ok | ok |
| clone deleted and gone from the catalog | ok | ok |

Problems: none on both hubs. End to end on the X1S through
sofabaton-x-server's panel: a new IR device with one command, a new
activity, Add device, Set input, one Sync (`inputs_write`,
`member_replay`, two `macro_write`, `remote_sync`); the member step's
inputs query then resolved and the power-on macro carries ordinal 1.

A second defect surfaced in the same run, in the engine
(`proxy_ack_waiters.notify_ack`): a device with no button bindings
answers the buttons read with a bare `STATUS_ACK 0x07`. The handler
finished the buttons burst first, which woke the capture thread; that
thread armed and sent its inputs request before the handler reached its
"is an inputs request waiting?" check, so the same byte latched a
rejection for the inputs request (logged 1 ms after the request went
out) and the real `0x47` page arrived 90 ms later with nobody waiting.
A device capture therefore read "no inputs configured" while the hub
held the page, and the next read (key sort) timed out behind the
unattended burst. A byte that finished a read burst is now never
attributed to the inputs request. `bench_240_inputs_probe.py` shows it:
before the fix three isolated reads return the page and the capture
returns none; after it the capture returns the page and no read times
out. Regression test in `tests/test_ack_handling.py`; the step's unit
tests are `tests/test_inputs_write_step.py`.

Not covered: the X2 (not in the run), a device whose inputs page spans
more than one 247-byte chunk (six or more entries on the X1S), and the
non-direct input styles (`input_mode` 2 and 3), whose pages are appended
to as read but were not exercised.


## ◇ Measured: a wifi_mqtt device's head class does not gate its presses (X2, 2026-09-21)

`bench_250_mqtt_head_commit.py`, on a sacrificial server-made `wifi_mqtt`
device (brand `c0-...`), broker subscription on `FC012C39D390/up`, presses
produced with `REQ_ACTIVATE` of the device's command 1:

| Head on the hub | Read back | Press published |
| --- | --- | --- |
| as created (`code_type 0x20`, icon 8, `power (1, 0, 1)`) | `0x20` | yes, `key_id 1` |
| rewritten as the in-place head commit wrote it until this date (`_build_wifi_device_payload`, `ip_device=True`: `code_type 0x1C`, icon 1) | `0x1C`, icon 1 | **yes**, twice |
| original head written back | `0x20`, icon 8 | yes |

The X2 resolves a press from the command record (library type 32), not from
the device head's code type. The head rewrite is therefore functionally
silent, which is why it was never noticed; what it changes is how the
device reads back (`wifi_ip` instead of `wifi_mqtt`, the generic icon), and
with that anything keyed on the class. The head commit now preserves a
`wifi_mqtt` head (name and brand only). Not measured: a press from the
physical remote with the rewritten head (the remote holds its own synced
copy of the device).

## ◇ Validated: sofabaton-x-server mqtt transport (X2, 2026-09-21)

Through the control panel at :8482, server started with `--mqtt-host
192.168.2.77` (credentials from a password file, nothing persisted):
`transports: ["mqtt", "http"]` for the X2; deploy over MQTT = a `wifi_mqtt`
device, brand `c0-<key>`, no callback target, no listener demand; the server
connects to the broker and subscribes to `<MAC>/up` only while such a device
exists; a press reaches the event stream as `transport: "mqtt"` with the
slot's label, first glow in the panel 93 ms after the send (HTTP on the same
day: 129 to 270 ms); command 12 is the long press of slot 2; an in-place
sync with a device rename keeps the head `0x20` and presses keep arriving;
a server restart restores the subscription from the record; delete ends the
subscription and the connection. Hub left at its baseline.

## ◇ Validated: one terminal remote-sync trigger for managed Wifi Devices (X1S, 2026-09-21)

Through sofabaton-x-server at :8482 with only the X1S enabled, debug wire
log. A deploy with a slot reference (slot 1 a favorite in activity 102):
the create sends no `0x64` of its own, the references are written, the
device and the activity are read back (6 favorites, 5 before), and then one
`a5 5a 00 64` goes out as the last frame of the job; the hub answers
`STATUS_ACK 0x00`. An in-place update (slot rename) ends the same way, one
trigger after the read-back, acked `0x00`. An update with an unchanged spec
sends none. `POST /resync-remote` while the update job ran: `409
hub_job_running`, nothing on the wire; after it, from the panel's Sync
remote button: accepted, trigger sent. Deleting the device sends no
trigger (as before). Hub left at its baseline. Not covered: what the
physical remote shows (nobody watched it), the X1, the X2 and the MQTT
deploy path.

## ◇ Validated: facade write read-back (X1S + X1, 2026-09-21)

Through sofabaton-x-server at :8482, a scratchpad script comparing the
cached snapshot against a fresh `POST /snapshot/refresh` after each write:
a Wifi Device deploy with a favorite, a button and two activity
memberships, an update that drops an activity and renames a slot, the
delete, and an add/remove of a device and an activity. X1S: problems none,
final snapshot id equal to the starting one. X1 (activities 107 + 101), run
twice: problems none, and a whole-hub refresh afterwards left the snapshot
id unchanged, so the cache the read-backs built equals the hub. Not
covered: the X2.

The X1 pass surfaced the favorites-order table growing: 107 read
`fav1 fav2 fav2` with one favorite, 101 `fav1 fav1 fav1` with none, one
more slot per Wifi cycle. The X1 keeps the order slot of a favorite a
cascade removed and reuses the id, and our add wrote the read-back order
(stale slot included) plus the new id. The X1S returns to its starting
table on its own. The library's own `delete_favorite` had a second
problem on this hub: the `0x0210` key delete acked after 21.5 s (11
devices), past the 12 s window, so the hub applied the delete while the
order rewrite that follows was skipped. After the fixes (one slot per id
on read, the X1 add drops the reused id from the order it read back,
projection filter, 30 s window): raw `fav1 fav2 fav2` / `fav1 fav1 fav1`
project as `[1]` / none; one Wifi cycle shrank the raw tables to
`fav1 fav2` / `fav1` instead of growing them; an add and a delete through
`POST` / `DELETE /activities/{id}/favorites` left `fav1` / empty. Both
activities clean at the end of the session. The X2's table was not
checked.

## ◇ Validated: labels, hub name and favorite ids, code review bench BP1 (X1S, 2026-09-30)

Bench program BP1 of the code review (scripts `bench_281` to `bench_285`,
throwaway devices and activities, all removed again; the X1S ended with
its four devices, three activities and name `X1S HUB test`).

- **Hub name encoding (CR-L3a-8).** `set_hub_name` writes GB2312, and the
  hub keeps those bytes: after a reconnect the banner carried `4b a8 b9
  63 68 65 20 48 75 62` for `Küche Hub` and `bf cd cc fc 20 48 75 62` for
  `客厅 Hub`. The banner reader decoded them as UTF-8 and showed `Kche Hub`
  and `Hub`; it now reads GB2312 (UTF-8 first, which GB2312 bytes above
  ASCII never are).
- **Label writers (CR-L2-1, CR-L2-14).** A Wifi device (device and command
  labels) and an IR device restore (command labels) with `Küche`,
  `灯光控制`, 29 letters plus an emoji (31 UTF-16 units) and 28 letters plus
  an emoji (30 units) read back exactly as the one slot encoder predicts:
  the 31-unit name loses the whole emoji, never half of it; the 30-unit
  name keeps it.
- **Favorite command ids (CR-L4b-7).** The favorite map (family `0x3E`) is
  accepted for command ids up to **199** (`0xC7`, answer `0x013E`) and
  refused for **200 and above** with `STATUS_ACK 0x09`, on a throwaway
  device and activity where ids 1, 2, 64 ... 199 were all accepted. The
  code-byte carry past `0xFF` is therefore never reached. Before the
  wave 1 fix that made a non-zero `STATUS_ACK` a rejection (CR-L4b-5), a
  refused map counted as success. A control favorite on the real "Watch
  TV" activity was accepted and removed again. The X1 path (fixed code
  `0x4E24`) was not probed.

## ◇ Validated: restore and backup, code review bench BP2 (X1S + X1, 2026-09-30)

Bench program BP2 of the code review (`bench_286` to `bench_288`).

- **Long-press-only rows (CR-R1-10, CR-L5-7), X1S.** A binding row with an
  empty short press (command 0, code 0) and a bound long press is kept by
  the hub on a device page and on an activity page, and reads back as
  written. Restore now writes such rows, the activity export keeps them
  (a role placeholder, command 0 without a long press, is still no
  binding), and validation accepts them.
- **Power byte (CR-L2-5), X1S.** A device created from the Add-device
  payload has the record-tail power byte 0, and it stays 0 after its power
  is set up (idle byte 1 plus POWER_ON/POWER_OFF macros). The tail byte is
  not a power flag: the backup macro read now also counts the idle byte
  (modes 1-3), so such a device's power macros are captured.
- **Idle write race (CR-BP2-1), X1S.** `SET_IDLE_BEHAVIOR` was sent
  fire-and-forget; a power-macro page sent right after it landed in the
  hub's `STATUS_ACK` and was dropped (ack timeout). The write is now
  ack-gated; the same sequence then landed.
- **Erase and replacing restore (CR-L4a-7, CR-L4a-9, CR-L4a-10, CR-X1-4),
  X1, through the facade.** A full backup (12 devices, 6 activities, IR
  blobs) read each catalog once. The erase answered `STATUS_ACK 0x0103`
  status `0x00`. The replacing restore rebuilt all 12 devices and 6
  activities in 392 s with two catalog reads per kind (the bundle's one
  refresh and the read-back), left no new burst listeners, and applied the
  bundle's hub name. A second full backup matched the first entity by
  entity (names, classes, command, binding, macro, favorite and input
  counts). The X1's HA entry was disabled for the run and re-enabled.

## ◇ Validated: engine timing under load, code review bench BP3 (X1S + X1, 2026-09-30)

Bench program BP3 of the code review (`bench_289`, read-only).

- **Inputs pages come back whole (CR-L3b-8).** Every device's inputs record
  (family `0x46`) on both hubs parsed to its full entry count, multi-frame
  records included (an X1 device with 5 inputs answers a full 255-byte
  page plus a short tail frame). A device without an inputs page answers a
  non-success `STATUS_ACK` and reads as empty.
- **Exchanges under a stream of catalog reads (CR-L3b-2, new CR-BP3-1).**
  A second thread requested the devices and activities catalogs every
  50 ms while the inputs reads repeated. Before the fix every read timed
  out (X1S, 20 of 20): each catalog burst's end started the next queued
  read, so the exchange never saw a quiet wire, and after its 8 s wait it
  forced its request into a live burst, where the hub dropped it. An
  exchange waiting for the wire now goes ahead of queued reads, and a
  queued, unsent catalog read absorbs identical repeats. After the fix:
  X1S 20 of 20 in 11 s, X1 36 of 36 in 48 s, no mismatches, no forced
  claims. The X1's HA entry was disabled for the run and re-enabled.
- Not run live: the `CALL_ME` busy gate during a facade job (CR-L3b-5)
  needs the vendor app, the OTA pause (CR-X5-6) a firmware announcement,
  and the NOTIFY_ME subnet broadcast (CR-L3b-7) a LAN that is not a /24;
  all three stay covered by unit tests.

## ◇ Validated: the HA path after wave 2, code review bench BP4 (X1 via HA, 2026-09-30)

Bench program BP4 of the code review (`bench_290_ha_path.py`), run against
the deployed integration through HA's own REST and WebSocket APIs; the X1's
entry stayed enabled throughout.

- **Presses are never part of the one-operation rule.** Ten
  `remote.send_command` presses with no delay reached the wire within one
  second on an idle hub, and five more did the same while a whole-hub backup
  ran.
- **While a registry operation runs (a whole-hub backup, 13 devices and 6
  activities):**
  - `device/power_state` answers unknown at once (CR-X1-3).
  - A guarded hub read (`blobs/fetch`) answers `busy` (CR-X1-6).
  - A hub service (`get_favorites`) is refused with `hub_busy` (CR-H2-2).
    HA's REST API reports a service's `HomeAssistantError` as a bare 500;
    the reason is in the log.
  - The Resync remote button is refused (CR-X1-5).
  - `backup/state` carries `has_backup` and the entity counts, not the
    bundle (CR-X2-5).
  - Afterwards the power-state read and the button work again.
- **Wifi deploy (replace path).** The X1 accepts a binding for the X2-only
  button A (0x99), so a refused binding (CR-H1-4) cannot be forced on an X1;
  that fix stays suite-proven. A cleanup that landed while the deploy still
  ran was refused `busy`, as the new rule intends.
- **Wifi callback answer (CR-H3-9).** A press on the deployed device with a
  slow action (`homeassistant.check_config`) was answered 6 ms after the
  callback arrived, with the action dispatched rather than awaited, and the
  hub delivered it once.

## ◇ Validated: replace-path reference ownership (X1 + X1S via HA, 2026-10-10)

`bench_313_replace_ownership_ha.py`, run against the deployed integration
through HA's own WebSocket API on a scratch activity and a scratch Wifi
Device; all three entries stayed enabled. A command renamed on the hub
through the device editor's sync (drift) makes the next Wifi sync decline in
place and replace. Both hubs passed 28/28.

- **The slot config's own edits land through a replace.** Config v1 bound
  RED, GREEN (with long press) and YELLOW and favorited two commands; v2
  moved YELLOW to another command, switched GREEN's long press off and
  dropped one favorite. After the replace the new device carries YELLOW on
  its new command, GREEN without a long leg, and only the kept favorite.
  The references the last deploy made and the config no longer wants are
  left on the old device, and its delete removes them.
- **Editor-made references still move.** A BLUE binding, a favorite and a
  power-on macro step added through the activity editor moved onto the new
  device, and a long leg the editor added to the config's unchanged RED
  binding survived it.
- **Nothing else changes.** Every other activity reads the same before and
  after (read stamps aside), nothing points at the old device id, and the
  old device is gone.

## ◇ Validated: X2 IR emitter routing (X2, 2026-10-28)

`bench_339_ir_emitter_gates.py` on the production X2, sandbox IR device only
(created in the vendor app, deleted after, real catalog compared clean), HA
entry off for the run and re-enabled after. The vendor app was attached
through the proxy for every change, so each write below is the app's own.

- **Routing bytes.** X2 device record tail[18] = `FC`, tail[19..21] the
  routing. Last byte: bit 0 built-in, bit 1 port 1, bit 2 port 2, bit 3
  remote 1 (bits 3-7 remotes 1-5). The production devices read `00 00 02`
  (port 1 only), `00 00 04` (port 2 only), `00 00 01` (built-in only);
  Bluetooth and RF devices `00 00 07`; Wifi records `00 00 00` or no block.
- **App create (IR database).** `0xD507` create with id `FF`, answered
  `0x0107 [new id]`, then a `0xD508` update with the assigned id. Both carry
  `00 00 07` (hub, all emitters). Also brand and code id from the database,
  color 1, `bt_mode` FF, `power_style` 2, `share_mode` 0, `tail_marker` 1.
- **App routing change.** One `0xD508` record update in which only tail[21]
  changes (07 -> 04 -> 08 on the bench), acked `0x0103 [00]`, read back as
  written. The app sends **no remote-sync frame** after it (none after a
  create or a rename either). On a change to remote-only routing the remote
  ran a short sync without its sync screen, started by the hub.
- **What the app reads on its emitter screen.** `0x0032` (hub-name reply,
  family `0x31`) and the stored paired list `0x012E [00]`, each time the
  screen opens.
- **`0x0032`'s first two bytes are not reliable cable flags.** They read
  `00 00` or `01 01` (always both the same), flipping every 10-35 s with both
  cables plugged in and untouched (two watches, 3 s apart). The app does use
  them: on `00 00` it would not let a single port be picked, on `01 01` it
  did.
- **Sent commands follow the routing.** A TCP send (`send_command`, what HA's
  `remote.send_command` uses): hub all -> built-in and the port 2 cable both
  fire; port 2 only -> only the port 2 cable fires; remote 1 only -> only the
  remote fires (the hub and the cable stay dark; one flash seen for two
  sends 5 s apart).
- **`0x0F` plays ignore the routing.** A one-shot play fires from the hub's
  emitters (built-in and the port 2 cable seen) whatever the device's
  routing. The three bytes after the play body's page count (`00 00 00`)
  are not a target: `00 00 04` and `00 00 01` there fired the same emitters.
- Not run: the learn-flow create, built-in only, a repeater (none paired),
  port 1 on camera (its cable sits in a ceiling box).
- **Routing writes through the library and through HA (2026-10-28).**
  `bench_340_ir_emitters.py` (facade, HA entry off, sandbox "J IR Route")
  29/29 and `bench_341_ir_pill_ha.py` (HA's own WS, sandbox "J IR Pill")
  16/16. A new IR device gets `00 00 07`; built-in, port 1, port 2 and
  remote-1-only each land as one record write (about 7.5 s with read-back)
  and read back exactly, name kept; a routing sync started about 2 s after
  a remote-only sync finished is accepted (the hub's own remote update does
  not refuse it); a routing with no emitter is refused before any write;
  HA's `ir_emitters/status` lists Remote 1 on refresh and the cache rows
  carry `emitters`. Both sandbox devices deleted, real catalog unchanged.


## ◇ Validated: RF learn and one-shot play (X1S + X2, 2026-10-29)

The payload editor's Learn and Test for RF commands, on the X1S and the
production X2 standing in one room, each learning what the other sends.
`bench_342_rf_probe.py` (arm/exit probe), `bench_343_rf_loopback.py`
(seed, loop, editor helpers) and `rf_bench_codec.py` (blob parse and bit
decode). The X1S ran direct with its HA entry off per leg; the X2 only
through HA's websocket, never disabled. Sandbox devices `J RF433` (both
hubs) and `J RF315` (X1S) were restored from a bundle, used, and deleted;
both catalogs read back as before. Source signal: a 32-bit fixed code at
433.92 MHz that drives a real fan (a reporter's learned records, plus
exact re-syntheses of them). Verdict = the decoded bit string, not the
bytes: a learned blob always carries timing jitter.

- **RF learn toggle.** `A5 5A 02 70 [flag, band]`, flag `01` arm, `00`
  exit, band `00` = 433 MHz, `01` = 315 MHz. Every arm and exit is acked
  `0x0103 [00]` on both hubs and both bands. Cancel (exit) and an
  immediate re-arm work.
- **No pushes inside a window.** Neither hub sent an expired or failed
  push in any window (up to 75 s). The X1S still captured at +65 s of a
  75 s window: unlike IR learn, no silent stop around 60 s.
- **Capture.** Paged family `0x06`, like IR. The signal is
  `record[72:-1]` on both models: every learned blob's BE16 length field
  equals its length - 2. 433 learns came back as 135 B, count byte 65,
  gap 7589-7669 us, unit 335-351 us (source 7656 / 348), max per-duration
  delta 64-217 us, the same shape as a learn made by the vendor app.
- **The record's type byte is not the code type.** The X1S writes `0x0E`
  there, the X2 `0x1D`. The armed band names the code type (`0x1D` 433,
  `0x1E` 315).
- **One-shot play.** The family `0x0F` IR play body with the code type at
  body[5] (`... 00 00 1d ...`) and the RF blob as library data emits on
  both hubs; the other hub decodes it. Stored sends, one-shot plays,
  replays of blobs the other hub learned and two further codes: 30/30
  runs decode exactly.
- **315 MHz.** A 315 learn never captured anything: not from a 315
  one-shot, not from a stored 315 command (`library_type` 0x1E on an
  `rf_315mhz` device), not from a 433 send. A 315 one-shot and a stored
  315 command behave identically: both are decoded by the other hub
  learning at 433. So Test reproduces the hub's own playback of a 315
  command; whether these hubs put 315 codes on air at 433 MHz or the 433
  receiver hears 315 cannot be told with two hubs (an SDR or a real 315
  remote would). 315 learn is unproven.
- **Restore.** A bundle with an `rf_433mhz` / `rf_315mhz` device restores
  on both models (merge, about 30-45 s); `blobs/fetch` returns the
  records byte-equal with `library_type` 29 / 30.
- **Through HA and the editor.** `blobs/play` and `ir_learn/subscribe`
  with `band` drive both hubs; the X1 answers `rf_unsupported` before any
  hub traffic. In the Sofabaton X panel (live device editor): Test sent
  the shown code; Learn opened the RF view directly, captured, and the
  learned code tested fine; Save + Sync stored exactly the learned bytes
  as `library_type` 29 (X1S and X2); Add command with Learn did the same
  as a new command; cancel closed the hub's window.

## ◇ Measured: the X2's Matter device and pairing reads (X2, 2026-11-01)

`bench_344_matter_probe.py`, read-only, on the production X2 (firmware 9)
with its HA entry off for under a minute per run, run twice. One request at
a time, each waited out before the next. The pairing reply is never printed
or logged by the bench; only its shape is.

- **Not linked.** `0x0072` (empty) is answered `0x0103 07`.
- **Device 51 exists but is hidden.** `REQ_DEVICES` lists 9 devices, not
  51. `REQ_COMMANDS [51, 0xFF]` still returns its rows: three `0x5D` frames
  holding "Button 1".. "Button 8", class byte `0x1F`.
- **Pairing data.** `0x0081` (empty) is answered `0x2581`, 37 bytes: a
  length byte `0x16`, the 22-character `MT:` QR text, CR, a 13-character
  manual code with 11 digits. Decoded: vendor 5590, product `0x1234`,
  standard commissioning flow, discovery capability Bluetooth only. The
  passcode is not a test value, the manual code's check digit is valid, and
  both forms carry the same passcode.
- **No advertising.** No Matter mDNS record from the hub, IPv4 or IPv6,
  including 30 s after the `0x0081` read. A power cycle brought up no
  Bluetooth advert either (owner's phone scan). So on firmware 9 the hub
  holds Matter identity data but cannot be paired yet.
- **Not tested.** Anything on a linked hub: the `0x0072` row, writes to
  device 51, whether an erase keeps the link. The library treats device 51
  as hub-owned until then (data-structures.md, class `0x1F`).

## ◇ Validated: the delay after a device power sequence's last step (X1S + X2 via HA, 2026-12-13)

`journeys/probes/power_delay_341.py` (issue #341), against `dev` c39cc5fb
deployed to HA, through HA's own WebSocket API and the real card in
headless Chromium. A sandbox `J 341 Power` IR device with two commands was
created and deleted again; all three entries stayed enabled. X1S 15/15,
X2 15/15.

- **The hub stores a delay row at the end of a device power-on macro.**
  A, wait 1 s, B, wait 4 s written through a device sync reads back with
  the 4 s row last, on both hubs.
- **The card shows and keeps it.** The step editor shows a Delay on the
  last step (4 s). Changing only the first wait and syncing leaves the
  trailing 4 s on the hub; setting it to 5 s through the card stores 5 s.
  The delete dialog counts B and its delay as one power sequence step.
- **A device's power macros are only read once its power is set up**
  (record-tail power byte, or idle mode 1-3; `_device_power_set_up`). A
  fresh device at idle mode 0 skips the macro read, so an acked power-on
  write reads back empty. The probe turns idle mode 1 on first, as the
  Power section does.
- **On an X2 a device create returns before its follow-up reads and remote
  sync end.** The next write is refused as busy for a few seconds; the
  probe waits for an idle hub between steps.
- **Nothing else changes.** Full exports before and after match (payloads
  and display order) on both hubs. A first X2 attempt stopped at that busy
  refusal and left the sandbox device for about two minutes before it was
  deleted. Its only writes were the device record, the device-order
  append, a remote sync and the delete: the same writes the clean rerun
  shows leave the hub identical.

## ◇ Validated: Wifi Device record ids with gaps (X1 + X1S, 2026-12-27)

`scripts/hub-bench/bench_350_wifi_sparse_ids.py` (issue #343, gates G1 and
G2 of the Wifi capacity plan), straight to the hubs through the library
with both HA entries disabled for the run and re-enabled after. Each run
made one `Bench Sparse` device and deleted it; device catalogs and the
activity used (101 on both) read back at baseline. X1 G1 9/12 (the three
misses are the finding), X1S G2 34/34, X1 G2 28/28.

- **A create numbers its records by write order, on the X1 and the X1S.**
  Record writes aimed at ids 1, 2, 3, 11 (X1: keys 0x18, 0x19, 0x1A, 0x22)
  and 1, 2, 3, 11, 21, 31 (X1S: the id byte itself, `0b` on the wire for
  11) were all acked and read back as 1..4 and 1..6. The id a create record
  carries is ignored; `bench_140`'s contiguous 1..100 could not show this.
- **Gaps come from in-place adds and deletes, and work on both hubs.** A
  device created with 1..3, then one production in-place plan (planner +
  `run_wifi_inplace_plan`): `command_add` at 11, 21, 25, 31 (record bytes
  cloned from id 1 with the callback path swapped), `command_delete` of 2,
  `command_sort_rewrite`. The table reads 1, 3, 11, 21, 25, 31 with the
  right labels; X1S 13.6 s, X1 17.3 s.
- **References land on high ids.** A favorite on 21, an activity binding
  and a device-page binding with short 21 / long 31 (button 0xBF), and on
  the X1S power-on 21, power-off 1 and input list [25] with the activity's
  input ordinal 1: all read back as written.
- **Presses map by the callback path.** The hub playing 1, 11, 21, 25, 31
  called back `/{slot}/{short|long}` 0/short, 0/long, 10/short, 14/short,
  10/long; the deleted id 2 called nothing.
- **Activity start and stop play high ids (X1S).** With power set at
  create, starting the activity called power-on 21 and then input 25, and
  stopping it called power-off 1.
- **Power added later in place never plays (issue #335 probe P1).** The
  same device created WITHOUT power, given power-on 21 / power-off 1 by
  the in-place `wifi_power_config` step (rows only, no `0x41 [dev, 01]`
  enable), played the input but neither power command. The rows read back
  correctly; the create-time enable is what the hub needs. Fixed the same
  day, see the next section.
- **The sort table follows id order.** After the rewrite the device's
  family-0x61 table lists 1, 3, 11, 21, 25, 31 as positions 1-6, so a long
  record can sort before a later short one. The remote itself was not
  looked at.

## ◇ Validated: Wifi Device first record, X2 ids and the power enable fix (X1 + X1S + X2, 2026-12-27)

Follow-up to the section above, same day. `bench_351_wifi_first_record.py`
(X1 + X1S) and `bench_352_x2_sparse.py` (X2, sandbox `J ` devices only, no
activity writes, no remote sync from the bench). HA entries disabled per
run and re-enabled after; device catalogs back at baseline on every run.
X1S fix rerun 34/34, X1S G1b 25/25, X1 G1b 25/25, X2 G2 MQTT 29/29, X2 G3
13/13.

- **The power enable fix works (X1S).** With the library fix (the in-place
  `wifi_power_config` step writes `0x41 [dev, 01]` before the rows when the
  device's idle mode is 0 or 4), the device created without power and
  given power-on 21 / power-off 1 in place played power-on 21 then input
  25 at activity start and power-off 1 at stop. The wire shows
  `a5 5a 02 41 0d 01 50` ahead of the two power rows.
- **A device does not need record 1 (X1 + X1S).** Both a create with one
  placeholder record (then add 5 and 21, delete 1) and a create with no
  records at all (then add 5 and 21) end with exactly {5, 21}, the right
  labels, and presses calling back slot 4 and slot 10. On the empty
  device the first add takes its record type from the device class.
- **X2 MQTT: key_id is the command id, gaps included.** A `wifi_mqtt`
  device created with 1..3, then one in-place plan (adds 11, 21, 25, 31,
  delete 2, power 21/1, input [25], device-page VOL_UP short 21 / long
  31): everything read back, and the hub published `key_id` 1, 11, 21,
  25, 31 for those ids and nothing for 2. The device's own POWER_ON and
  POWER_OFF keys published 21 and 1.
- **X2 MQTT devices are created at idle mode 4.** The `wifi_mqtt` profile
  restore leaves "no power key"; the fixed power step moved it to 1. So
  MQTT devices deployed with power commands had the same gap as the X1S
  case (their power is applied through the same in-place step).
  Activity start/stop on the X2 was not run (production activities).
- **X2 holds 100 records on one device** over MQTT (create 31.5 s) and
  HTTP (26.5 s); the tables read 1..100 and ids 50, 51, 90, 100 (MQTT) and
  50, 90, 100 (HTTP) delivered with the right key_id or callback path.

## ◇ Captured: the app's command reorder (X1S, 2026-12-27)

`scripts/hub-bench/bench_353_command_sort_capture.py` (command sort plan,
gate C0): an app-facing proxy on the X1S while Marcel reordered commands
of device 0x05 (AV Receiver, a Marantz, 12 commands, no stored order
before) in the official app. HA entry disabled for the run, re-enabled
after.

- **The app opens the device** with `0x025C [05 FF]` (command list, family
  0x5D pages).
- **Every drag writes at once**, no Save step: one family 0x61 frame
  carrying the whole order, e.g.
  `a5 5a 20 61 01 00 01 01 00 01 05 09 01 0b 02 02 03 01 04 … 0c 0c a3 c8`
  = `01 00 01` (wrapper) `01 00 01` (body header) `05` (device) then one
  `(command_id, position)` pair per command in display order, then the
  body checksum (`sum(body[:-1]) & 0xFF`, the same for every permutation).
  Positions are 1-based; all 12 commands are listed, also on the first
  write to a device with no stored order. The hub acks `0x0103 00`.
- **No remote sync follows.** The app sent no `0x0064` / `0x0165` after
  any of the five writes.
- **Read-back** (`0x0162 [05]`) returns exactly the last write as pairs in
  position order: InputTv, SoundModeMusic, PowerOff, PowerOn, VolumeDown,
  VolumeUp, Mute, InputMediaPlayer, InputGame, InputBluray,
  SoundModeMovie, PureDirect.
- **Our writer already sends this form** (the add-time registration and
  `command_sort_rewrite` frames in bench_350 have the same wrapper, header,
  device byte and pairs), so a reorder needs no new frame builder, only a
  full desired order.
- **Repeated on the X1 (same day, Marantz, 33 commands, no stored order
  before),** where the app's copy matched the hub. Five drags, five
  family 0x61 frames of the same form (`01 00 01`, `01 00 01`, device,
  33 `(command_id, position)` pairs in display order, positions 1..33,
  body checksum), each acked `0x0103 00`, one frame for 33 commands, no
  remote sync. Final read-back = the last write (Emulated App 10, Home,
  PowerOff, ... InputHDMI2 last). So the X1 and the X1S take the same
  frame. On this run the app read the hub on connect (banner, hub name,
  devices, Matter device, activities, then the device's commands); on the
  X1S run it read no device list and showed a stale copy, while the
  bench proxy advertised as `X1S-HUB-000000` instead of the hub's own
  MAC suffix: the stale copy may come from the proxy's identity rather
  than from the app.
- **The X1 remote follows with no sync (gate C2, X1).** After the capture,
  with no remote sync from the app, the bench or HA, Marcel opened the
  Marantz on the physical X1 remote: Emulated App 10 is first. Same as
  activity and device reorders on the X1 (October), which reach its remote
  alone.
- **The X1S remote follows with no sync too.** The X1S capture had left
  device 5 (AV Receiver) ordered with InputTv first; with no remote sync
  sent to the X1S since, its physical remote lists InputTv first. Unlike
  activity reorders (which need a full sync on the X1S), a command reorder
  reaches the X1 and X1S remotes alone. X2 not checked.

## ◇ Validated: our command-order write (X1 + X1S, 2026-12-27)

`scripts/hub-bench/bench_354_command_sort_write.py` (command sort plan,
gates C1 and C3), through the production writer (`build_key_sort_steps` +
`run_create_sequence`) and reader (`fetch_device_key_sort`). HA entries
disabled per run and re-enabled after; catalogs back at baseline. X1S
17/17, X1 17/17.

- **Our frame is the app's frame.** For the app's first captured X1S
  write, `build_key_sort_steps` builds the same payload byte for byte.
  One frame holds up to 121 pairs; 122 and more split into frames of 250
  bytes.
- **Reorder and restore, existing device.** Device 5 (X1 Marantz 33, X1S
  AV Receiver 12) reversed, read back equal, original written back, read
  back equal.
- **Long tables.** A temporary Wifi device: X1 99 records (one frame), X1S
  130 records (the write spans two frames and the hub's 0x63 reply two
  pages, reassembled by our reader without a timeout). Reversed and a
  rotated order both read back exactly, positions 1..N.
- **A fresh Wifi device has no stored order** (0 entries after create; it
  shows in id order).
- **Adds and deletes keep the user's order (C3).** One production
  in-place plan on the long device, after the rotated order: `command_add`
  of the next id (its add-time registration) and `command_delete` of id
  50 with `command_sort_rewrite`. Read back: the rotated order without 50,
  renumbered 1..N, the new id last. X1S 8.9 s, X1 12.2 s.
- **X2 sandbox, same day (C4, `bench_355_x2_command_sort.py`).** Only
  `J `-named devices, both deleted after; HA entry off for the runs. A
  130-record "J Sort Long": reversed and rotated orders written in two
  frames and read back exactly; one in-place plan (add, delete id 50)
  kept the user's order with the new id last. A 12-command "J Sort"
  created with its remote sync (order-only + per-item), then reversed with
  no sync: Marcel opened it on the X2 remote and S012 was first. So all
  three remotes follow a command reorder without a remote sync.

## ◇ Validated: an existing device without a power key is healed by its next sync (X1S, 2026-12-28)

`scripts/hub-bench/bench_356_power_heal.py`, X1S, HA entry disabled for the
run and re-enabled after; 13/13, catalog and activity 101 back at baseline.
A device created without power was given power-on 1 / power-off 3 and a
favorite in activity 101 by an in-place plan run with the enable write held
back (the step as it was before the 2026-12-27 fix): idle mode stayed 4 and
an activity start and stop played no power. A fresh baseline then flagged
`power_not_enabled` (power commands at idle mode 4); a plan carrying only a
command rename also rewrote the power rows (`command_rename`,
`wifi_power_config`), the step wrote idle mode 1, and the activity played
power-on 1 at start and power-off 3 at stop.

## ◇ Validated through Home Assistant: command order and the power fixes (X1S, 2026-12-28)

`dev` (uncommitted command sort P1-P5 and the power fix + heal) deployed
to the HA instance with `scripts/deploy-ha.ps1 -SkipBuild` over 0.7.4; the
caches restored normally. Driven over HA's own WebSocket API and REST, the
calls the card makes, on the X1S; no HA entry disabled.

- **Command order (`bench_357_ha_command_sort.py`, 9/9).** AV Receiver
  (device 5, 12 commands): the structural bundle and the device-mode keymap
  agree on the stored order; an edited `key_sort` previews as one
  `command_sort_rewrite` step; `device/sync` finishes in 10 s; the keymap
  follows at once and again after a fresh read from the hub; the original
  order written back the same way.
- **Power fix and heal (`bench_358_ha_power_heal.py`, 18/18).** A sandbox
  Wifi Device "Bench Power" (3 commands, a favorite in activity 101, no
  power) created and synced in Wifi Commands; power-on 2 / power-off 3
  added and synced in place: idle mode 1, and an activity start / stop
  through `select.souterrain_hub_activity` ran power-on / power-off (HA's
  press feed). Idle mode forced to 4 through a `device/sync` of the bundle:
  start / stop ran no power. A rename-only Wifi Commands sync then healed
  it (idle mode 1) and start / stop ran power again. Device deleted after;
  the X1S's own devices untouched.
- **Bench gotcha:** `ha_bench.HaWs.call` reopens an idle connection and a
  subscription does not survive it; subscribe right before the window you
  watch (the first run lost the press feed while the HA log showed the
  presses).

## ◇ Validated: a Wifi command on a long press only, fired from the remote (X1 + X1S + X2, 2026-12-28)

`scripts/hub-bench/bench_359_long_press_only_wifi.py` (steps `listen`,
`setup`, `member`, `variants`, `cleanup`), for the Wifi Commands redesign
(issue #343, plan Q6). A throwaway Wifi Device "Bench LP Only" (brand key
`benchwifi`) in a throwaway activity of the same name, rows written with
`command_to_button`, the remote synced, and each button pressed on the
physical remote by Marcel while a listener on the bench machine logged the
callbacks. HA entries disabled per hub and re-enabled after; both hubs back
at baseline. Listener logs `out/bench359-<hub>-listener.txt`.

- **An empty short leg on the device itself is not empty on the X1S.** A
  row written with short leg (device = the Wifi Device, code 0, button id 0)
  and a bound long leg is stored by the X1S with button id **1**, and a
  short press fires command 1 (activity page and device page). The X1
  stores button id 0 as written and its short press stays silent.
- **Short leg device 0 is empty on both hubs.** A short leg of all zeros
  (device 0, code 0, button id 0) is stored as written on the X1 and the
  X1S; a short press calls nothing and a long press calls the long command
  once (activity page and device page). A short leg pointing at the
  activity itself (command 0) was silent too on the X1S. This is the form
  for a long-press-only row: `command_to_button(owner, button, 0, 0,
  long_press_device_id=..., long_press_command_id=...)` writes it today.
- **Control rows.** A row with both legs calls its short command on a short
  press and its long command once on a long press. A long press calls once,
  with no repeat.
- **HTTP repeat while a short-press-only button is held** (plain HTTP,
  integration response shape, so key repeat and not delivery retry): X1S
  first repeat after 0.50 s, then every 0.13-0.19 s (about 6.7/s; 21 calls
  in 3.1 s); X1 first repeat after 0.44 s, then every 0.18-0.24 s (about
  4.8/s; 14 calls in 2.7 s). A natural double tap arrived 0.24 s apart on
  both hubs.
- **Gaps in our code found by the bench.** The activity export
  (`build_activity_button_rows`) drops a row whose short leg is device 0
  even when its long leg is bound (the device-page export keeps it), and
  restore writes long-press-only rows with the short leg on the device
  (the form the X1S turns into command 1). Both belong to R3.
- **X2 (sandbox, same evening).** A `J Bench LP` Wifi Device (HTTP) and
  activity only, both deleted after; a structural backup before and a
  compare after (outside the `J ` entities). Same read-back as the X1S:
  the device-itself command-0 short leg is stored as button id 1 and a
  short press calls command 1; the all-zero short leg is stored as
  written. **Activity page:** the all-zero row's short press is silent and
  its long press calls once; GREEN short + long call their own commands.
  **Device page: the X2 ignores long-press legs.** Holding a key repeats its
  short command (GREEN long press called "Green Short" three times; RED's
  repeated command 1), and the all-zero row calls nothing from either
  press. So on the X2 a long press works on activity pages only.
- **X2 HTTP repeat timing** varies: first repeat after 0.357 / 0.240 /
  0.239 / 0.409 s across four holds, then every 0.22-0.38 s; double taps
  arrived 0.300 and 0.240 s apart. The X1 and X1S have a steady delay
  before the first repeat; the X2 does not, so the second call of an X2
  hold cannot be told from a double tap by timing.

## ◇ Validated through Home Assistant: the one-record-per-command Wifi model (X1 + X1S + X2, 2026-12-29)

`scripts/hub-bench/bench_360` to `bench_368` (Wifi Commands redesign R6,
issue #343), driven over Home Assistant's WebSocket and REST APIs only;
presses through `remote.send_command` and the `wifi_presses` feed, then
Marcel at the remotes with `bench_365_r6_press_listener.py`. The X2 ran
in a `J ` sandbox (activity and device deleted after, devices and
activities compared with a snapshot from before).

- **Upgrade from the 10-slot layout (X1S, X1).** A device made on the
  0.7.4 build (slot 1 favorite + a button with long press on, a second
  button, power, input, unused slots; on the X1S also a favorite set
  outside Wifi Commands on an unused slot) upgraded in place: the device
  keeps its id, the unused records and the long records with long press
  off are deleted, the record the outside favorite points at stays, and
  the long record becomes the long-press command's own record. Its old
  callback path `/<i>/long` resolves to the new command, reported with
  press type long. X1S 25.6 s, X1 119 s (17 single-record deletes).
- **New devices.** A device created on the new model writes exactly its
  records (ids = slot + 1). A button's short and long press share one
  binding row; a long-press-only row has an all-zero short leg (device
  0, command 0) on the activity page and the device page (X1, X1S); the
  X2's device page gets no long-press rows. Reorder writes the command
  order in place. A removed command's record is deleted and its button
  leg cleared; a record something outside Wifi Commands points at stays
  and is reported as kept, and its slot is not handed out again.
- **Wifi Events (X1S).** The upgrade deletes the 24 placeholders and keeps
  the events' records and references; events at ids 26 and 27 deploy and
  fire.
- **Physical presses.** Long press, long-press-only (short press silent,
  also on the device page), short press, as expected on the X1, X1S and
  X2 (MQTT). A held button over HTTP: X1S first repeat after 0.461 s,
  then every 0.14-0.19 s; X1 0.439 s, then 0.18-0.22 s; both read short,
  then hold. A double tap 0.22-0.24 s apart read short, short. Over MQTT
  a held button arrives once.
- **Finding (fixed in 2d8894e0, also in 0.7.4).** On the X1, whose Home
  Assistant store had no Wifi Events record while the hub still had the
  Wifi Events device, a new Wifi Device's first sync took that device as
  its own: the last-resort "only managed device, only stored record"
  match ignored the brand's key. It moved the device's favorites and
  power steps, carried a referenced record over and deleted it. The
  match and the startup reconcile now only adopt a device whose brand
  carries no key.
- **Going back to 0.7.4.** An upgraded device shows its configuration
  from before the upgrade and needs a sync, and its presses run no
  Action (they match no deployed record); a device made on the new model
  shows no commands. 0.7.4 rewrites a hub's device records without the
  new-model fields when it lists that hub's devices, and its next save
  writes that out.

## ◇ Validated through Home Assistant: an MQTT Wifi Device's power at activity start and stop (X2, 2026-12-29)

`scripts/hub-bench/bench_370_x2_mqtt_power.py`, 19/19, through Home
Assistant's WebSocket API and REST (activity changes through the X2's
activity select), in a `J ` sandbox. The bench runs only while the X2 is
Powered Off. Sandbox activity and device removed after; devices and
activities matched the snapshot from before; the X2 entry stayed enabled.

- **Created without power, an MQTT device has no power key.** "J Power
  Dev" (new model, MQTT; J Fav as a favorite in the sandbox activity, J On,
  J Off; no power) synced as a create in 19.8 s with records 1..3, idle
  mode 4. Starting and stopping the activity ran none of its commands.
- **Power added in place switches it on.** Power-on J On (2), power-off J
  Off (3), synced in place in 13.3 s: idle mode 1. Starting the activity
  published J On and stopping it published J Off over MQTT (HA's press
  feed, press type short). This closes the gap left in the 2026-12-27 X2
  run, which checked the idle mode only.

## ◇ Validated through Home Assistant: a Wifi Device's input set in the activity editor (X1S, 2026-12-29)

`scripts/hub-bench/bench_371_wifi_input_editor.py`, with a temporary
activity and a temporary Wifi Device (five commands, power on/off, no
input). The working copy's card ran in the test browser; the integration
was the deployed 0.7.5-test1. Both items removed after; devices and
activities matched the snapshot from before.

- **Add device, then the Input step.** The editor's sync added the Wifi
  Device to the activity, wrote the device's first input entry (command 4)
  and the activity's input step selects position 1.
- **A Wifi Commands sync around it.** A rename and an added command were
  written in place in 13 s; input list and position unchanged.
- **Deleting a listed input.** With inputs [4, 3] and the activity on
  position 2, deleting command 4 made the hub drop the entry from the
  device's input list and move the activity's step to position 1: it still
  selects command 3. This was a delete on a device that lists inputs by
  command; other hub models were not tried.

Second run the same evening, with the working copy deployed (card and
integration, no swap), stages `mixed` and `replace`:

- **Input next to a favorite and a button.** A favorite and the Blue button
  of the same Wifi Device added in that activity (13 s), then a rename with
  the activity in the deployed configuration (12 s): input list [4] and
  position 1 unchanged both times.
- **Removing the selected input.** The record, the input list and the
  activity's position stay, and the sync reports command 4 as kept with
  reason `input` for that activity. After a sync from the card it reads
  "BI HDMI 2: the input for BI Activity".
- **A full replacement.** A command renamed on the hub itself made the next
  sync build a new device (14 -> 15, 40 s): input, position, favorite,
  button and the kept record all came along, the old device is gone.

Not run: starting the activity to see the input play (the hub was in another
activity, and starting it would have switched that one off), and the X1 and
X2.

### A button shared by two devices, X1S (2026-12-29)

`scripts/hub-bench/bench_372_shared_button.py`, with a temporary activity
that has an existing device on three buttons and a temporary Wifi Device.
Rows below are (short device, short command, long device, long command); 10
is the existing device, 14 the Wifi Device. Both items removed after;
devices and activities matched the snapshot from before.

- **The defect (0.7.5-test1 deployed).** The existing device had Volume up
  (10, 1, 0, 0) and Volume down (10, 2, 10, 3). A sync with one Wifi command
  on the long press of Volume up and one on the short press of Volume down
  left (0, 0, 14, 1) and (14, 2, 0, 0): the existing device lost its short
  press on one and its long press on the other. Taking the commands off
  removed both rows.
- **The hub takes a shared row.** Written directly: (10, 1, 14, 1),
  (14, 2, 10, 3) and (10, 4, 14, 3) read back as sent.
- **A device delete clears its own presses only.** After deleting the Wifi
  Device the same rows read (10, 1, 0, 0), (0, 0, 10, 3) and (10, 4, 0, 0).

Second run on 2026-12-30 with the fix deployed, stages `sync`, `replace` and
`picker`, all as expected:

- **A first sync on shared buttons** (17 s): (10, 1, 14, 1), (14, 2, 10, 3),
  and (14, 3, 0, 0) where the command took the existing device's only press.
  Unchanged after a rename and its in-place sync (11 s).
- **Commands taken off** (15 s): (10, 1, 0, 0) and (0, 0, 10, 3) stay; the
  replaced press is gone.
- **A full replacement** (14 -> 15, 32 s): (10, 1, 15, 1) and (15, 2, 10, 3).
- **The card's button picker.** It named the existing device's long press on
  Volume down as in use, and the saved command replaced it: (15, 2, 15, 3).

Not run: presses on the physical remote, and the X1 and X2.
