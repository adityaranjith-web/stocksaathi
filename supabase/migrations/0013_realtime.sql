-- 0013: Realtime for the owner's screens (Home, Stock, Reorder).
--
-- The screens listen for new sales, new deliveries and item changes (stock goes down with every sale) and reload their
-- data within a few seconds, so the owner sees what a helper recorded without pressing refresh.
--
-- Safety: Supabase Realtime sends a change only to a person whose row-level security lets them SELECT that row
-- (the same "read own" policies as every screen), so a change in another shop is never sent. The app also asks only for
-- its own shop (filter shop_id=eq.<shop>) and only for INSERT and UPDATE: Supabase does not check row-level security on
-- DELETE events, so the app does not listen for them (the screens still reload every 30 seconds and on focus).
--
-- Only these three tables are added. Safe to run twice.
do $$
declare t text;
begin
  -- Supabase always has this publication. A plain PostgreSQL (npm run db:test) does not, so it is made there.
  if not exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    create publication supabase_realtime;
  end if;
  foreach t in array array['sales', 'deliveries', 'items'] loop
    if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end $$;
