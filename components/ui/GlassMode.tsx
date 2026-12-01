"use client";
import { useEffect, useState } from "react";
import DotIcon from "./DotIcon";
import { LITE_KEY, PANEL_KEY, effectsFor, type PanelChoice, type Phone } from "@/lib/effects";

type Nav = Navigator & { deviceMemory?: number; connection?: { saveData?: boolean } };

function apply({ solid, lite }: { solid: boolean; lite: boolean }) {
  const d = document.documentElement.dataset;
  if (solid) d.glass = "solid"; else delete d.glass;
  if (lite) d.effects = "lite"; else delete d.effects;
}
function readChoice(): PanelChoice {
  try { const v = localStorage.getItem(PANEL_KEY); return v === "solid" || v === "glass" ? v : null; } catch { return null; }
}

// Chooses the look (see lib/effects.ts).
// 1. The phone's "reduce transparency" and "reduce motion" settings are handled in CSS.
// 2. The owner's own choice (the button below) always wins.
// 3. Otherwise the app goes lighter on weak phones: low memory, few cores, data saver, or slow drawing.
export default function GlassMode() {
  const [solid, setSolid] = useState(false);

  useEffect(() => {
    const choice = readChoice();
    const nav = navigator as Nav;
    const phone: Phone = { deviceMemory: nav.deviceMemory, cores: nav.hardwareConcurrency, saveData: nav.connection?.saveData };
    let slowBefore = false;
    try { slowBefore = sessionStorage.getItem(LITE_KEY) === "1"; } catch { /* storage blocked */ }
    const show = (e: { solid: boolean; lite: boolean }) => {
      setSolid(e.solid);
      apply({ solid: e.solid, lite: e.lite || (slowBefore && choice !== "glass") });
    };
    const first = effectsFor(choice, phone);
    show(first);
    if (choice === "glass" || first.lite || slowBefore) return;
    // Frame check: count the frames drawn in one second, once the first screen has settled.
    let raf = 0; let frames = 0; let start = 0;
    const tick = (t: number) => {
      if (!start) start = t;
      frames++;
      if (t - start < 1000) { raf = requestAnimationFrame(tick); return; }
      const e = effectsFor(choice, { ...phone, fps: (frames * 1000) / (t - start) });
      if (!e.lite) return;
      try { sessionStorage.setItem(LITE_KEY, "1"); } catch { /* storage blocked */ }
      show(e);
    };
    const timer = setTimeout(() => { if (document.visibilityState === "visible") raf = requestAnimationFrame(tick); }, 800);
    return () => { clearTimeout(timer); cancelAnimationFrame(raf); };
  }, []);

  function toggle() {
    const next = !solid;
    setSolid(next);
    apply({ solid: next, lite: false });
    try { localStorage.setItem(PANEL_KEY, next ? "solid" : "glass"); } catch { /* storage blocked */ }
  }

  return (
    <button type="button" className="icon-btn" onClick={toggle} aria-pressed={solid} aria-label="Solid panels" title={solid ? "Solid panels are on" : "Glass panels are on"}>
      <DotIcon name="layers" size={22} />
    </button>
  );
}
