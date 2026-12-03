"use client";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import Glass from "@/components/ui/Glass";
import Button from "@/components/ui/Button";
import NumberInput from "@/components/ui/NumberInput";
import DotIcon from "@/components/ui/DotIcon";
import { DotLabel } from "@/components/ui/DotText";
import { clock, formatPrepTime } from "@/lib/prep-time";
import { orderHeadline, summary, type Sureness } from "@/lib/plain-reorder";
import { waLink, whatsappDigits } from "@/lib/whatsapp";
import { orderText, shareAction, type SentOrder } from "@/lib/share-order";

export type Line = { itemId: string; name: string; pack: string; price: number; suggested: number; reason: string; sure: Sureness; sureWhy: string };
export type Group = { distributor: { id: string; name: string; salesman: string; whatsapp: string }; lines: Line[] };

/**
 * KPI 2: how long it takes to prepare an order. Starts when the list opens and stops at Share.
 * Time with the phone screen off or the app in the background is not counted. The clock restarts after each Share.
 */
function usePrepTimer() {
  const [seconds, setSeconds] = useState(0);
  const elapsedMs = useRef(0);
  const last = useRef(0);
  useEffect(() => {
    last.current = Date.now();
    const id = setInterval(() => {
      const now = Date.now();
      if (document.visibilityState === "visible") elapsedMs.current += Math.min(now - last.current, 2000);
      last.current = now;
      setSeconds(Math.floor(elapsedMs.current / 1000));
    }, 1000);
    return () => clearInterval(id);
  }, []);
  return {
    seconds,
    /** Seconds counted so far. */
    read: () => Math.round(elapsedMs.current / 1000),
    /** Start again from zero (after an order is shared). */
    reset() { elapsedMs.current = 0; last.current = Date.now(); setSeconds(0); },
  };
}

/** How sure we are, in plain words (dots too, so it never depends on colour). Tap it for a one-line why. */
function SureBadge({ sure, why }: { sure: Sureness; why: string }) {
  const lit = sure === "Sure" ? 3 : sure === "Fairly sure" ? 2 : 1;
  return (
    <details className="group" data-sureness={sure}>
      <summary className={`badge cursor-pointer list-none ${lit === 1 ? "badge-alert" : ""}`}>
        <svg viewBox="0 0 18 6" width={22} height={8} fill="currentColor" aria-hidden="true">
          {[0, 1, 2].map((i) => <circle key={i} cx={3 + i * 6} cy={3} r={2.4} opacity={i < lit ? 1 : 0.28} />)}
        </svg>
        {sure}
      </summary>
      <p className="mt-1.5 text-xs text-ink-2">{why}</p>
    </details>
  );
}

export default function ReorderList({ groups, shopName, skip, showAiLink, children }: {
  groups: Group[]; shopName: string; skip: { lockedUp: number }[]; showAiLink: boolean; children?: React.ReactNode;
}) {
  const [qty, setQty] = useState<Record<string, number>>(() => Object.fromEntries(groups.flatMap((g) => g.lines.map((l) => [l.itemId, l.suggested]))));
  const [sent, setSent] = useState<Record<string, SentOrder>>({}); // one saved order per distributor; "share again" reuses it
  const [took, setTook] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const timer = usePrepTimer();
  // The list reloads by itself (LiveSync). A number the owner changed is kept; every other number follows the new
  // suggestion, and an item that just joined the list starts at its suggestion.
  const touched = useRef(new Set<string>());
  useEffect(() => {
    setQty((s) => {
      const next = { ...s };
      for (const l of groups.flatMap((g) => g.lines)) if (!touched.current.has(l.itemId)) next[l.itemId] = l.suggested;
      return next;
    });
  }, [groups]);

  async function share(g: Group) {
    // Share again: open WhatsApp with the order that was already saved. Never save a second order for the same list.
    if (shareAction(sent[g.distributor.id]) === "reopen") { window.open(waLink(g.distributor.whatsapp, sent[g.distributor.id].text), "_blank"); return; }
    setBusy(g.distributor.id);
    const lines = g.lines.map((l) => ({ itemId: l.itemId, qty: qty[l.itemId] ?? 0 })).filter((l) => l.qty > 0);
    const first = true; // only the first share is timed
    const prepSeconds = first ? timer.read() : null; // the moment Share was tapped
    const res = await fetch("/api/orders", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ distributorId: g.distributor.id, lines, prepSeconds }) });
    setBusy(null);
    if (!res.ok) { setError("Order not saved. Please try again."); return; }
    setError(null);
    const { orderId } = await res.json();
    if (first && prepSeconds !== null) {
      setTook((t) => ({ ...t, [g.distributor.id]: formatPrepTime(prepSeconds) }));
      timer.reset();
    }
    const text = orderText(shopName, orderId, g.lines.map((l) => ({ name: l.name, pack: l.pack, qty: qty[l.itemId] ?? 0 })));
    setSent((s) => ({ ...s, [g.distributor.id]: { orderId, text } }));
    window.open(waLink(g.distributor.whatsapp, text), "_blank");
  }

  // The summary follows any quantity the owner changes. The money is at the shop's own prices.
  const lines = groups.flatMap((g) => g.lines);
  const sum = summary(lines.filter((l) => (qty[l.itemId] ?? 0) > 0).map((l) => ({ qty: qty[l.itemId] ?? 0, price: l.price })), skip);

  return (
    <div className="space-y-4">
      <Glass blur={false} className="p-4" aria-live="polite">
        <p className="text-xl font-bold leading-snug">{sum.orderLine}</p>
        {sum.skipLine && <a href="#dont" className="mt-1 block text-base font-semibold">{sum.skipLine}</a>}
        <p className="mt-2 text-xs text-ink-2">Money at your selling prices.{showAiLink && <> <a href="#ai" className="font-semibold underline">See the AI check</a></>}</p>
      </Glass>
      {error && <Glass blur={false} alert role="alert" className="flex items-center gap-3 p-4 text-sm font-semibold"><DotIcon name="alert" size={22} />{error}</Glass>}
      {groups.map((g, gi) => (
        <Glass key={g.distributor.id} blur={false} delay={Math.min(gi, 4)} className="p-4">
          <DotLabel>{g.distributor.name}</DotLabel>
          <p className="mb-2 mt-1 text-sm text-ink-2">{g.distributor.salesman ? `Salesman: ${g.distributor.salesman}` : "No salesman"}</p>
          <ul className="divide-y divide-line">
            {g.lines.map((l) => (
              <li key={l.itemId} className="py-3">
                <p className="text-sm font-semibold text-ink-2">{l.name} · {l.pack}</p>
                <p className="text-2xl font-bold leading-tight">{(qty[l.itemId] ?? 0) > 0 ? orderHeadline(qty[l.itemId] ?? 0) : "Don't order"}</p>
                <p className="mt-1 text-sm">{l.reason}</p>
                <div className="mt-2 flex flex-wrap items-start gap-x-3 gap-y-1">
                  <SureBadge sure={l.sure} why={l.sureWhy} />
                  <Link href={`/item/${l.itemId}`} className="inline-flex min-h-[32px] items-center text-xs font-semibold underline">See how we worked this out</Link>
                </div>
                <div className="mt-2 flex items-center justify-between">
                  <span className="text-sm text-ink-2">Change amount</span>
                  <NumberInput id={`q-${l.itemId}`} label={`quantity for ${l.name}`} value={qty[l.itemId] ?? 0} disabled={!!sent[g.distributor.id]} onChange={(n) => { touched.current.add(l.itemId); setQty((s) => ({ ...s, [l.itemId]: n })); }} />

                </div>
              </li>
            ))}
          </ul>
          <div className="mt-3">
            <Button full icon={sent[g.distributor.id] ? "check" : "share"} onClick={() => share(g)} disabled={busy === g.distributor.id}>
              {sent[g.distributor.id] ? `Sent as ${sent[g.distributor.id].orderId} · share again` : "Share order on WhatsApp"}
            </Button>
            {sent[g.distributor.id] && <p className="mt-2 text-xs text-ink-2">This order is saved, so the quantities are locked. Tap the button to open WhatsApp again.</p>}
            {whatsappDigits(g.distributor.whatsapp) === null && (
              <p className="mt-2 text-xs text-ink-2">No WhatsApp number is saved for {g.distributor.name}. WhatsApp will open without a contact, so pick the contact yourself. To fix this, add the number in More, then Distributors.</p>
            )}
            {took[g.distributor.id] && <p role="status" className="mt-2 text-center text-sm font-semibold">Order prepared in {took[g.distributor.id]}</p>}
          </div>
        </Glass>
      ))}
      {children}
      <p className="px-1 text-center text-xs text-ink-2">
        Time on this list: <span role="timer" aria-label="Time spent on this order list" className="font-semibold tabular-nums">{clock(timer.seconds)}</span> · aim for under 5 minutes
      </p>
    </div>
  );
}
