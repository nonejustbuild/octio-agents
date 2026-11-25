"""Octio: the pay-per-call API market for trading agents (https://www.octio.xyz).

>>> from octio import Octio
>>> octio = Octio()  # reads OCTIO_API_KEY
>>> octio.catalog.search("rsi")["items"]
>>> octio.markets.indicator(symbol="NVDA", indicator="rsi", interval="1d").data["latest"]
"""

from .client import DEFAULT_BASE_URL, SDK_VERSION, CallResult, Octio, decode_x402_header, encode_x402_header, siwe_message
from .errors import OctioError
from .house import HOUSE_ENDPOINTS, HOUSE_SNAPSHOT_AT

__version__ = SDK_VERSION

__all__ = [
    "Octio",
    "OctioError",
    "CallResult",
    "siwe_message",
    "encode_x402_header",
    "decode_x402_header",
    "HOUSE_ENDPOINTS",
    "HOUSE_SNAPSHOT_AT",
    "DEFAULT_BASE_URL",
    "__version__",
]
