-- AI競馬予想エンジン（翠蹄）用：モデル管理・AIレース波乱度予測・AI出走馬勝率/期待値テーブル
-- Supabase の SQL Editor でこのファイルを実行してください。
-- 既存の race_entries / upcoming_races / ai_mark_logs は一切変更・削除しません。

create table if not exists public.ai_model_runs (
  model_version text primary key,
  algorithm text not null,
  role text not null, -- 'win_probability' | 'upset_prediction'
  is_active boolean not null default false,
  feature_version text not null,
  calibration_version text not null,
  training_started_at timestamptz,
  training_completed_at timestamptz,
  train_date_min date,
  train_date_max date,
  valid_date_min date,
  valid_date_max date,
  calib_date_min date,
  calib_date_max date,
  test_date_min date,
  test_date_max date,
  metrics jsonb not null default '{}'::jsonb,
  config jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists ai_model_runs_role_active_idx
  on public.ai_model_runs (role, is_active);

alter table public.ai_model_runs enable row level security;

drop policy if exists "public can read ai model runs" on public.ai_model_runs;
create policy "public can read ai model runs"
  on public.ai_model_runs
  for select
  to anon, authenticated
  using (true);

grant select on table public.ai_model_runs to anon, authenticated;
grant select, insert, update, delete on table public.ai_model_runs to service_role;


create table if not exists public.ai_race_predictions (
  race_id text primary key, -- YYYY-MM-DD|競馬場|レース番号 (upcoming_races.race_id と一致)
  race_key text not null,
  race_date date not null,
  venue text not null,
  race_no integer not null,
  model_version text not null,
  upset_model_version text not null,
  prob_fav1_loses double precision not null,
  prob_upset_top3 double precision not null,
  upset_score double precision not null,
  upset_tier text not null, -- '低波乱' | '中波乱' | '高波乱'
  race_uncertainty double precision not null,
  has_market_odds boolean not null default false,
  top_win_gap double precision not null default 0,
  horse_count integer not null,
  metadata jsonb not null default '{}'::jsonb,
  predicted_at timestamptz not null default now()
);

create index if not exists ai_race_predictions_date_idx
  on public.ai_race_predictions (race_date, venue, race_no);

alter table public.ai_race_predictions enable row level security;

drop policy if exists "public can read ai race predictions" on public.ai_race_predictions;
create policy "public can read ai race predictions"
  on public.ai_race_predictions
  for select
  to anon, authenticated
  using (true);

grant select on table public.ai_race_predictions to anon, authenticated;
grant select, insert, update, delete on table public.ai_race_predictions to service_role;


create table if not exists public.ai_horse_predictions (
  id text primary key, -- YYYY-MM-DD|競馬場|レース番号-馬番 (upcoming_races.id と一致)
  race_id text not null,
  race_key text not null,
  race_date date not null,
  horse_number integer not null,
  horse text not null,
  is_scratched boolean not null default false,
  model_version text not null,
  calibration_version text not null,
  ai_win_prob double precision not null,
  ai_win_prob_raw double precision not null,
  ai_win_rank integer,
  ai_top2_prob_gap double precision,
  ai_prob_diff_from_top double precision,
  ai_prediction_confidence double precision,
  suitei_base_score double precision,
  win_odds double precision,
  market_implied_prob double precision,
  market_implied_prob_norm double precision,
  expected_roi double precision,
  expected_edge double precision,
  prob_edge double precision,
  ai_ev_rank integer,
  ev_computable boolean not null default false,
  predicted_at timestamptz not null default now()
);

create index if not exists ai_horse_predictions_race_idx
  on public.ai_horse_predictions (race_id, horse_number);
create index if not exists ai_horse_predictions_date_ev_idx
  on public.ai_horse_predictions (race_date, expected_roi desc);

alter table public.ai_horse_predictions enable row level security;

drop policy if exists "public can read ai horse predictions" on public.ai_horse_predictions;
create policy "public can read ai horse predictions"
  on public.ai_horse_predictions
  for select
  to anon, authenticated
  using (true);

grant select on table public.ai_horse_predictions to anon, authenticated;
grant select, insert, update, delete on table public.ai_horse_predictions to service_role;
