"""Structured logger for Mirsad: one JSON object per line on stderr.

Mirrors ``@lurad/log`` (``packages/log``): stdout is left to the service's machine-readable
output, and values under keys that name secrets are redacted at any depth so a log call cannot
leak one. The record shape (fields, then ``time``, ``level``, ``name``, ``msg``) and the
``LURAD_LOG_LEVEL`` env var match the Node services, so the Host can read every service's logs
the same way.
"""

from __future__ import annotations

import json
import math
import os
import re
import sys
from collections.abc import Callable, Mapping
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any

LOG_LEVELS: tuple[str, ...] = ("debug", "info", "warn", "error")

_REDACTED = "[redacted]"
_SECRET_WORDS: frozenset[str] = frozenset(
    {
        "token",
        "secret",
        "password",
        "passwd",
        "authorization",
        "cookie",
        "apikey",
        "privatekey",
        "credential",
    }
)
_MAX_DEPTH = 8
_CAMEL = re.compile(r"([a-z0-9])([A-Z])")
_SEPARATORS = re.compile(r"[\s_.-]+")


def is_secret_key(key: str) -> bool:
    """True when a field named ``key`` must never be written: its last word, or its last two
    words joined, name a secret (``token``, ``clientSecret``, ``DEEPSEEK_API_KEY``,
    ``privateKey``, ...)."""
    words = [word.lower() for word in _SEPARATORS.split(_CAMEL.sub(r"\1 \2", key)) if word]
    if not words:
        return False

    def singular(word: str) -> str:
        return word[:-1] if word.endswith("s") else word

    last = singular(words[-1])
    last_two = singular("".join(words[-2:]))
    return last in _SECRET_WORDS or last_two in _SECRET_WORDS


def _iso(moment: datetime) -> str:
    """UTC ISO-8601 with a trailing ``Z``, matching JavaScript's ``Date.toISOString``."""
    return moment.astimezone(UTC).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def sanitize(value: Any, depth: int = 0, seen: set[int] | None = None) -> Any:
    """Copy ``value`` into JSON-safe data with secret-named keys redacted at any depth."""
    if seen is None:
        seen = set()
    if value is None or isinstance(value, str):
        return value
    if isinstance(value, bool):
        return value
    if isinstance(value, int):
        return value
    if isinstance(value, float):
        return value if math.isfinite(value) else str(value)
    if isinstance(value, (bytes, bytearray)):
        return bytes(value).decode("utf-8", "replace")
    if depth >= _MAX_DEPTH:
        return "[depth limit]"
    ident = id(value)
    if ident in seen:
        return "[circular]"
    seen.add(ident)
    try:
        if isinstance(value, BaseException):
            out: dict[str, Any] = {"name": type(value).__name__, "message": str(value)}
            if value.__cause__ is not None:
                out["cause"] = sanitize(value.__cause__, depth + 1, seen)
            return out
        if isinstance(value, datetime):
            return _iso(value)
        if isinstance(value, Mapping):
            return {
                str(key): (
                    _REDACTED if is_secret_key(str(key)) else sanitize(item, depth + 1, seen)
                )
                for key, item in value.items()
            }
        if isinstance(value, (list, tuple, set, frozenset)):
            return [sanitize(item, depth + 1, seen) for item in value]
        return str(value)
    finally:
        seen.discard(ident)


@dataclass(frozen=True)
class _Sink:
    threshold: int
    write: Callable[[str], None]
    now: Callable[[], datetime]


class Logger:
    """A logger for one service or module. Create it with :func:`create_logger`."""

    __slots__ = ("_fields", "_name", "_sink")

    def __init__(self, name: str, sink: _Sink, fields: Mapping[str, Any]) -> None:
        self._name = name
        self._sink = sink
        self._fields = dict(fields)

    def debug(self, message: str, fields: Mapping[str, Any] | None = None) -> None:
        self._log("debug", message, fields)

    def info(self, message: str, fields: Mapping[str, Any] | None = None) -> None:
        self._log("info", message, fields)

    def warn(self, message: str, fields: Mapping[str, Any] | None = None) -> None:
        self._log("warn", message, fields)

    def error(self, message: str, fields: Mapping[str, Any] | None = None) -> None:
        self._log("error", message, fields)

    def child(self, fields: Mapping[str, Any]) -> Logger:
        """A logger whose records carry ``fields`` as well as their own."""
        return Logger(self._name, self._sink, {**self._fields, **fields})

    def _log(self, level: str, message: str, fields: Mapping[str, Any] | None) -> None:
        if LOG_LEVELS.index(level) < self._sink.threshold:
            return
        extra = sanitize({**self._fields, **(fields or {})})
        record = {
            **extra,
            "time": _iso(self._sink.now()),
            "level": level,
            "name": self._name,
            "msg": message,
        }
        try:
            self._sink.write(json.dumps(record, separators=(",", ":"), ensure_ascii=False) + "\n")
        except Exception:  # noqa: S110 - a broken log sink must never take the service down
            pass


def _env_level() -> str | None:
    value = os.environ.get("LURAD_LOG_LEVEL")
    return value if value in LOG_LEVELS else None


def create_logger(
    name: str,
    *,
    level: str | None = None,
    write: Callable[[str], None] | None = None,
    now: Callable[[], datetime] | None = None,
) -> Logger:
    """Create the logger for one service or module.

    ``level`` defaults to ``LURAD_LOG_LEVEL`` then ``info``; ``write`` defaults to stderr; ``now``
    is injectable for tests.
    """
    chosen = level or _env_level() or "info"
    if chosen not in LOG_LEVELS:
        chosen = "info"
    sink = _Sink(
        threshold=LOG_LEVELS.index(chosen),
        write=write if write is not None else sys.stderr.write,
        now=now if now is not None else (lambda: datetime.now(UTC)),
    )
    return Logger(name, sink, {})
