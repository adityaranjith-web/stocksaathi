import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { EARLY_EFFECTS_SCRIPT, effectsFor } from "./effects";

const src = (p: string) => readFileSync(path.resolve(import.meta.dirname, "..", p), "utf8");

describe("Lite effects are switched on by themselves on weaker phones", () => {
  it("a mid or good phone keeps the full look", () => {
    expect(effectsFor(null, { deviceMemory: 8, cores: 8, fps: 60 })).toEqual({ solid: false, lite: false });
    expect(effectsFor(null, {})).toEqual({ solid: false, lite: false }); // iPhones do not say how much memory they have
  });
  it("4 GB of memory or less, or slow drawing, gives Lite effects", () => {
    expect(effectsFor(null, { deviceMemory: 4, cores: 8 })).toEqual({ solid: false, lite: true });
    expect(effectsFor(null, { deviceMemory: 8, cores: 8, fps: 40 })).toEqual({ solid: false, lite: true });
  });
  it("a very weak phone also gets solid panels, as before", () => {
    for (const phone of [{ deviceMemory: 2 }, { cores: 4 }, { saveData: true }, { fps: 20 }]) expect(effectsFor(null, phone)).toEqual({ solid: true, lite: true });
  });
  it("the owner's own choice of glass panels always wins", () => {
    expect(effectsFor("glass", { deviceMemory: 2, fps: 10 })).toEqual({ solid: false, lite: false });
    expect(effectsFor("solid", { deviceMemory: 8 })).toEqual({ solid: true, lite: false });
  });
  it("the early script sets Lite effects before the first paint", () => {
    const run = (memory: number | undefined, choice: string | null) => {
      const dataset: Record<string, string> = {};
      new Function("document", "navigator", "localStorage", "sessionStorage", EARLY_EFFECTS_SCRIPT)(
        { documentElement: { dataset } }, { deviceMemory: memory }, { getItem: () => choice }, { getItem: () => null },
      );
      return dataset;
    };
    expect(run(4, null)).toEqual({ effects: "lite" });
    expect(run(8, null)).toEqual({});
    expect(run(2, "glass")).toEqual({});
    expect(run(8, "solid")).toEqual({ glass: "solid" });
    expect(src("app/layout.tsx")).toContain("EARLY_EFFECTS_SCRIPT");
  });
  it("the stylesheet turns blur and animations off in Lite effects and when the phone asks for less motion", () => {
    const css = src("app/globals.css");
    expect(css).toMatch(/:root\[data-effects="lite"\] \.glass-blur \{[^}]*backdrop-filter: none/);
    expect(css).toMatch(/:root\[data-effects="lite"\] \.rise[^{]*\{[^}]*animation: none/);
    expect(css).toContain("prefers-reduced-motion: reduce");
  });
});
