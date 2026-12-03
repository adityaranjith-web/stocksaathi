"use client";
import { createBrowserClient } from "@supabase/ssr";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { createRefresher, POLL_MS, REALTIME_TABLES, shopFilter, updatedText } from "@/lib/live-sync";

/**
 * Keeps an owner screen up to date without a reload: Supabase Realtime (new sales, deliveries, item changes in THIS shop,
 * and only rows row-level security lets the owner read), plus a reload every 30 s while on screen and when the tab comes
 * back. Shows "Updated just now". shopId is null in demo mode: then only the 30 s / focus reloads run.
 * `version` changes every time the server sends fresh data, which resets the "Updated" line.
 */
export default function LiveSync({ shopId, version }: { shopId: string | null; version: number }) {
  const router = useRouter();
  const refresher = useMemo(() => createRefresher({ refresh: () => router.refresh() }), [router]);
  const [receivedAt, setReceivedAt] = useState(() => Date.now());
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => { setReceivedAt(Date.now()); setNow(Date.now()); }, [version]);
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 15_000); return () => clearInterval(t); }, []);

  // Fallback: every 30 s while the screen is on, and at once when the owner comes back to the tab.
  useEffect(() => {
    const visible = () => document.visibilityState === "visible";
    const poll = setInterval(() => { if (visible()) refresher.poke(); }, POLL_MS);
    const back = () => { if (visible()) refresher.poke(); };
    document.addEventListener("visibilitychange", back);
    window.addEventListener("focus", back);
    return () => { clearInterval(poll); document.removeEventListener("visibilitychange", back); window.removeEventListener("focus", back); refresher.dispose(); };
  }, [refresher]);

  // Realtime (live mode only). Any problem here just leaves the fallback above in charge; nothing is shown to the owner.
  useEffect(() => {
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL, key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    if (!shopId || !url || !key) return;
    const sb = createBrowserClient(url, key);
    let channel = sb.channel(`shop-live-${shopId}`);
    for (const { table, event } of REALTIME_TABLES) {
      const opts = { schema: "public", table, filter: shopFilter(shopId) };
      channel = event === "INSERT"
        ? channel.on("postgres_changes", { ...opts, event: "INSERT" }, () => refresher.poke())
        : channel.on("postgres_changes", { ...opts, event: "UPDATE" }, () => refresher.poke());
    }
    channel.subscribe();
    return () => { sb.removeChannel(channel); };
  }, [shopId, refresher]);

  return <p className="px-1 text-xs text-ink-2" role="status" aria-live="polite">{updatedText(Math.max(0, now - receivedAt))}</p>;
}
