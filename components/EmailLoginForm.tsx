"use client";
import { useState } from "react";
import Button from "@/components/ui/Button";
import Field, { FormMessage } from "@/components/ui/Field";
import { sendJson } from "@/lib/api-client";

// "Sign in with email": for anyone who has set a password (More > Your account), and "Forgot password".
// The password goes straight to Supabase through /api/login. No email is ever shown here.
export default function EmailLoginForm() {
  const [mode, setMode] = useState<"signin" | "forgot">("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function signIn(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setError(null); setOk(null);
    const r = await sendJson("POST", "/api/login", { email, password });
    if (!r.ok) { setBusy(false); setError(r.error); return; }
    window.location.assign("/"); // a full reload, so the whole app sees the new sign-in
  }

  async function forgot(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setError(null); setOk(null);
    const res = await fetch("/api/login/forgot", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email }) });
    const text = await res.text();
    setBusy(false);
    if (res.ok) setOk(text); else setError(text || "Something went wrong. Please try again.");
  }

  const emailField = (
    <Field label="Email">
      <input className="field w-full" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoComplete="username" inputMode="email" autoCapitalize="none" spellCheck={false} />
    </Field>
  );

  if (mode === "forgot") {
    return (
      <form onSubmit={forgot} className="space-y-3 text-left">
        <p className="text-center text-sm font-semibold">Forgot your password?</p>
        <p className="text-center text-sm text-ink-2">Type your email. We will send you a link to set a new password.</p>
        {emailField}
        <FormMessage error={error} ok={ok} />
        <Button full icon="next" disabled={busy || !email.trim()}>{busy ? "Sending…" : "Send the link"}</Button>
        <button type="button" onClick={() => { setMode("signin"); setError(null); setOk(null); }} className="block min-h-[44px] w-full text-center text-sm font-semibold underline">Back to sign in</button>
      </form>
    );
  }

  return (
    <form onSubmit={signIn} className="space-y-3 text-left">
      <p className="text-center text-sm font-semibold">Sign in with email</p>
      {emailField}
      <Field label="Password">
        <input className="field w-full" type="password" value={password} onChange={(e) => setPassword(e.target.value)} required maxLength={200} autoComplete="current-password" />
      </Field>
      <FormMessage error={error} />
      <Button full variant="ghost" icon="next" disabled={busy || !email.trim() || !password}>{busy ? "Signing in…" : "Sign in"}</Button>
      <button type="button" onClick={() => { setMode("forgot"); setError(null); }} className="block min-h-[44px] w-full text-center text-sm font-semibold underline">Forgot password?</button>
    </form>
  );
}
