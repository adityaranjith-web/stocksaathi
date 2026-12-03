import { describe, expect, it } from "vitest";
import {
  aiDifferences, DONT_ORDER, dontReason, orderHeadline, perDayNumber, reorderReason, rs, sellsPerDay, summary, sureness, surenessWhy, usualOrderQty,
} from "./plain-reorder";

describe("plain words for one row", () => {
  it("leads with the decision", () => {
    expect(orderHeadline(30)).toBe("Order 30 packs");
    expect(orderHeadline(1)).toBe("Order 1 pack");
    expect(DONT_ORDER).toBe("Don't order");
  });
  it("gives one line of business reason to order", () => {
    expect(reorderReason({ stock: 0, perDay: 2.04, leadTimeDays: 2 })).toBe("You have 0 left and sell about 2 a day; the next delivery takes 2 days.");
    expect(reorderReason({ stock: 5, perDay: 0.4, leadTimeDays: 1 })).toBe("You have 5 left and sell less than 1 a day; the next delivery takes 1 day.");
    expect(reorderReason({ stock: 5, perDay: 12.6, leadTimeDays: 3, onOrder: 20 })).toBe("You have 5 left and sell about 13 a day; the next delivery takes 3 days. 20 already on order.");
  });
  it("gives one line of business reason not to order, with the money it would lock up", () => {
    expect(dontReason({ stock: 90, perDay: 2, soldLast14: 28, lockedUp: 1200 })).toBe("You have 45 days of stock; ordering more locks up Rs 1,200.");
    expect(dontReason({ stock: 8, perDay: 0, soldLast14: 0, lockedUp: 640 })).toBe("No sale in the last 14 days; ordering more locks up Rs 640.");
    expect(dontReason({ stock: 8, perDay: 0, soldLast14: 3, lockedUp: 80 })).toBe("You have 8 left and it hardly sells; ordering more locks up Rs 80.");
  });
  it("a usual order covers lead time + order cover, at least the safety stock, at least 1", () => {
    const it2 = { leadTimeDays: 2, orderCoverDays: 7, minSafetyStock: 4 };
    expect(usualOrderQty(it2, 2)).toBe(18);
    expect(usualOrderQty(it2, 0.1)).toBe(4);
    expect(usualOrderQty({ ...it2, minSafetyStock: 0 }, 0)).toBe(1);
  });
  it("says numbers simply", () => {
    expect(rs(1200)).toBe("Rs 1,200");
    expect(rs(120000)).toBe("Rs 1,20,000");
    expect(rs(99.6)).toBe("Rs 100");
    expect(perDayNumber(1.54)).toBe("1.5");
    expect(perDayNumber(2.04)).toBe("2");
    expect(perDayNumber(15.7)).toBe("16");
    expect(sellsPerDay(0.02)).toBe("almost nothing");
  });
});

describe("how sure we are, in plain words", () => {
  it("High, Medium, Low become Sure, Fairly sure, Check before ordering", () => {
    expect(sureness("High")).toBe("Sure");
    expect(sureness("Medium")).toBe("Fairly sure");
    expect(sureness("Low")).toBe("Check before ordering");
  });
  it("has a one-line why for each, and names new and slow items", () => {
    expect(surenessWhy({ confidence: "High", notes: [] })).toMatch(/almost the same/);
    expect(surenessWhy({ confidence: "Medium", notes: [] })).toMatch(/differ a little/);
    expect(surenessWhy({ confidence: "Low", notes: ["New item: under 14 days of sales, so only the steady average is used"] })).toMatch(/^New item/);
    expect(surenessWhy({ confidence: "Low", notes: ["Slow seller: under 1 sale a day, so only the steady average is used"] })).toMatch(/less than 1 a day/);
    expect(surenessWhy({ confidence: "Low", notes: [] })).toMatch(/up and down/);
  });
  it("no jargon in what the owner reads", () => {
    const all = [surenessWhy({ confidence: "High", notes: [] }), surenessWhy({ confidence: "Medium", notes: [] }), surenessWhy({ confidence: "Low", notes: [] })].join(" ");
    expect(all).not.toMatch(/model|confidence|forecast|spread|blend/i);
  });
});

describe("the summary card", () => {
  it('"Order 6 items today, about Rs X. Skip 3 slow items, saving Rs Y."', () => {
    const s = summary(
      [{ qty: 10, price: 45 }, { qty: 2, price: 100 }, { qty: 1, price: 30 }, { qty: 4, price: 25 }, { qty: 3, price: 20 }, { qty: 6, price: 10 }],
      [{ lockedUp: 500 }, { lockedUp: 640 }, { lockedUp: 60 }],
    );
    expect(s.orderLine).toBe("Order 6 items today, about Rs 900.");
    expect(s.skipLine).toBe("Skip 3 slow items, saving Rs 1,200.");
  });
  it("handles one item, nothing to order and nothing to skip", () => {
    expect(summary([{ qty: 1, price: 27 }], [{ lockedUp: 10 }]).orderLine).toBe("Order 1 item today, about Rs 27.");
    expect(summary([{ qty: 1, price: 27 }], [{ lockedUp: 10 }]).skipLine).toBe("Skip 1 slow item, saving Rs 10.");
    expect(summary([], []).orderLine).toBe("Nothing to order today.");
    expect(summary([], []).skipLine).toBeNull();
  });
});

describe("AI check", () => {
  const rows = [
    { itemId: "S", name: "Sugar", ai: 7, ours: 5 }, // +40%: shown
    { itemId: "M", name: "Toned Milk", ai: 38, ours: 40 }, // -5%: same, not shown
    { itemId: "P", name: "Paneer", ai: 0.5, ours: 1 }, // -50%, 0.5 a day: shown
    { itemId: "C", name: "Coconut Oil", ai: 0.3, ours: 0.1 }, // tiny amounts: not shown
  ];
  it("shows only real differences, biggest first, in plain words", () => {
    const d = aiDifferences(rows);
    expect(d.map((x) => x.itemId)).toEqual(["P", "S"]);
    expect(d[1].text).toBe("AI expects more demand for Sugar this week: about 7 a day. We use about 5 a day.");
    expect(d[0].text).toBe("AI expects less demand for Paneer this week: about 0.5 a day. We use about 1 a day.");
  });
  it("says almost none for a very small number", () => {
    expect(aiDifferences([{ itemId: "C", name: "Coconut Oil", ai: 0, ours: 0.6 }])[0].text).toBe("AI expects less demand for Coconut Oil this week: almost none. We use about 0.6 a day.");
  });
  it("nothing shown when the AI agrees", () => {
    expect(aiDifferences([{ itemId: "M", name: "Toned Milk", ai: 38, ours: 40 }])).toEqual([]);
  });
});
