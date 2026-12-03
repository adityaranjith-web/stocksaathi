// The rules for a password, shared by the screens and the server. Pure code, tests in email-auth.test.ts.

export const MIN_PASSWORD = 8;
/** Supabase keeps only the first 72 characters of a password, so longer ones are refused instead of cut short. */
export const MAX_PASSWORD = 72;

/** A short message when the new password cannot be used, or null when it is fine. */
export function checkNewPassword(password: unknown, confirm: unknown): string | null {
  if (typeof password !== "string" || password.length === 0) return "Type a password.";
  if (password.length < MIN_PASSWORD) return `Use at least ${MIN_PASSWORD} characters.`;
  if (password.length > MAX_PASSWORD) return `Use ${MAX_PASSWORD} characters or fewer.`;
  if (password.trim().length === 0) return "A password cannot be only spaces.";
  if (password !== confirm) return "The two passwords are not the same.";
  return null;
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const cleanEmail = (s: unknown) => (typeof s === "string" ? s.trim().toLowerCase() : "");
export const isEmail = (s: unknown) => EMAIL.test(cleanEmail(s));

/**
 * Where the sign-in link may send a person after it signs them in. Only pages we name here, so the link can never be
 * used to send someone to another site.
 */
export function safeNext(next: string | null | undefined): string {
  return next === "/reset-password" ? next : "/";
}
