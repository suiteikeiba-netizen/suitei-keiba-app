-- 既存データを消さずに、開催日とレースIDの検索を速くする。
-- Supabase の SQL Editor でこのファイルだけを実行する。

create index if not exists race_entries_date_idx on public.race_entries (date);
create index if not exists race_entries_date_id_idx on public.race_entries (date, id);

create index if not exists upcoming_races_race_id_idx on public.upcoming_races (race_id);
create index if not exists upcoming_races_race_horse_idx on public.upcoming_races (race_id, horse_number);

create index if not exists race_comments_race_created_idx on public.race_comments (race_id, created_at);
