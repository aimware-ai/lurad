"""The Mirsad FastAPI application: the service shell under ``/mirsad/v1``.

Increment 2 (see decision 0014) is the shell only: a health check, a read-only view of the
effective configuration, structured request logging, and the startup banner. The seven web tools
arrive in later increments.

The interactive docs (Swagger UI, ReDoc) are turned off because FastAPI serves them from a public
CDN, and Mirsad must make no outbound request of its own. The machine-readable OpenAPI schema is
kept at ``/mirsad/v1/openapi.json`` for the TypeScript client (increment 7).
"""

from __future__ import annotations

import time
from collections.abc import AsyncIterator, Awaitable, Callable
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request, Response
from fastapi.middleware.trustedhost import TrustedHostMiddleware
from pydantic import BaseModel

from . import __version__
from .config import MirsadConfig
from .log import Logger, create_logger

API_PREFIX = "/mirsad/v1"


class HealthResponse(BaseModel):
    """The liveness answer."""

    status: str
    version: str


class ServiceView(BaseModel):
    """Where the service is bound."""

    host: str
    port: int


class GuardView(BaseModel):
    """The effective address-guard policy."""

    blocked_cidrs: list[str]
    blocked_hosts: list[str]
    allowed_hosts: list[str]
    allowlist_enabled: bool


class ConfigResponse(BaseModel):
    """The configuration Mirsad actually loaded, after file and environment overrides."""

    service: ServiceView
    guard: GuardView


def create_app(config: MirsadConfig | None = None, *, logger: Logger | None = None) -> FastAPI:
    """Build the Mirsad application.

    ``config`` defaults to :meth:`MirsadConfig.load` (file plus ``MIRSAD_`` environment
    overrides); ``logger`` defaults to a stderr JSON-line logger. Both are injectable for tests.
    """
    cfg = config if config is not None else MirsadConfig.load()
    log = logger if logger is not None else create_logger("mirsad")

    @asynccontextmanager
    async def lifespan(_: FastAPI) -> AsyncIterator[None]:
        log.info(
            "mirsad starting",
            {
                "version": __version__,
                "host": cfg.service.host,
                "port": cfg.service.port,
                "allowlist_enabled": bool(cfg.guard.allowed_hosts),
            },
        )
        yield
        log.info("mirsad stopping")

    app = FastAPI(
        title="Mirsad",
        summary="Lurad's local web intelligence engine",
        version=__version__,
        lifespan=lifespan,
        docs_url=None,
        redoc_url=None,
        openapi_url=f"{API_PREFIX}/openapi.json",
    )
    app.state.config = cfg

    # Reject any request whose Host header is not a loopback name. Mirsad binds to loopback, so
    # the only way to reach it from elsewhere is DNS rebinding — a web page the student opens
    # resolving an attacker host to 127.0.0.1 and calling the service with the attacker's Host
    # header. This denies that before any route runs. (Per-request authentication with a token the
    # Host issues is added with the Host wiring in increment 8; see decision 0014.)
    allowed_hosts = sorted({cfg.service.host, "127.0.0.1", "localhost"})
    app.add_middleware(TrustedHostMiddleware, allowed_hosts=allowed_hosts)

    @app.middleware("http")
    async def _access_log(
        request: Request, call_next: Callable[[Request], Awaitable[Response]]
    ) -> Response:
        start = time.perf_counter()
        response = await call_next(request)
        # The path only, never the query string, so a URL argument can never reach the log.
        log.info(
            "request",
            {
                "method": request.method,
                "path": request.url.path,
                "status": response.status_code,
                "duration_ms": round((time.perf_counter() - start) * 1000, 2),
            },
        )
        return response

    @app.get(f"{API_PREFIX}/health", response_model=HealthResponse, tags=["service"])
    async def health() -> HealthResponse:
        return HealthResponse(status="ok", version=__version__)

    @app.get(f"{API_PREFIX}/config", response_model=ConfigResponse, tags=["service"])
    async def config_view() -> ConfigResponse:
        return ConfigResponse(
            service=ServiceView(host=cfg.service.host, port=cfg.service.port),
            guard=GuardView(
                blocked_cidrs=list(cfg.guard.blocked_cidrs),
                blocked_hosts=list(cfg.guard.blocked_hosts),
                allowed_hosts=list(cfg.guard.allowed_hosts),
                allowlist_enabled=bool(cfg.guard.allowed_hosts),
            ),
        )

    return app
