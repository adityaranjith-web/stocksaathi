import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { demoAccounts, matchDemoAccount } from "./demo-login";

const ENV = { DEMO_OWNER_EMAIL: "Owner.Demo@Example.com", DEMO_HELPER_EMAIL: "helper.demo@example.com" };

describe("which accounts are demo accounts", () => {
  it("exactly two, from the server settings, ignoring capital letters and spaces", () => {
    expect(demoAccounts(ENV)).toEqual({ owner: "owner.demo@example.com", helper: "helper.demo@example.com" });
    expect(matchDemoAccount("  OWNER.demo@example.com ", ENV)).toBe("owner");
    expect(matchDemoAccount("helper.demo@example.com", ENV)).toBe("helper");
  });
  it("nobody else is a demo account", () => {
    for (const e of ["someone@example.com", "owner.demo@example.com.evil.io", "", null, undefined, 42, "owner.demo@example.co"]) expect(matchDemoAccount(e, ENV)).toBeNull();
  });
  it("is switched off unless both emails are set, valid and different", () => {
    expect(demoAccounts({})).toBeNull();
    expect(demoAccounts({ DEMO_OWNER_EMAIL: "a@b.co" })).toBeNull();
    expect(demoAccounts({ DEMO_OWNER_EMAIL: "a@b.co", DEMO_HELPER_EMAIL: "a@b.co" })).toBeNull();
    expect(demoAccounts({ DEMO_OWNER_EMAIL: "not an email", DEMO_HELPER_EMAIL: "a@b.co" })).toBeNull();
    expect(matchDemoAccount("a@b.co", { DEMO_OWNER_EMAIL: "a@b.co" })).toBeNull();
  });
});

describe("no password is kept in the code", () => {
  const ROOT = path.resolve(import.meta.dirname, "..");
  const files = (dir: string): string[] => readdirSync(dir).flatMap((n) => {
    const p = path.join(dir, n);
    return statSync(p).isDirectory() ? (n === "node_modules" || n === ".next" ? [] : files(p)) : /\.(ts|tsx|json|sql|md)$/.test(n) ? [p] : [];
  });
  const rel = (p: string) => path.relative(ROOT, p).split(path.sep).join("/");
  const code = ["app", "components", "lib"].flatMap((d) => files(path.join(ROOT, d))).filter((p) => /\.(ts|tsx)$/.test(p) && !/\.test\.tsx?$/.test(p));

  it("passwords are checked by Supabase in one place only (app/api/login/route.ts) and set in one place only", () => {
    expect(code.filter((p) => readFileSync(p, "utf8").includes("signInWithPassword")).map(rel)).toEqual(["app/api/login/route.ts"]);
    expect(code.filter((p) => /updateUser\(\s*\{\s*password/.test(readFileSync(p, "utf8"))).map(rel)).toEqual(["app/api/account/password/route.ts"]);
  });
  it("no setting is called a demo password", () => {
    expect(code.filter((p) => /DEMO_[A-Z_]*PASSWORD|PASSWORD[A-Z_]*DEMO/i.test(readFileSync(p, "utf8"))).map(rel)).toEqual([]);
  });
  it("the demo-login file refuses to load in a browser", () => {
    expect(readFileSync(path.join(ROOT, "lib/demo-login.ts"), "utf8")).toContain('typeof window !== "undefined"');
  });
});
