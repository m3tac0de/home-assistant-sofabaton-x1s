# Sofabaton Backup and Restore

Open **Sofabaton X → Control Panel → Backup** from the
[sidebar](sidebar.md) (0.7.0), or use the dashboard Control Panel card, to
create, edit, and restore local JSON backup files.

A backup contains hub configuration: Devices, Activities, commands and their
payloads, inputs, power sequences, button assignments, shortcuts, macros,
ordering, and related metadata. It does not capture runtime state such as which
Activity was running or whether a Device was powered on.

<img src="images/control-panel-backup-tab.png" alt="Sofabaton Control Panel Backup Make tab" width="500" />

## ◇ Before you start

- **Persistent cache must be enabled to make a backup.** The Control Panel uses the
  cached hub catalog to offer the available Devices and Activities.
- Backup, restore, and hub editing are unavailable while the Sofabaton app or
  another hub operation holds the connection.
- Keep the downloaded JSON file somewhere safe. The integration does not
  maintain a backup archive for you.

## ◇ Make a backup

Open **Backup → Make** and choose a scope:

- **Entire hub** — includes every Device and Activity.
- **Selected devices** — includes only the Devices you select and no
  Activities.

Use **Entire hub** if you may need to restore Activities later. Activities
depend on Devices and commands, so a complete hub backup is the safest recovery
point. Selected-Device backups are useful for archiving or copying individual
Devices.

Choose **Start backup** and follow the progress in the Control Panel. The job
runs in the integration backend, so it continues if you navigate elsewhere in
Home Assistant. Returning to the Control Panel reconnects to the active operation.

When the backup is ready, download it within **5 minutes**. That limit applies
only to the integration's temporary copy; the JSON file you downloaded does not
expire. If the temporary copy expires, create another backup.

Sometimes the hub leaves commands out when it sends a Device's commands. The
backup then asks for each missing command again, one at a time. A command that
still does not come through is named on the finished backup, by Device, and the
backup holds only its name. Start the backup again to try once more.

## ◇ Edit a backup

Open **Backup → Edit** and choose a backup file. Editing works on an in-memory
copy and does not change the hub.

| Area | What you can edit |
| --- | --- |
| Hub | Hub name and the order of Devices and Activities |
| Activities | Name, participating Devices, inputs, power sequences, button groups and bindings, shortcuts, and macros |
| Devices | Name, automatic power behavior, power sequences, commands and payloads, button assignments, and supported Wifi IP settings |

You can also remove Activities, Devices, commands, shortcuts, and macros. The
editor shows affected references and clears them from the loaded backup where
needed.

In an Activity’s **Shortcuts** editor, **Copy** adds missing favorites and
macros from another Activity in the loaded backup. Existing shortcuts are kept.

Choose **Download edited backup** to save your changes to a new JSON file.
Editing does not modify the original backup file or the hub.

> Deletions and a changed hub name reach the destination hub only through an
> erase-and-restore operation. A normal merge restore does not remove existing
> hub content.

For command payload fields and formats, see the
[command payload guide](command_payloads.md).

## ◇ Restore a backup

1. Open **Backup → Restore** and choose a full backup JSON file.
2. Select the Activities and Devices to restore.
3. Leave **Erase existing Devices and Activities** off for a merge, or enable it
   for a clean replacement.
4. Choose **Start restore** and follow the progress in the Control Panel.

Selecting an Activity automatically includes the Devices and linked Activities
it depends on.

**X2 Matter exception:** restoring a backup keeps the Matter device already on
the destination hub, even during erase-and-restore. The Matter button names and
button assignments recorded in the backup are not restored. Check and, if
needed, reconfigure them on the destination hub.

### Merge restore

Merge is the default. It adds the selected backup content alongside what is
already on the destination hub. Use it to import individual Devices or add
content without erasing the current configuration.

### Erase and restore

Enabling **Erase existing Devices and Activities** erases the destination hub's
Devices and Activities before restoring the selected items, except for its own
Matter device as described above. Use it when you want a clean rebuild.

Be careful when restoring only a subset: the hub is still erased first, and
only the selected backup items are then restored. The saved hub name is also
applied only in this mode.

Devices are restored before Activities. Activity references are remapped to the
new Device ids assigned by the destination hub.

## ◇ Import from Harmony (Beta)

**Backup → Restore → Import from Harmony** brings the devices from a Logitech
Harmony Hub backup to your Sofabaton hub: their IR codes, power sequences,
inputs and button assignments. Activities are not imported. Set them up again
on the Sofabaton remote; they depend on how you use the new remote anyway.

### Get a Harmony backup

The import reads these files:

- a stock hub backup from [harmony-ng](https://github.com/iranl/harmony-ng)
  (`.tar` or `.tar.gz`);
- an owner bundle from [Melodious](https://github.com/schlambos/harmony-hub-control)
  (`.json`);
- a Harmony `DeviceList.json`.

A Harmony backup can hold your Wifi password, account keys and the addresses
of devices on your network. The file is read on your Home Assistant, the
devices are taken from it, and the file itself is discarded. Passwords and
keys in it are never read, and the converted backup holds device data only.

### Import the devices

1. Open **Backup → Restore** and choose **Import from Harmony**.
2. Choose the Harmony backup file. It is converted for the hub selected in the
   Control Panel, so names, buttons and network control follow that hub's
   model. Switching hubs converts it again.
3. Review the result. The list shows how many commands came over per device,
   and **Details** lists what was left out and why.
4. Give the network devices what they need:
   - **Roku and Sonos:** choose **Find on network**. When the device from the
     backup answers, its address is filled in. Otherwise pick one of the
     devices found, or type its IP address.
   - **Philips Hue:** press the link button on the bridge, then choose
     **Pair** within 30 seconds. The key comes from this pairing, never from
     the backup.
   - **Denon, Marantz and Yamaha receivers** (X1S and X2): switch on control
     over the network to use the receiver's HTTP control instead of IR, then
     find or type its address. Denon and Marantz AVR-X models from 2016 on
     may need port 8080. Yamaha's network control works with MusicCast
     receivers.

   A device that still needs something is left out of this restore; the rest
   can go ahead.
5. Choose **Continue to restore**. The devices appear in the usual restore
   list. A Harmony import always merges: the devices are added next to what
   the hub already holds.
6. Choose **Start restore**.

### What comes over

- **IR devices** with their codes: the common protocols a Harmony Hub has
  built in, protocols stored in the backup, and learned codes.
- **Command names** as Harmony named them, shortened to the hub's 30
  characters. On an X1, accented letters are simplified and other symbols
  become spaces.
- **Power** on and off sequences, including Harmony's waits and power-on delay.
  A device that Harmony switched with one toggle command uses it for both.
- **Inputs** that Harmony selected with their own command, in Harmony's order.
- **Buttons**: volume, channel, direction, OK, menu, playback and colour keys
  are assigned for the Device, plus the X2's extra keys and number pad on an X2.
- **Roku, Sonos and Philips Hue** devices. A Hue bridge becomes one device with
  commands to switch all lights on and off, one per scene, and per light on,
  off, brighter and dimmer.

Left out, and listed in **Details**:

- Bluetooth devices and radio (RF) codes;
- codes in a format the import cannot read: teach these buttons in the Device
  editor after restoring;
- inputs that switch by cycling through the sources or by menu navigation:
  set these up after restoring;
- Sonos repeat, shuffle, crossfade and off;
- commands past the hub's 196 per device.

### After restoring

Try a few commands on the imported devices, their power on and off, and an input
or two. Imported devices have not been seen on as many hubs as the rest of
the integration, so a quick check catches surprises early.

Importing the same backup again, or importing it later for the network
devices, adds the devices a second time. Device names are not checked against
the hub's own devices, so remove or rename duplicates in the editor.

### Report a problem

Choose **Copy anonymous report** before restoring and paste it into a
[GitHub issue](https://github.com/m3tac0de/home-assistant-sofabaton-x1s/issues)
together with what went wrong. The report counts the devices, commands,
protocols, power and input styles, and names the devices' makers, models and
types. It holds no names you gave things, no codes and no addresses.

## ◇ Compatibility

The source hub model is stored in the backup. Restoring to the same model or a
newer model is supported; restoring to an older model is blocked.

| Backup source | Supported destination hubs |
| --- | --- |
| X1 | X1, X1S, X2 |
| X1S | X1S, X2 |
| X2 | X2 |

This compares the hub model family, not its firmware build number.

Restore also requires the exact backup schema version supported by the installed
integration. Older or newer schema versions are rejected; there is no automatic
migration. Only full backup bundles can be edited or restored—structural cache
bundles do not contain command payloads and are rejected.

## ◇ Failure behavior

If an erase fails, restore stops before writing backup content. Once Device or
Activity restoration has begun, however, there is no automatic rollback. If a
later step fails, anything already restored remains on the hub and the progress
result identifies where the failure occurred.

Keep the source backup until you have verified the restored hub. After a partial
failure, you can retry the missing content or run an erase-and-restore again for
a clean rebuild.

## ◇ Advanced JSON editing

The Control Panel editor is the recommended way to modify a backup. Manual JSON editing
is possible, but changing ids, required fields, or the bundle structure can make
the file invalid.

Command payloads use `restore_data.data_hex` and, when supported, a structured
`restore_data.decoded` block. See the
[command payload guide](command_payloads.md#-payloads-in-backups) before editing
those fields by hand.

## ◇ Related documentation

- [Command payloads](command_payloads.md)
- [Managing your hubs](../sofabaton-x-server/docs/managing-hubs.md#import-from-harmony-beta) on sofabaton-x-server
- [Home Assistant Action reference](actions.md)
