# Trigger Home Assistant from the remote and hub

Use the Sofabaton Control Panel to turn remote commands and hub state changes into Home Assistant Actions. Configuration is split between the **Automation** tab and the Activity and device editors. Once configured, triggers are handled and Actions run in the Home Assistant backend; the Control Panel is only the configuration interface and does not need to remain open.

Open **Sofabaton X → Control Panel** from the [sidebar](sidebar.md) (0.7.0), or use the dashboard Control Panel card.

To control the hub from Home Assistant instead, see the [remote entity guide](remote_entity.md).

## ◇ Choose a workflow

The integration provides four automation mechanisms. Wifi Commands and Wifi Events are peer solutions for making Home Assistant behavior available from the remote: use either one or both, depending on how you want to organize the Sofabaton configuration.

| Mechanism                   | What it provides                                                                                                                                                                  | Where it is configured                           |
| --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------ |
| **Wifi Commands**           | Named, reusable commands grouped into managed Wifi Devices. Commands can appear as favorites or physical buttons and participate in macros, power sequences, and Activity inputs. | **Automation → Wifi Commands**                   |
| **Wifi Events**             | Named Home Assistant triggers placed directly into Activity shortcuts, buttons, macros, power sequences, and inputs.                                                              | **Hub → Activities** and **Automation → Events** |
| **Hub and Activity Events** | Actions for hub power and Activity start/stop transitions, without creating a Wifi Device.                                                                                        | **Automation → Events**                          |
| **Wifi Commands sensor**    | One event stream for your own Home Assistant automations, instead of or alongside per-command Actions.                                                                            | `sensor.<hub>_wifi_commands`                     |

Configuring Actions is optional. Every received Wifi Command and Wifi Event updates `sensor.<hub>_wifi_commands`, whether or not an Action is configured. A configured Action runs in addition to the sensor update; use the sensor to handle presses in your own Home Assistant automations.

> **Port compatibility:** HTTP Wifi Commands and HTTP-delivered Wifi Events use TCP port `8060` by default, which commonly conflicts with existing Emulated Roku deployments. X1 requires port `8060`; X1S and X2 can use another Sofabaton listener port. On X2, Wifi Commands and Wifi Events delivered over MQTT avoid this port. See [delivery and network setup](#-delivery-and-network-setup).

<img height="220" alt="Automation tab, Wifi Commands sub-tab" src="images/wifi-commands-devices.png" /> <img height="220" alt="Automation tab, Events sub-tab" src="images/automation-events.png" />

## ◇ Wifi Commands

Wifi Commands are the command-centric path: start with a Home Assistant behavior, expose it as a command on a managed Wifi Device, and declare where it should appear or run. The integration batches the required changes across Sofabaton's devices and Activities.

Each hub supports up to **5 user-managed Wifi Devices**, with up to **50 commands** per device. The reserved Wifi Events device does not count toward this limit.

The device limit is a design choice rather than a hub constraint. A Wifi Device added to an Activity joins that Activity's start and stop sequence with its own power and input commands, and several such devices in one Activity can overlap or contradict each other. A small number of devices keeps that manageable, and with up to 50 commands per device, one device per purpose covers most setups.

### Create and deploy a Wifi Device

1. Open **Automation → Wifi Commands**, select **Add**, and name the device.
2. On eligible X2 setups, choose **MQTT** or **HTTP** delivery. MQTT is preselected when available. See [delivery and network setup](#-delivery-and-network-setup).
3. Add a command and give it a name of up to 30 characters. The remote and the Sofabaton app show this name, and the Wifi Commands sensor reports it when the command is pressed.
4. Optionally give the command an Action, and choose where it appears on the remote; see [command options](#command-options).
5. Optionally choose the commands the hub runs when it turns the device on and off, in the two lines at the bottom of the device page.
6. Add the other commands, then select **Sync** once.

The first deployment can take several minutes and blocks hub interactions. The integration then asks the physical remote to resynchronize, which can take a few more minutes. Later in-place updates are normally much faster.

The device page lists the commands in the order the remote and the Sofabaton app show them. Each row shows the command's Action and what it acts on; the icons at its end show where the command sits: a power command, a button (with an hourglass for a long press) or a favorite. From 11 commands on, you can search the list and filter it by buttons, favorites, and commands that are not placed anywhere.

To change the order, select **Reorder**. Drag a command by its handle, select the handle and use the up and down arrow keys, or send a command straight to the top or bottom. **Done** saves the order and **Cancel** leaves it as it was. The next Sync writes the new order.

<img height="420" alt="A Wifi Device's page: its commands with their Actions and placement, and the power lines" src="images/wifi-commands-device.png" />

### Command options

| Option           | Effect                                                                                                                                                                                                                                       |
| ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Action**       | Optional. Runs in Home Assistant when the command is pressed. A command without an Action still updates the Wifi Commands sensor, so your automations can react to it.                                                                      |
| **Favorite**     | Shows the command on the remote in the selected Activities.                                                                                                                                                                                  |
| **Button**       | Binds the command to one physical button, on its short press or its long press, in the selected Activities. With no Activity selected, the button works on the device's own page on the remote. On X2, that page supports short presses only. Assignments may also make the device a controller for groups such as Volume or Playback. |
| **Activities**   | One list for the favorite and the button.                                                                                                                                                                                                    |
| **Power on/off** | On the device page: the command the hub runs when it turns the device on, and the one it runs when it turns the device off.                                                                                                                 |

A command sits on one button at most; for a second button, create a second command. Select **Button** to choose one on a picture of the remote's keys. A dot marks a button without a free press: its short press and its long press are each in use in at least one of the selected Activities. Tap a button to see what its short press and its long press do there now, on a Wifi Device or any other device.

In an Activity, a button can have a different command for each press. For example, assigning a command to a long press of Volume up leaves your soundbar's volume on the short press. The dialog names the commands and Activities affected by a change. **Save** updates the affected Wifi Devices together in Home Assistant. If the assignment has changed since you opened the editor, review it again before saving.

Two cases can affect other assignments.

- A command that is also a favorite has one list of Activities for both. If you take its button in some of them, it loses the button in the others too, and stays a favorite.
- A Wifi Device on the 10-slot layout keeps both presses of a button together. Taking either press removes both assignments in the affected Activities. To keep the other press, [upgrade that device](#upgrade-a-wifi-device-from-the-10-slot-layout) first. If the change would leave a long-press Action without a button, the editor requires this upgrade before you can save. After the upgrade each press has its own command and Action.

A long press sends the command once, however long the button is held. A button can run one command on its short press and another on its long press. The Wifi Commands sensor reports a command on a long press with `press_type` `long`, also when it is started from its favorite. On X2, select at least one Activity to save a long press. To keep the command without assigning a button, choose **Button → No button**.

The power commands are unavailable on X1 hubs; regular commands, favorites, physical buttons, long presses, and Actions still work.

### Use a Wifi Device in an Activity's sequences

A favorite or button in an Activity adds the Wifi Device to that Activity. You can also add the device yourself, and use its commands in the Activity's own sequences:

1. Open **Hub → Activities**, edit the Activity, and open its **Power-on sequence**.
2. Select **Add device** and pick the Wifi Device, unless it is already in the sequence. The Activity then runs the device's power commands when it starts and stops.
3. To have the Activity select an input on the device, edit the device's **Input** step and pick a command. **Add step** adds any other command to the sequence.
4. Select **Sync** in the Activity editor.

A Sync of the Wifi Device leaves these in place. In earlier versions, an input was an option of the command itself; an input set that way stays on the hub, and you now change it in the Activity editor.

To run a Home Assistant Action when an Activity starts or stops, without a Wifi Device, use the Activity's Actions in **Automation → Events**. These also work on X1 hubs.

### Remove a command

Open the command and select **Remove**. The confirmation lists what goes with the command, such as its favorite, its button press, or its place as a power command. For a few seconds after that, **Undo** puts the command back. If other commands remain, the next Sync removes the command's record from the hub unless another assignment still uses it. For example, a favorite or macro step added in the Sofabaton app, or an Activity that uses the command as an input, keeps the record on the hub. The device page explains why after Sync.

**Removing the last command** leaves the Wifi Device empty. If it is still empty at the next Sync, the hub deletes the device, including any records that other assignments use. The hub also deletes every Activity that has no other device. Home Assistant keeps the empty Wifi Device, so you can add commands and sync it again.

### Actions

Each command has one optional Action. Open the command and select its Action to add, change or remove it in Home Assistant's Action selector, then save the command. Saving an Action-only change takes effect immediately and does not require a **Sync**. To react differently to a long press, put a second command on the button's long press with its own Action.

Use separate Wifi Devices for logical groups such as lighting scenes and audio presets, or when groups need different power commands. Each device syncs independently.

Wifi Commands owns the managed device's commands, power commands, and button assignments, so those sections are read-only in the live device editor. Two kinds of external change are preserved:

- A device rename in **Hub → Devices → Edit** is copied back into Wifi Commands.
- Extra references added elsewhere, such as favorites, button assignments, macro steps, Activity membership, or an Activity's input, survive normal in-place syncs.

### Upgrade a Wifi Device from the 10-slot layout

Wifi Devices created before version 0.7.5 use a layout with 10 command slots, each deployed as two hub records: one for the short press and one for the long press. They keep working as they are. Their device page shows the commands as they will look after an upgrade, read-only, with an **Upgrade** button; editing such a device starts with the upgrade.

Upgrade each device once. If the device is on the hub, the integration reads it first. Review the preview before choosing **Upgrade** or **Cancel**. For each sensor change, **Before** and **After** show the sensor state and `press_type`.

- Each configured slot becomes a command with the same name, Action and placement.
- A slot with long press turned on also becomes a second command on the same button's long press, with the slot's long-press Action. It is named after what that Action does, such as `Next Living room scene`, and you can change the name before you upgrade. Without an Action, or when the long press does the same as the short press, it is named `<name> Long Press`.
- The upgrade skips unused slots and records for disabled long presses. It keeps records that another assignment still uses, such as a macro step added in the Sofabaton app. The preview explains why each one stays.
- A retained long-press record whose long press was disabled becomes a regular command. For example, `Living Room/Command 8/longpress` becomes `Living Room/Command 8 Long Press`, and `press_type` changes from `long` to `short`.
- For an enabled long press, `press_type` stays `long`. The sensor reports the new command's name in `received_command` and in its state. For example, `Living Room/Lights on/longpress` becomes `Living Room/Next Living room scene/longpress`.
- Over HTTP, repeats of a short press now report `press_type` `hold` instead of `short`. See [holding a button](#holding-a-button).

Check automations that match the sensor state, `received_command` or `press_type`. If a change on the hub affects which records must be kept, open a fresh preview before upgrading.

For a device already on the hub, **Upgrade** starts a Sync immediately. **If no commands will remain, this Sync deletes the device from the hub and every Activity that has no other device.** Home Assistant keeps the empty Wifi Device. To keep an affected Activity, cancel the upgrade and add another device to that Activity first.

If Sync stops, the upgrade stands and the device asks for another Sync. Upgrading a device that has never been synced leaves the hub unchanged.

If you may go back to 0.7.4, make both backups before upgrading. A Home Assistant backup preserves your Wifi Device configuration. A [hub backup](backup.md) preserves what is on the hub. Version 0.7.4 shows the old commands. Saving in that version can discard commands added since the upgrade, and syncing can put the old layout back on the hub.

## ◇ Wifi Events

A Wifi Event is the editor-native path: start from the place where something should happen, then add a named Home Assistant trigger there. Events can be used in Activity shortcuts, short- or long-press physical-button assignments, macros, startup and shutdown sequences, and Activity inputs. The editor batches the dependent Sofabaton changes when you sync.

Each hub supports up to **100 Wifi Events** on X1, X1S, and X2. Wifi Events created before version 0.7.5 hold up to 25 until you upgrade them; see [upgrade Wifi Events](#upgrade-wifi-events).

### Create and deploy a Wifi Event

1. Open **Hub → Activities** and edit the Activity where the event should run.
2. Open the relevant shortcut, button, macro, power-sequence, or input control.
3. Choose **Wifi Event**, then select an event or **Create new Wifi Event…**.
4. Save the change, then select **Sync** in the Activity editor. The integration deploys the shared Wifi Events device before writing the Activity reference.

The first event can take about a minute; later updates are normally faster. If device deployment fails, the Activity is not changed and the event remains **needs sync**. Retry when the hub is ready.

Leaving without syncing keeps a newly created event but discards its unsynchronized Activity reference. Add it to the Activity again and sync.

### Actions and event maintenance

All staged and deployed events appear under **Automation → Events → Wifi Events**. Each event has one optional Action, configured there. It runs whenever the event fires, whether a shortcut, a short press, a long press, or a macro triggered it. To react differently to a long press, assign a second event to the long press. Leaving an Action as _do nothing_ does not disable the event: every activation still updates `sensor.<hub>_wifi_commands`. **Needs sync** describes deployment state but does not prevent Action configuration.

Selecting an Action link opens Home Assistant's Action selector; the small × resets it to _do nothing_. Action changes apply immediately and do not require a hub sync. While the Control Panel is open, an event's row briefly highlights when it fires.

All events live on one reserved hub device named **Wifi Events**. It is hidden from the user-managed Wifi Devices list and does not count toward the five-device limit, but appears in the remote's device list and in backups. Wifi Events are delivered over HTTP on X1 and X1S, and over HTTP or MQTT on X2 (see [changing the delivery method](#changing-the-delivery-method)). Over HTTP they need the [shared callback listener](#http-setup-and-port-compatibility).

Use **Hub → Devices → Wifi Events → Edit** to maintain deployed events:

- Rename the device or an event, then select **Sync**. Home Assistant follows the hub-side name.
- Delete an event, then select **Sync**. This also removes its record and its references from shortcuts, buttons, macros, power sequences, and inputs, including any macro left empty.
- Create new events only from an Activity editor; direct command creation on this device is blocked.

If **Automation → Events** says the Wifi Events device has changes waiting for a sync, open **Hub → Devices → Wifi Events → Edit** and select **Sync**. This happens once after updating from a version where each event had a separate long-press record: everything keeps working until you sync, and the sync moves existing long-press assignments onto their events before removing the unused records from the hub.

If the shared device is deleted outside the integration, event names and Actions remain in Home Assistant. Either add a retained event to an Activity and sync to redeploy them all, or choose **remove this configuration from Home Assistant** while the hub device is absent.

### Upgrade Wifi Events

On a hub whose Wifi Events were created before version 0.7.5, the Wifi Events device holds 25 records, including placeholders for events that don't exist yet. The Wifi Events section of **Automation → Events** then offers a one-time upgrade. It shows what changes first, and you can cancel there:

- The placeholder records, and any long-press records of the older two-record layout, are removed from the hub.
- Existing events keep their records and ids, so the shortcuts, buttons, and macros that use them keep working.
- Over HTTP, the repeats the hub sends while a button is held report `press_type` `hold` instead of `short`; see [holding a button](#holding-a-button).

After the upgrade, the hub holds a record only for the events that exist, and you can create up to 100. A hub's first Wifi Event starts on this layout.

## ◇ Hub and Activity Events

These triggers need no Wifi Device, callback listener, or hub sync. Configure them under **Automation → Events**.

| Trigger                           | When it runs                                                                                                                        |
| --------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| **Hub switched off**              | The current Activity stops and the hub enters the powered-off state.                                                                |
| **Off pressed while already off** | Off is pressed while no Activity is running.                                                                                        |
| **Any Activity starts**           | Every Activity activation.                                                                                                          |
| **Any Activity stops**            | Powering off or switching to another Activity.                                                                                      |
| **Activity start/stop**           | The selected Activity starts or stops. During a switch, the old Activity's stop Action runs before the new Activity's start Action. |

Activity Actions are stored by numeric Activity ID and removed when an authoritative refresh shows that the Activity was deleted.

### Matter Buttons (X2)

An X2 linked to Matter offers 8 Matter buttons. When the hub is also added to Home Assistant's own [Matter integration](https://www.home-assistant.io/integrations/matter/), that integration creates one event entity per button, and the Events page gains a **Matter Buttons** section with one line per button, under the name the hub gives it.

- Choose an Action for each press type the button reports: pressed, pressed twice, held, and released after a long press.
- The section appears only when the integration finds the hub's Matter device. With more than one X2, it matches the Matter device to its hub through the hub's own Matter network announcement; if that does not settle it, the section asks which Matter device belongs to the hub.
- Actions are stored by button number and press type, so they survive pairing the hub to Matter again.
- Every Matter button press also updates the Wifi Commands sensor (below).

## ◇ Wifi Commands sensor

Every Wifi Command and Wifi Event activated from the physical remote, Sofabaton app, or virtual remote updates `sensor.<hub>_wifi_commands`, and so does every press of an X2's Matter button. This happens whether or not an Action is configured; a configured Action runs in addition to the sensor update.

The state is `<device>/<command>`, with a suffix for the other press types: `/longpress` for a command on a long press, `/hold` for the repeats of a held button (see [holding a button](#holding-a-button)), and `/doublepress`, `/longpress` or `/release` for an X2's Matter button. A Wifi Event reports `<device>/<event>`, or `<device>/<event>/hold` for repeats after the [Wifi Events upgrade](#upgrade-wifi-events). The state returns to `Waiting for button press` after about 0.3 seconds.

The sensor lists its possible states, so you can pick a command in the automation editor instead of typing it; see [trigger on one command](#trigger-on-one-command).

| Attribute          | Meaning                                      |
| ------------------ | -------------------------------------------- |
| `received_command` | Command or event name                        |
| `from_device`      | Wifi Device name; `Wifi Events` for an event |
| `press_type`       | `short`, `long`, or `hold`; a Matter button also `double` or `release` |
| `timestamp`        | ISO 8601 receipt time                        |
| `source_ip`        | Hub IP for HTTP; empty for MQTT and Matter   |
| `transport`        | `http`, `mqtt`, or `matter`                  |
| `options`          | The states the sensor can show; the automation editor reads them |

### Holding a button

While a button stays down, the hub calls the HTTP listener several times a second; how often depends on the hub. On an upgraded or new Wifi Device, and on upgraded Wifi Events, the first call reports `press_type` `short` and the calls that follow while the button is held report `hold`. The integration tells these repeats from separate presses by their timing, so two quick presses can occasionally read as `short` followed by `hold`. The Action runs on each call, as before, so holding a volume command keeps repeating it.

A command on a button's long press is sent once, so it reports `long` and is not followed by `hold`. Over MQTT, the hub delivers one activation per press, so `hold` does not occur. Wifi Devices and Wifi Events that are not upgraded report the repeats as `short`.

### Trigger on one command

In the automation editor, add a **State changed** trigger for the Wifi Commands sensor and choose the command under **To**. In YAML:

```yaml
triggers:
  - trigger: state
    entity_id: sensor.living_room_wifi_commands
    to: Living Room/Movie night
```

The list holds the commands of your Wifi Devices, your Wifi Events, and an X2's Matter buttons, each with the press types it can report. To react to a long press or a held button, choose the state that ends in `/longpress` or `/hold`.

- A Wifi Device or Wifi Events device that still has the older layout appears after its first sync, without the slots you didn't set up.
- The state contains the names of the Wifi Device and the command. After you rename one of them, choose the new state in your automations.
- A press that isn't in the list, for example of a record you removed but haven't synced yet, still updates the sensor.

### Handle several commands in one automation

Leave out `to` to run the automation on each press. Exclude the waiting, `unknown`, and `unavailable` states with a condition.

Replace `sensor.living_room_wifi_commands` and the scene IDs with your own entity IDs; see [names and entity IDs](entities.md#-names-and-entity-ids).

```yaml
triggers:
  - trigger: state
    entity_id: sensor.living_room_wifi_commands

conditions:
  - condition: template
    value_template: >
      {{ trigger.to_state.state not in
         ['Waiting for button press', 'unknown', 'unavailable'] }}

actions:
  - variables:
      command: "{{ trigger.to_state.attributes.received_command }}"

  - choose:
      - conditions:
          - condition: template
            value_template: "{{ command == 'Scene Movie' }}"
        sequence:
          - action: scene.turn_on
            target:
              entity_id: scene.movie_mode

      - conditions:
          - condition: template
            value_template: "{{ command == 'Scene Gaming' }}"
        sequence:
          - action: scene.turn_on
            target:
              entity_id: scene.gaming_mode
```

## ◇ Delivery and network setup

Delivery affects how presses reach Home Assistant, not how their Actions are configured. It applies to each Wifi Device and, on X2, to the Wifi Events device.

|                   | HTTP                                  | MQTT                                                               |
| ----------------- | ------------------------------------- | ------------------------------------------------------------------ |
| **Hub support**   | X1, X1S, X2                           | X2 only                                                            |
| **Requires**      | An inbound listener on Home Assistant | Home Assistant's MQTT integration and a broker shared with the hub |
| **Default port**  | TCP `8060` on Home Assistant          | Broker port, commonly TCP `1883`                                   |
| **Hold behavior** | Repeats several times a second; the repeats report `hold` on upgraded devices | Delivers once for the resolved short or long press |

The choice is made when a Wifi Device is created and applied at its first deployment. On X2 it can be changed later, device by device; see [changing the delivery method](#changing-the-delivery-method). Nothing is ever migrated automatically.

### HTTP setup and port compatibility

HTTP is available on every supported hub and selected automatically when MQTT is unavailable. HTTP Wifi Commands and HTTP-delivered Wifi Events share one callback listener, using port `8060` by default.

Emulated Roku commonly uses the same port. On X1S or X2, use another port: setup offers one when it finds `8060` in use while adding your first hub, and the integration's cogwheel changes it later. X1 cannot use a different port, so for X1 HTTP Wifi Commands free `8060` by moving or stopping the other service. After changing the listener port, synchronize existing HTTP Wifi Devices and Wifi Commands again.

See the [networking and listener security model](networking.md#-security--listener-model) for listener lifecycle, validation, security, and firewall guidance.

### MQTT setup on X2

MQTT is offered when the hub identifies as X2 and Home Assistant's MQTT integration is loaded. Configure the broker host, port, and credentials in the **Sofabaton app**. The hub and Home Assistant must use and be able to reach the same broker; the integration cannot read or test the hub's broker settings before deployment.

Wifi Commands and Wifi Events delivered over MQTT do not use port `8060`; the listener switches off once nothing deployed on the hub needs it.

For retry and offline behavior, message structure, measured latency, and other implementation details, see the [networking guide](networking.md#optional--mqtt-delivery-x2) and [Wifi Commands protocol notes](protocol/wifi-commands.md#-virtual-mqtt-devices-wifi_mqtt-class-0x20-x2-only).

### Changing the delivery method

On an X2 with Home Assistant's MQTT integration loaded, every deployed Wifi Device and the Wifi Events device show an **HTTP** or **MQTT** badge. The badge is a dropdown in the device's editor (**Hub → Devices**, open the device, then select the badge next to its name). Picking the other method is an edit like any other: the editor reads unsynced until you select **Sync**, so you can add events or change assignments first and apply everything in one go. The sync runs the switch with the same busy screen as every sync and reopens the editor on the switched device. The badge under **Automation → Wifi Commands** only shows the current method.

A delivery change replaces the device on the hub. The integration creates the new device, adds it to the same Activities, moves every shortcut, button assignment, macro step, and input that pointed at the old device onto the new one, and only then deletes the old device. Nothing is lost and no Activity is ever left without a device. The remote shows the new device after the sync's final remote update.

The Wifi Events device follows HTTP on its first deployment unless a Wifi Device on the same hub is already delivered over MQTT. Having the MQTT integration loaded does not show that the hub has been pointed at the broker; the badge is the place to opt in once it has.

Delivery over MQTT delivers one activation per press, even when a button is held; HTTP repeats a held button several times a second. An automation that counted repeats sees one.

## ◇ Wifi Commands: synchronization, recovery, and limitations

| Change                                   | Result                                                                                       |
| ---------------------------------------- | -------------------------------------------------------------------------------------------- |
| Home Assistant Action only               | Applies immediately; no sync.                                                                |
| Normal command, name, or assignment edit | Updates changed records in place and preserves device identity and external references.      |
| No commands remain                       | Removes the hub device and any Activity that has no other device. Home Assistant keeps the empty configuration. |
| Delete in **Automation → Wifi Commands** | Removes both the hub device and saved configuration.                                         |
| Delete through the Sofabaton app         | Keeps the saved configuration; sync it back to the hub or delete it in Wifi Commands.        |
| Delivery method changed (X2)             | Replaces the hub device over the other method; references are moved to the new device first. |

A full replacement is required for the first deployment, the first sync of a legacy deployment, a changed HTTP listener port, a changed delivery method, a managed device edited in the Sofabaton app since its last sync, or a command removed from an Activity where the managed Wifi Device was the only remaining device.

Before a replacement or deletion, note that:

- The hub deletes an Activity with no devices. Add another device first or create a backup. A replacement run by the integration adds the new device before deleting the old one, so this only applies to deletions.
- Removing a Wifi Command clears the button press it was on; what that press did before is not restored. The button's other press stays as it is.

Failed first deployments are rolled back. During replacement, the integration verifies the new command table before changing Activities or deleting the old device; failed verification removes the unused replacement and keeps the old device. Interrupted in-place updates are safe to retry.

Create a hub backup before a large deployment, replacement, or removal.

### X1 limitations

X1 firmware sends only one power and one Activity-start callback per Activity transition, regardless of the number of Wifi-type devices. Those options are therefore hidden on X1. X1S and X2 are unaffected.

## ◇ Related entities and guides

| Entity                              | Purpose                                                                                 |
| ----------------------------------- | --------------------------------------------------------------------------------------- |
| `sensor.<hub>_wifi_commands`        | Latest Wifi Command or Wifi Event press and its metadata                                |
| `binary_sensor.<hub>_hub_connected` | Physical hub connection state; use it to gate automations that send commands to the hub |
| `binary_sensor.<hub>_app_connected` | Official app proxy connection state; detects when the app owns the hub connection       |
| `switch.<hub>_wifi_device`          | Shared HTTP callback listener; MQTT devices do not need it                              |
| `button.<hub>_synchronize_remote`   | Manually resynchronizes the physical remote; deployments also call it automatically     |

See the complete [entity reference](entities.md), [networking guide](networking.md), and [Wifi Commands protocol notes](protocol/wifi-commands.md). If a problem persists, [open an issue](https://github.com/m3tac0de/home-assistant-sofabaton-x1s/issues) and include [detailed logs](logging.md).
