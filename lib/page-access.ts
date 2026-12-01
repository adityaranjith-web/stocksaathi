// Where to send someone before a screen starts to show.
// Each page still checks for itself (requireOwner, requireUser). This is asked once more in the root layout because the
// loading screens (loading.tsx) are sent first: a redirect made inside a page would then arrive late, as "200, now go
// elsewhere". The layout sits above them, so the browser gets a real redirect and never sees the owner's loading screen.

/** Screens only the owner may open, with everything under them. "/" is Home itself. */
export const OWNER_PATHS = ["/", "/reorder", "/deliveries", "/more", "/stock", "/scorecard", "/setup", "/ai", "/item"];
/** Screens for anyone in a shop (owner or helper). */
export const SHOP_PATHS = ["/sell"];

const under = (path: string, list: string[]) => list.some((p) => path === p || (p !== "/" && path.startsWith(`${p}/`)));

export function redirectFor(path: string, state: "ok" | "signed-out" | "no-shop" | "error", role?: "owner" | "helper"): string | null {
  const owner = under(path, OWNER_PATHS);
  if (state === "ok") return role === "helper" && owner ? "/sell" : null;
  if (state === "no-shop") return owner || under(path, SHOP_PATHS) ? "/onboarding" : null;
  return null; // signed out is handled by the middleware; a set-up fault is shown by the error screen
}
