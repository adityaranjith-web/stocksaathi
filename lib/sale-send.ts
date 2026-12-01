// Sending one sale to the server (used by the Sell screen, which shows "Saved" before the answer comes back).
// Three outcomes:
//   returns "saved"     the server recorded it
//   returns "rejected"  the server said no (bad sale, item gone, not allowed): trying again will not help
//   throws              no network, signed out or a server fault: keep the sale on the phone and try again later
import type { Pending } from "@/lib/offline-queue";

export type SaleOutcome = "saved" | "rejected";

export async function postSale(p: Pending, fetcher: typeof fetch = fetch): Promise<SaleOutcome> {
  const res = await fetcher("/api/sales", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ itemId: p.itemId, qty: p.qty, clientTs: p.ts }),
    keepalive: true, // still sent if the screen is closed straight after the tap
  });
  // A redirect means the sign-in page answered, not the sales route: the sale was NOT saved.
  if (res.redirected) throw new Error("signed out");
  if (res.ok) return "saved";
  if (res.status === 400 || res.status === 403) return "rejected";
  throw new Error(`not saved (${res.status})`);
}
