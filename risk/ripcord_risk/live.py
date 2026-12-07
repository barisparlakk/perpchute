"""Request-path Phoenix reads for the API: one shared client, short TTL caches, stale-on-failure.

Why (issue #35): from Hugging Face, `perp-api.phoenix.trade` answers HTTP 429 now and then. Every
`/risk` call used to open a new client and re-fetch the trader view and 24h of candles, and a 429
became a 503 after ~3 s, so the web sat on skeletons. Now:

* one shared client, no disk cache; at most 3 tries per read, never starting a retry later than
  3 s after the first one; Retry-After honoured, otherwise jittered exponential backoff;
* per-key TTL caches: trader view 30 s, order book 10 s, σ 5 min, market meta 1 h;
* when a refresh fails (429, 5xx, network), the last good value is served for up to 15 min and
  the snapshot says so (`stale: true`, `ageMs`). A 404 (no Phoenix account) is never masked.

σ uses a single quick try: on failure `engine.fetch_sigma` already falls back to the last good σ
or a conservative per-market default (D-014), which also marks the answer stale.
"""

from __future__ import annotations

import threading
import time
from collections.abc import Callable
from dataclasses import dataclass
from typing import Any, Generic, TypeVar

from .data.phoenix import PhoenixClient, PhoenixNotFound, PhoenixUnavailable

TRADER_TTL_S = 30.0
BOOK_TTL_S = 10.0
SIGMA_TTL_S = 300.0
MAX_STALE_S = 900.0

T = TypeVar("T")


@dataclass
class Read(Generic[T]):
    value: T
    fetched_at: float  # unix seconds
    stale: bool  # True when a refresh failed and this is an older copy

    @property
    def age_ms(self) -> int:
        return max(0, int((time.time() - self.fetched_at) * 1000))


class TTLCache:
    """key → (value, fetched_at). Thread-safe enough for FastAPI's thread pool: concurrent misses
    may both fetch; the later write wins."""

    def __init__(self, ttl_s: float, max_stale_s: float = MAX_STALE_S):
        self.ttl_s, self.max_stale_s = ttl_s, max_stale_s
        self._d: dict[Any, tuple[Any, float]] = {}
        self._lock = threading.Lock()

    def clear(self) -> None:
        with self._lock:
            self._d.clear()

    def get(self, key: Any, fetch: Callable[[], T]) -> Read[T]:
        now = time.time()
        with self._lock:
            hit = self._d.get(key)
        if hit and now - hit[1] < self.ttl_s:
            return Read(hit[0], hit[1], stale=False)
        try:
            v = fetch()
        except PhoenixNotFound:
            with self._lock:
                self._d.pop(key, None)
            raise
        except PhoenixUnavailable:
            if hit and now - hit[1] < self.max_stale_s:
                return Read(hit[0], hit[1], stale=True)
            raise
        t = time.time()
        with self._lock:
            self._d[key] = (v, t)
        return Read(v, t, stale=False)


_lock = threading.Lock()
_clients: dict[str, PhoenixClient] = {}
TRADERS = TTLCache(TRADER_TTL_S)
BOOKS = TTLCache(BOOK_TTL_S)
SIGMAS = TTLCache(SIGMA_TTL_S)


def client() -> PhoenixClient:
    """Shared request-path client: 3 tries, retries never start > 3 s after the first."""
    with _lock:
        if "req" not in _clients:
            _clients["req"] = PhoenixClient(cache=False, retries=3, deadline_s=3.0,
                                            backoff_s=0.4, timeout=2.5)
        return _clients["req"]


def quick_client() -> PhoenixClient:
    """One try, short timeout: for reads that have a safe fallback (σ)."""
    with _lock:
        if "quick" not in _clients:
            _clients["quick"] = PhoenixClient(cache=False, retries=1, timeout=2.5)
        return _clients["quick"]


def reset() -> None:
    """Tests: drop caches and clients."""
    for c in (TRADERS, BOOKS, SIGMAS):
        c.clear()
    with _lock:
        for c in _clients.values():
            c.close()
        _clients.clear()


def trader_view(pda: str) -> Read[dict]:
    return TRADERS.get(pda, lambda: client().trader_view(pda))


def orderbook(symbol: str) -> Read[Any]:
    return BOOKS.get(symbol, lambda: client().orderbook(symbol))


class _SigmaFallback(PhoenixUnavailable):
    def __init__(self, value: float):
        super().__init__("σ fetch failed, fallback used")
        self.value = value


def sigma(symbol: str) -> Read[float]:
    """σ per √h. A failed fetch is treated like any failed refresh: the cached σ (stale) if there
    is one, else engine.fetch_sigma's fallback (last good / per-market default), marked stale."""
    from . import engine

    def fetch() -> float:
        v = engine.fetch_sigma(quick_client(), symbol)
        if engine.SIGMA_STALE.get(symbol):
            raise _SigmaFallback(v)
        return v

    try:
        return SIGMAS.get(symbol, fetch)
    except _SigmaFallback as e:
        return Read(e.value, time.time(), stale=True)


def market_meta() -> dict[str, dict]:
    """engine.market_meta (1h cache), keeping the old copy if a refresh fails."""
    from . import engine

    try:
        return engine.market_meta(client())
    except PhoenixUnavailable:
        if engine._MARKET_META:
            return engine._MARKET_META
        raise


def warm_up() -> None:
    """Background: load market meta at startup so the first /risk does not pay for it."""

    def run() -> None:
        try:
            market_meta()
        except PhoenixUnavailable:
            pass

    threading.Thread(target=run, daemon=True).start()
