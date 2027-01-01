"""Unit tests with a fake transport (no network). Run: python -m unittest discover -s tests"""

from __future__ import annotations

import json
import os
import re
import time
import unittest
import urllib.parse
from typing import Any, Callable, Dict, List, Optional, Tuple

from octio import (
    CALL_TIMEOUT_MARGIN,
    DEFAULT_CALL_TIMEOUT,
    DEFAULT_TIMEOUT,
    MAX_ENDPOINT_TIMEOUT,
    Octio,
    OctioError,
    __version__,
    call_timeout,
    decode_x402_header,
    encode_x402_header,
    siwe_message,
)
from octio._house import HOUSE_GROUPS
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
        req["timeout"] = timeout
        self.calls.append(req)
        handler = self.handlers[min(len(self.calls) - 1, len(self.handlers) - 1)]
        status, hdrs, payload = handler(req)
        raw = b"" if payload is None else json.dumps(payload).encode()
        return status, {"content-type": "application/json", "x-request-id": "req-1", **hdrs}, raw


OWNER = "0x00000000000000000000000000000000000000aa"
TREASURY = "0x0000000000000000000000000000000000000001"
USDC = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913"
TOPUP_OFFER: Dict[str, Any] = {
    "x402Version": 2,
    "error": "Payment required",
    "resource": {"url": "https://www.octio.xyz/v1/credit/topup", "mimeType": "application/json"},
    "accepts": [
        {
            "scheme": "exact",
            "network": "eip155:8453",
            "amount": "5000000",
            "asset": USDC,
            "payTo": TREASURY,
            "maxTimeoutSeconds": 300,
            "extra": {"name": "USD Coin", "version": "2"},
        }
    ],
}


def _topup_offer(r: Dict[str, Any]) -> Tuple[int, Dict[str, str], Any]:
    body = {"error": {"code": "PAYMENT_REQUIRED", "message": "Payment required"}, "quote": {"usdc": "5"}}
    return 402, {"payment-required": encode_x402_header(TOPUP_OFFER)}, body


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
        # The query follows the order of the generated helper's arguments, which is not part of the contract.
        self.assertEqual(sorted(req["query"]), [("closed_only", "true"), ("interval", "1h"), ("symbol", "BTC")])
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

    def test_funding_options(self) -> None:
        answer = {"best": {"id": "topup-usdc-base", "reason": "gasless"}, "options": [], "account": None}
        t = FakeTransport(lambda r: (200, {}, answer))
        octio = Octio(use_env_key=False, transport=t)
        self.assertEqual(octio.funding_options(have="usdc", chain="base", amount=5), answer)
        req = t.calls[0]
        self.assertEqual(req["method"], "GET")
        self.assertEqual(req["path"], "/v1/credit/options")
        self.assertEqual(req["query"], [("have", "usdc"), ("chain", "base"), ("amount", "5")])
        self.assertNotIn("authorization", req["headers"])

    def test_topup_signs_the_offer_and_sends_payment_signature(self) -> None:
        credited = {"credited": "9.1", "balance": "9.1", "tx_hash": "0xbeef", "rate": "0.5315"}
        t = FakeTransport(_topup_offer, lambda r: (200, {}, credited))
        signed: List[Dict[str, Any]] = []

        class Signed:
            signature = b"\xab" * 65

        def sign(typed: Dict[str, Any]) -> Any:
            signed.append(typed)
            return Signed()

        octio = Octio(KEY, transport=t)
        before = int(time.time())
        self.assertEqual(octio.topup(usdc="5", address=OWNER, sign_typed_data=sign), credited)
        self.assertEqual(len(t.calls), 2)
        for call in t.calls:
            self.assertEqual(call["method"], "POST")
            self.assertEqual(call["path"], "/v1/credit/topup")
            self.assertEqual(call["query"], [("usdc", "5")])
            self.assertEqual(call["headers"]["authorization"], f"Bearer {KEY}")
        self.assertNotIn("payment-signature", t.calls[0]["headers"])
        typed = signed[0]
        self.assertEqual(typed["primaryType"], "TransferWithAuthorization")
        self.assertEqual(
            typed["domain"], {"name": "USD Coin", "version": "2", "chainId": 8453, "verifyingContract": USDC}
        )
        self.assertEqual([f["name"] for f in typed["types"]["EIP712Domain"]], ["name", "version", "chainId", "verifyingContract"])
        message = typed["message"]
        self.assertEqual((message["from"], message["to"], message["value"]), (OWNER, TREASURY, 5000000))
        self.assertGreaterEqual(message["validBefore"], before + 300)
        self.assertLess(message["validAfter"], before)
        self.assertRegex(message["nonce"], r"^0x[0-9a-f]{64}$")
        payment = decode_x402_header(t.calls[1]["headers"]["payment-signature"])
        self.assertEqual(payment["x402Version"], 2)
        self.assertEqual(payment["accepted"], TOPUP_OFFER["accepts"][0])
        self.assertEqual(payment["resource"], TOPUP_OFFER["resource"])
        self.assertEqual(payment["payload"]["signature"], "0x" + "ab" * 65)
        self.assertEqual(
            payment["payload"]["authorization"],
            {
                "from": OWNER,
                "to": TREASURY,
                "value": "5000000",
                "validAfter": str(message["validAfter"]),
                "validBefore": str(message["validBefore"]),
                "nonce": message["nonce"],
            },
        )

    def test_topup_reads_the_owner_and_returns_pending(self) -> None:
        pending = {"status": "pending", "payment_id": "pay_1", "tx_hash": None}
        t = FakeTransport(
            _topup_offer,
            lambda r: (200, {}, {"account": {"balance": "0", "owner_address": OWNER}, "options": []}),
            lambda r: (202, {}, pending),
        )
        seen: List[str] = []

        def sign(typed: Dict[str, Any]) -> str:
            seen.append(typed["message"]["from"])
            return "11" * 65

        octio = Octio(KEY, transport=t)
        self.assertEqual(octio.topup(usdc=5, sign_typed_data=sign), pending)
        self.assertEqual(seen, [OWNER])
        self.assertEqual(t.calls[1]["path"], "/v1/credit/options")
        payment = decode_x402_header(t.calls[2]["headers"]["payment-signature"])
        self.assertEqual(payment["payload"]["signature"], "0x" + "11" * 65)

    def test_topup_refuses_an_offer_that_does_not_match(self) -> None:
        base = TOPUP_OFFER["accepts"][0]
        cases = [
            ("amount", {**base, "amount": "50000000"}),
            ("network", {**base, "network": "eip155:1"}),
            ("token", {**base, "asset": "0x0000000000000000000000000000000000000bad"}),
            ("usdg chain", {**base, "network": "eip155:4663"}),
        ]
        for label, accepted in cases:
            offer = {**TOPUP_OFFER, "accepts": [accepted]}
            t = FakeTransport(lambda r, o=offer: (402, {"payment-required": encode_x402_header(o)}, {"error": {}}))
            signed: List[Any] = []
            octio = Octio(KEY, transport=t)
            with self.assertRaises(OctioError) as err:
                octio.topup(usdc="5", address=OWNER, sign_typed_data=lambda typed: signed.append(typed) or "0x")
            self.assertEqual(err.exception.code, "BAD_RESPONSE", label)
            self.assertIn("does not match the request", err.exception.message, label)
            self.assertEqual(signed, [], label)
            self.assertEqual(len(t.calls), 1, label)

    def test_topup_usdg_domain(self) -> None:
        usdg = {
            **TOPUP_OFFER["accepts"][0],
            "network": "eip155:4663",
            "asset": "0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168",
            "extra": {"name": "Global Dollar", "version": "1"},
        }
        offer = {**TOPUP_OFFER, "accepts": [usdg]}
        credited = {"credited": "9", "balance": "9", "tx_hash": "0x1", "rate": "0.53"}
        t = FakeTransport(
            lambda r: (402, {"payment-required": encode_x402_header(offer)}, {"error": {}}),
            lambda r: (200, {}, credited),
        )
        domains: List[Dict[str, Any]] = []

        def sign(typed: Dict[str, Any]) -> str:
            domains.append(typed["domain"])
            return "0x" + "22" * 65

        self.assertEqual(Octio(KEY, transport=t).topup(usdg="5", address=OWNER, sign_typed_data=sign), credited)
        self.assertEqual(
            domains,
            [
                {
                    "name": "Global Dollar",
                    "version": "1",
                    "chainId": 4663,
                    "verifyingContract": "0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168",
                }
            ],
        )

    def test_topup_refusals(self) -> None:
        t = FakeTransport(lambda r: (503, {}, {"error": {"code": "FEATURE_DISABLED", "message": "off"}}))
        sign = lambda typed: "0x"  # noqa: E731
        with self.assertRaises(OctioError) as no_key:
            Octio(use_env_key=False, transport=t).topup(usdc=5, sign_typed_data=sign)
        self.assertEqual(no_key.exception.code, "UNAUTHORIZED")
        octio = Octio(KEY, transport=t)
        bad_inputs: List[Dict[str, Any]] = [
            {},
            {"usdc": 1, "usdg": 1},
            {"usdc": 1, "valid_for_seconds": 600},
            {"usdc": "1.1234567"},
            {"usdc": 0},
        ]
        for kwargs in bad_inputs:
            with self.assertRaises(OctioError) as bad:
                octio.topup(sign_typed_data=sign, address=OWNER, **kwargs)
            self.assertEqual(bad.exception.code, "VALIDATION_FAILED", kwargs)
        self.assertEqual(t.calls, [])
        with self.assertRaises(OctioError) as closed:
            octio.topup(usdg=5, sign_typed_data=sign, address=OWNER)
        self.assertEqual((closed.exception.code, closed.exception.status), ("FEATURE_DISABLED", 503))
        self.assertEqual(t.calls[0]["query"], [("usdg", "5")])

    def test_siwe_message(self) -> None:
        msg = siwe_message(address="0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168", nonce="abc123", issued_at="T")
        self.assertEqual(
            msg,
            "www.octio.xyz wants you to sign in with your Ethereum account:\n"
            "0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168\n\nCreate an Octio API key\n\n"
            "URI: https://www.octio.xyz\nVersion: 1\nChain ID: 4663\nNonce: abc123\nIssued At: T",
        )


def _detail(timeout_ms: int) -> Tuple[int, Dict[str, str], Any]:
    return 200, {}, {"slug": "enclaus-kestrel-scan", "method": "POST", "path": "/enclaus/kestrel-scan", "timeout_ms": timeout_ms}


class TimeoutTests(unittest.TestCase):
    def test_constants(self) -> None:
        self.assertEqual((DEFAULT_TIMEOUT, MAX_ENDPOINT_TIMEOUT, CALL_TIMEOUT_MARGIN), (30.0, 120.0, 15.0))
        self.assertEqual(DEFAULT_CALL_TIMEOUT, 135.0)
        self.assertEqual(call_timeout(10_000), 25.0)
        self.assertEqual(call_timeout(None), 135.0)
        self.assertEqual(call_timeout(0), 135.0)

    def test_unknown_endpoint_waits_for_the_slowest_call(self) -> None:
        t = FakeTransport(lambda r: (200, {}, envelope({"ok": True})))
        octio = Octio(KEY, transport=t)
        octio.call("/enclaus/kestrel-scan", {"target": "x"}, method="POST")
        octio.me()
        self.assertEqual([c["timeout"] for c in t.calls], [135.0, 30.0])

    def test_follows_the_endpoint_timeout_once_read(self) -> None:
        t = FakeTransport(lambda r: _detail(120_000), lambda r: (200, {}, envelope({"ok": True})))
        octio = Octio(KEY, transport=t)
        octio.call_endpoint("enclaus-kestrel-scan", {"target": "x"})
        self.assertEqual([c["timeout"] for c in t.calls], [30.0, 135.0])
        self.assertEqual(t.calls[1]["method"], "POST")

        t2 = FakeTransport(lambda r: _detail(10_000), lambda r: (200, {}, envelope({"ok": True})))
        short = Octio(KEY, transport=t2)
        short.catalog.get("enclaus-kestrel-scan")
        short.call("/enclaus/kestrel-scan", {}, method="POST")
        self.assertEqual([c["timeout"] for c in t2.calls], [30.0, 25.0])

    def test_keeps_a_timeout_the_user_set(self) -> None:
        t = FakeTransport(lambda r: _detail(120_000), lambda r: (200, {}, envelope({"ok": True})))
        octio = Octio(KEY, transport=t, timeout=50)
        octio.call_endpoint("enclaus-kestrel-scan", {})
        octio.call("/enclaus/kestrel-scan", {}, method="POST", timeout=7)
        self.assertEqual([c["timeout"] for c in t.calls], [50, 50, 7])

        t2 = FakeTransport(lambda r: (200, {}, envelope({"ok": True})))
        Octio(KEY, transport=t2).call_endpoint("/enclaus/kestrel-scan", {}, timeout=9)
        # The first request reads the catalog for the method (30 s), the call itself takes the given timeout.
        self.assertEqual([c["timeout"] for c in t2.calls], [30.0, 9])


class ReleaseTests(unittest.TestCase):
    def test_version_matches_pyproject(self) -> None:
        pyproject = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "pyproject.toml")
        with open(pyproject, encoding="utf-8") as f:
            match = re.search(r'^version = "([^"]+)"$', f.read(), re.M)
        self.assertIsNotNone(match)
        self.assertEqual(__version__, match.group(1) if match else None)


class SnapshotTests(unittest.TestCase):
    def test_every_house_group_is_on_the_client(self) -> None:
        # A new first path segment in the catalog needs a type annotation on Octio in client.py.
        octio = Octio(KEY, transport=FakeTransport())
        for name, cls in HOUSE_GROUPS.items():
            self.assertIsInstance(getattr(octio, name), cls)
            self.assertIn(name, Octio.__annotations__)
        for e in HOUSE_ENDPOINTS:
            segs = [s for s in e["path"].split("/") if s]
            if len(segs) < 2:
                continue
            helpers = [n for n in vars(HOUSE_GROUPS[segs[0].replace("-", "_")]) if not n.startswith("__")]
            self.assertTrue(all(n.isidentifier() for n in helpers), helpers)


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
