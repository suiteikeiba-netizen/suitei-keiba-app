-- 確定払戻を upcoming_races に追加する。既存の列は変更しない。
-- Supabase の SQL Editor でこのファイルを実行してください。
-- 未確定のレースは NULL のままです。

alter table public.upcoming_races
  add column if not exists payouts jsonb default null;

comment on column public.upcoming_races.payouts is
  '確定払戻。未確定は NULL。{"tickets":[{"type":"単勝","combo":"1","payout":320,"popularity":1}]}。payout は100円あたりの円。';

grant select (payouts) on table public.upcoming_races to anon, authenticated;
grant select (payouts), update (payouts) on table public.upcoming_races to service_role;
