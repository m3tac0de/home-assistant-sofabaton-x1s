"""bench_372: a Wifi command on a button another device uses (X1S).

A button row on the hub holds two presses, each with its own device. A Wifi
command takes one of them; the other press may belong to the user's own
device (a soundbar's volume). Runs through the deployed Home Assistant.

    setup    a temporary activity with SPEAKER on Volume up (short), Volume
             down (short and long) and Mute (short), and a temporary Wifi
             Device;
    sync     Wifi commands on a long press of Volume up, a short press of
             Volume down and a short press of Mute; a rename; then the
             buttons taken off again. Prints the rows after each Sync and
             checks what should be left of SPEAKER's presses;
    facts    after sync, by direct writes: does the hub take a row two devices
             share, and what stays of it when the Wifi Device is deleted;
    replace  a command renamed on the hub, so the next Sync makes a new
             device;
    picker   the deployed card's button picker: the third command onto a press
             SPEAKER has, saved on the page, then a Sync;
    cleanup  both temporary items deleted, the rest as before.

Usage:
    .venv-bench\\Scripts\\python.exe scripts\\hub-bench\\bench_372_shared_button.py <stage>
"""

from __future__ import annotations

import copy
import json
import sys
import time
from pathlib import Path

import ha_bench

DOMAIN = ha_bench.DOMAIN
DEV_NAME, ACT_NAME, SPEAKER = "BB Device", "BB Activity", "Soundbar"
VOL_UP, MUTE, VOL_DOWN = 0xB6, 0xB8, 0xB9
STATE = Path(__file__).resolve().parent / "out" / "bench_372_state.json"
tally = ha_bench.Tally("bench_372")
check = tally.check
ws = ha_bench.HaWs()
hub = ha_bench.resolve_hub(ws, "x1s")
ENTRY = hub.entry_id


def call(op: str, **fields):
    deadline = time.time() + 400
    while True:
        res, _ = ws.call({"type": f"{DOMAIN}/{op}", "entry_id": ENTRY, **fields}, timeout=900)
        if res.get("success"):
            return res.get("result")
        # The hub refuses writes while it updates its physical remote.
        if (res.get("error") or {}).get("code") not in ("busy", "remote_syncing") or time.time() > deadline:
            raise RuntimeError(f"{op} failed: {res.get('error')}")
        time.sleep(3.0)


def service(name: str, **data) -> None:
    # Refused while the hub updates its physical remote.
    deadline = time.time() + 120
    while True:
        status, body = ha_bench.service(name, {"device": hub.device, **data})
        if status == 200:
            return
        if time.time() > deadline:
            raise RuntimeError(f"{name} failed: {status} {body}")
        time.sleep(4.0)


def rows() -> list[dict]:
    listing = call("command_devices/list")
    return (listing.get("devices") if isinstance(listing, dict) else listing) or []


def row_of(key: str) -> dict:
    return next(r for r in rows() if r.get("device_key") == key)


def command(name: str, button: str = "", leg: str = "short", act: int = 0) -> dict:
    return {"name": name, "action": {"action": "perform-action"}, "add_as_favorite": False,
            "activities": [str(act)] if button else [], "hard_button": button, "button_leg": leg, "input_activity_id": ""}


def structural() -> dict:
    return call("cache/structural_bundle")["bundle"]


def summary(b: dict) -> dict:
    return {
        "devices": {str(d["device"]["device_id"]): [d["device"].get("name"), len(d.get("commands") or [])] for d in b["devices"]},
        "activities": {
            str(a["device"]["device_id"]): [
                a["device"].get("name"), sorted(a.get("referenced_source_device_ids") or []),
                [(f.get("device_id"), f.get("command_id")) for f in a.get("favorite_slots") or []],
                sorted([r.get(k) or 0 for k in ("button_id", "device_id", "command_id", "long_press_device_id", "long_press_command_id")]
                       for r in a.get("button_bindings") or []),
            ] for a in b["activities"]},
    }


def load() -> dict:
    return json.loads(STATE.read_text(encoding="utf-8"))


def buttons(state: dict, tag: str) -> dict[int, tuple]:
    """The activity's rows read from the hub: button -> (short device, command, long device, command)."""

    call("persistent_cache/refresh", kind="activity", target_id=state["activity_id"])
    act = next(a for a in structural()["activities"] if int(a["device"]["device_id"]) == state["activity_id"])
    out = {int(r["button_id"]): tuple(int(r.get(k) or 0) for k in ("device_id", "command_id", "long_press_device_id", "long_press_command_id"))
           for r in act.get("button_bindings") or [] if int(r["button_id"]) in (VOL_UP, MUTE, VOL_DOWN)}
    print(f"     {tag}: " + ", ".join(f"{n} {out.get(b)}" for n, b in (("up", VOL_UP), ("down", VOL_DOWN), ("mute", MUTE))), flush=True)
    return out


def save_and_sync(state: dict, commands: list[dict], tag: str) -> None:
    call("command_config/set_model", device_key=state["device_key"], commands=commands)
    started = time.time()
    call("command_sync/run", device_key=state["device_key"])
    progress = call("command_sync/progress", device_key=state["device_key"]) or {}
    inner = progress.get("progress") or progress
    check(f"{tag}: sync finished", str(inner.get("status")) == "success", f"{inner.get('message')} in {time.time() - started:.0f} s")


def expect(state: dict, tag: str, wanted: dict[int, tuple]) -> None:
    got = buttons(state, tag)
    for button, row in wanted.items():
        check(f"{tag}: button {button:#x}", got.get(button) == row, f"hub {got.get(button)}, wanted {row}")


def setup() -> None:
    if any(r.get("device_name") == DEV_NAME for r in rows()):
        raise SystemExit(f"{DEV_NAME} already exists: run cleanup first")
    before = structural()
    speaker = next(d for d in before["devices"] if d["device"]["name"] == SPEAKER)
    dev = int(speaker["device"]["device_id"])
    cmds = sorted(int(c["command_id"]) for c in speaker["commands"])[:4]
    ids = {int(a["device"]["device_id"]) for a in before["activities"]}
    call("activity/create", name=ACT_NAME)
    act = next(int(a["device"]["device_id"]) for a in structural()["activities"] if int(a["device"]["device_id"]) not in ids)
    state = {"activity_id": act, "speaker": dev, "cmds": cmds, "before": summary(before)}
    STATE.write_text(json.dumps(state), encoding="utf-8")
    service("device_to_activity", activity_id=act, device_id=dev)
    service("command_to_button", activity_id=act, button_id=VOL_UP, device_id=dev, command_id=cmds[0])
    service("command_to_button", activity_id=act, button_id=VOL_DOWN, device_id=dev, command_id=cmds[1],
            long_press_device_id=dev, long_press_command_id=cmds[2])
    service("command_to_button", activity_id=act, button_id=MUTE, device_id=dev, command_id=cmds[3])
    state["device_key"] = call("command_device/create", device_name=DEV_NAME)["device_key"]
    STATE.write_text(json.dumps(state), encoding="utf-8")
    expect(state, "before", {VOL_UP: (dev, cmds[0], 0, 0), VOL_DOWN: (dev, cmds[1], dev, cmds[2]), MUTE: (dev, cmds[3], 0, 0)})


def sync() -> None:
    state = load()
    act, spk, c = state["activity_id"], state["speaker"], state["cmds"]
    mine = [command("BB Long", "volup", "long", act), command("BB Short", "voldn", "short", act), command("BB Mute", "mute", "short", act)]
    save_and_sync(state, mine, "placed")
    state["device_id"] = dev = int(row_of(state["device_key"])["deployed_device_id"])
    STATE.write_text(json.dumps(state), encoding="utf-8")
    wanted = {VOL_UP: (spk, c[0], dev, 1), VOL_DOWN: (dev, 2, spk, c[2]), MUTE: (dev, 3, 0, 0)}
    expect(state, "placed", wanted)

    current = row_of(state["device_key"])["wifi_commands"]
    current[0]["name"] = "BB Long 2"
    save_and_sync(state, current, "renamed")
    expect(state, "renamed", wanted)

    current = row_of(state["device_key"])["wifi_commands"]
    for entry in current:
        entry.update(hard_button="", button_leg="short", activities=[])
    save_and_sync(state, current, "taken off")
    got = buttons(state, "taken off")
    check("taken off: SPEAKER keeps its own presses", got.get(VOL_UP) == (spk, c[0], 0, 0) and got.get(VOL_DOWN) in ((0, 0, spk, c[2]),)
          and got.get(MUTE) is None, str(got))


def edit_device(state: dict, change) -> None:
    """One edit of the Wifi Device on the hub itself, outside Wifi Commands."""

    dev = state["device_id"]
    call("persistent_cache/refresh", kind="device", target_id=dev)
    before = structural()
    edited = copy.deepcopy(before)
    change(next(d for d in edited["devices"] if int(d["device"]["device_id"]) == dev))
    call("device/sync", device_id=dev, baseline=before, edited=edited)
    time.sleep(3.0)
    while (call("backup/state") or {}).get("active_operation"):
        time.sleep(2.0)


def facts() -> None:
    """What the hub does with a row two devices share, without a Wifi Sync."""

    state = load()
    act, spk, c, dev = state["activity_id"], state["speaker"], state["cmds"], state["device_id"]
    shared = {VOL_UP: (spk, c[0], dev, 1), VOL_DOWN: (dev, 2, spk, c[2])}
    for button, row in shared.items():
        service("command_to_button", activity_id=act, button_id=button, device_id=row[0], command_id=row[1],
                long_press_device_id=row[2], long_press_command_id=row[3])
    service("command_to_button", activity_id=act, button_id=MUTE, device_id=spk, command_id=c[3],
            long_press_device_id=dev, long_press_command_id=3)
    expect(state, "shared rows written", {**shared, MUTE: (spk, c[3], dev, 3)})

    call("command_device/delete", device_key=state["device_key"])
    time.sleep(4.0)
    buttons(state, "Wifi Device deleted")


def replace() -> None:
    state = load()
    act, spk, c, old = state["activity_id"], state["speaker"], state["cmds"], state["device_id"]
    current = row_of(state["device_key"])["wifi_commands"]
    current[0].update(hard_button="volup", button_leg="long", activities=[str(act)])
    current[1].update(hard_button="voldn", button_leg="short", activities=[str(act)])
    save_and_sync(state, current, "placed again")
    expect(state, "placed again", {VOL_UP: (spk, c[0], old, 1), VOL_DOWN: (old, 2, spk, c[2])})
    edit_device(state, lambda entry: next(r for r in entry["commands"] if int(r["command_id"]) == 3).update(name="BB Elsewhere"))
    current = row_of(state["device_key"])["wifi_commands"]
    current[2]["name"] = "BB Third"
    save_and_sync(state, current, "replaced")
    state["device_id"] = new = int(row_of(state["device_key"])["deployed_device_id"])
    STATE.write_text(json.dumps(state), encoding="utf-8")
    check("a new device took the old one's place", new != old, f"{old} -> {new}")
    expect(state, "replaced", {VOL_UP: (spk, c[0], new, 1), VOL_DOWN: (new, 2, spk, c[2])})


def picker() -> None:
    """The deployed card: the third command onto the long press SPEAKER has
    on Volume down, in the temporary activity only, then a Sync."""

    from journeys import ui
    from playwright.sync_api import sync_playwright

    state = load()
    act, spk, c, dev = state["activity_id"], state["speaker"], state["cmds"], state["device_id"]
    speaker = next(d for d in structural()["devices"] if int(d["device"]["device_id"]) == spk)
    taken = next(r["name"] for r in speaker["commands"] if int(r["command_id"]) == c[2])
    with sync_playwright() as pw:
        browser, ctx = ui.new_context(pw)
        page = ctx.new_page()
        page.set_default_timeout(15000)
        page.set_viewport_size({"width": 1200, "height": 900})
        page.goto(ha_bench.BASE_URL + "/sofabaton-x/control-panel", wait_until="domcontentloaded")
        page.locator("sofabaton-x-panel").wait_for(timeout=30000)
        ui.open_panel(page, hub, "Automation", None)
        section = page.locator("sofabaton-x-panel sofabaton-control-panel .secondary-tab-btn", has_text="Wifi Commands").first
        section.wait_for()
        section.click()
        tab = page.locator("sofabaton-x-panel sofabaton-control-panel sofabaton-wifi-commands-tab")
        tab.locator(".device-card", has_text=DEV_NAME).first.click()
        tab.locator(".wm-row", has_text="BB Third").first.click()
        tab.locator("ha-switch").first.click()  # favorite on: the activities show
        for chip in tab.locator(".wm-act").all():
            if (chip.get_attribute("aria-pressed") == "true") != (ACT_NAME in chip.inner_text()):
                chip.click()
        tab.locator("ha-switch").first.click()  # and off again
        page.wait_for_timeout(500)
        tab.locator(".wm-button-field").click()
        keys = tab.locator(".wm-button-dialog")
        lines = {}
        for key in ("volup", "voldn", "mute"):
            keys.locator(f'.wm-key[data-key="{key}"]').click()
            page.wait_for_timeout(150)
            lines[key] = [text.replace("\n", ": ") for text in keys.locator(".wm-press").all_inner_texts()]
        print("     picker:", json.dumps(lines))
        check("picker: the free press is called free", all("Free" in line for line in lines["mute"]), str(lines["mute"]))
        check("picker: SPEAKER's press is named", f"{taken} on {SPEAKER} in {ACT_NAME}" in " ".join(lines["voldn"]), str(lines["voldn"]))
        keys.locator('.wm-key[data-key="voldn"]').click()
        keys.locator('[data-leg="long"]').click()
        keys.get_by_role("button", name="Use this button").click()
        note = " ".join(tab.locator(".wm-remote-box .wm-warn").all_inner_texts())
        check("dialog: says what it replaces", f"Replaces {taken} on {SPEAKER} in {ACT_NAME}" in note, note)
        tab.locator("[role=dialog] .dialog-btn-primary", has_text="Save").click()
        tab.locator(".wm-button-field").wait_for(state="detached")
        browser.close()
    commands = row_of(state["device_key"])["wifi_commands"]
    third = next(r for r in commands if r["name"] == "BB Third")
    placed = (third["hard_button"], third["button_leg"], [str(a) for a in third["activities"]])
    if not check("saved: in the temporary activity only", placed == ("voldn", "long", [str(act)]), str(placed)):
        return
    save_and_sync(state, commands, "picked")
    expect(state, "picked", {VOL_UP: (spk, c[0], dev, 1), VOL_DOWN: (dev, 2, dev, 3)})


def cleanup() -> None:
    state = load()
    for row in rows():
        if row.get("device_name") == DEV_NAME:
            call("command_device/delete", device_key=row["device_key"])
    time.sleep(3.0)
    if any(a["device"].get("name") == ACT_NAME for a in structural()["activities"]):
        call("activity/delete", activity_id=state["activity_id"])
        time.sleep(3.0)
    after = json.loads(json.dumps(summary(structural())))
    for part in ("devices", "activities"):
        old, new = state["before"][part], after[part]
        diff = {k: (old.get(k), new.get(k)) for k in {*old, *new} if old.get(k) != new.get(k)}
        check(f"{part} as before", not diff, json.dumps(diff)[:600])


try:
    {"setup": setup, "sync": sync, "facts": facts, "replace": replace, "picker": picker, "cleanup": cleanup}[sys.argv[1]]()
finally:
    ws.close()
sys.exit(0 if all(r["ok"] for r in tally.rows) else 1)
