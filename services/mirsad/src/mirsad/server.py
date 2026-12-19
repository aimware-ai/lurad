"""Run the Mirsad service with Uvicorn.

Reads the configuration (``MIRSAD_CONFIG`` file plus ``MIRSAD_`` environment overrides), builds
the app, and binds to the configured host and port (``127.0.0.1:8099`` by default, so the
service is reachable only from the same machine). Uvicorn's own logging is turned off
(``log_config=None``, ``access_log=False``) so the only thing on stderr is Mirsad's own
JSON-line log: the app logs its startup banner and every request itself, which keeps the stream
machine-readable for the Host.
"""

from __future__ import annotations

import uvicorn

from .app import create_app
from .config import MirsadConfig


def main() -> None:
    config = MirsadConfig.load()
    app = create_app(config)
    uvicorn.run(
        app,
        host=config.service.host,
        port=config.service.port,
        log_config=None,
        access_log=False,
    )


if __name__ == "__main__":
    main()
