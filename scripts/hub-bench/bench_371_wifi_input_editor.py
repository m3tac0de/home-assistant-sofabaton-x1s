"""bench_371: a Wifi Device's input, set in the activity editor (X1S).

An input is no longer an option of a Wifi command: the activity editor sets
it, and a Wifi Commands Sync leaves it alone. Runs through the deployed Home
Assistant; the working copy's card files are swapped in for the test browser
only, unless ``--deployed`` asks for the card Home Assistant serves.

    setup    a temporary activity and a temporary Wifi Device with a power
             pair and three plain commands, synced (a create);
    ui       the working copy's activity editor: Add device lists the Wifi
             Device and not the Wifi Events device, Set input picks one of
             its commands, Sync; read back from the hub;
    syncs    Wifi Commands Syncs around that input: a rename and an added
             command, then a second input, then removing the first one (still
             listed, no longer selected). Dumps the live reads after each;
    mixed    after ui: a favorite and a button of the same Wifi Device in that
             activity, then a rename; removing the selected input (kept, with
             the reason); start and stop of the activity, if the hub is
             Powered Off;
    replace  a command renamed on the hub, so the next Sync makes a new
             device: input, favorite, button and kept command come along;
    cleanup  both temporary items deleted, the rest as before.

Usage:
    .venv-bench\\Scripts\\python.exe scripts\\hub-bench\\bench_371_wifi_input_editor.py <stage> [--deployed]
"""

from __future__ import annotations

import copy
import json
import re
import sys
import time
from pathlib import Path

import ha_bench
from journeys import ui
from journeys.actions import ui_editor as ed
from playwright.sync_api import sync_playwright

DOMAIN = ha_bench.DOMAIN
DEV_NAME, ACT_NAME = "BI Device", "BI Activity"
DEPLOYED = "--deployed" in sys.argv
OUT = Path(__file__).resolve().parent / "out"
STATE = OUT / "bench_371_state.json"
tally = ha_bench.Tally("bench_371")
check = tally.check
ws = ha_bench.HaWs()
hub = ha_bench.resolve_hub(ws, "x1s")
ENTRY = hub.entry_id


def call(op: str, timeout: float = 900.0, **fields):
    deadline = time.time() + 400
    while True:
        res, _ = ws.call({"type": f"{DOMAIN}/{op}", "entry_id": ENTRY, **fields}, timeout=timeout)
        if res.get("success"):
            return res.get("result")
        # The hub refuses writes while it updates its physical remote.
        if (res.get("error") or {}).get("code") not in ("busy", "remote_syncing") or time.time() > deadline:
            raise RuntimeError(f"{op} failed: {res.get('error')}")
        time.sleep(3.0)


def rows() -> list[dict]:
    listing = call("command_devices/list")
    return (listing.get("devices") if isinstance(listing, dict) else listing) or []


def row_of(key: str) -> dict:
    return next(r for r in rows() if r.get("device_key") == key)


def command(name: str) -> dict:
    return {"name": name, "action": {"action": "perform-action"}, "add_as_favorite": False, "activities": [],
            "hard_button": "", "button_leg": "short", "input_activity_id": ""}


def save(key: str, commands: list[dict]) -> None:
    call("command_config/set_model", device_key=key, commands=commands, power_on_command_id=1, power_off_command_id=2)


def sync(key: str, tag: str) -> dict:
    started = time.time()
    result = call("command_sync/run", device_key=key) or {}
    progress = call("command_sync/progress", device_key=key) or {}
    inner = progress.get("progress") or progress
    check(f"{tag}: sync finished", str(inner.get("status")) == "success",
          f"{inner.get('message')} in {time.time() - started:.0f} s; kept={result.get('kept_records')}")
    return result


def bundle(state: dict) -> dict:
    if state.get("device_id"):
        call("persistent_cache/refresh", kind="device", target_id=state["device_id"])
    call("persistent_cache/refresh", kind="activity", target_id=state["activity_id"])
    return call("cache/structural_bundle")["bundle"]


def summary(b: dict) -> dict:
    return {
        "devices": {str(d["device"]["device_id"]): [d["device"].get("name"), len(d.get("commands") or [])] for d in b["devices"]},
        "activities": {
            str(a["device"]["device_id"]): [
                a["device"].get("name"), sorted(a.get("referenced_source_device_ids") or []),
                [(f.get("device_id"), f.get("command_id")) for f in a.get("favorite_slots") or []],
                sorted((r.get("button_id"), r.get("device_id"), r.get("command_id")) for r in a.get("button_bindings") or []),
                [[(s.get("device_id"), s.get("command_id"), s.get("duration")) for s in m.get("steps") or []] for m in a.get("macros") or []],
            ] for a in b["activities"]},
    }


def live(b: dict, state: dict) -> tuple[dict[int, str], list[int], int]:
    """The device's records, its input list and the position the activity selects."""

    dev = next(d for d in b["devices"] if int(d["device"]["device_id"]) == state["device_id"])
    act = next(a for a in b["activities"] if int(a["device"]["device_id"]) == state["activity_id"])
    steps = [s for m in act.get("macros") or [] if int(m.get("button_id") or 0) == 198 for s in m.get("steps") or []]
    ordinal = next((int(s.get("duration") or 0) for s in steps
                    if int(s.get("device_id") or 0) == state["device_id"] and int(s.get("command_id") or 0) == 0xC5), 0)
    return (
        {int(c["command_id"]): str(c.get("name") or "") for c in dev.get("commands") or []},
        [int(e["command_id"]) for e in (dev.get("input_record") or {}).get("entries") or []],
        0 if ordinal == 0xFF else ordinal,
    )


def dump(b: dict, state: dict, stage: str) -> None:
    """What the working copy's Sync reads, for the offline half of the bench."""

    row = row_of(state["device_key"])
    (OUT / f"bench_371_{stage}.json").write_text(json.dumps({
        "state": state, "row": row, "config": call("command_config/get", device_key=state["device_key"]),
        "device": next(d for d in b["devices"] if int(d["device"]["device_id"]) == state["device_id"]),
        "activities": b["activities"],
    }), encoding="utf-8")


def setup() -> None:
    if any(r.get("device_name") == DEV_NAME for r in rows()):
        raise SystemExit(f"{DEV_NAME} already exists: run cleanup first")
    before = call("cache/structural_bundle")["bundle"]
    ids = {int(a["device"]["device_id"]) for a in before["activities"]}
    call("activity/create", name=ACT_NAME)
    after = call("cache/structural_bundle")["bundle"]
    act = next(int(a["device"]["device_id"]) for a in after["activities"] if int(a["device"]["device_id"]) not in ids)
    created = call("command_device/create", device_name=DEV_NAME)
    state = {"device_key": created["device_key"], "activity_id": act, "before": summary(before)}
    STATE.write_text(json.dumps(state), encoding="utf-8")
    save(state["device_key"], [command(n) for n in ("BI On", "BI Off", "BI HDMI 1", "BI HDMI 2", "BI Spare")])
    deploy()


def deploy() -> None:
    state = json.loads(STATE.read_text(encoding="utf-8"))
    act = state["activity_id"]
    sync(state["device_key"], "create")
    state["device_id"] = row_of(state["device_key"]).get("deployed_device_id")
    STATE.write_text(json.dumps(state), encoding="utf-8")
    records, inputs, ordinal = live(bundle(state), state)
    check("hub: five records, no inputs, activity without the device", (len(records), inputs, ordinal) == (5, [], 0),
          f"dev {state['device_id']} act {act}: {records} {inputs} {ordinal}")


def in_editor(state: dict, tag: str, pick: str, add: bool) -> None:
    with sync_playwright() as pw:
        browser, ctx = ui.new_context(pw)
        served = ui.serve_working_copy(ctx) if not DEPLOYED else None
        page = ctx.new_page()
        page.set_default_timeout(15000)
        errors: list[str] = []
        # Home Assistant's own app.js throws one while it loads, without our card too.
        page.on("pageerror", lambda e: None if "/frontend_latest/" in (e.stack or "") else errors.append(str(e)[:200]))
        page.goto(ha_bench.BASE_URL + "/sofabaton-x/control-panel", wait_until="domcontentloaded", timeout=60000)
        page.locator("sofabaton-x-panel").wait_for(timeout=30000)
        ui.open_panel(page, hub, "Hub", "Activities")
        ed.open_activity(page, ACT_NAME)
        if served is not None:
            check(f"{tag}: the working copy's card is what runs", "sidebar-panel.js" in served, str(sorted(served)))
        page.locator(f"{ed.E} .edit-selection-row", has_text="Power").first.click()
        page.locator(f"{ed.E} .add-member-btn").wait_for()
        if add:
            page.locator(f"{ed.E} .add-member-btn").click()
            select = page.locator(f"{ed.DIALOG} #sb-add-member-device")
            offered = [t.strip() for t in select.locator("option").all_inner_texts()]
            check(f"{tag}: Add device offers the Wifi Device, not Wifi Events",
                  DEV_NAME in offered and not any("Wifi Events" in o for o in offered), str(offered))
            select.select_option(label=DEV_NAME)
            page.screenshot(path=str(OUT / f"bench_371_{tag}_add.png"))
            page.locator(f"{ed.DIALOG} .dialog-btn-primary").first.click()
            page.wait_for_timeout(600)
        steps = page.locator(f"{ed.E} .quick-access-sortable-item")
        print("     steps:", [re.sub(r"\s+", " ", t).strip() for t in steps.all_inner_texts()], flush=True)
        page.screenshot(path=str(OUT / f"bench_371_{tag}_steps.png"))
        steps.filter(has=page.locator(".icon-btn[aria-label]", has=page.locator("ha-icon[icon='mdi:pencil']"))).filter(
            has_text=DEV_NAME).first.locator("ha-icon[icon='mdi:pencil']").click()
        page.locator(f"{ed.DIALOG} #sb-step-input").select_option(label=pick)
        page.screenshot(path=str(OUT / f"bench_371_{tag}_input.png"))
        page.locator(f"{ed.DIALOG} .dialog-btn-primary").first.click()
        page.wait_for_timeout(400)
        ed.back_to_activity(page, ACT_NAME)
        page.screenshot(path=str(OUT / f"bench_371_{tag}_activity.png"))
        page.locator(f"{ed.E} button", has_text="Sync").first.click()
        time.sleep(4.0)
        deadline = time.time() + 240
        while (call("backup/state") or {}).get("active_operation") and time.time() < deadline:
            time.sleep(2.0)
        page.wait_for_timeout(1500)
        page.screenshot(path=str(OUT / f"bench_371_{tag}_synced.png"))
        check(f"{tag}: no page errors", not errors, str(errors))
        browser.close()


def ui_stage() -> None:
    state = json.loads(STATE.read_text(encoding="utf-8"))
    in_editor(state, "first", "BI HDMI 2", add=True)
    b = bundle(state)
    records, inputs, ordinal = live(b, state)
    check("hub: the device lists BI HDMI 2 as its input and the activity selects it", (inputs, ordinal) == ([4], 1),
          f"{inputs} position {ordinal}")
    dump(b, state, "ui")


def syncs() -> None:
    state = json.loads(STATE.read_text(encoding="utf-8"))
    key = state["device_key"]
    current = row_of(key)["wifi_commands"]
    current[4]["name"] = "BI Renamed"
    save(key, [*current, command("BI Added")])
    sync(key, "rename and add")
    b = bundle(state)
    records, inputs, ordinal = live(b, state)
    check("the input is still there after a Sync", (inputs, ordinal) == ([4], 1), f"{inputs} position {ordinal}; {records}")
    dump(b, state, "renamed")

    in_editor(state, "second", "BI HDMI 1", add=False)
    records, inputs, ordinal = live(bundle(state), state)
    check("a second input is listed after the first and selected", (inputs, ordinal) == ([4, 3], 2), f"{inputs} position {ordinal}")

    save(key, [c for c in row_of(key)["wifi_commands"] if c["name"] != "BI HDMI 2"])
    sync(key, "remove the first input")
    b = bundle(state)
    records, inputs, ordinal = live(b, state)
    selected = inputs[ordinal - 1] if 0 < ordinal <= len(inputs) else None
    check("the record is gone and the activity still selects BI HDMI 1", 4 not in records and selected == 3,
          f"{records} inputs {inputs} position {ordinal}")
    dump(b, state, "removed")


def placed(b: dict, state: dict) -> tuple[list[int], list[tuple[int, int]]]:
    """The device's favorites and buttons in the activity."""

    act = next(a for a in b["activities"] if int(a["device"]["device_id"]) == state["activity_id"])
    dev = state["device_id"]
    return (
        sorted(int(f["command_id"]) for f in act.get("favorite_slots") or [] if int(f.get("device_id") or 0) == dev),
        sorted((int(r["button_id"]), int(r["command_id"])) for r in act.get("button_bindings") or []
               if int(r.get("device_id") or 0) == dev),
    )


def expect(state: dict, tag: str, *, inputs: list[int], position: int, favorites: list[int], buttons: int) -> dict:
    b = bundle(state)
    records, got_inputs, ordinal = live(b, state)
    favs, keys = placed(b, state)
    check(f"{tag}: input, favorite and button on the hub",
          (got_inputs, ordinal, favs, len(keys)) == (inputs, position, favorites, buttons),
          f"inputs {got_inputs} position {ordinal}, favorites {favs}, buttons {keys}, {records}")
    return b


def mixed() -> None:
    state = json.loads(STATE.read_text(encoding="utf-8"))
    key, act = state["device_key"], state["activity_id"]
    commands = row_of(key)["wifi_commands"]
    commands[4].update(add_as_favorite=True, hard_button="blue", activities=[str(act)])
    save(key, commands)
    sync(key, "favorite and button added")
    expect(state, "favorite and button added", inputs=[4], position=1, favorites=[5], buttons=1)

    # The deployed configuration now has the activity too: the case an
    # earlier build reset the input in.
    commands = row_of(key)["wifi_commands"]
    commands[0]["name"] = "BI Start"
    save(key, commands)
    sync(key, "rename")
    expect(state, "rename", inputs=[4], position=1, favorites=[5], buttons=1)
    start_stop(state, "in place")

    save(key, [c for c in row_of(key)["wifi_commands"] if c["name"] != "BI HDMI 2"])
    kept = sync(key, "remove the selected input").get("kept_records") or []
    check("the removed input is reported as kept, for this activity",
          [(k["command_id"], [(r["kind"], r["activity_id"]) for r in k["reasons"]]) for k in kept] == [(4, [("input", act)])], str(kept))
    b = expect(state, "remove the selected input", inputs=[4], position=1, favorites=[5], buttons=1)
    check("its record is still on the hub", 4 in live(b, state)[0], str(live(b, state)[0]))


def activity_select() -> tuple[str, str]:
    _, states, _ = ha_bench.rest("/api/states")
    states = states if isinstance(states, list) else json.loads(states)
    found = [s for s in states if s["entity_id"].startswith("select.") and ACT_NAME in (s["attributes"].get("options") or [])]
    if len(found) != 1:
        raise RuntimeError(f"activity select not found: {[s['entity_id'] for s in found]}")
    return found[0]["entity_id"], found[0]["state"]


def start_stop(state: dict, tag: str) -> None:
    """The input runs when the activity starts: only from Powered Off, so no
    other activity (and nothing it controls) is touched."""

    entity, current = activity_select()
    if current != "Powered Off":
        print(f"     {tag}: hub is on {current!r}, start/stop skipped", flush=True)
        return
    for option, wanted in ((ACT_NAME, ["BI Start", "BI HDMI 2"]), ("Powered Off", ["BI Off"])):
        # ws.call reopens an idle connection, which would lose a subscription.
        ws.call({"type": f"{DOMAIN}/control_panel/state"})
        sub = ws.subscribe({"type": f"{DOMAIN}/wifi_presses/subscribe", "entry_id": ENTRY})
        status, body, _ = ha_bench.rest("/api/services/select/select_option", {"entity_id": entity, "option": option})
        if status != 200:
            raise RuntimeError(f"select {option}: {status} {body}")
        ws.pump(20.0)
        got = [str(e.get("command_label")) for e in ws.events(sub) if int(e.get("device_id") or 0) == state["device_id"]]
        check(f"{tag}: {option} runs {' and '.join(wanted)}", got == wanted, str(got))


def replace() -> None:
    state = json.loads(STATE.read_text(encoding="utf-8"))
    key, old = state["device_key"], state["device_id"]
    before = bundle(state)
    edited = copy.deepcopy(before)
    dev = next(d for d in edited["devices"] if int(d["device"]["device_id"]) == old)
    next(c for c in dev["commands"] if int(c["command_id"]) == 3)["name"] = "BI Elsewhere"
    call("device/sync", device_id=old, baseline=before, edited=edited)
    time.sleep(3.0)
    while (call("backup/state") or {}).get("active_operation"):
        time.sleep(2.0)
    records, _, _ = live(bundle(state), state)
    if not check("a command was renamed on the hub itself", records.get(3) == "BI Elsewhere", str(records)):
        return
    commands = row_of(key)["wifi_commands"]
    commands[1]["name"] = "BI Stop"
    save(key, commands)
    kept = sync(key, "replacement").get("kept_records")
    state["device_id"] = row_of(key).get("deployed_device_id")
    STATE.write_text(json.dumps(state), encoding="utf-8")
    b = bundle(state)
    ids = [int(d["device"]["device_id"]) for d in b["devices"] if d["device"].get("name") == DEV_NAME]
    check("one new device took the old one's place", ids == [state["device_id"]] and ids != [old], f"{old} -> {ids}; kept={kept}")
    expect(state, "replacement", inputs=[4], position=1, favorites=[5], buttons=1)


def cleanup() -> None:
    state = json.loads(STATE.read_text(encoding="utf-8"))
    for row in rows():
        if row.get("device_name") == DEV_NAME:
            call("command_device/delete", device_key=row["device_key"])
    time.sleep(3.0)
    if any(a["device"].get("name") == ACT_NAME for a in call("cache/structural_bundle")["bundle"]["activities"]):
        call("activity/delete", activity_id=state["activity_id"])
        time.sleep(3.0)
    after = json.loads(json.dumps(summary(call("cache/structural_bundle")["bundle"])))
    for part in ("devices", "activities"):
        old, new = state["before"][part], after[part]
        diff = {k: (old.get(k), new.get(k)) for k in {*old, *new} if old.get(k) != new.get(k)}
        check(f"{part} as before", not diff, json.dumps(diff)[:600])


try:
    {"setup": setup, "deploy": deploy, "ui": ui_stage, "syncs": syncs, "mixed": mixed, "replace": replace,
     "cleanup": cleanup}[sys.argv[1]]()
finally:
    ws.close()
sys.exit(0 if all(r["ok"] for r in tally.rows) else 1)
