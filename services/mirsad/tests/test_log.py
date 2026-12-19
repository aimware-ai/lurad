"""Tests for the Mirsad structured logger (``mirsad.log``)."""

from __future__ import annotations

import json
from datetime import UTC, datetime
from typing import Any

import pytest

from mirsad.log import create_logger, is_secret_key, sanitize


class _Capture:
    """A write sink that records the JSON records it is given."""

    def __init__(self) -> None:
        self.lines: list[str] = []

    def write(self, line: str) -> None:
        self.lines.append(line)

    def records(self) -> list[dict[str, Any]]:
        return [json.loads(line) for line in self.lines]


def _fixed_clock() -> datetime:
    return datetime(2026, 1, 2, 3, 4, 5, 678000, tzinfo=UTC)


def _logger(level: str = "debug") -> tuple[Any, _Capture]:
    sink = _Capture()
    logger = create_logger("mirsad.test", level=level, write=sink.write, now=_fixed_clock)
    return logger, sink


def test_record_shape_and_order() -> None:
    logger, sink = _logger()
    logger.info("hello", {"url": "https://example.test"})
    (record,) = sink.records()
    assert list(record) == ["url", "time", "level", "name", "msg"]
    assert record["time"] == "2026-01-02T03:04:05.678Z"
    assert record["level"] == "info"
    assert record["name"] == "mirsad.test"
    assert record["msg"] == "hello"
    assert record["url"] == "https://example.test"


def test_level_threshold_filters_below() -> None:
    logger, sink = _logger(level="warn")
    logger.debug("dropped")
    logger.info("dropped")
    logger.warn("kept")
    logger.error("kept")
    assert [r["level"] for r in sink.records()] == ["warn", "error"]


def test_unknown_level_falls_back_to_info() -> None:
    sink = _Capture()
    logger = create_logger("mirsad.test", level="nonsense", write=sink.write, now=_fixed_clock)
    logger.debug("dropped")
    logger.info("kept")
    assert [r["level"] for r in sink.records()] == ["info"]


@pytest.mark.parametrize(
    "key",
    [
        "token",
        "tokens",
        "secret",
        "password",
        "passwd",
        "authorization",
        "cookie",
        "apiKey",
        "api_key",
        "DEEPSEEK_API_KEY",
        "clientSecret",
        "privateKey",
        "private_key",
        "credential",
        "credentials",
        "x.access.token",
    ],
)
def test_is_secret_key_true(key: str) -> None:
    assert is_secret_key(key) is True


@pytest.mark.parametrize("key", ["url", "status", "name", "keyboard", "tokenizer", "account", ""])
def test_is_secret_key_false(key: str) -> None:
    assert is_secret_key(key) is False


def test_secret_keys_are_redacted_at_any_depth() -> None:
    logger, sink = _logger()
    logger.info(
        "request",
        {
            "authorization": "Bearer abc",
            "nested": {"DEEPSEEK_API_KEY": "sk-123", "ok": 1},
            "list": [{"password": "p"}],
        },
    )
    (record,) = sink.records()
    assert record["authorization"] == "[redacted]"
    assert record["nested"] == {"DEEPSEEK_API_KEY": "[redacted]", "ok": 1}
    assert record["list"] == [{"password": "[redacted]"}]


def test_child_merges_fields_and_child_wins() -> None:
    logger, sink = _logger()
    child = logger.child({"lab": "hello-lab", "stage": "a"})
    child.info("msg", {"stage": "b"})
    (record,) = sink.records()
    assert record["lab"] == "hello-lab"
    assert record["stage"] == "b"


def test_sanitize_handles_circular_references() -> None:
    node: dict[str, Any] = {"name": "n"}
    node["self"] = node
    out = sanitize(node)
    assert out["name"] == "n"
    assert out["self"] == "[circular]"


def test_sanitize_depth_limit() -> None:
    deep: dict[str, Any] = {}
    cursor = deep
    for _ in range(12):
        nxt: dict[str, Any] = {}
        cursor["child"] = nxt
        cursor = nxt
    out = sanitize(deep)
    text = json.dumps(out)
    assert "[depth limit]" in text


def test_sanitize_non_finite_floats_become_strings() -> None:
    assert sanitize(float("inf")) == "inf"
    assert sanitize(float("nan")) == "nan"
    assert sanitize(1.5) == 1.5


def test_sanitize_exception_is_structured() -> None:
    try:
        raise ValueError("boom") from KeyError("cause")
    except ValueError as error:
        out = sanitize(error)
    assert out["name"] == "ValueError"
    assert out["message"] == "boom"
    assert out["cause"]["name"] == "KeyError"


def test_broken_sink_does_not_raise() -> None:
    def explode(_: str) -> None:
        raise RuntimeError("sink down")

    logger = create_logger("mirsad.test", level="info", write=explode, now=_fixed_clock)
    logger.info("should not raise")  # must not propagate
