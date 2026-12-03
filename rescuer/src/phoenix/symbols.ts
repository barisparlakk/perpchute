/**
 * The ONE place where Phoenix market symbols are mapped to the symbol we put on the wire (events, plans).
 * Phoenix uses "SOL", "BTC", "PEARL"…; packages/shared fixtures say "SOL-PERP". Pending a humans' decision
 * (STATUS B), we emit Phoenix names unchanged. To switch to "-PERP" names, change WIRE_SUFFIX only.
 */
export const WIRE_SUFFIX: string = "";

export const toWireSymbol = (phoenixSymbol: string): string => `${phoenixSymbol}${WIRE_SUFFIX}`;

export const fromWireSymbol = (wireSymbol: string): string =>
  WIRE_SUFFIX && wireSymbol.endsWith(WIRE_SUFFIX) ? wireSymbol.slice(0, -WIRE_SUFFIX.length) : wireSymbol;
