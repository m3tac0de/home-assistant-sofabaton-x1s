from __future__ import annotations

from custom_components.sofabaton_x1s.lib.protocol_const import BUTTONNAME_BY_CODE, ButtonName
from custom_components.sofabaton_x1s.lib.state_helpers import ActivityCache, BurstScheduler
from custom_components.sofabaton_x1s.lib.x1_proxy import X1Proxy


def test_burst_scheduler_drains_queue_and_notifies() -> None:
    sent: list[tuple[int, bytes]] = []
    notifications: list[str] = []

    scheduler = BurstScheduler(idle_s=0, response_grace=0)
    scheduler.on_burst_end("foo", lambda key: notifications.append(key))

    scheduler.queue_or_send(
        opcode=1,
        payload=b"a",
        expects_burst=True,
        burst_kind="foo",
        can_issue=lambda: True,
        sender=lambda op, payload: sent.append((op, payload)),
        now=0.0,
    )
    scheduler.queue_or_send(
        opcode=2,
        payload=b"b",
        expects_burst=False,
        burst_kind=None,
        can_issue=lambda: True,
        sender=lambda op, payload: sent.append((op, payload)),
        now=0.0,
    )

    scheduler.tick(1.0, can_issue=lambda: True, sender=lambda op, payload: sent.append((op, payload)))

    assert sent == [(1, b"a"), (2, b"b")]
    assert notifications == ["foo"]


def test_burst_scheduler_tick_never_drains_exchange_pseudo_burst() -> None:
    """An ``exchange:`` pseudo-burst is exempt from the idle tick.

    Only ``X1Proxy.exchange()``'s ``finally`` block may finish a
    pseudo-burst; if the tick force-drained it, queued reads would fire
    into the middle of a blocking request/response exchange and be
    silently dropped by the hub.
    """

    sent: list[tuple[int, bytes]] = []
    scheduler = BurstScheduler(idle_s=0, response_grace=0)
    scheduler.start("exchange:test", now=0.0)
    scheduler.queue_or_send(
        opcode=2,
        payload=b"b",
        expects_burst=False,
        burst_kind=None,
        can_issue=lambda: True,
        sender=lambda op, payload: sent.append((op, payload)),
        now=0.0,
    )

    # Far beyond any idle window: the pseudo-burst must survive.
    scheduler.tick(1e9, can_issue=lambda: True, sender=lambda op, payload: sent.append((op, payload)))

    assert scheduler.active is True
    assert scheduler.kind == "exchange:test"
    assert sent == []

    # finish() (what exchange()'s finally does) still drains normally.
    assert scheduler.finish(
        "exchange:test",
        can_issue=lambda: True,
        sender=lambda op, payload: sent.append((op, payload)),
        now=1e9,
    )
    assert sent == [(2, b"b")]
    assert scheduler.active is False


def test_burst_scheduler_can_finish_matching_burst_early() -> None:
    sent: list[tuple[int, bytes]] = []
    notifications: list[str] = []

    scheduler = BurstScheduler(idle_s=10, response_grace=10)
    scheduler.on_burst_end("foo", lambda key: notifications.append(key))

    scheduler.queue_or_send(
        opcode=1,
        payload=b"a",
        expects_burst=True,
        burst_kind="foo",
        can_issue=lambda: True,
        sender=lambda op, payload: sent.append((op, payload)),
        now=0.0,
    )
    scheduler.queue_or_send(
        opcode=2,
        payload=b"b",
        expects_burst=False,
        burst_kind=None,
        can_issue=lambda: True,
        sender=lambda op, payload: sent.append((op, payload)),
        now=0.0,
    )

    finished = scheduler.finish(
        "foo",
        can_issue=lambda: True,
        sender=lambda op, payload: sent.append((op, payload)),
        now=0.1,
    )

    assert finished is True
    assert sent == [(1, b"a"), (2, b"b")]
    assert notifications == ["foo"]


def test_state_listeners_receive_notifications() -> None:
    proxy = X1Proxy("1.1.1.1", proxy_udp_port=0, proxy_enabled=False, diag_dump=False, diag_parse=False)

    hub_states: list[bool] = []
    client_states: list[bool] = []

    proxy.on_hub_state_change(hub_states.append)
    proxy.on_client_state_change(client_states.append)

    proxy._notify_hub_state(True)
    proxy._notify_client_state(True)

    assert hub_states == [False, True]
    assert client_states == [False, True]


def test_replace_keymap_rows_tracks_favorites_and_commands() -> None:
    cache = ActivityCache()
    act = 0x66
    favorite_button_id = 0x01
    normal_button_id = ButtonName.OK

    rec_fav = bytes(
        [
            act,
            favorite_button_id,
            0x03,
            0x00,
            0x00,
            0x00,
            0x00,
            0x00,
            0x38,
            0x03,
            0x00,
            0x00,
        ]
        + [0x00] * 6
    )
    rec_normal = bytes(
        [
            act,
            normal_button_id,
            0x04,
            0x00,
            0x00,
            0x00,
            0x00,
            0x00,
            0x4C,
            0x07,
            0x00,
            0x00,
        ]
        + [0x00] * 6
    )

    cache.replace_keymap_rows(act, rec_fav + rec_normal)

    refs = cache.get_activity_command_refs(act)
    assert (0x03, 0x03) in refs
    assert (0x04, 0x07) not in refs

    favorite_slots = cache.get_activity_favorite_slots(act)
    assert any(
        slot["button_id"] == favorite_button_id
        and slot["device_id"] == 0x03
        and slot["command_id"] == 0x03
        for slot in favorite_slots
    )


def test_replace_keymap_rows_stops_at_standard_buttons() -> None:
    cache = ActivityCache()
    act = 0x66

    payload = bytes.fromhex(
        "66 01 03 00 00 00 00 00 38 03 00 00 00 00 00 00 00 00"
        " 66 02 03 00 00 00 00 00 4c 07 00 00 00 00 00 00 00 00"
        " 66 ae 01 00 00 00 00 00 2e 16 00 00 00 00 00 00 00 00"
    )

    cache.replace_keymap_rows(act, payload)

    favorites = cache.get_activity_favorite_slots(act)
    assert len(favorites) == 2
    assert {slot["button_id"] for slot in favorites} == {0x01, 0x02}

    assert cache.get_activity_command_refs(act) == {(0x03, 0x03), (0x03, 0x07)}

    assert cache.buttons.get(act, set()) == {0xAE}


def test_activity_favorite_labels_with_slots() -> None:
    cache = ActivityCache()
    act = 0x21

    cache.activity_favorite_slots[act] = [
        {"button_id": 0xFE, "device_id": 0x10, "command_id": 0x05},
        {"button_id": 0xFD, "device_id": 0x11, "command_id": 0x06},
    ]

    cache.record_favorite_label(act, 0x10, 0x05, "Fav One")
    cache.record_favorite_label(act, 0x11, 0x06, "Fav Two")

    favorites = cache.get_activity_favorite_labels(act)

    assert favorites == [
        {"name": "Fav One", "device_id": 0x10, "command_id": 0x05},
        {"name": "Fav Two", "device_id": 0x11, "command_id": 0x06},
    ]


def test_activity_macros_are_replaced_and_deduped() -> None:
    cache = ActivityCache()
    act = 0x12

    cache.replace_activity_macros(act, [{"command_id": 1, "label": "Macro One"}])
    cache.append_activity_macro(act, 1, "Updated Macro One")
    cache.append_activity_macro(act, 2, "Macro Two")

    macros = cache.get_activity_macros(act)

    assert {entry["command_id"] for entry in macros} == {1, 2}
    assert any(entry["command_id"] == 1 and entry["label"] == "Updated Macro One" for entry in macros)


def test_buttonname_lookup_excludes_python_metadata_attrs() -> None:
    assert 0x0B not in BUTTONNAME_BY_CODE


def test_replace_keymap_rows_does_not_treat_slot_0x0b_as_standard_button() -> None:
    cache = ActivityCache()
    act = 0x67

    payload = bytes.fromhex(
        "67 01 0b 00 00 00 00 4e 21 01 00 00 00 00 00 00 00 67"
        " 67 0b 01 00 00 00 00 01 88 17 00 00 00 00 00 00 00 00"
        " 67 0f 01 00 00 00 00 2e 78 0f 00 00 00 00 00 00 00 00"
        " 67 ae 01 00 00 00 00 00 2e 16 00 00 00 00 00 00 00 00"
    )

    cache.replace_keymap_rows(act, payload)

    assert {slot["button_id"] for slot in cache.get_activity_favorite_slots(act)} == {0x01, 0x0B, 0x0F}
    assert cache.get_activity_command_refs(act) == {(0x0B, 0x01), (0x01, 0x17), (0x01, 0x0F)}
    assert cache.buttons.get(act, set()) == {ButtonName.UP}


def test_replace_keymap_rows_does_not_infer_ch_up_mapping_target() -> None:
    cache = ActivityCache()
    act = 0x67

    payload = bytes.fromhex(
        "67 01 0b 00 00 00 00 4e 21 01 00 00 00 00 00 00 00 00"
        " 67 ae 01 00 00 00 00 00 2e 16 00 00 00 00 00 00 00 00"
        " 67 b7 0b 00 00 00 00 4e 26 06 00 00 00 00 00 00 00 00"
    )

    cache.replace_keymap_rows(act, payload)

    assert cache.get_activity_command_refs(act) == {(0x0B, 0x01)}
    assert cache.buttons.get(act, set()) == {ButtonName.UP, ButtonName.CH_UP}
    assert cache.get_activity_favorite_slots(act) == [{"button_id": 0x01, "device_id": 0x0B, "command_id": 0x01, "source": "keymap"}]





def test_keymap_favorite_overrides_legacy_activity_map_duplicate_pair() -> None:
    cache = ActivityCache()
    act = 0x67

    # A legacy activity-map slot, as older persisted caches still hold.
    cache.activity_favorite_slots[act] = [
        {"button_id": 0x99, "device_id": 0x0B, "command_id": 0x06, "source": "activity_map"}
    ]
    cache.replace_keymap_rows(
        act,
        bytes.fromhex(
            "67 01 0b 00 00 00 00 4e 26 06 00 00 00 00 00 00 00 00"
        ),
    )

    slots = [
        slot
        for slot in cache.get_activity_favorite_slots(act)
        if slot["device_id"] == 0x0B and slot["command_id"] == 0x06
    ]

    assert len(slots) == 1
    assert slots[0]["button_id"] == 0x01
    assert slots[0]["source"] == "keymap"


def test_replace_keymap_rows_ignores_home_and_vol_up_as_favorites() -> None:
    cache = ActivityCache()
    act = 0x67

    payload = bytes.fromhex(
        "67 b4 01 00 00 00 00 07 c7 10 00 00 00 00 00 00 00 00"
        " 67 b6 03 00 00 00 00 2e 77 79 00 00 00 00 00 00 00 00"
        " 67 b7 0b 00 00 00 00 4e 26 06 00 00 00 00 00 00 00 00"
    )

    cache.replace_keymap_rows(act, payload)

    assert cache.get_activity_command_refs(act) == set()
    assert cache.buttons.get(act, set()) == {ButtonName.HOME, ButtonName.VOL_UP, ButtonName.CH_UP}
    assert cache.get_activity_favorite_slots(act) == []


def test_replace_keymap_rows_keeps_alternate_button_presence_without_keybindings() -> None:
    cache = ActivityCache()
    act = 0x66

    payload = bytes.fromhex(
        "66 b0 02 00 00 00 00 00 33 80 00 00 00 00 00 00 00 00"
        " 66 b3 02 00 00 00 00 00 33 80 00 00 00 00 00 00 00 00"
        " 66 b6 01 00 00 00 00 42 2d 14 00 00 00 00 00 00 00 00"
        " 66 b9 02 00 00 00 00 00 33 80 00 00 00 00 00 00 00 00"
    )

    cache.replace_keymap_rows(act, payload)

    assert cache.buttons.get(act, set()) == {
        ButtonName.OK,
        ButtonName.BACK,
        ButtonName.VOL_UP,
        ButtonName.VOL_DOWN,
    }





def test_replace_keymap_rows_extracts_long_press_details() -> None:
    cache = ActivityCache()
    act = 0x65

    record = bytes(
        [
            act,
            ButtonName.OK,
            0x05,
            0x00, 0x00, 0x00, 0x00,
            0x4E, 0x21,
            0x01,
            0x05,
            0x00, 0x00, 0x00, 0x00,
            0x4E, 0x22,
            0x02,
        ]
    )

    cache.replace_keymap_rows(act, record)

    assert ButtonName.OK in cache.buttons[act]
    details = cache.button_details[act][ButtonName.OK]
    assert details["device_id"] == 0x05
    assert details["command_id"] == 0x01
    assert details["long_press_device_id"] == 0x05
    assert details["long_press_command_id"] == 0x02


def test_replace_keymap_rows_no_long_press_omits_long_press_details() -> None:
    cache = ActivityCache()
    act = 0x65

    record = bytes(
        [
            act,
            ButtonName.BLUE,
            0x04,
            0x00, 0x00, 0x00, 0x00,
            0x4E, 0x21,
            0x01,
            0x00,
            0x00, 0x00, 0x00, 0x00,
            0x00, 0x00,
            0x00,
        ]
    )

    cache.replace_keymap_rows(act, record)

    assert ButtonName.BLUE in cache.buttons[act]
    details = cache.button_details[act][ButtonName.BLUE]
    assert details["device_id"] == 0x04
    assert details["command_id"] == 0x01
    assert "long_press_device_id" not in details
    assert "long_press_command_id" not in details


# (button code, command id) pairs of a real X2 device keymap with the
# on-screen numeric keypad fully bound (Denon AVC, 33 rows, captured
# 2026-09-23). 0xAB / 0xC2 / 0xC3 are the device power rows the X2 also
# returns; they are not modelled.
_X2_DENON_KEYMAP = [
    (0x9A, 0x26), (0x9C, 0x58), (0x9D, 0x27),
    (0x9E, 0x76), (0x9F, 0x04), (0xA0, 0x77),
    (0xA1, 0x0D), (0xA2, 0x0C), (0xA3, 0x0B), (0xA4, 0x0A), (0xA5, 0x09),
    (0xA6, 0x08), (0xA7, 0x07), (0xA8, 0x06), (0xA9, 0x05),
    (0xAB, 0x01),
    (0xAE, 0x75), (0xAF, 0x73), (0xB0, 0x76), (0xB1, 0x74), (0xB2, 0x72),
    (0xB3, 0x6C), (0xB4, 0x6F), (0xB5, 0x70), (0xB6, 0x7A), (0xB7, 0x6E),
    (0xB8, 0x71), (0xB9, 0x79), (0xBA, 0x6D), (0xBB, 0x78), (0xBC, 0x77),
    (0xC2, 0x03), (0xC3, 0x02),
]


def _x2_device_rows(dev: int, pairs: list[tuple[int, int]]) -> bytes:
    return b"".join(
        bytes([dev, code, dev, 0, 0, 0, 0, 0, 0, cmd]) + bytes(8)
        for code, cmd in pairs
    )


def test_replace_keymap_rows_keeps_x2_numpad_rows_and_reports_dropped() -> None:
    cache = ActivityCache()
    dev = 0x09

    dropped = cache.replace_keymap_rows(dev, _x2_device_rows(dev, _X2_DENON_KEYMAP))

    numpad = {
        ButtonName.NUM_1: 0x05, ButtonName.NUM_2: 0x06, ButtonName.NUM_3: 0x07,
        ButtonName.NUM_4: 0x08, ButtonName.NUM_5: 0x09, ButtonName.NUM_6: 0x0A,
        ButtonName.NUM_7: 0x0B, ButtonName.NUM_8: 0x0C, ButtonName.NUM_9: 0x0D,
        ButtonName.NUM_0: 0x04, ButtonName.NUM_DASH: 0x77, ButtonName.NUM_ENTER: 0x76,
    }
    for code, cmd in numpad.items():
        assert code in cache.buttons[dev]
        assert cache.button_details[dev][code] == {"device_id": dev, "command_id": cmd}
    assert len(cache.buttons[dev]) == 30
    # Device keymaps never carry favorites, and the unmodelled rows must not
    # be mistaken for them.
    assert cache.get_activity_favorite_slots(dev) == []
    assert dropped == [0xAB, 0xC2, 0xC3]


def test_replace_keymap_rows_reports_nothing_dropped_for_favorites() -> None:
    cache = ActivityCache()
    act = 0x66
    payload = bytes.fromhex(
        "66 01 03 00 00 00 00 00 38 03 00 00 00 00 00 00 00 00"
        " 66 ae 01 00 00 00 00 00 2e 16 00 00 00 00 00 00 00 00"
    )

    assert cache.replace_keymap_rows(act, payload) == []
    assert ButtonName.UP in cache.buttons[act]
    assert [slot["button_id"] for slot in cache.get_activity_favorite_slots(act)] == [0x01]


def _read(scheduler: BurstScheduler, sent: list, kind: str, *, can_issue=lambda: True) -> None:
    scheduler.queue_or_send(
        opcode=0x0B,
        payload=kind.encode(),
        expects_burst=True,
        burst_kind=kind,
        can_issue=can_issue,
        sender=lambda op, payload: sent.append(payload.decode()),
    )


def test_a_read_burst_inside_an_exchange_nests_under_the_hold() -> None:
    sent: list[str] = []
    ended: list[str] = []
    scheduler = BurstScheduler(idle_s=0, response_grace=0)
    scheduler.on_burst_end("macros", ended.append)
    send = lambda op, payload: sent.append(payload.decode())  # noqa: E731

    scheduler.start("exchange:membership_remove")
    _read(scheduler, sent, "buttons:101")  # fire-and-forget read, deferred
    scheduler.start("macros:101")  # the exchange's own macro read streams in
    assert scheduler.finish("macros:101", can_issue=lambda: True, sender=send)

    # The record's listeners ran, but the wire is still the exchange's.
    assert ended == ["macros:101"]
    assert scheduler.active and scheduler.kind == "exchange:membership_remove"
    assert sent == []
    scheduler.tick(10**9, can_issue=lambda: True, sender=send)
    assert sent == []

    scheduler.end_exchange(can_issue=lambda: True, sender=send)
    assert sent == ["buttons:101"]
    assert scheduler.kind == "buttons:101"


def test_ending_an_exchange_ends_a_nested_burst_it_left_open() -> None:
    sent: list[str] = []
    ended: list[str] = []
    scheduler = BurstScheduler(idle_s=0, response_grace=0)
    scheduler.on_any_burst_end(ended.append)
    send = lambda op, payload: sent.append(payload.decode())  # noqa: E731

    scheduler.start("exchange:x")
    scheduler.start("macros:5")
    scheduler.end_exchange(can_issue=lambda: True, sender=send)

    assert ended == ["macros:5", "exchange:x"]
    assert not scheduler.active and scheduler.kind is None


def test_a_dropped_queued_read_is_reported_not_silently_lost() -> None:
    sent: list[str] = []
    dropped: list[str] = []
    allowed = [True]
    scheduler = BurstScheduler(idle_s=0, response_grace=0)
    scheduler.on_dropped(dropped.append)
    send = lambda op, payload: sent.append(payload.decode())  # noqa: E731

    _read(scheduler, sent, "devices")
    _read(scheduler, sent, "buttons:101")
    allowed[0] = False  # the vendor app connects
    scheduler.finish("devices", can_issue=lambda: allowed[0], sender=send)

    assert sent == ["devices"]
    assert dropped == ["buttons:101"]
    assert not scheduler.queue


def test_a_dropped_read_releases_the_engines_pending_flag() -> None:
    proxy = X1Proxy(
        "127.0.0.1", proxy_udp_port=0, proxy_enabled=False, diag_dump=False, diag_parse=False
    )
    proxy._send_cmd_frame = lambda *_a, **_k: None
    allowed = [True]
    proxy.can_issue_commands = lambda: allowed[0]

    assert proxy.request_devices()
    assert proxy.request_buttons_for_entity(0x65)
    proxy.get_macros_for_activity(0x65)
    assert 0x65 in proxy._pending_button_requests

    allowed[0] = False
    proxy._burst.finish("devices", can_issue=proxy.can_issue_commands, sender=proxy._send_cmd_frame)

    assert 0x65 not in proxy._pending_button_requests
    assert 0x65 not in proxy._pending_macro_requests
    allowed[0] = True
    assert proxy.request_buttons_for_entity(0x65)  # not suppressed as a duplicate


def test_an_inactive_scheduler_never_strands_a_queue() -> None:
    sent: list[str] = []
    scheduler = BurstScheduler(idle_s=0, response_grace=0)
    send = lambda op, payload: sent.append(payload.decode())  # noqa: E731
    scheduler.queue.append((0x0B, b"late", False, None))  # the pre-lock race's leftover

    scheduler.tick(0.0, can_issue=lambda: True, sender=send)

    assert sent == ["late"]


def test_try_claim_never_overwrites_a_burst_another_thread_started() -> None:
    sent: list[str] = []
    scheduler = BurstScheduler(idle_s=0, response_grace=0)
    send = lambda op, payload: sent.append(payload.decode())  # noqa: E731

    _read(scheduler, sent, "devices")  # lands between an exchange's check and claim
    assert scheduler.try_claim("exchange:create") is False
    assert scheduler.kind == "devices"

    scheduler.finish("devices", can_issue=lambda: True, sender=send)
    assert scheduler.try_claim("exchange:create") is True
    assert scheduler.kind == "exchange:create"


def test_a_waiting_exchange_goes_ahead_of_queued_reads() -> None:
    """CR-BP3-1 (bench): a stream of catalog reads starved every exchange."""

    sent: list[str] = []
    scheduler = BurstScheduler(idle_s=0, response_grace=0)
    send = lambda op, payload: sent.append(payload.decode())  # noqa: E731

    _read(scheduler, sent, "devices")
    _read(scheduler, sent, "activities")  # queued behind devices
    with scheduler.claimant():
        assert scheduler.try_claim("exchange:inputs") is False
        scheduler.finish("devices", can_issue=lambda: True, sender=send)
        assert sent == ["devices"]  # activities waits for the exchange
        _read(scheduler, sent, "commands")  # queues, even on a quiet wire
        assert sent == ["devices"]
        assert scheduler.try_claim("exchange:inputs") is True

    scheduler.end_exchange(can_issue=lambda: True, sender=send)
    assert sent == ["devices", "activities"]
    scheduler.finish("activities", can_issue=lambda: True, sender=send)
    assert sent == ["devices", "activities", "commands"]


def test_a_claimant_that_gives_up_never_strands_the_queue() -> None:
    sent: list[str] = []
    scheduler = BurstScheduler(idle_s=0, response_grace=0)
    send = lambda op, payload: sent.append(payload.decode())  # noqa: E731

    with scheduler.claimant():
        _read(scheduler, sent, "devices")
        assert sent == []
    scheduler.tick(0.0, can_issue=lambda: True, sender=send)
    assert sent == ["devices"]


def test_an_identical_queued_read_absorbs_a_repeat_request() -> None:
    sent: list[str] = []
    scheduler = BurstScheduler(idle_s=0, response_grace=0)
    send = lambda op, payload: sent.append(payload.decode())  # noqa: E731

    _read(scheduler, sent, "devices")
    for _ in range(50):
        _read(scheduler, sent, "activities")
        _read(scheduler, sent, "devices")
    assert len(scheduler.queue) == 2

    # Non-burst sends are never merged.
    for _ in range(2):
        scheduler.queue_or_send(
            opcode=1, payload=b"press", expects_burst=False, burst_kind=None,
            can_issue=lambda: True, sender=send,
        )
    assert len(scheduler.queue) == 4


def test_a_whole_cache_read_disturbed_by_ingest_is_retried() -> None:
    import pytest

    from custom_components.sofabaton_x1s.lib.state_helpers import reads_live_state

    calls = []

    @reads_live_state
    def export():
        calls.append(1)
        if len(calls) < 3:
            raise RuntimeError("dictionary changed size during iteration")
        return {"ok": True}

    assert export() == {"ok": True} and len(calls) == 3

    @reads_live_state
    def broken():
        raise RuntimeError("something else")

    with pytest.raises(RuntimeError, match="something else"):
        broken()


def _silence_recorder(scheduler: BurstScheduler) -> list[tuple[str, float, float, bool]]:
    reports: list[tuple[str, float, float, bool]] = []
    scheduler.on_silence_end(lambda *report: reports.append(report))
    return reports


def test_a_read_that_goes_quiet_mid_reply_reports_its_silence() -> None:
    sent: list[str] = []
    scheduler = BurstScheduler(idle_s=0.15, response_grace=5.0)
    reports = _silence_recorder(scheduler)
    send = lambda op, payload: sent.append(payload.decode())  # noqa: E731

    scheduler.start("ir_dump:5:255", now=100.0)
    scheduler.last_ts = 102.0 + scheduler.response_grace  # a frame lands at t=102
    scheduler.tick(107.0, can_issue=lambda: True, sender=send)  # 5 s quiet: not over yet
    assert reports == [] and scheduler.active

    scheduler.tick(107.2, can_issue=lambda: True, sender=send)

    assert not scheduler.active
    assert len(reports) == 1
    kind, elapsed_s, silent_s, replied = reports[0]
    assert kind == "ir_dump:5:255"
    assert replied is True
    assert abs(elapsed_s - 7.2) < 1e-6
    assert abs(silent_s - 5.2) < 1e-6


def test_a_read_with_no_reply_at_all_says_so() -> None:
    scheduler = BurstScheduler(idle_s=0.15, response_grace=5.0)
    reports = _silence_recorder(scheduler)

    scheduler.start("commands:3", now=10.0)
    scheduler.tick(15.2, can_issue=lambda: True, sender=lambda op, payload: None)

    assert len(reports) == 1
    kind, elapsed_s, silent_s, replied = reports[0]
    assert (kind, replied) == ("commands:3", False)
    assert abs(elapsed_s - 5.2) < 1e-6 and abs(silent_s - 5.2) < 1e-6


def test_a_read_its_own_end_detection_finished_reports_no_silence() -> None:
    scheduler = BurstScheduler(idle_s=0.15, response_grace=5.0)
    reports = _silence_recorder(scheduler)
    send = lambda op, payload: None  # noqa: E731

    scheduler.start("devices", now=0.0)
    assert scheduler.finish("devices", can_issue=lambda: True, sender=send, now=1.0)
    scheduler.tick(1e9, can_issue=lambda: True, sender=send)

    assert reports == []


def test_an_exchange_is_never_reported_as_a_silent_read() -> None:
    scheduler = BurstScheduler(idle_s=0, response_grace=0)
    reports = _silence_recorder(scheduler)

    scheduler.start("exchange:test", now=0.0)
    scheduler.tick(1e9, can_issue=lambda: True, sender=lambda op, payload: None)

    assert reports == []
    assert scheduler.kind == "exchange:test"


def test_a_nested_read_ending_on_silence_reports_its_own_kind() -> None:
    scheduler = BurstScheduler(idle_s=0.15, response_grace=5.0)
    reports = _silence_recorder(scheduler)

    scheduler.start("exchange:membership_remove", now=0.0)
    scheduler.start("macros:101", now=1.0)
    scheduler.tick(6.2, can_issue=lambda: True, sender=lambda op, payload: None)

    assert [r[0] for r in reports] == ["macros:101"]
    assert reports[0][3] is False
    assert scheduler.kind == "exchange:membership_remove"


def test_the_engine_logs_a_read_that_ends_on_the_silence_window(caplog) -> None:
    proxy = X1Proxy(
        "127.0.0.1", proxy_udp_port=0, proxy_enabled=False, diag_dump=False, diag_parse=False
    )
    send = lambda *_a, **_k: None  # noqa: E731

    caplog.set_level("INFO")
    proxy._burst.start("ir_dump:5:255", now=100.0)
    proxy._burst.last_ts = 102.0 + proxy._burst.response_grace
    proxy._burst.tick(107.2, can_issue=lambda: True, sender=send)
    proxy._burst.start("commands:3", now=200.0)
    proxy._burst.tick(205.2, can_issue=lambda: True, sender=send)

    lines = [r.getMessage() for r in caplog.records if "[BURST]" in r.getMessage()]
    assert len(lines) == 2
    assert "ir_dump:5:255 ended on the 5s silence window: no frame for 5.2s, 7.2s after" in lines[0]
    assert "may be partial" in lines[0]
    assert lines[1].endswith(
        "[BURST] commands:3 ended on the 5s silence window with no reply, 5.2s after the request."
    )
    assert all(r.levelname == "INFO" for r in caplog.records if "[BURST]" in r.getMessage())


# -- a hub connection change ends what the old link had in flight ------------


def _abandon_recorder(scheduler: BurstScheduler) -> list[tuple[str, float]]:
    reports: list[tuple[str, float]] = []
    scheduler.on_abandoned(lambda *report: reports.append(report))
    return reports


def test_a_connection_change_ends_the_read_in_flight_at_the_next_tick() -> None:
    ended: list[str] = []
    scheduler = BurstScheduler(idle_s=0.15, response_grace=5.0)
    silences = _silence_recorder(scheduler)
    abandoned = _abandon_recorder(scheduler)
    scheduler.on_burst_end("devices", ended.append)

    scheduler.start("devices", now=100.0)
    scheduler.abandon()
    scheduler.tick(100.3, can_issue=lambda: True, sender=lambda op, payload: None)  # long before 5 s

    assert not scheduler.active
    assert ended == ["devices"]
    assert silences == []
    assert len(abandoned) == 1 and abandoned[0][0] == "devices"
    assert abs(abandoned[0][1] - 0.3) < 1e-6


def test_a_connection_change_drops_the_old_queue_and_keeps_a_new_request() -> None:
    sent: list[str] = []
    dropped: list[str] = []
    scheduler = BurstScheduler(idle_s=0, response_grace=5.0)
    scheduler.on_dropped(dropped.append)
    send = lambda op, payload: sent.append(payload.decode())  # noqa: E731

    _read(scheduler, sent, "devices")  # in flight on the old link
    _read(scheduler, sent, "buttons:101")  # queued behind it
    scheduler.abandon()
    assert dropped == ["buttons:101"]

    # The new connection's first request lands behind the dead read...
    scheduler.queue_or_send(
        opcode=0x01, payload=b"banner", expects_burst=False, burst_kind=None,
        can_issue=lambda: True, sender=send,
    )
    assert sent == ["devices"]
    # ...and goes out on the next tick.
    scheduler.tick(1e12, can_issue=lambda: True, sender=send)
    assert sent == ["devices", "banner"]


def test_a_connection_change_leaves_an_exchange_to_its_owner() -> None:
    scheduler = BurstScheduler(idle_s=0, response_grace=0)
    abandoned = _abandon_recorder(scheduler)

    scheduler.start("exchange:x", now=0.0)
    scheduler.abandon()
    scheduler.tick(1e9, can_issue=lambda: True, sender=lambda op, payload: None)

    assert scheduler.active and scheduler.kind == "exchange:x"
    assert abandoned == []


def test_a_connection_change_gives_a_nested_read_back_to_its_exchange() -> None:
    scheduler = BurstScheduler(idle_s=0.15, response_grace=5.0)
    abandoned = _abandon_recorder(scheduler)

    scheduler.start("exchange:membership_remove", now=0.0)
    scheduler.start("macros:101", now=1.0)
    scheduler.abandon()
    scheduler.tick(1.2, can_issue=lambda: True, sender=lambda op, payload: None)

    assert [r[0] for r in abandoned] == ["macros:101"]
    assert scheduler.kind == "exchange:membership_remove"


def test_a_read_that_finishes_on_its_own_after_a_change_is_not_reported() -> None:
    scheduler = BurstScheduler(idle_s=0.15, response_grace=5.0)
    abandoned = _abandon_recorder(scheduler)
    send = lambda op, payload: None  # noqa: E731

    scheduler.start("devices", now=0.0)
    scheduler.abandon()
    assert scheduler.finish("devices", can_issue=lambda: True, sender=send, now=0.1)  # its last frame lands
    scheduler.start("activities", now=0.2)  # the next read is not the abandoned one
    scheduler.tick(0.3, can_issue=lambda: True, sender=send)

    assert abandoned == []
    assert scheduler.active and scheduler.kind == "activities"


def test_the_engine_abandons_a_read_when_the_hub_connection_changes(caplog) -> None:
    proxy = X1Proxy(
        "127.0.0.1", proxy_udp_port=0, proxy_enabled=False, diag_dump=False, diag_parse=False
    )
    proxy._send_cmd_frame = lambda *_a, **_k: None
    proxy.can_issue_commands = lambda: True
    caplog.set_level("INFO")

    proxy._burst.start("devices", now=100.0)
    proxy._notify_hub_state(True)  # the hub dialled back on a new socket
    proxy._handle_idle(100.4)

    assert not proxy._burst.active
    lines = [r.getMessage() for r in caplog.records if "[BURST]" in r.getMessage()]
    assert len(lines) == 1
    assert "devices abandoned 0.4s after the request: the hub connection changed" in lines[0]
