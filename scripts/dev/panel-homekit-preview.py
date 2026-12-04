"""Serve sofabaton-x-server with one fake X1S hub (the test fakes) for a look
at the panel without a real hub: http://localhost:8485/ui/#/setup/homekit
(the hub's TV) and http://localhost:8485/ui/#/e26a44861b45/wifi/devices
(an Apple Home Wifi Device's buttons, on the shared bridge).

Run from the repo root:
    python scripts/dev/panel-homekit-preview.py
HomeKit runs for real (loopback, no mDNS advertisement). Data goes to a
temporary directory that is deleted on exit.
"""

from __future__ import annotations

import asyncio
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "sofabaton-x-server" / "src"))
sys.path.insert(0, str(ROOT / "sofabaton-x-server" / "tests"))

import uvicorn  # noqa: E402
from fakes import Factory, no_network_discovery  # noqa: E402
from sofabaton import HubConfig  # noqa: E402
from sofabaton_server.app import create_app  # noqa: E402
from sofabaton_server.callbacks import CallbackService  # noqa: E402
from sofabaton_server.config import Settings  # noqa: E402
from sofabaton_server.homekit import HomeKitService  # noqa: E402
from sofabaton_server.manager import HubManager  # noqa: E402

PORT = 8485
MAC = "E2:6A:44:86:1B:45"


async def main() -> None:
    with tempfile.TemporaryDirectory() as data:
        settings = Settings(data_dir=Path(data), port=PORT, callback_port=0, homekit_port=0)
        factory = Factory()
        manager = HubManager(settings, proxy_factory=factory)
        callbacks = CallbackService(manager, settings)
        homekit = HomeKitService(manager, settings, advertise=False, callbacks=callbacks)
        app = create_app(settings, manager=manager, discovery=no_network_discovery(settings, manager), callbacks=callbacks, homekit=homekit)
        server = uvicorn.Server(uvicorn.Config(app, host="127.0.0.1", port=PORT, log_level="info"))
        task = asyncio.create_task(server.serve())
        while not server.started:  # noqa: ASYNC110 - uvicorn says so with a flag only
            await asyncio.sleep(0.1)
        await manager.add(HubConfig(host="192.168.2.151"))
        proxy = factory.latest("192.168.2.151")
        proxy.hub_name = "X1S HUB test"
        proxy.ready(MAC)
        print(f"ready: http://localhost:{PORT}/ui/#/setup/homekit", flush=True)
        await task


if __name__ == "__main__":
    asyncio.run(main())
