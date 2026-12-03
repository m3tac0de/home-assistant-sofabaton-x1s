"""Hub work runs in one write batch (issue #328).

A keymap or favorite write, a create, a reorder and an editor run each ask
the hub to sync its remotes. Sent at once, the next write or read of the
same work landed while the remote was syncing, which can leave the X2
remote with a short activity list. Every piece of hub work now holds those
requests and the engine sends them once, when the work ends.
"""

from __future__ import annotations

import asyncio
from unittest.mock import AsyncMock, MagicMock

import pytest

from tests.hub_fakes import FakeHass

from custom_components.sofabaton_x1s.hub import SofabatonHub  # noqa: E402


class _Step:
    ok = True


def _x2_hub(loop, monkeypatch) -> tuple[SofabatonHub, list[tuple[int, bytes]]]:
    """A real hub and engine; the engine's acked steps are recorded, not sent."""

    hub = SofabatonHub(FakeHass(loop), "entry-1", "hub", "127.0.0.1", 1234, {}, 9999, 10000, True, False)
    hub._proxy.hub_version = "X2"
    sent: list[tuple[int, bytes]] = []

    def _send_step(*, step_name, family, payload, ack_opcode, **_kw):
        sent.append((family, bytes(payload)))
        return _Step()

    monkeypatch.setattr(hub._proxy, "_send_step", _send_step)
    monkeypatch.setattr(hub._proxy, "enqueue_cmd", lambda opcode, payload=b"", **_kw: sent.append((opcode, bytes(payload))) or True)
    return hub, sent


def test_hub_work_holds_its_remote_syncs_until_it_ends(monkeypatch) -> None:
    loop = asyncio.new_event_loop()
    try:
        hub, sent = _x2_hub(loop, monkeypatch)
        proxy = hub._proxy

        async def main():
            async with hub.async_hub_work():
                # Two key writes and a favorite on activity 0x66, a key on 0x67:
                # each step asks for its per-item sync.
                assert proxy._send_entity_sync_step(0x66, "keymap-commit-65[act=0x66]")
                assert proxy._send_entity_sync_step(0x66, "keymap-commit-65[act=0x66]")
                assert proxy._send_entity_sync_step(0x66, "favorite-commit-65[act=0x66]")
                assert proxy._send_entity_sync_step(0x67, "keymap-commit-65[act=0x67]")
                assert sent == [], "nothing reaches the remotes while the work runs"
                assert proxy.write_batch_open

        loop.run_until_complete(main())
        # Once per activity, after the last write.
        assert sent == [(0x65, b"\x66"), (0x65, b"\x67")]
        assert not proxy.write_batch_open
    finally:
        loop.close()


def test_nested_hub_work_sends_once_when_the_outer_work_ends(monkeypatch) -> None:
    loop = asyncio.new_event_loop()
    try:
        hub, sent = _x2_hub(loop, monkeypatch)
        proxy = hub._proxy

        async def main():
            async with hub.async_hub_work():
                async with hub.async_hub_work():
                    assert proxy._send_entity_sync_step(0x66, "keymap-commit-65[act=0x66]")
                assert sent == [], "the inner work joins the outer batch"
                assert proxy.sync_remotes_after_write(created=(0x0A,))
                assert sent == []

        loop.run_until_complete(main())
        # The X2 create's order-only sync first, then the per-item syncs.
        assert sent == [(0x64, bytes.fromhex("00 00 ff 00")), (0x65, b"\x66"), (0x65, b"\x0a")]
    finally:
        loop.close()


def test_hub_work_that_fails_still_sends_what_its_writes_asked_for(monkeypatch) -> None:
    loop = asyncio.new_event_loop()
    try:
        hub, sent = _x2_hub(loop, monkeypatch)

        async def main():
            async with hub.async_hub_work():
                assert hub._proxy._send_entity_sync_step(0x66, "keymap-commit-65[act=0x66]")
                raise RuntimeError("a later write failed")

        with pytest.raises(RuntimeError):
            loop.run_until_complete(main())
        # What landed reaches the remotes; the batch is closed again.
        assert sent == [(0x65, b"\x66")]
        assert not hub._proxy.write_batch_open
        assert not hub.hub_work_active
    finally:
        loop.close()


def test_hub_work_without_writes_sends_nothing(monkeypatch) -> None:
    loop = asyncio.new_event_loop()
    try:
        hub, sent = _x2_hub(loop, monkeypatch)

        async def main():
            async with hub.async_hub_work():
                pass

        loop.run_until_complete(main())
        assert sent == []
        assert not hub._proxy.write_batch_open
    finally:
        loop.close()


def test_hub_work_joins_a_batch_someone_else_opened(monkeypatch) -> None:
    loop = asyncio.new_event_loop()
    try:
        hub, sent = _x2_hub(loop, monkeypatch)
        proxy = hub._proxy
        proxy.begin_write_batch()

        async def main():
            async with hub.async_hub_work():
                assert proxy._send_entity_sync_step(0x66, "keymap-commit-65[act=0x66]")

        loop.run_until_complete(main())
        # The opener closes it, not the work that joined.
        assert proxy.write_batch_open and sent == []
        proxy.end_write_batch()
        assert sent == [(0x65, b"\x66")]
    finally:
        loop.close()


def test_restore_run_as_hub_work_joins_the_work_batch() -> None:
    """The restore keeps its one-sync-at-the-end order (#307) when it runs
    as hub work: it joins the work's batch instead of opening a second."""

    from custom_components.sofabaton_x1s.const import HUB_VERSION_X1S

    hub = SofabatonHub.__new__(SofabatonHub)
    hub.entry_id = "entry-1"
    hub.name = "Factory Default"
    hub.version = HUB_VERSION_X1S
    calls: list[str] = []

    class _FakeHass:
        async def async_add_executor_job(self, func, *args, **kwargs):
            return func(*args, **kwargs)

    async def _set_hub_name(*_a, **_kw):
        calls.append("set_hub_name")
        return True

    async def _refresh_hub_cache(*_a, **_kw):
        calls.append("cache_warm")
        return {}

    hub.hass = _FakeHass()
    hub._proxy = MagicMock()
    hub._proxy.write_batch_open = False

    def _begin():
        calls.append("begin_write_batch")
        hub._proxy.write_batch_open = True

    def _end():
        calls.append("end_write_batch")
        hub._proxy.write_batch_open = False
        return {"remote_sync": "sent"}

    hub._proxy.begin_write_batch = MagicMock(side_effect=_begin)
    hub._proxy.end_write_batch = MagicMock(side_effect=_end)
    hub._proxy.erase_configuration = MagicMock(side_effect=lambda **_kw: calls.append("erase") or True)
    hub._proxy.restore_hub_bundle = MagicMock(
        side_effect=lambda **_kw: calls.append("restore_hub_bundle")
        or {"status": "success", "device_id_map": {"1": 11}, "restored_devices": [{"device_id": 11}], "restored_activities": []}
    )
    hub.async_set_hub_name = _set_hub_name
    hub.async_refresh_hub_cache = _refresh_hub_cache
    hub._async_persist_cache_if_enabled = AsyncMock(return_value=True)
    bundle = {
        "kind": "hub_bundle",
        "schema_version": 5,
        "hub": {"name": "Living Room Hub"},
        "devices": [{"device": {"device_id": 1}}],
        "activities": [],
    }

    async def main():
        async with hub.async_write_batch():
            result = await hub.async_restore_backup(bundle, replace_mode=True)
            calls.append("work_ends")
        return result

    result = asyncio.run(main())

    assert result["status"] == "success"
    assert calls == [
        "begin_write_batch", "erase", "restore_hub_bundle", "set_hub_name", "cache_warm", "work_ends", "end_write_batch",
    ]
