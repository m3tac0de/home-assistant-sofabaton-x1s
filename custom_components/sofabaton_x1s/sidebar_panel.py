"""The optional "Sofabaton X" sidebar panel.

The Control Panel card's global "Sidebar Panel" setting (all users by
default) adds a panel to Home Assistant's sidebar, for every user or for
administrators only (HA's ``require_admin``: the
sidebar entry and the URL are both withheld from non-admins). "Links only"
registers the panel for every user but keeps it out of everyone's sidebar
(HA's ``show_in_sidebar``, Home Assistant 2026.3 and later, the floor in
hacs.json): its paths stay dashboard navigation targets.
The panel is a plain custom panel: the frontend loads ``sidebar-panel.js``
(the sidebar remote plus the panel shell; it pulls ``tools-card.js`` in
only when an admin opens the control panel) and mounts the
``sofabaton-x-panel`` element that module defines. Registration follows the stored setting: at every
hub setup, when the setting flips, and the panel goes when the last hub
unloads, together with the Lovelace resources. The name in the sidebar is
the stored ``sidebar_panel_title`` (the product name until someone renames
it); a rename re-registers the panel the same way.
"""

from __future__ import annotations

import logging
from typing import Any

from homeassistant.components import frontend
from homeassistant.core import HomeAssistant

from . import frontend_resources, runtime
from .const import DOMAIN
from .ui_settings_store import (
    SIDEBAR_PANEL_ADMIN,
    SIDEBAR_PANEL_LINKS,
    SIDEBAR_PANEL_OFF,
    SIDEBAR_PANEL_TITLE_DEFAULT,
)

# Same logger name as the package: log lines keep their source name.
_LOGGER = logging.getLogger(__package__)

SIDEBAR_PANEL_URL_PATH = "sofabaton-x"
SIDEBAR_PANEL_TITLE = SIDEBAR_PANEL_TITLE_DEFAULT
SIDEBAR_PANEL_ICON = "mdi:remote-tv"
# The full-page host element sidebar-panel.js defines.
SIDEBAR_PANEL_ELEMENT = "sofabaton-x-panel"

_REGISTERED_KEY = "sidebar_panel_registered"


def sidebar_panel_registered(hass: HomeAssistant) -> bool:
    return bool(hass.data.get(DOMAIN, {}).get(_REGISTERED_KEY))


async def async_sync_sidebar_panel(hass: HomeAssistant) -> bool:
    """Register or remove the panel to match the stored setting.

    Returns whether the panel is registered afterwards.
    """
    ui_settings = await runtime._async_get_ui_settings_store(hass)
    mode = ui_settings.sidebar_panel_mode
    if mode == SIDEBAR_PANEL_OFF:
        async_remove_sidebar_panel(hass)
    else:
        await async_register_sidebar_panel(
            hass,
            require_admin=mode == SIDEBAR_PANEL_ADMIN,
            title=ui_settings.sidebar_panel_title,
            in_sidebar=mode != SIDEBAR_PANEL_LINKS,
        )
    return sidebar_panel_registered(hass)


async def async_register_sidebar_panel(
    hass: HomeAssistant,
    *,
    require_admin: bool = False,
    title: str = SIDEBAR_PANEL_TITLE,
    in_sidebar: bool = True,
) -> None:
    """Register (or refresh) the sidebar panel.

    ``update=True`` keeps a repeat registration (a second hub setting up, a
    change of mode or name while already on) from raising; the frontend
    re-reads the panel list either way, so an all-users -> admins-only
    switch or a rename takes effect live.

    ``in_sidebar=False`` (links only) keeps the title, so the browser tab
    still carries the panel's name. ``show_in_sidebar`` is passed only then:
    the other modes register exactly as before.
    """
    domain_data = hass.data.setdefault(DOMAIN, {})
    version = await frontend_resources._async_get_integration_version(hass)
    module_url = frontend_resources._frontend_resource_url(
        frontend_resources._SIDEBAR_PANEL_FILENAME, version
    )
    extra: dict[str, Any] = {} if in_sidebar else {"show_in_sidebar": False}
    frontend.async_register_built_in_panel(
        hass,
        "custom",
        sidebar_title=title,
        sidebar_icon=SIDEBAR_PANEL_ICON,
        frontend_url_path=SIDEBAR_PANEL_URL_PATH,
        config={
            "_panel_custom": {
                "name": SIDEBAR_PANEL_ELEMENT,
                "embed_iframe": False,
                "trust_external": False,
                # The panel insets its own header, sides and bottom. Without
                # this, HA 2026.8 and later also pads the panel's container
                # by the same insets (the phone's status bar, in the app).
                "handle_safe_area": True,
                "module_url": module_url,
            }
        },
        require_admin=require_admin,
        update=True,
        **extra,
    )
    if not domain_data.get(_REGISTERED_KEY):
        _LOGGER.info(
            "[%s] Registered the %s sidebar panel (%s, %s)",
            DOMAIN,
            title,
            module_url,
            "admins only" if require_admin else "all users" if in_sidebar else "links only",
        )
    domain_data[_REGISTERED_KEY] = True


def async_remove_sidebar_panel(hass: HomeAssistant) -> None:
    """Remove the sidebar panel if this integration registered it."""
    domain_data = hass.data.setdefault(DOMAIN, {})
    if not domain_data.get(_REGISTERED_KEY):
        return
    frontend.async_remove_panel(hass, SIDEBAR_PANEL_URL_PATH, warn_if_unknown=False)
    domain_data[_REGISTERED_KEY] = False
    _LOGGER.info("[%s] Removed the %s sidebar panel", DOMAIN, SIDEBAR_PANEL_TITLE)
