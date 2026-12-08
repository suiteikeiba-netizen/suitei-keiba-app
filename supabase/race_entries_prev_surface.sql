-- 既存の race_entries を消さずに、前走馬場種別（prev_surface）の列を追加します。
-- Supabase の SQL Editor にこのファイルを貼って Run してください。
-- すでに列がある場合は追加を飛ばします。

alter table public.race_entries add column if not exists prev_surface text;

comment on column public.race_entries.prev_surface is '前走の馬場種別（芝、ダート、障害）。初出走または不明は null。';
