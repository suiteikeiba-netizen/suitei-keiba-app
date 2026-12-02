-- 動作確認用の出馬表と取り込みテスト行だけ消す。本番のレース結果は対象外。
grant select, insert, update, delete on table public.upcoming_races to service_role;

delete from public.upcoming_races
where race_id like '2026-11-28|%'
   or race_id like '2026-11-29|%'
   or race_id like 'sample-%';

delete from public.race_entries
where id in (
  'JVTEST01', 'JVTEST02', 'JVTEST03', 'JVTEST04', 'JVTEST05',
  'JVTEST06', 'JVTEST07', 'JVTEST08', 'JVTEST09', 'JVTEST10'
);
