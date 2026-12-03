import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { runDesk, type DeskResult } from "@/lib/forecast/desk";
import { daySummary, reorderChanges, summaryLines, summaryText, TOP_ITEMS } from "./day-summary";

const D = "2026-12-03";
const items = [
  { id: "M", name: "Toned Milk", price: 27, currentStock: 0 },
  { id: "S", name: "Sugar", price: 45, currentStock: 10 },
  { id: "B", name: "Bread", price: 40, currentStock: 2 },
  { id: "E", name: "Eggs", price: 42, currentStock: 0 },
  { id: "T", name: "Tea", price: 120, currentStock: 5 },
  { id: "R", name: "Rice", price: 60, currentStock: 9 },
  { id: "C", name: "Curd", price: 35, currentStock: 0 }, // out of stock but did not sell today: not "ran out" today
];
const sales = [
  { date: D, itemId: "M", qty: 20 }, { date: D, itemId: "M", qty: 5 },
  { date: D, itemId: "S", qty: 4 }, { date: D, itemId: "B", qty: 6 }, { date: D, itemId: "E", qty: 3 },
  { date: D, itemId: "T", qty: 1 }, { date: D, itemId: "R", qty: 2 },
  { date: "2026-12-02", itemId: "S", qty: 50 }, // another day: not counted
];
const deliveries = [{ date: D, itemId: "S", qty: 30 }, { date: D, itemId: "S", qty: 10 }, { date: D, itemId: "T", qty: 12 }, { date: "2026-12-02", itemId: "R", qty: 99 }];
const orders = [{ date: D }, { date: D }, { date: "2026-12-01" }];

describe("the day summary", () => {
  const s = daySummary({ date: D, items, sales, deliveries, orders });
  it("counts units sold that day only, and their value", () => {
    expect(s.units).toBe(41);
    expect(s.value).toBe(25 * 27 + 4 * 45 + 6 * 40 + 3 * 42 + 120 + 2 * 60);
  });
  it("lists the top 5 items, most units first", () => {
    expect(TOP_ITEMS).toBe(5);
    expect(s.top.map((t) => `${t.name} ${t.qty}`)).toEqual(["Toned Milk 25", "Bread 6", "Sugar 4", "Eggs 3", "Rice 2"]);
  });
  it("counts deliveries received that day (items and units) and orders sent that day", () => {
    expect(s.deliveries).toEqual({ items: 2, units: 52 });
    expect(s.ordersSent).toBe(2);
  });
  it("items that ran out: sold that day and nothing left now", () => {
    expect(s.ranOut).toEqual(["Eggs", "Toned Milk"]);
  });
  it("a day with nothing at all says so in plain words", () => {
    const empty = daySummary({ date: "2026-12-10", items, sales, deliveries, orders });
    expect(summaryLines(empty).map((l) => l.text)).toEqual(["Nothing sold", "None", "None received", "None", "Nothing"]);
  });
});

describe("what closing the day changed in the reorder list", () => {
  const item = { leadTimeDays: 2, minSafetyStock: 2, orderCoverDays: 7, onOrder: 0 };
  const series = (q: number) => ({ dates: Array.from({ length: 28 }, (_, i) => `2026-11-${String(i + 1).padStart(2, "0")}`), qty: Array(28).fill(q) });
  const res = (id: string, stock: number, q: number): [string, DeskResult] => [id, runDesk({ ...item, itemId: id, currentStock: stock }, series(q), [])];
  it("names items added and removed, and nothing for items that stayed", () => {
    const before = new Map([res("M", 100, 5), res("S", 0, 5), res("B", 0, 5)]); // S and B on the list
    const after = new Map([res("M", 0, 5), res("S", 0, 5), res("B", 500, 5)]); // M on, B off
    const names: Record<string, string> = { M: "Toned Milk", S: "Sugar", B: "Bread" };
    expect(reorderChanges(before, after, (id) => names[id])).toEqual({ added: ["Toned Milk"], removed: ["Bread"] });
    expect(reorderChanges(after, after, (id) => names[id])).toEqual({ added: [], removed: [] });
  });
});

describe("shown and shared the same way", () => {
  const s = { ...daySummary({ date: D, items, sales, deliveries, orders }), reorder: { added: ["Toned Milk"], removed: ["Bread"] } };
  it("the WhatsApp text has the shop, the day and one line per number", () => {
    expect(summaryText("Sri Balaji Stores", "Thu, 3 Dec", s)).toBe([
      "Sri Balaji Stores: day summary for Thu, 3 Dec",
      "Sold: 41 units (about Rs 1,461)",
      "Top items: Toned Milk 25, Bread 6, Sugar 4, Eggs 3, Rice 2",
      "Deliveries: 2 items, 52 units",
      "Orders sent: 2",
      "Ran out: Eggs, Toned Milk",
      "Reorder list: New: Toned Milk. Off the list: Bread",
    ].join("\n"));
  });
  it("no reorder line before closing (today so far); 'No change' when nothing moved", () => {
    expect(summaryLines({ ...s, reorder: null }).some((l) => l.label === "Reorder list")).toBe(false);
    expect(summaryLines({ ...s, reorder: { added: [], removed: [] } }).at(-1)).toEqual({ label: "Reorder list", text: "No change" });
  });
});

describe("the summary route", () => {
  const src = readFileSync(path.resolve(import.meta.dirname, "../app/api/day/summary/route.ts"), "utf8");
  it("is owner only and read only", () => {
    expect(src).toContain("await ownerOnly()");
    expect(src).not.toMatch(/export async function (POST|PUT|PATCH|DELETE)/);
  });
  it("asks for deliveries and orders in the same Promise.all as the snapshot (never one after another)", () => {
    expect(src).toMatch(/Promise\.all\(\[\s*store\.getShop\(\), computeShopDesk\(store, \{ useAi: false \}\), store\.listDeliveries\(since\), store\.listOrders\(since\)/);
  });
});
