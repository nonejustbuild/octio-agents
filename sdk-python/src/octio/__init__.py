"""Octio: the API market for trading agents (https://www.octio.xyz). Pay per call, only when it works.

>>> from octio import Octio
>>> octio = Octio()  # reads OCTIO_API_KEY
>>> octio.catalog.search("rsi")["items"]
>>> octio.markets.indicator(symbol="NVDA", indicator="rsi", interval="1d").data["latest"]
"""

from .client import (
    CALL_TIMEOUT_MARGIN,
    DEFAULT_BASE_URL,
    DEFAULT_CALL_TIMEOUT,
    DEFAULT_TIMEOUT,
    MAX_ENDPOINT_TIMEOUT,
    SDK_VERSION,
    CallResult,
    Octio,
    call_timeout,
    decode_x402_header,
    encode_x402_header,
    siwe_message,
)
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
    "call_timeout",
    "DEFAULT_BASE_URL",
    "DEFAULT_TIMEOUT",
    "DEFAULT_CALL_TIMEOUT",
    "MAX_ENDPOINT_TIMEOUT",
    "CALL_TIMEOUT_MARGIN",
    "__version__",
]
