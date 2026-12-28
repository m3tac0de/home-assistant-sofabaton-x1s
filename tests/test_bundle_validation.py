"""Contract tests for authoritative live-sync bundle validation."""

from __future__ import annotations

import copy

import pytest

from custom_components.sofabaton_x1s.lib.bundle_validation import (
    collect_missing_command_refs,
    collect_unknown_button_rows,
    validate_hub_bundle_for_model,
)


def valid_bundle(model: str = "X1S") -> dict:
    return {
        "kind": "hub_bundle",
        "schema_version": 5,
        "hub": {"name": "Living Room", "version": model},
        "devices": [
            {
                "device": {
                    "device_id": 1,
                    "name": "Television",
                    "device_class": "ir",
                    "idle_behavior": 3,
                },
                "commands": [
                    {"command_id": 10, "name": "Power"},
                    {"command_id": 11, "name": "Home"},
                ],
                "macros": [],
                "button_bindings": [],
                "input_record": {
                    "entries": [{"command_id": 11, "input_index": 1, "name": "Home"}],
                },
            },
        ],
        "activities": [
            {
                "device": {
                    "device_id": 101,
                    "name": "Watch TV",
                    "entity_type": "activity",
                },
                "referenced_source_device_ids": [1],
                "favorite_slots": [
                    {"button_id": 1, "device_id": 1, "command_id": 10, "name": "Power"},
                ],
                "macros": [
                    {
                        "button_id": 2,
                        "name": "Home action",
                        "steps": [
                            {
                                "device_id": 1,
                                "command_id": 11,
                                "button_code": 0x4E0B,
                                "duration": 0,
                                "delay": 0xFF,
                            },
                        ],
                    },
                    {
                        "button_id": 198,
                        "name": "POWER_ON",
                        "steps": [
                            {
                                "device_id": 1,
                                "command_id": 0xC6,
                                "button_code": 0,
                                "duration": 0,
                                "delay": 0xFF,
                            },
                            {
                                "device_id": 1,
                                "command_id": 0xC5,
                                "button_code": 0,
                                "duration": 0,
                                "delay": 0xFF,
                            },
                        ],
                    },
                    {
                        "button_id": 199,
                        "name": "POWER_OFF",
                        "steps": [
                            {
                                "device_id": 1,
                                "command_id": 0xC7,
                                "button_code": 0,
                                "duration": 0,
                                "delay": 0xFF,
                            },
                        ],
                    },
                ],
                "button_bindings": [
                    {"button_id": 0xB0, "device_id": 1, "command_id": 10},
                ],
            },
        ],
    }


@pytest.mark.parametrize("model", ["X1", "X1S", "X2"])
def test_valid_bundle_is_accepted_for_each_model(model):
    bundle = valid_bundle(model)
    assert validate_hub_bundle_for_model(bundle, hub_version=model) == model


def test_x1_rejects_unicode_and_punctuation_while_wide_models_accept_supported_names():
    x1 = valid_bundle("X1")
    x1["activities"][0]["device"]["name"] = "Cinéma +"
    with pytest.raises(ValueError, match="unsupported by X1"):
        validate_hub_bundle_for_model(x1, hub_version="X1")

    x1s = valid_bundle("X1S")
    x1s["activities"][0]["device"]["name"] = "Cinéma +"
    x1s["devices"][0]["commands"][0]["name"] = "Ok/Select"
    x1s["devices"][0]["commands"][1]["name"] = "Vol: +10%, [max]!"
    x1s["devices"][0]["device"]["name"] = "Philips Hue 2 (192.168.2.162)"
    validate_hub_bundle_for_model(x1s, hub_version="X1S")

    too_long = valid_bundle("X1S")
    too_long["devices"][0]["device"]["name"] = "A" * 31
    with pytest.raises(ValueError, match="at most 30 characters"):
        validate_hub_bundle_for_model(too_long, hub_version="X1S")

    x2 = valid_bundle("X2")
    x2["activities"][0]["device"]["name"] = "Cinéma +"
    validate_hub_bundle_for_model(x2, hub_version="X2")


def test_strict_entity_ids_scope_editor_invariants():
    bundle = valid_bundle("X1S")
    # Break the power-macro linkage on activity 101 (stale-cache shape).
    bundle["activities"][0]["macros"] = [bundle["activities"][0]["macros"][0]]

    with pytest.raises(ValueError, match="represented in the power macros"):
        validate_hub_bundle_for_model(bundle, hub_version="X1S")
    with pytest.raises(ValueError, match="represented in the power macros"):
        validate_hub_bundle_for_model(bundle, hub_version="X1S", strict_entity_ids={101})

    # Scoped to the device only: the broken bystander activity passes through,
    # while structural checks still cover the whole bundle.
    validate_hub_bundle_for_model(bundle, hub_version="X1S", strict_entity_ids={1})

    dangling = valid_bundle("X1S")
    dangling["activities"][0]["favorite_slots"][0]["device_id"] = 9
    with pytest.raises(ValueError, match="unknown device 9"):
        validate_hub_bundle_for_model(dangling, hub_version="X1S", strict_entity_ids={1})


def test_model_mismatch_is_rejected():
    with pytest.raises(ValueError, match="selected hub is X1S"):
        validate_hub_bundle_for_model(valid_bundle("X2"), hub_version="X1S")


@pytest.mark.parametrize("button_id", [0x99, 0xA5, 0x9E], ids=["A", "NUM_5", "NUM_ENTER"])
def test_x2_only_button_is_model_aware(button_id):
    bundle = valid_bundle("X1S")
    bundle["activities"][0]["button_bindings"][0]["button_id"] = button_id
    with pytest.raises(ValueError, match="unsupported on X1S"):
        validate_hub_bundle_for_model(bundle, hub_version="X1S")

    bundle["hub"]["version"] = "X2"
    validate_hub_bundle_for_model(bundle, hub_version="X2")


def test_duplicate_ids_slots_and_buttons_are_rejected():
    duplicate_device = valid_bundle()
    duplicate_device["devices"].append(copy.deepcopy(duplicate_device["devices"][0]))
    with pytest.raises(ValueError, match="duplicates device"):
        validate_hub_bundle_for_model(duplicate_device, hub_version="X1S")

    slot_collision = valid_bundle()
    slot_collision["activities"][0]["favorite_slots"][0]["button_id"] = 2
    with pytest.raises(ValueError, match="collides with macro slot"):
        validate_hub_bundle_for_model(slot_collision, hub_version="X1S")

    duplicate_button = valid_bundle()
    duplicate_button["activities"][0]["button_bindings"].append(
        copy.deepcopy(duplicate_button["activities"][0]["button_bindings"][0])
    )
    with pytest.raises(ValueError, match="duplicates button"):
        validate_hub_bundle_for_model(duplicate_button, hub_version="X1S")


def test_dangling_device_command_and_input_references_are_rejected():
    missing_device = valid_bundle()
    missing_device["activities"][0]["favorite_slots"][0]["device_id"] = 2
    with pytest.raises(ValueError, match="unknown device 2"):
        validate_hub_bundle_for_model(missing_device, hub_version="X1S")

    missing_command = valid_bundle()
    missing_command["activities"][0]["favorite_slots"][0]["command_id"] = 99
    with pytest.raises(ValueError, match="missing command 99"):
        validate_hub_bundle_for_model(missing_command, hub_version="X1S")

    missing_input = valid_bundle()
    missing_input["devices"][0]["input_record"]["entries"][0]["command_id"] = 99
    with pytest.raises(ValueError, match="missing command 99"):
        validate_hub_bundle_for_model(missing_input, hub_version="X1S")


def test_delay_rows_must_be_attached_but_zero_wait_may_be_absent_or_retained():
    absent = valid_bundle()
    validate_hub_bundle_for_model(absent, hub_version="X1S")

    retained_zero = valid_bundle()
    retained_zero["activities"][0]["macros"][0]["steps"].append(
        {"device_id": 0xFF, "command_id": 0xFF, "duration": 0xFF, "delay": 0},
    )
    validate_hub_bundle_for_model(retained_zero, hub_version="X1S")

    orphan = valid_bundle()
    orphan["activities"][0]["macros"][0]["steps"].insert(
        0, {"device_id": 0xFF, "command_id": 0xFF, "duration": 0xFF, "delay": 4},
    )
    with pytest.raises(ValueError, match="immediately follow"):
        validate_hub_bundle_for_model(orphan, hub_version="X1S")

    consecutive = valid_bundle()
    consecutive["activities"][0]["macros"][0]["steps"].extend(
        [
            {"device_id": 0xFF, "command_id": 0xFF, "duration": 0xFF, "delay": 2},
            {"device_id": 0xFF, "command_id": 0xFF, "duration": 0xFF, "delay": 3},
        ]
    )
    with pytest.raises(ValueError, match="immediately follow"):
        validate_hub_bundle_for_model(consecutive, hub_version="X1S")


# The iPad app fills a delay row's unused bytes with 0 where the Android app
# and the integration write 0xFF; only the last byte carries the wait (#319).
IPAD_DELAY_ROW = {
    "device_id": 0,
    "command_id": 0xFF,
    "button_code": 0xFFFFFFFF0000,
    "duration": 0,
    "delay": 8,
}


@pytest.mark.parametrize("model", ["X1", "X1S", "X2"])
def test_delay_rows_with_zero_filler_are_accepted(model):
    bundle = valid_bundle(model)
    bundle["activities"][0]["macros"][0]["steps"].append(dict(IPAD_DELAY_ROW))
    bundle["activities"][0]["macros"][1]["steps"].insert(1, dict(IPAD_DELAY_ROW))
    bundle["devices"][0]["macros"] = [
        {
            "button_id": 198,
            "name": "POWER_ON",
            "steps": [
                {"command_id": 10, "duration": 0, "delay": 0},
                {"device_id": 0, "command_id": 0xFF, "duration": 0, "delay": 8},
            ],
        },
    ]

    # Hub truth passing through the baseline, and the same rows in macros
    # the edit changed.
    validate_hub_bundle_for_model(bundle, hub_version=model, grandfather_baseline=bundle)
    validate_hub_bundle_for_model(bundle, hub_version=model)


def test_zero_device_byte_is_filler_only_on_delay_rows():
    command_step = valid_bundle("X2")
    command_step["activities"][0]["macros"][0]["steps"][0]["device_id"] = 0
    with pytest.raises(ValueError, match="device_id: must be between 1 and 255"):
        validate_hub_bundle_for_model(command_step, hub_version="X2")

    other_filler = valid_bundle("X2")
    other_filler["activities"][0]["macros"][0]["steps"].append(
        {**IPAD_DELAY_ROW, "device_id": 1},
    )
    with pytest.raises(ValueError, match="must use device_id 255 or 0"):
        validate_hub_bundle_for_model(other_filler, hub_version="X2")

    orphan = valid_bundle("X2")
    orphan["activities"][0]["macros"][0]["steps"].insert(0, dict(IPAD_DELAY_ROW))
    with pytest.raises(ValueError, match="immediately follow"):
        validate_hub_bundle_for_model(orphan, hub_version="X2")


def test_activity_range_linked_ids_are_grandfathered():
    # Exports from <= 0.6.4 leaked activity-range ids into
    # referenced_source_device_ids (a macro-target binding carries the
    # activity's own id — issue #263). Such entries are ignored, not
    # fatal: the field is a derived mirror and restore recomputes it.
    legacy = valid_bundle()
    legacy["activities"][0]["button_bindings"].append(
        {"button_id": 0xB6, "device_id": 101, "command_id": 2}
    )
    legacy["activities"][0]["referenced_source_device_ids"] = [1, 101]
    validate_hub_bundle_for_model(legacy, hub_version="X1S")
    # Baseline (non-strict) mode must accept it too.
    validate_hub_bundle_for_model(legacy, hub_version="X1S", strict_entity_ids=())


def test_link_mirror_and_all_three_required_power_rows_are_enforced():
    stale_mirror = valid_bundle()
    stale_mirror["activities"][0]["referenced_source_device_ids"] = []
    with pytest.raises(ValueError, match="represented in the power macros"):
        validate_hub_bundle_for_model(stale_mirror, hub_version="X1S")

    missing_input = valid_bundle()
    missing_input["activities"][0]["macros"][1]["steps"] = [
        missing_input["activities"][0]["macros"][1]["steps"][0],
    ]
    with pytest.raises(ValueError, match="exactly one power-on, input, and power-off"):
        validate_hub_bundle_for_model(missing_input, hub_version="X1S")

    duplicate_shutdown = valid_bundle()
    duplicate_shutdown["activities"][0]["macros"][2]["steps"].append(
        copy.deepcopy(duplicate_shutdown["activities"][0]["macros"][2]["steps"][0])
    )
    with pytest.raises(ValueError, match="exactly one power-on, input, and power-off"):
        validate_hub_bundle_for_model(duplicate_shutdown, hub_version="X1S")


def test_baseline_mode_allows_power_repair_but_not_dangling_references():
    baseline = valid_bundle()
    baseline["activities"][0]["macros"] = [baseline["activities"][0]["macros"][0]]
    validate_hub_bundle_for_model(
        baseline,
        hub_version="X1S",
        payload_name="baseline",
        enforce_editor_invariants=False,
    )
    with pytest.raises(ValueError, match="represented in the power macros"):
        validate_hub_bundle_for_model(baseline, hub_version="X1S")

    baseline["activities"][0]["favorite_slots"][0]["device_id"] = 9
    with pytest.raises(ValueError, match="unknown device 9"):
        validate_hub_bundle_for_model(
            baseline,
            hub_version="X1S",
            payload_name="baseline",
            enforce_editor_invariants=False,
        )


def test_hub_dangling_command_refs_are_grandfathered_only_when_tolerated():
    # Hub truth per issue #263: cloud-provisioned device pages can carry
    # bindings referencing commands the deploy never wrote, so a captured
    # device page can reference commands absent from its command list.
    stale = valid_bundle()
    stale["devices"][0]["button_bindings"] = [
        {"button_id": 0xAE, "command_id": 99, "long_press_command_id": None},
    ]

    with pytest.raises(ValueError, match="missing command 99 on device 1"):
        validate_hub_bundle_for_model(
            stale,
            hub_version="X1S",
            payload_name="baseline",
            enforce_editor_invariants=False,
        )

    assert collect_missing_command_refs(stale) == {1: {99}}

    # The captured baseline passes with its own quirks grandfathered, and the
    # edited bundle passes them through even on a strict entity.
    validate_hub_bundle_for_model(
        stale,
        hub_version="X1S",
        payload_name="baseline",
        enforce_editor_invariants=False,
        grandfather_baseline=stale,
    )
    validate_hub_bundle_for_model(stale, hub_version="X1S", grandfather_baseline=stale)

    # A dangling reference outside the grandfathered set is still rejected.
    worse = copy.deepcopy(stale)
    worse["devices"][0]["button_bindings"].append({"button_id": 0xAF, "command_id": 98})
    with pytest.raises(ValueError, match="missing command 98 on device 1"):
        validate_hub_bundle_for_model(
            worse, hub_version="X1S", grandfather_baseline=stale
        )

    # Nor may an edit copy the grandfathered pair onto a new row: only the
    # row the hub holds is tolerated (CR-L5-4).
    copied = copy.deepcopy(stale)
    copied["devices"][0]["button_bindings"].append({"button_id": 0xAF, "command_id": 99})
    with pytest.raises(ValueError, match="missing command 99 on device 1"):
        validate_hub_bundle_for_model(copied, hub_version="X1S", grandfather_baseline=stale)
    favorited = copy.deepcopy(stale)
    favorited["activities"][0]["favorite_slots"].append(
        {"button_id": 5, "device_id": 1, "command_id": 99, "name": "Ghost"}
    )
    with pytest.raises(ValueError, match="missing command 99 on device 1"):
        validate_hub_bundle_for_model(favorited, hub_version="X1S", grandfather_baseline=stale)


def test_unbound_zero_command_binding_rows_are_grandfathered_only_when_tolerated():
    # The vendor app clears a hard-button slot by writing command_id 0 into
    # the binding row instead of deleting it (observed on the FWD button of
    # cloud-provisioned device pages). Captured hub truth must not block a
    # sync, but a 0 row without baseline precedent stays invalid.
    stale = valid_bundle()
    stale["devices"][0]["button_bindings"] = [
        {"button_id": 0xBD, "command_id": 0, "long_press_command_id": None},
    ]

    with pytest.raises(ValueError, match="missing command 0 on device 1"):
        validate_hub_bundle_for_model(
            stale,
            hub_version="X1S",
            payload_name="baseline",
            enforce_editor_invariants=False,
        )

    assert collect_missing_command_refs(stale) == {1: {0}}

    validate_hub_bundle_for_model(
        stale,
        hub_version="X1S",
        payload_name="baseline",
        enforce_editor_invariants=False,
        grandfather_baseline=stale,
    )
    validate_hub_bundle_for_model(stale, hub_version="X1S", grandfather_baseline=stale)

    # The same sentinel in the long-press slot is grandfathered too.
    long_press = valid_bundle()
    long_press["devices"][0]["button_bindings"] = [
        {"button_id": 0xBD, "command_id": 10, "long_press_command_id": 0},
    ]
    validate_hub_bundle_for_model(
        long_press, hub_version="X1S", grandfather_baseline=long_press
    )

    # Without a baseline precedent the 0 sentinel is still rejected.
    with pytest.raises(ValueError, match="missing command 0 on device 1"):
        validate_hub_bundle_for_model(stale, hub_version="X1S")


def test_unknown_owner_refs_are_grandfathered_from_baseline():
    # Hub truth can reference devices or activities absent from the bundle
    # (orphaned rows after deletions, partial cloud deploys).
    stale = valid_bundle()
    stale["activities"][0]["button_bindings"].append(
        {"button_id": 0xAF, "device_id": 9, "command_id": 5}
    )
    with pytest.raises(ValueError, match="references unknown device 9"):
        validate_hub_bundle_for_model(
            stale,
            hub_version="X1S",
            payload_name="baseline",
            enforce_editor_invariants=False,
        )
    validate_hub_bundle_for_model(stale, hub_version="X1S", grandfather_baseline=stale)

    chain = valid_bundle()
    chain["activities"][0]["macros"][0]["steps"].append(
        {"device_id": 102, "command_id": 7, "duration": 0, "delay": 0xFF}
    )
    with pytest.raises(ValueError, match="references unknown activity 102"):
        validate_hub_bundle_for_model(chain, hub_version="X1S")
    validate_hub_bundle_for_model(chain, hub_version="X1S", grandfather_baseline=chain)

    power = valid_bundle()
    power["activities"][0]["macros"][1]["steps"].append(
        {"device_id": 9, "command_id": 0xC6, "button_code": 0, "duration": 0, "delay": 0xFF}
    )
    with pytest.raises(ValueError, match="power row references unknown device 9"):
        validate_hub_bundle_for_model(
            power,
            hub_version="X1S",
            payload_name="baseline",
            enforce_editor_invariants=False,
        )
    validate_hub_bundle_for_model(power, hub_version="X1S", grandfather_baseline=power)

    # A reference the baseline does not carry is still rejected.
    worse = copy.deepcopy(stale)
    worse["activities"][0]["button_bindings"].append(
        {"button_id": 0xB6, "device_id": 8, "command_id": 5}
    )
    with pytest.raises(ValueError, match="references unknown device 8"):
        validate_hub_bundle_for_model(worse, hub_version="X1S", grandfather_baseline=stale)


def test_unknown_button_rows_are_grandfathered_from_baseline():
    # The button catalog is our knowledge of the remote, not the hub's; a
    # vendor firmware update can write rows for buttons we have not mapped.
    stale = valid_bundle()
    stale["devices"][0]["button_bindings"] = [
        {"button_id": 0xF0, "command_id": 10, "long_press_command_id": None},
    ]
    with pytest.raises(ValueError, match="button 0xF0 is unsupported on X1S"):
        validate_hub_bundle_for_model(
            stale,
            hub_version="X1S",
            payload_name="baseline",
            enforce_editor_invariants=False,
        )

    assert collect_unknown_button_rows(stale) == {1: {0xF0}}
    validate_hub_bundle_for_model(
        stale,
        hub_version="X1S",
        payload_name="baseline",
        enforce_editor_invariants=False,
        grandfather_baseline=stale,
    )
    validate_hub_bundle_for_model(stale, hub_version="X1S", grandfather_baseline=stale)

    worse = copy.deepcopy(stale)
    worse["devices"][0]["button_bindings"].append({"button_id": 0xF1, "command_id": 10})
    with pytest.raises(ValueError, match="button 0xF1 is unsupported on X1S"):
        validate_hub_bundle_for_model(worse, hub_version="X1S", grandfather_baseline=stale)


def test_baseline_names_bypass_charset_rules():
    # Vendor apps write names our charset rejects (curly quotes from mobile
    # autocorrect, symbols). Unchanged hub truth passes; new names are held
    # to the rules.
    quirky = valid_bundle()
    quirky["devices"][0]["device"]["name"] = "Marcel’s TV"
    with pytest.raises(ValueError, match="unsupported character"):
        validate_hub_bundle_for_model(quirky, hub_version="X1S")
    validate_hub_bundle_for_model(quirky, hub_version="X1S", grandfather_baseline=quirky)

    renamed = copy.deepcopy(quirky)
    renamed["devices"][0]["device"]["name"] = "Séjour™"
    with pytest.raises(ValueError, match="unsupported character"):
        validate_hub_bundle_for_model(renamed, hub_version="X1S", grandfather_baseline=quirky)

    # hub.name is checked on every edited bundle, so a quirky hub name would
    # otherwise block all syncs of everything.
    hub_named = valid_bundle()
    hub_named["hub"]["name"] = "Marcel’s hub"
    with pytest.raises(ValueError, match="unsupported character"):
        validate_hub_bundle_for_model(hub_named, hub_version="X1S")
    validate_hub_bundle_for_model(
        hub_named, hub_version="X1S", grandfather_baseline=hub_named
    )


def test_out_of_range_idle_behavior_is_grandfathered_from_baseline():
    # Hubs report idle values outside the vendor-app range {1..4} (0 observed
    # on a Wifi device in the wild).
    quirky = valid_bundle()
    quirky["devices"][0]["device"]["idle_behavior"] = 0
    with pytest.raises(ValueError, match="must be one of 1, 2, 3, or 4"):
        validate_hub_bundle_for_model(quirky, hub_version="X1S")
    validate_hub_bundle_for_model(quirky, hub_version="X1S", grandfather_baseline=quirky)

    # A newly written out-of-range value is still rejected.
    changed = copy.deepcopy(quirky)
    changed["devices"][0]["device"]["idle_behavior"] = 9
    with pytest.raises(ValueError, match="must be one of 1, 2, 3, or 4"):
        validate_hub_bundle_for_model(changed, hub_version="X1S", grandfather_baseline=quirky)


def test_unchanged_macros_skip_delay_placement_invariant():
    baseline = valid_bundle()
    baseline["activities"][0]["macros"][0]["steps"].insert(
        0, {"device_id": 0xFF, "command_id": 0xFF, "duration": 0, "delay": 0}
    )
    with pytest.raises(ValueError, match="must immediately follow"):
        validate_hub_bundle_for_model(baseline, hub_version="X1S")
    validate_hub_bundle_for_model(
        baseline, hub_version="X1S", grandfather_baseline=baseline
    )

    # Touching the macro re-enables the invariant.
    edited = copy.deepcopy(baseline)
    edited["activities"][0]["macros"][0]["steps"].append(
        {"device_id": 1, "command_id": 11, "button_code": 0, "duration": 0, "delay": 0xFF}
    )
    with pytest.raises(ValueError, match="must immediately follow"):
        validate_hub_bundle_for_model(edited, hub_version="X1S", grandfather_baseline=baseline)


def test_unchanged_power_structure_skips_linkage_invariants():
    baseline = valid_bundle()
    del baseline["activities"][0]["macros"][1]["steps"][1]  # drop the input row
    with pytest.raises(ValueError, match="exactly one power-on, input, and power-off"):
        validate_hub_bundle_for_model(baseline, hub_version="X1S")
    validate_hub_bundle_for_model(
        baseline, hub_version="X1S", grandfather_baseline=baseline
    )

    # Touching a power macro re-enables the full invariant.
    edited = copy.deepcopy(baseline)
    edited["activities"][0]["macros"][1]["steps"].append(
        {"device_id": 1, "command_id": 0xC6, "button_code": 0, "duration": 0, "delay": 0xFF}
    )
    with pytest.raises(ValueError, match="exactly one power-on, input, and power-off"):
        validate_hub_bundle_for_model(edited, hub_version="X1S", grandfather_baseline=baseline)


def test_only_new_direct_refs_require_power_linkage_when_power_unchanged():
    def _with_device(bundle: dict, device_id: int, command_id: int) -> None:
        bundle["devices"].append(
            {
                "device": {
                    "device_id": device_id,
                    "name": f"Extra {device_id}",
                    "device_class": "ir",
                    "idle_behavior": 3,
                },
                "commands": [{"command_id": command_id, "name": "Mute"}],
                "macros": [],
                "button_bindings": [],
            }
        )

    baseline = valid_bundle()
    _with_device(baseline, 2, 20)
    _with_device(baseline, 3, 30)
    baseline["activities"][0]["favorite_slots"].append(
        {"button_id": 5, "device_id": 2, "command_id": 20, "name": "Mute"}
    )
    with pytest.raises(ValueError, match=r"missing power linkage: \[2\]"):
        validate_hub_bundle_for_model(baseline, hub_version="X1S")
    validate_hub_bundle_for_model(
        baseline, hub_version="X1S", grandfather_baseline=baseline
    )

    # A newly added reference to another unlinked device is still rejected.
    edited = copy.deepcopy(baseline)
    edited["activities"][0]["favorite_slots"].append(
        {"button_id": 6, "device_id": 3, "command_id": 30, "name": "Mute"}
    )
    with pytest.raises(ValueError, match=r"missing power linkage: \[3\]"):
        validate_hub_bundle_for_model(edited, hub_version="X1S", grandfather_baseline=baseline)


def _with_matter_device(bundle: dict) -> None:
    bundle["devices"].append(
        {
            "device": {"device_id": 51, "name": "Matter", "device_class": "matter", "idle_behavior": 0},
            "commands": [{"command_id": key, "name": f"Button {key}"} for key in range(1, 9)],
            "macros": [],
            "button_bindings": [],
        }
    )


@pytest.mark.parametrize("site", ["favorite", "binding"])
def test_an_edit_cannot_add_the_matter_device_to_an_activity(site):
    """As in the vendor app, the hub's own Matter device is not for
    activities: the edit is refused by name, not as missing power rows."""

    baseline = valid_bundle("X2")
    _with_matter_device(baseline)
    validate_hub_bundle_for_model(baseline, hub_version="X2", grandfather_baseline=baseline)

    edited = copy.deepcopy(baseline)
    if site == "favorite":
        edited["activities"][0]["favorite_slots"].append({"button_id": 5, "device_id": 51, "command_id": 1, "name": ""})
    else:
        edited["activities"][0]["button_bindings"] = [
            {"button_id": 0xB1, "device_id": 51, "command_id": 1, "long_press_device_id": None, "long_press_command_id": None}
        ]
    with pytest.raises(ValueError, match="Matter device can't be used in an activity"):
        validate_hub_bundle_for_model(edited, hub_version="X2", grandfather_baseline=baseline)


def test_a_matter_reference_the_hub_holds_needs_no_power_rows():
    """Hub truth: an activity that already uses a Matter button stays
    editable, and a power edit never asks for Matter power rows."""

    baseline = valid_bundle("X2")
    _with_matter_device(baseline)
    baseline["activities"][0]["favorite_slots"].append({"button_id": 5, "device_id": 51, "command_id": 1, "name": ""})
    validate_hub_bundle_for_model(baseline, hub_version="X2", grandfather_baseline=baseline)

    edited = copy.deepcopy(baseline)
    edited["activities"][0]["macros"][1]["steps"].append(
        {"device_id": 0xFF, "command_id": 0xFF, "button_code": 0, "duration": 0, "delay": 1}
    )
    validate_hub_bundle_for_model(edited, hub_version="X2", grandfather_baseline=baseline)


def test_collect_missing_command_refs_covers_all_reference_sites():
    bundle = valid_bundle()
    device = bundle["devices"][0]
    activity = bundle["activities"][0]
    device["button_bindings"] = [
        {"button_id": 0xAE, "command_id": 91, "long_press_command_id": 92},
    ]
    device["input_record"]["entries"].append({"command_id": 93, "input_index": 2})
    device["macros"] = [{"button_id": 3, "name": "Combo", "steps": [{"command_id": 94}]}]
    activity["favorite_slots"].append(
        {"button_id": 4, "device_id": 1, "command_id": 95, "name": "Gone"}
    )
    activity["button_bindings"].append(
        {"button_id": 0xAF, "device_id": 1, "command_id": 96}
    )
    activity["macros"][0]["steps"].append(
        {"device_id": 1, "command_id": 97, "duration": 0, "delay": 0xFF}
    )
    assert collect_missing_command_refs(bundle) == {1: {91, 92, 93, 94, 95, 96, 97}}
    # Power-ref sentinels on known devices, delay rows, and valid references
    # are not reported.
    assert collect_missing_command_refs(valid_bundle()) == {}


def test_collect_missing_command_refs_covers_unknown_owners_and_chain_targets():
    bundle = valid_bundle()
    activity = bundle["activities"][0]
    # Reference into a device absent from the bundle, a chain step into a
    # missing macro on another (absent) activity, and a power row on an
    # unknown device.
    activity["button_bindings"].append({"button_id": 0xAF, "device_id": 9, "command_id": 5})
    activity["macros"][0]["steps"].append(
        {"device_id": 102, "command_id": 7, "duration": 0, "delay": 0xFF}
    )
    activity["macros"][1]["steps"].append(
        {"device_id": 9, "command_id": 0xC6, "button_code": 0, "duration": 0, "delay": 0xFF}
    )
    assert collect_missing_command_refs(bundle) == {9: {5, 0xC6}, 102: {7}}


def test_invalid_hex_and_byte_overflow_are_rejected():
    bad_hex = valid_bundle()
    bad_hex["devices"][0]["commands"][0]["restore_data"] = {"data_hex": "abc"}
    with pytest.raises(ValueError, match="even number"):
        validate_hub_bundle_for_model(bad_hex, hub_version="X1S")

    overflow = valid_bundle()
    overflow["activities"][0]["macros"][0]["steps"][0]["duration"] = 256
    with pytest.raises(ValueError, match="between 0 and 255"):
        validate_hub_bundle_for_model(overflow, hub_version="X1S")



def test_an_edit_may_not_favorite_the_same_command_twice():
    baseline = valid_bundle("X1S")
    edited = copy.deepcopy(baseline)
    edited["activities"][0]["favorite_slots"].append(
        {"button_id": 3, "device_id": 1, "command_id": 10, "name": "Power"}
    )
    with pytest.raises(ValueError, match="more than once"):
        validate_hub_bundle_for_model(edited, hub_version="X1S", grandfather_baseline=baseline)

    # A duplicate the hub already holds is hub truth and passes.
    validate_hub_bundle_for_model(edited, hub_version="X1S", grandfather_baseline=edited)


def test_a_long_press_only_binding_row_is_valid_hub_truth():
    # The hub keeps a row whose short press is empty (command 0) and whose
    # long press is bound (bench 2026-09-30); an edit may keep or add one.
    bundle = valid_bundle("X1S")
    bundle["devices"][0]["button_bindings"] = [
        {"button_id": 0xB6, "command_id": 0, "long_press_command_id": 10},
    ]
    validate_hub_bundle_for_model(bundle, hub_version="X1S", grandfather_baseline=valid_bundle("X1S"))

    # An empty short press with no long press is still no binding at all.
    empty = valid_bundle("X1S")
    empty["devices"][0]["button_bindings"] = [
        {"button_id": 0xB6, "command_id": 0, "long_press_command_id": None},
    ]
    with pytest.raises(ValueError, match="missing command 0"):
        validate_hub_bundle_for_model(empty, hub_version="X1S", grandfather_baseline=valid_bundle("X1S"))


def test_the_activity_export_keeps_a_long_press_only_row_and_skips_placeholders():
    from custom_components.sofabaton_x1s.lib.backup_export import build_activity_button_rows

    rows, referenced = build_activity_button_rows(
        button_codes=[0xB7, 0xB8],
        button_details={
            0xB7: {"device_id": 5, "command_id": 0, "long_press_device_id": 5, "long_press_command_id": 2},
            0xB8: {"device_id": 5, "command_id": 0},  # a role placeholder: no binding
        },
    )
    assert [(r["button_id"], r["command_id"], r["long_press_command_id"]) for r in rows] == [(0xB7, 0, 2)]
    assert referenced == {5}


def test_an_activity_long_press_only_row_may_name_device_zero():
    # Its short leg is all zeros on the hub, device 0 included (bench_359).
    bundle = valid_bundle("X1S")
    activity = bundle["activities"][0]
    dev = bundle["devices"][0]["device"]["device_id"]
    activity["button_bindings"] = [
        {"button_id": 0xB6, "device_id": 0, "command_id": 0, "long_press_device_id": dev, "long_press_command_id": 10},
    ]
    validate_hub_bundle_for_model(bundle, hub_version="X1S", grandfather_baseline=valid_bundle("X1S"))

    # Device 0 with no long press is no binding.
    bad = valid_bundle("X1S")
    bad["activities"][0]["button_bindings"] = [{"button_id": 0xB6, "device_id": 0, "command_id": 0}]
    with pytest.raises(ValueError, match="device_id"):
        validate_hub_bundle_for_model(bad, hub_version="X1S", grandfather_baseline=valid_bundle("X1S"))


def test_the_activity_export_keeps_a_long_press_only_row_on_device_zero():
    from custom_components.sofabaton_x1s.lib.backup_export import build_activity_button_rows

    rows, referenced = build_activity_button_rows(
        button_codes=[0xB9, 0xBA],
        button_details={
            0xB9: {"device_id": 0, "command_id": 0, "long_press_device_id": 7, "long_press_command_id": 4},
            0xBA: {"device_id": 0, "command_id": 0},  # nothing bound
        },
    )
    assert [(r["button_id"], r["device_id"], r["command_id"], r["long_press_command_id"]) for r in rows] == [
        (0xB9, 0, 0, 4)
    ]
    assert referenced == {7}
