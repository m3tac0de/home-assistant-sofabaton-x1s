# Sofabaton X sidebar

After adding your hub, open **Sofabaton X** in Home
Assistant's sidebar. It opens a full-page remote designed for mobile screens, with no
dashboard setup needed. If you have several hubs, select one in the header.

<img src="images/sidebar-remote.png" alt="Sofabaton X sidebar remote in a light theme controlling an X1S Activity on a phone" width="300" />

## ◇ Use the remote

- Tap the Activity or Device name to open the picker. Choose an **Activity**
  to start it, or a **Device** to control it independently of Activities.
  Device mode requires **Persistent Cache**, enabled in **Control Panel → Settings**.
- Use the remote buttons for the selected Activity or Device. Unassigned
  buttons are dimmed; the available controls depend on your hub model.
- Hold a direction, volume, or channel button to repeat it. If the button has
  a long-press assignment, holding it runs that assignment instead.
- Open **Remote options** (⋮) in the header. On a touchscreen, choose
  **Touchpad** to replace the direction pad. Swipe to move one step, keep
  your finger down at the end of a swipe to repeat, and tap anywhere for
  **OK**. Choose **Direction pad** to switch back. This browser remembers
  your choice.
- On desktop and touch devices, use **Show on the remote** in the same menu
  to hide the color buttons. On X2 you can also hide the A, B and C buttons,
  the DVR and EXIT buttons and the number pad. Hiding the color buttons
  leaves more room for the direction pad on small screens. This browser
  saves these choices separately for each hub.
- Tap the handle at the bottom for **Favorites** and **Macros** in Activity
  mode, or a searchable **Commands** list in Device mode. The commands are in
  the order the physical remote lists them, which you can change in the
  Device editor, or for a Wifi Device in **Automation → Wifi Commands**
  ([command order](command_payloads.md#-change-the-order-of-commands)).
- Tap the pin next to an item in those lists to put it on the dock beside
  the handle, up to two per Activity or Device; tap a dock shortcut to send
  it. Tap a pinned item's pin to change its icon, swap sides or unpin it.
  Pins are saved in this browser.

Controls pause while an Activity starts or the hub is busy. Close the official
Sofabaton app if it is holding the hub connection.

## ◇ Open the Control Panel

Administrators can switch between **Virtual Remote** and **Control Panel**
using the header tabs; on narrow screens these show icons only. Other users
see only the remote.

The Control Panel provides hub editing, [automation setup](wifi_commands.md),
[backup and restore](backup.md), and [command editing](command_payloads.md).
These are the same tools available in the dashboard Control Panel card.

## ◇ Choose who sees it

**Control Panel → Settings → Sidebar Panel** controls both visibility and
access for all hubs. Changes take effect immediately.

- **All users** (default) gives everyone a sidebar entry and access to the remote.
- **Admins only** restricts the sidebar entry and access through links to administrators.
- **Links only** hides the entry for everyone. All users can open the remote
  through a [link](#-link-from-a-dashboard), even if the previous setting was **Admins only**.
- **Off** removes the entry and disables links to both views.

Only administrators can open the Control Panel here. When the remote is
available to everyone, a regular user following a Control Panel link sees
the remote. The [dashboard Control Panel card](../README.md#sofabaton-control-panel)
has its own access setting. Use that card to re-enable a panel set to **Off**.

## ◇ Rename the sidebar entry

With **All users** or **Admins only** selected, the **Sidebar Panel** setting shows the
entry's name with a pencil next to it. Select the pencil, enter a new name of up to 30
characters, and select **Save**. The sidebar updates right away.

The name is the same for everyone who sees the panel. Leave it empty to go
back to **Sofabaton X**. Renaming doesn't change the
[navigation paths](#-link-from-a-dashboard), so existing links keep working.

## ◇ Reorder or hide the sidebar entry

Use Home Assistant's [sidebar customization](https://www.home-assistant.io/dashboards/dashboards/#reorganizing-items-in-the-sidebar)
to arrange your own sidebar:

1. Select your name at the bottom of the sidebar.
2. Under **User preferences**, find **Change the order and hide items from the
   sidebar** and select **Edit**. In some Home Assistant versions, this setting
   is under **Appearance**.
3. Drag items to reorder them, or toggle **Sofabaton X** off to hide its entry,
   then select **Save**.

You can also press and hold the sidebar header to enter edit mode.

This hides the entry for you only. To hide it for everyone, choose
**Links only** under [Choose who sees it](#-choose-who-sees-it).

Hiding the entry keeps the remote and Control Panel views available through
[dashboard navigation links](#-link-from-a-dashboard). Keep the integration's
**Sidebar Panel** setting on **All users**, **Admins only** or **Links only**:
setting it to **Off** removes the panel and its navigation destinations.
Administrator-only access still applies when opening a view through a link.

## ◇ Link from a dashboard

Use these paths as dashboard navigation targets:

| Destination                    | Path                          |
| ------------------------------ | ----------------------------- |
| Sidebar panel                  | `/sofabaton-x`                |
| Virtual Remote                 | `/sofabaton-x/virtual-remote` |
| Control Panel (administrators) | `/sofabaton-x/control-panel`  |

The tab-specific paths include a back arrow to return to the previous view.

### Link to one hub

With several hubs, add a hub's remote entity ID to a tab-specific path to
open that hub directly:

| Destination                                 | Path                                          |
| ------------------------------------------- | --------------------------------------------- |
| Virtual Remote for one hub                  | `/sofabaton-x/virtual-remote/<remote entity>` |
| Control Panel for one hub (administrators)  | `/sofabaton-x/control-panel/<remote entity>`  |

For example, a dashboard button for the living room hub:

```yaml
tap_action:
  action: navigate
  navigation_path: /sofabaton-x/virtual-remote/remote.living_room_remote
```

Replace `remote.living_room_remote` with your hub's remote entity ID; see
[names and entity IDs](entities.md#-names-and-entity-ids).

A hub link selects a hub for this visit only. Choosing a hub in the header
saves it in this browser and, on a hub link, updates the address too.
A path without a hub opens the saved hub, or the first available hub if
the saved one is unavailable. An unknown remote entity opens the same
fallback and a message names the hub you're viewing.
