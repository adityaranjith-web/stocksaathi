// Smart import: what the sales file says about each new item, and checking what the owner confirmed.
// Pure code: no database, no network (tests in import.test.ts).
import { addDays } from "@/lib/forecast/desk";
import type { ImportRow } from "@/lib/data/types";
import type { Checked } from "@/lib/validate";
import { groupNames, matchKey, tidyName } from "./names";
import { CATEGORIES, DEFAULTS, MAX_NEW_ITEMS, UNITS, type ImportDecision, type SmartImportPlan } from "./types";

export interface Stats { historyDays: number; avgPerDay: number; suggestedStock: number }

const dayNumber = (d: string) => Math.round(Date.parse(d + "T00:00:00Z") / 86_400_000);

/**
 * From one item's rows: how many days of history it has (first sale to the file's last date), the average sold per day
 * over the last 14 of those days, and a suggested stock of 7 days of that average, rounded up.
 */
export function salesStats(rows: { date: string; qty: number }[], lastDate: string): Stats {
  if (!rows.length) return { historyDays: 0, avgPerDay: 0, suggestedStock: 0 };
  const first = rows.reduce((m, r) => (r.date < m ? r.date : m), rows[0].date);
  const historyDays = dayNumber(lastDate) - dayNumber(first) + 1;
  const window = Math.min(DEFAULTS.averageDays, historyDays);
  const from = addDays(lastDate, -(window - 1));
  const avgPerDay = rows.filter((r) => r.date >= from && r.date <= lastDate).reduce((a, r) => a + r.qty, 0) / window;
  return { historyDays, avgPerDay, suggestedStock: Math.max(0, Math.ceil(avgPerDay * DEFAULTS.stockCoverDays - 1e-9)) };
}

export interface NewItem extends Stats { key: string; name: string; variants: string[]; rows: number }
export interface Analysis {
  /** rows for items the shop already has */
  existing: (ImportRow & { itemId: string })[];
  /** items the shop does not have yet, in the order they first appear in the file */
  groups: NewItem[];
  /** every row of each new item, by group key */
  newRows: Map<string, ImportRow[]>;
}

/** Splits the file's good rows into items the shop has (by name, ignoring spelling differences) and new items. */
export function analyseSales(rows: ImportRow[], items: { id: string; name: string }[]): Analysis {
  const byName = new Map(items.map((i) => [i.name.toLowerCase(), i.id]));
  const byKey = new Map<string, string>();
  for (const i of items) if (!byKey.has(matchKey(i.name))) byKey.set(matchKey(i.name), i.id);

  const existing: Analysis["existing"] = [];
  const newRows = new Map<string, ImportRow[]>();
  for (const r of rows) {
    const itemId = byName.get(r.itemName.toLowerCase()) ?? byKey.get(matchKey(r.itemName));
    if (itemId) { existing.push({ ...r, itemId }); continue; }
    const key = matchKey(r.itemName);
    newRows.set(key, [...(newRows.get(key) ?? []), r]);
  }
  const lastDate = rows.reduce((m, r) => (r.date > m ? r.date : m), "");
  const groups = groupNames([...newRows.values()].flat().map((r) => r.itemName)).map((g): NewItem => {
    const mine = newRows.get(g.key)!;
    return { ...g, rows: mine.length, ...salesStats(mine, lastDate) };
  });
  return { existing, groups, newRows };
}

const whole = (x: unknown) => (typeof x === "number" && Number.isInteger(x) ? x : typeof x === "string" && /^\d+$/.test(x.trim()) ? parseInt(x, 10) : NaN);
const text = (x: unknown, max: number) => (typeof x === "string" ? tidyName(x).slice(0, max) : "");

/**
 * Checks what the owner confirmed on the review screen and turns it into one import: new distributors, new items and
 * every sale. The names, rows and quantities come from the file again, never from the screen.
 */
export function buildImport(
  analysis: Analysis,
  decisions: unknown,
  shop: { items: { id: string; name: string }[]; distributors: { id: string; name: string }[] },
): Checked<SmartImportPlan> {
  const no = (error: string) => ({ ok: false as const, error });
  if (analysis.groups.length > MAX_NEW_ITEMS) return no(`At most ${MAX_NEW_ITEMS} new items in one upload. Please split the file.`);
  const list = Array.isArray(decisions) ? (decisions as Record<string, unknown>[]) : [];
  const byKey = new Map(list.map((d) => [String(d?.key), d]));
  if (analysis.groups.some((g) => !byKey.has(g.key))) return no("The file or the list changed. Upload the file again.");

  const mergedInto = new Map<string, string>();
  for (const g of analysis.groups) {
    const into = byKey.get(g.key)!.mergeInto;
    if (into === undefined || into === null || into === "") continue;
    const target = String(into);
    if (target === g.key || !analysis.groups.some((x) => x.key === target) || byKey.get(target)!.mergeInto) return no("Check the \"Same as\" answers.");
    mergedInto.set(g.key, target);
  }

  const distributors: SmartImportPlan["distributors"] = [];
  const items: SmartImportPlan["items"] = [];
  const taken = new Set(shop.items.map((i) => i.name.toLowerCase()));
  for (const g of analysis.groups) {
    if (mergedInto.has(g.key)) continue;
    const d = byKey.get(g.key) as unknown as ImportDecision;
    const name = text(d.name, 80);
    if (!name) return no(`Enter a name for "${g.name}".`);
    if (taken.has(name.toLowerCase())) return no(`There is already an item called "${name}". Change the name.`);
    taken.add(name.toLowerCase());
    if (!(UNITS as readonly string[]).includes(d.unit)) return no(`Choose a unit for "${name}".`);
    const category = d.category ? String(d.category) : "";
    if (category && !(CATEGORIES as readonly string[]).includes(category)) return no(`Choose a category for "${name}".`);
    const leadTimeDays = whole(d.leadTimeDays);
    if (!(leadTimeDays >= 0 && leadTimeDays <= 60)) return no(`Delivery days for "${name}" must be 0 to 60.`);
    const stockNow = whole(d.stockNow);
    if (!(stockNow >= 0 && stockNow <= 1000000)) return no(`Enter the stock now for "${name}". Use 0 if there is none.`);

    const ref: Pick<SmartImportPlan["items"][number], "distributorId" | "distributorRef"> = {};
    const known = shop.distributors.find((x) => x.id === d.distributorId);
    if (known) ref.distributorId = known.id;
    else {
      const wanted = text(d.newDistributor, 80);
      if (!wanted) return no(`Choose a distributor for "${name}".`);
      const same = shop.distributors.find((x) => x.name.toLowerCase() === wanted.toLowerCase());
      if (same) ref.distributorId = same.id;
      else {
        let planned = distributors.find((x) => x.name.toLowerCase() === wanted.toLowerCase());
        if (!planned) distributors.push((planned = { ref: `d${distributors.length + 1}`, name: wanted }));
        ref.distributorRef = planned.ref;
      }
    }
    items.push({
      ref: g.key, name, category: category ? category[0].toUpperCase() + category.slice(1) : "", pack: d.unit, ...ref,
      leadTimeDays, minSafetyStock: DEFAULTS.minSafetyStock, orderCoverDays: DEFAULTS.orderCoverDays, stockNow,
    });
  }

  const sales: SmartImportPlan["sales"] = analysis.existing.map((r) => ({ itemId: r.itemId, date: r.date, qty: r.qty }));
  for (const g of analysis.groups) {
    const itemRef = mergedInto.get(g.key) ?? g.key;
    for (const r of analysis.newRows.get(g.key)!) sales.push({ itemRef, date: r.date, qty: r.qty });
  }
  return { ok: true, value: { distributors, items, sales } };
}
