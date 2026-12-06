import json
import math
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from ripcord_risk import api as api_mod
from ripcord_risk import engine, fixtures
from ripcord_risk.data.phoenix import PhoenixUnavailable, trader_pda
from ripcord_risk.schemas import TraderRef

SAMPLE = Path(__file__).resolve().parents[1] / "data" / "sample" / "trader_view_handmade.json"


def test_snapshot_from_handmade_trader_view():
    tv = json.loads(SAMPLE.read_text())
    ref = TraderRef(authority="11111111111111111111111111111111", pda_index=0, subaccount_index=0)
    s = engine.snapshot_from_trader_view(tv, {"SOL-PERP": 0.02, "BTC-PERP": 0.01}, ref, ts=1)
    assert s.tier == "AtRisk"
    assert s.score == pytest.approx(862.0, abs=0.1)
    sol, btc = s.positions
    assert sol.side == "long" and sol.mark_price == pytest.approx(255.0)
    assert btc.side == "short" and btc.liq_price is None
    d = math.log(255.0 / 243.8)
    assert s.sigma_distance == pytest.approx(d / 0.02, abs=1e-3)
    assert s.p_liq.h1h == pytest.approx(2 * 0.5 * math.erfc(d / 0.02 / math.sqrt(2)), abs=1e-5)
    assert s.p_liq.h15m <= s.p_liq.h1h <= s.p_liq.h4h


# authority → traderAccount (pdaIndex 0, subaccount 0), from the Rise SDK 0.12.1
# test-fixtures/default-localnet.json `actors` (same Phoenix Eternal program ID as mainnet).
PDA_VECTORS = [
    ("5JPFZBK5R517q1DLxtWiD5s72YMw2DZXtHpsRxjPxtxu", "2YeaRXZYxBbfgWLwVz8oLZ7Sz9MSKQDBwapC4yrCDKra"),
    ("FNb5zCBYbHUCAjZrwDNkZyiJv5JA7S2Wx52Qu7t3gUfD", "A71SHZp8ju4nbmKQviEXvq4eWKKsivV5JMhRutjS3Dr8"),
    ("7isfNVgkf2Wz22DRuB1Yipdk7pLz3wVG8vroJCCQpVKX", "GHkq1eHeZGi96RmGPZ23e3BDEcdfpPzsPwpYdm17SWgc"),
]


@pytest.mark.parametrize("authority,expected", PDA_VECTORS)
def test_trader_pda_matches_sdk_fixture(authority, expected):
    assert trader_pda(authority, 0, 0) == expected
    assert trader_pda(authority, 0, 1) != expected


@pytest.fixture
def client(monkeypatch):
    monkeypatch.setenv("RIPCORD_RISK_MODE", "live")
    return TestClient(api_mod.app)


def test_health(client):
    r = client.get("/health")
    assert r.status_code == 200 and r.json()["ok"] is True


def test_fixture_authority_served_in_live_mode(client):
    a = fixtures.fixture_authority()
    r = client.get(f"/risk/{a}")
    assert r.status_code == 200
    assert r.headers["x-ripcord-source"] == "fixture"
    assert r.json() == json.loads((fixtures.fixtures_dir() / "risk-snapshot.json").read_text())
    r = client.post("/plan", json={"authority": a, "pda_index": 0, "sub": 0})
    assert r.status_code == 200 and r.json()["needed"] is True


def test_live_upstream_failure_is_503_not_fake(client, monkeypatch):
    def boom(*a, **k):
        raise PhoenixUnavailable("unreachable")

    monkeypatch.setattr(api_mod, "live_snapshot", boom)
    r = client.get("/risk/11111111111111111111111111111112")
    assert r.status_code == 503


def test_fixtures_mode_all_routes(monkeypatch):
    monkeypatch.setenv("RIPCORD_RISK_MODE", "fixtures")
    c = TestClient(api_mod.app)
    assert c.get("/risk/anything").json()["score"] == 862
    assert c.post("/plan", json={"authority": "x", "pdaIndex": 0, "subaccountIndex": 0}).json()[
        "steps"
    ]
    s = c.get("/replay/summary?preset=aggressive").json()
    assert s["preset"] == "aggressive" and s["dataSource"] == "synthetic"
    ev = c.get("/replay/events?preset=balanced&limit=5").json()
    assert ev and "liquidatedAt" in ev[0]
    assert len(c.get("/markets/at-risk").json()) == 1


MAINNET = SAMPLE.parent / "trader_view_mainnet_anon.json"


def test_snapshot_from_real_mainnet_trader_view_shape():
    """Real TraderView (identity removed): long BTC 0.0011, positionValue 57.8985, liq 44874."""
    tv = json.loads(MAINNET.read_text())
    ref = TraderRef(authority="11111111111111111111111111111111", pda_index=0, subaccount_index=0)
    s = engine.snapshot_from_trader_view(tv, {"BTC": 0.01}, ref, ts=1)
    assert s.tier == "Safe"
    assert s.effective_collateral_usd == pytest.approx(9.153415)
    assert s.maintenance_margin_usd == pytest.approx(0.723731)
    (btc,) = s.positions
    assert btc.symbol == "BTC" and btc.side == "long"
    assert btc.mark_price == pytest.approx(57.8985 / 0.0011, rel=1e-9)
    assert btc.liq_price == pytest.approx(44874.0)
    assert btc.entry_price == pytest.approx(86023.0)
    # uPnL consistent with a long marked at positionValue/size
    assert btc.unrealized_pnl_usd == pytest.approx(0.0011 * (btc.mark_price - 86023.0), abs=1e-6)


def test_wallet_without_trader_account_is_404(client, monkeypatch):
    from ripcord_risk.data.phoenix import PhoenixNotFound

    def nf(*a, **k):
        raise PhoenixNotFound("HTTP 404")

    monkeypatch.setattr(api_mod, "live_snapshot", nf)
    assert client.get("/risk/11111111111111111111111111111112").status_code == 404


def test_at_risk_live_ranks_real_snapshots_and_never_fixtures(client, monkeypatch, tmp_path):
    from ripcord_risk import at_risk

    wl = tmp_path / "watchlist.json"
    wl.write_text(json.dumps([{"authority": "11111111111111111111111111111112"}]))
    monkeypatch.setenv("RIPCORD_WATCHLIST", str(wl))
    tv = json.loads(MAINNET.read_text())

    class FakeClient:
        def trader_view(self, pda):
            return tv

        def candles(self, *a, **k):
            return []

    monkeypatch.setattr(at_risk, "_scanner", at_risk.AtRiskScanner(FakeClient()))
    r = client.get("/markets/at-risk?limit=5")
    assert r.status_code == 200 and r.headers["x-ripcord-source"] == "live"
    (s,) = r.json()
    assert s["positions"][0]["symbol"] == "BTC" and s["tier"] == "Safe"

    monkeypatch.setenv("RIPCORD_WATCHLIST", str(tmp_path / "missing.json"))
    monkeypatch.setattr(at_risk, "_scanner", at_risk.AtRiskScanner(FakeClient()))
    assert client.get("/markets/at-risk").json() == []


def test_tier_from_margins_matches_sdk_ladder():
    t = engine.tier_from_margins
    # IM 2, cancel 1.4, MM 1, backstop 0.4 (ratios seen on mainnet)
    assert t(2.5, 2, 1.4, 1, 0.4) == "Safe"
    assert t(1.5, 2, 1.4, 1, 0.4) == "AtRisk"
    assert t(1.2, 2, 1.4, 1, 0.4) == "Cancellable"
    assert t(0.9, 2, 1.4, 1, 0.4) == "Liquidatable"
    assert t(0.3, 2, 1.4, 1, 0.4) == "BackstopLiquidatable"
    assert t(-1, 2, 1.4, 1, 0.4) == "HighRisk"
    tv = json.loads(MAINNET.read_text())
    tv.pop("riskTier")
    assert engine.map_tier(None, 79.0, tv) == "Safe"  # EC 9.15 ≥ IM 1.45


def test_replay_routes_serve_committed_results(monkeypatch):
    """Live mode: /replay/* serve data/sample/replay/<preset>.json (real liquidations)."""
    monkeypatch.setenv("RIPCORD_RISK_MODE", "live")
    monkeypatch.setattr(api_mod.at_risk.scanner(), "warm_up", lambda: None, raising=False)
    c = TestClient(api_mod.app)
    r = c.get("/replay/summary?preset=balanced")
    assert r.status_code == 200 and r.headers["x-ripcord-source"] == "replay-phoenix-rest"
    s = r.json()
    assert s["preset"] == "balanced" and s["liquidationsInWindow"] == 2771
    assert s["dataSource"] == "phoenix-rest"
    assert s["stillOpen12hPct"] == pytest.approx(24.94)  # balanced: prevented and still open after 12h (D-014)
    r = c.get("/replay/events?preset=balanced&limit=3000")
    assert r.status_code == 200 and r.headers["x-total-count"] == "2771"
    ev = r.json()
    assert len(ev) == 2771
    assert sum(e["prevented"] for e in ev) == s["liquidationsPrevented"]
    stepped = next(e for e in ev if e["rescueSteps"])
    st = stepped["rescueSteps"][0]
    assert st["kind"] == "ReduceOnly" and 0 < st["reduceFraction"] <= 0.25
    assert st["sizeLots"].isdigit()
    assert stepped["trader"]["authority"].startswith(("anon-", "unresolved"))
    assert len(c.get("/replay/events?preset=aggressive&limit=5&offset=10").json()) == 5


def test_replay_routes_default_to_conservative(monkeypatch):
    """No ?preset= → the pitch headline preset (conservative, 42.8% prevented)."""
    monkeypatch.setenv("RIPCORD_RISK_MODE", "live")
    monkeypatch.setattr(api_mod.at_risk.scanner(), "warm_up", lambda: None, raising=False)
    c = TestClient(api_mod.app)
    s = c.get("/replay/summary").json()
    assert s["preset"] == "conservative"
    assert s["liquidationsPrevented"] == 1186 and s["preventedPct"] == pytest.approx(42.8, abs=0.05)
    assert c.get("/replay/summary?preset=balanced").json()["preventedPct"] == pytest.approx(
        33.09, abs=0.05
    )
    r = c.get("/replay/events?limit=3000")
    assert sum(e["prevented"] for e in r.json()) == 1186
    monkeypatch.setenv("RIPCORD_RISK_MODE", "fixtures")
    assert c.get("/replay/summary").json()["preset"] == "conservative"


def test_sigma_fetch_failure_never_gives_zero_risk(monkeypatch):
    """A failed candle fetch (e.g. Phoenix 429) used to give σ = NaN → 1e-4 floor → P(liq) = 0.
    Now: last good σ for the market, else a conservative per-market default."""

    class Down:
        def candles(self, *a, **k):
            raise PhoenixUnavailable("HTTP 429")

    class Up:
        def candles(self, *a, **k):
            return [{"markHigh": 101.0, "markLow": 99.0, "markClose": 100.0}] * 288

    monkeypatch.setattr(engine, "_SIGMA_GOOD", {})
    s = engine.fetch_sigma(Down(), "SOL")
    assert s == engine.DEFAULT_SIGMA["SOL"] and engine.SIGMA_STALE["SOL"]
    assert engine.fetch_sigma(Down(), "XYZ") == engine.FALLBACK_SIGMA
    good = engine.fetch_sigma(Up(), "SOL")
    assert math.isfinite(good) and good > 0 and not engine.SIGMA_STALE["SOL"]
    assert engine.fetch_sigma(Down(), "SOL") == good  # last good σ wins over the default
    # 2% from liquidation with the default σ is a real, non-zero 1h risk
    from ripcord_risk.models import baseline
    assert baseline.p_first_passage(0.02, engine.DEFAULT_SIGMA["SOL"], 1.0) > 0.01


def test_watchlist_from_env_refs(monkeypatch):
    from ripcord_risk import at_risk

    a, b = "11111111111111111111111111111111", "So11111111111111111111111111111111111111112"
    monkeypatch.setenv("RIPCORD_WATCHLIST_REFS", f"{a}:0:4, {b}\n")
    refs = at_risk.load_watchlist()
    assert [(r.authority, r.pda_index, r.subaccount_index) for r in refs] == [(a, 0, 4), (b, 0, 0)]
    assert at_risk.parse_refs(at_risk.refs_text(refs)) == refs
