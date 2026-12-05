export const usd = (n: number, digits = 0) =>
  n.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: digits, minimumFractionDigits: digits });

export const pct = (p: number, digits = 0) => `${(p * 100).toFixed(digits)}%`;

const BASE58 = /^[1-9A-HJ-NP-Za-km-z]+$/;

/** Shortens base58 addresses and signatures ("7xKX…sgAsU"); leaves labels such as "replay:steady" alone. */
export const shortAddr = (a: string) => (a.length > 10 && BASE58.test(a) ? `${a.slice(0, 4)}…${a.slice(-4)}` : a);

/** Who executed a rescue: wallet address, or "Replay bot · steady" for "replay:<bot>". */
export const rescuerLabel = (r: string | null) => (!r ? "—" : r.startsWith("replay:") ? `Replay bot · ${r.slice(7)}` : shortAddr(r));

/** Phoenix symbols are bare on the wire ("SOL"); the UI shows "SOL-PERP". */
export const perpSymbol = (s: string) => (!s || s === "ALL" || s.endsWith("-PERP") ? s : `${s}-PERP`);
