-- 出走表 part=board のコールド遅延対策用インデックス一括適用（既存行は変更しない）
-- Supabase Dashboard → SQL Editor にこのファイル全文を貼り付けて Run のみでよい。
-- すべて CREATE INDEX IF NOT EXISTS のため再実行しても安全。

-- 【1】upcoming_races：開催週レンジ＋馬番ソート（loadBoardMeetingIndex）
create index if not exists upcoming_races_race_id_idx
  on public.upcoming_races (race_id);

create index if not exists upcoming_races_race_horse_idx
  on public.upcoming_races (race_id, horse_number);

-- 【2】race_entries：開催日・検索（recent_meeting_indexes / search_indexes）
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

-- 【3】race_entries：PIT過去走・stat-context（perf_indexes）
create index if not exists race_entries_jockey_venue_surface_date_idx
  on public.race_entries (jockey, venue, surface, date desc);

create index if not exists race_entries_trainer_venue_surface_date_idx
  on public.race_entries (trainer, venue, surface, date desc);

create index if not exists race_entries_sire_venue_surface_date_idx
  on public.race_entries (sire, venue, surface, date desc);

create index if not exists race_entries_broodmare_venue_surface_date_idx
  on public.race_entries (broodmare_sire, venue, surface, date desc);

create index if not exists race_entries_venue_surface_dist_class_date_idx
  on public.race_entries (venue, surface, distance, race_class, date desc);

-- 【4】付随テーブル（出走表周辺の読み取り）
create index if not exists race_payouts_date_idx
  on public.race_payouts (date);

create index if not exists race_comments_race_created_idx
  on public.race_comments (race_id, created_at);

-- 統計情報更新（データは触らずプランナー最適化のみ）
analyze public.upcoming_races;
analyze public.race_entries;