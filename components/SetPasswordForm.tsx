"use client";
import { useState } from "react";
import Button from "@/components/ui/Button";
import Field, { FormMessage } from "@/components/ui/Field";
import { DotLabel } from "@/components/ui/DotText";
import Glass from "@/components/ui/Glass";
import { checkNewPassword, MIN_PASSWORD } from "@/lib/password-rules";

// Set a password for "Sign in with email" (More > Your account), or a new one after "Forgot password".
// The same rules are checked again on the server (/api/account/password), and Supabase keeps the password.
export default function SetPasswordForm({ heading, intro, doneHref }: { heading: string; intro: string; doneHref?: string }) {
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setError(null); setOk(null);
    const problem = checkNewPassword(password, confirm);
    if (problem) { setError(problem); return; }
    setBusy(true);
    const res = await fetch("/api/account/password", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ password, confirm }) });
    const text = await res.text();
    setBusy(false);
    if (!res.ok) { setError(text || "The password was not saved. Please try again."); return; }
    setOk(text); setPassword(""); setConfirm("");
  }

  return (
    <Glass as="form" blur={false} onSubmit={save} className="space-y-3 p-4">
      <h2><DotLabel>{heading}</DotLabel></h2>
      <p className="text-sm text-ink-2">{intro}</p>
      <Field label="New password" hint={`At least ${MIN_PASSWORD} characters.`}>
        <input className="field w-full" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" maxLength={200} />
      </Field>
      <Field label="Type it again">
        <input className="field w-full" type="password" value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="new-password" maxLength={200} />
      </Field>
      <FormMessage error={error} ok={ok} />
      <Button full icon="check" disabled={busy || !password || !confirm}>{busy ? "Saving…" : "Save password"}</Button>
      {ok && doneHref && <Button full variant="ghost" href={doneHref} icon="next">Open the app</Button>}
    </Glass>
  );
}
