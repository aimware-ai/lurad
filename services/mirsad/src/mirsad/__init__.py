"""Mirsad, Lurad's local web intelligence engine (see docs/BLUEPRINT.md, "Mirsad")."""

from importlib.metadata import version

from .config import GuardConfig, MirsadConfig, ServiceConfig
from .guard import AddressGuard, Resolver, Verdict

__all__ = [
    "AddressGuard",
    "GuardConfig",
    "MirsadConfig",
    "Resolver",
    "ServiceConfig",
    "Verdict",
    "__version__",
]

__version__ = version("lurad-mirsad")
