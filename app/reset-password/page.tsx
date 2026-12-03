import { requireUser } from "@/lib/auth";
import SetPasswordForm from "@/components/SetPasswordForm";

export const dynamic = "force-dynamic";

// The "Forgot password" email opens this page (through /auth/callback, which has signed the person in).
// Anyone signed in may set their own password here; it changes only their own sign-in.
export default async function ResetPasswordPage() {
  const me = await requireUser();
  return (
    <div className="space-y-4 pt-4">
      <div className="rise px-1">
        <h1 className="text-2xl font-bold">Set a new password</h1>
        <p className="text-sm text-ink-2">Signed in as {me.name}.</p>
      </div>
      <SetPasswordForm heading="New password" intro="Choose a new password for signing in with your email." doneHref={me.role === "owner" ? "/" : "/sell"} />
    </div>
  );
}
