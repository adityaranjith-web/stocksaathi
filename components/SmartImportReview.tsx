"use client";
import { useState } from "react";
import Glass from "@/components/ui/Glass";
import Button from "@/components/ui/Button";
import Field, { FormMessage } from "@/components/ui/Field";
import NumberInput from "@/components/ui/NumberInput";
import { AI_UNAVAILABLE, CATEGORIES, DEFAULTS, MY_DISTRIBUTOR, UNITS, count, type ImportDecision, type Review } from "@/lib/import/types";

// Smart import: the owner checks the new items found in a sales file. Nothing is saved until they confirm.

const NEW = "__new__"; // "Add new distributor" in the list

type Row = {
  name: string; unit: string; category: string; distributor: string; newName: string;
  leadTimeDays: number; stockNow: number; sameAs: "ask" | "yes" | "no";
};
export type Done = { items: number; sales: number; duplicates: number };

const title = (c: string) => c[0].toUpperCase() + c.slice(1);

export default function SmartImportReview({ csv, review, onDone, onCancel }: { csv: string; review: Review; onDone: (d: Done) => void; onCancel: () => void }) {
  const [rows, setRows] = useState<Record<string, Row>>(() => Object.fromEntries(review.items.map((i) => [i.key, {
    name: i.name, unit: i.unit, category: i.category,
    distributor: i.distributorId || (review.distributors.length === 1 ? review.distributors[0].id : ""),
    newName: "", leadTimeDays: DEFAULTS.leadTimeDays, stockNow: i.suggestedStock, sameAs: "ask",
  } satisfies Row])));
  const [mine, setMine] = useState(false); // the owner tapped Create "My distributor"
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (key: string, change: Partial<Row>) => setRows((r) => ({ ...r, [key]: { ...r[key], ...change } }));

  const noDistributor = review.distributors.length === 0;
  const useMine = () => {
    setMine(true);
    setRows((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, v.distributor ? v : { ...v, distributor: NEW, newName: MY_DISTRIBUTOR }])));
  };
  const merged = (key: string) => rows[key].sameAs === "yes";
  const open = review.items.filter((i) => !merged(i.key));
  const missing = open.filter((i) => !rows[i.key].name.trim() || !rows[i.key].distributor || (rows[i.key].distributor === NEW && !rows[i.key].newName.trim()));

  async function confirm() {
    setBusy(true); setError(null);
    const items: ImportDecision[] = review.items.map((i) => {
      const r = rows[i.key];
      return {
        key: i.key, name: r.name, unit: r.unit, category: r.category,
        distributorId: r.distributor === NEW ? "" : r.distributor, newDistributor: r.distributor === NEW ? r.newName : "",
        leadTimeDays: r.leadTimeDays, stockNow: r.stockNow, ...(r.sameAs === "yes" ? { mergeInto: i.maybeSameAs } : {}),
      };
    });
    try {
      const res = await fetch("/api/upload/confirm", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ csv, items }) });
      if (!res.ok) { setError(await res.text()); setBusy(false); return; }
      onDone(await res.json());
    } catch {
      setError("No network. Nothing was saved. Please try again.");
      setBusy(false);
    }
  }

  return (
    <div className="space-y-3">
      <Glass blur={false} className="space-y-1 p-4">
        <h2 className="text-lg font-bold">New items found ({review.items.length})</h2>
        <p className="text-sm text-ink-2">Check each one. Nothing is saved until you tap Add items and import sales.</p>
        {!review.aiUsed && <p role="status" className="text-sm font-semibold">{AI_UNAVAILABLE}. The details below come from your file.</p>}
        {review.aiUsed && <p className="text-xs text-ink-2">Names, units and categories are suggestions from Google Gemini. Only item names and your distributor names were sent.</p>}
        {review.existingRows > 0 && <p className="text-sm">{count(review.existingRows, "sale")} for items you already have will be added too.</p>}
        {review.errors.length > 0 && (
          <ul role="alert" className="glass-alert mt-2 max-h-40 space-y-1 overflow-auto rounded-[16px] border p-3 text-sm font-semibold">
            {review.errors.map((e, i) => <li key={i}>Row {e.line}: {e.issue}</li>)}
          </ul>
        )}
      </Glass>

      {noDistributor && !mine && (
        <Glass blur={false} className="space-y-2 p-4">
          <p className="text-sm font-semibold">Every item needs a distributor: who you order it from.</p>
          <Button full icon="check" onClick={useMine}>Create &quot;{MY_DISTRIBUTOR}&quot;</Button>
          <p className="text-xs text-ink-2">You can rename it later, or choose &quot;Add new distributor&quot; on an item.</p>
        </Glass>
      )}

      {review.items.map((item) => {
        const r = rows[item.key];
        const other = review.items.find((x) => x.key === item.maybeSameAs);
        // "Same as ...?" can be answered only while the other item is still on its own
        const canAsk = other && !merged(other.key);
        if (merged(item.key) && other) {
          return (
            <Glass key={item.key} blur={false} className="flex items-center justify-between gap-3 p-4">
              <p className="text-sm"><b>{item.name}</b> will be counted as <b>{rows[other.key].name}</b>.</p>
              <Button variant="ghost" onClick={() => set(item.key, { sameAs: "ask" })}>Undo</Button>
            </Glass>
          );
        }
        return (
          <Glass key={item.key} as="section" blur={false} className="space-y-3 p-4" aria-label={item.name}>
            <div>
              <h3 className="font-bold leading-tight">{item.name}</h3>
              <p className="text-xs text-ink-2">Sold about {item.avgPerDay < 10 ? item.avgPerDay.toFixed(1) : Math.round(item.avgPerDay)} per day · {count(item.historyDays, "day")} of sales</p>
              {item.variants.length > 1 && <p className="text-xs text-ink-2">Written as: {item.variants.join(", ")}</p>}
            </div>
            {canAsk && r.sameAs === "ask" && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-[16px] border border-line p-3">
                <p className="text-sm font-semibold">Same as {rows[other.key].name}?</p>
                <span className="flex gap-2">
                  <Button variant="ghost" onClick={() => set(item.key, { sameAs: "yes" })}>Yes</Button>
                  <Button variant="ghost" onClick={() => set(item.key, { sameAs: "no" })}>No</Button>
                </span>
              </div>
            )}
            <Field label="Item name">
              <input className="field w-full" value={r.name} maxLength={80} onChange={(e) => set(item.key, { name: e.target.value })} />
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Unit">
                <select className="field w-full" value={r.unit} onChange={(e) => set(item.key, { unit: e.target.value })}>
                  {UNITS.map((u) => <option key={u} value={u}>{u}</option>)}
                </select>
              </Field>
              <Field label="Category">
                <select className="field w-full" value={r.category} onChange={(e) => set(item.key, { category: e.target.value })}>
                  <option value="">No category</option>
                  {CATEGORIES.map((c) => <option key={c} value={c}>{title(c)}</option>)}
                </select>
              </Field>
            </div>
            <Field label="Distributor">
              <select className="field w-full" value={r.distributor} onChange={(e) => set(item.key, { distributor: e.target.value, newName: e.target.value === NEW ? r.newName || (noDistributor ? MY_DISTRIBUTOR : "") : "" })}>
                <option value="">Choose a distributor</option>
                {review.distributors.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
                <option value={NEW}>{r.distributor === NEW && r.newName ? `New: ${r.newName}` : "Add new distributor"}</option>
              </select>
            </Field>
            {r.distributor === NEW && (
              <Field label="New distributor name">
                <input className="field w-full" value={r.newName} maxLength={80} onChange={(e) => set(item.key, { newName: e.target.value })} />
              </Field>
            )}
            <div className="flex items-center justify-between gap-3">
              <span className="text-sm font-semibold">Delivery days<span className="block text-xs font-normal text-ink-2">From order to delivery</span></span>
              <NumberInput id={`lead-${item.key}`} label={`delivery days for ${item.name}`} value={r.leadTimeDays} max={60} onChange={(n) => set(item.key, { leadTimeDays: n })} />
            </div>
            <div className="flex items-center justify-between gap-3">
              <span className="text-sm font-semibold">Stock now<span className="block text-xs font-normal text-ink-2">{r.stockNow === item.suggestedStock ? "Suggested - check your shelf" : "Your count"}</span></span>
              <NumberInput id={`stock-${item.key}`} label={`stock now for ${item.name}`} value={r.stockNow} max={1000000} onChange={(n) => set(item.key, { stockNow: n })} />
            </div>
          </Glass>
        );
      })}

      <FormMessage error={error} />
      {missing.length > 0 && <p role="status" className="px-1 text-sm font-semibold">{missing.length} {missing.length === 1 ? "item needs" : "items need"} a name and a distributor.</p>}
      <Button full icon="check" onClick={confirm} busy={busy} disabled={missing.length > 0}>{busy ? "Saving…" : "Add items and import sales"}</Button>
      <Button full variant="ghost" onClick={onCancel} disabled={busy}>Cancel</Button>
      <p className="px-1 text-xs text-ink-2">The stock suggestion is {DEFAULTS.stockCoverDays} days of average sales. Type what is really on your shelf.</p>
    </div>
  );
}
