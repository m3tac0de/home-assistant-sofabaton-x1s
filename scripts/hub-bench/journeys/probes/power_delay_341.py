"""Probe (#341): the Delay after the last step of a device's power-on
sequence is shown by the deployed card, kept across an unrelated edit,
written by its Sync, and stored by the hub.

Sandbox only, on any hub (the X2 included): one ``J 341 Power`` IR device
is created, used and deleted again; nothing else is written.

1. WS: create the device; add two descriptive IR commands A and B.
2. WS: turn the device's power control on (idle mode 1, as the Power
   section does; the reader only fetches power macros of a device whose
   power is set up) and write the power-on sequence the way the SofaBaton
   app leaves it: A, wait 1 s, B, wait 4 s (the trailing 4 s is the delay
   at issue). Hub re-read: the trailing delay row is stored.
3. Card: the step editor shows a Delay on BOTH steps, 1 and 4.
4. Card: change only the first wait (1.5 s), Sync. Hub re-read: the
   trailing 4 s is still there (before the fix any edit reset it to 0).
5. Card: set the last wait to 5 s, Sync. Hub re-read: 5 s stored.
6. Card: the delete dialog for B counts "1 power sequence step" (B and
   its delay are one step), then Cancel.
7. WS: delete the device. A full export before and after must match
   (payloads and display order), so no real entity moved.

Run from scripts/hub-bench with .venv-bench:
    python -m journeys.probes.power_delay_341 --hub x1s
"""

from __future__ import annotations

import argparse
import copy
import json
import time
from typing import Any

import ha_bench as hb
from playwright.sync_api import Page, sync_playwright

from ..actions.ui_editor import E, open_device_editor, sync_device_editor, title
from ..actions.ui_wifi import DIALOG, _wait
from ..frame import diff
from ..normalize import normalize_bundle
from ..ui import new_context, open_panel

DEVICE = "J 341 Power"
COMMANDS = [("J Power", "P:Sony12 D:1 F:21"), ("J Input", "P:Sony12 D:1 F:37")]
POWER_ON = 198
DELAY = 0xFF


# -- websocket side -------------------------------------------------------------------------------


def device_row(bundle: dict[str, Any], device_id: int) -> dict[str, Any]:
    row = hb.bundle_device(bundle, device_id)
    if row is None:
        raise RuntimeError(f"device {device_id} is not in the bundle")
    return row


def find_device(ws: hb.HaWs, hub: hb.Hub, name: str) -> int | None:
    bundle, _ = hb.structural_bundle(ws, hub)
    for row in bundle.get("devices") or []:
        if str((row.get("device") or {}).get("name") or "") == name:
            return int(row["device"]["device_id"])
    return None


def wait_idle(ws: hb.HaWs, hub: hb.Hub, timeout: float = 240) -> None:
    """Until the hub reports idle twice in a row: on an X2 a create returns
    before its follow-up reads and remote sync end, and the next write is
    refused as busy meanwhile."""

    deadline, calm = time.time() + timeout, 0
    while time.time() < deadline:
        kind = (hub.panel_state(ws).get("runtime_state") or {}).get("kind")
        calm = calm + 1 if kind == "idle" else 0
        if calm >= 2:
            return
        time.sleep(1.5)
    raise TimeoutError(f"{hub.name} stayed busy for {timeout:.0f} s")


def call_when_free(ws: hb.HaWs, hub: hb.Hub, payload: dict[str, Any], tries: int = 6) -> dict[str, Any]:
    """A websocket call that waits out a busy hub instead of failing on it."""

    res: dict[str, Any] = {}
    for _ in range(tries):
        wait_idle(ws, hub)
        res, _secs = ws.call(payload)
        if res.get("success") or (res.get("error") or {}).get("code") != "busy":
            return res
        time.sleep(3)
    return res


def device_sync(ws: hb.HaWs, hub: hb.Hub, device_id: int, edit) -> dict[str, Any]:
    wait_idle(ws, hub)
    baseline, _ = hb.structural_bundle(ws, hub)
    edited = copy.deepcopy(baseline)
    edit(device_row(edited, device_id))
    res = call_when_free(ws, hub, {"type": f"{hb.DOMAIN}/device/sync", "entry_id": hub.entry_id,
                                   "device_id": device_id, "baseline": baseline, "edited": edited})
    if not res.get("success"):
        return {"status": "refused", "error": res.get("error")}
    events = hb.watch_operation(ws, res["result"]["operation_id"])
    final = events[-1] if events else {}
    return {"status": final.get("status"), "message": final.get("message"), "phases": hb.phases(events)}


def hub_power_on(ws: hb.HaWs, hub: hb.Hub, device_id: int) -> tuple[list[tuple[str, int]], list[dict]]:
    """Re-read the device from the hub, then its power-on steps as
    ``("cmd", id)`` / ``("wait", byte)``."""

    res = call_when_free(ws, hub, {"type": f"{hb.DOMAIN}/persistent_cache/refresh", "entry_id": hub.entry_id,
                                   "kind": "device", "target_id": device_id})
    if not res.get("success"):
        raise RuntimeError(f"device refresh failed: {res.get('error')}")
    bundle, _ = hb.structural_bundle(ws, hub)
    macro = next((m for m in device_row(bundle, device_id).get("macros") or []
                  if int(m.get("button_id") or 0) == POWER_ON), None)
    steps = list((macro or {}).get("steps") or [])
    shape = [("wait", int(s.get("delay") or 0)) if int(s.get("command_id") or 0) == DELAY
             else ("cmd", int(s.get("command_id") or 0)) for s in steps]
    return shape, steps


def full_export(ws: hb.HaWs, hub: hb.Hub, tag: str) -> dict[str, Any]:
    """A full export with payloads, normalized and kept on disk."""

    wait_idle(ws, hub)
    final, bundle = hb.run_backup(ws, hub)
    if final.get("status") != "success":
        raise RuntimeError(f"backup export failed: {final.get('message') or final}")
    normalized = normalize_bundle(bundle)
    stamp = time.strftime("%Y%m%d_%H%M%S")
    out = hb.OUT / "journeys" / f"probe_power_delay_341_{hub.version.lower()}_{tag}_{stamp}.json"
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(normalized, indent=1, default=str), encoding="utf-8")
    return normalized


# -- card side ------------------------------------------------------------------------------------


def open_power_on(page: Page) -> None:
    open_device_editor(page, DEVICE)
    page.locator(f"{E} button.edit-selection-row", has_text="Power-on sequence").first.click()
    _wait(page, lambda: title(page) == "Power-on sequence", 20, "the power-on step editor")
    page.wait_for_timeout(500)


def back_to_device(page: Page) -> None:
    page.locator(f"{E} .back-btn").first.click()
    _wait(page, lambda: title(page) == DEVICE, 20, "the device editor")


def read_steps(page: Page) -> list[dict[str, Any]]:
    rows = page.locator(f"{E} .quick-access-sortable-item[data-step-index]")
    out = []
    for i in range(rows.count()):
        row = rows.nth(i)
        wait = row.locator(".step-wait-input")
        out.append({"label": row.locator(".quick-access-label").first.inner_text().strip(),
                    "wait": wait.first.input_value() if wait.count() else None})
    return out


def set_wait(page: Page, position: int, seconds: str) -> None:
    box = page.locator(f"{E} .quick-access-sortable-item[data-step-index]").nth(position).locator(".step-wait-input")
    box.fill(seconds)
    box.press("Tab")
    page.wait_for_timeout(400)


def delete_impact(page: Page, label: str) -> str:
    open_device_editor(page, DEVICE)
    row = page.locator(f"{E} [data-edit-section='commands'] [data-kind='command']",
                       has=page.locator(".quick-access-label", has_text=label)).first
    row.locator("button[aria-label='Delete command']").click()
    _wait(page, lambda: page.locator(DIALOG).count(), 10, "the delete confirmation")
    text = page.locator(DIALOG).first.inner_text()
    page.locator(f"{DIALOG} .dialog-footer button", has_text="Cancel").first.click()
    _wait(page, lambda: not page.locator(DIALOG).count(), 10, "the dialog to close")
    return text


# -- the probe ------------------------------------------------------------------------------------


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--hub", required=True)
    parser.add_argument("--headed", action="store_true")
    parser.add_argument("--skip-export", action="store_true", help="no full export before/after (X1/X1S only)")
    args = parser.parse_args()

    ws = hb.wait_for_ha()
    hub = hb.resolve_hub(ws, args.hub)
    hub.wait_connected(ws)
    tally = hb.Tally(f"#341 power-on delay probe on {hub.version} {hub.name!r}")
    report: dict[str, Any] = {"hub": hub.version, "steps": []}
    is_x2 = hub.version.upper().startswith("X2")
    if is_x2 and args.skip_export:
        raise SystemExit("the X2 always runs the before/after export")

    leftover = find_device(ws, hub, DEVICE)
    if leftover is not None:
        raise SystemExit(f"{DEVICE!r} already exists (id {leftover}): delete it first")

    before = None if args.skip_export else full_export(ws, hub, "before")
    device_id = None
    try:
        # 1. the sandbox device and its two commands
        tally.section("setup (websocket)")
        res = call_when_free(ws, hub, {"type": f"{hb.DOMAIN}/device/create", "entry_id": hub.entry_id,
                                       "name": DEVICE, "device_class": "ir"})
        report["create"] = res
        wait_idle(ws, hub)
        device_id = find_device(ws, hub, DEVICE)
        tally.check("device created", device_id is not None, f"id {device_id}")
        if device_id is None:
            return tally.finish()

        def add_commands(row: dict[str, Any]) -> None:
            taken = [int(c.get("command_id") or 0) for c in row.get("commands") or []]
            next_id = max(taken, default=0) + 1
            row.setdefault("commands", [])
            for offset, (name, descriptor) in enumerate(COMMANDS):
                row["commands"].append({"command_id": next_id + offset, "name": name, "restore_data": {
                    "transport": "hub_code_record", "new": True,
                    "decoded": {"class": "ir", "trailer_hex": "", "fields": {"descriptor": descriptor}, "edited": True},
                }})

        r = device_sync(ws, hub, device_id, add_commands)
        report["steps"].append({"add_commands": r})
        tally.check("two commands added", r.get("status") == "success", str(r.get("message") or r))
        call_when_free(ws, hub, {"type": f"{hb.DOMAIN}/persistent_cache/refresh", "entry_id": hub.entry_id,
                                 "kind": "device", "target_id": device_id})
        bundle, _ = hb.structural_bundle(ws, hub)
        ids = {str(c.get("name")): int(c["command_id"]) for c in device_row(bundle, device_id).get("commands") or []}
        a_id, b_id = ids.get(COMMANDS[0][0]), ids.get(COMMANDS[1][0])
        tally.check("both commands read back", a_id is not None and b_id is not None, f"ids {ids}")
        if a_id is None or b_id is None:
            return tally.finish()

        # 2. the sequence as the app leaves it: A, 1 s, B, 4 s
        def app_sequence(row: dict[str, Any]) -> None:
            steps = [{"command_id": a_id, "duration": 0, "delay": DELAY},
                     {"command_id": DELAY, "duration": DELAY, "delay": 2},
                     {"command_id": b_id, "duration": 0, "delay": DELAY},
                     {"command_id": DELAY, "duration": DELAY, "delay": 8}]
            macros = [m for m in row.get("macros") or [] if int(m.get("button_id") or 0) != POWER_ON]
            row["macros"] = macros + [{"button_id": POWER_ON, "name": "POWER_ON", "steps": steps}]
            row["device"]["idle_behavior"] = 1  # power control on (turns off when idle)

        r = device_sync(ws, hub, device_id, app_sequence)
        report["steps"].append({"app_sequence": r})
        tally.check("app-style sequence written", r.get("status") == "success", str(r.get("message") or r))
        shape, raw = hub_power_on(ws, hub, device_id)
        report["steps"].append({"hub_after_app_sequence": raw})
        want = [("cmd", a_id), ("wait", 2), ("cmd", b_id), ("wait", 8)]
        tally.check("hub stores the trailing 4 s delay (WS write)", shape == want, f"{shape}")

        # 3-6. the deployed card
        with sync_playwright() as pw:
            browser, ctx = new_context(pw, headed=args.headed)
            try:
                page = ctx.new_page()
                page.goto(f"{hb.BASE_URL}/sofabaton-x/control-panel", wait_until="domcontentloaded")
                page.locator("sofabaton-x-panel").wait_for(timeout=60000)
                open_panel(page, hub, "Hub", "Devices")

                tally.section("card: what the step editor shows")
                open_power_on(page)
                shown = read_steps(page)
                report["steps"].append({"ui_steps": shown})
                tally.check("both steps listed", [s["label"] for s in shown] == [c[0] for c in COMMANDS], f"{shown}")
                tally.check("Delay shown on the last step, with the app's 4 s",
                            [s["wait"] for s in shown] == ["1", "4"], f"{shown}")

                tally.section("card: an unrelated edit keeps the trailing delay")
                set_wait(page, 0, "1.5")
                back_to_device(page)
                label = sync_device_editor(page, DEVICE)
                report["steps"].append({"ui_sync_1": label})
                tally.check("sync finished", label == "Up to date", label)
                shape, raw = hub_power_on(ws, hub, device_id)
                report["steps"].append({"hub_after_ui_sync_1": raw})
                want = [("cmd", a_id), ("wait", 3), ("cmd", b_id), ("wait", 8)]
                tally.check("hub: first wait 1.5 s, trailing 4 s kept", shape == want, f"{shape}")

                tally.section("card: set the trailing delay")
                open_power_on(page)
                set_wait(page, 1, "5")
                back_to_device(page)
                label = sync_device_editor(page, DEVICE)
                report["steps"].append({"ui_sync_2": label})
                tally.check("sync finished", label == "Up to date", label)
                shape, raw = hub_power_on(ws, hub, device_id)
                report["steps"].append({"hub_after_ui_sync_2": raw})
                want = [("cmd", a_id), ("wait", 3), ("cmd", b_id), ("wait", 10)]
                tally.check("hub: trailing delay now 5 s", shape == want, f"{shape}")
                open_power_on(page)
                shown = read_steps(page)
                tally.check("card shows 1.5 and 5 after the sync", [s["wait"] for s in shown] == ["1.5", "5"], f"{shown}")
                back_to_device(page)

                tally.section("card: delete dialog counts steps")
                text = delete_impact(page, COMMANDS[1][0])
                report["steps"].append({"delete_dialog": text})
                tally.check("one power sequence step for B and its delay",
                            "1 power sequence step will be cleared" in text, " / ".join(text.split("\n")[:6]))
            except Exception as err:  # noqa: BLE001 - report it, then clean up
                tally.check("card steps ran", False, f"{type(err).__name__}: {str(err).splitlines()[0]}")
            finally:
                browser.close()
    finally:
        # 7. clean exit: the sandbox device goes, whatever happened
        tally.section("cleanup")
        if device_id is not None:
            res = call_when_free(ws, hub, {"type": f"{hb.DOMAIN}/device/delete", "entry_id": hub.entry_id,
                                           "device_id": device_id})
            report["delete"] = res
            wait_idle(ws, hub)
            gone = find_device(ws, hub, DEVICE) is None
            tally.check("sandbox device deleted", bool(res.get("success")) and gone, str(res.get("error") or ""))
        if before is not None:
            after = full_export(ws, hub, "after")
            changes = diff(before, after)
            report["export_changes"] = [c.render() for c in changes]
            tally.check("full export identical before and after", not changes,
                        " | ".join(c.render() for c in changes[:10]))

    out = hb.OUT / "journeys" / f"probe_power_delay_341_{hub.version.lower()}_{time.strftime('%Y%m%d_%H%M%S')}.json"
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(report, indent=1, default=str), encoding="utf-8")
    print(f"\nreport {out.name}", flush=True)
    return tally.finish()


if __name__ == "__main__":
    raise SystemExit(main())
