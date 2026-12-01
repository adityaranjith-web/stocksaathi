import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { redirectFor } from "./page-access";

const ROOT = path.resolve(import.meta.dirname, "..");
const pages = (d: string): string[] => readdirSync(d).flatMap((n) => { const p = path.join(d, n); return statSync(p).isDirectory() ? pages(p) : n === "page.tsx" ? [p] : []; });
const address = (file: string) => "/" + path.relative(path.join(ROOT, "app"), path.dirname(file)).split(path.sep).join("/").replace("[id]", "I001");

describe("who is sent away before a screen starts to show (BR7)", () => {
  it("every page that is for the owner only sends a helper to Sell, and no other page does", () => {
    for (const file of pages(path.join(ROOT, "app"))) {
      const ownerOnly = /await require(Owner|Team)\(\)/.test(readFileSync(file, "utf8"));
      expect(redirectFor(address(file), "ok", "helper"), address(file)).toBe(ownerOnly ? "/sell" : null);
    }
  });
  it("the owner is never sent away", () => {
    for (const p of ["/", "/sell", "/reorder", "/setup/items", "/item/I001"]) expect(redirectFor(p, "ok", "owner")).toBeNull();
  });
  it("a person with no shop goes to Create your shop, but can still read the privacy page", () => {
    for (const p of ["/", "/sell", "/reorder"]) expect(redirectFor(p, "no-shop")).toBe("/onboarding");
    for (const p of ["/onboarding", "/privacy", "/terms", "/login"]) expect(redirectFor(p, "no-shop")).toBeNull();
  });
  it("the root layout asks this before any screen is sent", () => {
    expect(readFileSync(path.join(ROOT, "app/layout.tsx"), "utf8")).toContain("redirectFor(");
  });
});
