-- 1) Keep-alive: Supabase pauses free projects after a week without activity.
--    A daily Vercel cron and a GitHub Action call public.keep_alive(), which
--    writes one timestamp row, so the project always has real database activity.
--    It touches nothing else and returns only the time of the ping.
create table if not exists public.keep_alive (
  id smallint primary key default 1 check (id = 1),
  last_ping timestamptz not null default now(),
  last_source text,
  pings bigint not null default 0
);
insert into public.keep_alive (id) values (1) on conflict (id) do nothing;
alter table public.keep_alive enable row level security;
revoke all on public.keep_alive from anon, authenticated;

create or replace function public.keep_alive(p_source text default 'unknown')
returns timestamptz
language sql
security definer
set search_path = ''
as $$
  update public.keep_alive
     set last_ping = now(), last_source = left(coalesce(p_source, 'unknown'), 20), pings = pings + 1
   where id = 1
  returning last_ping;
$$;
revoke all on function public.keep_alive(text) from public;
grant execute on function public.keep_alive(text) to anon, authenticated;

-- 2) Instant sync between devices: broadcast changes of the single app_state row
--    (its revision goes up on every save). Row level security still applies, so
--    only signed-in Admins receive the events.
do $$
begin
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'app_state') then
    alter publication supabase_realtime add table public.app_state;
  end if;
end $$;
