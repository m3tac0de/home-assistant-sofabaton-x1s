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

If you see **Backup incomplete**, check the list of commands by device.
The backup can contain their names and IDs even though the hub did not
return the data needed to restore them. Restore skips affected IR commands.
Missing data for RF or Wifi devices can prevent the whole selection from
being restored. Choose **Complete**, then **Start backup** to try again.
Get a complete backup before erasing any devices.

## ◇ Edit a backup

Open **Backup → Edit** and choose a backup file. Editing works on an in-memory
copy and does not change the hub.

| Area | What you can edit |
| --- | --- |
| Hub | Hub name and the order of Devices and Activities |
| Activities | Name, participating Devices, inputs, power sequences, button groups and assignments, shortcuts, and macros |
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

Use **Backup → Restore → Import from Harmony** to bring supported devices,
commands, power sequences and inputs from a Logitech Harmony Hub backup to
your Sofabaton hub. The importer assigns recognized commands to Sofabaton
buttons for your hub model. It skips custom Harmony button layouts and
activities.

### Get a Harmony backup

Choose one of these files.

- A stock hub backup from [harmony-ng](https://github.com/iranl/harmony-ng)
  (`.tar` or `.tar.gz`)
- An owner bundle from [Melodious](https://github.com/schlambos/harmony-hub-control)
  (`.json`)
- A Harmony `DeviceList.json`

Home Assistant discards the uploaded copy after extracting the device data
and ignores Wifi passwords and account keys in the backup. Your original
file stays on your device. The import session expires after 15 minutes.
If it expires, choose the file again.

### Import the devices

1. Select the destination hub, open **Backup → Restore → Import from Harmony**
   and choose the file. Changing to a different hub model during review
   converts the file again. Changing hubs in the restore list clears the file.
2. Check each device's command count. Open **Details** to review button
   assignments, power control, inputs and reasons for omissions. A device
   with zero imported commands can still be restored, but you will need to
   add commands before you can use it.
3. [Set up network devices](#set-up-network-devices) as needed. Check the
   control method and address shown on each device. Apply or discard any
   pending changes.
4. Choose **Continue to restore**. Only devices marked **Included in restore**
   appear in the list. Devices marked **Setup required** or **Skipped** stay
   out of this restore.
5. Select the devices to restore. A Harmony import always merges with your
   existing devices and activities. **Deselect any devices you already
   imported.** Selecting them again creates duplicates.
6. Choose **Start restore**. Test a few commands, both power sequences and
   input selection. Recreate your activities under **Hub → Activities → Add activity**.

### Set up network devices

- **Roku and Sonos:** choose **Find on network**. Check the address if the
  importer finds a match. Otherwise, select a candidate or enter the device's
  IP address and choose **Use this address**.
- **Philips Hue:** check or enter the bridge's IP address. Press the link
  button on the bridge, then choose **Pair** within 30 seconds. Pairing
  creates a new key. **Keep the converted backup private.** Its Hue commands
  contain that key.
- **Denon, Marantz and Yamaha receivers:** on X1S and X2, the importer
  offers HTTP control when the manufacturer and receiver type or model
  match a supported family and at least three commands match. Check that
  your receiver supports the protocol. Yamaha requires MusicCast. Denon
  and Marantz AVR-X models from 2016 onwards may need port 8080.

  For receivers with IR, select **Use HTTP instead of IR** to switch.
  A receiver without importable IR commands, such as a network-only model,
  needs an address to be imported. Use **Find on network** and select a
  candidate, or enter the IP address manually.
  Check the port (1–65535), then choose **Use this address**. Verify the
  HTTP address, port and command count. HTTP omits unmatched commands.

### What comes over

- **IR commands** using supported built-in protocols, protocols defined
  in the backup or learned codes. Harmony import supports up to 196 commands
  per device. It skips RF and Bluetooth commands. For unsupported IR formats,
  use **Learn** in the device editor after restoring.
- **Command names** shortened to 30 characters. On X1, accented letters are
  simplified and other symbols become spaces.
- **Power-on and power-off sequences** including waits and the power-on
  delay. A single power toggle can serve both sequences.
- **Inputs** with individual commands, in Harmony's order. Set up inputs
  that require cycling or menu navigation after restoring.
- **Button assignments** for recognized commands such as volume, channel,
  direction, OK, menu, playback and color keys, including extra keys and
  the number pad on X2.
- **Network commands** for compatible receivers, Roku, Sonos and Philips Hue.
  Sonos repeat, shuffle, crossfade and Off are skipped. A Hue bridge becomes
  one device with commands for all lights on and off, each scene and each
  light's on, off, brighter and dimmer controls.

### Report a problem

During review, choose **Copy diagnostic report**. The report includes counts,
makes, models, device types and protocol names. It omits your device and
command names, command codes and network addresses. Review the report before
pasting it into a [GitHub issue](https://github.com/m3tac0de/home-assistant-sofabaton-x1s/issues)
with a description of the problem. Keep the original and converted backups private.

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
