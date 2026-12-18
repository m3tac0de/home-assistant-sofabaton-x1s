# Changelog

## Unreleased

## 0.1.5 (2026-12-18)

Changes since `sofabaton-x-remote-v0.1.4`.

- Update the shared Virtual Remote to 0.3.0. The direction pad can show a
  touchpad face: a swipe moves one step in its direction and a tap is OK.
  A layout's Direction pad row has a Touchpad switch, on by default. With
  both switched on, a device with a touchscreen gets a toggle in the
  direction pad's corner. With the Direction pad switched off, the remote
  shows only the touchpad, which then also works on a computer: drag
  across it with the mouse and click for OK, or select it and use the
  arrow keys and Enter. While nothing can
  be sent, the touchpad is disabled like the direction pad's keys.
- The element's attributes, methods and events are unchanged. The minimum
  server version remains 0.2.2; server 0.4.0 ships the corresponding
  server-hosted bundle, and its control panel's layout editor has the
  Touchpad switch.

## 0.1.4 (2026-10-28)

Changes since `sofabaton-x-remote-v0.1.3`.

- Update the shared Virtual Remote to 0.2.9. The shared state reads the
  hub's activity and device icon and X2 color, and the bundled icon set
  gains the few icons the Home Assistant sidebar uses for them; the
  embedded remote's interface is unchanged.
- The element's attributes, methods and events are unchanged. The minimum
  server version remains 0.2.2; server 0.2.7 ships the corresponding
  server-hosted bundle.

## 0.1.3 (2026-10-17)

Changes since `sofabaton-x-remote-v0.1.2`.

- Update the shared Virtual Remote bundle to 0.2.8. This includes updated
  shared translation data for the Home Assistant sidebar; those text
  changes do not affect the embedded remote's interface.
- The element's attributes, methods and events are unchanged. The minimum
  server version remains 0.2.2; server 0.2.6 ships the corresponding
  server-hosted bundle.

## 0.1.2 (2026-10-09)

Changes since `sofabaton-x-remote-v0.1.1`.

- Update the shared Virtual Remote to 0.2.7: improved theme contrast and
  dropdown readability, corrected EXIT-button behavior, and device-keymap
  loading and retry fixes.
- Include current translations and shared remote layout fixes.
- The element's attributes, methods and events are unchanged. The minimum
  server version remains 0.2.2; server 0.2.5 ships the corresponding
  server-hosted bundle.
