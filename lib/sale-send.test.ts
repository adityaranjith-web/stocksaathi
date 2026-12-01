import { describe, expect, it } from "vitest";
import { postSale } from "./sale-send";
import { browserLock, enqueue, flushQueue, waiting, type Pending, type QueueStorage } from "./offline-queue";

const answer = (status: number, redirected = false) =>
  (async () => ({ ok: status >= 200 && status < 300, status, redirected }) as Response) as typeof fetch;
const sale: Pending = { itemId: "I001", qty: 2, id: "a", ts: 1000 };

describe("sending a sale after the screen has already said Saved", () => {
  it("saved: the server answered ok", async () => {
    expect(await postSale(sale, answer(200))).toBe("saved");
  });
  it("rejected: the server said no, so the screen takes it back", async () => {
    expect(await postSale(sale, answer(400))).toBe("rejected");
    expect(await postSale(sale, answer(403))).toBe("rejected");
  });
  it("kept for later: no network, signed out, or a server fault", async () => {
    await expect(postSale(sale, (async () => { throw new TypeError("Failed to fetch"); }) as typeof fetch)).rejects.toThrow();
    await expect(postSale(sale, answer(401))).rejects.toThrow();
    await expect(postSale(sale, answer(500))).rejects.toThrow();
    await expect(postSale(sale, answer(503))).rejects.toThrow();
  });
  it("a redirect to the sign-in page is never counted as saved", async () => {
    await expect(postSale(sale, answer(200, true))).rejects.toThrow();
  });
  it("sends the tap time, so a repeat is recorded once, and keeps going if the screen closes", async () => {
    let sent: RequestInit | undefined;
    await postSale(sale, (async (_url: unknown, init?: RequestInit) => { sent = init; return { ok: true, status: 200, redirected: false } as Response; }) as typeof fetch);
    expect(JSON.parse(sent!.body as string)).toEqual({ itemId: "I001", qty: 2, clientTs: 1000 });
    expect(sent!.keepalive).toBe(true);
  });
});

describe("one sender at a time, even where the browser has no locks", () => {
  it("two taps while the first sale is still going: each is sent once", async () => {
    const s = { data: [] as Pending[], read: () => s.data.map((p) => ({ ...p })), write: (q: Pending[]) => { s.data = q.map((p) => ({ ...p })); } } satisfies QueueStorage & { data: Pending[] };
    const sent: string[] = [];
    const send = async (p: Pending) => { sent.push(p.itemId); await new Promise((r) => setTimeout(r, 5)); };
    enqueue(s, { itemId: "a", qty: 1 });
    const first = flushQueue(s, send, { lock: browserLock });
    enqueue(s, { itemId: "b", qty: 1 });
    const second = flushQueue(s, send, { lock: browserLock });
    await Promise.all([first, second]);
    expect(sent).toEqual(["a", "b"]);
    expect(waiting(s)).toBe(0);
  });
});
