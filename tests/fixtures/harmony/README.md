# Harmony stock corpus (synthetic)

Test input for the Harmony import (plan: `docs/internal/harmony-import-plan.md`,
phase H0). It imitates what a Logitech Harmony Hub stores and what users hold as
backups, without anyone's real backup.

Everything except this README is generated:

```powershell
.venv-py313\Scripts\python scripts\harmony\build_mock_corpus.py
```

`tests/test_harmony_corpus.py` fails when a file is stale, so edit the generator,
never the JSON. `.gitattributes` marks this folder `-text`: the bytes are exact on
every checkout.

## Provenance

- No value comes from a user backup or Melodious. From the Harmony IR archive
  come only structural facts that `scripts/harmony/archive_stats.py` measured:
  - the `Roku IP` / `Sonos IP` keycode shape, and that command names differ
    from the key they send (`OK` = `Select`, `Stop` = `Pause`);
  - that cycle-only devices list inputs without commands plus a `next`
    action.
- **Shapes** follow public, MIT-licensed descriptions: harmony-ng's
  `tools/migrate_hub_configs.py`, and harmony-explorations' Logitech data model
  (`entities.md`, `devices-and-infrared.md`). Melodious fixtures were read for
  shape only.
- **IR codes** are derived from public protocol numbers (device, subdevice,
  function) in Logitech's notation. A keycode value holds the frame's bits in
  send order, most significant digit first (the definitions' IRP says `msb`). The
  known-code test anchors this: Samsung power `E0E040BF`, LG power `20DF10EF`,
  Sony power `A90`, Sony Blu-ray power `A8B47`.
- **Addresses** are documentation addresses (192.0.2.0/24). MACs, USNs and ids are
  invented.

## Layout

| Path | Content |
|---|---|
| `household/resources/` | a realistic hub: DeviceList (14 devices), FunctionList, ProtocolList (2 imported mock protocols), ActivityList (empty), MapList (empty), AutomationConfig (Hue bridge with 4 lights and 2 scenes, plus a SmartThings gateway) |
| `edge-limits/resources/` | 300 commands on one device; long, non-ASCII, case-colliding and duplicate names; 40 inputs |
| `edge-malformed/resources/` | corrupted keycodes (the forms the IR archive reports), a broken raw code, commands without a code, transport 4 (HDMI-CEC), numbers as strings, a missing name, a missing `Commands` key, two devices with one name, a power step naming no command |
| `edge-empty/resources/` | a hub with no devices and no AutomationConfig |
| `containers/melodious-owner-bundle-v2.json`, `-v3.json` | household wrapped as a Melodious owner bundle; v3 adds a base64 PNG and account files |
| `containers/harmony-ng-stock-backup.tar` | household as a stock `/data` + `/cache` tar, relative member names |
| `containers/harmony-ng-stock-backup.tar.gz` | the same with absolute member names (`/data/resources/...`) |
| `containers/malicious-traversal.tar` | `../` members and a `DeviceList.json` that is a symlink to `/etc/passwd`: an importer must read nothing and report no device list |
| `expected.json` | the outcome per device, command, power sequence and input, the Hue expectation, the container formats and the canary list |

## The household

| Device | Transport | What it exercises |
|---|---|---|
| Living Room TV (Samsung) | 1 | Samsung 32 Bit (NECx); discrete power with `PowerOnDelay` 6000; `PressMinRepeats` 2; direct inputs, a doubled input, and multi-step inputs (`Exit, Exit, InputTv`; `Exit, delay, Home`); a learned code the hub recognised; numbers 0-9 for key bindings |
| AV Receiver (Denon) | 1 | Sharp 15 Bit 2 (Denon, two-frame keycode); power on `PowerOn, delay 1500, InputTv`; power off with a 500 ms press |
| Old Receiver (Onkyo) | 1 | Toshiba 32 Bit (NEC1); toggle-only power; three learned `Raw` codes (compact, dashed, lowercase digits) |
| Blu-ray (Sony) | 1 | Sony 20 Bit |
| Kitchen TV (Sony) | 1 | Sony 12 Bit; cycle-only inputs (`InputType` 2, inputs without commands, `NextActions` = `Input`): skipped until plan U10 |
| Philips Amp | 1 | RC5 with a toggle bit |
| Media Box (Acme) | 1 | codes in the two protocols of ProtocolList.json (`Mock 16 Bit`, `Mock 12 Bit Toggle`) |
| Projector (3B Technology) | 1 | a protocol with no standard mapping and no definition: "learn this button" |
| Shield (NVIDIA) | 32 | Bluetooth only: skipped |
| Bedroom TV (LG) | 33 | IR + Bluetooth keyboard: IR kept, HID dropped |
| Roku Express | 64 | `Roku IP` keycodes, names that differ from their key (`OK` = `Select`, `Exit` = `Home`, `Pause` = `Play`, `Sleep` = `PowerOff`); `AutoDetectedDevice.USN`, no IP |
| Sonos | 64 | `Sonos IP` keycodes (`Stop` = `Pause`, `InputOptical` = `localInput`); USN, no IP |
| Garage Door (ATI) | 1 | 433 MHz `ATI 21 Bit` only: nothing importable |
| Soundbar (Yamaha) | 1 | `IsPowerAlwaysOn`; a JVC command |

## Outcome vocabulary (`expected.json`)

Devices:
- **imported:** `ir`, `network:roku`, `network:sonos`;
- **skipped:** `skip:bluetooth_only`, `skip:unsupported_transport`,
  `skip:no_importable_commands`.

The AutomationConfig (Harmony's Hue automation) is there because real backups
carry it with a key; the reader does not open it, and its `hue` expectation is
kept only as a record of the mock.

Commands:
- **IR, rendered:** `ir:builtin` (a built-in definition renders it; carries `standard`, `D`, `S`,
  `F`), `ir:protocol_list` (rendered from the user's ProtocolList), `ir:raw`
  (carries `carrier_hz` and `timings_us`);
- **network:** `network:roku`, `network:sonos`;
- **not imported:** `unrenderable:unknown_protocol`, `drop:bluetooth`, `drop:rf`,
  `drop:unsupported_transport`, `malformed:keycode`, `malformed:raw`,
  `skip:no_code`.

Power `style`: `discrete`, `toggle`, `always_on`, `none`, `unavailable`. Steps
are `{command, press_ms?}` or `{delay_ms}`, in Harmony's units. Converting them
to the hub's 0.5 s steps is the importer's job.

Inputs: `direct`, `last_command` (with the `dropped` steps), `skip:cycle`.

Policy items carry a `note` instead of a hard value: name fitting, the command
cap and the input limit. H3 decided them: `lib/harmony_import.py` and its tests
(`tests/lib/test_harmony_import.py`) hold the rules.

## Canaries

`expected.json` lists seven `CANARY-` strings planted where real backups keep
secrets:
- the Wi-Fi passphrase;
- the MQTT password;
- the account token;
- the Hue app key (`gateways.*.secret`);
- the SmartThings secret;
- a Bluetooth link key;
- an SSH host key.

An importer's bundle, report and logs must contain none of them.

## Differential check against harmony-ng

```powershell
.venv-py313\Scripts\python scripts\harmony\harmony_ng_diff.py --verbose
```

The script fetches harmony-ng's `migrate_hub_configs.py` at a pinned commit
(`fef4c2156f3c`, 2026-12-16). It refuses the file unless the SHA-256 matches,
then runs it isolated on the four scenarios and the `.tar.gz`. It compares
harmony-ng's output with `expected.json`:
- device kind;
- the commands read on the device's transport, and their code text;
- power, power-on delay and power timing;
- inputs and input count;
- repeat count and name.

Aspects after `kind` are compared only where both sides agree on the kind.
Its `KNOWN_DIFFERENCES` table lists each deliberate difference with its
reason. The check fails on any other difference, on a listed difference that
no longer occurs, and when the `.tar.gz` reads differently from the household
directory. `--tool PATH` runs a local copy, which is still hash-checked.
`--out DIR` keeps harmony-ng's output and warnings. It needs Python 3.13 and
is not part of CI; `tests/test_harmony_corpus.py` keeps it in step with the
corpus offline.

Result at `fef4c2156f3c`: 104 aspects agree, 10 differences are known, none
are unexpected or stale. Every IR code comes back from harmony-ng byte for
byte. Its warnings agree with `expected.json`:
- multi-step inputs take their last command;
- `InputType` 4 inputs are skipped;
- the IR+BT TV loses its HID command;
- transport 4 is unsupported;
- the missing power step is reported.

The deliberate differences:

| Device / aspect | harmony-ng | Corpus |
|---|---|---|
| Roku Express, Sonos / kind | "unsupported stock transport 64, migrated as IR", every command dropped | network devices |
| AV Receiver / power timing | delay action in `PowerOn, delay 1500, InputTv` dropped; the off press's `Duration` 500 read as a delay | delay kept; `Duration` is the press length (plan U9) |
| Projector / power | rendered (it bundles Logitech's 684 definitions) | unavailable: "learn this button" (plan D1) |
| Garage Door / kind | kept as an IR device | skipped: RF only |
| Matrix Switch / input count | 32 (its cap) | 40; the hub's limit is a pending policy |
| Corrupt Codes / power | keeps the step naming no command, with a warning | drops it |
| HDMI-CEC Only / kind | migrated as IR | skipped: transport 4 |
| Stringly Typed / repeat count | dropped (`"3"` is not an int) | 3 |
| No Commands Key / kind | an empty IR device | skipped: nothing importable |

harmony-ng's empty power sequences on a toggle-only device (its runtime falls
back to `PowerToggle`) read as the `toggle` style, so they are no difference.

Its CLI reads `.tar.gz` only, while its root tools write plain `.tar`; the
importer reads both.
