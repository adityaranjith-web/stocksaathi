import { isLive } from "@/lib/data";
import { supabaseServer } from "@/lib/data/supabase";
import { handleForgot } from "@/lib/email-auth";

export const dynamic = "force-dynamic";

// "Forgot password": Supabase emails a link that signs the person in and opens /reset-password (lib/email-auth.ts).
// Open to signed-out visitors. The answer is the same whether or not the email has an account.
export async function POST(req: Request) {
  const body = await req.json().catch(() => null);
  const res = await handleForgot(body, {
    live: isLive,
    origin: new URL(req.url).origin,
    async sendReset(email, redirectTo) {
      const { error } = await (await supabaseServer()).auth.resetPasswordForEmail(email, { redirectTo });
      if (!error) return { ok: true };
      if (error.status === 429) return { problem: "busy" };
      console.error(`forgot password: Supabase did not send the email (status ${error.status ?? "none"})`);
      return { problem: "down" };
    },
  });
  return new Response(res.message, { status: res.status, headers: { "Cache-Control": "no-store" } });
}
