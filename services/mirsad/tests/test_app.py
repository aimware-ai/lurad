"""Tests for the Mirsad FastAPI shell (``mirsad.app``)."""

from __future__ import annotations

import json
from typing import Any

from fastapi.testclient import TestClient

from mirsad import __version__
from mirsad.app import API_PREFIX, create_app
from mirsad.config import GuardConfig, MirsadConfig, ServiceConfig
from mirsad.log import create_logger


class _Capture:
    def __init__(self) -> None:
        self.lines: list[str] = []

    def write(self, line: str) -> None:
        self.lines.append(line)

    def records(self) -> list[dict[str, Any]]:
        return [json.loads(line) for line in self.lines]


def _client(config: MirsadConfig | None = None, sink: _Capture | None = None) -> TestClient:
    writer = (sink or _Capture()).write
    app = create_app(config or MirsadConfig(), logger=create_logger("mirsad.test", write=writer))
    # base_url sets the Host header to a loopback name the TrustedHostMiddleware allows.
    return TestClient(app, base_url="http://localhost")


def test_health_ok() -> None:
    with _client() as client:
        response = client.get(f"{API_PREFIX}/health")
    assert response.status_code == 200
    assert response.json() == {"status": "ok", "version": __version__}


def test_config_defaults() -> None:
    with _client() as client:
        response = client.get(f"{API_PREFIX}/config")
    assert response.status_code == 200
    body = response.json()
    assert body["service"] == {"host": "127.0.0.1", "port": 8099}
    assert body["guard"] == {
        "blocked_cidrs": [],
        "blocked_hosts": [],
        "allowed_hosts": [],
        "allowlist_enabled": False,
    }


def test_config_reflects_loaded_values() -> None:
    config = MirsadConfig(
        service=ServiceConfig(host="198.51.100.7", port=9000),
        guard=GuardConfig(
            blocked_cidrs=("10.0.0.0/8",),
            blocked_hosts=("target.lab",),
            allowed_hosts=("example.com",),
        ),
    )
    with _client(config) as client:
        response = client.get(f"{API_PREFIX}/config")
    body = response.json()
    assert body["service"] == {"host": "198.51.100.7", "port": 9000}
    assert body["guard"]["blocked_cidrs"] == ["10.0.0.0/8"]
    assert body["guard"]["blocked_hosts"] == ["target.lab"]
    assert body["guard"]["allowed_hosts"] == ["example.com"]
    assert body["guard"]["allowlist_enabled"] is True


def test_interactive_docs_are_disabled() -> None:
    with _client() as client:
        assert client.get("/docs").status_code == 404
        assert client.get("/redoc").status_code == 404


def test_openapi_schema_is_served() -> None:
    with _client() as client:
        response = client.get(f"{API_PREFIX}/openapi.json")
    assert response.status_code == 200
    schema = response.json()
    assert f"{API_PREFIX}/health" in schema["paths"]
    assert f"{API_PREFIX}/config" in schema["paths"]


def test_requests_are_logged_without_the_query_string() -> None:
    sink = _Capture()
    with _client(sink=sink) as client:
        client.get(f"{API_PREFIX}/health?token=should-not-be-logged")
    request_logs = [r for r in sink.records() if r.get("msg") == "request"]
    assert request_logs, "every request should be logged"
    entry = request_logs[-1]
    assert entry["method"] == "GET"
    assert entry["path"] == f"{API_PREFIX}/health"
    assert entry["status"] == 200
    assert isinstance(entry["duration_ms"], (int, float))
    assert "token" not in json.dumps(entry)


def test_rejects_untrusted_host_header() -> None:
    # A DNS-rebinding request carries the attacker's hostname as its Host header; it must be
    # denied before any route runs.
    with _client() as client:
        response = client.get(f"{API_PREFIX}/health", headers={"host": "evil.example"})
    assert response.status_code == 400


def test_allows_a_configured_non_loopback_host_header() -> None:
    config = MirsadConfig(service=ServiceConfig(host="mirsad.internal", port=8099))
    app = create_app(config, logger=create_logger("mirsad.test", write=lambda _: None))
    with TestClient(app, base_url="http://mirsad.internal") as client:
        assert client.get(f"{API_PREFIX}/health").status_code == 200


def test_startup_banner_is_logged() -> None:
    sink = _Capture()
    with _client(sink=sink):
        pass
    messages = [r["msg"] for r in sink.records()]
    assert "mirsad starting" in messages
    assert "mirsad stopping" in messages
