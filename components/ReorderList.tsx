"use client";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import Glass from "@/components/ui/Glass";
import Button from "@/components/ui/Button";
import NumberInput from "@/components/ui/NumberInput";
import DotIcon from "@/components/ui/DotIcon";
import { ConfidenceBadge } from "@/components/ui/Badge";
import { DotLabel, DotNumber } from "@/components/ui/DotText";
import { clock, formatPrepTime } from "@/lib/prep-time";
import { waLink, whatsappDigits } from "@/lib/whatsapp";
import { orderText, shareAction, type SentOrder } from "@/lib/share-order";

export type Line = { itemId: string; name: string; pack: string; stock: number; suggested: number; confidence: "High" | "Medium" | "Low"; perDay: number };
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

export default function ReorderList({ groups, shopName }: { groups: Group[]; shopName: string }) {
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

  return (
    <div className="space-y-4">
      <Glass blur={false} className="flex items-center justify-between gap-3 p-4">
        <div>
          <DotLabel>Order timer</DotLabel>
          <p className="mt-1 text-xs text-ink-2">Target: under 5 minutes to prepare an order</p>
        </div>
        <span role="timer" aria-label="Time spent on this order list"><DotNumber size={40}>{clock(timer.seconds)}</DotNumber></span>
      </Glass>
      {error && <Glass blur={false} alert role="alert" className="flex items-center gap-3 p-4 text-sm font-semibold"><DotIcon name="alert" size={22} />{error}</Glass>}
      {groups.map((g, gi) => (
        <Glass key={g.distributor.id} blur={false} delay={Math.min(gi, 4)} className="p-4">
          <DotLabel>{g.distributor.name}</DotLabel>
          <p className="mb-2 mt-1 text-sm text-ink-2">{g.distributor.salesman ? `Salesman: ${g.distributor.salesman}` : "No salesman"}</p>
          <ul className="divide-y divide-line">
            {g.lines.map((l) => (
              <li key={l.itemId} className="py-3">
                <Link href={`/item/${l.itemId}`} className="block min-h-[44px]">
                  <p className="font-semibold leading-tight">{l.name}</p>
                  <p className="text-xs text-ink-2">{l.stock} in stock · sells {l.perDay.toFixed(1)}/day</p>
                  <span className="mt-1.5 inline-flex items-center gap-2"><ConfidenceBadge level={l.confidence} /><span className="text-xs font-semibold underline">Why?</span></span>
                </Link>
                <div className="mt-2 flex items-center justify-between">
                  <span className="text-sm text-ink-2">Quantity to order</span>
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
    </div>
  );
}
