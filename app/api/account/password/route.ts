import { isLive } from "@/lib/data";
import { supabaseServer } from "@/lib/data/supabase";
import { handleSetPassword } from "@/lib/email-auth";

export const dynamic = "force-dynamic";

// Set (or change) the signed-in person's own password, for "Sign in with email" (lib/email-auth.ts).
// More > Your account, and the page the "Forgot password" email opens. It changes only that person's sign-in, never
// shop data. The two shared demo accounts are refused. Signed-out visitors are sent to /login by the middleware.
export async function POST(req: Request) {
  const body = await req.json().catch(() => null);
  const sb = isLive ? await supabaseServer() : null;
  const res = await handleSetPassword(body, {
    live: isLive,
    async currentEmail() {
      const { data } = await sb!.auth.getUser();
      return data.user?.email ?? null;
    },
    async updatePassword(password) {
      const { error } = await sb!.auth.updateUser({ password });
      if (!error) return { ok: true };
      if (error.code === "weak_password") return { problem: "weak" };
      if (error.code === "same_password") return { problem: "same" };
      if (error.code === "reauthentication_needed" || /reauthenticat/i.test(error.message)) return { problem: "reauth" };
      console.error(`set password: Supabase did not save it (status ${error.status ?? "none"}, code ${error.code ?? "none"})`);
      return { problem: "down" };
    },
  });
  return new Response(res.message, { status: res.status, headers: { "Cache-Control": "no-store" } });
}
