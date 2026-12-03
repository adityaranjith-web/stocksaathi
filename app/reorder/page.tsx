import Link from "next/link";
import { getStore, isLive } from "@/lib/data";
import LiveSync from "@/components/LiveSync";
import { computeShopDesk } from "@/lib/desk-service";
import { asOfDay, niceDate } from "@/lib/dates";
import { addDays } from "@/lib/forecast/desk";
import ReorderList, { type Group } from "@/components/ReorderList";
import Glass from "@/components/ui/Glass";
import DotIcon from "@/components/ui/DotIcon";
import { DotLabel } from "@/components/ui/DotText";
import { requireOwner } from "@/lib/auth";
import { SCREEN_HELP } from "@/lib/screen-help";
import { getForecaster } from "@/lib/forecast/ai/registry";
import { latestAiOpinion } from "@/lib/ai-opinion";
import { aiDifferences, DONT_ORDER, dontReason, reorderReason, sureness, surenessWhy, usualOrderQty } from "@/lib/plain-reorder";

export const dynamic = "force-dynamic";

export default async function ReorderPage() {
  await requireOwner();
  const store = getStore();
  // The AI second opinion is read in the same step as the rest (one round of database calls). With AI off nothing extra
  // is read, and any problem reading it only hides the AI check: the reorder list never shows an AI error.
  const forecaster = getForecaster();
  const [shop, desk, aiRows] = await Promise.all([
    store.getShop(),
    computeShopDesk(store),
    forecaster ? store.listAiForecasts(addDays(asOfDay(), -7)).catch((e: Error) => { console.error(`reorder: the AI forecasts could not be read: ${e.message}`); return null; }) : Promise.resolve(null),
  ]);
  const byId = new Map(desk.items.map((i) => [i.id, i]));
  const groups: Group[] = desk.distributors
    .map((d) => ({
      distributor: { id: d.id, name: d.name, salesman: d.salesman, whatsapp: d.whatsapp },
      lines: [...desk.results.values()]
        .filter((r) => r.decision.status === "Reorder today" && byId.get(r.itemId)?.distributorId === d.id)
        .map((r) => {
          const it = byId.get(r.itemId)!;
          return {
            itemId: it.id, name: it.name, pack: it.pack, price: it.price, suggested: r.decision.orderQty,
            reason: reorderReason({ stock: it.currentStock, perDay: r.forecast, leadTimeDays: it.leadTimeDays, onOrder: desk.onOrder[it.id] ?? 0 }),
            sure: sureness(r.confidence), sureWhy: surenessWhy(r),
          };
        }),
    }))
    .filter((g) => g.lines.length);
  const dont = [...desk.results.values()]
    .filter((r) => r.decision.status === "Don't reorder")
    .map((r) => {
      const it = byId.get(r.itemId)!;
      const lockedUp = usualOrderQty(it, r.forecast) * it.price;
      return { itemId: it.id, name: it.name, pack: it.pack, lockedUp, reason: dontReason({ stock: it.currentStock, perDay: r.forecast, soldLast14: r.soldLast14, lockedUp }) };
    });

  // AI check: where the AI's latest second opinion differs from our number. For checking only.
  const asked = forecaster && aiRows ? desk.items.map((it) => ({ it, row: latestAiOpinion(aiRows, forecaster.id, it.id) })).filter((x) => x.row) : [];
  const diffs = aiDifferences(asked.map(({ it, row }) => ({ itemId: it.id, name: it.name, ai: row!.aiUnitsPerDay, ours: desk.results.get(it.id)?.forecast ?? 0 })));
  const askedOn = asked.reduce((d, x) => (x.row!.runDate > d ? x.row!.runDate : d), "");

  return (
    <div className="space-y-5">
      <div className="rise">
        <h1 className="text-2xl font-bold">Reorder today</h1>
        <p className="text-sm text-ink-2">{SCREEN_HELP.reorder}</p>
        <p className="text-xs text-ink-2">Based on sales up to {niceDate(desk.asOf)}.</p>
        <LiveSync shopId={isLive ? shop.id : null} version={Date.now()} />
      </div>
      <ReorderList groups={groups} shopName={shop.name} skip={dont.map((d) => ({ lockedUp: d.lockedUp }))} showAiLink={!!forecaster}>
        <section id="dont" className="scroll-mt-4">
          <h2 className="mb-2 px-1"><DotLabel>Don&apos;t order</DotLabel></h2>
          <Glass blur={false} className="divide-y divide-line overflow-hidden">
            {dont.length === 0 && <p className="p-4 text-sm">No slow or overstocked items.</p>}
            {dont.map((d) => (
              <Link key={d.itemId} href={`/item/${d.itemId}`} className="flex min-h-[56px] items-center justify-between gap-3 p-4">
                <span>
                  <span className="block text-sm font-semibold text-ink-2">{d.name} · {d.pack}</span>
                  <span className="block text-xl font-bold leading-tight">{DONT_ORDER}</span>
                  <span className="mt-0.5 block text-sm">{d.reason}</span>
                  <span className="mt-1 block text-xs font-semibold underline">See how we worked this out</span>
                </span>
                <DotIcon name="next" size={20} />
              </Link>
            ))}
          </Glass>
        </section>

        {forecaster && (
          <section id="ai" className="scroll-mt-4">
            <h2 className="mb-2 px-1"><DotLabel>AI check</DotLabel></h2>
            <Glass blur={false} className="space-y-3 p-4 text-sm">
              {aiRows === null && <p>The AI check could not be loaded just now. Your order list is not affected.</p>}
              {aiRows !== null && asked.length === 0 && <p>No AI check yet. The AI is asked every night.</p>}
              {asked.length > 0 && diffs.length === 0 && <p className="font-semibold">The AI agrees with our numbers this week.</p>}
              {diffs.length > 0 && (
                <ul className="divide-y divide-line">
                  {diffs.map((d) => (
                    <li key={d.itemId} className="flex items-start gap-2 py-2">
                      <span className="mt-0.5 shrink-0"><DotIcon name={d.direction === "more" ? "plus" : "minus"} size={18} /></span>
                      <span>{d.text}</span>
                    </li>
                  ))}
                </ul>
              )}
              {askedOn && <p className="text-xs text-ink-2">AI asked on {niceDate(askedOn)}.</p>}
              <p className="text-xs font-semibold">For checking only. It never changes your order.</p>
            </Glass>
          </section>
        )}
      </ReorderList>
    </div>
  );
}
