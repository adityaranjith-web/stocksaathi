import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { createRefresher, DEBOUNCE_MS, MIN_GAP_MS, POLL_MS, REALTIME_TABLES, shopFilter, updatedText } from "./live-sync";

/** A pretend clock and timers, so the test controls time. */
function clock() {
  let t = 1_000_000;
  const timers: { at: number; fn: () => void; id: number }[] = [];
  let next = 1;
  return {
    now: () => t,
    setTimer: (fn: () => void, ms: number) => { const id = next++; timers.push({ at: t + ms, fn, id }); return id; },
    clearTimer: (id: unknown) => { const i = timers.findIndex((x) => x.id === id); if (i >= 0) timers.splice(i, 1); },
    advance(ms: number) {
      const end = t + ms;
      for (;;) {
        timers.sort((a, b) => a.at - b.at);
        const due = timers[0];
        if (!due || due.at > end) break;
        timers.shift(); t = due.at; due.fn();
      }
      t = end;
    },
  };
}

describe("reloading the owner's screen", () => {
  it("a burst of changes (the helper's sale and its stock change) gives ONE reload, soon", () => {
    const c = clock(); const refresh = vi.fn();
    const r = createRefresher({ refresh, ...c });
    r.poke(); r.poke(); r.poke(); // sale INSERT, items UPDATE, ...
    c.advance(DEBOUNCE_MS - 1);
    expect(refresh).not.toHaveBeenCalled();
    c.advance(1);
    expect(refresh).toHaveBeenCalledTimes(1);
  });
  it("reloads are at least 3 seconds apart, and a change in between is not lost", () => {
    const c = clock(); const refresh = vi.fn();
    const r = createRefresher({ refresh, ...c });
    r.poke(); c.advance(DEBOUNCE_MS);
    r.poke(); c.advance(DEBOUNCE_MS);
    expect(refresh).toHaveBeenCalledTimes(1); // too soon after the first
    c.advance(MIN_GAP_MS);
    expect(refresh).toHaveBeenCalledTimes(2); // ...but it does come
  });
  it("leaving the screen cancels a waiting reload", () => {
    const c = clock(); const refresh = vi.fn();
    const r = createRefresher({ refresh, ...c });
    r.poke(); r.dispose(); c.advance(10_000);
    expect(refresh).not.toHaveBeenCalled();
  });
  it("the fallback reload runs every 30 seconds", () => {
    expect(POLL_MS).toBe(30_000);
  });
});

describe("the Updated line", () => {
  it("says it plainly", () => {
    expect(updatedText(0)).toBe("Updated just now");
    expect(updatedText(44_000)).toBe("Updated just now");
    expect(updatedText(60_000)).toBe("Updated 1 min ago");
    expect(updatedText(5 * 60_000)).toBe("Updated 5 min ago");
    expect(updatedText(2 * 3600_000)).toBe("Updated over an hour ago");
  });
});

describe("what is listened to (another shop's sales never appear)", () => {
  it("only sales, deliveries and items; only INSERT and UPDATE (Supabase skips row-level security on DELETE)", () => {
    expect(REALTIME_TABLES.map((x) => `${x.table}:${x.event}`)).toEqual(["sales:INSERT", "deliveries:INSERT", "items:INSERT", "items:UPDATE"]);
    expect(REALTIME_TABLES.some((x) => (x.event as string) === "DELETE" || (x.event as string) === "*")).toBe(false);
  });
  it("only the owner's own shop, on top of row-level security", () => {
    expect(shopFilter("79488d94-e5f5-47e6-a39a-0068e35b78a0")).toBe("shop_id=eq.79488d94-e5f5-47e6-a39a-0068e35b78a0");
    const src = readFileSync(path.resolve(import.meta.dirname, "../components/LiveSync.tsx"), "utf8");
    expect(src).toContain("filter: shopFilter(shopId)");
    expect(src).toContain("createBrowserClient"); // the signed-in person's own session (anon key + their sign-in), never a service key
    expect(src).not.toMatch(/SERVICE_ROLE|service_role/);
  });
  it("the migration publishes exactly those three tables, safely twice", () => {
    const sql = readFileSync(path.resolve(import.meta.dirname, "../supabase/migrations/0013_realtime.sql"), "utf8");
    expect(sql).toContain("array['sales', 'deliveries', 'items']");
    expect(sql).toMatch(/if not exists \(select 1 from pg_publication_tables/);
    expect(sql).not.toMatch(/for all tables/i);
  });
  it("Home, Stock and Reorder all use it, with the shop id only in live mode", () => {
    for (const p of ["app/page.tsx", "app/stock/page.tsx", "app/reorder/page.tsx"]) {
      const src = readFileSync(path.resolve(import.meta.dirname, "..", p), "utf8");
      expect(src, p).toContain("<LiveSync shopId={isLive ? shop.id : null}");
    }
  });
});
