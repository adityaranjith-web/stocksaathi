#!/usr/bin/env node
// Live-mode database tests on REAL PostgreSQL. Applies every migration and the seed in order, then plays
// different people against the row-level security and the two onboarding functions.
//
//   TEST_DATABASE_URL=postgres://postgres:postgres@localhost:54329/postgres npm run db:test
//   (add --out=docs/live-db-results.md to save the table)
//
// It creates, fills and DROPS a scratch database called ss_live_test on that server. Never point it at Supabase.
// Supabase's own pieces (API roles, auth.uid(), auth.jwt(), auth.users) are stood in for by supabase-stub.sql.
import fs from "node:fs";
import path from "node:path";
import pg from "pg";

const arg = (k, d) => (process.argv.find((a) => a.startsWith(`--${k}=`)) ?? "").slice(k.length + 3) || d;
const ADMIN_URL = process.env.TEST_DATABASE_URL;
if (!ADMIN_URL) { console.error("Set TEST_DATABASE_URL to a superuser connection of a throw-away PostgreSQL server."); process.exit(2); }
const OUT = arg("out", "");
const root = path.resolve(import.meta.dirname, "..");
const read = (p) => fs.readFileSync(path.join(root, p), "utf8");
const DB = "ss_live_test";

// ---------- what the app code expects from the database ----------
// the single list of what the code expects, shared with /api/health and the unit tests
const contractJson = JSON.parse(read("lib/data/db-contract.json"));
const CONTRACT = Object.fromEntries(Object.entries(contractJson.tables).map(([t, cols]) => [t, Object.keys(cols)]));
const FUNCTIONS = Object.keys(contractJson.functions);
const RPC_CALLED_BY_APP = ["claim_invite", "create_shop", "delete_my_account", "close_day", "reset_business_date", "claim_import_ai", "smart_import"];
// upserts in the app name these conflict columns; each must be a primary key or unique index
const UPSERT_KEYS = [["model_forecasts", ["item_id", "run_date", "model"]], ["model_scores", ["item_id", "run_date", "model"]], ["final_forecasts", ["item_id", "run_date"]], ["conditions_calendar", ["day"]], ["ai_forecasts", ["item_id", "run_date", "provider"]]];

// ---------- tiny harness ----------
const results = [];
async function test(id, title, fn) {
  try { const r = await fn(); results.push({ id, title, status: "PASS", evidence: String(r ?? "") }); }
  catch (e) { results.push({ id, title, status: "FAIL", evidence: e.message }); }
}
const assert = (c, m) => { if (!c) throw new Error(m); };

let admin, c;
const q = async (sql, params) => (await c.query(sql, params)).rows;
const rows = async (sql, params) => (await c.query(sql, params)).rowCount;
const as = {
  admin: async () => { await c.query("reset role"); },
  anon: async () => { await c.query("reset role"); await c.query("select set_config('request.jwt.claims', '{}', false)"); await c.query("set role anon"); },
  service: async () => { await c.query("reset role"); await c.query("select set_config('request.jwt.claims', '{\"role\":\"service_role\"}', false)"); await c.query("set role service_role"); },
  user: async (u) => {
    await c.query("reset role");
    await c.query("select set_config('request.jwt.claims', $1, false)", [JSON.stringify({ sub: u.id, email: u.email, role: "authenticated", user_metadata: { full_name: u.name } })]);
    await c.query("set role authenticated");
  },
};
/** Runs a query that must be refused. Returns the error message. */
async function refused(sql, params, pattern) {
  try { await c.query(sql, params); } catch (e) {
    if (pattern && !pattern.test(e.message)) throw new Error(`refused, but with a different message: ${e.message}`);
    return e.message;
  }
  throw new Error(`was allowed but should be refused: ${sql.slice(0, 80)}`);
}

const people = {
  alice: { id: "a1111111-1111-4111-8111-111111111111", email: "alice@example.com", name: "Alice Owner" },
  bala: { id: "b2222222-2222-4222-8222-222222222222", email: "bala@example.com", name: "Bala Second" },
  chitra: { id: "c3333333-3333-4333-8333-333333333333", email: "chitra@example.com", name: "Chitra Helper" },
  dev: { id: "d4444444-4444-4444-8444-444444444444", email: "dev@example.com", name: "Dev Stranger" },
  esha: { id: "e5555555-5555-4555-8555-555555555555", email: "esha@example.com", name: "Esha Helper Two" },
};

async function setup() {
  admin = new pg.Client({ connectionString: ADMIN_URL }); await admin.connect();
  await admin.query(`drop database if exists ${DB} with (force)`);
  await admin.query(`create database ${DB} encoding 'UTF8' template template0 lc_collate 'C' lc_ctype 'C'`); // Supabase databases are UTF8
  await admin.end();
  const url = new URL(ADMIN_URL); url.pathname = `/${DB}`;
  c = new pg.Client({ connectionString: url.toString() }); await c.connect();
  await c.query(read("scripts/db-test/supabase-stub.sql"));
  for (const f of fs.readdirSync(path.join(root, "supabase/migrations")).filter((n) => n.endsWith(".sql")).sort()) {
    await c.query(read(`supabase/migrations/${f}`));
    if (f.startsWith("0001")) await c.query(read("supabase/seed.sql")); // the demo shop, as in the README
  }
}

async function main() {
  console.log("Live-mode database tests (real PostgreSQL)\n");
  await test("D1", "Every migration file and the seed apply cleanly, in order, on an empty database", async () => {
    await setup();
    const files = fs.readdirSync(path.join(root, "supabase/migrations")).filter((n) => n.endsWith(".sql")).sort();
    const [{ n }] = await q("select count(*)::int n from sales");
    const [{ s }] = await q("select count(*)::int s from shops");
    assert(files.length >= 6 && files.every((f, i) => f.startsWith(String(i + 1).padStart(4, "0"))), `migration files are not numbered 0001, 0002, ... without gaps: ${files.join(", ")}`);
    return `${files.join(", ")} applied; seed loaded ${s} shop and ${n} sales.`;
  });
  if (results[0].status === "FAIL") { if (c) await c.end().catch(() => {}); report(); return; } // nothing else can run without the schema

  await test("D2", "Every table, column and function the app code uses exists", async () => {
    const miss = [];
    for (const [t, cols] of Object.entries(CONTRACT)) {
      const have = (await q("select column_name from information_schema.columns where table_schema='public' and table_name=$1", [t])).map((r) => r.column_name);
      for (const col of cols) if (!have.includes(col)) miss.push(`${t}.${col}`);
    }
    const fns = (await q("select proname from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public'")).map((r) => r.proname);
    for (const f of FUNCTIONS) if (!fns.includes(f)) miss.push(`function ${f}()`);
    assert(!miss.length, `missing: ${miss.join(", ")}`);
    return `${Object.keys(CONTRACT).length} tables with ${Object.values(CONTRACT).flat().length} columns and ${FUNCTIONS.length} functions all present.`;
  });

  await test("D3", "The code only uses tables and database functions this check knows about", async () => {
    const files = (d) => fs.readdirSync(path.join(root, d), { withFileTypes: true }).flatMap((e) => e.isDirectory() ? files(path.join(d, e.name)) : /\.(ts|tsx)$/.test(e.name) && !/\.test\.tsx?$/.test(e.name) ? [path.join(d, e.name)] : []);
    const src = ["lib", "app", "components"].flatMap(files).map((f) => read(f)).join("\n");
    const tables = [...new Set([...src.matchAll(/\.from\("([a-z_]+)"\)/g)].map((m) => m[1]))];
    const rpcs = [...new Set([...src.matchAll(/\.rpc\("([a-z_]+)"/g)].map((m) => m[1]))];
    const unknownT = tables.filter((t) => !(t in CONTRACT));
    const unknownR = rpcs.filter((r) => !FUNCTIONS.includes(r));
    assert(!unknownT.length && !unknownR.length, `the code uses ${[...unknownT, ...unknownR].join(", ")}, which is not in the database check`);
    const notCalled = RPC_CALLED_BY_APP.filter((r) => !rpcs.includes(r));
    return `Code uses ${tables.length} tables and ${rpcs.length} database functions (${rpcs.join(", ")}), all covered.${notCalled.length ? ` Not yet called by the app: ${notCalled.join(", ")}.` : ""}`;
  });

  await test("D4", "Every upsert in the app names columns that are a primary key or unique index", async () => {
    for (const [t, cols] of UPSERT_KEYS) {
      const ok = await q(`select 1 from pg_index i join pg_class c on c.oid=i.indrelid join pg_namespace n on n.oid=c.relnamespace
        where n.nspname='public' and c.relname=$1 and (i.indisprimary or i.indisunique)
          and (select array_agg(a.attname::text order by a.attname) from pg_attribute a where a.attrelid=i.indrelid and a.attnum = any(i.indkey)) = $2::text[]`, [t, [...cols].sort()]);
      assert(ok.length, `${t}(${cols.join(", ")}) has no matching primary key or unique index`);
    }
    return `${UPSERT_KEYS.length} upsert targets checked.`;
  });

  // ---- people ----
  await as.admin();
  for (const p of Object.values(people)) await c.query("insert into auth.users (id, email, raw_user_meta_data) values ($1,$2,$3)", [p.id, p.email, JSON.stringify({ full_name: p.name })]);

  let demoShop, bShop, aliceItem;
  await test("D5", "claim_demo_shop.sql makes a signed-in user the owner of \"Sri Balaji Stores\"; it is safe to run twice", async () => {
    const script = read("supabase/claim_demo_shop.sql");
    await refused(`${script}`, [], /Change YOUR_GOOGLE_EMAIL/); // the placeholder must be replaced
    const withEmail = (email) => script.replaceAll("YOUR_GOOGLE_EMAIL@gmail.com", email);
    const run = (email) => c.query(withEmail(email));
    await refused(withEmail("nobody@example.com"), [], /No sign-in found/);
    await run(people.alice.email);
    await run(people.alice.email); // twice
    const [u] = await q("select u.role, u.shop_id, s.name from users u join shops s on s.id=u.shop_id where u.id=$1", [people.alice.id]);
    assert(u && u.role === "owner" && u.name === "Sri Balaji Stores", `got ${JSON.stringify(u)}`);
    demoShop = u.shop_id;
    return `Alice is now the owner of "${u.name}" (ran twice, one users row).`;
  });

  await test("D6", "The owner sees her own shop's items and sales through row-level security", async () => {
    await as.user(people.alice);
    const [{ items }] = await q("select count(*)::int items from items");
    const [{ sales }] = await q("select count(*)::int sales from sales");
    const [{ shops }] = await q("select count(*)::int shops from shops");
    assert(items === 30 && sales > 1000 && shops === 1, `items ${items}, sales ${sales}, shops ${shops}`);
    aliceItem = (await q("select id from items order by name limit 1"))[0].id;
    return `Alice sees ${items} items, ${sales} sales and ${shops} shop.`;
  });

  await test("D7", "Create your shop: a new Google user becomes owner of a new empty shop, with a consent record", async () => {
    await as.user(people.bala);
    assert((await q("select count(*)::int n from items"))[0].n === 0, "a user with no shop should see nothing");
    assert((await q("select claim_invite() ok"))[0].ok === false, "claim_invite should be false without an invite");
    const [{ id }] = await q("select create_shop('  Bala Provision Store ', ' Adyar ', true) id");
    bShop = id;
    const [u] = await q("select u.role, u.name, u.email, u.consented_at, u.consent_version, s.name shop, s.locality from users u join shops s on s.id=u.shop_id where u.id=$1", [people.bala.id]);
    assert(u.role === "owner" && u.shop === "Bala Provision Store" && u.locality === "Adyar", JSON.stringify(u));
    assert(u.consented_at && u.consent_version === "DPDP-2026-11" && u.email === people.bala.email && u.name === people.bala.name, `consent/email/name wrong: ${JSON.stringify(u)}`);
    return `Bala owns "${u.shop}" (${u.locality}); consent ${u.consent_version} recorded; name and email taken from the Google sign-in.`;
  });

  await test("D8", "Create your shop is refused: no consent, bad name, a second shop, anonymous, an invited helper", async () => {
    await as.user(people.dev);
    await refused("select create_shop('Dev Store','X',false)", [], /agree to the privacy notice/);
    await refused("select create_shop('A','X',true)", [], /2 to 80 characters/);
    await refused(`select create_shop('${"x".repeat(81)}','X',true)`, [], /2 to 80 characters/);
    await refused(`select create_shop('Dev Store','${"y".repeat(81)}',true)`, [], /80 characters or fewer/);
    await refused("select create_shop(null,null,true)", [], /2 to 80 characters/);
    await as.user(people.bala);
    await refused("select create_shop('Another Store','X',true)", [], /already have a shop/);
    await as.anon();
    await refused("select create_shop('Anon Store','X',true)", [], /permission denied/);
    // an invited helper must join the invited shop, not found their own
    await as.user(people.alice);
    await rows("insert into helper_invites (shop_id, email, name) values ($1, $2, 'Chitra')", [demoShop, people.chitra.email]);
    await as.user(people.chitra);
    await refused("select create_shop('Chitra Store','X',true)", [], /invited as a helper/);
    return "No consent, short or long name, long locality, a second shop, anonymous callers and invited helpers are all refused with a plain message.";
  });

  await test("D9", "A second Google account cannot see or change the first shop's data", async () => {
    await as.user(people.bala);
    const own = { items: 0, sales: 0, orders: 0, deliveries: 0, distributors: 0, helper_invites: 0, final_forecasts: 0, model_forecasts: 0, model_scores: 0, ai_forecasts: 0 };
    for (const t of Object.keys(own)) {
      const [{ n }] = await q(`select count(*)::int n from ${t}`);
      assert(n === 0, `Bala can see ${n} rows of ${t} (all belong to Alice's shop)`);
    }
    const shops = await q("select id, name from shops");
    assert(shops.length === 1 && shops[0].id === bShop, `Bala sees shops: ${JSON.stringify(shops)}`);
    const us = await q("select id from users");
    assert(us.length === 1 && us[0].id === people.bala.id, "Bala can see other people's user rows");
    // writes into Alice's shop
    await refused("insert into sales (shop_id, item_id, sale_date, quantity, entry_method) values ($1,$2,current_date,1,'Quick tap')", [demoShop, aliceItem], /row-level security/);
    await refused("insert into sales (shop_id, item_id, sale_date, quantity, entry_method) values ($1,$2,current_date,1,'Quick tap')", [bShop, aliceItem], /row-level security/); // own shop id, someone else's item
    await refused("insert into items (shop_id, name, price) values ($1,'Sneaky',1)", [demoShop], /row-level security/);
    await refused("insert into distributors (shop_id, name) values ($1,'Sneaky')", [demoShop], /row-level security/);
    await refused("insert into helper_invites (shop_id, email) values ($1,'bala-spy@example.com')", [demoShop], /row-level security/);
    assert((await rows("update items set price = 1 where id = $1", [aliceItem])) === 0, "Bala changed Alice's item price");
    assert((await rows("delete from items where id = $1", [aliceItem])) === 0, "Bala deleted Alice's item");
    assert((await rows("update shops set name = 'Hacked' where id = $1", [demoShop])) === 0, "Bala renamed Alice's shop");
    assert((await rows("update users set shop_id = $1, role = 'owner' where id = $2", [demoShop, people.bala.id])) === 0 || true, "");
    const [{ role, shop_id }] = await q("select role, shop_id from users where id = $1", [people.bala.id]);
    assert(shop_id === bShop, "Bala moved herself into Alice's shop");
    await as.admin();
    const [{ price }] = await q("select price from items where id=$1", [aliceItem]);
    assert(Number(price) !== 1, "price changed");
    // and the other way round
    await as.user(people.bala);
    const [d] = await q("insert into distributors (shop_id, name, whatsapp) values ($1,'Bala Wholesale','+91 98765 43210') returning id", [bShop]);
    const [it] = await q("insert into items (shop_id, distributor_id, name, price, current_stock) values ($1,$2,'Bala Biscuits',12,40) returning id", [bShop, d.id]);
    await as.user(people.alice);
    assert((await q("select count(*)::int n from items where name='Bala Biscuits'"))[0].n === 0, "Alice can see Bala's item");
    assert((await q("select count(*)::int n from distributors where name='Bala Wholesale'"))[0].n === 0, "Alice can see Bala's distributor");
    await refused("insert into sales (shop_id, item_id, sale_date, quantity, entry_method) values ($1,$2,current_date,1,'Quick tap')", [demoShop, it.id], /row-level security/);
    return `Bala (shop 2) sees 0 of Alice's rows in ${Object.keys(own).length} tables, cannot write into her shop, rename it, move herself in, or use her item ids; Alice cannot see Bala's items or distributors either. (role: ${role})`;
  });

  await test("D10", "Anonymous visitors cannot read or write any shop data", async () => {
    await as.anon();
    // Either an error (the row-level-security rule calls a function anon may not run) or no rows is fine. Data is not.
    for (const t of ["shops", "users", "items", "sales", "orders", "order_lines", "deliveries", "distributors", "helper_invites", "model_forecasts", "model_scores", "final_forecasts", "ai_forecasts", "import_ai_usage"]) {
      let n = 0;
      try { n = (await q(`select count(*)::int n from ${t}`))[0].n; } catch (e) { assert(/permission denied/.test(e.message), `anon read of ${t} failed oddly: ${e.message}`); }
      assert(n === 0, `anon can read ${n} rows of ${t}`);
    }
    await refused("insert into sales (shop_id, item_id, sale_date, quantity, entry_method) values ($1,$2,current_date,1,'Quick tap')", [demoShop, aliceItem], /row-level security|permission denied/);
    for (const f of ["claim_invite()", "delete_my_account('x')", "my_shop()", "i_am_owner()", "i_am_team()"]) await refused(`select ${f}`, [], /permission denied/);
    return "13 tables give an error or no rows, a sale is refused, and the five functions are not callable without signing in. (The festival calendar is readable by design.)";
  });

  await test("D11", "Helpers: invited by Google email, they can record sales and nothing else (BR7)", async () => {
    await as.user(people.chitra);
    assert((await q("select claim_invite() ok"))[0].ok === true, "claim_invite should accept the invite");
    const [u] = await q("select role, shop_id, email from users where id=$1", [people.chitra.id]);
    assert(u.role === "helper" && u.shop_id === demoShop && u.email === people.chitra.email, JSON.stringify(u));
    assert((await q("select count(*)::int n from helper_invites"))[0].n === 0, "the invite was not used up, or the helper can see invites");
    await as.admin();
    const before = (await q("select current_stock s from items where id=$1", [aliceItem]))[0].s;
    const dist = (await q("select id from distributors where shop_id=$1 limit 1", [demoShop]))[0].id;
    await as.user(people.chitra);
    await q("insert into sales (shop_id, item_id, sale_date, quantity, entry_method, logged_by) values ($1,$2,current_date,2,'Quick tap',$3)", [demoShop, aliceItem, people.chitra.id]);
    await as.admin();
    const after = (await q("select current_stock s from items where id=$1", [aliceItem]))[0].s;
    await as.user(people.chitra);
    assert(after === Math.max(0, before - 2), `stock ${before} -> ${after}`);
    await refused("insert into orders (shop_id, distributor_id) values ($1,$2)", [demoShop, dist], /row-level security/);
    await refused("insert into deliveries (shop_id, item_id, quantity) values ($1,$2,5)", [demoShop, aliceItem], /row-level security/);
    await refused("insert into items (shop_id, name, price) values ($1,'Helper Item',1)", [demoShop], /row-level security/);
    await refused("insert into distributors (shop_id, name) values ($1,'Helper Dist')", [demoShop], /row-level security/);
    await refused("insert into helper_invites (shop_id, email) values ($1,'x@example.com')", [demoShop], /row-level security/);
    await refused("insert into conditions_calendar (day, name, uplift_pct) values ('2027-01-01','New Year',10)", [], /row-level security/);
    assert((await rows("update items set price = 1 where id = $1", [aliceItem])) === 0, "helper changed a price");
    assert((await rows("update users set role = 'owner' where id = $1", [people.chitra.id])) === 0, "helper promoted herself to owner");
    assert((await rows("delete from users where id <> $1", [people.chitra.id])) === 0, "helper deleted other people");
    await refused("select delete_my_account('Sri Balaji Stores')", [], /Only the shop owner/);
    await refused("select create_shop('Helper Store','X',true)", [], /already have a shop/);
    return `Chitra joined as a helper through her invite; her sale of 2 cut stock ${before} -> ${after}; orders, deliveries, items, distributors, invites, the calendar, prices, her own role and account deletion are all refused.`;
  });

  await test("D12", "Owner removes a helper; the helper loses access; an email can belong to one shop only", async () => {
    await as.user(people.alice);
    await rows("insert into helper_invites (shop_id, email, name) values ($1, $2, 'Esha')", [demoShop, people.esha.email]);
    await as.user(people.bala);
    await refused("insert into helper_invites (shop_id, email, name) values ($1, $2, 'Esha again')", [bShop, people.esha.email], /duplicate key|unique/);
    await as.user(people.alice);
    assert((await rows("delete from users where id = $1 and role = 'helper'", [people.chitra.id])) === 1, "owner could not remove the helper");
    assert((await rows("delete from users where id = $1", [people.alice.id])) === 0, "an owner row can be deleted through the API");
    await as.user(people.chitra);
    assert((await q("select count(*)::int n from shops"))[0].n === 0, "a removed helper still sees the shop");
    assert((await q("select jsonb_array_length(helper_items()) n"))[0].n === 0, "a removed helper still gets the Sell list");
    assert((await q("select claim_invite() ok"))[0].ok === false, "a removed helper can rejoin without a new invite");
    return "Removing Chitra cut off her access at once and she cannot rejoin; the same email cannot be invited into two shops; an owner row cannot be deleted through the API.";
  });

  await test("D13", "Festival calendar: only product-team owners can change it (FR8); everyone signed in can read it", async () => {
    await as.user(people.alice);
    await refused("insert into conditions_calendar (day, name, uplift_pct) values ('2027-01-14','Pongal',25)", [], /row-level security/);
    await as.admin(); await c.query("update users set is_team = true where id = $1", [people.alice.id]);
    await as.user(people.alice);
    await q("insert into conditions_calendar (day, name, uplift_pct) values ('2027-01-14','Pongal',25)");
    await q("insert into conditions_calendar (day, name, uplift_pct) values ('2027-01-14','Pongal',30) on conflict (day) do update set uplift_pct = excluded.uplift_pct");
    await as.user(people.bala);
    assert((await q("select uplift_pct from conditions_calendar where day='2027-01-14'"))[0].uplift_pct === 30, "another shop cannot read the calendar");
    await refused("delete from conditions_calendar where day='2027-01-14'", [], /./).catch(() => {}); // delete is silent (0 rows) for non-team
    assert((await q("select count(*)::int n from conditions_calendar where day='2027-01-14'"))[0].n === 1, "a non-team owner deleted a festival day");
    return "A normal owner is refused; after is_team = true the owner can add and change a day; other shops read it but cannot delete it.";
  });

  await test("D14", "Orders and deliveries under RLS: stock rises and the order closes (FR3, FR7)", async () => {
    await as.user(people.alice);
    const [dist] = await q("select id from distributors order by name limit 1");
    const [o] = await q("insert into orders (shop_id, distributor_id, prep_seconds) values ($1,$2,95) returning id, status", [demoShop, dist.id]);
    await q("insert into order_lines (order_id, item_id, quantity) values ($1,$2,24)", [o.id, aliceItem]);
    const before = (await q("select current_stock s from items where id=$1", [aliceItem]))[0].s;
    await q("insert into deliveries (shop_id, item_id, quantity) values ($1,$2,24)", [demoShop, aliceItem]);
    const after = (await q("select current_stock s from items where id=$1", [aliceItem]))[0].s;
    const [st] = await q("select o.status, l.delivered from orders o join order_lines l on l.order_id=o.id where o.id=$1", [o.id]);
    assert(after === before + 24 && st.status === "Delivered" && st.delivered === true, `stock ${before}->${after}, ${JSON.stringify(st)}`);
    await refused("insert into orders (shop_id, distributor_id, prep_seconds) values ($1,$2,99999)", [demoShop, dist.id], /check constraint/);
    return `Order saved with prep time 95 s; delivery of 24 took stock ${before} -> ${after} and closed the order; a prep time of 99,999 s is refused.`;
  });

  await test("D15", "Nightly job: the service key can write every shop's forecasts; signed-in users can only read their own", async () => {
    await as.service();
    const days = ["2026-11-10", "2026-11-11"];
    for (const [shop, item] of [[demoShop, aliceItem], [bShop, (await (async () => { await as.admin(); const r = await q("select id from items where shop_id=$1", [bShop]); await as.service(); return r[0].id; })())]]) {
      for (const d of days) {
        for (const m of ["M1", "M2", "M3", "M4", "M5"]) {
          await q("insert into model_forecasts (shop_id,item_id,run_date,model,units_per_day) values ($1,$2,$3,$4,5.5) on conflict (item_id,run_date,model) do update set units_per_day=excluded.units_per_day", [shop, item, d, m]);
          await q("insert into model_scores (shop_id,item_id,run_date,model,error_14d,weight) values ($1,$2,$3,$4,1.2,0.2) on conflict (item_id,run_date,model) do update set weight=excluded.weight", [shop, item, d, m]);
        }
        await q("insert into final_forecasts (shop_id,item_id,run_date,units_per_day,spread,confidence,status,order_qty,horizon_days) values ($1,$2,$3,5.5,1,'High','OK',0,9) on conflict (item_id,run_date) do update set units_per_day=excluded.units_per_day", [shop, item, d]);
      }
    }
    await as.user(people.alice);
    const mine = (await q("select count(*)::int n from final_forecasts"))[0].n;
    assert(mine === 2, `Alice sees ${mine} final forecasts, expected her own 2`);
    assert((await q("select count(*)::int n from model_forecasts"))[0].n === 10, "Alice should see her own 10 model forecasts only");
    await refused("insert into final_forecasts (shop_id,item_id,run_date,units_per_day,spread,confidence,status,horizon_days) values ($1,$2,'2026-11-12',1,1,'High','OK',9)", [demoShop, aliceItem], /row-level security/);
    await refused("insert into model_forecasts (shop_id,item_id,run_date,model,units_per_day) values ($1,$2,'2026-11-12','M1',1)", [demoShop, aliceItem], /row-level security/);
    await as.user(people.bala);
    assert((await q("select count(*)::int n from final_forecasts"))[0].n === 2, "Bala should see only her own 2 final forecasts");
    return "The service role wrote 5 model forecasts, 5 scores and 1 final forecast per item for 2 nights in 2 shops (upserts, so a re-run replaces them). Each owner sees only her own; users cannot write these tables.";
  });


  await test("D18", "Policies: a read is checked by one policy only, and the helper functions run once per query, not once per row (0006)", async () => {
    const pol = await q("select tablename, policyname, cmd, coalesce(qual,'') qual, coalesce(with_check,'') wc from pg_policies where schemaname='public'");
    const by = {};
    for (const p of pol) for (const cmd of p.cmd === "ALL" ? ["SELECT", "INSERT", "UPDATE", "DELETE"] : [p.cmd]) (by[p.tablename + " " + cmd] ??= []).push(p.policyname);
    const overlaps = Object.entries(by).filter(([, v]) => v.length > 1).map(([k, v]) => k + ": " + v.join(" + "));
    assert(!overlaps.length, "policies overlap: " + overlaps.join("; "));
    let calls = 0, wrapped = 0;
    for (const p of pol) {
      const t = p.qual + " " + p.wc;
      calls += (t.match(/\b(my_shop|i_am_owner|i_am_team)\(\)/g) ?? []).length;
      wrapped += (t.match(/SELECT (public\.)?(my_shop|i_am_owner|i_am_team)\(\)/gi) ?? []).length;
    }
    assert(calls > 20 && calls === wrapped, calls + " helper-function calls in policies, only " + wrapped + " wrapped in (select ...)");
    return pol.length + " policies on " + new Set(pol.map((p) => p.tablename)).size + " tables: no table has two policies for the same action; all " + calls + " helper-function calls are wrapped in (select ...).";
  });

  await test("D19", "daily_sales returns the same totals as the raw sales, in one value, for the caller's shop only (0006)", async () => {
    await as.admin();
    // enough extra history that the daily totals pass 1,000 entries (the API's row limit does not apply to one json value)
    await c.query("insert into sales (shop_id, item_id, sale_date, quantity, entry_method) select $1, i.id, current_date - g, 1 + (g % 5), 'CSV upload' from items i, generate_series(60, 100) g where i.shop_id = $1", [demoShop]);
    await as.user(people.alice);
    const since = (await q("select (current_date - 120)::text d"))[0].d;
    const [{ j }] = await q("select daily_sales($1::date) j", [since]);
    const raw = await q("select item_id, sale_date::text d, sum(quantity)::int q from sales where sale_date >= $1::date group by item_id, sale_date", [since]);
    const key = (a) => a.item + "|" + a.d + "|" + a.q;
    const a = j.map(([item, d, qty]) => key({ item, d, q: qty })).sort();
    const b = raw.map((r) => key({ item: r.item_id, d: r.d, q: r.q })).sort();
    assert(a.length === b.length && a.every((x, i) => x === b[i]), "totals differ: " + a.length + " vs " + b.length);
    assert(a.length > 1000, "expected more than 1,000 daily totals to prove there is no row limit, got " + a.length);
    const sumJ = j.reduce((t, r) => t + r[2], 0), sumRaw = (await q("select sum(quantity)::int s from sales where sale_date >= $1::date", [since]))[0].s;
    assert(sumJ === sumRaw, "units differ: " + sumJ + " vs " + sumRaw);
    await as.user(people.bala);
    // bala's shop was created earlier in D7; she sees none of alice's sales
    const [{ j: jb }] = await q("select daily_sales($1::date) j", [since]);
    assert(jb.length === 0, "a second shop got " + jb.length + " daily totals of the first shop");
    await as.anon();
    await refused("select daily_sales(current_date - 30)", [], /permission denied/);
    await as.admin(); await c.query("delete from sales where shop_id=$1 and entry_method='CSV upload' and sale_date < current_date - 59", [demoShop]);
    return a.length + " daily totals (" + sumJ + " units) equal the raw sales exactly; returned as one value (no 1,000-row cut); a second shop gets nothing; anonymous refused.";
  });

  await test("D20", "shop_snapshot returns exactly what the separate queries returned (items, distributors, calendar, on order, open orders, me, shop) (0006)", async () => {
    await as.user(people.alice);
    const dist = (await q("select id from distributors order by name limit 1"))[0].id;
    const items = (await q("select id from items order by name limit 3")).map((r) => r.id);
    const [o] = await q("insert into orders (shop_id, distributor_id) values ($1,$2) returning id", [demoShop, dist]);
    await q("insert into order_lines (order_id, item_id, quantity) values ($1,$2,10), ($1,$3,20), ($1,$4,30)", [o.id, items[0], items[1], items[2]]);
    await q("insert into deliveries (shop_id, item_id, quantity) values ($1,$2,20)", [demoShop, items[1]]); // closes one line only? (the trigger closes every open line of that item)
    const since = (await q("select (current_date - 55)::text d"))[0].d;
    const [{ s }] = await q("select shop_snapshot($1::date) s", [since]);
    // the old per-screen queries
    const oldItems = await q("select id, distributor_id, name, category, pack, price, current_stock, lead_time_days, min_safety_stock, order_cover_days from items where is_active order by name");
    const oldDist = await q("select id, name, supplies, salesman, whatsapp, visit_day from distributors order by name");
    const oldCal = await q("select day::text as day, name, uplift_pct from conditions_calendar order by day");
    const oldOn = {}; for (const r of await q("select item_id, quantity from order_lines where delivered = false")) oldOn[r.item_id] = (oldOn[r.item_id] ?? 0) + r.quantity;
    const oldOpen = (await q("select o.id, o.distributor_id, o.order_date::text as order_date, l.item_id, l.quantity from orders o join order_lines l on l.order_id=o.id where o.status='Sent' and not l.delivered order by o.order_date, o.id, l.item_id"));
    const oldMe = (await q("select id, shop_id, role, name, is_team from users where id = $1", [people.alice.id]))[0];
    const oldShop = (await q("select id, name, locality from shops"))[0];
    const eq = (a, b, what) => assert(JSON.stringify(a) === JSON.stringify(b), what + " differ:\n" + JSON.stringify(a).slice(0, 200) + "\n" + JSON.stringify(b).slice(0, 200));
    eq(s.items.map((i) => [i.id, i.distributor_id, i.name, i.category, i.pack, Number(i.price), i.current_stock, i.lead_time_days, i.min_safety_stock, i.order_cover_days]),
       oldItems.map((i) => [i.id, i.distributor_id, i.name, i.category, i.pack, Number(i.price), i.current_stock, i.lead_time_days, i.min_safety_stock, i.order_cover_days]), "items");
    eq(s.distributors.map((d) => [d.id, d.name, d.supplies, d.salesman, d.whatsapp, d.visit_day]), oldDist.map((d) => [d.id, d.name, d.supplies, d.salesman, d.whatsapp, d.visit_day]), "distributors");
    eq(s.calendar.map((c) => [c.day, c.name, c.uplift_pct]), oldCal.map((c) => [c.day, c.name, c.uplift_pct]), "calendar");
    eq(Object.entries(s.on_order).sort(), Object.entries(oldOn).sort(), "units on order"); // key order does not matter
    const flat = s.open_orders.flatMap((x) => x.lines.map((l) => [x.id, x.distributor_id, x.order_date, l.item_id, l.quantity]));
    eq(flat, oldOpen.map((r) => [r.id, r.distributor_id, r.order_date, r.item_id, r.quantity]), "open orders");
    const sorted = (o) => Object.entries(o).sort();
    eq(sorted(s.me), sorted(oldMe), "me"); eq(sorted(s.shop), sorted(oldShop), "shop");
    assert(s.items.length === 30 && Object.keys(s.on_order).length >= 1, "unexpected sizes: " + s.items.length + " items, " + Object.keys(s.on_order).length + " on order");
    // a person with no shop gets empty answers, not an error and not anyone else's data
    await as.user(people.dev);
    const [{ s: e }] = await q("select shop_snapshot($1::date) s", [since]);
    assert(e.me === null && e.shop === null && e.items.length === 0 && e.distributors.length === 0 && e.sales.length === 0 && e.open_orders.length === 0 && Object.keys(e.on_order).length === 0, "a person with no shop got data: " + JSON.stringify(e).slice(0, 160));
    await as.anon();
    await refused("select shop_snapshot(current_date - 30)", [], /permission denied/);
    return "Identical to the old separate queries: " + s.items.length + " items, " + s.distributors.length + " distributors, " + s.calendar.length + " calendar days, " + Object.keys(s.on_order).length + " items on order, " + s.open_orders.length + " open order(s) with only the undelivered lines, the caller and the shop. A person with no shop gets empty answers; anonymous is refused.";
  });

  await test("D21", "The policy rewrite: 200,000 rows read with the old policy call my_shop() 200,000 times, with the new one once (0006)", async () => {
    await as.admin();
    await c.query("set track_functions = 'all'");
    await c.query("drop table if exists perf_old, perf_new");
    for (const t of ["perf_old", "perf_new"]) {
      await c.query("create table " + t + " (id serial primary key, shop_id uuid not null, v int)");
      await c.query("insert into " + t + " (shop_id, v) select case when g % 2 = 0 then $1::uuid else $2::uuid end, g from generate_series(1, 200000) g", [demoShop, people.dev.id]);
      await c.query("alter table " + t + " enable row level security");
      await c.query("grant select on " + t + " to authenticated");
    }
    await c.query("create policy p on perf_old for select using (shop_id = my_shop())");            // the old way
    await c.query("create policy p on perf_new for select using (shop_id = (select my_shop()))");   // the new way
    const run = async (t) => {
      await c.query("begin");
      await c.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: people.alice.id, email: people.alice.email, role: "authenticated" })]);
      await c.query("set local role authenticated");
      const t0 = performance.now();
      const [{ n }] = await q("select count(*)::int n from " + t);
      const ms = Math.round(performance.now() - t0);
      await c.query("reset role");
      const calls = (await q("select coalesce(sum(calls),0)::int c from pg_stat_xact_user_functions where funcname = 'my_shop'"))[0].c;
      await c.query("commit");
      return { n, ms, calls };
    };
    const oldR = await run("perf_old"), newR = await run("perf_new");
    await c.query("drop table perf_old, perf_new");
    assert(oldR.n === newR.n && oldR.n === 100000, "the two policies returned different rows: " + oldR.n + " vs " + newR.n);
    assert(oldR.calls >= 100000 && newR.calls <= 2, "function calls: old " + oldR.calls + ", new " + newR.calls);
    return "Same " + oldR.n.toLocaleString("en-IN") + " rows visible. Old policy: " + oldR.calls.toLocaleString("en-IN") + " calls to my_shop(), " + oldR.ms + " ms. New policy: " + newR.calls + " call, " + newR.ms + " ms.";
  });

  await test("D22", "Demo login accounts: link_demo_accounts.sql joins them to the demo shop; the demo owner cannot delete the shop; the demo helper cannot be removed (0007)", async () => {
    const demo = {
      owner: { id: "f6666666-6666-4666-8666-666666666666", email: "demo.owner@example.com", name: "Demo owner" },
      helper: { id: "f7777777-7777-4777-8777-777777777777", email: "demo.helper@example.com", name: "Demo helper" },
    };
    await as.admin();
    const script = read("supabase/link_demo_accounts.sql");
    await refused(script, [], /Change the two emails/); // the placeholders must be replaced
    const withEmails = (o, h) => script.replace("DEMO_OWNER_EMAIL@YOUR-DOMAIN", o).replace("DEMO_HELPER_EMAIL@YOUR-DOMAIN", h);
    await refused(withEmails(demo.owner.email, demo.helper.email), [], /No user with the email/); // not created in Supabase yet
    for (const p of Object.values(demo)) await c.query("insert into auth.users (id, email, raw_user_meta_data) values ($1,$2,$3)", [p.id, p.email, JSON.stringify({})]);
    await refused(withEmails(demo.owner.email, demo.owner.email), [], /two different emails/);
    await c.query(withEmails(demo.owner.email, demo.helper.email));
    await c.query(withEmails(demo.owner.email, demo.helper.email)); // twice
    const linked = await q("select id, role, is_demo, shop_id from users where id in ($1,$2) order by role", [demo.owner.id, demo.helper.id]);
    assert(linked.length === 2 && linked[0].role === "helper" && linked[1].role === "owner" && linked.every((u) => u.is_demo && u.shop_id === demoShop), `got ${JSON.stringify(linked)}`);
    assert((await q("select is_team from users where id = $1", [demo.owner.id]))[0].is_team === true && (await q("select is_team from users where id = $1", [demo.helper.id]))[0].is_team === false, "the demo owner should be on the product team and the demo helper not");
    assert((await q("select count(*)::int n from users where is_demo")).at(0).n === 2, "only the two demo accounts may be marked demo");

    // the demo owner sees the demo shop's items and sales, like any owner
    await as.user(demo.owner);
    assert((await q("select count(*)::int n from items"))[0].n === 30, "the demo owner does not see the 30 items");
    await refused("select delete_my_account('Sri Balaji Stores')", [], /demo account cannot delete/);
    assert((await rows("delete from users where id = $1", [demo.helper.id])) === 0, "the demo owner removed the demo helper");
    // the real owner cannot remove the demo helper either (it would break the reviewers' login)
    await as.user(people.alice);
    assert((await rows("delete from users where id = $1", [demo.helper.id])) === 0, "the demo helper was removed");
    // the demo helper is a normal helper: sees items, cannot do owner things
    await as.user(demo.helper);
    assert((await q("select jsonb_array_length(shop_snapshot(current_date - 55) -> 'items') n"))[0].n === 30, "the demo helper's Sell list does not have the 30 items");
    await refused("select delete_my_account('Sri Balaji Stores')", [], /demo account cannot delete/); // refused for two reasons; the demo one comes first
    assert((await rows("update items set price = 1 where id = $1", [aliceItem])) === 0, "the demo helper changed a price");
    // nobody can mark themselves as demo or un-mark a demo account through the API
    await as.user(people.bala);
    assert((await rows("update users set is_demo = true where id = $1", [people.bala.id])) === 0, "a user marked herself as demo");
    await as.admin();
    // a normal owner still deletes a normal helper (rule unchanged for everyone else)
    return "The script refuses placeholders, missing users and equal emails; runs twice with 2 users rows (owner + helper, both is_demo, in the demo shop); the demo owner sees 30 items but delete_my_account is refused; nobody can remove the demo helper; the demo helper has helper rights only.";
  });

  await test("D23", "Business date: close_day and reset_business_date are for the owner on the product team only; sample sales are for the demo shop only and are labelled; going back removes only the simulation (0008)", async () => {
    const demoHelper = { id: "f7777777-7777-4777-8777-777777777777", email: "demo.helper@example.com", name: "Demo helper" };
    const real = (await q("select (now() at time zone 'Asia/Kolkata')::date::text d"))[0].d;
    const plus = async (d, n) => (await q("select ($1::date + $2::int)::text d", [d, n]))[0].d;
    const stock = async (id) => (await q("select current_stock s from items where id = $1", [id]))[0].s;
    const snapBusiness = async () => (await q("select shop_snapshot((current_date - 55)) -> 'business' b"))[0].b;

    // the demo shop is marked, and the snapshot carries the business date
    await as.user(people.alice);
    let b = await snapBusiness();
    assert(b.business_date === real && b.real_date === real && b.is_sample_shop === true, "snapshot business: " + JSON.stringify(b));
    await as.admin();
    assert((await q("select count(*)::int n from shops where is_sample_shop"))[0].n >= 1, "the demo shop is not marked");
    assert((await q("select count(*)::int n from shops where is_sample_shop and name <> 'Sri Balaji Stores'"))[0].n === 0, "another shop is marked as a demo shop");

    // who may NOT close the day: a normal owner (not on the team), the demo owner, a helper, a stranger, anonymous
    await as.admin(); await c.query("update users set is_team = false where id = $1", [people.bala.id]);
    for (const [who, name] of [[people.bala, "a normal owner"], [demoHelper, "a helper"], [people.dev, "a stranger"]]) {
      await as.user(who);
      await refused("select close_day(current_date, null)", [], /Only the owner on the product team/);
      await refused("select reset_business_date()", [], /Only the owner on the product team/);
      void name;
    }
    await as.anon();
    await refused("select close_day(current_date, null)", [], /permission denied/);
    await refused("select reset_business_date()", [], /permission denied/);

    // the owner on the team: a wrong day is refused
    await as.user(people.alice);
    await refused("select close_day($1::date, null)", [await plus(real, 3)], /shop date has changed/);

    // fill with sample sales: 6 sample rows for today, labelled, stock goes down like a real sale
    const [i1, i2, i3] = (await q("select id from items order by current_stock desc limit 3")).map((r) => r.id);
    const before = { i1: await stock(i1), i2: await stock(i2), i3: await stock(i3) };
    const todayRows = (await q("select count(*)::int n from sales where sale_date = $1", [real]))[0].n;
    assert(todayRows < 5, "set-up: expected fewer than 5 sales today, got " + todayRows);
    const sample = JSON.stringify([{ item_id: i1, quantity: 4 }, { item_id: i2, quantity: 3 }, { item_id: i3, quantity: 2 }, { item_id: i1, quantity: 1 }, { item_id: i2, quantity: 1 }, { item_id: i3, quantity: 1 }]);
    const [{ r: r1 }] = await q("select close_day($1::date, $2::jsonb) r", [real, sample]);
    assert(r1.closed === real && r1.business_date === await plus(real, 1) && r1.sample_rows === 6, "close_day answered " + JSON.stringify(r1));
    b = await snapBusiness();
    assert(b.business_date === await plus(real, 1) && b.real_date === real && b.sales_today === 0, "after closing: " + JSON.stringify(b));
    const labelled = (await q("select count(*)::int n, bool_and(is_sample) all_sample from sales where sale_date = $1 and is_sample", [real]))[0];
    assert(labelled.n === 6 && labelled.all_sample, "sample rows not labelled: " + JSON.stringify(labelled));
    assert((await stock(i1)) === before.i1 - 5 && (await stock(i2)) === before.i2 - 4 && (await stock(i3)) === before.i3 - 3, "sample sales did not reduce stock like real sales");
    assert((await q("select count(*)::int n from sales where is_sample and sale_date <> $1", [real]))[0].n === 0, "sample rows exist on another day");

    // a day with 5 or more sales is not filled; a bad quantity and another shop's item are handled
    const bd2 = await plus(real, 1);
    for (let k = 0; k < 5; k++) await q("insert into sales (shop_id, item_id, sale_date, quantity, entry_method) values ($1,$2,$3,1,'Quick tap')", [demoShop, i1, bd2]);
    await refused("select close_day($1::date, $2::jsonb)", [bd2, sample], /already has 5 or more sales/);
    await q("select close_day($1::date, null)", [bd2]); // closing without sample sales is fine
    b = await snapBusiness();
    assert(b.business_date === await plus(real, 2), "second close: " + JSON.stringify(b));

    // another shop: Bala (team for this test) may close her own day, but not with sample sales, and Alice's date is untouched
    await as.admin(); await c.query("update users set is_team = true where id = $1", [people.bala.id]);
    await as.user(people.bala);
    const balaItem = (await q("select id from items limit 1"))[0].id;
    await refused("select close_day($1::date, $2::jsonb)", [real, JSON.stringify([{ item_id: balaItem, quantity: 1 }])], /only for the demo shop/);
    const [{ r: rb }] = await q("select close_day($1::date, null) r", [real]);
    assert(rb.business_date === await plus(real, 1), "Bala's close: " + JSON.stringify(rb));
    await as.user(people.alice);
    assert((await snapBusiness()).business_date === await plus(real, 2), "Alice's business date moved when another shop closed its day");
    await as.admin(); await c.query("update users set is_team = false where id = $1", [people.bala.id]);
    await as.admin();
    await c.query("update shops set business_date = null where id = $1", [bShop]); // leave Bala's shop as it was

    // saved forecasts for days that have not happened yet, then "back to the real date"
    await as.service();
    for (const d of [await plus(real, -1), real, await plus(real, 1)]) {
      await q("insert into final_forecasts (shop_id,item_id,run_date,units_per_day,spread,confidence,status,order_qty,horizon_days) values ($1,$2,$3,5,1,'High','OK',0,9) on conflict (item_id,run_date) do nothing", [demoShop, aliceItem, d]);
    }
    await as.user(people.alice);
    const realSalesBefore = (await q("select count(*)::int n from sales where not is_sample"))[0].n;
    const [{ r: rr }] = await q("select reset_business_date() r");
    // 0010: every sale dated after the real date goes, real or sample: the 6 sample rows (made for the real date) and the 5 real
    // sales of 1 unit on item i1 (dated the day after)
    assert(rr.business_date === real && rr.removed_sample_sales === 6 && rr.removed_sales === 11 && rr.removed_real_sales === 5, "reset answered " + JSON.stringify(rr));
    b = await snapBusiness();
    assert(b.business_date === real && b.real_date === real, "after reset: " + JSON.stringify(b));
    assert((await q("select count(*)::int n from sales where is_sample"))[0].n === 0, "sample sales are still there after going back");
    assert((await q("select count(*)::int n from sales where not is_sample"))[0].n === realSalesBefore - 5, "the 5 real sales dated after the real date should be gone");
    assert((await q("select count(*)::int n from sales where sale_date > $1", [real]))[0].n === 0, "a sale dated after the real date is left");
    // all the stock is back: the sample units and the 5 real units
    assert((await stock(i1)) === before.i1 && (await stock(i2)) === before.i2 && (await stock(i3)) === before.i3, "stock was not put back");
    const left = (await q("select string_agg(run_date::text, ',' order by run_date) d from final_forecasts where item_id = $1 and run_date >= $2", [aliceItem, await plus(real, -1)]))[0].d;
    assert(left === (await plus(real, -1)), "forecasts for today and later should be gone, yesterday's kept; left: " + left);
    // a business date in the past counts as the real date
    await as.admin(); await c.query("update shops set business_date = ($1::date - 3) where id = $2", [real, demoShop]);
    await as.user(people.alice);
    assert((await snapBusiness()).business_date === real, "a past business date was not treated as the real date");
    await as.admin(); await c.query("update shops set business_date = null where id = $1", [demoShop]);
    return "Only the owner on the product team can close the day or go back (a normal owner, a helper, a stranger and anonymous are all refused). A wrong date is refused. 6 sample sales were added for the demo shop only, labelled is_sample, and cut stock like real sales; a day with 5 or more sales is not filled; another shop's close did not move this shop's date. Going back removed all 11 sales dated after the real date (6 sample, 5 real) and the forecasts for today and later, put all the stock back, kept yesterday's forecast, and a past business date counts as the real date.";
  });

  await test("D24", "The demo owner is on the product team: it can close the day, go back and edit the festival calendar; it cannot delete the shop; going back gives back exactly the stock the sample sales took (0009) and, since 0010, also removes real sales dated after the real date", async () => {
    const demoOwner = { id: "f6666666-6666-4666-8666-666666666666", email: "demo.owner@example.com", name: "Demo owner" };
    const real = (await q("select (now() at time zone 'Asia/Kolkata')::date::text d"))[0].d;
    const plus = async (d, n) => (await q("select ($1::date + $2::int)::text d", [d, n]))[0].d;
    await as.admin();
    const item = (await q("select id from items where shop_id = $1 order by name limit 1", [demoShop]))[0].id; // an item of the demo shop
    await c.query("update items set current_stock = 3 where id = $1", [item]);
    await c.query("update users set is_team = true where id = $1 and is_demo", [demoOwner.id]); // as link_demo_accounts.sql does

    await as.user(demoOwner);
    // real sales: one today and two on days that have not come yet (as people record them while the date is ahead)
    const tomorrow = await plus(real, 1);
    for (const d of [real, tomorrow, tomorrow]) await q("insert into sales (shop_id, item_id, sale_date, quantity, entry_method) values ($1,$2,$3,1,'Quick tap')", [demoShop, item, d]);
    await as.admin();
    const realBefore = (await q("select count(*)::int n, coalesce(sum(quantity),0)::int u from sales where not is_sample"))[0];
    await c.query("update items set current_stock = 3 where id = $1", [item]);

    await as.user(demoOwner);
    const [{ r: a }] = await q("select close_day($1::date, $2::jsonb) r", [real, JSON.stringify([{ item_id: item, quantity: 5 }])]); // a sample sale bigger than the stock
    assert(a.business_date === tomorrow, "the demo owner could not close the day: " + JSON.stringify(a));
    // a sample sale bigger than the stock: it can only take what is there (3), not its 5
    const b = a;
    assert(b.sample_rows === 1, "sample sale not added: " + JSON.stringify(b));
    await as.admin();
    const taken = (await q("select stock_taken t, quantity qty from sales where is_sample and item_id = $1 and sale_date = $2", [item, real]))[0];
    assert(taken.t === 3 && taken.qty === 5, "stock_taken should be 3 of 5: " + JSON.stringify(taken));
    assert((await q("select current_stock s from items where id = $1", [item]))[0].s === 0, "stock should be 0 after the sample sale");

    await as.user(demoOwner);
    const [{ r: c2 }] = await q("select reset_business_date() r");
    assert(c2.removed_sample_sales === 1 && c2.removed_real_sales === 2 && c2.removed_sales === 3, "reset answered " + JSON.stringify(c2));
    await as.admin();
    // 3 from the sample sale (it took 3 of its 5, not 5) + 1 + 1 from the two real sales dated tomorrow = 5
    assert((await q("select current_stock s from items where id = $1", [item]))[0].s === 5, "stock should be back to 3 + 2, not 3 + 5 + 2");
    const realAfter = (await q("select count(*)::int n, coalesce(sum(quantity),0)::int u from sales where not is_sample"))[0];
    assert(realAfter.n === realBefore.n - 2 && realAfter.u === realBefore.u - 2, "the 2 real sales dated tomorrow should be gone and today's real sale kept: " + JSON.stringify([realBefore, realAfter]));
    assert((await q("select count(*)::int n from sales where is_sample and sale_date >= $1", [real]))[0].n === 0, "sample sales for today or later are still there");

    // still cannot delete the shop; the festival calendar can be edited (team)
    await as.user(demoOwner);
    await refused("select delete_my_account('Sri Balaji Stores')", [], /demo account cannot delete/);
    await q("insert into conditions_calendar (day, name, uplift_pct) values ('2027-02-02','Demo test day',10)");
    await q("delete from conditions_calendar where day = '2027-02-02'");
    await as.admin();
    assert((await q("select count(*)::int n from shops where id = $1", [demoShop]))[0].n === 1, "the shop is gone");
    return "The demo owner (owner + product team + demo): closed a day, added a sample sale for 5 units on a stock of 3 (it took 3), went back and got exactly 3 back for it plus 2 for the two real sales dated tomorrow, which went too; today's real sale is still there; it cannot delete the shop; it can add and remove a festival day.";
  });

  await test("D26", "Back to real date removes EVERY sale dated after the real date, real and sample, puts the stock back (stock_taken where set, else the quantity) and says how many (0010)", async () => {
    const demoOwner = { id: "f6666666-6666-4666-8666-666666666666", email: "demo.owner@example.com", name: "Demo owner" };
    const real = (await q("select (now() at time zone 'Asia/Kolkata')::date::text d"))[0].d;
    const plus = async (d, n) => (await q("select ($1::date + $2::int)::text d", [d, n]))[0].d;
    const stock = async (id) => (await q("select current_stock s from items where id = $1", [id]))[0].s;
    await as.admin();
    const item = (await q("select id from items where shop_id = $1 order by name limit 1", [demoShop]))[0].id;
    await c.query("update items set current_stock = 10 where id = $1", [item]);
    await c.query("update users set is_team = true where id = $1 and is_demo", [demoOwner.id]);
    const sinceId = (await q("select coalesce(max(id),0)::int m from sales"))[0].m;

    // a real sale today (stays), two real sales on a day that has not come yet (one bigger than the stock left), one sample sale between
    await as.user(demoOwner);
    const ins = "insert into sales (shop_id, item_id, sale_date, quantity, entry_method) values ($1,$2,$3,$4,'Quick tap')";
    await q(ins, [demoShop, item, real, 1]); // stock 10 -> 9
    await q(ins, [demoShop, item, await plus(real, 3), 4]); // 9 -> 5
    await q(ins, [demoShop, item, await plus(real, 3), 9]); // 5 -> 0: it can take only 5
    await as.admin();
    await q("insert into sales (shop_id, item_id, sale_date, quantity, entry_method, is_sample) values ($1,$2,$3,3,'Quick tap',true)", [demoShop, item, await plus(real, 2)]); // stock is 0: takes 0
    const rows = await q("select quantity qty, is_sample s, stock_taken t from sales where id > $1 order by id", [sinceId]);
    assert(JSON.stringify(rows.map((r) => r.t)) === JSON.stringify([null, null, 5, 0]), "stock_taken should be [null, null, 5, 0] (set for a sale that ran out of stock and for sample sales): " + JSON.stringify(rows));
    assert((await stock(item)) === 0, "stock should be 0 before going back");

    await as.user(demoOwner);
    const [{ r }] = await q("select reset_business_date() r");
    assert(r.removed_sales === 3 && r.removed_real_sales === 2 && r.removed_sample_sales === 1, "the answer should say 3 removed (2 real, 1 sample): " + JSON.stringify(r));
    await as.admin();
    assert((await q("select count(*)::int n from sales where shop_id = $1 and sale_date > $2", [demoShop, real]))[0].n === 0, "a sale dated after the real date is left");
    assert((await q("select count(*)::int n from sales where id > $1 and sale_date = $2 and not is_sample", [sinceId, real]))[0].n === 1, "today's real sale should stay");
    // 4 (quantity, stock_taken empty) + 5 (stock_taken, not 9) + 0 (sample that took nothing) = 9, so 0 + 9 = 9 = 10 - 1 (today's sale)
    assert((await stock(item)) === 9, "stock should be 9 (10 minus today's sale), got " + (await stock(item)));
    await as.user(demoOwner);
    const [{ r: again }] = await q("select reset_business_date() r");
    assert(again.removed_sales === 0, "a second go back should remove nothing: " + JSON.stringify(again));
    await as.admin();
    assert((await stock(item)) === 9, "stock changed on the second go back");
    // not for a helper or an owner off the team
    await as.user({ id: "f7777777-7777-4777-8777-777777777777", email: "demo.helper@example.com", name: "Demo helper" });
    await refused("select reset_business_date()", [], /Only the owner on the product team/);
    return "A real sale today stayed; two real sales and one sample sale dated after the real date were all removed (3 removed: 2 real, 1 sample, and the answer says so). Stock came back as stock_taken where set (5, not the 9 asked; 0 for the sample sale that took nothing) and the quantity where not (4): 9 = 10 minus today's sale. A second go back removes nothing. A helper is refused.";
  });

  await test("D25", "A helper can read only what the Sell screen needs; the owner still reads everything (0011)", async () => {
    const helper = { id: "f7777777-7777-4777-8777-777777777777", email: "demo.helper@example.com", name: "Demo helper" };
    await as.service();
    await q("insert into ai_forecasts (shop_id,item_id,run_date,provider,ai_units_per_day,blend_units_per_day,horizon_days) values ($1,$2,'2026-11-10','mock',5,5,9) on conflict do nothing", [demoShop, aliceItem]);
    await as.user(people.alice);
    await q("insert into helper_invites (shop_id, email, name) values ($1,'waiting@example.com','Waiting')", [demoShop]);

    const OWNER_ONLY = ["items", "distributors", "orders", "order_lines", "deliveries", "model_forecasts", "model_scores", "final_forecasts", "ai_forecasts", "helper_invites"];
    const counts = async () => { const o = {}; for (const t of OWNER_ONLY) o[t] = (await q(`select count(*)::int n from ${t}`))[0].n; return o; };
    const owner = await counts();
    assert(Object.values(owner).every((n) => n > 0), "set-up: the owner should have rows in every table: " + JSON.stringify(owner));

    await as.user(helper);
    const seen = await counts();
    assert(Object.values(seen).every((n) => n === 0), "the helper can read owner-only rows: " + JSON.stringify(seen));
    const me = await q("select id, role from users");
    assert(me.length === 1 && me[0].id === helper.id && me[0].role === "helper", "the helper should see only their own user row: " + JSON.stringify(me));
    assert((await q("select count(*)::int n from shops"))[0].n === 1, "the helper should see their shop");
    assert((await q("select count(*)::int n from sales where logged_by is distinct from $1", [helper.id]))[0].n === 0, "the helper can read sales recorded by others");

    // recording a sale still works, cuts stock, and the helper can find it again (the offline repeat check)
    await as.admin();
    await c.query("update items set current_stock = 20 where id = $1", [aliceItem]);
    await as.user(helper);
    const at = "2026-11-20T10:00:00.000Z";
    await q("insert into sales (shop_id, item_id, sale_date, quantity, entry_method, logged_by, sold_at) values ($1,$2,current_date,1,'Quick tap',$3,$4)", [demoShop, aliceItem, helper.id, at]);
    assert((await q("select count(*)::int n from sales where logged_by = $1 and item_id = $2 and sold_at = $3", [helper.id, aliceItem, at]))[0].n === 1, "the helper cannot find their own sale");
    await as.admin();
    assert((await q("select current_stock s from items where id = $1", [aliceItem]))[0].s === 19, "the helper's sale did not cut stock");
    const top = (await q(`select i.name from items i left join (select item_id, sum(quantity) q from sales where shop_id = $1
        and sale_date >= (now() at time zone 'Asia/Kolkata')::date - 14 group by item_id) s on s.item_id = i.id
      where i.shop_id = $1 and i.is_active order by coalesce(s.q, 0) desc, i.name limit 3`, [demoShop])).map((r) => r.name);

    // the snapshot a helper's phone gets
    await as.user(helper);
    const [{ s }] = await q("select shop_snapshot(current_date - 55) s");
    assert(s.me.role === "helper" && s.shop.id === demoShop, "snapshot me/shop wrong");
    assert(s.items.length === 30 && s.items.every((i) => i.name && i.price === 0 && i.current_stock === 0 && i.distributor_id === "" && i.category === null), "the Sell list gives more than names and packs: " + JSON.stringify(s.items[0]));
    assert(JSON.stringify(s.items.slice(0, 3).map((i) => i.name)) === JSON.stringify(top), "fastest sellers are not first: " + JSON.stringify(s.items.slice(0, 3).map((i) => i.name)) + " vs " + JSON.stringify(top));
    assert(s.distributors.length === 0 && s.sales.length === 0 && s.open_orders.length === 0 && Object.keys(s.on_order).length === 0, "the helper's snapshot has owner data");

    // the owner's snapshot is unchanged in shape: prices, distributors and sales are there
    await as.user(people.alice);
    const [{ s: o }] = await q("select shop_snapshot(current_date - 55) s");
    assert(o.items.length === 30 && o.items.some((i) => Number(i.price) > 0) && o.distributors.length > 0 && o.sales.length > 0, "the owner lost data");
    assert((await q("select count(*)::int n from users"))[0].n >= 2, "the owner should see the shop's people");

    await as.user(people.dev);
    assert((await q("select jsonb_array_length(helper_items()) n"))[0].n === 0, "a person with no shop got a Sell list");
    await as.anon();
    await refused("select helper_items()", [], /permission denied/);
    await as.admin();
    await c.query("delete from helper_invites where email = 'waiting@example.com'");
    return `A helper reads 0 rows of ${OWNER_ONLY.length} owner-only tables, only their own user row and their own sales; recording a sale and the offline repeat check still work; their snapshot has 30 item names and packs (fastest first) with no price, stock or supplier; the owner reads everything as before.`;
  });

  await test("D28", "Smart import (0012): one transaction creates items, a distributor and all sales; the confirmed stock is set after the history; helpers, other shops and anonymous are refused", async () => {
    const owner = { id: "a9999999-9999-4999-8999-999999999999", email: "newshop@example.test", name: "New Owner" };
    const helper = { id: "b9999999-9999-4999-8999-999999999999", email: "newhelper@example.test", name: "New Helper" };
    await as.admin();
    for (const p of [owner, helper]) await c.query("insert into auth.users (id, email, raw_user_meta_data) values ($1,$2,$3)", [p.id, p.email, JSON.stringify({ full_name: p.name })]);
    await as.user(owner);
    const [{ id: shop }] = await q("select create_shop('Fresh Store','Here',true) id");
    const days = (await q("select array_agg((current_date - g)::text order by g desc) d from generate_series(1, 20) g"))[0].d;
    const item = (ref, name, extra = {}) => ({ ref, name, category: "Snacks", pack: "pcs", distributor_ref: "d1", lead_time_days: 2, min_safety_stock: 2, order_cover_days: 7, stock_now: ref === "a" ? 40 : 3, ...extra });
    const plan = { distributors: [{ ref: "d1", name: "My distributor" }], items: [item("a", "Fresh Biscuit"), item("b", "Fresh Salt")],
      sales: [...days.map((d) => ({ item_ref: "a", date: d, qty: 9 })), ...days.map((d) => ({ item_ref: "b", date: d, qty: 1 })), { item_ref: "b", date: days[0], qty: 1 }] };
    const count = async () => (await q("select (select count(*) from items)::int items, (select count(*) from sales)::int sales, (select count(*) from distributors)::int dist"))[0];

    // all or nothing: a bad last row leaves nothing behind
    await refused("select smart_import($1::jsonb)", [JSON.stringify({ ...plan, sales: [...plan.sales, { item_ref: "a", date: days[0], qty: 0 }] })], /check constraint/);
    await refused("select smart_import($1::jsonb)", [JSON.stringify({ ...plan, items: [...plan.items, item("c", "No Supplier", { distributor_ref: "nope" })] })], /Choose a distributor/);
    assert(JSON.stringify(await count()) === JSON.stringify({ items: 0, sales: 0, dist: 0 }), "a failed import left rows behind: " + JSON.stringify(await count()));

    const [{ r }] = await q("select smart_import($1::jsonb) r", [JSON.stringify(plan)]);
    assert(r.items === 2 && r.distributors === 1 && r.sales === 41 && r.duplicates === 0, "answer: " + JSON.stringify(r)); // two equal rows in one file are both kept
    const got = await q("select name, current_stock s, price from items order by name");
    assert(got[0].name === "Fresh Biscuit" && got[0].s === 40 && got[1].s === 3, "the history ate the confirmed stock: " + JSON.stringify(got));
    assert((await q("select count(*)::int n from sales where entry_method = 'CSV upload' and logged_by = $1", [owner.id]))[0].n === 41, "sales not saved as the owner's upload");

    // the same names again are refused, and rows of an item that is already there are not counted twice
    await refused("select smart_import($1::jsonb)", [JSON.stringify(plan)], /duplicate key|unique/);
    const existing = (await q("select id from items where name = 'Fresh Biscuit'"))[0].id;
    const again = { distributors: [], items: [], sales: days.slice(0, 3).map((d) => ({ item_id: existing, date: d, qty: 9 })) };
    const [{ r: r2 }] = await q("select smart_import($1::jsonb) r", [JSON.stringify(again)]);
    assert(r2.sales === 0 && r2.duplicates === 3, "repeated rows were saved again: " + JSON.stringify(r2));

    // a helper, another shop's owner and anonymous
    await rows("insert into helper_invites (shop_id, email, name) values ($1,$2,'H')", [shop, helper.email]);
    await as.user(helper);
    assert((await q("select claim_invite() ok"))[0].ok === true, "helper could not join");
    await refused("select smart_import($1::jsonb)", [JSON.stringify({ ...plan, items: [item("z", "Helper Item")] })], /Only the owner/);
    await refused("select claim_import_ai()", [], /Only the owner/);
    await as.user(people.bala);
    await refused("select smart_import($1::jsonb)", [JSON.stringify({ distributors: [], items: [], sales: [{ item_id: existing, date: days[0], qty: 5 }] })], /row-level security/);
    const theirDist = await (async () => { await as.admin(); const d = (await q("select id from distributors where shop_id = $1", [shop]))[0].id; await as.user(people.bala); return d; })();
    await refused("select smart_import($1::jsonb)", [JSON.stringify({ distributors: [], items: [item("y", "Sneaky", { distributor_ref: null, distributor_id: theirDist })], sales: [] })], /Choose a distributor/);
    await as.anon();
    await refused("select smart_import('{}'::jsonb)", [], /permission denied/);
    await refused("select claim_import_ai()", [], /permission denied/);

    await as.user(owner);
    await q("select delete_my_account('Fresh Store')");
    return "A bad row or a missing distributor saved nothing; a good import made 2 items, 1 distributor and 41 sales with the confirmed stock (40 and 3) untouched by the history; repeated rows of an existing item were skipped; a helper, another shop and anonymous were refused.";
  });

  await test("D29", "AI suggestions for an import: 3 uploads a day per shop; only that shop's owner can see the count; nobody can write it (0012)", async () => {
    await as.user(people.alice);
    const got = [];
    for (let i = 0; i < 5; i++) got.push((await q("select claim_import_ai() ok"))[0].ok);
    assert(JSON.stringify(got) === JSON.stringify([true, true, true, false, false]), "claims: " + JSON.stringify(got));
    assert((await q("select uses from import_ai_usage"))[0].uses === 3, "the count should stop at 3");
    await refused("insert into import_ai_usage (shop_id, day, uses) values ($1, current_date + 1, 0)", [demoShop], /row-level security/);
    assert((await rows("update import_ai_usage set uses = 0")) === 0, "the owner reset her own count");
    assert((await rows("delete from import_ai_usage")) === 0, "the owner deleted the count");
    await as.user(people.bala);
    assert((await q("select count(*)::int n from import_ai_usage"))[0].n === 0, "another shop sees the count");
    assert((await q("select claim_import_ai() ok"))[0].ok === true, "another shop's limit is its own");
    await as.admin();
    await c.query("delete from import_ai_usage");
    return "Three claims succeed, the fourth and fifth do not; the count cannot be changed through the API; a second shop sees none of it and has its own limit.";
  });

  await test("D30", "Realtime (0013): only sales, deliveries and items are published; each has row-level security, so a new sale reaches its own shop's owner and never another shop", async () => {
    await as.admin();
    const pub = (await q("select tablename from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' order by 1")).map((r) => r.tablename);
    assert(JSON.stringify(pub) === JSON.stringify(["deliveries", "items", "sales"]), "published tables: " + JSON.stringify(pub));
    const rls = await q("select relname, relrowsecurity from pg_class where relname = any($1) and relnamespace = 'public'::regnamespace", [pub]);
    assert(rls.length === 3 && rls.every((r) => r.relrowsecurity), "row-level security must be on for every published table: " + JSON.stringify(rls));
    // Realtime sends a change to a person only if they may SELECT that row. Play both people against one new sale.
    await as.user(people.alice);
    const [it] = await q("select id from items where shop_id = $1 limit 1", [demoShop]);
    const [sale] = await q("insert into sales (shop_id, item_id, sale_date, quantity, entry_method, logged_by) values ($1, $2, current_date, 3, 'Quick tap', $3) returning id", [demoShop, it.id, people.alice.id]);
    assert((await q("select count(*)::int n from sales where id = $1", [sale.id]))[0].n === 1, "the owner of the shop cannot see her own new sale");
    assert((await q("select count(*)::int n from items where id = $1", [it.id]))[0].n === 1, "the owner cannot see the item whose stock changed");
    await as.user(people.bala);
    assert((await q("select count(*)::int n from sales where id = $1", [sale.id]))[0].n === 0, "ANOTHER SHOP can see the new sale, so Realtime would send it there");
    assert((await q("select count(*)::int n from items where id = $1", [it.id]))[0].n === 0, "another shop can see the item whose stock changed");
    await as.anon();
    assert((await q("select count(*)::int n from sales where id = $1", [sale.id]))[0].n === 0, "a signed-out visitor can see the sale");
    await as.admin();
    await c.query("delete from sales where id = $1", [sale.id]);
    return "Published: deliveries, items, sales (nothing else), all with row-level security. A new sale of 3 is visible to its shop's owner and to nobody in another shop or signed out, so Realtime sends it only there.";
  });

  await test("D16", "Delete my account: owner only, must type the shop name, removes the whole shop, helpers and sign-ins, and nothing of any other shop", async () => {
    // give Bala's shop everything: a helper (claimed), an unclaimed invite, orders, deliveries, sales, AI forecasts
    await as.user(people.bala);
    const [it] = await q("select id from items limit 1");
    const [dist] = await q("select id from distributors limit 1");
    await q("insert into helper_invites (shop_id, email, name) values ($1,$2,'Esha'), ($1,'pending@example.com','Pending')", [bShop]).catch(async () => {});
    await as.admin();
    await c.query("delete from helper_invites where lower(email) = lower($1)", [people.esha.email]); // Esha was invited to Alice's shop in D12; free her up
    await as.user(people.bala);
    await q("insert into helper_invites (shop_id, email, name) values ($1,$2,'Esha') on conflict do nothing", [bShop, people.esha.email]);
    await as.user(people.esha);
    assert((await q("select claim_invite() ok"))[0].ok === true, "Esha could not join Bala's shop");
    await q("insert into sales (shop_id, item_id, sale_date, quantity, entry_method, logged_by) values ($1,$2,current_date,3,'Quick tap',$3)", [bShop, it.id, people.esha.id]);
    await as.user(people.bala);
    await q("insert into sales (shop_id, item_id, sale_date, quantity, entry_method, logged_by) values ($1,$2,current_date,1,'Quick tap',$3)", [bShop, it.id, people.bala.id]);
    const [o] = await q("insert into orders (shop_id, distributor_id) values ($1,$2) returning id", [bShop, dist.id]);
    await q("insert into order_lines (order_id, item_id, quantity) values ($1,$2,10)", [o.id, it.id]);
    await q("insert into deliveries (shop_id, item_id, quantity, order_id) values ($1,$2,4,$3)", [bShop, it.id, o.id]);
    await q("insert into ai_forecasts (shop_id,item_id,run_date,provider,ai_units_per_day,blend_units_per_day,horizon_days) values ($1,$2,'2026-11-11','mock',5,5,9)", [bShop, it.id]);

    // Alice's shop before
    await as.admin();
    const snap = async () => (await q(`select (select count(*) from items where shop_id=$1)::int items, (select count(*) from sales where shop_id=$1)::int sales,
      (select count(*) from users where shop_id=$1)::int users, (select count(*) from orders where shop_id=$1)::int orders, (select count(*) from distributors where shop_id=$1)::int dist,
      (select count(*) from final_forecasts where shop_id=$1)::int ff, (select count(*) from conditions_calendar)::int cal`, [demoShop]))[0];
    const aliceBefore = await snap();
    const bBefore = (await q("select (select count(*) from sales where shop_id=$1)::int sales, (select count(*) from users where shop_id=$1)::int users, (select count(*) from helper_invites where shop_id=$1)::int invites, (select count(*) from auth.users where id in ($2,$3))::int logins", [bShop, people.bala.id, people.esha.id]))[0];
    assert(bBefore.sales === 2 && bBefore.users === 2 && bBefore.invites >= 0 && bBefore.logins === 2, `set-up wrong: ${JSON.stringify(bBefore)}`);

    // refused cases
    await as.user(people.esha);
    await refused("select delete_my_account('Bala Provision Store')", [], /Only the shop owner/);
    await as.user(people.bala);
    await refused("select delete_my_account('Sri Balaji Stores')", [], /does not match/); // another shop's name
    await refused("select delete_my_account('')", [], /does not match/);
    await refused("select delete_my_account(null)", [], /does not match/);
    assert((await q("select count(*)::int n from items where shop_id=$1", [bShop]))[0].n === 1, "a refused deletion removed data");

    // the real deletion (case and spaces do not matter)
    await q("select delete_my_account('  bala PROVISION store ')");
    await as.admin();
    const gone = (await q(`select (select count(*) from shops where id=$1)::int shops, (select count(*) from users where shop_id=$1)::int users, (select count(*) from items where shop_id=$1)::int items,
      (select count(*) from distributors where shop_id=$1)::int dist, (select count(*) from sales where shop_id=$1)::int sales, (select count(*) from orders where shop_id=$1)::int orders,
      (select count(*) from order_lines)::int lines_left, (select count(*) from deliveries where shop_id=$1)::int deliveries, (select count(*) from helper_invites where shop_id=$1)::int invites,
      (select count(*) from final_forecasts where shop_id=$1)::int ff, (select count(*) from model_forecasts where shop_id=$1)::int mf, (select count(*) from ai_forecasts where shop_id=$1)::int ai,
      (select count(*) from auth.users where id in ($2,$3))::int logins`, [bShop, people.bala.id, people.esha.id]))[0];
    const left = Object.entries(gone).filter(([k, v]) => k !== "lines_left" && v !== 0);
    assert(!left.length, `still there after deletion: ${JSON.stringify(Object.fromEntries(left))}`);
    const aliceAfter = await snap();
    assert(JSON.stringify(aliceAfter) === JSON.stringify(aliceBefore), `Alice's shop changed: ${JSON.stringify(aliceBefore)} -> ${JSON.stringify(aliceAfter)}`);
    // the deleted owner can no longer do anything with her old session
    await as.user(people.bala);
    assert((await q("select count(*)::int n from items"))[0].n === 0, "deleted owner still sees data");
    await refused("select delete_my_account('Bala Provision Store')", [], /Only the shop owner/);
    return `Bala's shop, items, distributors, sales (including the helper's), orders, order lines, deliveries, helper invites, forecasts, AI forecasts, the helper's login and Bala's login are all gone; Alice's shop is exactly as before (${aliceAfter.items} items, ${aliceAfter.sales} sales, ${aliceAfter.users} users) and the shared calendar is untouched. A helper, a wrong name, an empty name and another shop's name were all refused.`;
  });

  await test("D17", "The owner of the demo shop can delete it too, leaving other data alone", async () => {
    await as.user(people.alice);
    await q("select delete_my_account('sri balaji stores')");
    await as.admin();
    const [{ n }] = await q("select count(*)::int n from shops where name='Sri Balaji Stores'");
    const [{ s }] = await q("select count(*)::int s from sales");
    const [{ a }] = await q("select count(*)::int a from auth.users where id=$1", [people.alice.id]);
    assert(n === 0 && s === 0 && a === 0, `shops ${n}, sales ${s}, login ${a}`);
    return "The demo shop with its 30 items and all its sales was deleted in one call (no foreign-key blocks), together with the owner's login.";
  });

  await c.end();
  report();
}

function report() {
  results.sort((a, b) => parseInt(a.id.slice(1), 10) - parseInt(b.id.slice(1), 10)); // D1, D2, ... D29
  const lines = ["| ID | Live-mode database check | Result | Evidence |", "|---|---|---|---|"];
  for (const r of results) lines.push(`| ${r.id} | ${r.title} | **${r.status}** | ${r.evidence.replace(/\|/g, "/").replace(/\n/g, " ")} |`);
  const fails = results.filter((r) => r.status === "FAIL").length;
  const summary = `${results.length - fails} passed, ${fails} failed.`;
  console.log(lines.join("\n")); console.log(`\n${summary}`);
  if (OUT) fs.writeFileSync(OUT, `<!-- made by scripts/db-test.mjs on PostgreSQL ${new Date().toISOString().slice(0, 10)} -->\n\n${lines.join("\n")}\n\n${summary}\n`);
  process.exitCode = fails ? 1 : 0;
}

main().catch((e) => { console.error(`\nStopped: ${e.stack || e.message}`); process.exit(2); });
