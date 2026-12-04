-- 発走前に固定した AI 推奨印と注目馬10選。
-- 2026-12-01 以降の回収率実績。--cleanup は実行日から5年より古い行だけ消す。
-- Supabase の SQL Editor でこのファイルを実行してください。

create table if not exists public.ai_mark_logs (
  id text primary key,
  kind text not null,
  race_date date not null,
  payload jsonb not null default '{}'::jsonb,
  frozen_at timestamptz not null default now()
);

create index if not exists ai_mark_logs_race_date_idx on public.ai_mark_logs (race_date);

alter table public.ai_mark_logs enable row level security;

drop policy if exists "public can read ai mark logs" on public.ai_mark_logs;
create policy "public can read ai mark logs"
  on public.ai_mark_logs
  for select
  to anon, authenticated
  using (true);

grant select on table public.ai_mark_logs to anon, authenticated;
grant select, insert, update, delete on table public.ai_mark_logs to service_role;
