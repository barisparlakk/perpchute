import type { PositionView } from "@/lib/types";
import { usd } from "@/lib/format";

const price = (n: number | null) =>
  n == null ? "—" : n >= 1000 ? n.toLocaleString("en-US", { maximumFractionDigits: 2 }) : n.toPrecision(5).replace(/\.?0+$/, "");

function Distance({ d }: { d: number | null }) {
  if (d == null) return <span className="text-mute">no liq. price</span>;
  const cls = d < 0.05 ? "text-danger" : d < 0.15 ? "text-warn" : "text-safe";
  return <span className={cls}>{d > 10 ? ">1000%" : `${(d * 100).toFixed(1)}%`}</span>;
}

export function PositionsTable({ positions }: { positions: PositionView[] }) {
  if (positions.length === 0) return <p className="text-mute text-sm">No open positions in this subaccount.</p>;
  return (
    <>
      {/* desktop */}
      <div className="hidden overflow-x-auto md:block">
        <table className="w-full text-sm tabular-nums">
          <thead className="text-mute text-left text-xs">
            <tr>
              {["Market", "Side", "Notional", "Entry", "Mark", "Liq. price", "To liquidation", "uPnL"].map((h) => (
                <th key={h} className="pb-2 font-normal">{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {positions.map((p) => (
              <tr key={p.symbol} className="border-line/60 border-t">
                <td className="py-2.5 font-medium">{p.symbol}</td>
                <td className={p.side === "long" ? "text-safe" : "text-danger"}>{p.side}</td>
                <td>{usd(p.notionalUsd, 2)}</td>
                <td>{price(p.entryPrice)}</td>
                <td>{price(p.markPrice)}</td>
                <td>{price(p.liqPrice)}</td>
                <td><Distance d={p.distanceToLiq} /></td>
                <td className={p.unrealizedPnlUsd > -0.005 ? "text-safe" : "text-danger"}>{usd(p.unrealizedPnlUsd, 2)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {/* mobile */}
      <ul className="space-y-2 md:hidden">
        {positions.map((p) => (
          <li key={p.symbol} className="border-line rounded-xl border p-3 text-sm tabular-nums">
            <div className="flex justify-between">
              <span className="font-medium">
                {p.symbol} <span className={p.side === "long" ? "text-safe" : "text-danger"}>{p.side}</span>
              </span>
              <Distance d={p.distanceToLiq} />
            </div>
            <div className="text-mute mt-1 flex justify-between text-xs">
              <span>{usd(p.notionalUsd, 2)} · mark {price(p.markPrice)}</span>
              <span>liq {price(p.liqPrice)}</span>
            </div>
          </li>
        ))}
      </ul>
    </>
  );
}
