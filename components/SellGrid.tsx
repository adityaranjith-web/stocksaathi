"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import Glass from "@/components/ui/Glass";
import DotIcon from "@/components/ui/DotIcon";
import { DotNumber } from "@/components/ui/DotText";
import Toast from "@/components/ui/Toast";
import { enqueue, flushQueue, waiting, type Pending, type QueueStorage } from "@/lib/offline-queue";
import { postSale } from "@/lib/sale-send";

type Item = { id: string; name: string; pack: string; price: number | null }; // price is null for a helper
const KEY = "stocksaathi.pendingSales";
const SLOW_MS = 5000; // after this long with no answer, say that the sale is still waiting

// The sales waiting on the phone. See lib/offline-queue.ts: every sale is sent exactly once.
const store: QueueStorage = {
  read() { try { return JSON.parse(localStorage.getItem(KEY) ?? "[]"); } catch { return []; } },
  write(q) { try { localStorage.setItem(KEY, JSON.stringify(q)); } catch { /* storage blocked */ } },
};
/** False when the phone will not let the app keep anything (then the sale is sent straight away instead). */
function canKeep(): boolean {
  try { localStorage.setItem(`${KEY}.test`, "1"); localStorage.removeItem(`${KEY}.test`); return true; } catch { return false; }
}

// Sales tapped on this screen that have no answer yet, by their id in the queue.
const fresh = new Map<string, { label: string; undo: () => void; say: (text: string, bad?: boolean) => void }>();

/** Sends one sale from the queue. Throwing keeps it on the phone. */
async function send(p: Pending): Promise<void> {
  const tap = fresh.get(p.id!);
  fresh.delete(p.id!);
  let outcome;
  try { outcome = await postSale(p); } catch (e) {
    tap?.say(`No network. Saved on phone: ${tap.label}`);
    throw e;
  }
  if (outcome === "saved") return;
  if (!tap) throw new Error("not saved"); // an older sale from the phone: keep it, never drop it silently
  tap.undo(); // the server said no: take it back and say so
  tap.say(`Not saved: ${tap.label}. Please try again.`, true);
}

export default function SellGrid({ items }: { items: Item[] }) {
  // The order is fixed while the screen is open, so a button never moves under the finger.
  const [order] = useState(() => items.map((i) => i.id));
  const place = (id: string) => { const n = order.indexOf(id); return n < 0 ? order.length : n; };
  const shown = [...items].sort((a, b) => place(a.id) - place(b.id));
  const [qty, setQty] = useState<Record<string, number>>({});
  const [toast, setToast] = useState<{ text: string; bad: boolean; n: number } | null>(null);
  const [pending, setPending] = useState(0);
  const hide = useRef<ReturnType<typeof setTimeout>>(undefined);

  const say = useCallback((text: string, bad = false) => {
    clearTimeout(hide.current);
    setToast((t) => ({ text, bad, n: (t?.n ?? 0) + 1 }));
    hide.current = setTimeout(() => setToast(null), bad ? 4000 : 2000);
  }, []);

  // FR1: every sale is first kept on the phone, then sent. Offline sales wait there until the network returns.
  const flush = useCallback(async () => {
    await flushQueue(store, send);
    setPending(waiting(store));
  }, []);
  useEffect(() => {
    setPending(waiting(store));
    flush();
    window.addEventListener("online", flush);
    return () => window.removeEventListener("online", flush);
  }, [flush]);

  function sell(item: Item) {
    const q = qty[item.id] ?? 1;
    const label = `${item.name} × ${q}`;
    const undo = () => setQty((s) => ((s[item.id] ?? 1) === 1 ? { ...s, [item.id]: q } : s));
    // Say "Saved" at once. The answer from the server is dealt with when it comes.
    say(`Saved: ${label}`);
    setQty((s) => ({ ...s, [item.id]: 1 }));
    if (!canKeep()) { // nowhere to keep it: send it now and take it back if that fails
      postSale({ itemId: item.id, qty: q }).then((o) => o === "saved" || Promise.reject(new Error("not saved")))
        .catch(() => { undo(); say(`Not saved: ${label}. Please try again.`, true); });
      return;
    }
    enqueue(store, { itemId: item.id, qty: q });
    const id = store.read().at(-1)!.id!;
    fresh.set(id, { label, undo, say });
    setTimeout(() => setPending((n) => (store.read().some((p) => p.id === id) ? waiting(store) : n)), SLOW_MS);
    flush();
  }

  // Speed on cheap phones: tiles are flat glass (no blur) and have no entrance animation.
  return (
    <>
      {pending > 0 && (
        <Glass blur={false} role="status" className="mb-3 flex items-center gap-2 p-3 text-sm font-semibold">
          <DotIcon name="layers" size={20} />{pending} sale(s) waiting for network
        </Glass>
      )}
      <div className="grid grid-cols-2 gap-3">
        {shown.map((it) => {
          const q = qty[it.id] ?? 1;
          return (
            <Glass key={it.id} blur={false} className="tile p-2">
              <button onClick={() => sell(it)} className="press block min-h-[72px] w-full rounded-[18px] px-3 py-3 text-left active:bg-ink active:text-inverse">
                <span className="block font-semibold leading-tight">{it.name}</span>
                <span className="mt-1 block text-xs opacity-75">{it.price === null ? it.pack : `${it.pack} · ₹${it.price}`}</span>
              </button>
              <div className="mt-1 flex items-center justify-between">
                <button aria-label={`Less ${it.name}`} onClick={() => setQty((s) => ({ ...s, [it.id]: Math.max(1, q - 1) }))} className="icon-btn"><DotIcon name="minus" size={20} /></button>
                <span className="flex items-baseline gap-1"><span className="text-sm opacity-75">×</span><DotNumber size={26}>{q}</DotNumber></span>
                <button aria-label={`More ${it.name}`} onClick={() => setQty((s) => ({ ...s, [it.id]: q + 1 }))} className="icon-btn"><DotIcon name="plus" size={20} /></button>
              </div>
            </Glass>
          );
        })}
      </div>
      {toast && <Toast key={toast.n} tone={toast.bad ? "alert" : "ok"}>{toast.text}</Toast>}
    </>
  );
}
