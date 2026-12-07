/** Values that round to zero print as "$0", never "-$0.00". */
export const usd = (n: number, digits = 0) =>
  (Math.abs(n) < 0.5 * 10 ** -digits ? 0 : n).toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: digits, minimumFractionDigits: digits });

/** Dollars for account values: cents below $100, so a small account doesn't read as "$0". */
export const usdAmount = (n: number) => usd(n, Math.abs(n) < 100 && n !== 0 ? 2 : 0);

export const pct = (p: number, digits = 0) => `${(p * 100).toFixed(digits)}%`;

const BASE58 = /^[1-9A-HJ-NP-Za-km-z]+$/;

/** Shortens base58 addresses and signatures ("7xKX…sgAsU"); leaves labels such as "replay:steady" alone. */
export const shortAddr = (a: string) => (a.length > 10 && BASE58.test(a) ? `${a.slice(0, 4)}…${a.slice(-4)}` : a);

/** Who executed a rescue: wallet address, or "Replay bot · steady" for "replay:<bot>". */
export const rescuerLabel = (r: string | null) => (!r ? "—" : r.startsWith("replay:") ? `Replay bot · ${r.slice(7)}` : shortAddr(r));

/** Phoenix symbols are bare on the wire ("SOL"); the UI shows "SOL-PERP". */
export const perpSymbol = (s: string) => (!s || s === "ALL" || s.endsWith("-PERP") ? s : `${s}-PERP`);
