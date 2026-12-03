// Reorder today in plain words, for a shop owner who does not know tech. Pure code, tests in plain-reorder.test.ts.
// The numbers all come from the Forecast Desk (lib/forecast/desk.ts); this file only says them simply.
import type { Confidence, DeskResult } from "@/lib/forecast/desk";

/** Rupees, whole, with Indian grouping: "Rs 1,200", "Rs 1,20,000". */
export function rs(n: number): string {
  return `Rs ${Math.round(Math.max(0, n)).toLocaleString("en-IN")}`; // no line break between "Rs" and the amount
}

/** A number of units a day, said simply: 12, 2, 1.5. */
export function perDayNumber(x: number): string {
  if (x >= 10) return String(Math.round(x));
  const one = Math.round(x * 10) / 10;
  return Number.isInteger(one) ? String(one) : one.toFixed(1);
}

/** "about 2 a day", "less than 1 a day", "almost nothing". */
export function sellsPerDay(x: number): string {
  if (x < 0.1) return "almost nothing";
  if (x < 1) return "less than 1 a day";
  return `about ${perDayNumber(x)} a day`;
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
export const daysText = (n: number) => plural(n, "day", "days");

/** The big line of a row: "Order 30 packs" or "Don't order". */
export function orderHeadline(qty: number): string {
  return `Order ${plural(qty, "pack", "packs")}`;
}
export const DONT_ORDER = "Don't order";

/** Why to order, in one line: "You have 0 left and sell about 2 a day; the next delivery takes 2 days." */
export function reorderReason(a: { stock: number; perDay: number; leadTimeDays: number; onOrder?: number }): string {
  const base = `You have ${a.stock} left and sell ${sellsPerDay(a.perDay)}; the next delivery takes ${daysText(a.leadTimeDays)}.`;
  return a.onOrder ? `${base} ${a.onOrder} already on order.` : base;
}

/**
 * The quantity a usual order of this item would be: enough for the lead time plus the order cover, at least the minimum
 * safety stock, at least 1. Used to say how much money an order you skip would lock up.
 */
export function usualOrderQty(item: { leadTimeDays: number; orderCoverDays: number; minSafetyStock: number }, perDay: number): number {
  return Math.max(1, Math.ceil(Math.max(perDay * (item.leadTimeDays + item.orderCoverDays), item.minSafetyStock) - 1e-9));
}

/** Why not to order, in one line, with the money a usual order would lock up. */
export function dontReason(a: { stock: number; perDay: number; soldLast14: number; lockedUp: number }): string {
  if (a.soldLast14 === 0) return `No sale in the last 14 days; ordering more locks up ${rs(a.lockedUp)}.`;
  if (a.perDay <= 0) return `You have ${a.stock} left and it hardly sells; ordering more locks up ${rs(a.lockedUp)}.`;
  return `You have ${daysText(Math.floor(a.stock / a.perDay))} of stock; ordering more locks up ${rs(a.lockedUp)}.`;
}

// ---------- how sure we are ----------
export type Sureness = "Sure" | "Fairly sure" | "Check before ordering";
export function sureness(c: Confidence): Sureness {
  return c === "High" ? "Sure" : c === "Medium" ? "Fairly sure" : "Check before ordering";
}
/** One line on why, shown when the owner taps the label. */
export function surenessWhy(r: Pick<DeskResult, "confidence" | "notes">): string {
  if (r.confidence === "High") return "Our five ways of guessing give almost the same number.";
  if (r.confidence === "Medium") return "Our five ways of guessing differ a little.";
  if (r.notes.some((n) => n.startsWith("New item"))) return "New item: not enough sales yet to be sure.";
  if (r.notes.some((n) => n.startsWith("Slow seller"))) return "It sells less than 1 a day, so it is hard to guess.";
  return "Sales go up and down a lot, so our guesses differ. Look at the number before you order.";
}

// ---------- the summary card ----------
export interface Summary { orderItems: number; orderValue: number; skipItems: number; saving: number; orderLine: string; skipLine: string | null }
export function summary(order: { qty: number; price: number }[], skip: { lockedUp: number }[]): Summary {
  const orderValue = order.reduce((a, l) => a + l.qty * l.price, 0);
  const saving = skip.reduce((a, l) => a + l.lockedUp, 0);
  const orderLine = order.length ? `Order ${plural(order.length, "item", "items")} today, about ${rs(orderValue)}.` : "Nothing to order today.";
  const skipLine = skip.length ? `Skip ${plural(skip.length, "slow item", "slow items")}, saving ${rs(saving)}.` : null;
  return { orderItems: order.length, orderValue, skipItems: skip.length, saving, orderLine, skipLine };
}

// ---------- AI check ----------
/** "about 7 a day", or "almost none" for a very small number. */
const amount = (x: number) => (x < 0.1 ? "almost none" : `about ${perDayNumber(x)} a day`);
export interface AiDiff { itemId: string; name: string; ai: number; ours: number; direction: "more" | "less"; text: string }
/**
 * Where the AI's second opinion differs from our number by at least minShare (20%) and minUnits (0.5 a day), biggest
 * difference first, in plain words. For checking only: nothing here changes an order.
 */
export function aiDifferences(rows: { itemId: string; name: string; ai: number; ours: number }[], minShare = 0.2, minUnits = 0.5): AiDiff[] {
  return rows
    .filter((r) => Number.isFinite(r.ai) && Number.isFinite(r.ours) && Math.abs(r.ai - r.ours) >= minUnits && Math.abs(r.ai - r.ours) >= minShare * Math.max(r.ours, 0.1))
    .sort((a, b) => Math.abs(b.ai - b.ours) / Math.max(b.ours, 0.1) - Math.abs(a.ai - a.ours) / Math.max(a.ours, 0.1))
    .map((r) => {
      const direction = r.ai > r.ours ? "more" : "less";
      return { ...r, direction, text: `AI expects ${direction} demand for ${r.name} this week: ${amount(r.ai)}. We use ${amount(r.ours)}.` };
    });
}
