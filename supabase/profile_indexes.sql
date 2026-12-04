-- 騎手別・コース別の過去5年集計を速くする。SQL Editor で実行してください。
-- 既存の jockey / course インデックスはそのまま使えます。こちらは日付の絞り込みを足します。

create index if not exists race_entries_jockey_date_idx
  on public.race_entries (jockey, date);

create index if not exists race_entries_course_date_idx
  on public.race_entries (venue, surface, distance, date);
