# 翠蹄（Suitei）AI競馬予想エンジン 本番運用ランブック

## 1. Python 環境構成
- **JRA-VAN DataLab 取込用 (`scripts/import_jravan.py`)**: `py -3-32`（32bit Python + pywin32 / JV-Link COM）
- **AI学習・推論用 (`ml/`)**: `ml\.venv\Scripts\python.exe`（64bit Python 3.12 + LightGBM + CatBoost + scikit-learn）
- 2つの環境は完全に分離されており、互いに干渉しません。

## 2. 自動運用フロー（`scripts/auto_update_jravan.ps1`）
| タイミング / モード | JRA-VAN 処理 | AI エンジン自動連携 |
|---|---|---|
| 金曜・土曜 12:05 (`saturday-card` / `sunday-card`) | 出馬表を `upcoming_races` へ登録 | `ml\predict_upcoming.py` を自動実行し Supabase `ai_*` テーブルを更新（オッズ未公開時は `upset_v1_no_odds` を自動選択） |
| 土日 8:00〜17:00 10分毎 (`weights`) | 馬体重・馬場・取消・最新単勝オッズを更新 | `ml\predict_upcoming.py` を自動実行し、最新オッズに基づく **AI期待値（`expected_roi`）** と波乱度を即時更新 |
| 土曜 18:00 (`saturday-results`) | 土曜確定成績・払戻を `race_entries` へ登録 | `ml\monitor_production.py` を実行し、実績勝率・回収率・波乱度的中状況を監査 |
| 日曜 18:00 (`sunday-results`) | 日曜確定成績・払戻を `race_entries` へ登録 | `ml\monitor_production.py` 実行後、`ml\retrain_pipeline.py --refresh-history` で週末結果を Parquet 学習履歴へ自動反映 |

## 3. 手動メンテナンス・継続的改善コマンド
- **最新予測の手動即時実行**:
  ```powershell
  ml\.venv\Scripts\python.exe -u ml\predict_upcoming.py
  ```
- **本番予測の事後監査（実績勝率・実回収率・ドリフト検知）**:
  ```powershell
  ml\.venv\Scripts\python.exe -u ml\monitor_production.py
  ```
- **差分履歴更新＋Challenger再学習＋Champion比較昇格判定**:
  ```powershell
  ml\.venv\Scripts\python.exe -u ml\retrain_pipeline.py --refresh-history --run-retrain
  ```
  ※ 昇格ゲート: 同一未接触 `Test` 評価において `challenger_log_loss < champion_log_loss` かつ `ROC-AUC` の有意な悪化がない場合のみ `is_active = true` として昇格します。

- **単体・結合テスト全実行**:
  ```powershell
  ml\.venv\Scripts\python.exe -m pytest -v ml\tests\
  ```

## 4. API エンドポイント（Vercel / Next.js）
- `GET /api/ai-predictions?part=models`: `ai_model_runs`（モデルバージョン・検証結果）
- `GET /api/ai-predictions?race=<race_id>`: 1レース分の波乱度＋全頭AI勝率・期待回収率
- `GET /api/ai-predictions?date=<YYYY-MM-DD>`: 指定開催日の全レース波乱度＋期待値上位候補
- `GET /api/card?part=race&race=<race_id>`: 既存出走表データに加え `aiPrediction` を併記返却
