// The quantity on the Sell screen. Pure code, tests in sell-qty.test.ts.
// A sale is always a whole number from 1 to MAX_QTY (the same limit /api/sales checks). Never 0, never negative.

export const MIN_QTY = 1;
export const MAX_QTY = 999;
/** The quick chips on each item card: one tap records that many. */
export const QUICK_QTYS = [1, 2, 5, 10] as const;
/** How long the "Saved" message and its Undo stay on screen. The sale is sent only after this. */
export const UNDO_MS = 5000;

export type QtyCheck = { ok: true; qty: number } | { ok: false; message: string };

/** Checks what was typed in the Custom box. Short, plain messages. */
export function parseQty(text: string): QtyCheck {
  const t = text.trim();
  if (t === "") return { ok: false, message: "Type a number." };
  if (/^-/.test(t)) return { ok: false, message: "Must be 1 or more." };
  if (/^\d*[.,]\d*$/.test(t) && /\d/.test(t)) return { ok: false, message: "Whole numbers only." };
  if (!/^\d+$/.test(t)) return { ok: false, message: "Numbers only." };
  const n = Number(t);
  if (n < MIN_QTY) return { ok: false, message: "Must be 1 or more." };
  if (n > MAX_QTY) return { ok: false, message: `${MAX_QTY} at most.` };
  return { ok: true, qty: n };
}

/** Keeps any number inside 1 to MAX_QTY, as a whole number. */
export function clampQty(n: number): number {
  if (!Number.isFinite(n)) return MIN_QTY;
  return Math.min(MAX_QTY, Math.max(MIN_QTY, Math.floor(n)));
}

/** The minus button is shown only when the quantity can go down (it is more than 1). */
export const canGoDown = (q: number) => q > MIN_QTY;
export const canGoUp = (q: number) => q < MAX_QTY;
export const stepDown = (q: number) => clampQty(q - 1);
export const stepUp = (q: number) => clampQty(q + 1);

/** The message after a sale, e.g. "Saved: 5 x Toned Milk". */
export const savedMessage = (qty: number, name: string) => `Saved: ${qty} x ${name}`;
