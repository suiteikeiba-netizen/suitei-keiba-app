-- 馬連・馬単・3連複・3連単の確定払戻。既存の race_entries は消しません。
-- Supabase の SQL Editor でこのファイルを実行してください。
-- 実行後、scripts/import_jravan.py で成績を取り込み直すと払戻が入ります。

create table if not exists public.race_payouts (
  id text primary key,
  date date not null,
  quinella jsonb not null default '[]'::jsonb,
  exacta jsonb not null default '[]'::jsonb,
  trio jsonb not null default '[]'::jsonb,
  trifecta jsonb not null default '[]'::jsonb,
  scratches jsonb not null default '[]'::jsonb
);

comment on table public.race_payouts is 'レース単位の確定払戻。id は YYYY-MM-DD|場コード|レース番号。';
comment on column public.race_payouts.quinella is '馬連。[{"horses":[1,2],"payout":14560}]。payout は100円あたりの円。';
comment on column public.race_payouts.exacta is '馬単。horses は1着→2着の順。';
comment on column public.race_payouts.trio is '3連複。horses は3頭。順不同。';
comment on column public.race_payouts.trifecta is '3連単。horses は1着→2着→3着の順。';
comment on column public.race_payouts.scratches is '出走取消・発走除外・競走除外の馬。印の対象ならそのレースは集計しない。';

create index if not exists race_payouts_date_idx on public.race_payouts (date);

alter table public.race_payouts enable row level security;

drop policy if exists "public can read race payouts" on public.race_payouts;
create policy "public can read race payouts"
  on public.race_payouts
  for select
  to anon, authenticated
  using (true);

grant select on table public.race_payouts to anon, authenticated;
grant all on table public.race_payouts to service_role;
