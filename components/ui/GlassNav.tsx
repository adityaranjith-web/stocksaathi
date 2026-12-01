"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import DotIcon, { type DotIconName } from "./DotIcon";

// match: other paths that should light up this tab (for example the screens inside "More").
export type NavTab = { href: string; label: string; icon: DotIconName; match?: string[] };

// Floating glass bar at the bottom of the screen. A dark pill slides under the current tab.
// The pill moves the moment a tab is tapped, before the next screen has arrived.
// This is the only always-on blur layer in the app. With one tab or none (a helper) the bar is hidden.
export default function GlassNav({ tabs }: { tabs: NavTab[] }) {
  const path = usePathname();
  const [tapped, setTapped] = useState<number | null>(null);
  useEffect(() => setTapped(null), [path]); // the screen has changed: follow the address again
  if (path.startsWith("/login") || tabs.length < 2) return null;
  const isActive = (t: NavTab) => (t.href === "/" ? path === "/" : [t.href, ...(t.match ?? [])].some((p) => path.startsWith(p)));
  const found = tapped ?? tabs.findIndex(isActive);
  const index = found < 0 ? 0 : found;
  return (
    <div className="nav-wrap">
      <nav aria-label="Main" className="glass glass-blur nav-bar">
        <div className="nav-track" style={{ "--n": tabs.length, "--i": index } as React.CSSProperties}>
          {found >= 0 && <span className="nav-pill" aria-hidden="true" />}
          {tabs.map((t, i) => (
            <Link key={t.href} href={t.href} className="navlink" aria-current={i === found ? "page" : undefined}
              onClick={(e) => { if (!(e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) && t.href !== path) setTapped(i); }}>
              <DotIcon name={t.icon} size={22} />
              <span>{t.label}</span>
            </Link>
          ))}
        </div>
      </nav>
    </div>
  );
}
