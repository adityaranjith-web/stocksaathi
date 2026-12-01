// Smart import (B16): grouping names, the stock suggestion, checking the AI answer, falling back without AI,
// saving nothing until confirmed, matching existing items, and keeping helpers out.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { demoStore } from "@/lib/data/demo";
import { askGemini, parseSuggestions } from "./ai";
import { groupNames, matchKey } from "./names";
import { analyseSales, buildImport, salesStats } from "./plan";
import { analyseUpload, confirmUpload } from "./service";
import type { Review } from "./types";

const h = vi.hoisted(() => ({ role: "owner" as "owner" | "helper", calls: [] as string[] }));
vi.mock("react", async (orig) => ({ ...(await orig<typeof import("react")>()), cache: <T,>(fn: T) => fn }));
vi.mock("@/lib/data", () => ({
  getStore: () => ({
    getMe: async () => ({ name: "x", role: h.role, isTeam: false }),
    whoAmI: async () => ({ name: "x", role: h.role, isTeam: false }),
    listItems: async () => { h.calls.push("listItems"); return []; },
    listDistributors: async () => [],
    importSales: async () => { h.calls.push("importSales"); return { saved: 0, duplicates: 0, errors: [] }; },
    claimImportAi: async () => { h.calls.push("claimImportAi"); return true; },
    smartImport: async () => { h.calls.push("smartImport"); return { items: 0, distributors: 0, sales: 0, duplicates: 0 }; },
  }),
}));

const csv = (rows: [string, string, number | string][]) => ["date,item_name,quantity", ...rows.map((r) => r.join(","))].join("\n");
const noAi = { settings: null, ask: askGemini };
const settings = { key: "test-key", model: "gemini-test" };
const reply = (list: unknown) => new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(list) }] } }] }), { status: 200 });
const entry = (name: string, extra: Record<string, unknown> = {}) => ({ name, clean_name: name, unit: "pcs", category: "snacks", suggested_distributor: null, possible_duplicate_of: null, ...extra });

describe("near-duplicate names", () => {
  it("treats case, spaces, hyphens and a plural s as the same item", () => {
    for (const other of ["parle g biscuit", "Parle-G  Biscuits ", "PARLE G BISCUIT", "ParleG Biscuit"]) expect(matchKey(other), other).toBe(matchKey("Parle-G Biscuit"));
    expect(matchKey("Amul Butter 100 g")).toBe(matchKey("amul butter 100g"));
  });
  it("keeps different sizes and different items apart", () => {
    expect(matchKey("Coke 1.5L")).not.toBe(matchKey("Coke 15L"));
    expect(matchKey("Amul Butter 100g")).not.toBe(matchKey("Amul Butter 500g"));
    expect(matchKey("Glass")).not.toBe(matchKey("Glas s"[0] + "la"));
    expect(matchKey("Toor Dal")).not.toBe(matchKey("Moong Dal"));
  });
  it("shows a group under its most used spelling and keeps every spelling", () => {
    const [g, ...rest] = groupNames(["parle g biscuit", "Parle-G Biscuit", "Parle-G Biscuit", "Parle-G  Biscuits"]);
    expect(rest).toEqual([]);
    expect(g.name).toBe("Parle-G Biscuit");
    expect(g.variants).toEqual(["parle g biscuit", "Parle-G Biscuit", "Parle-G Biscuits"]);
  });
});

describe("the stock suggestion", () => {
  const day = (n: number) => `2026-11-${String(n).padStart(2, "0")}`;
  it("is 7 days of the last 14 days' average, rounded up", () => {
    // 30 days: 10 a day at first, then 3 a day for the last 14 days
    const rows = Array.from({ length: 30 }, (_, i) => ({ date: day(i + 1), qty: i < 16 ? 10 : 3 }));
    expect(salesStats(rows, day(30))).toEqual({ historyDays: 30, avgPerDay: 3, suggestedStock: 21 });
    expect(salesStats([...rows, { date: day(30), qty: 1 }], day(30)).suggestedStock).toBe(22); // 43/14*7 = 21.5
  });
  it("counts days with no sale as zero, and uses only the days an item has history for", () => {
    expect(salesStats([{ date: day(17), qty: 14 }], day(30))).toMatchObject({ historyDays: 14, avgPerDay: 1, suggestedStock: 7 });
    expect(salesStats([{ date: day(29), qty: 4 }, { date: day(30), qty: 2 }], day(30))).toEqual({ historyDays: 2, avgPerDay: 3, suggestedStock: 21 });
  });
  it("suggests 0 for an item that has not sold in the last 14 days", () => {
    expect(salesStats([{ date: day(1), qty: 9 }], day(30))).toMatchObject({ avgPerDay: 0, suggestedStock: 0 });
  });
});

describe("checking the AI's answer", () => {
  const names = ["Parle-G Biscuit", "Parle G Biscuits 70g"];
  const suppliers = ["Coastal Wholesale"];
  it("keeps a complete, allowed answer", () => {
    const got = parseSuggestions([entry(names[0], { suggested_distributor: "Coastal Wholesale", possible_duplicate_of: names[1] })], names, suppliers);
    expect(got.get(names[0])).toEqual({ cleanName: names[0], unit: "pcs", category: "snacks", distributor: "Coastal Wholesale", duplicateOf: names[1] });
  });
  it("drops anything that does not match: wrong values, unknown names, made-up distributors, itself as duplicate", () => {
    const bad = [
      entry(names[0], { unit: "dozen" }), entry(names[0], { category: "toys" }), entry(names[0], { suggested_distributor: "Someone Else" }),
      entry(names[0], { possible_duplicate_of: names[0] }), entry(names[0], { possible_duplicate_of: "Not In The List" }),
      entry("An Item We Never Asked About"), entry(names[0], { clean_name: "  " }), entry(names[0], { clean_name: "x".repeat(81) }), "text", null, 4,
    ];
    for (const b of bad) expect(parseSuggestions([b], names, suppliers).size, JSON.stringify(b)).toBe(0);
    expect(parseSuggestions({ items: [] }, names, suppliers).size).toBe(0);
  });
  it("drops an entry with a missing field and keeps the good one next to it", () => {
    const missing = { name: names[0], clean_name: names[0], unit: "pcs", category: "snacks", suggested_distributor: null }; // no possible_duplicate_of
    const got = parseSuggestions([missing, entry(names[1])], names, suppliers);
    expect([...got.keys()]).toEqual([names[1]]);
  });
  it("counts a sized item in packs, so the order never reads \"1kg kg x 35\"; loose goods keep kg or L", () => {
    const unitFor = (name: string, unit: string) => parseSuggestions([entry(name, { unit })], [name], suppliers).get(name)?.unit;
    for (const sized of ["Basmati Rice 1kg", "Atta 5 KG", "Groundnut Oil 1L", "Curd 400g", "Milk 500ml"]) {
      expect(unitFor(sized, "kg"), sized).toBe("pack");
      expect(unitFor(sized, "L"), sized).toBe("pack");
      expect(unitFor(sized, "pcs"), sized).toBe("pcs");
    }
    expect(unitFor("Loose Rice", "kg")).toBe("kg");
    expect(unitFor("Coconut Oil Loose", "L")).toBe("L");
    expect(unitFor("7 Up Lemon", "L")).toBe("L");
  });
});

describe("what is sent to Gemini, and how it fails", () => {
  it("sends only item names and distributor names with what they supply; the key only in a header", async () => {
    let url = "", body = "", headers: Record<string, string> = {};
    const fetchImpl = (async (u: string, init: RequestInit) => { url = u; body = String(init.body); headers = init.headers as Record<string, string>; return reply([entry("Tata Salt 1kg", { category: "staples" })]); }) as unknown as typeof fetch;
    await askGemini(["Tata Salt 1kg"], [{ name: "Grain Traders", supplies: "rice, salt", salesman: "Secret Person", whatsapp: "+91 98765 43210" } as never], settings, { fetchImpl });
    const sent = JSON.parse(JSON.parse(body).contents[0].parts[0].text);
    expect(sent).toEqual({ items: ["Tata Salt 1kg"], distributors: [{ name: "Grain Traders", supplies: "rice, salt" }] });
    expect(body).not.toMatch(/Secret Person|98765|test-key|2026-/);
    expect(url).not.toContain("test-key");
    expect(headers["x-goog-api-key"]).toBe("test-key");
  });
  it("asks 50 names at a time", async () => {
    const sizes: number[] = [];
    const fetchImpl = (async (_u: string, init: RequestInit) => { const items = JSON.parse(JSON.parse(String(init.body)).contents[0].parts[0].text).items as string[]; sizes.push(items.length); return reply(items.map((n) => entry(n))); }) as unknown as typeof fetch;
    const got = await askGemini(Array.from({ length: 120 }, (_, i) => `Item ${i}`), [], settings, { fetchImpl });
    expect(sizes).toEqual([50, 50, 20]);
    expect(got.size).toBe(120);
  });
  const failures: [string, typeof fetch][] = [
    ["busy (503)", (async () => new Response("busy", { status: 503 })) as typeof fetch],
    ["over the limit (429)", (async () => new Response("limit", { status: 429 })) as typeof fetch],
    ["no network", (async () => { throw new Error("offline"); }) as typeof fetch],
    ["a garbled answer", (async () => new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: "not json" }] } }] }))) as typeof fetch],
    ["an answer with nothing usable", (async () => reply([{ name: "x" }])) as typeof fetch],
    ["slower than the time allowed", ((_u: string, init: RequestInit) => new Promise((_r, reject) => init.signal!.addEventListener("abort", () => reject(new Error("aborted"))))) as unknown as typeof fetch],
  ];
  it.each(failures)("falls back to the plain details when the AI is %s", async (_label, fetchImpl) => {
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    const store = { ...demoStore, listItems: async () => [], listDistributors: async () => [], claimImportAi: async () => true };
    const got = await analyseUpload(store, csv([["2026-11-01", "Parle-G Biscuit", 5]]), { settings, ask: (n, s, k) => askGemini(n, s, k, { fetchImpl, timeoutMs: 30 }) });
    quiet.mockRestore();
    expect(got.ok).toBe(true);
    const review = (got as { value: { review: Review } }).value.review;
    expect(review.aiUsed).toBe(false);
    expect(review.items[0]).toMatchObject({ name: "Parle-G Biscuit", unit: "pcs", category: "", distributorId: "", maybeSameAs: "" });
  });
  it("does not call the AI at all when today's 3 uploads are used up, or when it is off", async () => {
    const ask = vi.fn();
    const used = { ...demoStore, listItems: async () => [], listDistributors: async () => [], claimImportAi: async () => false };
    const a = await analyseUpload(used, csv([["2026-11-01", "Curd", 5]]), { settings, ask: ask as never });
    const claim = vi.fn();
    const b = await analyseUpload({ ...used, claimImportAi: claim }, csv([["2026-11-01", "Curd", 5]]), { settings: null, ask: ask as never });
    expect(ask).not.toHaveBeenCalled();
    expect(claim).not.toHaveBeenCalled();
    for (const r of [a, b]) expect((r as { value: { review: Review } }).value.review.aiUsed).toBe(false);
  });
});

describe("nothing is saved until the owner confirms", () => {
  beforeEach(() => { delete (globalThis as { __stocksaathiDemo?: unknown }).__stocksaathiDemo; });
  const file = csv([
    ["2026-11-29", "Zed Cola", 4], ["2026-11-30", "zed-cola", 6], ["2026-11-30", "Zed Chips", 3], ["2026-11-30", "Toned Milk", 2],
    ["2026-13-45", "Zed Cola", 1], ["2026-11-30", "Zed Chips", 0],
  ]);
  const count = async () => ({ items: (await demoStore.listItems()).length, sales: (await demoStore.listSales("2000-01-01")).length, distributors: (await demoStore.listDistributors()).length });

  it("the review (and so Cancel) saves nothing, not even the rows for items the shop already has", async () => {
    const before = await count();
    const got = await analyseUpload(demoStore, file, noAi);
    const review = (got as { value: { review: Review } }).value.review;
    expect(review.items.map((i) => [i.name, i.rows])).toEqual([["Zed Cola", 2], ["Zed Chips", 1]]);
    expect(review.existingRows).toBe(1);
    expect(review.errors.map((e) => e.line)).toEqual([6, 7]);
    expect(await count()).toEqual(before);
  });

  it("confirming adds the items, a new distributor and every good row, with the stock the owner typed", async () => {
    const before = await count();
    const milk = (await demoStore.listItems()).find((i) => i.name === "Toned Milk")!;
    const review = (await analyseUpload(demoStore, file, noAi) as { value: { review: Review } }).value.review;
    const answer = (name: string, stockNow: number) => ({ key: review.items.find((i) => i.name === name)!.key, name, unit: "pcs", category: "snacks", distributorId: "", newDistributor: "My distributor", leadTimeDays: 2, stockNow });
    const done = await confirmUpload(demoStore, file, [answer("Zed Cola", 12), answer("Zed Chips", 5)]);
    expect(done.ok && done.value).toMatchObject({ items: 2, distributors: 1, sales: 4, duplicates: 0 });
    expect(await count()).toEqual({ items: before.items + 2, sales: before.sales + 4, distributors: before.distributors + 1 });
    const cola = (await demoStore.listItems()).find((i) => i.name === "Zed Cola")!;
    expect(cola).toMatchObject({ currentStock: 12, pack: "pcs", category: "Snacks", leadTimeDays: 2, minSafetyStock: 2, orderCoverDays: 7 });
    expect((await demoStore.listItems()).find((i) => i.id === milk.id)!.currentStock).toBe(milk.currentStock);
  });

  it("a wrong answer saves nothing", async () => {
    const before = await count();
    const review = (await analyseUpload(demoStore, file, noAi) as { value: { review: Review } }).value.review;
    const good = review.items.map((i) => ({ key: i.key, name: i.name, unit: "pcs", category: "", distributorId: "", newDistributor: "My distributor", leadTimeDays: 2, stockNow: 1 }));
    for (const bad of [
      [good[0]], // an item is missing
      [{ ...good[0], distributorId: "", newDistributor: "" }, good[1]],
      [{ ...good[0], name: "Toned Milk" }, good[1]], // an item with that name exists
      [{ ...good[0], name: good[1].name }, good[1]],
      [{ ...good[0], unit: "dozen" }, good[1]],
      [{ ...good[0], stockNow: -1 }, good[1]],
      [{ ...good[0], leadTimeDays: 90 }, good[1]],
      [{ ...good[0], mergeInto: good[0].key }, good[1]],
    ]) {
      const r = await confirmUpload(demoStore, file, bad);
      expect(r.ok, JSON.stringify(bad)).toBe(false);
    }
    expect(await count()).toEqual(before);
  });

  it("answering Yes to \"Same as ...?\" puts the sales on one item", () => {
    const rows = [{ date: "2026-11-29", itemName: "Atta 5kg", qty: 2, line: 2 }, { date: "2026-11-30", itemName: "Wheat Atta 5kg", qty: 3, line: 3 }];
    const analysis = analyseSales(rows, []);
    const base = { unit: "pack", category: "staples", distributorId: "", newDistributor: "Grains", leadTimeDays: 2, stockNow: 4 };
    const built = buildImport(analysis, [{ key: analysis.groups[0].key, name: "Atta 5kg", ...base }, { key: analysis.groups[1].key, name: "x", ...base, mergeInto: analysis.groups[0].key }], { items: [], distributors: [] });
    expect(built.ok && built.value.items.map((i) => i.name)).toEqual(["Atta 5kg"]);
    expect(built.ok && built.value.sales.map((s) => [s.itemRef, s.qty])).toEqual([[analysis.groups[0].key, 2], [analysis.groups[0].key, 3]]);
  });
});

describe("items the shop already has still match", () => {
  it("with capital letters, spaces or hyphens written differently, and a file with only known items is imported at once", async () => {
    const items = [{ id: "I1", name: "Toned Milk" }, { id: "I2", name: "Parle-G Biscuit" }];
    const rows = ["toned milk", "Toned  Milk", "Parle G Biscuits"].map((itemName, i) => ({ date: "2026-11-30", itemName, qty: 1, line: i + 2 }));
    const a = analyseSales(rows, items);
    expect(a.groups).toEqual([]);
    expect(a.existing.map((r) => r.itemId)).toEqual(["I1", "I1", "I2"]);
    delete (globalThis as { __stocksaathiDemo?: unknown }).__stocksaathiDemo;
    const got = await analyseUpload(demoStore, csv([["2026-11-30", "toned  milk", 2]]), noAi);
    expect(got.ok && got.value).toMatchObject({ saved: 1, duplicates: 0, errors: [] });
  });
  it("more than 200 new names are refused", async () => {
    const got = await analyseUpload(demoStore, csv(Array.from({ length: 201 }, (_, i) => ["2026-11-30", `Brand New ${i}`, 1] as [string, string, number])), noAi);
    expect(got).toMatchObject({ ok: false });
    expect((got as { error: string }).error).toContain("200");
  });
});

describe("helpers cannot use it (BR7)", () => {
  beforeEach(() => { h.calls = []; });
  it("both upload routes refuse a helper before anything is read or saved", async () => {
    h.role = "helper";
    const [first, second] = await Promise.all([import("@/app/api/upload/route"), import("@/app/api/upload/confirm/route")]);
    const a = await first.POST(new Request("http://x/api/upload", { method: "POST", body: csv([["2026-11-30", "Curd", 1]]) }));
    const b = await second.POST(new Request("http://x/api/upload/confirm", { method: "POST", body: JSON.stringify({ csv: csv([["2026-11-30", "Curd", 1]]), items: [] }) }));
    expect([a.status, b.status]).toEqual([403, 403]);
    expect(h.calls).toEqual([]);
  });
  it("and let the owner through", async () => {
    h.role = "owner";
    const { POST } = await import("@/app/api/upload/route");
    const r = await POST(new Request("http://x/api/upload", { method: "POST", body: csv([["2026-11-30", "Curd", 1]]) }));
    expect(r.status).toBe(200);
    expect(h.calls).toContain("listItems");
  });
});
