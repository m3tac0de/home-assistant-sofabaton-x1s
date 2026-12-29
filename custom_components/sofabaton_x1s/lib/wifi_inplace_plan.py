"""Pure diff → write-plan builder for in-place Wifi Command re-sync (P1/P2).

Turns a ``(baseline, desired)`` pair of :class:`ManagedWifiSnapshot` records
into an ordered list of :class:`SyncStep` writes that edit the already-deployed
managed Wifi Device *in place* — instead of the create-new → add-to-activities
→ delete-old replace path. Because the device id never changes, anything the
user attached to the managed device in the app (extra activity memberships,
favorites, hard-button bindings, macro steps) keeps working.

Also home to the two pure snapshot adapters:

* :func:`desired_snapshot_from_config` — store command-config payload →
  desired snapshot, reproducing the deploy path's slot expansion and
  favorite / binding / input / membership derivation exactly.
* :func:`baseline_snapshot_from_bundle` — live structural bundle reads →
  baseline snapshot (field shapes grounded against a real managed device:
  ``scripts/hub-bench/out/shape-dump-x1s.json``).

Design invariants (mirrors ``activity_sync.build_device_sync_plan``):

* **Pure / executor-free** — no I/O; fully unit-testable against fixture
  snapshot pairs. The wire executors live in ``proxy_activity_sync.py``.
* **Executor order** — command records first (adds, renames, deletes), then
  the device power rows and input record, then per-activity membership /
  favorite / binding diffs, then the head name+brand commit LAST (the commit
  marker: an interrupted deploy leaves the brand hash unwritten so the device
  reads out-of-step and re-offers sync).
* **Fallback, never guess** — a diff the in-place path must not attempt
  (removing an activity's last member, a device-id mismatch) returns a
  :class:`WifiInplacePlan` with ``fallback_reason`` set and no steps, so the
  caller drops back to the replace path.

Every wire primitive these steps map to is live-validated on X1 + X1S
(docs/protocol/live-hub-testing.md, "in-place wifi deploy" bench program).

Step ``kind`` values reuse the activity/device-sync vocabulary where one
exists (``command_rename``, ``command_sort_rewrite`` after the deletes,
``member_replay``, ``favorite_add/delete``, ``binding_write/delete``); five
are specific to this path:

* ``command_delete``    — ``FAMILY_FAV_DELETE [dev, command_id]`` (chunk 2)
* ``wifi_power_config`` — family-0x12 power-row rewrite (chunk 1)
* ``wifi_input_config`` — device input-record rewrite (chunk 1)
* ``membership_remove`` — POWER_ON macro rewrite dropping the device (chunk 3)
* ``wifi_head_commit``  — wifi-aware head write carrying ``wifi_power_state``
  (chunk 4; a generic ``device_rename`` would break X1S delivery)
"""

from __future__ import annotations

from copy import deepcopy
from dataclasses import dataclass, field, replace
from typing import Any, Callable, Collection, Mapping, Sequence

from .activity_sync import (
    DEVICE_INPUT_REF_COMMAND,
    DEVICE_POWER_OFF_REF_COMMAND,
    DEVICE_POWER_ON_REF_COMMAND,
    POWER_ON_MACRO_BUTTON_ID,
    _editable_macro_rows,
    _quick_access_rank,
    _quick_access_sort_key,
    POWER_OFF_MACRO_BUTTON_ID,
    SyncStep,
    build_activity_sync_plan,
    command_order_of,
)

__all__ = [
    "WifiCommandSlot",
    "WifiActivityRefs",
    "ManagedWifiSnapshot",
    "WifiInplacePlan",
    "LiveSlotClassification",
    "COMMAND_RECORD_STEP_KINDS",
    "REFERENCED_RECORD_STEP_KINDS",
    "build_wifi_inplace_plan",
    "classify_live_slots",
    "derive_device_level_bindings",
    "desired_snapshot_from_config",
    "desired_snapshot_from_wifi_model",
    "foreign_record_refs",
    "kept_presses",
    "with_live_inputs",
    "without_inputs",
    "baseline_snapshot_from_bundle",
    "clone_wifi_record_for_add",
    "retarget_long_record_refs",
    "wifi_events_retarget_steps",
]

# Deploy constants (mirror hub.py's _WIFI_COMMAND_SLOT_COUNT / long offset —
# kept local so this module stays pure and import-light).
WIFI_COMMAND_SLOT_COUNT = 10
WIFI_COMMAND_LONG_PRESS_OFFSET = 10

# Step kinds that write the device's command table: its commands are read
# back after any of them.
COMMAND_RECORD_STEP_KINDS = frozenset(
    {"command_add", "command_rename", "command_payload", "command_delete"}
)
# The ones that change or remove a record something else may name. Every
# activity naming the device holds resolved copies of those records (labels,
# codes, the rows a delete cascades into), so those activities are read back
# too. A command_add is left out: nothing references a command that is new.
REFERENCED_RECORD_STEP_KINDS = frozenset({"command_rename", "command_payload", "command_delete"})


# One press of a button: (device id, command id).
Press = tuple[int, int]
# Activity id -> button id -> (short press, long press), see kept_presses().
KeptPresses = Mapping[int, Mapping[int, tuple[Press | None, Press | None]]]


@dataclass(frozen=True)
class WifiCommandSlot:
    """One command record on the managed device, keyed by its hub command id.

    Wifi command records are positional — the callback path embeds the slot
    index, which never changes while the id is stable — so the only in-place
    record dimensions are label (→ ``command_rename``) and existence
    (→ ``command_add`` / ``command_delete``). ``payload_key`` is retained as
    an escape hatch for a future payload-bearing class; leave it constant and
    no ``command_payload`` step is ever emitted.
    """

    command_id: int
    label: str
    payload_key: str = "wifi"
    press_type: str = "short"


@dataclass(frozen=True)
class WifiActivityRefs:
    """How the managed device is referenced inside one activity.

    ``input_ordinal`` is the 1-based position into the device's input list
    selected for this activity (0 = no input) — the ``duration`` byte of the
    ``(dev, 0xC5)`` step inside the activity's POWER_ON macro. Comparing
    ordinals (not command ids) is deliberate: re-pointing the device input
    LIST while ordinals stay put needs no activity write (bench chunk 1).

    ``favorites`` maps the device's favorited command ids to their hub
    ``fav_id`` (the ``button_id`` of the favorite row; 0 when unknown — the
    desired side). ``bindings`` rows are
    ``(button_id, command_id, long_press_command_id|None)`` and name the
    device's own presses only: a press another device has on the same button
    reads as 0 / ``None`` here (see :func:`kept_presses`).

    ``member_count`` (baseline only) is the total number of member devices in
    the activity including this one; it gates the last-member fallback.
    """

    activity_id: int
    input_ordinal: int = 0
    favorites: Mapping[int, int] = field(default_factory=dict)
    bindings: tuple[tuple[int, int, int | None], ...] = ()
    member_count: int = 1


@dataclass(frozen=True)
class ManagedWifiSnapshot:
    """Normalized view of a managed Wifi Device — baseline (live read) or
    desired (store config). Both sides share this shape so the diff is
    symmetric.

    ``input_command_ids`` is the device's ordered input list (ordinal ``n``
    selects ``input_command_ids[n-1]``).

    ``device_bindings`` are the device's OWN device-page key rows —
    ``(button_id, command_id, long_press_command_id|None)`` — the bindings
    that make the device selectable as a role-group controller (volume,
    navigation, …) in activity editors. On the desired side these are
    derived from the config (:func:`derive_device_level_bindings`).

    ``target_host`` is the callback address carried by the device head
    (the X1 Roku head stores the target IP; the X1S/X2 virtual-IP head
    stores none, every record carries its own). The baseline adapter reads
    it from the ``device_backup`` block; a desired snapshot that names one
    makes the head commit write exactly that address instead of the
    routed local IP, so a rename never moves a deployed callback target
    (review 2026-09-11, point 1). ``None`` on the desired side keeps the
    executor's historical behaviour (the Home Assistant path).

    ``icon`` / ``color_id`` are the head record's icon and X2 color. On the
    desired side ``None`` keeps the baseline's (the Home Assistant path
    never names them); a value that differs is written by the head commit.

    ``power_not_enabled`` is baseline-only: the device has power commands
    but its idle mode says it has no power key (4) or was never set up (0),
    so the hub ignores those rows at activity start and stop. A device that
    got its power commands in place before that write was added sits like
    this; the diff rewrites its power rows, and the step switches its power
    on (``_sync_step_wifi_power_config``). An unknown idle mode is no flag.

    ``power_row_missing`` is baseline-only: the hub has one of the device's
    POWER_ON / POWER_OFF rows and not the other. Deploys from before #335
    wrote no row for an unset button. Without a POWER_ON row the hub skips
    the device's POWER_OFF, so the diff rewrites both rows even when the
    command ids already match.

    ``command_order`` is the device's command display order (command ids).
    The baseline reads it from the device's ``key_sort``; on the desired
    side ``None`` leaves the order to the hub (the 10-slot layout) and a
    tuple makes the order part of the diff (the one-record-per-command
    model).
    """

    device_id: int
    device_name: str
    brand: str
    power_on_command_id: int | None = None
    power_off_command_id: int | None = None
    power_row_missing: bool = False
    power_not_enabled: bool = False
    input_command_ids: tuple[int, ...] = ()
    slots: Mapping[int, WifiCommandSlot] = field(default_factory=dict)
    activities: Mapping[int, WifiActivityRefs] = field(default_factory=dict)
    device_bindings: tuple[tuple[int, int, int | None], ...] = ()
    target_host: str | None = None
    icon: int | None = None
    color_id: int | None = None
    command_order: tuple[int, ...] | None = None


@dataclass(frozen=True)
class WifiInplacePlan:
    """Result of the diff: an ordered step list, or a fallback verdict.

    ``fallback_reason`` non-empty means the in-place path declines this diff
    and the caller must use the replace path; ``steps`` is then empty. An
    empty ``steps`` with no ``fallback_reason`` is a clean no-op.
    """

    steps: tuple[SyncStep, ...] = ()
    fallback_reason: str | None = None

    @property
    def is_fallback(self) -> bool:
        return self.fallback_reason is not None


@dataclass(frozen=True)
class LiveSlotClassification:
    """How the live command records compare with the last deploy.

    ``drift``: records matching neither the deployed nor the desired label
    (a foreign edit, e.g. the Sofabaton app). ``resumed``: records already
    matching the desired label (an interrupted run of our own; the planner
    diffs against the live read, so re-running resumes it). ``missing``:
    deployed records absent on the hub. Each caller sets its own policy for
    ``missing`` (the HA path lets the planner re-add them).
    """

    drift: tuple[int, ...]
    resumed: tuple[int, ...]
    missing: tuple[int, ...]


def classify_live_slots(
    live_slots: Mapping[int, WifiCommandSlot],
    expected_labels: Mapping[int, str],
    desired_slots: Mapping[int, WifiCommandSlot],
    *,
    label_key: Callable[[str], str],
) -> LiveSlotClassification:
    """Classify every live record against the deployed expansion.

    Labels are compared through ``label_key`` (how the hub stores them: a
    "<20-char name> Long Press" label reads back cut to the slot and is not
    drift).
    """

    drift: list[int] = []
    resumed: list[int] = []
    for cid, slot in live_slots.items():
        live = label_key(slot.label)
        expected = expected_labels.get(cid)
        if expected is not None and label_key(expected) == live:
            continue
        desired = desired_slots.get(cid)
        if desired is not None and label_key(desired.label) == live:
            resumed.append(cid)
            continue
        drift.append(cid)
    missing = sorted(cid for cid in expected_labels if cid not in live_slots)
    return LiveSlotClassification(tuple(sorted(drift)), tuple(sorted(resumed)), tuple(missing))


def _fallback(reason: str) -> WifiInplacePlan:
    return WifiInplacePlan(steps=(), fallback_reason=reason)


# ── The diff ─────────────────────────────────────────────────────────────


def build_wifi_inplace_plan(
    baseline: ManagedWifiSnapshot,
    desired: ManagedWifiSnapshot,
    *,
    deployed: ManagedWifiSnapshot | None = None,
    kept: KeptPresses | None = None,
    label_key: Callable[[str], str] | None = None,
) -> WifiInplacePlan:
    """Diff ``baseline`` (current live device state) against ``desired``
    (target from the store config) and return the in-place write plan.

    ``label_key`` projects a command label onto what the hub actually
    stores (the fixed-width slot, see ``commands.hub_command_label``);
    the rename diff compares projected labels so a desired name that only
    differs from the live one past the slot boundary is not a rename.
    Rename steps still carry the full desired name. ``None`` compares
    labels verbatim.

    ``deployed`` — the expansion of the store's frozen last-deployed config —
    scopes the OWNERSHIP of per-activity references (favorites, hard-button
    bindings, activity memberships):

    * **desired wins where it speaks** — a reference the desired config names
      is written regardless of the live value (a foreign edit on that exact
      spot is deliberately overwritten: the user just issued a newer
      instruction for it);
    * **deployed history decides what we clean up** — a reference is only
      *deleted* when the deployed expansion shows we created it and the
      desired config no longer wants it;
    * **everything else is untouchable** — references made outside the
      Wifi Commands config (the Sofabaton app, the live activity editor)
      are never planned away.

    With ``deployed=None`` the diff is symmetric (baseline-minus-desired
    deletes) — the pure two-snapshot comparison for standalone library use.
    The integration always passes the deployed expansion.

    The device's own substance (command records, power rows, the input
    record, the head) is exclusively ours regardless of ``deployed``.

    ``kept`` (:func:`kept_presses`) — a button has one row on the hub for
    its short and its long press, each with a device of its own. The
    presses named here are not the config's: a row the plan writes carries
    them along, and a button the config leaves keeps them. Without it a row
    is written as if the device had the button to itself.
    """

    if baseline.device_id != desired.device_id:
        return _fallback(
            f"managed device id changed ({baseline.device_id} → {desired.device_id})"
        )
    dev = baseline.device_id
    _label_key = label_key if label_key is not None else (lambda text: text)

    command_steps: list[SyncStep] = []
    power_steps: list[SyncStep] = []
    input_steps: list[SyncStep] = []
    device_binding_steps: list[SyncStep] = []
    member_steps: list[SyncStep] = []
    favorite_steps: list[SyncStep] = []
    binding_steps: list[SyncStep] = []
    membership_remove_steps: list[SyncStep] = []
    head_steps: list[SyncStep] = []

    # ── 1. command records: adds → renames/payloads → deletes ────────────
    base_ids = set(baseline.slots)
    des_ids = set(desired.slots)

    for cid in sorted(des_ids - base_ids):
        slot = desired.slots[cid]
        command_steps.append(
            SyncStep(
                kind="command_add",
                label=f"Adding command “{slot.label}”…",
                target_device_id=dev,
                payload={"device_id": dev, "command_id": cid, "command_name": slot.label},
            )
        )

    for cid in sorted(base_ids & des_ids):
        b_slot = baseline.slots[cid]
        d_slot = desired.slots[cid]
        if b_slot.payload_key != d_slot.payload_key:
            command_steps.append(
                SyncStep(
                    kind="command_payload",
                    label=f"Updating command “{d_slot.label}”…",
                    target_device_id=dev,
                    payload={"device_id": dev, "command_id": cid, "command_name": d_slot.label},
                )
            )
        elif _label_key(b_slot.label) != _label_key(d_slot.label):
            command_steps.append(
                SyncStep(
                    kind="command_rename",
                    label=f"Renaming command to “{d_slot.label}”…",
                    target_device_id=dev,
                    payload={"device_id": dev, "command_id": cid, "name": d_slot.label},
                )
            )

    removed = sorted(base_ids - des_ids)
    for cid in removed:
        command_steps.append(
            SyncStep(
                kind="command_delete",
                label=f"Removing command “{baseline.slots[cid].label}”…",
                target_device_id=dev,
                # command_name is progress-only (the delete write ignores it):
                # it lets the control panel name the command in its own locale.
                payload={
                    "device_id": dev,
                    "command_id": cid,
                    "command_name": baseline.slots[cid].label,
                },
            )
        )
    # The one-record-per-command model owns the display order: one write of
    # the whole order after the adds and deletes, whenever records came or
    # went or the order differs (the add path's own placement of a new
    # record is not what the user ordered).
    if desired.command_order is not None and (
        bool(des_ids - base_ids)
        or bool(removed)
        or tuple(desired.command_order) != tuple(baseline.command_order or ())
    ):
        command_steps.append(
            SyncStep(
                kind="command_sort_rewrite",
                label="Updating the command order…",
                target_device_id=dev,
                payload={
                    "device_id": dev,
                    "order": list(desired.command_order),
                    "removed_command_ids": removed,
                },
            )
        )
    elif removed:
        # The hub keeps a deleted command's slot in the device's family-0x61
        # display-sort table (X2 bench 2026-09-16); like the device sync,
        # one rewrite of the table follows the deletes.
        command_steps.append(
            SyncStep(
                kind="command_sort_rewrite",
                label="Updating the command order…",
                target_device_id=dev,
                payload={"device_id": dev, "removed_command_ids": removed},
            )
        )

    # ── 2. power on/off command ids ──────────────────────────────────────
    # A lone power row (a deploy from before #335) is repaired whenever the
    # config sets a power command, even with the ids unchanged.
    desired_power = (desired.power_on_command_id, desired.power_off_command_id)
    # A device whose power was never switched on (idle mode 0/4) is healed
    # the same way: the step writes idle mode 1 before the rows.
    if (baseline.power_on_command_id, baseline.power_off_command_id) != desired_power or (
        (baseline.power_row_missing or baseline.power_not_enabled) and desired_power != (None, None)
    ):
        power_steps.append(
            SyncStep(
                kind="wifi_power_config",
                label="Updating power control…",
                target_device_id=dev,
                payload={
                    "device_id": dev,
                    "power_on_command_id": desired.power_on_command_id,
                    "power_off_command_id": desired.power_off_command_id,
                },
            )
        )

    # ── 3. device input record (the ordered input list) ──────────────────
    if tuple(baseline.input_command_ids) != tuple(desired.input_command_ids):
        input_steps.append(
            SyncStep(
                kind="wifi_input_config",
                label="Updating input configuration…",
                target_device_id=dev,
                payload={
                    "device_id": dev,
                    "input_command_ids": list(desired.input_command_ids),
                    "labels": {
                        cid: slot.label for cid, slot in sorted(desired.slots.items())
                    },
                },
            )
        )

    # ── 3b. device-page key bindings (role-group capability rows) ────────
    # Same keymap primitives as activity bindings — the binding table is
    # uniform, addressed here with the device's own id. Ownership follows
    # the same rule: desired keys are written over whatever is live, only
    # keys WE deployed are cleaned up, foreign device-page rows survive.
    _diff_bindings(
        dev,
        dev,  # keymap entity id = the device itself
        baseline.device_bindings,
        desired.device_bindings,
        device_binding_steps,
        owned_buttons=(
            {row[0] for row in deployed.device_bindings}
            if deployed is not None
            else None
        ),
    )

    # ── 4. per-activity refs ─────────────────────────────────────────────
    base_acts = baseline.activities
    des_acts = desired.activities
    # Ownership scope for deletes: with a deployed expansion, only references
    # WE created are ever cleaned up; without one (pure two-snapshot use) the
    # baseline itself is the scope (symmetric diff).
    owned_acts = deployed.activities if deployed is not None else base_acts

    def _input_cmd_for(ordinal: int) -> int | None:
        if ordinal <= 0 or ordinal > len(desired.input_command_ids):
            return None
        return desired.input_command_ids[ordinal - 1]

    def _kept(act_id: int) -> dict[int, tuple[Press | None, Press | None]]:
        # A press on a record this plan removes has nothing left to run.
        def _still_there(press: Press | None) -> Press | None:
            return None if press is not None and press[0] == dev and press[1] not in desired.slots else press

        return {
            button: (_still_there(short), _still_there(long))
            for button, (short, long) in ((kept or {}).get(act_id) or {}).items()
        }

    def _owned_refs(act_id: int) -> WifiActivityRefs:
        return owned_acts.get(act_id) or WifiActivityRefs(activity_id=act_id)

    # kept activities — diff refs in place
    for act_id in sorted(set(base_acts) & set(des_acts)):
        b = base_acts[act_id]
        d = des_acts[act_id]

        if b.input_ordinal != d.input_ordinal:
            # The activity-side (dev,0xC5) ordinal lives inside the POWER_ON
            # macro; add_device_to_activity replays the member list and
            # rewrites it (the validated primitive for exactly this).
            member_steps.append(
                SyncStep(
                    kind="member_replay",
                    label="Updating input selection…",
                    target_device_id=dev,
                    payload={
                        "activity_id": act_id,
                        "device_id": dev,
                        "input_cmd_id": _input_cmd_for(d.input_ordinal),
                    },
                )
            )

        owned = _owned_refs(act_id)
        _diff_favorites(dev, act_id, b.favorites, d.favorites, favorite_steps,
                        owned_command_ids=set(owned.favorites))
        _diff_bindings(dev, act_id, b.bindings, d.bindings, binding_steps,
                       owned_buttons={row[0] for row in owned.bindings}, kept=_kept(act_id))

    # added activities — join + set refs
    for act_id in sorted(set(des_acts) - set(base_acts)):
        d = des_acts[act_id]
        member_steps.append(
            SyncStep(
                kind="member_replay",
                label="Adding the device to an activity…",
                target_device_id=dev,
                # "join" is progress-only (the replay write ignores it): it
                # distinguishes joining an activity from the kept-activity
                # input rewrite above, which shares this step kind.
                payload={
                    "activity_id": act_id,
                    "device_id": dev,
                    "input_cmd_id": _input_cmd_for(d.input_ordinal),
                    "join": True,
                },
            )
        )
        _diff_favorites(dev, act_id, {}, d.favorites, favorite_steps,
                        owned_command_ids=set())
        _diff_bindings(dev, act_id, (), d.bindings, binding_steps,
                       owned_buttons=set(), kept=_kept(act_id))

    # removed activities — drop membership (favorites/bindings cascade
    # hub-side; bench chunk 3). Only memberships WE deployed are removed:
    # an activity the user added the device to outside the config is foreign
    # and stays untouched.
    for act_id in sorted((set(base_acts) & set(owned_acts)) - set(des_acts)):
        b = base_acts[act_id]
        if b.member_count <= 1:
            # Removing the last member empties the activity → hub GCs it.
            # The in-place path must not do that; fall back to replace.
            return _fallback(
                f"removing the device from activity {act_id} would empty it "
                "(last member); replace-path required"
            )
        # A button shared with another device is handed back before the
        # device leaves, so the hub has no shared row to clean up.
        others = {
            button: (short if short and short[0] != dev else None, long if long and long[0] != dev else None)
            for button, (short, long) in _kept(act_id).items()
        }
        _diff_bindings(dev, act_id, [row for row in b.bindings if any(others.get(row[0]) or ())], (), binding_steps,
                       owned_buttons=None, kept=others)
        membership_remove_steps.append(
            SyncStep(
                kind="membership_remove",
                label="Removing the device from an activity…",
                target_device_id=dev,
                payload={"device_id": dev, "activity_id": act_id},
            )
        )

    # ── 5. head commit (name + brand, a named icon / color) LAST — the commit marker
    # Distinct from the generic device_rename: the wifi head write must carry
    # wifi_power_state from the current head, else is_power_configured flips
    # and activity delivery breaks on X1S (bench chunk 4).
    appearance = {
        key: value
        for key, value in (("icon", desired.icon), ("color_id", desired.color_id))
        if value is not None and value != getattr(baseline, key)
    }
    if baseline.device_name != desired.device_name or baseline.brand != desired.brand or appearance:
        head_payload: dict[str, Any] = {
            "device_id": dev,
            "name": desired.device_name,
            "brand": desired.brand,
            **appearance,
        }
        # Only a desired target pins the head address; without one the
        # executor keeps writing the routed local IP (the HA path, where
        # the head IP was the routed IP at deploy and follows it since).
        if desired.target_host:
            head_payload["ip_address"] = str(desired.target_host)
        head_steps.append(
            SyncStep(
                kind="wifi_head_commit",
                label="Saving the device…",
                target_device_id=dev,
                payload=head_payload,
            )
        )

    steps = (
        *command_steps,
        *power_steps,
        *input_steps,
        *device_binding_steps,
        *member_steps,
        *favorite_steps,
        *binding_steps,
        *membership_remove_steps,
        *head_steps,
    )
    return WifiInplacePlan(steps=tuple(steps))


def _diff_favorites(
    dev: int,
    act_id: int,
    base: Mapping[int, int],
    desired: Mapping[int, int],
    out: list[SyncStep],
    *,
    owned_command_ids: set[int] | None = None,
) -> None:
    # Deletes are scoped to OUR favorites (the deployed expansion) so that
    # favorites created outside the config survive; None = symmetric diff.
    delete_scope = set(base) if owned_command_ids is None else (owned_command_ids & set(base))
    for cid in sorted(delete_scope - set(desired)):
        out.append(
            SyncStep(
                kind="favorite_delete",
                label="Removing a favorite…",
                target_device_id=dev,
                payload={
                    "activity_id": act_id,
                    "device_id": dev,
                    "command_id": cid,
                    # the hub fav_id from the baseline read; the executor
                    # re-resolves by content when it is stale.
                    "button_id": int(base[cid]),
                },
            )
        )
    for cid in sorted(set(desired) - set(base)):
        out.append(
            SyncStep(
                kind="favorite_add",
                label="Adding a favorite…",
                target_device_id=dev,
                payload={"activity_id": act_id, "device_id": dev, "command_id": cid},
            )
        )


def _diff_bindings(
    dev: int,
    act_id: int,
    base: Sequence[tuple[int, int, int | None]],
    desired: Sequence[tuple[int, int, int | None]],
    out: list[SyncStep],
    *,
    owned_buttons: set[int] | None = None,
    kept: Mapping[int, tuple[Press | None, Press | None]] | None = None,
) -> None:
    base_by_button = {row[0]: row for row in base}
    des_by_button = {row[0]: row for row in desired}

    def _row(
        rows: Mapping[int, tuple[int, int, int | None]], button: int
    ) -> tuple[Press | None, Press | None]:
        """The whole hub row: the device's own presses, and on a press it
        does not have the one that is kept."""

        _button, short_id, long_id = rows.get(button) or (button, 0, None)
        kept_short, kept_long = (kept or {}).get(button) or (None, None)
        return (
            (dev, short_id) if short_id else kept_short,
            (dev, long_id) if long_id else kept_long,
        )

    # Deletes are scoped to OUR buttons (the deployed expansion); a foreign
    # binding on an unclaimed button survives. A button the desired config
    # names is always written below — desired wins where it speaks.
    delete_scope = (
        set(base_by_button)
        if owned_buttons is None
        else (owned_buttons & set(base_by_button))
    )
    writes: list[SyncStep] = []
    for button in sorted(delete_scope | set(des_by_button)):
        want = _row(des_by_button, button)
        if want == _row(base_by_button, button):
            continue  # unchanged
        short, long = want
        if short is None and long is None:
            out.append(
                SyncStep(
                    kind="binding_delete",
                    label="Clearing a button…",
                    target_device_id=dev,
                    payload={"activity_id": act_id, "button_id": button},
                )
            )
            continue
        writes.append(
            SyncStep(
                kind="binding_write",
                label="Assigning a button…" if button in des_by_button else "Clearing a button…",
                target_device_id=dev,
                payload={
                    "activity_id": act_id,
                    "device_id": short[0] if short else dev,
                    "button_id": button,
                    "command_id": short[1] if short else 0,
                    "long_press_device_id": long[0] if long else None,
                    "long_press_command_id": long[1] if long else None,
                },
            )
        )
    out.extend(writes)


# ── Adapters ─────────────────────────────────────────────────────────────


def derive_device_level_bindings(
    commands: Sequence[Mapping[str, Any]],
    *,
    hard_button_codes: Mapping[str, int],
    slot_count: int = WIFI_COMMAND_SLOT_COUNT,
    long_press_offset: int = WIFI_COMMAND_LONG_PRESS_OFFSET,
) -> tuple[tuple[int, int, int | None], ...]:
    """Derive the device-page key bindings implied by a command config.

    A command assigned to a hard button also gets that key bound on the
    managed device's OWN page when the claim is unambiguous — i.e. the
    button is claimed by exactly one command across the device's slots.
    (Two commands may legitimately claim the same button for different
    activities; no device-level row can represent that, so ambiguous keys
    are skipped and keep working per-activity exactly as before.)

    Device-page bindings are what make the device selectable as a
    role-group controller (volume, navigation, playback, channel) in
    activity editors, and they respond to direct presses on the remote's
    device page. Returns ``(button_id, command_id, long_command_id|None)``
    rows ordered by button id.
    """

    claims: dict[int, list[tuple[int, int | None]]] = {}
    for idx, slot in enumerate(list(commands)[:slot_count]):
        if not isinstance(slot, Mapping):
            continue
        hard_button = str(slot.get("hard_button") or "").strip().lower()
        if not hard_button:
            continue
        button_code = hard_button_codes.get(hard_button)
        if not button_code:
            continue
        command_id = idx + 1
        long_id = (
            command_id + long_press_offset
            if bool(slot.get("long_press_enabled"))
            else None
        )
        claims.setdefault(int(button_code), []).append((command_id, long_id))

    return tuple(
        (button, rows[0][0], rows[0][1])
        for button, rows in sorted(claims.items())
        if len(rows) == 1
    )


def desired_snapshot_from_config(
    config: Mapping[str, Any],
    *,
    device_id: int,
    device_name: str,
    brand: str,
    hard_button_codes: Mapping[str, int],
    slot_count: int = WIFI_COMMAND_SLOT_COUNT,
    long_press_offset: int = WIFI_COMMAND_LONG_PRESS_OFFSET,
    long_records: bool = True,
) -> ManagedWifiSnapshot:
    """Store command-config payload → desired :class:`ManagedWifiSnapshot`.

    Reproduces the deploy path's derivations exactly (hub.py's slot
    expansion, referenced-activity collection, favorite / hard-button /
    input mapping):

    * short command id = slot index + 1; long id = short + offset; every
      slot expands to both records with the store name (or the
      ``Command {n}`` default) and the ``… Long Press`` suffix;
    * the device input list = slot command ids with ``input_activity_id``
      set, in slot order; an activity's ordinal = position of the FIRST
      slot that selected it (``setdefault`` semantics);
    * a slot's ``activities`` list is only honoured while the slot is a
      favorite or has a hard button (issue #258);
    * membership = activities referenced by favorites / hard buttons /
      input assignments.

    ``long_records=False`` expands each slot to its short record only: the
    Wifi Events layout, one record per event
    (docs/internal/wifi-events-single-record-plan.md).

    ``hard_button_codes`` is the HA layer's name→code map (kept an argument
    so this module stays pure).
    """

    raw_commands = config.get("commands")
    commands: list[Mapping[str, Any]] = [
        slot for slot in (raw_commands or []) if isinstance(slot, Mapping)
    ][:slot_count]

    slots: dict[int, WifiCommandSlot] = {}
    names: list[str] = []
    for idx, slot in enumerate(commands):
        name = str(slot.get("name") or f"Command {idx + 1}").strip() or f"Command {idx + 1}"
        names.append(name)
    # Deploys always write every slot (defaults included): 1..N short then
    # N+1..2N long — grounded against a live managed device.
    for idx in range(len(commands)):
        short_id = idx + 1
        slots[short_id] = WifiCommandSlot(command_id=short_id, label=names[idx])
        if not long_records:
            continue
        long_id = idx + 1 + long_press_offset
        slots[long_id] = WifiCommandSlot(
            command_id=long_id, label=f"{names[idx]} Long Press", press_type="long"
        )

    # device input list + per-activity ordinal (first-slot-wins)
    input_command_ids: list[int] = []
    activity_input_ordinal: dict[int, int] = {}
    for idx, slot in enumerate(commands):
        raw_act = str(slot.get("input_activity_id") or "").strip()
        if not raw_act:
            continue
        try:
            act_id = int(raw_act)
        except (TypeError, ValueError):
            continue
        input_command_ids.append(idx + 1)
        activity_input_ordinal.setdefault(act_id, len(input_command_ids))

    # per-activity favorites / bindings + referenced membership
    favorites: dict[int, dict[int, int]] = {}
    bindings: dict[int, list[tuple[int, int, int | None]]] = {}
    referenced: set[int] = set(activity_input_ordinal)
    for idx, slot in enumerate(commands):
        command_id = idx + 1
        is_favorite = bool(slot.get("add_as_favorite"))
        hard_button = str(slot.get("hard_button") or "").strip().lower()
        button_code = hard_button_codes.get(hard_button) if hard_button else None
        if not is_favorite and not hard_button:
            continue
        slot_acts: list[int] = []
        for act in slot.get("activities") or []:
            try:
                slot_acts.append(int(act))
            except (TypeError, ValueError):
                continue
        referenced.update(slot_acts)
        for act_id in slot_acts:
            if is_favorite:
                favorites.setdefault(act_id, {})[command_id] = 0
            if button_code:
                long_id = (
                    command_id + long_press_offset
                    if bool(slot.get("long_press_enabled"))
                    else None
                )
                bindings.setdefault(act_id, []).append((button_code, command_id, long_id))

    activities = {
        act_id: WifiActivityRefs(
            activity_id=act_id,
            input_ordinal=activity_input_ordinal.get(act_id, 0),
            favorites=favorites.get(act_id, {}),
            bindings=tuple(bindings.get(act_id, ())),
        )
        for act_id in sorted(referenced)
    }

    power_on = config.get("power_on_command_id")
    power_off = config.get("power_off_command_id")
    return ManagedWifiSnapshot(
        device_id=int(device_id),
        device_name=str(device_name),
        brand=str(brand),
        power_on_command_id=int(power_on) if power_on is not None else None,
        power_off_command_id=int(power_off) if power_off is not None else None,
        input_command_ids=tuple(input_command_ids),
        slots=slots,
        activities=activities,
        device_bindings=derive_device_level_bindings(
            commands,
            hard_button_codes=hard_button_codes,
            slot_count=slot_count,
            long_press_offset=long_press_offset,
        ),
    )


def desired_snapshot_from_wifi_model(
    model: Mapping[str, Any],
    *,
    device_id: int,
    device_name: str,
    brand: str,
    hard_button_codes: Mapping[str, int],
    device_page_long_press: bool = True,
) -> ManagedWifiSnapshot:
    """A one-record-per-command Wifi Device → desired :class:`ManagedWifiSnapshot`.

    ``model`` is the device's normalised command list (the Home Assistant
    store's ``wifi`` record): ``commands`` (each with ``slot``, ``name``,
    ``add_as_favorite``, ``activities``, ``hard_button``, ``button_leg``
    ``"short"``/``"long"``, ``input_activity_id``), ``order`` (slots in
    display order) and ``power_on_command_id`` / ``power_off_command_id``.

    * one record per command, id = slot + 1, label = name;
    * an activity button's row joins the command on its short press and the
      one on its long press; a long press without a short press is a row
      with command 0 (written with an all-zero short leg, bench_359). When
      two commands claim the same press in one activity, the first in
      display order has it;
    * favorites, the input list (slot order; an activity's ordinal is the
      first command that selected it) and membership as in the 10-slot
      layout;
    * device-page rows for a button no other command claims on the same
      press, as :func:`derive_device_level_bindings` does.
      ``device_page_long_press=False`` (the X2, whose device page ignores
      long presses, bench_359) writes no long press there and no row for a
      button that only has one;
    * ``command_order`` = the display order, so the diff writes it.
    """

    commands = sorted(
        (c for c in model.get("commands") or [] if isinstance(c, Mapping) and c.get("slot") is not None),
        key=lambda c: int(c["slot"]),
    )
    by_slot = {int(c["slot"]): c for c in commands}
    order_slots = [int(s) for s in model.get("order") or [] if int(s) in by_slot]
    order_slots += [s for s in sorted(by_slot) if s not in order_slots]
    ordered = [by_slot[s] for s in order_slots]

    def _command_id(command: Mapping[str, Any]) -> int:
        return int(command["slot"]) + 1

    def _button(command: Mapping[str, Any]) -> int | None:
        name = str(command.get("hard_button") or "").strip().lower()
        code = hard_button_codes.get(name) if name else None
        return int(code) if code else None

    def _on_long(command: Mapping[str, Any]) -> bool:
        return str(command.get("button_leg") or "short").strip().lower() == "long"

    def _activities(command: Mapping[str, Any]) -> list[int]:
        out: list[int] = []
        for act in command.get("activities") or []:
            try:
                out.append(int(act))
            except (TypeError, ValueError):
                continue
        return out

    slots = {
        _command_id(c): WifiCommandSlot(
            command_id=_command_id(c),
            label=str(c.get("name") or f"Command {_command_id(c)}").strip() or f"Command {_command_id(c)}",
            press_type="long" if _on_long(c) and _button(c) else "short",
        )
        for c in commands
    }

    input_command_ids: list[int] = []
    activity_input_ordinal: dict[int, int] = {}
    for command in commands:
        try:
            act_id = int(str(command.get("input_activity_id") or "").strip())
        except (TypeError, ValueError):
            continue
        input_command_ids.append(_command_id(command))
        activity_input_ordinal.setdefault(act_id, len(input_command_ids))

    favorites: dict[int, dict[int, int]] = {}
    legs: dict[int, dict[int, list[int | None]]] = {}
    referenced: set[int] = set(activity_input_ordinal)
    for command in ordered:
        command_id = _command_id(command)
        button = _button(command)
        is_favorite = bool(command.get("add_as_favorite"))
        if not is_favorite and not button:
            continue
        for act_id in _activities(command):
            referenced.add(act_id)
            if is_favorite:
                favorites.setdefault(act_id, {})[command_id] = 0
            if button:
                pair = legs.setdefault(act_id, {}).setdefault(button, [None, None])
                leg = 1 if _on_long(command) else 0
                if pair[leg] is None:
                    pair[leg] = command_id

    activities = {
        act_id: WifiActivityRefs(
            activity_id=act_id,
            input_ordinal=activity_input_ordinal.get(act_id, 0),
            favorites=favorites.get(act_id, {}),
            bindings=tuple(
                (button, pair[0] or 0, pair[1])
                for button, pair in sorted(legs.get(act_id, {}).items())
            ),
        )
        for act_id in sorted(referenced)
    }

    claims: dict[int, tuple[set[int], set[int]]] = {}
    for command in commands:
        button = _button(command)
        if button:
            claims.setdefault(button, (set(), set()))[1 if _on_long(command) else 0].add(_command_id(command))
    device_bindings: list[tuple[int, int, int | None]] = []
    for button, (short_ids, long_ids) in sorted(claims.items()):
        if len(short_ids) > 1 or len(long_ids) > 1:
            continue  # ambiguous: keeps working per activity only
        long_id = next(iter(long_ids), None) if device_page_long_press else None
        short_id = next(iter(short_ids), 0)
        if short_id or long_id:
            device_bindings.append((button, short_id, long_id))

    def _power(value: Any) -> int | None:
        try:
            command_id = int(value)
        except (TypeError, ValueError):
            return None
        return command_id if command_id in slots else None

    return ManagedWifiSnapshot(
        device_id=int(device_id),
        device_name=str(device_name),
        brand=str(brand),
        power_on_command_id=_power(model.get("power_on_command_id")),
        power_off_command_id=_power(model.get("power_off_command_id")),
        input_command_ids=tuple(input_command_ids),
        slots=slots,
        activities=activities,
        device_bindings=tuple(device_bindings),
        command_order=tuple(_command_id(c) for c in ordered),
    )


def baseline_snapshot_from_bundle(
    device_entry: Mapping[str, Any],
    activity_entries: Sequence[Mapping[str, Any]],
) -> ManagedWifiSnapshot:
    """Live structural reads → baseline :class:`ManagedWifiSnapshot`.

    ``device_entry`` is one ``device_backup`` block (``backup_device`` /
    a ``hub_bundle`` device entry, blob-free is fine); ``activity_entries``
    are ``activity_backup`` payloads for every activity that may reference
    the device. Field shapes grounded against a live managed wifi device.
    """

    dev_block = device_entry.get("device") or {}
    device_id = int(dev_block.get("device_id") or 0)

    slots: dict[int, WifiCommandSlot] = {}
    for row in device_entry.get("commands") or []:
        if not isinstance(row, Mapping) or row.get("command_id") is None:
            continue
        cid = int(row.get("command_id"))
        label = str(row.get("command_label") or row.get("name") or "")
        slots[cid] = WifiCommandSlot(command_id=cid, label=label)

    # device input list: input_record entries in the hub's order (an
    # activity's input step selects by position; ``input_index`` is the
    # entry's opaque ordinal byte, issue #340)
    input_command_ids: list[int] = []
    entries = (device_entry.get("input_record") or {}).get("entries") or []
    for entry in entries:
        if isinstance(entry, Mapping) and entry.get("command_id") is not None:
            input_command_ids.append(int(entry.get("command_id")))

    # power ids: the device-scope 198/199 macros' single row
    power_on: int | None = None
    power_off: int | None = None
    power_rows: set[int] = set()
    for macro in device_entry.get("macros") or []:
        if not isinstance(macro, Mapping):
            continue
        button = int(macro.get("button_id", macro.get("key_id", 0)) or 0)
        if button in (POWER_ON_MACRO_BUTTON_ID, POWER_OFF_MACRO_BUTTON_ID):
            power_rows.add(button)
        steps = [s for s in macro.get("steps") or [] if isinstance(s, Mapping)]
        first_cmd = int(steps[0].get("command_id") or 0) if steps else 0
        if button == POWER_ON_MACRO_BUTTON_ID and first_cmd:
            power_on = first_cmd
        elif button == POWER_OFF_MACRO_BUTTON_ID and first_cmd:
            power_off = first_cmd

    activities: dict[int, WifiActivityRefs] = {}
    for act in activity_entries:
        if not isinstance(act, Mapping):
            continue
        members = [int(m) for m in act.get("referenced_source_device_ids") or []]
        if device_id not in members:
            continue
        act_id = int((act.get("device") or {}).get("device_id") or 0)
        if not act_id:
            continue

        input_ordinal = 0
        for macro in act.get("macros") or []:
            if int(macro.get("button_id", macro.get("key_id", 0)) or 0) != POWER_ON_MACRO_BUTTON_ID:
                continue
            for step in macro.get("steps") or []:
                if (
                    int(step.get("device_id") or 0) == device_id
                    and int(step.get("command_id") or 0) == DEVICE_INPUT_REF_COMMAND
                ):
                    input_ordinal = int(step.get("duration") or 0)
                    # the hub lazily normalizes "no input" 0 ↔ 255
                    if input_ordinal == 0xFF:
                        input_ordinal = 0
                    break

        favorites = {
            int(slot.get("command_id") or 0): int(slot.get("button_id") or 0)
            for slot in act.get("favorite_slots") or []
            if int(slot.get("device_id") or 0) == device_id and slot.get("command_id")
        }
        bindings: list[tuple[int, int, int | None]] = []
        for row in act.get("button_bindings") or []:
            short, long = _row_presses(row)
            if device_id in (short and short[0], long and long[0]):
                bindings.append(
                    (
                        int(row.get("button_id") or 0),
                        short[1] if short and short[0] == device_id else 0,
                        long[1] if long and long[0] == device_id else None,
                    )
                )
        activities[act_id] = WifiActivityRefs(
            activity_id=act_id,
            input_ordinal=input_ordinal,
            favorites=favorites,
            bindings=tuple(bindings),
            member_count=len(members),
        )

    device_bindings = tuple(
        (
            int(row.get("button_id") or 0),
            int(row.get("command_id") or 0),
            int(row["long_press_command_id"]) if row.get("long_press_command_id") else None,
        )
        for row in device_entry.get("button_bindings") or []
        if isinstance(row, Mapping) and row.get("button_id")
    )

    return ManagedWifiSnapshot(
        device_id=device_id,
        device_name=str(dev_block.get("name") or ""),
        brand=str(dev_block.get("brand") or ""),
        power_on_command_id=power_on,
        power_off_command_id=power_off,
        power_row_missing=len(power_rows) == 1,
        power_not_enabled=(power_on is not None or power_off is not None)
        and _optional_int(dev_block.get("idle_behavior")) in (0, 4),
        input_command_ids=tuple(input_command_ids),
        slots=slots,
        activities=activities,
        device_bindings=device_bindings,
        target_host=str(dev_block.get("ip_address") or "") or None,
        icon=_optional_int(dev_block.get("icon")),
        color_id=_optional_int(dev_block.get("color_id")),
        command_order=tuple(command_order_of(device_entry)),
    )


def _optional_int(value: Any) -> int | None:
    return value if isinstance(value, int) and not isinstance(value, bool) else None


# ── Wifi Events long-record retirement ──────────────────────────────────
#
# docs/internal/wifi-events-single-record-plan.md §3.3. The Wifi Events
# device used to carry a long record per event (short id + slot_count).
# Deleting one the hub still references makes the hub cascade the
# reference away silently, so every reference to a long record is moved
# onto its event's record first.


def _retarget(row: dict[str, Any], dev_key: str, cmd_key: str, device_id: int, slot_count: int) -> bool:
    try:
        dev = int(row[dev_key])
        cmd = int(row[cmd_key])
    except (KeyError, TypeError, ValueError):
        return False
    if dev != device_id or not (slot_count < cmd <= 2 * slot_count):
        return False
    row[cmd_key] = cmd - slot_count
    return True


def retarget_long_record_refs(
    activity: Mapping[str, Any],
    *,
    device_id: int,
    slot_count: int,
) -> tuple[dict[str, Any], bool]:
    """Copy of one activity entry with every reference to a long record of
    *device_id* (``slot_count < id <= 2 * slot_count``) moved to its short
    record (``id - slot_count``). Returns ``(edited, changed)``.

    Written over every reference site (favorites, both binding legs, macro
    steps), although the card only ever bound long records as a binding's
    long leg: the Sofabaton app may have used them anywhere.
    """

    edited = deepcopy(dict(activity))
    changed = False
    for fav in edited.get("favorite_slots") or []:
        if isinstance(fav, dict):
            changed |= _retarget(fav, "device_id", "command_id", device_id, slot_count)
    for binding in edited.get("button_bindings") or []:
        if isinstance(binding, dict):
            changed |= _retarget(binding, "device_id", "command_id", device_id, slot_count)
            changed |= _retarget(
                binding, "long_press_device_id", "long_press_command_id", device_id, slot_count
            )
    for macro in edited.get("macros") or []:
        if not isinstance(macro, dict):
            continue
        for step in macro.get("steps") or []:
            if isinstance(step, dict):
                changed |= _retarget(step, "device_id", "command_id", device_id, slot_count)
    return edited, changed


def wifi_events_retarget_steps(
    activity_entries: Sequence[Mapping[str, Any]],
    *,
    device_id: int,
    slot_count: int,
) -> tuple[SyncStep, ...]:
    """The activity writes that move long-record references onto their
    events' records, for every activity in *activity_entries* (live
    ``backup_activity`` reads). Empty when nothing references a long record.

    Each activity is diffed by the activity sync planner against its own
    retargeted copy, so the writes are exactly the ones the live activity
    editor would issue. The per-activity remote sync is dropped: the caller
    resyncs the remote once at the end of its batch. Raises ``ValueError``
    when an activity cannot be planned; the caller must then write nothing.
    """

    steps: list[SyncStep] = []
    for entry in activity_entries:
        if not isinstance(entry, Mapping):
            continue
        edited, changed = retarget_long_record_refs(
            entry, device_id=device_id, slot_count=slot_count
        )
        if not changed:
            continue
        activity_id = int((entry.get("device") or {}).get("device_id") or 0)
        plan = build_activity_sync_plan(
            {"activities": [dict(entry)], "devices": []},
            {"activities": [edited], "devices": []},
            activity_id,
        )
        steps.extend(step for step in plan if step.kind != "remote_sync")
    return tuple(steps)


# ── Moving references onto a replacement device ─────────────────────────
#
# docs/internal/wifi-events-transport-plan.md §4. A transport switch (and
# any other replace of a managed Wifi Device) creates the new device and
# deletes the old one; the hub cascades every reference to the deleted
# device away. The command ids are fixed by the layout, so moving each
# reference from the old device id to the new one, before the delete,
# keeps favorites, bindings and macro steps that the slot config never
# knew about (the activity editor made them).


def _int(value: Any) -> int:
    try:
        return int(value or 0)
    except (TypeError, ValueError):
        return 0


def _ref_on(row: Mapping[str, Any], dev_key: str, device_id: int) -> bool:
    return _int(row.get(dev_key)) == int(device_id)


def _retarget_device(
    row: dict[str, Any],
    dev_key: str,
    cmd_key: str,
    *,
    old_device_id: int,
    new_device_id: int,
    fold_long_ids_at: int | None,
) -> bool:
    try:
        dev = int(row[dev_key])
        cmd = int(row[cmd_key])
    except (KeyError, TypeError, ValueError):
        return False
    if dev != old_device_id:
        return False
    row[dev_key] = new_device_id
    if fold_long_ids_at is not None and fold_long_ids_at < cmd <= 2 * fold_long_ids_at:
        # Wifi Events: a long record of the pre-single-record layout has no
        # counterpart on the new device; its event's record does.
        row[cmd_key] = cmd - fold_long_ids_at
    return True


#: The rows that make a device a member of an activity: its power-on,
#: power-off and input reference steps in the power macros. The hub
#: cascades a device's favorites and bindings away the moment it loses
#: its last power reference (activity-sync bench 2026-07-11, and bench_311
#: 2026-10-06 where that cascade ran ahead of the favorite deletes).
_MEMBERSHIP_REF_COMMANDS = frozenset(
    {DEVICE_INPUT_REF_COMMAND, DEVICE_POWER_ON_REF_COMMAND, DEVICE_POWER_OFF_REF_COMMAND}
)


def _step_key(step: Mapping[str, Any]) -> tuple[int, int]:
    return (int(step.get("device_id") or 0), int(step.get("command_id") or 0))


def retarget_device_refs(
    activity: Mapping[str, Any],
    *,
    old_device_id: int,
    new_device_id: int,
    fold_long_ids_at: int | None = None,
    membership: str = "move",
    keep_favorites: Collection[int] = (),
    keep_bindings: Collection[int] = (),
) -> tuple[dict[str, Any], bool]:
    """Copy of one activity entry with every reference to *old_device_id*
    moved onto *new_device_id* at the same command id. Returns
    ``(edited, changed)``.

    Same four reference sites as :func:`retarget_long_record_refs`
    (favorites, both binding legs, macro steps). ``fold_long_ids_at`` is
    the Wifi Events slot count: a reference to a long record of the old
    layout (``N < id <= 2N``) lands on the event's record (``id - N``).

    ``membership`` decides what happens to the old device's membership
    rows in the power macros (:data:`_MEMBERSHIP_REF_COMMANDS`):

    * ``"keep"``: they stay as they are. This is the form to WRITE while
      the old device still exists: moving its last power reference makes
      the hub drop the device from the activity, favorites and bindings
      included, before the favorite writes reach it.
    * ``"move"``: they move like every other row, and the copies that
      add_device_to_activity appended for the new device are dropped, so
      the new device takes the old one's position in the sequences. This
      is the DESIRED shape, written once the old device is gone.

    ``keep_favorites`` (command ids) and ``keep_bindings`` (button ids) are
    references left on the old device: the delete cascades them away. A
    replace leaves there what the last deploy made and the slot config no
    longer wants (:func:`replace_ref_dispositions`).
    """

    edited = deepcopy(dict(activity))
    kept_favorites = {int(c) for c in keep_favorites}
    kept_bindings = {int(b) for b in keep_bindings}
    changed = False
    old_id = int(old_device_id)
    kwargs = {
        "old_device_id": old_id,
        "new_device_id": int(new_device_id),
        "fold_long_ids_at": fold_long_ids_at,
    }
    for fav in edited.get("favorite_slots") or []:
        if isinstance(fav, dict):
            if _ref_on(fav, "device_id", old_id) and _int(fav.get("command_id")) in kept_favorites:
                continue
            changed |= _retarget_device(fav, "device_id", "command_id", **kwargs)
    for binding in edited.get("button_bindings") or []:
        if isinstance(binding, dict):
            if _int(binding.get("button_id")) in kept_bindings:
                continue
            changed |= _retarget_device(binding, "device_id", "command_id", **kwargs)
            changed |= _retarget_device(
                binding, "long_press_device_id", "long_press_command_id", **kwargs
            )
    for macro in edited.get("macros") or []:
        if not isinstance(macro, dict):
            continue
        steps = [step for step in macro.get("steps") or [] if isinstance(step, dict)]
        moved: set[int] = set()
        for step in steps:
            key = _step_key(step)
            if membership == "keep" and key[0] == old_id and key[1] in _MEMBERSHIP_REF_COMMANDS:
                continue
            if _retarget_device(step, "device_id", "command_id", **kwargs):
                moved.add(id(step))
        if not moved or membership != "move":
            continue
        moved_keys = {_step_key(step) for step in steps if id(step) in moved}
        kept: list[dict[str, Any]] = []
        for step in steps:
            key = _step_key(step)
            if id(step) not in moved and key in moved_keys and key[1] in _MEMBERSHIP_REF_COMMANDS:
                changed = True
                continue
            kept.append(step)
        macro["steps"] = kept
    return edited, changed


def _quick_access_order_step(activity_id: int, edited: Mapping[str, Any]) -> SyncStep:
    """A ``favorite_order`` step writing the WHOLE quick-access table of
    *edited* (favorites by content, macro shortcuts by key id) in its
    ``favorites_order`` rank, as the activity planner would."""

    rank = _quick_access_rank(edited)
    entries: list[tuple[int, dict[str, Any]]] = []
    for row in edited.get("favorite_slots") or []:
        if not isinstance(row, Mapping):
            continue
        entries.append((
            int(row.get("button_id") or 0),
            {"kind": "favorite", "device_id": int(row.get("device_id") or 0), "command_id": int(row.get("command_id") or 0)},
        ))
    for row in _editable_macro_rows(edited):
        bid = int(row.get("button_id") or 0)
        entries.append((bid, {"kind": "macro", "button_id": bid}))
    entries.sort(key=lambda item: _quick_access_sort_key(item[0], rank))
    return SyncStep(
        kind="favorite_order",
        label="Reordering shortcuts…",
        payload={"activity_id": activity_id, "order": [token for _bid, token in entries]},
    )


def _activity_plan_steps(entry: Mapping[str, Any], edited: Mapping[str, Any]) -> list[SyncStep]:
    activity_id = int((entry.get("device") or {}).get("device_id") or 0)
    plan = build_activity_sync_plan(
        {"activities": [dict(entry)], "devices": []},
        {"activities": [dict(edited)], "devices": []},
        activity_id,
    )
    # Membership is the caller's: the replacement joined the activity
    # before this read, and the planner derives members from references,
    # so a device it sees referenced for the first time would get a
    # redundant add_device_to_activity replay here.
    steps = [step for step in plan if step.kind not in ("remote_sync", "member_replay")]
    # A moved favorite is a delete plus an add. The X1S/X2 add used to stage
    # the identity table, so entries of other devices dropped out of the
    # order table (bench_312, X2, 2026-10-06); it now stages the table as it
    # stands, but a retarget still closes its favorite moves with the whole
    # table (the planner writes the order only when the natural order
    # differs).
    kinds = {step.kind for step in steps}
    if ("favorite_add" in kinds or "favorite_delete" in kinds) and "favorite_order" not in kinds:
        steps.append(_quick_access_order_step(activity_id, edited))
    return steps


def wifi_device_retarget_steps(
    activity_entries: Sequence[Mapping[str, Any]],
    *,
    old_device_id: int,
    new_device_id: int,
    fold_long_ids_at: int | None = None,
    membership: str = "keep",
    keep: Mapping[int, tuple[Collection[int], Collection[int]]] | None = None,
) -> tuple[SyncStep, ...]:
    """The activity writes that move every reference to *old_device_id*
    onto *new_device_id*, for every activity in *activity_entries* (live
    ``backup_activity`` reads taken AFTER the new device joined them).
    Empty when nothing references the old device.

    Each activity is diffed by the activity sync planner against its own
    retargeted copy, so the writes are exactly the ones the live activity
    editor would issue. The per-activity remote sync is dropped: the caller
    resyncs the remote once at the end of its batch. Raises ``ValueError``
    when an activity cannot be planned; the caller must then write nothing.
    The default keeps the old device's membership rows (see
    :func:`retarget_device_refs`); the sequence positions are restored by
    :func:`wifi_membership_order_steps` after the delete. ``keep`` maps an
    activity id to the ``(favorite command ids, binding button ids)`` left
    on the old device there.
    """

    steps: list[SyncStep] = []
    for entry in activity_entries:
        if not isinstance(entry, Mapping):
            continue
        kept_favorites, kept_bindings = (keep or {}).get(
            _int((entry.get("device") or {}).get("device_id")), ((), ())
        )
        edited, changed = retarget_device_refs(
            entry,
            old_device_id=old_device_id,
            new_device_id=new_device_id,
            fold_long_ids_at=fold_long_ids_at,
            membership=membership,
            keep_favorites=kept_favorites,
            keep_bindings=kept_bindings,
        )
        if not changed:
            continue
        steps.extend(_activity_plan_steps(entry, edited))
    return tuple(steps)


@dataclass(frozen=True)
class ReplaceRefDispositions:
    """What a replace does with each reference to the old device.

    ``keep`` maps an activity id to ``(favorite command ids, binding button
    ids)`` left on the old device, for its delete to cascade away.
    ``carried_favorites`` ``(activity, command id)`` and ``carried_bindings``
    ``(activity, button id)`` are moved references that already are what the
    slot config writes, so the config's own write is skipped for them (a
    favorite add would append a second copy). Every other moved reference
    is foreign to the slot config, and its write, where it has one, runs.
    """

    keep: Mapping[int, tuple[frozenset[int], frozenset[int]]]
    carried_favorites: frozenset[tuple[int, int]]
    carried_bindings: frozenset[tuple[int, int]]


def replace_ref_dispositions(
    activity_entries: Sequence[Mapping[str, Any]],
    *,
    old_device_id: int,
    owned: ManagedWifiSnapshot | None,
    desired: ManagedWifiSnapshot,
) -> ReplaceRefDispositions:
    """Sort the old device's favorites and bindings for a replace.

    *owned* is the last deploy's expansion (the deployed snapshot through
    :func:`desired_snapshot_from_config`, ``None`` when there is none) and
    *desired* the slot config's. The in-place path's ownership rule
    applies: only references the last deploy made may be planned away;
    references made in the activity editor or the Sofabaton app always move.

    * A favorite the last deploy made and the config no longer wants is
      kept (dropped with the old device). One the config wants is carried.
    * A binding that already is the config's (same command, and the long
      press the config sets, or none it owns) is carried. A binding at a
      button the config writes differently is kept: the config's write
      replaces it. A binding the last deploy made at a button the config
      no longer binds is kept. Everything else moves as it is.
    """

    old_id = int(old_device_id)
    keep: dict[int, tuple[frozenset[int], frozenset[int]]] = {}
    carried_favorites: set[tuple[int, int]] = set()
    carried_bindings: set[tuple[int, int]] = set()
    for entry in activity_entries:
        if not isinstance(entry, Mapping):
            continue
        act_id = _int((entry.get("device") or {}).get("device_id"))
        owned_refs = owned.activities.get(act_id) if owned is not None else None
        desired_refs = desired.activities.get(act_id)
        owned_favs = set(owned_refs.favorites) if owned_refs else set()
        desired_favs = set(desired_refs.favorites) if desired_refs else set()
        owned_binds = {b[0]: b for b in owned_refs.bindings} if owned_refs else {}
        desired_binds = {b[0]: b for b in desired_refs.bindings} if desired_refs else {}
        keep_favs: set[int] = set()
        keep_buttons: set[int] = set()

        for fav in entry.get("favorite_slots") or []:
            if not isinstance(fav, Mapping) or not _ref_on(fav, "device_id", old_id):
                continue
            command_id = _int(fav.get("command_id"))
            if command_id in desired_favs:
                carried_favorites.add((act_id, command_id))
            elif command_id in owned_favs:
                keep_favs.add(command_id)

        for row in entry.get("button_bindings") or []:
            if not isinstance(row, Mapping):
                continue
            short_on_old = _ref_on(row, "device_id", old_id)
            long_on_old = _ref_on(row, "long_press_device_id", old_id)
            if not (short_on_old or long_on_old):
                continue
            button_id = _int(row.get("button_id"))
            command_id = _int(row.get("command_id"))
            long_id = _int(row.get("long_press_command_id")) if _int(row.get("long_press_device_id")) else 0
            mine = owned_binds.get(button_id)
            short_owned = short_on_old and mine is not None and mine[1] == command_id
            long_owned = long_on_old and mine is not None and mine[2] is not None and mine[2] == long_id
            want = desired_binds.get(button_id)
            if want is not None:
                short_matches = short_on_old and want[1] == command_id
                if want[2] is None:
                    # No long press from the config: any it does not own may stay.
                    long_matches = not long_id or not long_owned
                else:
                    long_matches = long_on_old and long_id == want[2]
                if short_matches and long_matches:
                    carried_bindings.add((act_id, button_id))
                else:
                    keep_buttons.add(button_id)
            elif short_owned or long_owned:
                keep_buttons.add(button_id)

        if keep_favs or keep_buttons:
            keep[act_id] = (frozenset(keep_favs), frozenset(keep_buttons))
    return ReplaceRefDispositions(
        keep=keep,
        carried_favorites=frozenset(carried_favorites),
        carried_bindings=frozenset(carried_bindings),
    )


def _selected_input(snapshot: ManagedWifiSnapshot | None, act_id: int) -> int:
    """The record *act_id* selects as the device's input, or 0."""

    refs = snapshot.activities.get(act_id) if snapshot is not None else None
    ordinal = refs.input_ordinal if refs is not None else 0
    if snapshot is None or not 0 < ordinal <= len(snapshot.input_command_ids):
        return 0
    return snapshot.input_command_ids[ordinal - 1]


def without_inputs(snapshot: ManagedWifiSnapshot) -> ManagedWifiSnapshot:
    """*snapshot* without the inputs its config names, and without the
    activities only an input put it in. For a consumer that leaves a
    device's inputs to the activity editor (see :func:`with_live_inputs`)."""

    return replace(
        snapshot,
        input_command_ids=(),
        activities={
            act_id: replace(refs, input_ordinal=0)
            for act_id, refs in snapshot.activities.items()
            if refs.favorites or refs.bindings or not refs.input_ordinal
        },
    )


def with_live_inputs(
    desired: ManagedWifiSnapshot,
    live: ManagedWifiSnapshot,
    *,
    rebuild: bool = False,
) -> ManagedWifiSnapshot:
    """*desired* with the inputs *live* has on the hub.

    A Wifi Device's inputs are set in the activity editor (or the Sofabaton
    app), never by its command list: a sync keeps the device's input list,
    the input each activity selects, and the membership of an activity that
    selects one.

    In place, *live* is the device itself and the input list is kept as it
    is, so the diff writes nothing for it. With ``rebuild`` *live* is the
    device being replaced: an input whose record the new device does not
    have is left out, and each activity's position is worked out anew.
    """

    inputs = live.input_command_ids
    if rebuild:
        inputs = tuple(cid for cid in inputs if cid in desired.slots)
    activities = {act_id: replace(refs, input_ordinal=0) for act_id, refs in desired.activities.items()}
    for act_id, refs in live.activities.items():
        ordinal = refs.input_ordinal
        if rebuild:
            selected = _selected_input(live, act_id)
            ordinal = inputs.index(selected) + 1 if selected in inputs else 0
        if ordinal:
            activities[act_id] = replace(
                activities.get(act_id) or WifiActivityRefs(activity_id=act_id), input_ordinal=ordinal
            )
    return replace(desired, input_command_ids=inputs, activities=activities)


def _row_presses(row: Mapping[str, Any]) -> tuple[Press | None, Press | None]:
    """A button row's short and long press as ``(device id, command id)``.

    An empty press is ``None``: a long-press-only row has an all-zero short
    leg (bench_359). A long press without a device of its own is the short
    press's device's."""

    device_id = _int(row.get("device_id"))
    command_id = _int(row.get("command_id"))
    long_device_id = _int(row.get("long_press_device_id")) or device_id
    long_command_id = _int(row.get("long_press_command_id"))
    return (
        (device_id, command_id) if device_id and command_id else None,
        (long_device_id, long_command_id) if long_device_id and long_command_id else None,
    )


def kept_presses(
    activity_entries: Sequence[Mapping[str, Any]],
    owned_by_device: Mapping[int, ManagedWifiSnapshot | None],
    *,
    moved_to: int | None = None,
) -> dict[int, dict[int, tuple[Press | None, Press | None]]]:
    """The button presses a Wifi Commands sync has to leave as they are:
    ``{activity id: {button id: (short, long)}}``, each press
    ``(device id, command id)`` or ``None``.

    That is a press of any other device, and one of the Wifi Device's own
    that the last deploy did not make (set in the activity editor or the
    Sofabaton app). *owned_by_device* names the Wifi Device on the hub and
    what the last deploy put there, ``None`` when that is not known; a first
    deploy passes nothing. ``moved_to`` is the device that takes its place
    in a rebuild. For ``kept`` of :func:`build_wifi_inplace_plan`; a press
    the config wants itself is overwritten there.
    """

    def _keep(press: Press | None, act_id: int, button_id: int, leg: int) -> Press | None:
        if press is None or press[0] not in owned_by_device:
            return press
        owned = owned_by_device[press[0]]
        refs = owned.activities.get(act_id) if owned is not None else None
        if any(row[0] == button_id and row[leg] == press[1] for row in (refs.bindings if refs else ())):
            return None
        return (press[0] if moved_to is None else int(moved_to), press[1])

    out: dict[int, dict[int, tuple[Press | None, Press | None]]] = {}
    for entry in activity_entries:
        if not isinstance(entry, Mapping):
            continue
        act_id = _int((entry.get("device") or {}).get("device_id"))
        for row in entry.get("button_bindings") or []:
            if not isinstance(row, Mapping):
                continue
            button_id = _int(row.get("button_id"))
            short, long = _row_presses(row)
            presses = (_keep(short, act_id, button_id, 1), _keep(long, act_id, button_id, 2))
            if button_id and any(presses):
                out.setdefault(act_id, {})[button_id] = presses
    return out


def foreign_record_refs(
    activity_entries: Sequence[Mapping[str, Any]],
    device_entry: Mapping[str, Any] | None,
    *,
    device_id: int,
    owned: ManagedWifiSnapshot | None,
) -> dict[int, list[dict[str, Any]]]:
    """What outside the Wifi Commands config points at each of a device's
    records, from live reads: ``{record id: [reason, ...]}``.

    *owned* is the last deploy's expansion: a favorite, button press or
    device-page row it made is the config's own. Any other favorite or
    button press on a record, any macro step naming one (a step the user
    added to an activity's start sequence included; the power steps name no
    record), and any activity that selects one as the device's input is
    foreign. A reason is ``{"kind": "favorite" | "button" | "macro" |
    "input" | "device_page", "activity_id", ...}`` with ``button_id`` and
    ``press`` (``"short"`` / ``"long"``) for a button and ``macro_id`` for a
    macro. A record named here is kept when the config removes it (redesign
    plan D5).
    """

    dev = int(device_id)
    refs: dict[int, list[dict[str, Any]]] = {}

    def _add(command_id: int, reason: dict[str, Any]) -> None:
        if 0 < command_id < DEVICE_INPUT_REF_COMMAND:
            refs.setdefault(command_id, []).append(reason)

    def _rows(
        rows: Sequence[Any], owner: int, mine_by_button: Mapping[int, tuple[int, int, int | None]], kind: str
    ) -> None:
        for row in rows:
            if not isinstance(row, Mapping):
                continue
            button_id = _int(row.get("button_id"))
            mine = mine_by_button.get(button_id)
            short_id = _int(row.get("command_id"))
            long_id = _int(row.get("long_press_command_id"))
            short_on = kind == "device_page" or _ref_on(row, "device_id", dev)
            long_on = long_id and (kind == "device_page" or _ref_on(row, "long_press_device_id", dev))
            if short_on and short_id and not (mine is not None and mine[1] == short_id):
                _add(short_id, {"kind": kind, "activity_id": owner, "button_id": button_id, "press": "short"})
            if long_on and not (mine is not None and mine[2] == long_id):
                _add(long_id, {"kind": kind, "activity_id": owner, "button_id": button_id, "press": "long"})

    live = (
        baseline_snapshot_from_bundle(device_entry, activity_entries) if isinstance(device_entry, Mapping) else None
    )
    for entry in activity_entries:
        if not isinstance(entry, Mapping):
            continue
        act_id = _int((entry.get("device") or {}).get("device_id"))
        owned_refs = owned.activities.get(act_id) if owned is not None else None
        owned_favorites = set(owned_refs.favorites) if owned_refs else set()
        selected = _selected_input(live, act_id)
        if selected and selected != _selected_input(owned, act_id):
            _add(selected, {"kind": "input", "activity_id": act_id})
        for favorite in entry.get("favorite_slots") or []:
            if isinstance(favorite, Mapping) and _ref_on(favorite, "device_id", dev):
                command_id = _int(favorite.get("command_id"))
                if command_id not in owned_favorites:
                    _add(command_id, {"kind": "favorite", "activity_id": act_id})
        _rows(
            entry.get("button_bindings") or [],
            act_id,
            {row[0]: row for row in owned_refs.bindings} if owned_refs else {},
            "button",
        )
        for macro in entry.get("macros") or []:
            if not isinstance(macro, Mapping):
                continue
            for step in macro.get("steps") or []:
                if isinstance(step, Mapping) and _ref_on(step, "device_id", dev):
                    _add(
                        _int(step.get("command_id")),
                        {
                            "kind": "macro",
                            "activity_id": act_id,
                            "macro_id": _int(macro.get("button_id", macro.get("key_id"))),
                        },
                    )
    if isinstance(device_entry, Mapping):
        _rows(
            device_entry.get("button_bindings") or [],
            dev,
            {row[0]: row for row in owned.device_bindings} if owned is not None else {},
            "device_page",
        )
    return refs


def wifi_membership_order_steps(
    pre_entries: Sequence[Mapping[str, Any]],
    post_entries: Sequence[Mapping[str, Any]],
    *,
    old_device_id: int,
    new_device_id: int,
    fold_long_ids_at: int | None = None,
) -> tuple[SyncStep, ...]:
    """The power-macro rewrites that put the new device where the old one
    stood in each activity's power sequences, planned against the reads
    taken AFTER the old device was deleted (*post_entries*).

    *pre_entries* are the reads from before the move (old device present);
    their macros, retargeted with ``membership="move"``, are the desired
    sequences. The hub's delete already removed the old device's rows, and
    add_device_to_activity appended the new device's rows at the end; this
    diff moves them up. Activities that are not in both reads are skipped,
    and so is a macro whose live step set differs from the desired one (a
    row the hub added or dropped since the pre-read is never written back
    from a stale copy).
    """

    desired_by_act: dict[int, dict[int, list[dict[str, Any]]]] = {}
    for entry in pre_entries:
        if not isinstance(entry, Mapping):
            continue
        edited, changed = retarget_device_refs(
            entry,
            old_device_id=old_device_id,
            new_device_id=new_device_id,
            fold_long_ids_at=fold_long_ids_at,
            membership="move",
        )
        if not changed:
            continue
        act_id = int((entry.get("device") or {}).get("device_id") or 0)
        desired_by_act[act_id] = {
            int(m.get("button_id") or 0): [dict(s) for s in m.get("steps") or [] if isinstance(s, dict)]
            for m in edited.get("macros") or []
            if isinstance(m, dict)
        }
    steps: list[SyncStep] = []
    for entry in post_entries:
        if not isinstance(entry, Mapping):
            continue
        act_id = int((entry.get("device") or {}).get("device_id") or 0)
        desired = desired_by_act.get(act_id)
        if desired is None:
            continue
        edited = deepcopy(dict(entry))
        new_macros: list[Any] = []
        for macro in edited.get("macros") or []:
            want = desired.get(int(macro.get("button_id") or 0)) if isinstance(macro, dict) else None
            if want is None:
                new_macros.append(macro)
                continue
            live_keys = sorted(_step_key(s) for s in macro.get("steps") or [] if isinstance(s, dict))
            if live_keys != sorted(_step_key(s) for s in want):
                new_macros.append(macro)
                continue
            new_macros.append({**macro, "steps": want})
        edited["macros"] = new_macros
        steps.extend(_activity_plan_steps(entry, edited))
    return tuple(steps)


# ── Re-adding a missing command record ──────────────────────────────────
#
# A full-table deploy only adds a record the hub no longer has: one a
# device-editor sync or a Wifi Event delete removed. The generic
# ``command_add`` step writes record bytes from ``restore_data``; a
# managed Wifi record is a sibling's record with its own callback, so the
# bytes are a sibling's decoded block with the callback path swapped.


def clone_wifi_record_for_add(
    template: Mapping[str, Any],
    *,
    template_tail: str,
    new_tail: str,
    command_id: int,
) -> dict[str, Any] | None:
    """A ``command_add`` ``restore_data`` cloned from a sibling record.

    *template* is the sibling's decoded block (``decoded`` of a blob
    fetch). Path-bearing classes (``wifi_ip``, ``wifi_roku``) must end in
    *template_tail*, the sibling's own launch path, which is replaced by
    *new_tail*. A ``wifi_mqtt`` body is inert (the hub publishes its own
    ids), so only its nominal command id follows. Returns ``None`` when the
    template does not have the expected shape: the caller then writes
    nothing rather than a record with someone else's callback.
    """

    decoded = deepcopy(dict(template))
    fields = decoded.get("fields")
    if not isinstance(fields, dict):
        return None
    if "path" in fields:
        path = str(fields.get("path") or "")
        if not template_tail or not path.endswith(template_tail):
            return None
        fields["path"] = path[: len(path) - len(template_tail)] + new_tail
    elif "command_id" in fields:
        fields["command_id"] = int(command_id) & 0xFF
    else:
        return None
    decoded["edited"] = True
    return {"decoded": decoded}
