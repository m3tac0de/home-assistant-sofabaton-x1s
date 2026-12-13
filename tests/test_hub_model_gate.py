"""The hub names its model on every connect, and nothing else is sent before it does.

A wrong model corrupts reads and writes, so the engine refuses every frame
except the banner request until the hub's banner has arrived on the current
connection (lib/proxy_identity.py). The facade and HA ask for the banner
before they start work, and refuse the work with a clear error when the hub
never answers.
"""

from __future__ import annotations

import asyncio
import logging
from unittest.mock import AsyncMock

import pytest
from homeassistant.exceptions import HomeAssistantError

from tests.hub_fakes import FakeHass

from custom_components.sofabaton_x1s import hub as hub_module
from custom_components.sofabaton_x1s.const import signal_hub
from custom_components.sofabaton_x1s.hub import SofabatonHub
from custom_components.sofabaton_x1s.lib import aio
from custom_components.sofabaton_x1s.lib.errors import HubNotConnectedError, HubNotIdentifiedError
from custom_components.sofabaton_x1s.lib.hub_versions import HUB_VERSION_X1, HUB_VERSION_X1S
from custom_components.sofabaton_x1s.lib.protocol_const import OP_REQ_BANNER, OP_REQ_DEVICES
from custom_components.sofabaton_x1s.lib.proxy_identity import IdentityMixin
from custom_components.sofabaton_x1s.lib.x1_proxy import X1Proxy

# tests/conftest.py keeps the gate open for every other test; the tests here
# put the real methods (captured at import, before that fixture runs) back.
_REAL_ALLOWS = IdentityMixin._identity_allows
_REAL_IDENTIFY = IdentityMixin.identify_hub

# A real X1S banner (tests/test_opcode_handlers.py).
X1S_BANNER = (0x1D02, bytes.fromhex("e26a44861b45000220221120050100536f757465727261696e20687562"))


@pytest.fixture
def real_gate(monkeypatch):
    monkeypatch.setattr(IdentityMixin, "_identity_allows", _REAL_ALLOWS)
    monkeypatch.setattr(IdentityMixin, "identify_hub", _REAL_IDENTIFY)


def _proxy(**kw) -> X1Proxy:
    proxy = X1Proxy(
        "127.0.0.1", proxy_udp_port=0, proxy_enabled=False, diag_dump=False, diag_parse=False, **kw
    )
    proxy.can_issue_commands = lambda: True
    return proxy


def _wire(proxy: X1Proxy) -> list[int]:
    """Record the opcode of every frame that actually leaves the engine."""

    sent: list[int] = []
    proxy.transport.send_local = lambda frame: sent.append((frame[2] << 8) | frame[3])
    return sent


def _identify_messages(caplog, level: int) -> list[str]:
    return [
        r.getMessage()
        for r in caplog.records
        if r.levelno == level and "[IDENTIFY]" in r.getMessage()
    ]


# -- engine: the gate -------------------------------------------------------


def test_only_the_banner_request_leaves_before_the_hub_identifies(real_gate, caplog) -> None:
    proxy = _proxy()
    sent = _wire(proxy)
    caplog.set_level(logging.DEBUG)

    assert proxy.enqueue_cmd(OP_REQ_DEVICES, expects_burst=True, burst_kind="devices") is False
    assert proxy.enqueue_cmd(OP_REQ_DEVICES, expects_burst=True, burst_kind="devices") is False
    proxy._send_cmd_frame(OP_REQ_DEVICES, b"")  # a frame that never went through the queue
    assert sent == []
    warnings = _identify_messages(caplog, logging.WARNING)
    assert len(warnings) == 1  # once per connection, later refusals log at DEBUG
    assert "not sending" in warnings[0] and "guessed model" in warnings[0]

    assert proxy.enqueue_cmd(OP_REQ_BANNER) is True
    assert sent == [OP_REQ_BANNER]


def test_the_live_banner_opens_the_gate_and_sets_the_model(real_gate) -> None:
    proxy = _proxy(hub_version=HUB_VERSION_X1)
    sent = _wire(proxy)
    proxy._notify_hub_state(True)
    assert not proxy.hub_identified

    proxy.record_banner_payload(*X1S_BANNER)

    assert proxy.hub_identified
    assert proxy.hub_version == HUB_VERSION_X1S
    assert proxy.enqueue_cmd(OP_REQ_DEVICES, expects_burst=True, burst_kind="devices") is True
    assert sent == [OP_REQ_DEVICES]


def test_a_banner_equal_to_the_cached_one_still_identifies_and_corrects(real_gate) -> None:
    proxy = _proxy(hub_version=HUB_VERSION_X1)
    proxy.record_banner_payload(*X1S_BANNER)  # cached by an earlier session
    proxy.hub_version = HUB_VERSION_X1  # the stand-in a restart starts from
    proxy._notify_hub_state(True)  # a new connection
    assert not proxy.hub_identified

    proxy.record_banner_payload(*X1S_BANNER)  # the same banner, live

    assert proxy.hub_identified
    assert proxy.hub_version == HUB_VERSION_X1S


def test_every_connect_and_disconnect_starts_unidentified(real_gate) -> None:
    proxy = _proxy()
    proxy.record_banner_payload(*X1S_BANNER)
    assert proxy.hub_identified

    proxy._notify_hub_state(False)
    assert not proxy.hub_identified

    proxy.record_banner_payload(*X1S_BANNER)
    proxy._notify_hub_state(True)
    assert not proxy.hub_identified


# -- engine: the strong request ----------------------------------------------


def test_identify_hub_returns_once_the_banner_lands(real_gate) -> None:
    proxy = _proxy()
    asked: list[int] = []

    def request() -> bool:
        asked.append(1)
        proxy.record_banner_payload(*X1S_BANNER)  # the hub answers
        return True

    proxy.request_banner_info = request

    assert proxy.identify_hub(attempt_timeout_s=1.0) is True
    assert asked == [1]
    assert proxy.identify_hub() is True  # already identified: nothing is sent
    assert asked == [1]


def test_identify_hub_asks_again_while_the_hub_stays_silent(real_gate, caplog) -> None:
    proxy = _proxy()
    asked: list[int] = []

    def request() -> bool:
        asked.append(1)
        if len(asked) == 2:
            proxy.record_banner_payload(*X1S_BANNER)
        return True

    proxy.request_banner_info = request
    caplog.set_level(logging.INFO)

    assert proxy.identify_hub(attempts=3, attempt_timeout_s=0.05, backoff_s=0.01) is True
    assert len(asked) == 2
    assert any("attempt 1 of 3" in m for m in _identify_messages(caplog, logging.WARNING))
    assert any("answered on attempt 2 of 3" in m for m in _identify_messages(caplog, logging.INFO))


def test_identify_hub_gives_up_with_one_error_and_the_gate_stays_shut(real_gate, caplog) -> None:
    proxy = _proxy()
    sent = _wire(proxy)
    asked: list[int] = []
    proxy.request_banner_info = lambda: asked.append(1) or True
    caplog.set_level(logging.INFO)

    assert proxy.identify_hub(attempts=3, attempt_timeout_s=0.02, backoff_s=0.0) is False

    assert len(asked) == 3
    errors = _identify_messages(caplog, logging.ERROR)
    assert len(errors) == 1 and "after 3 attempts" in errors[0]
    assert proxy.enqueue_cmd(OP_REQ_DEVICES, expects_burst=True, burst_kind="devices") is False
    assert sent == []


def test_identify_hub_reports_a_silent_hub_once_per_connection(real_gate, caplog) -> None:
    proxy = _proxy()
    proxy.request_banner_info = lambda: True
    caplog.set_level(logging.DEBUG)

    assert proxy.identify_hub(attempts=2, attempt_timeout_s=0.01, backoff_s=0.0) is False
    assert proxy.identify_hub(attempts=2, attempt_timeout_s=0.01, backoff_s=0.0) is False  # asked again

    assert len(_identify_messages(caplog, logging.ERROR)) == 1
    assert len(_identify_messages(caplog, logging.WARNING)) == 1  # "attempt 1 of 2", first round only
    assert any("still no banner" in m for m in _identify_messages(caplog, logging.DEBUG))

    caplog.clear()
    proxy._notify_hub_state(True)  # a new connection reports it again
    assert proxy.identify_hub(attempts=1, attempt_timeout_s=0.01) is False
    assert len(_identify_messages(caplog, logging.ERROR)) == 1


def test_identify_hub_sends_nothing_while_the_hub_cannot_be_asked(real_gate) -> None:
    proxy = _proxy()
    proxy.can_issue_commands = lambda: False  # not connected, or the app holds the hub
    asked: list[int] = []
    proxy.request_banner_info = lambda: asked.append(1) or True

    assert proxy.identify_hub(attempt_timeout_s=0.01) is False
    assert asked == []


# -- facade ---------------------------------------------------------------------


class _Engine:
    def __init__(self, *, identified: bool, answers: bool, controllable: bool = True) -> None:
        self.hub_identified = identified
        self._answers = answers
        self._controllable = controllable
        self.asked = 0

    def can_issue_commands(self) -> bool:
        return self._controllable

    def identify_hub(self) -> bool:
        self.asked += 1
        return self._answers


def _facade(engine: _Engine) -> aio.AsyncXProxy:
    facade = aio.AsyncXProxy.__new__(aio.AsyncXProxy)
    facade._proxy = engine  # type: ignore[assignment]

    async def run(fn, *args, **kwargs):
        return fn(*args, **kwargs)

    facade.run = run  # type: ignore[method-assign]
    return facade


def test_the_facade_refuses_work_on_a_hub_that_never_identifies() -> None:
    engine = _Engine(identified=False, answers=False)

    with pytest.raises(HubNotIdentifiedError, match="has not identified its model"):
        asyncio.run(_facade(engine)._ensure_hub_identified("devices"))

    assert engine.asked == 1
    assert issubclass(HubNotIdentifiedError, HubNotConnectedError)


def test_the_facade_asks_once_and_proceeds_when_the_hub_answers() -> None:
    engine = _Engine(identified=False, answers=True)
    asyncio.run(_facade(engine)._ensure_hub_identified("devices"))
    assert engine.asked == 1


def test_the_facade_does_not_ask_an_identified_or_unreachable_hub() -> None:
    identified = _Engine(identified=True, answers=False)
    unreachable = _Engine(identified=False, answers=False, controllable=False)

    asyncio.run(_facade(identified)._ensure_hub_identified("devices"))
    asyncio.run(_facade(unreachable)._ensure_hub_identified("devices"))  # its own typed reason follows

    assert identified.asked == 0 and unreachable.asked == 0


def test_the_facade_initial_sync_reads_no_catalog_from_an_unidentified_hub() -> None:
    facade = _facade(_Engine(identified=False, answers=False))
    facade._await_fetch = AsyncMock()  # type: ignore[method-assign]

    asyncio.run(facade._run_initial_sync(0))

    facade._await_fetch.assert_not_called()


# -- Home Assistant ---------------------------------------------------------------


def _hub(loop) -> SofabatonHub:
    hub = SofabatonHub(FakeHass(loop), "entry-1", "hub", "127.0.0.1", 1234, {}, 9999, 10000, True, False)
    # Building the hub delivers the engine's initial hub and app notices;
    # let them land first (nothing to do then: the hub is not connected).
    for _ in range(3):
        loop.run_until_complete(asyncio.sleep(0))
    hub._identify_retry_s = 0.01
    return hub


def _answers(monkeypatch, hub: SofabatonHub, *answers: bool) -> list[int]:
    """The hub answers identify_hub with ``answers`` in turn (the last repeats)."""

    asked: list[int] = []

    def identify() -> bool:
        asked.append(1)
        return answers[min(len(asked), len(answers)) - 1]

    monkeypatch.setattr(hub._proxy, "identify_hub", identify)
    return asked


def test_ha_hub_work_is_refused_when_the_hub_never_identifies(monkeypatch) -> None:
    loop = asyncio.new_event_loop()
    try:
        hub = _hub(loop)
        monkeypatch.setattr(hub._proxy, "can_issue_commands", lambda: True)
        monkeypatch.setattr(hub._proxy, "identify_hub", lambda: False)
        ran: list[int] = []

        async def main() -> None:
            async with hub.async_hub_work():
                ran.append(1)

        with pytest.raises(HomeAssistantError, match="hub_not_identified"):
            loop.run_until_complete(main())
        assert ran == []
        assert hub._hub_work == 0
    finally:
        loop.close()


def test_ha_initial_sync_reads_no_catalog_from_an_unidentified_hub(monkeypatch) -> None:
    loop = asyncio.new_event_loop()
    try:
        hub = _hub(loop)
        monkeypatch.setattr(hub._proxy, "identify_hub", lambda: False)
        reads: list[str] = []
        monkeypatch.setattr(hub._proxy, "get_devices", lambda **_kw: reads.append("devices") or ({}, False))
        monkeypatch.setattr(hub._proxy, "get_activities", lambda **_kw: reads.append("activities") or ({}, False))

        loop.run_until_complete(hub._async_initial_sync())

        assert reads == []
    finally:
        loop.close()


def test_ha_identifies_the_hub_when_the_app_lets_go(monkeypatch) -> None:
    loop = asyncio.new_event_loop()
    try:
        hub = _hub(loop)
        hub.current_activity = 101
        asked = _answers(monkeypatch, hub, False, True)
        primed: list[int] = []

        async def prime(act_id: int) -> None:
            primed.append(act_id)

        monkeypatch.setattr(hub._proxy, "can_issue_commands", lambda: True)
        monkeypatch.setattr(hub, "_async_prime_buttons_for", prime)

        # Silent at first: asked again while connected, then the buttons.
        loop.run_until_complete(hub._async_after_app_left())
        assert asked == [1, 1] and primed == [101]

        monkeypatch.setattr(hub._proxy, "can_issue_commands", lambda: False)
        loop.run_until_complete(hub._async_after_app_left())  # not controllable: no question
        assert asked == [1, 1]
    finally:
        loop.close()


def test_ha_initial_sync_asks_again_until_the_hub_answers(monkeypatch) -> None:
    loop = asyncio.new_event_loop()
    try:
        hub = _hub(loop)
        monkeypatch.setattr(hub._proxy, "can_issue_commands", lambda: True)
        asked = _answers(monkeypatch, hub, False, False, True)
        reads: list[str] = []
        monkeypatch.setattr(hub._proxy, "fetch_banner_info", lambda **_kw: ({}, False))
        monkeypatch.setattr(hub._proxy, "get_devices", lambda **_kw: reads.append("devices") or ({}, False))
        monkeypatch.setattr(hub._proxy, "get_activities", lambda **_kw: reads.append("activities") or ({}, False))
        monkeypatch.setattr(hub, "_async_sync_authoritative_identity", AsyncMock(return_value=False))
        monkeypatch.setattr(hub, "_async_persist_cache_if_enabled", AsyncMock())
        signals: list[str] = []
        monkeypatch.setattr(hub_module, "async_dispatcher_send", lambda _hass, sig, *_a: signals.append(sig))

        loop.run_until_complete(hub._async_initial_sync())

        assert len(asked) == 3
        assert reads == ["devices", "activities"]
        assert signal_hub("entry-1") in signals  # the controls follow the identification
    finally:
        loop.close()


def test_ha_stops_asking_when_the_connection_ends(monkeypatch) -> None:
    loop = asyncio.new_event_loop()
    try:
        hub = _hub(loop)
        hub._identify_retry_s = 0.05
        monkeypatch.setattr(hub._proxy, "can_issue_commands", lambda: True)
        asked = _answers(monkeypatch, hub, False)
        ended = lambda: setattr(hub, "_hub_session", hub._hub_session + 1)  # noqa: E731

        async def main() -> bool:
            loop.call_later(0.02, ended)  # the hub drops during the pause
            return await hub._async_identify_while_connected()

        assert loop.run_until_complete(main()) is False
        assert asked == [1]
    finally:
        loop.close()


def test_ha_stops_asking_while_the_app_holds_the_hub(monkeypatch) -> None:
    loop = asyncio.new_event_loop()
    try:
        hub = _hub(loop)
        monkeypatch.setattr(hub._proxy, "can_issue_commands", lambda: False)
        asked = _answers(monkeypatch, hub, False)

        assert loop.run_until_complete(hub._async_identify_while_connected()) is False
        assert asked == [1]  # the app letting go asks again (_async_after_app_left)
    finally:
        loop.close()


def test_ha_runs_one_identify_series_per_connection(monkeypatch) -> None:
    loop = asyncio.new_event_loop()
    try:
        hub = _hub(loop)
        monkeypatch.setattr(hub._proxy, "can_issue_commands", lambda: True)
        asked = _answers(monkeypatch, hub, False, True)

        async def both() -> list[bool]:
            return list(
                await asyncio.gather(
                    hub._async_identify_while_connected(), hub._async_identify_while_connected()
                )
            )

        assert loop.run_until_complete(both()) == [True, True]
        assert asked == [1, 1]  # one series, not one per caller
    finally:
        loop.close()


def test_ha_counts_a_connection_only_when_the_link_changes(monkeypatch) -> None:
    loop = asyncio.new_event_loop()
    try:
        hub = _hub(loop)
        monkeypatch.setattr(hub, "_async_initial_sync", AsyncMock())
        monkeypatch.setattr(hub, "async_update_activity_state_ingress", AsyncMock())
        start = hub._hub_session

        def link(connected: bool) -> int:
            hub._on_hub_state_change(connected)
            loop.run_until_complete(asyncio.sleep(0))
            return hub._hub_session - start

        assert link(False) == 0  # already down: the same (absent) connection
        assert link(True) == 1
        assert link(True) == 1  # a repeated report is not a new connection
        assert link(False) == 2
    finally:
        loop.close()


def test_ha_controls_wait_for_the_hub_to_name_its_model() -> None:
    loop = asyncio.new_event_loop()
    try:
        hub = _hub(loop)
        hub.hub_connected, hub.client_connected = True, False
        assert not hub.hub_identified and not hub.controls_available

        hub._proxy._hub_identified = True
        assert hub.hub_identified and hub.controls_available

        hub.client_connected = True
        assert not hub.controls_available
    finally:
        loop.close()


def test_ha_queues_no_work_when_the_app_leaves_with_nothing_to_do(monkeypatch) -> None:
    loop = asyncio.new_event_loop()
    try:
        hub = _hub(loop)
        assert hub.current_activity is None
        assert not hub._after_app_left_has_work()  # not controllable: nothing to identify

        monkeypatch.setattr(hub._proxy, "can_issue_commands", lambda: True)
        assert hub._after_app_left_has_work()  # controllable and never identified

        monkeypatch.setattr(type(hub._proxy), "hub_identified", property(lambda self: True))
        assert not hub._after_app_left_has_work()  # identified, no activity to re-prime
        hub.current_activity = 101
        assert hub._after_app_left_has_work()
    finally:
        loop.close()
