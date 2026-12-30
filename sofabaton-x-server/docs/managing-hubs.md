# Managing your hubs

Open `http://<server>:8480/` and select a hub in the picker at the top.
If you have not added a hub yet, follow [Getting started](getting-started.md).

[Edit configuration](#edit-devices-and-activities) ·
[Back up and restore](#back-up-and-restore) · [Web remote](web-remote.md) ·
[Wifi Commands](#wifi-commands) · [Hub and server settings](#hub-and-server-settings)

## Edit devices and activities

Open **Hub → Devices** or **Hub → Activities** and choose an entry.
The panel reads from its cached copy of the hub configuration. Use the
row's refresh action, or **Refresh all**, when you need a fresh read,
especially after editing in the official app.

In a device, you can edit its name, commands and payloads, button
assignments, power behavior and inputs, and change the order its commands
are listed in: drag a command by its handle, or select the handle and use
the up and down arrow keys. The physical remote, the official app and the
web remote's Device mode follow that order. In an activity, you can edit its
devices, favorites, buttons, macros, power sequences and inputs.

1. Refresh the entry if needed, then open its editor.
2. Make your changes in the draft.
3. Review the changes and choose **Sync to Hub**.
4. Wait for the operation to finish. Allow the physical remote to
   synchronize before testing its updated configuration.

In an activity’s **Shortcuts** editor, use **Copy** to add missing favorites
and macros from another activity. Existing shortcuts are kept; review the
draft and sync it to apply the additions. The same operation is available
when editing a backup, where it changes only the loaded document.

Deleting a command also removes its references on the hub. Assigning a
command to an occupied button can replace that button's existing assignment.

The official app and the server take turns controlling the hub. Close
the app before synchronizing; the panel prevents competing writes while
the app or another hub operation owns control.

A hub that moves to another IP address (a new DHCP lease) does not need
to be re-added: the server follows its mDNS advertisement, updates the
address shown in the picker and reconnects. Hubs registered by address
before their first connection are followed only once the server has
learned their MAC (the first successful connection does that).

### Hub firmware

The panel checks the hub's reported firmware before opening device and
activity editors, Wifi Commands or Backup. Below the supported floor,
these views show an update notice. Older firmware can acknowledge a
configuration write without saving it; update through the official
Sofabaton app before editing.

For this release, the supported floors are X1 **17**, X1S **5** and X2
**5**; the recommended versions are X1 **17**, X1S **5** and X2 **8**.
Being below the recommended version alone does not block the views.
These are the integer firmware versions reported by the hub.

An unknown model or firmware does not trigger the block. API integrations
must handle the firmware verdict themselves; see
[firmware status](api-reference.md#firmware-status).

### Where changes are saved

| Change | When it takes effect | Where it is kept |
| --- | --- | --- |
| A live device or activity draft | **Sync to Hub** writes the reviewed changes | The hub after synchronization; an unsynced draft is not a backup |
| Web remote layout | **Save** in **Remote → Layout** | The server's data directory, per hub; reload other open web remotes to pick it up |
| An edited backup | Download the edited file; use **Restore** to apply it | Your downloaded file; editing it does not change the live hub |
| Server listener ports | Restart the server after saving | Server settings; command-line and environment overrides take priority |
| Access (account, tokens, allowed origins) | At once | `auth.json` and `server.json` in the server's data directory |
| Panel-managed MQTT broker | **Save** reconnects with the new settings; **Test connection** saves nothing | `mqtt.json` in the data directory, including the password in plain text |

The hub pushes configuration changes to its physical remotes. If a remote
missed an update, open **Hub settings** from the cog menu and use
**Sync remote** after the current operation has finished. This asks the
physical remote to synchronize; it does not save an unfinished editor draft.

### If a change is interrupted

The bottom status bar shows the active operation on one line; hover over
truncated text to read it in full. Persistent notices can be dismissed by
clicking their text, or by focusing the notice and pressing Enter or Space.
The bar has no separate **Cancel** or **Dismiss** button. Integrations can
cancel supported jobs through the [job API](api-reference.md#jobs).

A failed or cancelled operation may have already changed part of the hub.
Read the reported outcome, then refresh and inspect the affected
configuration before retrying. **Resume** is available for some stopped
operations, but uncertain creates can be repeated; it is not a guarantee
that no duplicate will be made. Abrupt server restarts do not automatically
resume interrupted writes.

For the precise limits and retained records, see
[recovery and retention](api-reference.md#recovery-and-retention).

## Back up and restore

### Save a backup

Open **Backup → Make**, choose **Entire hub** or **Selected devices**, and
select **Start backup**. When it finishes, choose **Download backup** and
keep the file. A whole-hub backup includes activities, devices and command
payloads needed for restore.

Download promptly: the bundle is available for five minutes, or until
another backup starts on the same hub, it is discarded, or the server
restarts. **The server does not keep a backup archive.** Its persistent
cache and saved server settings are not a restorable hub backup.

If you see **Backup incomplete**, check the list of commands by device.
The backup can contain their names and IDs even though the hub did not
return the data needed to restore them. Restore skips affected IR commands.
Missing data for RF or Wifi devices can prevent the whole selection from
being restored. Choose **Complete**, then **Start backup** to try again.
Get a complete backup before erasing any devices.

### Edit a backup file

Open **Backup → Edit** and choose a backup file. Edit its devices,
activities, commands, payloads, buttons, order or hub name, then download
the edited result. This work stays in the browser and does not write to
the live hub. The loaded file is kept in the browser for an hour; download
your changes before leaving or reloading the page.

### Restore devices or activities

Open **Backup → Restore**, choose your backup file and select the devices
and activities to restore. Selecting an activity brings along the devices
it requires. Review the selection before choosing **Start restore**.

**Erase existing devices and activities** removes the hub's current
configuration before rebuilding it. Choose it only when you intend to
replace that configuration, and save a current backup first. A failed
restore can leave partial results, including an erased hub if erasure
succeeded before rebuilding failed. Inspect the outcome before retrying.

### Import from Harmony (Beta)

Open **Backup → Restore** and choose a Logitech Harmony Hub backup, with the
same file picker as for a Sofabaton backup. The Sofabaton server discards the
uploaded copy, ignores Wifi passwords and account keys and keeps the extracted
device data in a temporary session for up to 15 minutes.

The devices appear in the list of items to restore, converted for the selected
hub model. Check the command counts, and open a device's details for its
button assignments and omissions. The importer assigns recognized commands to
Sofabaton buttons and skips custom Harmony layouts and activities.

Switching to a different hub model converts the file again. If that fails,
choose **Retry** before restoring.

Roku and Sonos devices stay out of the restore until they have an address.
Choose **Add address** on the device. If **Find on network** is available, it
looks up the device using the network identifier in your backup and applies a
match automatically. If the button is missing or the lookup finds no match,
enter the device's IPv4 address and choose **Use address**.

To continue without a device, leave its address empty. An address that you
typed but didn't apply holds up the restore. If the backup lacks the Sonos
speaker identifier, an IPv4 address can enable playback commands but can't
restore the TV input.

Harmony's Philips Hue lights aren't imported. Add the Hue bridge in the
Sofabaton app.

A Harmony restore keeps existing devices and activities. Deselect previously
imported devices to avoid duplicates before choosing **Start restore**.
Recreate activities under **Hub → Activities → Add activity**.

For REST clients, use `account.needs[].id` from the conversion response as
the key in `answers`, for example `{"ip:device:70000011":{"ip":"192.0.2.5"}}`.
If `ssdp_target` is set, you can also send the same ID as `target_id` to
`POST /harmony/discover`. A null `match` means the device didn't reply.
Pass a matching IPv4 address in `answers` on the next conversion.

See [Import from Harmony](../../docs/backup.md#-import-from-harmony-beta)
for file formats, what comes over and troubleshooting. If you need help,
review **Copy diagnostic report** output before sharing. It includes makes,
models, types and protocol names and omits user-assigned names, command
codes and network addresses.

## Wifi Commands

Wifi Commands lets selected physical remote buttons deliver events to an
integration. The hub does not report ordinary IR or Bluetooth button
presses. A managed **Wifi Device** provides ten command slots you can
place on buttons, favorites or in activity behavior.

1. Open **Wifi Commands → Wifi Devices** and choose **Add**. This deploys
   an empty device immediately and opens its editor.
2. Give the device and its command slots useful names. A fresh slot shows
   **Make Command**.
3. Choose each command's physical button, long press, favorite and
   activities as needed. You can also configure power and input roles.
4. Review the draft and choose **Sync to Hub**.
5. Let the physical remote synchronize, then select the activity and press
   the assigned button. The corresponding device row and command tile
   light up in the panel when the event arrives.

Within one Wifi Device, only one slot can use a physical button. If you
move a button to another slot, the original slot loses it in **all** its
activities, including its long press if enabled. This also applies when
you select different activities for the new slot. Check the warning before
saving the slot. The hub changes when you choose **Sync to Hub**.

Across Wifi Devices, a button normally changes hands only in the activities
the two slots share. A slot that is also a favorite uses the same activity
list for both. It keeps the favorite and loses the button in all its
activities. The dialog names the additional activities.

An integration must receive the event and run the action in your
automation platform. Creating a Wifi Device alone does not create that
automation. See the [Hubitat example](../examples/hubitat/README.md) or
[Build an integration](first-integration.md#5-add-remote-button-automation-triggers).

HTTP delivery works on all supported hub models and needs the hub to
reach the server's callback listener, normally TCP **8060**. X1 always
uses 8060. X2 can use MQTT when the server is configured with the same
broker as the hub in the official app. Set it in **Server settings →
MQTT broker**, or use [startup settings](running-server.md#settings).

Choose **Apple Home** (beta) as the device type to make its ten commands
buttons in Apple Home as well, for Apple Home automations. The server then
picks how presses reach it. See [Apple Home](apple-home.md#wifi-commands-as-buttons).

You can manage up to five Wifi Devices per hub, including the legacy
callback device used by the Hubitat example. A device missing from the
hub shows **Missing from hub** and offers **Redeploy**. For HTTP devices,
check the destination shown below the slots if the server's address has
changed or presses do not arrive.

Server-managed Wifi Devices and those created by the Home Assistant
integration belong to their respective systems; moving a hub between
them does not transfer the devices' automation behavior. See the
[Wifi Commands reference](api-reference.md#wifi-commands) for transport,
binding and model-specific details.

## Hub and server settings

Register hubs through the **hub picker** at the top of the panel: it
lists registered hubs and hubs discovered on the LAN. **Add** a
discovered hub, or choose **Add by address…** to enter the physical
hub's IP. If a hub is missing, make sure the official app is fully closed
everywhere and scan again. A registered hub whose address changes later
(a new DHCP lease) is followed automatically: the server matches the
advertisement by MAC, updates the registration and reconnects, which
needs mDNS to reach the server, the same as discovery.

Use the hub picker's **⋯** menu to enable, disable or remove a registered
hub, or retry a failed start. **Hub settings** in the cog menu shows the
selected hub's details and connection state. Removing a registration
forgets the server's cached state and saved web remote layout; it is
different from erasing the hub's devices and activities.

**Turn app proxy off** in **Hub settings** stops offering that hub to the
official Sofabaton app while the server keeps controlling it; **Turn app
proxy on** offers it again. The choice is kept per hub. An app that is
already connected stays until it disconnects. With the proxy off for
every hub, the server stops listening for the app altogether (its UDP
discovery port, 8102 by default, is closed).

**Hub settings → Apple Home** (beta) shows the selected hub in Apple Home
as a TV, with its activities as inputs. It is off until you turn it on; see
[Apple Home](apple-home.md).

**Server IP address** in **Hub settings** is the address of the server the
hub is told to connect back to. The server chooses it: normally the address
the operating system routes to the hub with, or, when that address is not on
the hub's subnet while another address of the server is, that other one. On
a server with one network interface there is nothing to set. To override the
choice, type an IPv4 address and save; the field then reads **manual**.
Clear the field and save to return to **automatic**. The change applies to
the next connection attempt, so a connected hub stays connected. Callback
devices use this address too, unless `--callback-host` is set.

**Server settings** in the cog menu shows server status and listener
settings. Port changes apply after restarting the server. Values supplied
through environment variables or command-line flags are pinned and must
be changed there. See [Running the server](running-server.md).

**Server settings → Access** sets up the admin account, so only people
who sign in, and integrations with a token, can change your hubs and
settings. It also changes the password, creates and revokes tokens,
signs out other browsers and lists the browser origins allowed to call
the server from another page. See [Security](running-server.md#security).

**Server settings → MQTT broker** lets the signed-in admin enter the
broker address, credentials and optional TLS settings. Use **Test connection**,
then **Save** to apply them immediately. The test checks the server's
connection; the hub must also be configured for that broker in the
official app. Startup flags or environment variables make this page
read-only. Removing the broker stops presses from existing MQTT Wifi
Devices without deleting them. See [broker settings and password storage](running-server.md#settings).

The **Server** tab holds the update check. **Check for updates** asks PyPI
once whether a newer server release exists; **Automatically check once a
day** keeps doing so. A found update shows as a dot on the cog menu with
links to the release notes and upgrade steps. Nothing is installed for
you, and nothing about your installation is sent; see
[Update check](running-server.md#update-check).

For diagnosis or integration development, open **Debug → Event stream**
to inspect live events, or **Debug → API console** to make API requests
and follow their progress. Neither is needed for everyday hub management.
