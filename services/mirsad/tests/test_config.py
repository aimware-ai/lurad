"""Tests for Mirsad configuration loading (decision 0014)."""

from __future__ import annotations

from pathlib import Path

import pytest

from mirsad import GuardConfig, MirsadConfig, ServiceConfig

SAMPLE = """
[service]
host = "0.0.0.0"
port = 9000

[guard]
blocked_cidrs = ["10.0.0.0/8", "192.168.0.0/16"]
blocked_hosts = ["target.lab", "college.local"]
allowed_hosts = ["owasp.org"]
"""


def test_defaults() -> None:
    config = MirsadConfig()
    assert config.service == ServiceConfig(host="127.0.0.1", port=8099)
    assert config.guard == GuardConfig(blocked_cidrs=(), blocked_hosts=(), allowed_hosts=())


def test_empty_toml_is_defaults() -> None:
    assert MirsadConfig.from_toml_text("") == MirsadConfig()


def test_from_toml_text() -> None:
    config = MirsadConfig.from_toml_text(SAMPLE)
    assert config.service.host == "0.0.0.0"  # noqa: S104 -- asserting parsed test data
    assert config.service.port == 9000
    assert config.guard.blocked_cidrs == ("10.0.0.0/8", "192.168.0.0/16")
    assert config.guard.blocked_hosts == ("target.lab", "college.local")
    assert config.guard.allowed_hosts == ("owasp.org",)


def test_from_toml_reads_file(tmp_path: Path) -> None:
    path = tmp_path / "mirsad.toml"
    path.write_text(SAMPLE, encoding="utf-8")
    config = MirsadConfig.from_toml(path)
    assert config.guard.blocked_hosts == ("target.lab", "college.local")


def test_list_fields_strip_and_drop_blanks() -> None:
    config = MirsadConfig.from_toml_text('[guard]\nblocked_hosts = [" a.test ", "", "b.test"]\n')
    assert config.guard.blocked_hosts == ("a.test", "b.test")


def test_bare_string_for_list_field_rejected() -> None:
    with pytest.raises(ValueError, match="must be an array of strings"):
        MirsadConfig.from_toml_text('[guard]\nblocked_hosts = "target.lab"\n')


def test_non_integer_port_rejected() -> None:
    with pytest.raises(ValueError, match="port must be an integer"):
        MirsadConfig.from_toml_text('[service]\nport = "9000"\n')


def test_boolean_port_rejected() -> None:
    with pytest.raises(ValueError, match="port must be an integer"):
        MirsadConfig.from_toml_text("[service]\nport = true\n")


def test_section_must_be_table() -> None:
    with pytest.raises(ValueError, match=r"\[service\] must be a table"):
        MirsadConfig.from_toml_text("service = 1\n")


def test_env_overrides_scalars() -> None:
    env = {"MIRSAD_SERVICE__HOST": "10.1.1.1", "MIRSAD_SERVICE__PORT": "7000"}
    config = MirsadConfig().with_env(env)
    assert config.service.host == "10.1.1.1"
    assert config.service.port == 7000


def test_env_overrides_lists() -> None:
    env = {"MIRSAD_GUARD__BLOCKED_HOSTS": "a.test, b.test ,c.test"}
    config = MirsadConfig().with_env(env)
    assert config.guard.blocked_hosts == ("a.test", "b.test", "c.test")


def test_env_bad_port_rejected() -> None:
    with pytest.raises(ValueError, match="PORT must be an integer"):
        MirsadConfig().with_env({"MIRSAD_SERVICE__PORT": "not-a-number"})


def test_env_overrides_file(tmp_path: Path) -> None:
    path = tmp_path / "mirsad.toml"
    path.write_text(SAMPLE, encoding="utf-8")
    env = {"MIRSAD_CONFIG": str(path), "MIRSAD_SERVICE__PORT": "7777"}
    config = MirsadConfig.load(env=env)
    assert config.service.port == 7777  # env wins over the file
    assert config.guard.blocked_hosts == ("target.lab", "college.local")  # file still applies


def test_load_without_file_is_defaults_plus_env() -> None:
    config = MirsadConfig.load(env={"MIRSAD_SERVICE__PORT": "7001"})
    assert config.service == ServiceConfig(host="127.0.0.1", port=7001)
    assert config.guard == GuardConfig()
