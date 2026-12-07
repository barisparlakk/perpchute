"""Request-path Phoenix reads (live.py, D-015): cache hit, 429 retry with Retry-After,
stale-on-failure. httpx.MockTransport, no network, sleeps recorded instead of slept."""

import json
from pathlib import Path

import httpx
import pytest
from fastapi.testclient import TestClient

from ripcord_risk import api as api_mod
from ripcord_risk import engine, live
from ripcord_risk.data import phoenix
from ripcord_risk.data.phoenix import PhoenixClient, PhoenixRateLimited, trader_pda

AUTH = "11111111111111111111111111111112"
PDA = trader_pda(AUTH, 0, 0)
TV = json.loads((Path(__file__).resolve().parents[1] / "data" / "sample"
                 / "trader_view_handmade.json").read_text())
CANDLES = [{"time": i * 300_000, "markHigh": 256.0, "markLow": 254.0, "markClose": 255.0}
           for i in range(288)]
MARKETS = [{"symbol": "SOL-PERP", "baseLotsDecimals": 2, "takerFee": 0.0005},
           {"symbol": "BTC-PERP", "baseLotsDecimals": 4, "takerFee": 0.0005}]


class Phoenix:
    """Mock upstream. `trader_status` is a list consumed per trader-view call (last one sticks)."""

    def __init__(self, trader_status=(200,), retry_after=None):
        self.trader_status = list(trader_status)
        self.retry_after = retry_after
        self.calls: dict[str, int] = {}

    def __call__(self, req: httpx.Request) -> httpx.Response:
        path = req.url.path
        kind = path.split("/")[3] if path.startswith("/v1/view/") else path.split("/")[2]
        self.calls[kind] = self.calls.get(kind, 0) + 1
        if path == f"/v1/view/trader/{PDA}":
            st = self.trader_status.pop(0) if len(self.trader_status) > 1 else self.trader_status[0]
            if st == 429:
                h = {"Retry-After": str(self.retry_after)} if self.retry_after is not None else {}
                return httpx.Response(429, headers=h, json={"error": "rate limited"})
            return httpx.Response(st, json=TV)
        if path.startswith("/v1/candles/"):
            return httpx.Response(200, json=CANDLES)
        if path == "/v1/view/exchange/markets":
            return httpx.Response(200, json=MARKETS)
        return httpx.Response(404, json={})


@pytest.fixture
def mock_phoenix(monkeypatch):
    sleeps: list[float] = []
    monkeypatch.setattr(phoenix.time, "sleep", sleeps.append)
    monkeypatch.setattr(engine, "_MARKET_META", {})
    monkeypatch.setattr(engine, "_SIGMA_GOOD", {})
    live.reset()

    def install(up: Phoenix):
        t = httpx.MockTransport(up)
        live._clients["req"] = PhoenixClient(cache=False, retries=3, deadline_s=3.0,
                                             backoff_s=0.4, transport=t)
        live._clients["quick"] = PhoenixClient(cache=False, retries=1, transport=t)
        return up

    yield install, sleeps
    live.reset()


def test_cache_hit_reads_phoenix_once(mock_phoenix):
    install, _ = mock_phoenix
    up = install(Phoenix())
    a = engine.live_snapshot(AUTH)
    b = engine.live_snapshot(AUTH)
    assert up.calls["trader"] == 1 and up.calls["candles"] == 2  # SOL + BTC, once each
    assert a.stale is None and b.stale is None
    assert b.model_dump(by_alias=True).keys() == a.model_dump(by_alias=True).keys()
    assert "stale" not in b.model_dump(by_alias=True)  # fresh answers omit the optional fields


def test_429_retried_with_retry_after(mock_phoenix):
    install, sleeps = mock_phoenix
    up = install(Phoenix(trader_status=[429, 429, 200], retry_after=1))
    snap = engine.live_snapshot(AUTH)
    assert up.calls["trader"] == 3 and snap.stale is None
    assert sleeps == [1.0, 1.0]  # Retry-After honoured


def test_429_backoff_stays_inside_the_deadline(mock_phoenix):
    install, sleeps = mock_phoenix
    install(Phoenix(trader_status=[429]))
    with pytest.raises(PhoenixRateLimited):
        live.trader_view(PDA)
    assert len(sleeps) == 2 and sum(sleeps) <= 3.0
    assert 0.2 <= sleeps[0] <= 0.4 and 0.4 <= sleeps[1] <= 0.8  # 0.4·2^k with 0.5–1.0 jitter


def test_stale_on_failure_serves_last_good(mock_phoenix, monkeypatch):
    install, _ = mock_phoenix
    up = install(Phoenix(trader_status=[200, 429]))
    fresh = engine.live_snapshot(AUTH)
    monkeypatch.setattr(live.TRADERS, "ttl_s", 0.0)  # expire: next read must refresh
    stale = engine.live_snapshot(AUTH)
    assert up.calls["trader"] == 4  # 1 good + 3 tries that all got 429
    assert stale.stale is True and stale.age_ms is not None and stale.age_ms >= 0
    assert stale.p_liq == fresh.p_liq and stale.score == fresh.score


def test_api_returns_200_stale_not_503(mock_phoenix, monkeypatch):
    install, _ = mock_phoenix
    install(Phoenix(trader_status=[200, 429]))
    monkeypatch.setenv("RIPCORD_RISK_MODE", "live")
    c = TestClient(api_mod.app)
    assert c.get(f"/risk/{AUTH}").status_code == 200
    monkeypatch.setattr(live.TRADERS, "ttl_s", 0.0)
    r = c.get(f"/risk/{AUTH}")
    assert r.status_code == 200 and r.json()["stale"] is True and "ageMs" in r.json()


def test_unknown_trader_429_is_still_503(mock_phoenix, monkeypatch):
    """Nothing cached yet: no data to fall back on, so the honest answer is 503."""
    install, _ = mock_phoenix
    install(Phoenix(trader_status=[429]))
    monkeypatch.setenv("RIPCORD_RISK_MODE", "live")
    assert TestClient(api_mod.app).get(f"/risk/{AUTH}").status_code == 503


def test_sigma_failure_marks_snapshot_stale(mock_phoenix):
    install, _ = mock_phoenix

    class NoCandles(Phoenix):
        def __call__(self, req):
            if req.url.path.startswith("/v1/candles/"):
                return httpx.Response(429, json={})
            return super().__call__(req)

    install(NoCandles())
    snap = engine.live_snapshot(AUTH)
    assert snap.stale is True and snap.p_liq.h1h > 0  # default σ, never the 0.0 bug
