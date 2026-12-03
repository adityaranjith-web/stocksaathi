// The two shared demo accounts (one owner, one helper of the demo shop), for reviewers. SERVER ONLY.
// They sign in like any email + password account (lib/email-auth.ts). What stays special about them:
// - The two emails come from the server settings DEMO_OWNER_EMAIL and DEMO_HELPER_EMAIL.
// - NO password is in the code or in any setting. The passwords live only in Supabase Auth.
// - After sign-in they must belong to the demo shop with the right role (supabase/link_demo_accounts.sql), or they are
//   signed out again, so a reviewer can never end up creating a shop by accident.
// - Their password cannot be changed in the app, so one reviewer can never lock the others out.
// - The emails are never shown on any screen.
if (typeof window !== "undefined") throw new Error("The demo account settings are read on the server only.");

type Env = Record<string, string | undefined>;
export type DemoRole = "owner" | "helper";

const norm = (s: unknown) => (typeof s === "string" ? s.trim().toLowerCase() : "");
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** The two demo emails, or null when demo login is not switched on (both must be set, valid and different). */
export function demoAccounts(env: Env = process.env): { owner: string; helper: string } | null {
  const owner = norm(env.DEMO_OWNER_EMAIL);
  const helper = norm(env.DEMO_HELPER_EMAIL);
  if (!EMAIL.test(owner) || !EMAIL.test(helper) || owner === helper) return null;
  return { owner, helper };
}

/** Which demo account this email is, or null when it is neither. */
export function matchDemoAccount(email: unknown, env: Env = process.env): DemoRole | null {
  const a = demoAccounts(env);
  const e = norm(email);
  if (!a || !e) return null;
  return e === a.owner ? "owner" : e === a.helper ? "helper" : null;
}
