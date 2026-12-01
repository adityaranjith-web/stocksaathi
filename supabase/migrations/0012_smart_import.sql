-- 0012: Smart import. A shop's first sales file can set up its items (feature for B16).
-- Run after 0001 to 0011 in the Supabase SQL editor. It only adds things, so the app that is live now is not affected.
--
-- 1. smart_import(): creates the new distributors and items and saves all the sales in ONE transaction.
--    Every sale takes stock down (on_sale trigger), so the new items start at 0, the history is saved, and only then is
--    the stock set to what the owner counted on the shelf.
-- 2. import_ai_usage and claim_import_ai(): a shop may ask the AI for item details at most 3 times a day.

create table if not exists import_ai_usage (
  shop_id uuid not null references shops(id) on delete cascade,
  day date not null,
  uses int not null default 0,
  primary key (shop_id, day)
);
alter table import_ai_usage enable row level security;
-- the owner may see the count; nobody writes it directly (only claim_import_ai does)
create policy "owner reads ai usage" on import_ai_usage for select using (shop_id = (select my_shop()) and (select i_am_owner()));

create or replace function claim_import_ai() returns boolean
language plpgsql security definer set search_path = public as $$
declare
  v_day date := (now() at time zone 'Asia/Kolkata')::date;
  v_uses int;
begin
  if not i_am_owner() then raise exception 'Only the owner can do this.'; end if;
  insert into import_ai_usage (shop_id, day, uses) values (my_shop(), v_day, 1)
    on conflict (shop_id, day) do update set uses = import_ai_usage.uses + 1 where import_ai_usage.uses < 3
    returning uses into v_uses;
  return v_uses is not null; -- null: today's 3 are used up
end $$;
revoke execute on function claim_import_ai() from public, anon;
grant execute on function claim_import_ai() to authenticated;

-- p = { distributors: [{ref, name}],
--       items: [{ref, name, category, pack, distributor_id | distributor_ref, lead_time_days, min_safety_stock,
--                order_cover_days, stock_now}],
--       sales: [{item_ref | item_id, date, qty}] }
-- Runs with the CALLER's rights ("security invoker"), so row-level security applies to every row it writes.
create or replace function smart_import(p jsonb) returns jsonb
language plpgsql security invoker set search_path = public as $$
declare
  v_shop uuid := my_shop();
  v_distributors jsonb := '{}'::jsonb; -- ref -> new id
  v_items jsonb := '{}'::jsonb;        -- ref -> new id
  v_row jsonb;
  v_id uuid;
  v_dist uuid;
  v_total int := coalesce(jsonb_array_length(p -> 'sales'), 0);
  v_saved int := 0;
begin
  if v_shop is null or not i_am_owner() then raise exception 'Only the owner can do this.'; end if;
  if coalesce(jsonb_array_length(p -> 'items'), 0) > 200 then raise exception 'At most 200 new items in one upload.'; end if;
  if v_total > 50000 then raise exception 'The file has too many rows. Please split it.'; end if;

  for v_row in select * from jsonb_array_elements(coalesce(p -> 'distributors', '[]'::jsonb)) loop
    insert into distributors (shop_id, name) values (v_shop, v_row ->> 'name') returning id into v_id;
    v_distributors := v_distributors || jsonb_build_object(v_row ->> 'ref', v_id);
  end loop;

  for v_row in select * from jsonb_array_elements(coalesce(p -> 'items', '[]'::jsonb)) loop
    v_dist := coalesce((v_row ->> 'distributor_id')::uuid, (v_distributors ->> (v_row ->> 'distributor_ref'))::uuid);
    if v_dist is null or not exists (select 1 from distributors d where d.id = v_dist and d.shop_id = v_shop) then
      raise exception 'Choose a distributor for every item.';
    end if;
    insert into items (shop_id, distributor_id, name, category, pack, price, current_stock, lead_time_days, min_safety_stock, order_cover_days)
      values (v_shop, v_dist, v_row ->> 'name', v_row ->> 'category', v_row ->> 'pack', 0, 0,
              (v_row ->> 'lead_time_days')::int, (v_row ->> 'min_safety_stock')::int, (v_row ->> 'order_cover_days')::int)
      returning id into v_id;
    v_items := v_items || jsonb_build_object(v_row ->> 'ref', v_id);
  end loop;

  -- all the sales. As with a normal upload, a row an earlier upload already saved (same item, date, quantity) is skipped.
  with incoming as (
    select coalesce((e.value ->> 'item_id')::uuid, (v_items ->> (e.value ->> 'item_ref'))::uuid) as item_id,
           (e.value ->> 'date')::date as d, (e.value ->> 'qty')::int as q, e.ordinality as n
    from jsonb_array_elements(coalesce(p -> 'sales', '[]'::jsonb)) with ordinality e
  ), numbered as (
    select item_id, d, q, row_number() over (partition by item_id, d, q order by n) as copy from incoming
  ), saved as (
    select s.item_id, s.sale_date, s.quantity, count(*) as copies from sales s
    where s.shop_id = v_shop and s.entry_method = 'CSV upload' and s.item_id in (select item_id from incoming)
    group by s.item_id, s.sale_date, s.quantity
  )
  insert into sales (shop_id, item_id, sale_date, quantity, entry_method, logged_by)
    select v_shop, x.item_id, x.d, x.q, 'CSV upload', auth.uid()
    from numbered x left join saved s on s.item_id = x.item_id and s.sale_date = x.d and s.quantity = x.q
    where x.copy > coalesce(s.copies, 0);
  get diagnostics v_saved = row_count;

  -- the shelf count the owner confirmed, set AFTER the history so the history cannot eat it
  update items i set current_stock = (r.value ->> 'stock_now')::int
    from jsonb_array_elements(coalesce(p -> 'items', '[]'::jsonb)) r
    where i.id = (v_items ->> (r.value ->> 'ref'))::uuid and i.shop_id = v_shop;

  return jsonb_build_object(
    'items', (select count(*) from jsonb_object_keys(v_items)),
    'distributors', (select count(*) from jsonb_object_keys(v_distributors)),
    'sales', v_saved,
    'duplicates', v_total - v_saved);
end $$;
revoke execute on function smart_import(jsonb) from public, anon;
grant execute on function smart_import(jsonb) to authenticated;
