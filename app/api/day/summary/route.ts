import { getStore } from "@/lib/data";
import { ownerOnly } from "@/lib/auth";
import { computeShopDesk, runShopDesk } from "@/lib/desk-service";
import { addDays } from "@/lib/forecast/desk";
import { niceDay } from "@/lib/dates";
import { daySummary, reorderChanges, summaryLines, summaryText, type DaySummaryWithChanges } from "@/lib/day-summary";

export const dynamic = "force-dynamic";

// The day summary (owner only). GET ?day=today: the shop date so far (shown before "Close the day").
// GET ?day=previous: the day before the shop date, plus what it changed in the reorder list (the card on Home).
// Read only: nothing is saved. One snapshot plus that day's deliveries and orders, asked for together.
export async function GET(req: Request) {
  const denied = await ownerOnly();
  if (denied) return denied;
  const which = new URL(req.url).searchParams.get("day") === "previous" ? "previous" : "today";
  const store = getStore();
  try {
    const day = await store.getBusinessDay(); // from the snapshot: no extra call
    const since = addDays(day.date, -2);
    const [shop, desk, deliveries, orders] = await Promise.all([
      store.getShop(), computeShopDesk(store, { useAi: false }), store.listDeliveries(since), store.listOrders(since),
    ]);
    const date = which === "today" ? desk.businessDate : desk.asOf;
    const base = daySummary({ date, items: desk.items, sales: desk.sales, deliveries, orders });
    let summary: DaySummaryWithChanges = { ...base, reorder: null };
    if (which === "previous") {
      // The list as it was on that day (sales up to the day before it) against the list now: what closing it changed.
      const before = runShopDesk({ asOf: addDays(desk.asOf, -1), items: desk.items, sales: desk.sales, calendar: desk.calendar, onOrder: desk.onOrder });
      const names = new Map(desk.items.map((i) => [i.id, i.name]));
      summary = { ...base, reorder: reorderChanges(before, desk.results, (id) => names.get(id) ?? id) };
    }
    const dayLabel = niceDay(date);
    return Response.json(
      { which, date, dayLabel, summary, lines: summaryLines(summary), text: summaryText(shop.name, dayLabel, summary) },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (e) {
    console.error(`day summary: ${(e as Error).message}`);
    return new Response("The day summary could not be loaded. Please try again.", { status: 500 });
  }
}
