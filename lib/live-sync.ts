// Live updates for the owner's screens (Home, Stock, Reorder). Pure code, tests in live-sync.test.ts.
// The screen reloads its data (one snapshot) when Supabase Realtime says something changed in the shop, every 30 seconds
// while it is on screen, and when the owner comes back to the tab. Many changes close together cause ONE reload.

export const POLL_MS = 30_000;
/** Wait this long after a change before reloading, so a burst of changes (a sale and its stock change) is one reload. */
export const DEBOUNCE_MS = 800;
/** Never reload more often than this. */
export const MIN_GAP_MS = 3_000;

/**
 * What the app listens to. Only INSERT and UPDATE: Supabase checks row-level security for those, but not for DELETE
 * events, so the app never listens for deletes (supabase/migrations/0013_realtime.sql).
 */
export const REALTIME_TABLES: { table: "sales" | "deliveries" | "items"; event: "INSERT" | "UPDATE" }[] = [
  { table: "sales", event: "INSERT" },
  { table: "deliveries", event: "INSERT" },
  { table: "items", event: "INSERT" },
  { table: "items", event: "UPDATE" }, // stock goes down with every sale, up with every delivery
];
/** Only this shop's rows (row-level security already allows nothing else; this keeps the traffic small too). */
export const shopFilter = (shopId: string) => `shop_id=eq.${shopId}`;

/** "Updated just now", "Updated 1 min ago", ... */
export function updatedText(ageMs: number): string {
  if (ageMs < 45_000) return "Updated just now";
  const min = Math.round(ageMs / 60_000);
  if (min < 60) return `Updated ${Math.max(1, min)} min ago`;
  return "Updated over an hour ago";
}

/**
 * Coalesces reload requests: the first poke starts a short wait; more pokes in that wait change nothing; and two reloads
 * are always at least minGapMs apart.
 */
export function createRefresher(o: {
  refresh: () => void;
  now?: () => number;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (t: unknown) => void;
  debounceMs?: number;
  minGapMs?: number;
}) {
  const now = o.now ?? Date.now;
  const setTimer = o.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
  const clearTimer = o.clearTimer ?? ((t) => clearTimeout(t as ReturnType<typeof setTimeout>));
  const debounce = o.debounceMs ?? DEBOUNCE_MS;
  const gap = o.minGapMs ?? MIN_GAP_MS;
  let last = -Infinity;
  let timer: unknown = null;
  return {
    poke() {
      if (timer !== null) return;
      const wait = Math.max(debounce, last + gap - now());
      timer = setTimer(() => { timer = null; last = now(); o.refresh(); }, wait);
    },
    dispose() { if (timer !== null) clearTimer(timer); timer = null; },
  };
}
