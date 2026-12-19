"""Mirsad configuration: ``mirsad.toml`` plus ``MIRSAD_`` environment overrides.

The config is read once at startup into immutable dataclasses. Values come from, in increasing
precedence: the dataclass defaults, the TOML file, then environment variables named
``MIRSAD_<SECTION>__<KEY>`` (section and key upper-cased, two underscores between them). List
values in the environment are comma-separated.

Standard-library only on purpose (see decision 0014): the guard and config are the first Mirsad
increment and pull in no third-party dependency.
"""

from __future__ import annotations

import os
import tomllib
from collections.abc import Mapping
from dataclasses import dataclass, field, replace
from pathlib import Path
from typing import Any

__all__ = ["GuardConfig", "MirsadConfig", "ServiceConfig"]

_ENV_PREFIX = "MIRSAD_"


def _as_str_tuple(value: object, *, where: str) -> tuple[str, ...]:
    """Coerce a TOML array (or already-a-tuple default) to a tuple of stripped strings."""
    if isinstance(value, str):
        # A bare string is almost always a mistake for a list field; reject it loudly rather
        # than silently iterating its characters.
        raise ValueError(f"{where} must be an array of strings, not a string")
    if not isinstance(value, (list, tuple)):
        raise ValueError(f"{where} must be an array of strings")
    out: list[str] = []
    for item in value:
        if not isinstance(item, str):
            raise ValueError(f"{where} must contain only strings")
        trimmed = item.strip()
        if trimmed:
            out.append(trimmed)
    return tuple(out)


def _env_list(raw: str) -> tuple[str, ...]:
    return tuple(part.strip() for part in raw.split(",") if part.strip())


@dataclass(frozen=True, slots=True)
class ServiceConfig:
    """Where the FastAPI service binds (used from increment 2 onward)."""

    host: str = "127.0.0.1"
    port: int = 8099

    @classmethod
    def from_mapping(cls, data: Mapping[str, Any]) -> ServiceConfig:
        cfg = cls()
        if "host" in data:
            host = data["host"]
            if not isinstance(host, str):
                raise ValueError("[service].host must be a string")
            cfg = replace(cfg, host=host)
        if "port" in data:
            port = data["port"]
            if not isinstance(port, int) or isinstance(port, bool):
                raise ValueError("[service].port must be an integer")
            cfg = replace(cfg, port=port)
        return cfg

    def with_env(self, env: Mapping[str, str]) -> ServiceConfig:
        cfg = self
        host = env.get(f"{_ENV_PREFIX}SERVICE__HOST")
        if host is not None:
            cfg = replace(cfg, host=host)
        port = env.get(f"{_ENV_PREFIX}SERVICE__PORT")
        if port is not None:
            try:
                cfg = replace(cfg, port=int(port))
            except ValueError as exc:
                raise ValueError(f"{_ENV_PREFIX}SERVICE__PORT must be an integer") from exc
        return cfg


@dataclass(frozen=True, slots=True)
class GuardConfig:
    """Course-policy inputs to the address guard (see decision 0014).

    ``blocked_cidrs`` and ``blocked_hosts`` always deny (the college and lab networks plus any
    teacher blocks). A non-empty ``allowed_hosts`` turns into a hard allowlist used by Exam and
    offline modes. The guard's always-blocked ranges (loopback, private, link-local, CGNAT,
    multicast, reserved) are built in and not configurable.
    """

    blocked_cidrs: tuple[str, ...] = ()
    blocked_hosts: tuple[str, ...] = ()
    allowed_hosts: tuple[str, ...] = ()

    @classmethod
    def from_mapping(cls, data: Mapping[str, Any]) -> GuardConfig:
        cfg = cls()
        if "blocked_cidrs" in data:
            cfg = replace(
                cfg,
                blocked_cidrs=_as_str_tuple(data["blocked_cidrs"], where="[guard].blocked_cidrs"),
            )
        if "blocked_hosts" in data:
            cfg = replace(
                cfg,
                blocked_hosts=_as_str_tuple(data["blocked_hosts"], where="[guard].blocked_hosts"),
            )
        if "allowed_hosts" in data:
            cfg = replace(
                cfg,
                allowed_hosts=_as_str_tuple(data["allowed_hosts"], where="[guard].allowed_hosts"),
            )
        return cfg

    def with_env(self, env: Mapping[str, str]) -> GuardConfig:
        cfg = self
        blocked_cidrs = env.get(f"{_ENV_PREFIX}GUARD__BLOCKED_CIDRS")
        if blocked_cidrs is not None:
            cfg = replace(cfg, blocked_cidrs=_env_list(blocked_cidrs))
        blocked_hosts = env.get(f"{_ENV_PREFIX}GUARD__BLOCKED_HOSTS")
        if blocked_hosts is not None:
            cfg = replace(cfg, blocked_hosts=_env_list(blocked_hosts))
        allowed_hosts = env.get(f"{_ENV_PREFIX}GUARD__ALLOWED_HOSTS")
        if allowed_hosts is not None:
            cfg = replace(cfg, allowed_hosts=_env_list(allowed_hosts))
        return cfg


@dataclass(frozen=True, slots=True)
class MirsadConfig:
    """The whole Mirsad configuration."""

    service: ServiceConfig = field(default_factory=ServiceConfig)
    guard: GuardConfig = field(default_factory=GuardConfig)

    @classmethod
    def from_toml(cls, path: str | Path) -> MirsadConfig:
        """Parse a ``mirsad.toml`` file. Does not apply environment overrides; use ``load``."""
        return cls.from_toml_text(Path(path).read_text(encoding="utf-8"))

    @classmethod
    def from_toml_text(cls, text: str) -> MirsadConfig:
        """Parse TOML text. Does not apply environment overrides; use ``load`` or ``with_env``."""
        return cls.from_mapping(tomllib.loads(text))

    @classmethod
    def from_mapping(cls, data: Mapping[str, Any]) -> MirsadConfig:
        service_raw = data.get("service", {})
        guard_raw = data.get("guard", {})
        if not isinstance(service_raw, Mapping):
            raise ValueError("[service] must be a table")
        if not isinstance(guard_raw, Mapping):
            raise ValueError("[guard] must be a table")
        return cls(
            service=ServiceConfig.from_mapping(service_raw),
            guard=GuardConfig.from_mapping(guard_raw),
        )

    @classmethod
    def load(cls, *, env: Mapping[str, str] | None = None) -> MirsadConfig:
        """Load from the path in ``MIRSAD_CONFIG`` if set, else from built-in defaults.

        Defaults plus environment overrides mean the service runs with no config file; a file is
        only needed to add the course allow and block lists.
        """
        environ = os.environ if env is None else env
        config_path = environ.get(f"{_ENV_PREFIX}CONFIG")
        base = cls.from_toml(config_path) if config_path else cls()
        return base.with_env(environ)

    def with_env(self, env: Mapping[str, str]) -> MirsadConfig:
        return replace(
            self,
            service=self.service.with_env(env),
            guard=self.guard.with_env(env),
        )
