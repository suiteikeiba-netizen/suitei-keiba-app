-- 検索を速くするための索引。既存の行は消さない。
-- Supabase の SQL Editor に、このファイルの中身を貼り付けて Run する。
-- 同じ索引がすでにあれば何もしない。

create index if not exists race_entries_date_idx
  on public.race_entries (date);

create index if not exists race_entries_date_id_idx
  on public.race_entries (date, id);

create index if not exists race_entries_course_idx
  on public.race_entries (venue, surface, distance);

create index if not exists race_entries_date_course_idx
  on public.race_entries (date, venue, surface, distance);

create index if not exists race_entries_jockey_date_idx
  on public.race_entries (jockey, date);

create index if not exists race_entries_horse_date_idx
  on public.race_entries (horse, date);

create index if not exists race_entries_sire_date_idx
  on public.race_entries (sire, date);

create index if not exists race_payouts_date_idx
  on public.race_payouts (date);

create index if not exists upcoming_races_race_id_idx
  on public.upcoming_races (race_id);

create index if not exists upcoming_races_race_horse_idx
  on public.upcoming_races (race_id, horse_number);

create index if not exists race_comments_race_created_idx
  on public.race_comments (race_id, created_at);
