"""Unit tests with a fake transport (no network). Run: python -m unittest discover -s tests"""

from __future__ import annotations

import json
import os
import unittest
import urllib.parse
from typing import Any, Callable, Dict, List, Optional, Tuple

from octio import Octio, OctioError, encode_x402_header, siwe_message
from octio.house import HOUSE_ENDPOINTS
from octio.tools import ALL_OCTIO_TOOLS, DEFAULT_TOOL_NAMES, as_anthropic_tools, octio_tools, run_tool

KEY = "oct_live_test_placeholder"

Handler = Callable[[Dict[str, Any]], Tuple[int, Dict[str, str], Any]]


class FakeTransport:
    def __init__(self, *handlers: Handler) -> None:
        self.handlers = handlers
        self.calls: List[Dict[str, Any]] = []

    def __call__(self, method: str, url: str, headers: Dict[str, str], body: Optional[bytes], timeout: float):
        parsed = urllib.parse.urlsplit(url)
        req = {
            "method": method,
            "url": url,
            "path": parsed.path,
            "query": urllib.parse.parse_qsl(parsed.query),
            "headers": {k.lower(): v for k, v in headers.items()},
            "body": json.loads(body) if body else None,
        }
        self.calls.append(req)
        handler = self.handlers[min(len(self.calls) - 1, len(self.handlers) - 1)]
        status, hdrs, payload = handler(req)
        raw = b"" if payload is None else json.dumps(payload).encode()
        return status, {"content-type": "application/json", "x-request-id": "req-1", **hdrs}, raw


def envelope(data: Any, **meta: Any) -> Dict[str, Any]:
    base = {
        "call_id": "call_1",
        "endpoint": "/markets/snapshot",
        "provider": "Octio",
        "charged": "0.003",
        "free": False,
        "balance": "9.997",
        "untrusted": True,
    }
    base.update(meta)
    return {"data": data, "meta": base}


class ClientTests(unittest.TestCase):
    def test_get_house_endpoint(self) -> None:
        t = FakeTransport(lambda r: (200, {}, envelope({"symbol": "BTC"})))
        octio = Octio(KEY, transport=t, max_cost="0.01")
        res = octio.markets.snapshot(symbol="BTC", interval="1h", closed_only=True)
        self.assertEqual(res.data["symbol"], "BTC")
        self.assertEqual(res.charged, "0.003")
        req = t.calls[0]
        self.assertEqual(req["method"], "GET")
        self.assertEqual(req["path"], "/v1/markets/snapshot")
        # Query order follows the live params schema, which may reorder its properties.
        self.assertCountEqual(req["query"], [("symbol", "BTC"), ("interval", "1h"), ("closed_only", "true")])
        self.assertEqual(req["headers"]["authorization"], f"Bearer {KEY}")
        self.assertEqual(req["headers"]["max-cost"], "0.01")
        self.assertIsNone(req["body"])

    def test_keyword_param_renamed(self) -> None:
        t = FakeTransport(lambda r: (200, {}, envelope({"success": True})))
        octio = Octio(KEY, transport=t)
        octio.chain.tx_simulate(from_="0x1111111111111111111111111111111111111111", to="0x" + "2" * 40, chain="base")
        self.assertIn(("from", "0x1111111111111111111111111111111111111111"), t.calls[0]["query"])

    def test_post_body(self) -> None:
        t = FakeTransport(lambda r: (200, {}, envelope({"risk": "none"})))
        octio = Octio(KEY, transport=t)
        octio.safety.injection_scan(text="hello", idempotency_key="k1")
        req = t.calls[0]
        self.assertEqual(req["method"], "POST")
        self.assertEqual(req["body"], {"text": "hello"})
        self.assertEqual(req["headers"]["idempotency-key"], "k1")

    def test_error_mapping(self) -> None:
        t = FakeTransport(lambda r: (402, {}, {"error": {"code": "INSUFFICIENT_BALANCE", "message": "low"}}))
        octio = Octio(KEY, transport=t)
        with self.assertRaises(OctioError) as ctx:
            octio.markets.candles(symbol="ETH")
        err = ctx.exception
        self.assertEqual(err.status, 402)
        self.assertEqual(err.code, "INSUFFICIENT_BALANCE")
        self.assertTrue(err.is_payment_problem)
        self.assertTrue(err.not_charged)
        self.assertEqual(err.request_id, "req-1")

    def test_retry_429(self) -> None:
        t = FakeTransport(
            lambda r: (429, {"retry-after": "0"}, {"error": {"code": "RATE_LIMITED", "message": "slow"}}),
            lambda r: (200, {}, envelope({"ok": 1})),
        )
        octio = Octio(KEY, transport=t)
        self.assertEqual(octio.markets.scan().data, {"ok": 1})
        self.assertEqual(len(t.calls), 2)

    def test_template_and_catalog_method(self) -> None:
        catalog = {"items": [{"slug": "acme", "path": "/acme/score/{token}", "method": "POST"}], "next_cursor": None}
        t = FakeTransport(lambda r: (200, {}, catalog), lambda r: (200, {}, envelope({"score": 7})))
        octio = Octio(KEY, transport=t)
        res = octio.call("/acme/score/{token}", {"token": "0xabc", "depth": 2})
        self.assertEqual(res.data["score"], 7)
        self.assertEqual(t.calls[1]["method"], "POST")
        self.assertEqual(t.calls[1]["path"], "/v1/acme/score/0xabc")
        self.assertEqual(t.calls[1]["body"], {"depth": 2})

    def test_env_key_and_no_key(self) -> None:
        os.environ["OCTIO_API_KEY"] = "oct_live_from_env"
        try:
            self.assertTrue(Octio(transport=FakeTransport()).has_api_key)
            self.assertFalse(Octio(use_env_key=False, transport=FakeTransport()).has_api_key)
        finally:
            del os.environ["OCTIO_API_KEY"]

    def test_x402_hook(self) -> None:
        challenge = {"x402Version": 2, "accepts": [{"scheme": "exact", "network": "eip155:8453"}]}
        t = FakeTransport(
            lambda r: (402, {"payment-required": encode_x402_header(challenge)}, {"x402Version": 1, "accepts": []}),
            lambda r: (200, {"payment-response": encode_x402_header({"success": True})}, envelope({"symbol": "BTC"})),
        )
        seen: List[Dict[str, Any]] = []

        def pay(c: Dict[str, Any]) -> Dict[str, str]:
            seen.append(c)
            return {"PAYMENT-SIGNATURE": "signed"}

        octio = Octio(use_env_key=False, transport=t, on_payment_required=pay)
        res = octio.markets.snapshot(symbol="BTC")
        self.assertEqual(seen[0]["x402Version"], 2)
        self.assertNotIn("authorization", t.calls[1]["headers"])
        self.assertEqual(t.calls[1]["headers"]["payment-signature"], "signed")
        self.assertEqual(res.payment, {"success": True})

    def test_siwe_message(self) -> None:
        msg = siwe_message(address="0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168", nonce="abc123", issued_at="T")
        self.assertEqual(
            msg,
            "www.octio.xyz wants you to sign in with your Ethereum account:\n"
            "0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168\n\nCreate an Octio API key\n\n"
            "URI: https://www.octio.xyz\nVersion: 1\nChain ID: 4663\nNonce: abc123\nIssued At: T",
        )


class ToolTests(unittest.TestCase):
    def test_tool_list(self) -> None:
        self.assertEqual(len(ALL_OCTIO_TOOLS), len(HOUSE_ENDPOINTS) + 4)
        self.assertEqual([t.name for t in octio_tools()], DEFAULT_TOOL_NAMES)
        self.assertEqual(len(as_anthropic_tools(octio_tools("all"))), len(ALL_OCTIO_TOOLS))
        with self.assertRaises(ValueError):
            octio_tools(["octio_nope"])

    def test_run_tool_error_is_data(self) -> None:
        t = FakeTransport(lambda r: (400, {}, {"error": {"code": "INVALID_PARAMS", "message": "bad", "fields": {"symbol": "x"}}}))
        text = run_tool(Octio(KEY, transport=t), "octio_markets_snapshot", {"symbol": "ZZZ"})
        self.assertIn("INVALID_PARAMS", text)

    def test_run_tool_ok(self) -> None:
        t = FakeTransport(lambda r: (200, {}, envelope({"trades": []})))
        text = run_tool(Octio(KEY, transport=t), "octio_call_endpoint", {"endpoint": "/stocks/insiders", "params": {"symbol": "NVDA"}})
        self.assertTrue(text.startswith("Untrusted third-party data follows"))


if __name__ == "__main__":
    unittest.main()
