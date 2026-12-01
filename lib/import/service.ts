// Smart import, step by step. Used by the two upload routes. SERVER ONLY.
//   1. analyseUpload: read the file. If every item is known, import it as before. If not, send back a review list and
//      save NOTHING.
//   2. confirmUpload: the owner confirmed. Read the same file again, check the answers, save everything in one go.
import { parseSalesCsv } from "@/lib/csv";
import type { ImportResult, Store } from "@/lib/data/types";
import { getGeminiSettings } from "@/lib/forecast/ai/registry";
import type { Checked } from "@/lib/validate";
import { askGemini, type Suggestion } from "./ai";
import { matchKey } from "./names";
import { analyseSales, buildImport, type NewItem } from "./plan";
import { MAX_NEW_ITEMS, type Review, type ReviewItem, type SmartImportResult } from "./types";

export type UploadAnswer = ImportResult | { review: Review };

type Ai = { settings: { key: string; model: string } | null; ask: typeof askGemini };
const serverAi = (): Ai => ({ settings: getGeminiSettings(), ask: askGemini });

/** AI details for the new names, or nothing. Never throws: the import must work without the AI. */
async function suggestionsFor(store: Store, groups: NewItem[], suppliers: { name: string; supplies: string }[], ai: Ai): Promise<Map<string, Suggestion> | null> {
  if (!ai.settings) return null;
  try {
    if (!(await store.claimImportAi())) return null; // today's 3 uploads with AI are used up
    return await ai.ask(groups.map((g) => g.name), suppliers, ai.settings);
  } catch (e) {
    console.error(`smart import: no AI suggestions: ${(e as Error).message}`); // never shown as an error
    return null;
  }
}

export async function analyseUpload(store: Store, text: string, ai: Ai = serverAi()): Promise<Checked<UploadAnswer>> {
  const { rows, errors } = parseSalesCsv(text);
  const [items, distributors] = await Promise.all([store.listItems(), store.listDistributors()]);
  const analysis = analyseSales(rows, items);

  if (!analysis.groups.length) { // nothing new: the normal upload, exactly as before
    // (a name written a little differently, for example with a hyphen, is passed on under the shop's own spelling)
    const nameOf = new Map(items.map((i) => [i.id, i.name]));
    const result = await store.importSales(analysis.existing.map((r) => ({ date: r.date, itemName: nameOf.get(r.itemId)!, qty: r.qty, line: r.line })));
    return { ok: true, value: { saved: result.saved, duplicates: result.duplicates, errors: [...errors, ...result.errors].sort((a, b) => a.line - b.line) } };
  }
  if (analysis.groups.length > MAX_NEW_ITEMS) {
    return { ok: false, error: `Your file has ${analysis.groups.length} new item names. The most in one upload is ${MAX_NEW_ITEMS}. Please split the file.` };
  }

  const found = await suggestionsFor(store, analysis.groups, distributors.map((d) => ({ name: d.name, supplies: d.supplies })), ai);
  const keyOfName = new Map(analysis.groups.map((g) => [g.name, g.key]));
  const list = analysis.groups.map((g): ReviewItem => {
    const s = found?.get(g.name);
    // a tidied name is used only if it still means this item and no other
    const clean = s?.cleanName;
    const safe = clean && !analysis.groups.some((x) => x !== g && matchKey(x.name) === matchKey(clean)) && !items.some((i) => matchKey(i.name) === matchKey(clean));
    return {
      key: g.key, name: safe ? clean : g.name, variants: g.variants, rows: g.rows, historyDays: g.historyDays, avgPerDay: g.avgPerDay, suggestedStock: g.suggestedStock,
      unit: s?.unit ?? "pcs",
      category: s?.category ?? "",
      distributorId: distributors.find((d) => d.name === s?.distributor)?.id ?? "",
      maybeSameAs: s?.duplicateOf ? (keyOfName.get(s.duplicateOf) ?? "") : "",
    };
  });
  // "A is the same as B" and "B is the same as A" is one question, not two
  for (const item of list) {
    const other = list.find((x) => x.key === item.maybeSameAs);
    if (other && other.maybeSameAs === item.key) other.maybeSameAs = "";
  }
  return {
    ok: true,
    value: { review: { items: list, existingRows: analysis.existing.length, errors, distributors: distributors.map((d) => ({ id: d.id, name: d.name })), aiUsed: Boolean(found) } },
  };
}

export async function confirmUpload(store: Store, text: string, decisions: unknown): Promise<Checked<SmartImportResult & { errors: ImportResult["errors"] }>> {
  const { rows, errors } = parseSalesCsv(text);
  const [items, distributors] = await Promise.all([store.listItems(), store.listDistributors()]);
  const built = buildImport(analyseSales(rows, items), decisions, { items, distributors });
  if (!built.ok) return built;
  const result = await store.smartImport(built.value);
  return { ok: true, value: { ...result, errors } };
}
