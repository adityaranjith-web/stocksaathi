// Email sign-in, setting a password and "Forgot password", against a pretend Supabase Auth that keeps passwords like the
// real one (a Google user has none until they set one). The routes pass the real Supabase calls to these same handlers.
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { handleEmailLogin, handleForgot, handleSetPassword, SENT, WRONG, type EmailLoginDeps } from "./email-auth";
import { checkNewPassword, MAX_PASSWORD, MIN_PASSWORD, safeNext } from "./password-rules";
import { isOpenPath } from "./open-paths";

const ENV = { DEMO_OWNER_EMAIL: "owner.demo@example.com", DEMO_HELPER_EMAIL: "helper.demo@example.com" };
const DEMO_PW = "test-only-demo-password";

/** A tiny Supabase Auth: users by email, a password only when one was set, and who is signed in on this phone. */
function fakeAuth() {
  const users = new Map<string, { id: string; password: string | null; provider: "google" | "email"; role: string; shopId: string }>([
    ["ravi@gmail.com", { id: "U-RAVI", password: null, provider: "google", role: "owner", shopId: "SHOP-1" }],
    [ENV.DEMO_OWNER_EMAIL, { id: "U-DO", password: DEMO_PW, provider: "email", role: "owner", shopId: "DEMO" }],
    [ENV.DEMO_HELPER_EMAIL, { id: "U-DH", password: DEMO_PW, provider: "email", role: "helper", shopId: "DEMO" }],
  ]);
  let signedIn: string | null = null;
  const login: EmailLoginDeps = {
    env: ENV, live: true,
    async signIn(email, password) {
      const u = users.get(email);
      if (!u || u.password === null || u.password !== password) return { problem: "wrong" };
      signedIn = email;
      return { userId: u.id };
    },
    async readRow(userId) {
      const u = [...users.values()].find((x) => x.id === userId);
      return u ? { role: u.role, shopId: u.shopId } : null;
    },
    signOut: vi.fn(async () => { signedIn = null; }),
  };
  const setPw = {
    env: ENV, live: true,
    currentEmail: async () => signedIn,
    async updatePassword(password: string) {
      const u = users.get(signedIn!)!;
      if (u.password === password) return { problem: "same" as const };
      u.password = password;
      return { ok: true as const };
    },
  };
  return { users, login, setPw, signInWithGoogle: (email: string) => { signedIn = email; }, signOutHere: () => { signedIn = null; }, who: () => signedIn };
}

describe("a Google user sets a password and signs in with it", () => {
  it("before: email sign-in is refused (a Google user has no password)", async () => {
    const a = fakeAuth();
    expect(await handleEmailLogin({ email: "ravi@gmail.com", password: "kirana-2026" }, a.login)).toEqual({ status: 401, message: WRONG });
  });
  it("sets a password in Your account, signs out, then signs in with email + password", async () => {
    const a = fakeAuth();
    a.signInWithGoogle("ravi@gmail.com");
    const set = await handleSetPassword({ password: "kirana-2026", confirm: "kirana-2026" }, a.setPw);
    expect(set.status).toBe(200);
    expect(set.message).toMatch(/Password saved/);
    a.signOutHere();
    expect(await handleEmailLogin({ email: " Ravi@Gmail.com ", password: "kirana-2026" }, a.login)).toEqual({ status: 200 });
    expect(a.who()).toBe("ravi@gmail.com");
  });
  it("a wrong password is refused, in the same words as an unknown email", async () => {
    const a = fakeAuth();
    a.signInWithGoogle("ravi@gmail.com");
    await handleSetPassword({ password: "kirana-2026", confirm: "kirana-2026" }, a.setPw);
    a.signOutHere();
    const wrong = await handleEmailLogin({ email: "ravi@gmail.com", password: "kirana-2025" }, a.login);
    const nobody = await handleEmailLogin({ email: "nobody@example.com", password: "kirana-2026" }, a.login);
    expect(wrong).toEqual({ status: 401, message: WRONG });
    expect(nobody).toEqual(wrong);
    expect(a.who()).toBeNull();
  });
  it("the password needs 8 characters and the same text twice; the server checks it too", async () => {
    const a = fakeAuth();
    a.signInWithGoogle("ravi@gmail.com");
    expect(await handleSetPassword({ password: "short", confirm: "short" }, a.setPw)).toEqual({ status: 400, message: "Use at least 8 characters." });
    expect(await handleSetPassword({ password: "kirana-2026", confirm: "kirana-2027" }, a.setPw)).toEqual({ status: 400, message: "The two passwords are not the same." });
    expect(a.users.get("ravi@gmail.com")!.password).toBeNull();
  });
  it("nobody signed in: nothing is set", async () => {
    const a = fakeAuth();
    expect((await handleSetPassword({ password: "kirana-2026", confirm: "kirana-2026" }, a.setPw)).status).toBe(401);
  });
});

describe("the demo accounts still work, as ordinary email accounts", () => {
  it("the owner and the helper demo accounts sign in with email + password", async () => {
    const a = fakeAuth();
    expect(await handleEmailLogin({ email: ENV.DEMO_OWNER_EMAIL, password: DEMO_PW }, a.login)).toEqual({ status: 200 });
    expect(await handleEmailLogin({ email: ENV.DEMO_HELPER_EMAIL, password: DEMO_PW }, a.login)).toEqual({ status: 200 });
    expect(await handleEmailLogin({ email: ENV.DEMO_OWNER_EMAIL, password: "wrong-password" }, a.login)).toEqual({ status: 401, message: WRONG });
  });
  it("a demo account not linked to the demo shop with the right role is signed out again", async () => {
    const a = fakeAuth();
    a.users.get(ENV.DEMO_OWNER_EMAIL)!.role = "helper";
    const r = await handleEmailLogin({ email: ENV.DEMO_OWNER_EMAIL, password: DEMO_PW }, a.login);
    expect(r.status).toBe(409);
    expect(a.login.signOut).toHaveBeenCalledOnce();
    expect(a.who()).toBeNull();
  });
  it("a shared demo account cannot change its password (one reviewer cannot lock the others out)", async () => {
    const a = fakeAuth();
    await handleEmailLogin({ email: ENV.DEMO_OWNER_EMAIL, password: DEMO_PW }, a.login);
    expect((await handleSetPassword({ password: "new-password-1", confirm: "new-password-1" }, a.setPw)).status).toBe(403);
    expect(a.users.get(ENV.DEMO_OWNER_EMAIL)!.password).toBe(DEMO_PW);
  });
});

describe("refusals and limits", () => {
  it("an empty form asks for both; a silly request is refused without asking Supabase", async () => {
    const signIn = vi.fn();
    const d = { ...fakeAuth().login, signIn };
    expect((await handleEmailLogin({}, d)).status).toBe(400);
    expect((await handleEmailLogin(null, d)).status).toBe(400);
    expect((await handleEmailLogin({ email: "not-an-email", password: "x" }, d)).status).toBe(401);
    expect((await handleEmailLogin({ email: "a@b.co", password: "x".repeat(500) }, d)).status).toBe(401);
    expect(signIn).not.toHaveBeenCalled();
  });
  it("busy or down Supabase is said plainly; demo mode needs no sign-in", async () => {
    const base = fakeAuth().login;
    expect((await handleEmailLogin({ email: "a@b.co", password: "pw" }, { ...base, signIn: async () => ({ problem: "busy" }) })).status).toBe(429);
    expect((await handleEmailLogin({ email: "a@b.co", password: "pw" }, { ...base, signIn: async () => ({ problem: "down" }) })).status).toBe(503);
    expect((await handleEmailLogin({ email: "a@b.co", password: "pw" }, { ...base, live: false })).status).toBe(400);
  });
  it("password rules", () => {
    expect(MIN_PASSWORD).toBe(8);
    expect(checkNewPassword("12345678", "12345678")).toBeNull();
    expect(checkNewPassword("", "")).toBe("Type a password.");
    expect(checkNewPassword("        ", "        ")).toBe("A password cannot be only spaces.");
    expect(checkNewPassword("x".repeat(MAX_PASSWORD + 1), "x".repeat(MAX_PASSWORD + 1))).toBe("Use 72 characters or fewer.");
  });
});

describe("Forgot password", () => {
  it("asks Supabase to email a link that comes back to /reset-password, and says the same thing for any email", async () => {
    const sendReset = vi.fn(async () => ({ ok: true as const }));
    const d = { live: true, origin: "https://stocksaathi.example", sendReset };
    expect(await handleForgot({ email: " Ravi@Gmail.com " }, d)).toEqual({ status: 200, message: SENT });
    expect(sendReset).toHaveBeenCalledWith("ravi@gmail.com", "https://stocksaathi.example/auth/callback?next=/reset-password");
    expect(await handleForgot({ email: "nobody@example.com" }, d)).toEqual({ status: 200, message: SENT });
    expect((await handleForgot({ email: "nope" }, d)).status).toBe(400);
  });
  it("the link can only lead to our own reset page (no open redirect)", () => {
    expect(safeNext("/reset-password")).toBe("/reset-password");
    for (const n of [null, "", "https://evil.example", "//evil.example", "/reset-password/../x", "/more"]) expect(safeNext(n)).toBe("/");
  });
});

describe("the login page", () => {
  const ROOT = path.resolve(import.meta.dirname, "..");
  const page = readFileSync(path.join(ROOT, "app/login/page.tsx"), "utf8");
  const form = readFileSync(path.join(ROOT, "components/EmailLoginForm.tsx"), "utf8");
  it('has no "demo" in what a signed-out visitor sees when the app is live, and never reads the demo emails', () => {
    const live = page.slice(page.indexOf("{isLive ? ("), page.indexOf(") : ("));
    expect(live.toLowerCase()).not.toContain("demo");
    expect(form.toLowerCase()).not.toContain("demo");
    expect(page).not.toMatch(/demoAccounts|DEMO_OWNER_EMAIL|DEMO_HELPER_EMAIL|demo-login/);
  });
  it('"Continue with Google" first, then "Sign in with email" and "Forgot password?"', () => {
    expect(page.indexOf("<LoginButton />")).toBeLessThan(page.indexOf("<EmailLoginForm />"));
    expect(readFileSync(path.join(ROOT, "components/LoginButton.tsx"), "utf8")).toContain("Continue with Google");
    expect(form).toContain("Sign in with email");
    expect(form).toContain("Forgot password?");
  });
  it("sign-in and forgot-password are open to signed-out visitors; setting a password is not", () => {
    expect(isOpenPath("/api/login")).toBe(true);
    expect(isOpenPath("/api/login/forgot")).toBe(true);
    expect(isOpenPath("/api/account/password")).toBe(false);
    expect(isOpenPath("/reset-password")).toBe(false);
    expect(isOpenPath("/api/demo-login")).toBe(false);
  });
});
