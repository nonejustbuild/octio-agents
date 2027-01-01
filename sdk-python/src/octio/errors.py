"""Octio API errors."""

from __future__ import annotations

from typing import Any, Dict, Optional

# Outcomes the API documents as not charged (the hold was released or never taken).
NOT_CHARGED = frozenset(
    {
        "UNAUTHORIZED",
        "VALIDATION_FAILED",
        "INVALID_PARAMS",
        "INSUFFICIENT_BALANCE",
        "DAILY_CAP_REACHED",
        "KEY_DAILY_CAP_REACHED",
        "PRICE_EXCEEDS_MAX_COST",
        "PAYMENT_REQUIRED",
        "DUPLICATE_REQUEST",
        "ENDPOINT_NOT_FOUND",
        "ENDPOINT_PAUSED",
        "RATE_LIMITED",
        "UPSTREAM_ERROR",
        "UPSTREAM_TIMEOUT",
        "UPSTREAM_TOO_LARGE",
        "UPSTREAM_INVALID_JSON",
        "UPSTREAM_SCHEMA_MISMATCH",
        "UPSTREAM_SUSPICIOUS_CONTENT",
    }
)

PAYMENT_CODES = frozenset(
    {"INSUFFICIENT_BALANCE", "DAILY_CAP_REACHED", "KEY_DAILY_CAP_REACHED", "PRICE_EXCEEDS_MAX_COST", "PAYMENT_REQUIRED"}
)


class OctioError(Exception):
    """An Octio API error: ``{"error": {"code", "message", "fields"?, "call_id"?, "request_id"?}}``.

    ``status`` is 0 when no response arrived (codes NETWORK_ERROR, TIMEOUT). Codes are listed in
    https://www.octio.xyz/llms.txt ("Errors").
    """

    def __init__(
        self,
        status: int,
        code: str,
        message: str,
        *,
        fields: Optional[Dict[str, str]] = None,
        call_id: Optional[str] = None,
        request_id: Optional[str] = None,
        retry_after: Optional[int] = None,
        details: Any = None,
    ) -> None:
        super().__init__(message)
        self.status = status
        self.code = code
        self.message = message
        self.fields = fields
        self.call_id = call_id
        self.request_id = request_id
        self.retry_after = retry_after
        self.details = details

    @property
    def is_payment_problem(self) -> bool:
        """Balance or limits stopped the call: fund the account or raise the limit."""
        return self.code in PAYMENT_CODES

    @property
    def is_upstream(self) -> bool:
        return self.code.startswith("UPSTREAM_")

    @property
    def not_charged(self) -> bool:
        return self.code in NOT_CHARGED

    def to_agent_string(self) -> str:
        """A one-line summary to hand back to an LLM."""
        fields = ""
        if self.fields:
            fields = " Fields: " + "; ".join(f"{k}: {v}" for k, v in self.fields.items())
        charged = " (not charged)" if self.not_charged else ""
        return f"Octio error {self.code}{charged}: {self.message}{fields}"

    def __str__(self) -> str:
        return f"{self.code}: {self.message}"

    def __repr__(self) -> str:
        return f"OctioError(status={self.status!r}, code={self.code!r}, message={self.message!r})"
