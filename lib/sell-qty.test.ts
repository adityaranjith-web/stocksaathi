// The limits on the Sell screen: a sale is a whole number from 1 to 999, never 0, never negative.
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { canGoDown, canGoUp, clampQty, MAX_QTY, parseQty, QUICK_QTYS, savedMessage, stepDown, stepUp, UNDO_MS } from "./sell-qty";

describe("the Custom box", () => {
  it("takes whole numbers from 1 to 999", () => {
    expect(parseQty("1")).toEqual({ ok: true, qty: 1 });
    expect(parseQty(" 12 ")).toEqual({ ok: true, qty: 12 });
    expect(parseQty("999")).toEqual({ ok: true, qty: 999 });
    expect(parseQty("007")).toEqual({ ok: true, qty: 7 });
  });
  it("blocks 0 and negative numbers", () => {
    expect(parseQty("0")).toEqual({ ok: false, message: "Must be 1 or more." });
    expect(parseQty("00")).toEqual({ ok: false, message: "Must be 1 or more." });
    expect(parseQty("-1")).toEqual({ ok: false, message: "Must be 1 or more." });
    expect(parseQty("-5")).toEqual({ ok: false, message: "Must be 1 or more." });
  });
  it("blocks decimals", () => {
    expect(parseQty("1.5")).toEqual({ ok: false, message: "Whole numbers only." });
    expect(parseQty("2,5")).toEqual({ ok: false, message: "Whole numbers only." });
    expect(parseQty(".5")).toEqual({ ok: false, message: "Whole numbers only." });
  });
  it("blocks letters and other signs", () => {
    for (const t of ["abc", "5kg", "1e3", "+3", "five", "3 4"]) expect(parseQty(t)).toEqual({ ok: false, message: "Numbers only." });
  });
  it("blocks an empty box and more than 999", () => {
    expect(parseQty("")).toEqual({ ok: false, message: "Type a number." });
    expect(parseQty("1000")).toEqual({ ok: false, message: "999 at most." });
  });
  it("every message is short and plain", () => {
    for (const t of ["", "0", "-1", "1.5", "abc", "1000"]) {
      const r = parseQty(t);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.message.split(" ").length).toBeLessThanOrEqual(5);
    }
  });
});

describe("minus and plus", () => {
  it("minus is hidden at 1 and the quantity never goes below 1", () => {
    expect(canGoDown(1)).toBe(false);
    expect(canGoDown(0)).toBe(false);
    expect(canGoDown(2)).toBe(true);
    expect(stepDown(1)).toBe(1);
    expect(stepDown(2)).toBe(1);
    let q = 3;
    for (let i = 0; i < 10; i++) q = stepDown(q);
    expect(q).toBe(1);
  });
  it("plus stops at 999", () => {
    expect(stepUp(1)).toBe(2);
    expect(stepUp(MAX_QTY)).toBe(MAX_QTY);
    expect(canGoUp(MAX_QTY)).toBe(false);
  });
  it("any odd number is pulled back inside 1 to 999 as a whole number", () => {
    expect(clampQty(0)).toBe(1);
    expect(clampQty(-7)).toBe(1);
    expect(clampQty(2.9)).toBe(2);
    expect(clampQty(5000)).toBe(999);
    expect(clampQty(NaN)).toBe(1);
  });
});

describe("chips and the Saved message", () => {
  it("the quick chips are 1, 2, 5 and 10, all inside the limits", () => {
    expect([...QUICK_QTYS]).toEqual([1, 2, 5, 10]);
    for (const q of QUICK_QTYS) expect(clampQty(q)).toBe(q);
  });
  it('says "Saved: 5 x Toned Milk" and Undo stays for 5 seconds', () => {
    expect(savedMessage(5, "Toned Milk")).toBe("Saved: 5 x Toned Milk");
    expect(UNDO_MS).toBe(5000);
  });
  it("the server refuses the same limits (0, negative, decimals, over 999)", () => {
    const route = readFileSync(path.resolve(import.meta.dirname, "../app/api/sales/route.ts"), "utf8");
    expect(route).toContain("Number.isInteger(qty) || qty < 1 || qty > 999");
  });
});

describe("the Sell screen uses these rules", () => {
  const src = readFileSync(path.resolve(import.meta.dirname, "../components/SellGrid.tsx"), "utf8");
  it("checks the Custom box with parseQty, hides minus with canGoDown and sends after the Undo window", () => {
    expect(src).toContain("parseQty(");
    expect(src).toContain("canGoDown(");
    expect(src).toContain("holdSale(");
    expect(src).toContain("cancelSale(");
    expect(src).toContain("QUICK_QTYS");
  });
});
