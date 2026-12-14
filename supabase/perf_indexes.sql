-- 出走表・AI評価ページのPIT過去成績集計を高速化する複合インデックス
-- Supabase SQL Editor で実行してください（既存データは一切変更しません）。

-- 1. 馬別過去走取得（loadStarts / attachHorseForm のフルテーブルスキャン＆statement timeout解消）
create index if not exists race_entries_horse_date_idx
  on public.race_entries (horse, date desc);

-- 2. 騎手×競馬場×芝ダート×日付（stat-context loadJockeysBatch 高速化）
create index if not exists race_entries_jockey_venue_surface_date_idx
  on public.race_entries (jockey, venue, surface, date desc);

-- 3. 調教師×競馬場×芝ダート×日付（stat-context loadTrainersBatch 高速化）
create index if not exists race_entries_trainer_venue_surface_date_idx
  on public.race_entries (trainer, venue, surface, date desc);

-- 4. 種牡馬×競馬場×芝ダート×日付（stat-context loadSiresBatch 高速化）
create index if not exists race_entries_sire_venue_surface_date_idx
  on public.race_entries (sire, venue, surface, date desc);

-- 5. 母父×競馬場×芝ダート×日付（stat-context loadBroodmaresBatch 高速化）
create index if not exists race_entries_broodmare_venue_surface_date_idx
  on public.race_entries (broodmare_sire, venue, surface, date desc);

-- 6. 基準指数・コースRPCI集計用（loadPodium / loadCourseRpci 高速化）
create index if not exists race_entries_venue_surface_dist_class_date_idx
  on public.race_entries (venue, surface, distance, race_class, date desc);
