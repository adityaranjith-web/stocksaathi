// Which look this phone gets. Two separate switches on <html>:
//   data-glass="solid"    solid panels (the owner's button, or a very weak phone)
//   data-effects="lite"   "Lite effects": no blur and no animations, same colours and layout
// The owner's own choice of glass panels always wins.
export type PanelChoice = "solid" | "glass" | null;
export interface Phone { deviceMemory?: number; cores?: number; saveData?: boolean; fps?: number }

export const PANEL_KEY = "stocksaathi.panels"; // localStorage: the owner's own choice
export const LITE_KEY = "stocksaathi.lite"; // sessionStorage: this phone was seen to draw slowly

export function effectsFor(choice: PanelChoice, phone: Phone): { solid: boolean; lite: boolean } {
  if (choice === "glass") return { solid: false, lite: false };
  const memory = phone.deviceMemory ?? 8;
  const veryWeak = memory <= 2 || (phone.cores ?? 8) <= 4 || phone.saveData === true || (phone.fps ?? 60) < 30;
  const solid = choice === "solid" || veryWeak;
  const lite = veryWeak || memory <= 4 || (phone.fps ?? 60) < 45;
  return { solid, lite };
}

/** Runs in <head> before the first paint, so a weak phone never draws the heavy effects even once. */
export const EARLY_EFFECTS_SCRIPT = `try{var d=document.documentElement,c=localStorage.getItem("${PANEL_KEY}");if(c==="solid")d.dataset.glass="solid";if(c!=="glass"&&((navigator.deviceMemory||8)<=4||sessionStorage.getItem("${LITE_KEY}")==="1"))d.dataset.effects="lite"}catch(e){}`;
