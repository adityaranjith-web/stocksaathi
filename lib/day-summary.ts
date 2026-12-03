// The summary of one shop day: for "Close the day" ("Today so far") and the card on Home (the day before).
// Pure code, tests in day-summary.test.ts. The numbers come from what the shop recorded; nothing is saved.
import type { DeskResult } from "@/lib/forecast/desk";

export const TOP_ITEMS = 5;

export interface DaySummary {
  date: string;
  /** Units sold that day, and their value at the shop's prices. */
  units: number;
  value: number;
  /** The best sellers of the day, most units first (at most 5). */
  top: { itemId: string; name: string; qty: number }[];
  /** Deliveries received that day: how many lines (items) and how many units. */
  deliveries: { items: number; units: number };
  /** Orders sent (shared) that day. */
  ordersSent: number;
  /** Items that sold that day and have nothing left now. */
  ranOut: string[];
}

export interface ReorderChange { added: string[]; removed: string[] }
export interface DaySummaryWithChanges extends DaySummary { reorder: ReorderChange | null }

export function daySummary(a: {
  date: string;
  items: { id: string; name: string; price: number; currentStock: number }[];
  sales: { date: string; itemId: string; qty: number }[];
  deliveries: { date: string; itemId: string; qty: number }[];
  orders: { date: string }[];
}): DaySummary {
  const byId = new Map(a.items.map((i) => [i.id, i]));
  const sold = new Map<string, number>();
  for (const s of a.sales) if (s.date === a.date && byId.has(s.itemId)) sold.set(s.itemId, (sold.get(s.itemId) ?? 0) + s.qty);
  const units = [...sold.values()].reduce((x, y) => x + y, 0);
  const value = [...sold].reduce((x, [id, q]) => x + q * byId.get(id)!.price, 0);
  const top = [...sold]
    .map(([itemId, qty]) => ({ itemId, name: byId.get(itemId)!.name, qty }))
    .sort((p, q) => q.qty - p.qty || p.name.localeCompare(q.name))
    .slice(0, TOP_ITEMS);
  const del = a.deliveries.filter((d) => d.date === a.date);
  const ranOut = [...sold.keys()].filter((id) => byId.get(id)!.currentStock <= 0).map((id) => byId.get(id)!.name).sort();
  return {
    date: a.date, units, value, top,
    deliveries: { items: new Set(del.map((d) => d.itemId)).size, units: del.reduce((x, d) => x + d.qty, 0) },
    ordersSent: a.orders.filter((o) => o.date === a.date).length,
    ranOut,
  };
}

/** What closing the day changed in the reorder list: items that are on it now and were not before, and the other way. */
export function reorderChanges(before: Map<string, DeskResult>, after: Map<string, DeskResult>, nameOf: (id: string) => string): ReorderChange {
  const on = (m: Map<string, DeskResult>) => new Set([...m.values()].filter((r) => r.decision.status === "Reorder today").map((r) => r.itemId));
  const b = on(before), a = on(after);
  return {
    added: [...a].filter((id) => !b.has(id)).map(nameOf).sort(),
    removed: [...b].filter((id) => !a.has(id)).map(nameOf).sort(),
  };
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const rupees = (n: number) => `Rs ${Math.round(n).toLocaleString("en-IN")}`;

/** The lines a person reads, the same on the screen and in WhatsApp. */
export function summaryLines(s: DaySummary | DaySummaryWithChanges): { label: string; text: string }[] {
  const lines = [
    { label: "Sold", text: s.units ? `${plural(s.units, "unit", "units")} (about ${rupees(s.value)})` : "Nothing sold" },
    { label: "Top items", text: s.top.length ? s.top.map((t) => `${t.name} ${t.qty}`).join(", ") : "None" },
    { label: "Deliveries", text: s.deliveries.items ? `${plural(s.deliveries.items, "item", "items")}, ${plural(s.deliveries.units, "unit", "units")}` : "None received" },
    { label: "Orders sent", text: s.ordersSent ? String(s.ordersSent) : "None" },
    { label: "Ran out", text: s.ranOut.length ? s.ranOut.join(", ") : "Nothing" },
  ];
  if ("reorder" in s && s.reorder) {
    const r = s.reorder;
    lines.push({ label: "Reorder list", text: !r.added.length && !r.removed.length ? "No change" : [r.added.length ? `New: ${r.added.join(", ")}` : "", r.removed.length ? `Off the list: ${r.removed.join(", ")}` : ""].filter(Boolean).join(". ") });
  }
  return lines;
}

/** The day summary as a WhatsApp message (plain text, one line per number). */
export function summaryText(shopName: string, dayLabel: string, s: DaySummary | DaySummaryWithChanges): string {
  return [`${shopName}: day summary for ${dayLabel}`, ...summaryLines(s).map((l) => `${l.label}: ${l.text}`)].join("\n");
}
