import { getStore } from "@/lib/data";
import { asOfDay } from "@/lib/dates";
import { addDays } from "@/lib/forecast/desk";
import SellGrid from "@/components/SellGrid";
import { requireUser } from "@/lib/auth";
import { SCREEN_HELP } from "@/lib/screen-help";

export const dynamic = "force-dynamic";

export default async function SellPage() {
  const me = await requireUser(); // owner or helper; anyone else is sent to sign in or to Create your shop
  const store = getStore();
  const [items, sales] = await Promise.all([store.listItems(), store.listSales(addDays(asOfDay(), -13))]);
  const sold = new Map<string, number>();
  for (const s of sales) sold.set(s.itemId, (sold.get(s.itemId) ?? 0) + s.qty);
  // Fastest sellers first, so the helper finds them without scrolling.
  const sorted = [...items].sort((a, b) => (sold.get(b.id) ?? 0) - (sold.get(a.id) ?? 0));
  return (
    <div>
      <h1 className="mb-1 text-2xl font-bold">Record a sale</h1>
      <p className="mb-4 text-sm text-ink-2">{SCREEN_HELP.sell}</p>
      {/* A helper sees item names and pack sizes only (BRD section 7). Price and stock are not even sent to their phone. */}
      <SellGrid items={sorted.map((i) => ({ id: i.id, name: i.name, pack: i.pack, price: me?.role === "owner" ? i.price : null, stock: me?.role === "owner" ? i.currentStock : null }))} />
    </div>
  );
}
