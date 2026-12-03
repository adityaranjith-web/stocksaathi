// Days with no data: a day when the WHOLE shop recorded no sale is "no data" (closed, or sales not recorded), not zero
// sales. The Forecast Desk leaves it out of every average and of model scoring. A day when the shop sold other things but
// not this item is a real zero and still counts.
import { describe, expect, it } from "vitest";
import { addDays, lastDataDays, predict, runDesk, scoreModel, type SalesSeries } from "./desk";
import { buildSeries } from "@/lib/desk-service";
import { walkForwardError } from "@/lib/scorecard";

const rice = { itemId: "RICE", leadTimeDays: 2, minSafetyStock: 2, orderCoverDays: 7, currentStock: 0, onOrder: 0 };
const END = "2026-12-02";
const pattern = [8, 9, 10, 8, 9, 12, 14]; // a steady item with a weekday effect

function series(qty: number[], noDataAt: number[] = []): SalesSeries {
  const dates = qty.map((_, i) => addDays(END, i - qty.length + 1));
  const noData = qty.map((_, i) => noDataAt.includes(i));
  return { dates, qty, noData };
}

// 42 days; days 35 to 39 the shop recorded nothing at all (like 28 Nov to 2 Dec on the demo shop).
const gap = [35, 36, 37, 38, 39];
const qty = Array.from({ length: 42 }, (_, i) => (gap.includes(i) ? 0 : pattern[i % 7]));

describe("days with no data", () => {
  it("before the fix: the empty days counted as zero sales and confidence fell to Low", () => {
    const r = runDesk(rice, { dates: series(qty).dates, qty }, []);
    expect(r.confidence).toBe("Low");
    expect(r.skippedDays).toBe(0);
  });

  it("after the fix: the empty days are skipped and confidence is back up", () => {
    const r = runDesk(rice, series(qty, gap), []);
    expect(r.skippedDays).toBe(5);
    expect(["High", "Medium"]).toContain(r.confidence);
    // The 7-day average is the last 7 days WITH data: days 28 to 34 and 40, 41, i.e. not pulled down by the zeros.
    const m1 = r.members.find((m) => m.model === "M1")!;
    expect(m1.forecast).toBeCloseTo((pattern.reduce((a, b) => a + b, 0) - pattern[28 % 7] - pattern[29 % 7] + pattern[40 % 7] + pattern[41 % 7]) / 7, 9);
    expect(r.decision.status).toBe("Reorder today"); // 0 in stock
  });

  it("says on Why this number how many days were skipped", () => {
    expect(runDesk(rice, series(qty, gap), []).notes).toContain("5 days with no data were skipped (no sales at all in the shop on those days)");
    expect(runDesk(rice, series(qty, [36]), []).notes).toContain("1 day with no data was skipped (no sales at all in the shop that day)");
    expect(runDesk(rice, series(pattern.concat(pattern, pattern)), []).notes.join(" ")).not.toContain("no data");
  });

  it("gives the same answer as if the empty days were never in the series (M1, M2, M4 and the scores)", () => {
    const keep = qty.map((_, i) => i).filter((i) => !gap.includes(i));
    const withGap = series(qty, gap);
    const without: SalesSeries = { dates: keep.map((i) => withGap.dates[i]), qty: keep.map((i) => qty[i]) };
    for (const m of ["M1", "M2", "M4"] as const) {
      expect(predict(m, withGap, qty.length, new Map())).toBeCloseTo(predict(m, without, without.qty.length, new Map()), 9);
      expect(scoreModel(m, withGap, new Map())).toBeCloseTo(scoreModel(m, without, new Map()), 9);
    }
  });

  it("no empty days: exactly the same result as before (noData all false = no noData at all)", () => {
    const full = pattern.concat(pattern, pattern, pattern);
    const a = runDesk(rice, series(full), []);
    const b = runDesk(rice, { dates: series(full).dates, qty: full }, []);
    expect(a).toEqual(b);
  });

  it("an item with no sale on a day when the shop DID sell is a real zero", () => {
    const sales = [
      { date: "2026-12-01", itemId: "RICE", qty: 3 },
      { date: "2026-12-01", itemId: "SUGAR", qty: 5 },
      { date: "2026-12-02", itemId: "SUGAR", qty: 4 }, // shop sold, rice did not: real zero
      // 3 Dec: nothing at all in the shop: no data
      { date: "2026-12-04", itemId: "RICE", qty: 2 },
    ];
    const s = buildSeries("RICE", sales, "2026-12-04");
    expect(s.dates).toEqual(["2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04"]);
    expect(s.qty).toEqual([3, 0, 0, 2]);
    expect(s.noData).toEqual([false, false, true, false]);
    expect(lastDataDays(s, 4, 7)).toEqual([3, 0, 2]);
  });

  it("BR4 counts the last 14 days with data: a shop that recorded nothing for 10 days does not mark items 'no sale'", () => {
    const q = [...pattern, ...pattern, ...pattern, ...Array(10).fill(0)];
    const closed = Array.from({ length: 10 }, (_, i) => 21 + i);
    const r = runDesk(rice, series(q, closed), []);
    expect(r.soldLast14).toBeGreaterThan(0);
    expect(r.decision.status).toBe("Reorder today");
  });

  it("an item counts as new only on days with data (under 14 data days: only M2, Low)", () => {
    const q = [...pattern, ...Array(10).fill(0), 8, 9, 10];
    const r = runDesk(rice, series(q, Array.from({ length: 10 }, (_, i) => 7 + i)), []);
    expect(r.members.map((m) => m.model)).toEqual(["M2"]);
    expect(r.confidence).toBe("Low");
  });

  it("the scorecard back-test does not test the Desk on a day with no data", () => {
    const withGap = walkForwardError(series(qty, gap), [], 7)!;
    expect(withGap.days).toBe(2); // only days 40 and 41 of the last 7 had data
    expect(walkForwardError(series(qty), [], 7)!.days).toBe(7);
  });
});
