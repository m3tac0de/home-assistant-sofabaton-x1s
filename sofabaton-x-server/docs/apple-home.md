# Apple Home

The server can bring your hubs into Apple Home (HomeKit) in two ways:

- **A hub as a TV.** Its activities are the TV's inputs. The power button,
  the Remote in Control Center and the volume buttons control the activity
  that is running.
- **Wifi Commands as buttons.** An Apple Home Wifi Device's ten commands
  are also ten buttons in Apple Home, to use as automation triggers.

Both run inside the server. There is nothing else to install, and both are
off until you turn them on.

Apple Home is in beta. It is tested with Home Assistant's HomeKit
Controller; how it behaves in the Home app on iPhones and iPads is still
being tried out. Please [report](https://github.com/m3tac0de/home-assistant-sofabaton-x1s/issues) what works and what does not.

## Before you start

- **Server 0.3.0 or later, with HomeKit support.** The container image
  includes it. A pipx install adds it with
  `pipx install --force "sofabaton-x-server[homekit]"`, a pip install with
  `python -m pip install "sofabaton-x-server[homekit]"`; then restart the
  server. It is an extra because it needs `cryptography`, which has no
  prebuilt package for a few platforms (Intel Macs, 32-bit x86, older ARM
  Linux) and would otherwise have to be compiled there.
- **An iPhone or iPad** with the Home app, on the same network as the
  server.
- **A home hub** (an Apple TV or HomePod) if you want automations, or
  control away from home. Without one, the TV still works in the Home app
  and Control Center at home, but button automations do not run.
- **A network the Apple devices can reach the server on.** They find it
  over mDNS (Bonjour) and connect to it over TCP, from port 21064 up. See
  [ports and network](#ports-and-network).
- **Docker:** run the container with host networking, as the supplied
  [Compose file](../docker-compose.yml) does.

Apple Home calls these accessories uncertified, because they are not part
of Apple's paid certification program. That is expected: when the Home app
warns about it, add the accessory anyway.

## Show a hub as a TV

1. Select the hub, open **Hub settings** from the cog menu, and choose
   **Apple Home**. Turn it on.
2. While nothing is paired, the page shows the setup code and its QR code.
   In the Home app, add an accessory and scan the QR code, or type the
   eight digits.
3. Add the accessory anyway when the Home app warns that it is not
   certified, then pick a room.

What the TV does:

- **Inputs are the hub's activities.** Choosing an input starts that
  activity. When you add, rename or remove an activity on the hub, the
  inputs follow.
- **Power on** starts the activity you used last (the first activity
  before you have used one). **Power off** powers off the running activity.
- **The Remote in Control Center** sends its keys to the running activity:
  the arrows, select, back, play/pause and info. The iPhone's volume
  buttons change the volume of the running activity.
- **Activity changes from the physical remote appear in Apple Home too.**
  Start an activity on the remote and the TV's input and power follow.

Each hub is its own accessory, with its own pairing and port. The TV
starts once the hub has shown its activities to the server. Disabling or
removing the hub stops it. Turning it off keeps the pairing, so turning it
on again needs no new pairing.

## Wifi Commands as buttons

1. Open **Wifi Commands → Wifi Devices**, choose **Add**, and pick
   **Apple Home** as the device type. The server picks how presses reach
   it: MQTT on an X2 when the server has its broker, HTTP otherwise. The
   type cannot be changed later.
2. Set up the commands as for any [Wifi Device](managing-hubs.md#wifi-commands):
   their names, physical buttons, long presses, favorites and activities.
   Then **Sync to Hub**.
3. Pair once. The device's page shows the setup code and QR code of the
   server's Apple Home bridge until something pairs with it. Every Apple
   Home Wifi Device of the server, on every hub, sits on that one bridge,
   so you pair it once and later devices appear in Apple Home on their own.

In Apple Home, each device is a switch with ten buttons, named after its
commands:

- **Button N is command N.** All ten are there whether a command is set
  up or not. Renaming a command or moving it to another physical button
  keeps your automations working.
- **A short press is a single press, a long press is a long press.** The
  hub has no double press.
- **Presses still reach your integrations**, as with any Wifi Device, so
  one button can drive Apple Home and your other automations.

The bridge runs while any enabled hub has an Apple Home Wifi Device, and
stops when the last one is removed. Its pairing is kept, so a new device
later needs no new pairing. Removing a device, or removing its hub from
the server, removes its switch from Apple Home, and automations that used
its buttons lose their trigger. Disabling a hub does not: its switches
stay, with their automations, and work again once the hub is enabled. If
no enabled hub has an Apple Home device left, the bridge stops and Apple
Home shows the switches as not responding until one comes back.

Other HomeKit controllers can pair with the bridge too. For example,
Home Assistant's [HomeKit Controller](https://www.home-assistant.io/integrations/homekit_controller/)
integration turns each button into an event entity.

## Pairings

- **One pairing per accessory.** Once paired, a TV or the bridge refuses
  to pair with the code again. To give others in your household access,
  share your home in the Home app.
- **Forget pairings** is on the TV's page and on an Apple Home Wifi
  Device's page (for the bridge), once something is paired. It asks first.
  Afterwards, Apple Home shows the accessory as not responding: remove it
  in the Home app and add it again with the same setup code.
- **Removing an accessory in the Home app** unpairs it, and the server's
  page shows the setup code again.

## Ports and network

Each TV and the bridge listen on a TCP port of their own. The server gives
each the first port from 21064 up that nothing else uses, and keeps it.
Allow these ports through the firewall of the machine the server runs on,
together with mDNS (UDP 5353). **Server settings** in the cog menu lists
which accessory holds which port.

If another program takes an accessory's port later, the accessory moves
to the next free port when it starts. Apple Home finds it there by
itself; the pairing stays. Open the new port in the firewall.

To start from another port than 21064, change it under **Server
settings**, or set `--homekit-port`, `SOFABATON_HOMEKIT_PORT` or
`homekit_port` in `server.json` (see [settings](running-server.md#settings)).
It applies on the next start, to accessories that get a port then;
accessories that have one keep it.

These ports listen on every network interface, whatever `--bind` says,
and the accessories are advertised with the address the server's host
uses for its default route. On a host with several networks, Apple
devices must be able to reach that address.

In Docker, use host networking: the Apple devices need the server's mDNS
announcements and a port for every accessory.

## Security

- **The setup code is a credential.** Whoever has it can pair with an
  accessory that is not paired yet. Once [access is set up](running-server.md#set-up-access),
  the server shows setup codes only to the signed-in panel and to tokens.
  It never logs or prints them.
- **Turning the TV on or off and forgetting pairings** are configuration
  changes: they need a sign-in or a token, like other writes.
- **A paired Apple Home controls the hub through its pairing**, not
  through the server's tokens: it can start and stop activities and send
  keys. Apple Home traffic is encrypted by HomeKit itself.
- **The data directory holds the pairings and setup codes**, under
  `homekit/`. Keep it with the rest of the data directory. Without it, the
  server starts over with new accessories and new setup codes, and every
  accessory has to be removed from the Home app and added again.

## If something does not work

- **The Home app does not find the accessory:** check that the iPhone and
  the server are on the same network, that mDNS reaches the server, and
  that the firewall allows the accessory's port. In Docker, use host
  networking.
- **An accessory shows as not responding:** the server is not running,
  the TV's switch is off, its hub is disabled, or the
  pairing was forgotten on the server. In the last case, remove it in the
  Home app and add it again.
- **A button does nothing in Apple Home:** check that the press reaches
  the server first. The device's delivery check on its page shows whether
  the hub's calls arrive.
- **Automations do not run:** Apple Home needs a home hub for them.
- **The page says Apple Home is not available:** the server was installed
  without its `homekit` extra. Add it as in
  [Before you start](#before-you-start) and restart the server.
