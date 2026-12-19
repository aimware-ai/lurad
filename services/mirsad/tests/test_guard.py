"""Tests for the address guard (decision 0014).

Every test injects a resolver, so no real DNS is used and the resolve-then-judge behaviour is
exercised deterministically.
"""

from __future__ import annotations

import socket
from collections.abc import Mapping, Sequence

import pytest

from mirsad import AddressGuard, GuardConfig, Verdict

LOOPBACK = "127.0.0.1"
UNSPECIFIED = "0.0.0.0"  # noqa: S104 -- test data, not a bind address


def resolver_from(mapping: Mapping[str, Sequence[str]]):
    """Build a resolver that returns fixed addresses and raises for anything unmapped."""

    def resolve(host: str) -> Sequence[str]:
        if host not in mapping:
            raise socket.gaierror(socket.EAI_NONAME, "name does not resolve")
        return mapping[host]

    return resolve


def guard() -> AddressGuard:
    # A resolver that never resolves, so tests that pass literal IPs or expect pre-resolution
    # denials do not accidentally depend on real DNS.
    return AddressGuard(resolver=resolver_from({}))


def test_public_host_is_allowed() -> None:
    g = AddressGuard(resolver=resolver_from({"example.com": ["93.184.216.34"]}))
    verdict = g.check("https://example.com/path?q=1")
    assert verdict == Verdict(True, "ok", "example.com", ("93.184.216.34",))


def test_public_ip_literal_is_allowed() -> None:
    verdict = guard().check("http://1.1.1.1/")
    assert verdict.allowed is True
    assert verdict.reason == "ok"


@pytest.mark.parametrize("scheme", ["ftp", "file", "data", "gopher", "ws", "javascript"])
def test_non_http_schemes_denied(scheme: str) -> None:
    assert guard().check(f"{scheme}://example.com/x").reason == "scheme-not-allowed"


def test_bare_host_without_scheme_denied() -> None:
    assert guard().check("example.com/x").reason == "scheme-not-allowed"


def test_credentials_in_url_denied() -> None:
    assert guard().check("http://user:pass@example.com/").reason == "credentials-in-url"
    assert guard().check("http://user@example.com/").reason == "credentials-in-url"


def test_missing_host_denied() -> None:
    assert guard().check("http:///path").reason == "no-host"


def test_malformed_ipv6_literal_denied() -> None:
    assert guard().check("http://[::1").reason == "malformed-url"


@pytest.mark.parametrize(
    "literal",
    [
        LOOPBACK,
        "10.0.0.5",
        "172.16.9.9",
        "192.168.1.1",
        "169.254.1.1",  # link-local
        "100.64.0.1",  # carrier-grade NAT
        UNSPECIFIED,
        "224.0.0.1",  # multicast
        "[::1]",  # IPv6 loopback
        "[fc00::1]",  # IPv6 unique-local
        "[fe80::1]",  # IPv6 link-local
    ],
)
def test_blocked_ranges_as_literals(literal: str) -> None:
    assert guard().check(f"http://{literal}/").reason == "blocked-range"


def test_name_resolving_to_loopback_is_blocked() -> None:
    g = AddressGuard(resolver=resolver_from({"evil.test": [LOOPBACK]}))
    assert g.check("http://evil.test/").reason == "blocked-range"


def test_any_blocked_address_among_several_denies() -> None:
    # DNS-rebinding defence: a name that points partly inside is rejected.
    g = AddressGuard(resolver=resolver_from({"mixed.test": ["93.184.216.34", "10.1.2.3"]}))
    assert g.check("http://mixed.test/").reason == "blocked-range"


def test_ipv4_mapped_ipv6_loopback_is_unwrapped_and_blocked() -> None:
    g = AddressGuard(resolver=resolver_from({"mapped.test": ["::ffff:127.0.0.1"]}))
    assert g.check("http://mapped.test/").reason == "blocked-range"


def test_obfuscated_decimal_ip_blocked_via_resolved_address() -> None:
    # The host "2130706433" is not a literal IP; the system resolver turns it into 127.0.0.1,
    # which the per-address check then blocks. Modelled here with the injected resolver.
    g = AddressGuard(resolver=resolver_from({"2130706433": [LOOPBACK]}))
    assert g.check("http://2130706433/").reason == "blocked-range"


def test_unresolvable_name_denied() -> None:
    assert guard().check("http://does-not-resolve.test/").reason == "unresolvable"


def test_resolver_returning_empty_denied() -> None:
    g = AddressGuard(resolver=resolver_from({"empty.test": []}))
    assert g.check("http://empty.test/").reason == "unresolvable"


def test_resolver_returning_junk_denied() -> None:
    g = AddressGuard(resolver=resolver_from({"junk.test": ["not-an-ip"]}))
    assert g.check("http://junk.test/").reason == "unresolvable"


def test_blocked_host_exact_and_subdomain() -> None:
    g = AddressGuard(
        blocked_hosts=["target.lab"],
        resolver=resolver_from(
            {"target.lab": ["93.184.216.34"], "api.target.lab": ["93.184.216.34"]}
        ),
    )
    assert g.check("http://target.lab/").reason == "blocked-host"
    assert g.check("http://api.target.lab/").reason == "blocked-host"


def test_blocked_host_does_not_match_lookalike() -> None:
    g = AddressGuard(
        blocked_hosts=["target.lab"],
        resolver=resolver_from({"nottarget.lab": ["93.184.216.34"]}),
    )
    assert g.check("http://nottarget.lab/").allowed is True


def test_reserved_range_trips_before_cidr() -> None:
    g = AddressGuard(
        blocked_cidrs=["203.0.113.0/24"],
        resolver=resolver_from({"college.example": ["203.0.113.7"]}),
    )
    # 203.0.113.0/24 is TEST-NET-3 (reserved), so the built-in range check denies it first;
    # test_blocked_cidr_public_range proves the configurable CIDR path on its own.
    assert g.check("http://college.example/").reason == "blocked-range"


def test_blocked_cidr_public_range() -> None:
    g = AddressGuard(
        blocked_cidrs=["93.184.216.0/24"],
        resolver=resolver_from({"college.example": ["93.184.216.34"]}),
    )
    assert g.check("http://college.example/").reason == "blocked-cidr"


def test_allowlist_permits_listed_and_denies_others() -> None:
    g = AddressGuard(
        allowed_hosts=["owasp.org"],
        resolver=resolver_from(
            {
                "owasp.org": ["93.184.216.34"],
                "cheatsheetseries.owasp.org": ["93.184.216.34"],
                "other.example": ["93.184.216.34"],
            }
        ),
    )
    assert g.check("https://owasp.org/").allowed is True
    assert g.check("https://cheatsheetseries.owasp.org/").allowed is True
    assert g.check("https://other.example/").reason == "not-in-allowlist"


def test_allowlist_still_range_checks() -> None:
    # An allowlisted name that resolves inside is still blocked.
    g = AddressGuard(
        allowed_hosts=["owasp.org"],
        resolver=resolver_from({"owasp.org": ["10.0.0.9"]}),
    )
    assert g.check("https://owasp.org/").reason == "blocked-range"


def test_block_wins_over_allow() -> None:
    g = AddressGuard(
        allowed_hosts=["target.lab"],
        blocked_hosts=["target.lab"],
        resolver=resolver_from({"target.lab": ["93.184.216.34"]}),
    )
    assert g.check("http://target.lab/").reason == "blocked-host"


def test_from_config() -> None:
    config = GuardConfig(blocked_hosts=("target.lab",), allowed_hosts=())
    g = AddressGuard.from_config(config, resolver=resolver_from({"target.lab": ["1.1.1.1"]}))
    assert g.check("http://target.lab/").reason == "blocked-host"


def test_default_resolver_reachable_for_literals_without_network() -> None:
    # No resolver injected: a literal IP must not need DNS.
    assert AddressGuard().check("http://127.0.0.1/").reason == "blocked-range"


def test_host_is_lowercased_in_verdict() -> None:
    g = AddressGuard(resolver=resolver_from({"example.com": ["93.184.216.34"]}))
    assert g.check("https://EXAMPLE.com/").host == "example.com"
