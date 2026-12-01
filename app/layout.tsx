import type { Metadata, Viewport } from "next";
import { Doto } from "next/font/google";
import "./globals.css";
import BottomNav from "@/components/BottomNav";
import GlassMode from "@/components/ui/GlassMode";
import MotionGuard from "@/components/MotionGuard";
import RoleSwitch from "@/components/RoleSwitch";
import SignOutConfirm from "@/components/SignOutConfirm";
import { Badge } from "@/components/ui/Badge";
import { isLive } from "@/lib/data";
import { getAccess, getMe } from "@/lib/auth";
import { redirectFor } from "@/lib/page-access";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { EARLY_EFFECTS_SCRIPT } from "@/lib/effects";

// Doto: open-source dot-matrix font (SIL Open Font License), loaded from Google Fonts at build time.
const doto = Doto({ subsets: ["latin"], variable: "--font-doto", display: "swap", axes: ["ROND"] });

export const metadata: Metadata = {
  title: "StockSaathi",
  description: "Daily reorder list for kirana stores",
};
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#e8edf5" },
    { media: "(prefers-color-scheme: dark)", color: "#0a0e16" },
  ],
};

export default async function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const me = await getMe();
  // A real redirect for the wrong person, before any loading screen is sent (lib/page-access.ts).
  const access = await getAccess();
  const path = (await headers()).get("x-pathname") ?? "";
  const away = redirectFor(path, access.state, me?.role);
  if (away) redirect(away);
  return (
    // suppressHydrationWarning: the early script may set data-glass or data-effects on <html> before React starts.
    <html lang="en" className={doto.variable} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: EARLY_EFFECTS_SCRIPT }} />
      </head>
      <body className="antialiased">
        <div className="mx-auto min-h-screen max-w-md pb-32">
          <header className="px-4 pb-1 pt-4">
            <div className="flex items-center justify-between">
              <span className="dot-label text-lg">StockSaathi</span>
              <div className="flex items-center gap-2">
                {!isLive && <Badge>Demo data</Badge>}
                {isLive && me?.role === "helper" && <Badge>Helper</Badge>}
                {isLive && me?.role === "helper" && <SignOutConfirm />}
                <GlassMode />
              </div>
            </div>
            {!isLive && me && <div className="mt-2"><RoleSwitch role={me.role} /></div>}
          </header>
          <main className="px-4 py-3">{children}</main>
        </div>
        <MotionGuard />
        <BottomNav role={me?.role ?? null} />
      </body>
    </html>
  );
}
