"""The address guard: Mirsad's SSRF guard (see decision 0014).

Every outbound web request passes :meth:`AddressGuard.check` first. The guard resolves the host
name and judges the resolved addresses, not the name, so a name that points at the laptop, the
Docker host, a lab target or the college network is denied even when it looks public. This is the
rule that keeps web tools from ever reaching lab targets (LURAD.md, "Safety by design").

The host is canonicalised to its IDNA/ASCII form before anything else, and that same form is used
both for policy matching and for the resolver, so there is no gap between the name we judge and
the name we would fetch. Addresses are judged with an allow-only-global rule backed by explicit
special-range checks (so multicast, NAT64 and future special ranges are all denied).

Standard-library only on purpose (decision 0014): ``ipaddress`` for the range checks, the
``idna`` codec for host canonicalisation, ``socket`` for the default resolver, ``urllib.parse``
for the URL.
"""

from __future__ import annotations

import ipaddress
import socket
from collections.abc import Callable, Iterable, Sequence
from dataclasses import dataclass
from urllib.parse import urlsplit

from .config import GuardConfig

__all__ = ["AddressGuard", "Resolver", "Verdict"]

Resolver = Callable[[str], Sequence[str]]

_ALLOWED_SCHEMES = frozenset({"http", "https"})

# Carrier-grade NAT (RFC 6598); checked explicitly because ``is_private`` has not always
# included it across Python versions.
_CGNAT = ipaddress.ip_network("100.64.0.0/10")

# NAT64 translation prefixes (RFC 6052 well-known, RFC 8215 local-use). They report as global
# unicast but translate to an embedded IPv4 that can be private or loopback, so deny them outright
# — Mirsad never reaches a public site through NAT64, only by the site's own global address.
_NAT64 = (
    ipaddress.ip_network("64:ff9b::/96"),
    ipaddress.ip_network("64:ff9b:1::/48"),
)


@dataclass(frozen=True, slots=True)
class Verdict:
    """The outcome of an address check.

    ``reason`` is a stable machine-readable slug for the fetch log; ``"ok"`` iff ``allowed``.
    """

    allowed: bool
    reason: str
    host: str
    addresses: tuple[str, ...]


def default_resolver(host: str) -> tuple[str, ...]:
    """Resolve ``host`` to its IPv4 and IPv6 addresses with the system resolver."""
    infos = socket.getaddrinfo(host, None, type=socket.SOCK_STREAM)
    return tuple(dict.fromkeys(info[4][0] for info in infos))


def _canonical_host(host: str) -> str | None:
    """Canonical ASCII form of a host: IDNA/punycode, lower-cased, trailing dots stripped.

    Using the same form for policy matching and for the resolver closes any parser differential
    between the name we judge and the name we would fetch. ``None`` means the host is malformed
    (empty, whitespace, or not IDNA-encodable) and the URL must be denied. IP literals pass
    through unchanged apart from lower-casing.
    """
    stripped = host.rstrip(".")
    if not stripped or any(ch.isspace() for ch in stripped):
        return None
    try:
        ascii_host = stripped.encode("idna").decode("ascii")
    except (UnicodeError, ValueError):
        return None
    # The idna codec leaves already-ASCII labels in their original case; lower-case here so the
    # match and the resolver see one form.
    return ascii_host.lower()


def _canonicalise_patterns(patterns: Iterable[str]) -> tuple[str, ...]:
    """Canonicalise configured host patterns, dropping any that are blank or not encodable.

    Dropping is safe here: a pattern that cannot be canonicalised could never match a canonical
    request host anyway. For a blocked list that is harmless. For an allowlist it would be a
    fail-open (an empty allowlist means "allow everything"), so the caller tracks separately
    whether an allowlist was configured and enforces it even when this returns empty.
    """
    return tuple(canon for raw in patterns if (canon := _canonical_host(raw)) is not None)


def _host_matches(host: str, patterns: Iterable[str]) -> bool:
    """True if canonical ``host`` equals a canonical pattern or is a sub-domain of one.

    ``example.com`` matches ``example.com`` and ``docs.example.com`` but not ``notexample.com``.
    Patterns are canonicalised once at construction, so both sides are already ASCII and lower.
    """
    for pattern in patterns:
        if host == pattern or host.endswith(f".{pattern}"):
            return True
    return False


def _as_ip(value: str) -> ipaddress.IPv4Address | ipaddress.IPv6Address | None:
    try:
        return ipaddress.ip_address(value)
    except ValueError:
        return None


def _unwrap(
    ip: ipaddress.IPv4Address | ipaddress.IPv6Address,
) -> ipaddress.IPv4Address | ipaddress.IPv6Address:
    """Return the embedded IPv4 address of an IPv4-mapped/translated IPv6 address, else ``ip``."""
    if isinstance(ip, ipaddress.IPv6Address):
        if ip.ipv4_mapped is not None:
            return ip.ipv4_mapped
        # 6to4 (``2002::/16``) embeds an IPv4 address that can itself be private or loopback.
        sixtofour = ip.sixtofour
        if sixtofour is not None:
            return sixtofour
    return ip


def _is_blocked_range(ip: ipaddress.IPv4Address | ipaddress.IPv6Address) -> bool:
    """True for any address that must never be reachable from a web tool.

    Allow-only-global is the backstop (``not ip.is_global``); the explicit checks name the ranges
    that are globally routable yet unsafe (multicast, NAT64) or that older Python versions have
    not always classified (CGNAT).
    """
    return (
        ip.is_private
        or ip.is_loopback
        or ip.is_link_local
        or ip.is_multicast
        or ip.is_reserved
        or ip.is_unspecified
        or not ip.is_global
        or (isinstance(ip, ipaddress.IPv4Address) and ip in _CGNAT)
        or (isinstance(ip, ipaddress.IPv6Address) and any(ip in net for net in _NAT64))
    )


class AddressGuard:
    """Decides whether a URL may be fetched. Reachability only; robots.txt, rate limits and the
    cache live in the fetch lane in front of it (decision 0014).
    """

    def __init__(
        self,
        *,
        blocked_cidrs: Iterable[str] = (),
        blocked_hosts: Iterable[str] = (),
        allowed_hosts: Iterable[str] = (),
        resolver: Resolver | None = None,
    ) -> None:
        allowed = tuple(allowed_hosts)
        self._blocked_networks = tuple(
            ipaddress.ip_network(cidr, strict=False) for cidr in blocked_cidrs
        )
        self._blocked_hosts = _canonicalise_patterns(blocked_hosts)
        self._allowed_hosts = _canonicalise_patterns(allowed)
        # Whether an allowlist was configured at all, tracked separately from the canonicalised
        # entries. An allowlist is a restrictive control (Exam and offline modes); if it was
        # configured but every entry failed to canonicalise, it must deny everything (fail closed),
        # not silently fall back to allowing all.
        self._allowlist_configured = any(h.strip() for h in allowed)
        self._resolve: Resolver = resolver if resolver is not None else default_resolver

    @classmethod
    def from_config(cls, config: GuardConfig, *, resolver: Resolver | None = None) -> AddressGuard:
        return cls(
            blocked_cidrs=config.blocked_cidrs,
            blocked_hosts=config.blocked_hosts,
            allowed_hosts=config.allowed_hosts,
            resolver=resolver,
        )

    def _in_blocked_cidr(self, ip: ipaddress.IPv4Address | ipaddress.IPv6Address) -> bool:
        return any(ip in network for network in self._blocked_networks)

    def check(self, url: str) -> Verdict:
        """Judge one URL. Never connects; only parses, matches policy and resolves the name."""
        try:
            parts = urlsplit(url)
            raw_host = parts.hostname
        except ValueError:
            # A malformed URL, e.g. an unterminated IPv6 literal (``http://[::1``).
            return Verdict(False, "malformed-url", "", ())

        scheme = parts.scheme.lower()
        if scheme not in _ALLOWED_SCHEMES:
            return Verdict(False, "scheme-not-allowed", "", ())
        if parts.username is not None or parts.password is not None:
            return Verdict(False, "credentials-in-url", "", ())
        if not raw_host:
            return Verdict(False, "no-host", "", ())
        host = _canonical_host(raw_host)
        if host is None:
            return Verdict(False, "invalid-host", "", ())

        # Course policy first: an explicit block always denies; a non-empty allowlist means the
        # host must match it. Block wins over allow.
        if _host_matches(host, self._blocked_hosts):
            return Verdict(False, "blocked-host", host, ())
        if self._allowlist_configured and not _host_matches(host, self._allowed_hosts):
            return Verdict(False, "not-in-allowlist", host, ())

        literal = _as_ip(host)
        if literal is not None:
            addresses: tuple[str, ...] = (host,)
        else:
            try:
                addresses = tuple(self._resolve(host))
            except OSError:
                return Verdict(False, "unresolvable", host, ())
            if not addresses:
                return Verdict(False, "unresolvable", host, ())

        for address in addresses:
            ip = _as_ip(address)
            if ip is None:
                # A resolver returned something that is not an address; refuse rather than guess.
                return Verdict(False, "unresolvable", host, addresses)
            judged = _unwrap(ip)
            if _is_blocked_range(judged):
                return Verdict(False, "blocked-range", host, addresses)
            if self._in_blocked_cidr(judged) or self._in_blocked_cidr(ip):
                return Verdict(False, "blocked-cidr", host, addresses)

        return Verdict(True, "ok", host, addresses)
