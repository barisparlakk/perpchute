"""Liquidation pipeline: log parsing and fill → event grouping (formats copied from mainnet)."""

import pytest

from ripcord_risk.data.liquidations import group_events, iso_ms, parse_liquidatees
from ripcord_risk.data.solana import b58encode, pubkey_bytes

PDA = "2YeaRXZYxBbfgWLwVz8oLZ7Sz9MSKQDBwapC4yrCDKra"  # placeholder (SDK localnet vector)


def _log(pk: str, asset: int, side: str) -> str:
    arr = ", ".join(str(b) for b in pubkey_bytes(pk))
    return f"Program log: Position side for trader [{arr}] on asset {asset}: {side}"


def test_parse_liquidatees_mainnet_format():
    logs = [
        "Program EtrnLzgbS7nMMy5fbD42kXiUzGg8XQzJ972Xtk1cjWih invoke [1]",
        "Program log: Phoenix Eternal: Liquidate Via Market Order",
        "Program log: Liquidation targeting asset_id: 0",
        _log(PDA, 0, "Long"),
    ]
    assert parse_liquidatees(logs) == [(PDA, 0, "long")]
    assert parse_liquidatees([]) == []
    assert b58encode(pubkey_bytes(PDA)) == PDA


def _fill(sig, qty, quote, price, ts="2026-12-03T11:38:35Z", sym="SOL"):
    return {"marketSymbol": sym, "baseQty": qty, "quoteQty": quote, "price": price,
            "timestamp": ts, "transactionSignature": sig,
            "instructionType": "LiquidateViaMarketOrder"}


def test_group_events_by_signature_and_side():
    fills = [
        # mainnet row: baseQty −6.54 ↔ liquidation-history side LONG
        _fill("A", "-6.54", "419.3269", "64.1172629969419"),
        _fill("B", "1.0", "-60.0", "60.0", ts="2026-12-03T10:00:00Z"),
        _fill("B", "3.0", "-183.0", "61.0", ts="2026-12-03T10:00:00Z"),
    ]
    ev = group_events(fills)
    assert [e.signature for e in ev] == ["B", "A"]  # time-ordered
    b, a = ev
    assert a.side == "long" and a.size == pytest.approx(6.54) and a.n_fills == 1
    assert a.price == pytest.approx(64.11726, rel=1e-6)
    assert b.side == "short" and b.size == pytest.approx(4.0) and b.n_fills == 2
    assert b.price == pytest.approx(243.0 / 4.0)
    assert b.notional_usd == pytest.approx(243.0)
    assert a.ts == iso_ms("2026-12-03T11:38:35Z") == 1796297915000  # = liquidation-history ts (s) × 1000
