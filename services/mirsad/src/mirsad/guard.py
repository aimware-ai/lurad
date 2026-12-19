"""The address guard: Mirsad's SSRF guard (see decision 0014).

Every outbound web request passes :meth:`AddressGuard.check` first. The guard resolves the host
name and judges the resolved addresses, not the name, so a name that points at the laptop, the
Docker host, a lab target or the college network is denied even when it looks public. This is the
rule that keeps web tools from ever reaching lab targets (LURAD.md, "Safety by design").

Standard-library only on purpose (decision 0014): ``ipaddress`` for the range checks, ``socket``
for the default resolver, ``urllib.parse`` for the URL.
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


def _normalise_host(host: str) -> str:
    return host.lower().rstrip(".")


def _host_matches(host: str, patterns: Iterable[str]) -> bool:
    """True if ``host`` equals a pattern or is a sub-domain of one.

    ``example.com`` matches ``example.com`` and ``docs.example.com`` but not ``notexample.com``.
    """
    for raw in patterns:
        pattern = _normalise_host(raw)
        if not pattern:
            continue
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
    """True for any address that must never be reachable from a web tool."""
    return (
        ip.is_private
        or ip.is_loopback
        or ip.is_link_local
        or ip.is_multicast
        or ip.is_reserved
        or ip.is_unspecified
        or (isinstance(ip, ipaddress.IPv4Address) and ip in _CGNAT)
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
        self._blocked_networks = tuple(
            ipaddress.ip_network(cidr, strict=False) for cidr in blocked_cidrs
        )
        self._blocked_hosts = tuple(_normalise_host(h) for h in blocked_hosts if h.strip())
        self._allowed_hosts = tuple(_normalise_host(h) for h in allowed_hosts if h.strip())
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
        host = _normalise_host(raw_host)

        # Course policy first: an explicit block always denies; a non-empty allowlist means the
        # host must match it. Block wins over allow.
        if _host_matches(host, self._blocked_hosts):
            return Verdict(False, "blocked-host", host, ())
        if self._allowed_hosts and not _host_matches(host, self._allowed_hosts):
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
