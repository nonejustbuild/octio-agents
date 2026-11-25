"""Static list of Octio house endpoints (snapshot of the live catalog, see house_endpoints.json)."""

from __future__ import annotations

import json
from importlib import resources
from typing import Any, Dict, List


def _load() -> Dict[str, Any]:
    text = resources.files("octio").joinpath("house_endpoints.json").read_text(encoding="utf-8")
    return json.loads(text)


_DATA = _load()

#: Each: slug, method, path, name, description, price, free_calls, params_schema (JSON Schema).
HOUSE_ENDPOINTS: List[Dict[str, Any]] = _DATA["endpoints"]
HOUSE_SNAPSHOT_AT: str = _DATA["fetched_at"]
HOUSE_METHODS: Dict[str, str] = {e["path"]: e["method"] for e in HOUSE_ENDPOINTS}
