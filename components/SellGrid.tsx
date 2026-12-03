"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import Glass from "@/components/ui/Glass";
import DotIcon from "@/components/ui/DotIcon";
import { DotNumber } from "@/components/ui/DotText";
import Toast from "@/components/ui/Toast";
import { cancelSale, flushQueue, holdSale, waiting, type QueueStorage } from "@/lib/offline-queue";
import { canGoDown, canGoUp, parseQty, QUICK_QTYS, savedMessage, stepDown, stepUp, UNDO_MS } from "@/lib/sell-qty";

// price and stock are null for a helper: a helper sees item names and pack sizes only (BRD section 7).
type Item = { id: string; name: string; pack: string; price: number | null; stock: number | null };
const KEY = "stocksaathi.pendingSales";
/** The sale is sent a little after the Undo button has gone, so an Undo tapped at the last moment still wins. */
const HOLD_MS = UNDO_MS + 500;

// The sales waiting on the phone. See lib/offline-queue.ts: every sale is sent exactly once.
const store: QueueStorage = {
  read() { try { return JSON.parse(localStorage.getItem(KEY) ?? "[]"); } catch { return []; } },
  write(q) { try { localStorage.setItem(KEY, JSON.stringify(q)); } catch { /* storage blocked */ } },
};

// ts (the moment of the tap) is always sent, so the server records the right time and recognises a repeat.
async function send(p: { itemId: string; qty: number; ts?: number }) {
  const res = await fetch("/api/sales", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ itemId: p.itemId, qty: p.qty, clientTs: p.ts }) });
  if (!res.ok) throw new Error(await res.text());
}

type Saved = { id: string; itemId: string; qty: number; text: string };
type Note = { text: string; tone: "ok" | "alert" };

export default function SellGrid({ items }: { items: Item[] }) {
  const [qty, setQty] = useState<Record<string, number>>({});
  const [typed, setTyped] = useState<Record<string, string>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [stock, setStock] = useState<Record<string, number | null>>(() => Object.fromEntries(items.map((i) => [i.id, i.stock])));
  const [saved, setSaved] = useState<Saved | null>(null);
  const [note, setNote] = useState<Note | null>(null);
  const [pending, setPending] = useState(0);
  const timers = useRef<number[]>([]);

  // FR1: sales made while offline are kept on the phone and sent when the network returns.
  const flush = useCallback(async () => {
    await flushQueue(store, send);
    setPending(waiting(store));
  }, []);
  useEffect(() => {
    setPending(waiting(store));
    flush();
    window.addEventListener("online", flush);
    const t = timers.current;
    return () => { window.removeEventListener("online", flush); t.forEach((x) => clearTimeout(x)); };
  }, [flush]);
  useEffect(() => setStock(Object.fromEntries(items.map((i) => [i.id, i.stock]))), [items]);

  const later = (fn: () => void, ms: number) => { timers.current.push(window.setTimeout(fn, ms)); };
  const changeStock = (itemId: string, by: number) =>
    setStock((s) => (s[itemId] === null || s[itemId] === undefined ? s : { ...s, [itemId]: Math.max(0, (s[itemId] as number) + by) }));
  const setQ = (itemId: string, q: number) => {
    setQty((s) => ({ ...s, [itemId]: q }));
    setTyped((s) => ({ ...s, [itemId]: String(q) }));
    setErrors((s) => ({ ...s, [itemId]: "" }));
  };

  // One tap records the sale. It waits on the phone for 5 seconds (Undo), then it is sent.
  function sell(item: Item, q: number) {
    const id = holdSale(store, { itemId: item.id, qty: q }, HOLD_MS);
    changeStock(item.id, -q);
    setNote(null);
    setSaved({ id, itemId: item.id, qty: q, text: savedMessage(q, item.name) });
    setQ(item.id, 1);
    later(() => setSaved((s) => (s?.id === id ? null : s)), UNDO_MS);
    later(flush, HOLD_MS + 100);
  }

  function undo() {
    if (!saved) return;
    const name = items.find((i) => i.id === saved.itemId)?.name ?? "";
    if (cancelSale(store, saved.id)) {
      changeStock(saved.itemId, saved.qty);
      setNote({ text: `Undone: ${saved.qty} x ${name}`, tone: "ok" });
    } else {
      setNote({ text: "Too late to undo. The sale was already sent.", tone: "alert" });
    }
    setSaved(null);
    later(() => setNote(null), 2500);
  }

  // Typing in the box: only whole numbers from 1 to 999 get in. Anything else is blocked with a short message.
  function type(item: Item, text: string) {
    if (text.trim() === "") { setTyped((s) => ({ ...s, [item.id]: "" })); setErrors((s) => ({ ...s, [item.id]: "Type a number." })); return; }
    const r = parseQty(text);
    if (r.ok) setQ(item.id, r.qty);
    else setErrors((s) => ({ ...s, [item.id]: r.message })); // the box keeps the last good number
  }

  // Speed on cheap phones: cards are flat glass (no blur) and have no entrance animation.
  return (
    <>
      {pending > 0 && (
        <Glass blur={false} role="status" className="mb-3 flex items-center gap-2 p-3 text-sm font-semibold">
          <DotIcon name="layers" size={20} />{pending} sale(s) waiting for network
        </Glass>
      )}
      <div className="space-y-3">
        {items.map((it) => {
          const q = qty[it.id] ?? 1;
          const box = typed[it.id] ?? String(q);
          const err = errors[it.id];
          const left = stock[it.id];
          const ready = parseQty(box).ok; // a blocked key leaves the last good number in the box, so Save still works
          return (
            <Glass key={it.id} blur={false} className="p-4">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <h2 className="text-xl font-bold leading-tight">{it.name}</h2>
                  <p className="mt-0.5 text-sm text-ink-2">{it.price === null ? it.pack : `${it.pack} · ₹${it.price}`}</p>
                </div>
                {left !== null && left !== undefined && (
                  <div className="shrink-0 text-right" aria-label={`${left} left in stock`}>
                    <DotNumber size={30}>{left}</DotNumber>
                    <span className="block text-xs font-semibold text-ink-2">left</span>
                  </div>
                )}
              </div>

              <div className="mt-3 grid grid-cols-4 gap-2" role="group" aria-label={`Quick sale of ${it.name}`}>
                {QUICK_QTYS.map((n) => (
                  <button key={n} type="button" onClick={() => sell(it, n)} aria-label={`Sell ${n} ${it.name}`}
                    className="press min-h-[52px] rounded-full border border-line text-xl font-bold tabular-nums active:bg-ink active:text-inverse"
                    style={{ background: "var(--glass-bg)" }}>
                    {n}
                  </button>
                ))}
              </div>

              <p className="mb-1 mt-3 text-xs font-semibold text-ink-2">Custom</p>
              <div className="flex items-center gap-2">
                <button type="button" aria-label={`Less ${it.name}`} onClick={() => setQ(it.id, stepDown(q))}
                  disabled={!canGoDown(q)} aria-hidden={!canGoDown(q)} tabIndex={canGoDown(q) ? 0 : -1}
                  className={`icon-btn shrink-0 ${canGoDown(q) ? "" : "invisible"}`}><DotIcon name="minus" size={20} /></button>
                <input type="text" inputMode="numeric" pattern="[0-9]*" autoComplete="off" value={box}
                  onChange={(e) => type(it, e.target.value)} onFocus={(e) => e.target.select()}
                  aria-label={`Quantity for ${it.name}`} aria-invalid={!!err}
                  className="field w-[4.5rem] shrink-0 text-center text-3xl font-bold tabular-nums" />
                <button type="button" aria-label={`More ${it.name}`} onClick={() => setQ(it.id, stepUp(q))} disabled={!canGoUp(q)} className="icon-btn shrink-0"><DotIcon name="plus" size={20} /></button>
                <button type="button" onClick={() => sell(it, q)} disabled={!ready} className="btn btn-primary min-w-0 flex-1 px-3">Save {ready ? q : ""}</button>
              </div>
              {err && <p role="alert" className="mt-2 text-sm font-semibold text-alert">{err}</p>}
            </Glass>
          );
        })}
      </div>
      {saved && (
        <div role="status" className="toast">
          <DotIcon name="check" size={22} />
          <span className="min-w-0 flex-1">{saved.text}</span>
          <button type="button" onClick={undo} className="min-h-[44px] shrink-0 rounded-full px-4 font-bold" style={{ background: "var(--ink-inverse)", color: "var(--ink)" }}>Undo</button>
        </div>
      )}
      {!saved && note && <Toast tone={note.tone}>{note.text}</Toast>}
    </>
  );
}
