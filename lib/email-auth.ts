// Email + password sign-in, setting a password, and "Forgot password". SERVER ONLY. Tests in email-auth.test.ts.
//
// - Anyone with a password in Supabase Auth can sign in with their email: a Google user who set one in
//   More > Your account, and the two demo accounts (they are ordinary email users now).
// - NO password is ever stored or logged here. Supabase checks and keeps them.
// - The two demo accounts (DEMO_OWNER_EMAIL / DEMO_HELPER_EMAIL) keep their safety check: after sign-in they must belong
//   to the demo shop with the right role, or they are signed out again. Their password cannot be changed in the app, so
//   one reviewer can never lock the others out.
// - Wrong email and wrong password get the same answer, so nobody can use the form to find out who has an account.
import { matchDemoAccount } from "@/lib/demo-login";
import { checkNewPassword, cleanEmail, isEmail } from "@/lib/password-rules";

if (typeof window !== "undefined") throw new Error("Email sign-in runs on the server only.");

type Env = Record<string, string | undefined>;
export type Answer = { status: number; message?: string };

export const WRONG = "The email or password is not right.";
const DEMO_MODE = "In demo mode no sign-in is needed.";

// ---------- sign in ----------
export interface EmailLoginDeps {
  env?: Env;
  live: boolean;
  signIn(email: string, password: string): Promise<{ userId: string } | { problem: "wrong" | "busy" | "down" }>;
  readRow(userId: string): Promise<{ role: string; shopId: string | null } | null>;
  signOut(): Promise<void>;
}

export async function handleEmailLogin(body: unknown, deps: EmailLoginDeps): Promise<Answer> {
  if (!deps.live) return { status: 400, message: DEMO_MODE };
  const b = (body ?? {}) as { email?: unknown; password?: unknown };
  const email = cleanEmail(b.email);
  const password = typeof b.password === "string" ? b.password : "";
  if (!email || !password) return { status: 400, message: "Type your email and password." };
  if (!isEmail(email) || password.length > 200) return { status: 401, message: WRONG };

  const out = await deps.signIn(email, password);
  if ("problem" in out) {
    return out.problem === "busy" ? { status: 429, message: "Too many tries. Please wait a minute and try again." }
      : out.problem === "down" ? { status: 503, message: "Sign-in is not working right now. Please try again." }
      : { status: 401, message: WRONG };
  }

  // The demo accounts must belong to the demo shop with the right role (supabase/link_demo_accounts.sql), so a reviewer
  // never ends up creating a shop by accident. Every other account goes on like a Google sign-in (Home, or Create your shop).
  const demoRole = matchDemoAccount(email, deps.env ?? process.env);
  if (demoRole) {
    const row = await deps.readRow(out.userId);
    if (!row || !row.shopId || row.role !== demoRole) {
      await deps.signOut();
      return { status: 409, message: "This account is not set up yet. The project owner must run supabase/link_demo_accounts.sql." };
    }
  }
  return { status: 200 };
}

// ---------- set a password (signed in) ----------
export interface SetPasswordDeps {
  env?: Env;
  live: boolean;
  /** The signed-in person's email, or null when nobody is signed in. */
  currentEmail(): Promise<string | null>;
  updatePassword(password: string): Promise<{ ok: true } | { problem: "weak" | "same" | "reauth" | "down" }>;
}

export async function handleSetPassword(body: unknown, deps: SetPasswordDeps): Promise<Answer> {
  if (!deps.live) return { status: 400, message: "In demo mode there is no sign-in, so there is no password to set." };
  const email = await deps.currentEmail();
  if (!email) return { status: 401, message: "Please sign in again." };
  if (matchDemoAccount(email, deps.env ?? process.env)) return { status: 403, message: "The password of a shared demo account cannot be changed here." };
  const b = (body ?? {}) as { password?: unknown; confirm?: unknown };
  const problem = checkNewPassword(b.password, b.confirm);
  if (problem) return { status: 400, message: problem };
  const out = await deps.updatePassword(b.password as string);
  if ("problem" in out) {
    return out.problem === "weak" ? { status: 400, message: "This password is too easy to guess. Try a longer one." }
      : out.problem === "same" ? { status: 400, message: "This is already your password." }
      : out.problem === "reauth" ? { status: 400, message: "For safety, sign out, sign in again, then set the password." }
      : { status: 503, message: "The password was not saved. Please try again." };
  }
  return { status: 200, message: "Password saved. You can now also sign in with your email and this password." };
}

// ---------- forgot password ----------
export interface ForgotDeps {
  live: boolean;
  /** Where the link in the email should open (the app's own address). */
  origin: string;
  sendReset(email: string, redirectTo: string): Promise<{ ok: true } | { problem: "busy" | "down" }>;
}
export const SENT = "If this email has an account, we have sent it a link to set a new password. Please check your inbox.";

export async function handleForgot(body: unknown, deps: ForgotDeps): Promise<Answer> {
  if (!deps.live) return { status: 400, message: DEMO_MODE };
  const email = cleanEmail((body as { email?: unknown } | null)?.email);
  if (!isEmail(email)) return { status: 400, message: "Type a valid email." };
  const out = await deps.sendReset(email, `${deps.origin}/auth/callback?next=/reset-password`);
  if ("problem" in out && out.problem === "busy") return { status: 429, message: "Too many tries. Please wait a minute and try again." };
  if ("problem" in out) return { status: 503, message: "The email could not be sent just now. Please try again." };
  // The same answer whether or not the email has an account.
  return { status: 200, message: SENT };
}
