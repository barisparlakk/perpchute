"""Phoenix REST client (read-only, public endpoints, no key).

Routes are copied from the Rise TS SDK source (`@ellipsis-labs/rise` 0.12.1, `src/api/**/client.ts`).
None of them had been run successfully from the dev machine when this was written (the agent
sandbox could not reach perp-api.phoenix.trade) — see risk/DATA.md. Field names come from the SDK
zod schemas; anything we *infer* rather than read is marked [VERIFY].

Every raw response is cached under risk/data/raw/ so a replay/report can be re-run offline and
reproduced byte-for-byte.
"""

from __future__ import annotations

import hashlib
import json
import os
import time
from pathlib import Path
from typing import Any

import httpx

DEFAULT_API_URL = "https://perp-api.phoenix.trade"
RISK_DIR = Path(__file__).resolve().parents[2]
RAW_DIR = RISK_DIR / "data" / "raw"

# Phoenix Eternal program (Rise SDK src/core/constants.ts PHOENIX_PROGRAM_ADDRESS).
PHOENIX_PROGRAM_ID = "EtrnLzgbS7nMMy5fbD42kXiUzGg8XQzJ972Xtk1cjWih"


class PhoenixUnavailable(RuntimeError):
    """Upstream unreachable or returned an error; callers decide how to degrade."""


def api_url() -> str:
    return os.environ.get("PHOENIX_API_URL", DEFAULT_API_URL).rstrip("/")


def _cache_path(path: str, params: dict[str, Any] | None) -> Path:
    key = path + "?" + json.dumps(params or {}, sort_keys=True)
    h = hashlib.sha1(key.encode()).hexdigest()[:16]
    safe = path.strip("/").replace("/", "_")[:80]
    return RAW_DIR / f"{safe}__{h}.json"


class PhoenixClient:
    def __init__(
        self,
        base_url: str | None = None,
        timeout: float = 10.0,
        cache: bool = True,
        retries: int = 5,
    ):
        self.base_url = (base_url or api_url()).rstrip("/")
        self.cache = cache
        self.retries = retries
        self._http = httpx.Client(
            base_url=self.base_url,
            timeout=timeout,
            headers={"User-Agent": "ripcord-risk/0.1", "Accept": "application/json"},
        )

    def close(self) -> None:
        self._http.close()

    def get(self, path: str, params: dict[str, Any] | None = None) -> Any:
        params = {k: v for k, v in (params or {}).items() if v is not None}
        last_exc: Exception | None = None
        for attempt in range(self.retries):
            try:
                r = self._http.get(path, params=params)
                if r.status_code == 429 or r.status_code >= 500:
                    last_exc = httpx.HTTPStatusError(
                        f"HTTP {r.status_code}", request=r.request, response=r
                    )
                    time.sleep(min(1.0 * 2**attempt, 8.0))
                    continue
                if r.status_code >= 400:
                    # 4xx is a request problem, retrying will not help.
                    raise PhoenixUnavailable(
                        f"GET {self.base_url}{path} → HTTP {r.status_code}: {r.text[:200]}"
                    )
                r.raise_for_status()
                data = r.json()
                if self.cache:
                    p = _cache_path(path, params)
                    p.parent.mkdir(parents=True, exist_ok=True)
                    p.write_text(
                        json.dumps(
                            {"path": path, "params": params, "fetchedAt": int(time.time() * 1000),
                             "data": data}
                        )
                    )
                return data
            except (httpx.HTTPError, ValueError) as e:
                # Connection resets / DNS hiccups were common from the dev network: back off.
                last_exc = e
                time.sleep(min(0.5 * 2**attempt, 8.0))
        raise PhoenixUnavailable(f"GET {self.base_url}{path} failed: {last_exc}")

    # --- exchange / markets -------------------------------------------------------------------
    def markets(self) -> Any:
        return self.get("/v1/view/exchange/markets")

    def market(self, symbol: str) -> Any:
        return self.get(f"/v1/view/exchange/market/{symbol}")

    def market_stats(self, symbol: str) -> Any:
        return self.get(f"/v1/market/{symbol}/stats")

    def orderbook(self, symbol: str) -> Any:
        return self.get(f"/v1/view/orderbook/{symbol}")

    # --- prices -------------------------------------------------------------------------------
    def candles(
        self,
        symbol: str,
        timeframe: str = "5m",
        start_time: int | None = None,
        end_time: int | None = None,
        limit: int | None = None,
    ) -> list[dict]:
        """GET /v1/candles/{symbol}. Server max limit 2500 (SDK docstring).

        start/end time unit (ms vs s) is [VERIFY]; candle `time` is documented as ms in candles_v2.
        """
        return self.get(
            f"/v1/candles/{symbol}",
            {"timeframe": timeframe, "startTime": start_time, "endTime": end_time, "limit": limit},
        )

    def funding_rates(self, symbol: str) -> Any:
        return self.get(f"/v1/funding/{symbol}/rates")

    # --- traders ------------------------------------------------------------------------------
    def trader_view(self, trader_pda: str) -> dict:
        """GET /v1/view/trader/{traderPda} → TraderView (margins, riskTier, positions)."""
        return self.get(f"/v1/view/trader/{trader_pda}")

    def trader_state(self, authority: str, pda_index: int | None = None) -> dict:
        """GET /v1/trader/state/{authority} → raw lots/ticks snapshot (all subaccounts)."""
        return self.get(f"/v1/trader/state/{authority}", {"traderPdaIndex": pda_index})

    # --- history ------------------------------------------------------------------------------
    def liquidation_history(
        self,
        authority: str,
        pda_index: int | None = None,
        subaccount_index: int | None = None,
        symbol: str | None = None,
        limit: int = 100,
        cursor: str | None = None,
    ) -> dict:
        """GET /v1/users/{authority}/liquidation-history (per user; max 100/page, cursor)."""
        return self.get(
            f"/v1/users/{authority}/liquidation-history",
            {
                "pdaIndex": pda_index,
                "subaccountIndex": subaccount_index,
                "symbol": symbol,
                "limit": limit,
                "cursor": cursor,
            },
        )

    def market_fills(
        self,
        symbol: str,
        start_time: int | None = None,
        end_time: int | None = None,
        limit: int | None = None,
        cursor: str | None = None,
    ) -> dict:
        """GET /v1/trades/{symbol}/fills → {data: [MarketFillRecord], nextCursor, hasMore}.

        Each record has `instructionType` and `transactionSignature` — our candidate global feed of
        liquidations (filter instructionType ~ LiquidateViaMarketOrder) [VERIFY].
        """
        return self.get(
            f"/v1/trades/{symbol}/fills",
            {"startTime": start_time, "endTime": end_time, "limit": limit, "cursor": cursor},
        )

    def collateral_history(self, authority: str) -> Any:
        return self.get(f"/v1/trader/{authority}/collateral-history-v2")

    def order_history(self, authority: str) -> Any:
        return self.get(f"/v1/trader/{authority}/order-history")


def trader_pda(authority: str, pda_index: int = 0, subaccount_index: int = 0) -> str:
    """Phoenix trader account PDA.

    Seeds (Rise SDK src/pdas.ts getPhoenixTraderSubaccountAddress):
        ["trader", authority(32 bytes), [pda_index u8], [subaccount_index u8]]
    """
    from .solana import find_program_address, pubkey_bytes

    pda, _bump = find_program_address(
        [b"trader", pubkey_bytes(authority), bytes([pda_index]), bytes([subaccount_index])],
        PHOENIX_PROGRAM_ID,
    )
    return pda
