"""
Phase 2: raw_race_entries.parquet から AI学習・検証用データセット (dataset.parquet) を構築し、
データ品質サマリを出力する。
"""

from __future__ import annotations

import json
import sys
import time
from pathlib import Path

import pandas as pd

ML_DIR = Path(__file__).resolve().parent
if str(ML_DIR) not in sys.path:
    sys.path.insert(0, str(ML_DIR))

from features import CATEGORICAL_FEATURES, FEATURE_COLUMNS, FEATURE_VERSION, POST_RACE_LEAK_COLUMNS, build_feature_dataframe
from training_benchmarks import BENCHMARKS_PATH

DATA_DIR = ML_DIR / "data"
RAW_PATH = DATA_DIR / "raw_race_entries.parquet"
OUT_PATH = DATA_DIR / "dataset.parquet"
SUMMARY_PATH = DATA_DIR / "dataset_summary.json"


def main() -> int:
    t0 = time.time()
    if not RAW_PATH.exists():
        raise FileNotFoundError(f"先に export_supabase.py を実行してください: {RAW_PATH}")

    raw = pd.read_parquet(RAW_PATH)
    print(f"生データ読込完了: {len(raw):,} 行")

    ds = build_feature_dataframe(raw, export_benchmarks_path=BENCHMARKS_PATH)
    ds.to_parquet(OUT_PATH, index=False)

    # リーク検査アサーション
    leak_overlap = set(FEATURE_COLUMNS) & set(POST_RACE_LEAK_COLUMNS)
    if leak_overlap:
        raise RuntimeError(f"特徴量にリーク列が混入しています: {leak_overlap}")

    has_prev = ds["prev1_date"] != ""
    bad_dates = int((ds.loc[has_prev, "prev1_date"] >= ds.loc[has_prev, "date"]).sum())
    if bad_dates > 0:
        raise RuntimeError(f"prev1_date >= date の時系列違反が {bad_dates} 件見つかりました。")

    summary = {
        "rows": int(len(ds)),
        "races": int(ds["race_key"].nunique()),
        "date_min": str(ds["date"].min()),
        "date_max": str(ds["date"].max()),
        "feature_version": FEATURE_VERSION,
        "feature_count": len(FEATURE_COLUMNS),
        "categorical_features": len(CATEGORICAL_FEATURES),
        "numeric_features": len(FEATURE_COLUMNS) - len(CATEGORICAL_FEATURES),
        "win_rate": round(float(ds["target_win"].mean()), 4),
        "place_rate": round(float(ds["target_place"].mean()), 4),
        "valid_win_odds_rate": round(float(ds["has_valid_odds"].mean()), 4),
        "prev_start_coverage": round(float(has_prev.mean()), 4),
        "prev_margin_coverage": round(float(ds["prev1_margin_sec"].notna().mean()), 4),
        "prev_speed_coverage": round(float(ds["prev1_speed_index"].notna().mean()), 4),
        "impost_coverage": round(float(ds["impost"].notna().mean()), 4),
        "training_bench_coverage": round(float(ds["train_bench_zscore"].notna().mean()), 4),
        "overseas_return_count": int(ds["is_return_from_overseas"].sum()),
        "maiden_career1_count": int(ds["is_maiden_career1"].sum()),
        "ride_streak_ge4_count": int(ds["ride_streak_ge4_flag"].sum()),
        "race_class_counts": ds["race_class"].value_counts(dropna=False).to_dict(),
        "cushion_coverage": round(float(ds["cushion"].notna().mean()), 4),
        "missing_rates": {
            col: round(float(ds[col].isna().mean()), 4)
            for col in FEATURE_COLUMNS
            if ds[col].isna().any()
        },
        "elapsed_sec": round(time.time() - t0, 2),
    }
    SUMMARY_PATH.write_text(json.dumps(summary, ensure_ascii=False, indent=2), encoding="utf-8")

    print(f"データセット構築完了: {OUT_PATH} ({OUT_PATH.stat().st_size / 1024 / 1024:.2f} MB, {summary['elapsed_sec']}s)")
    print(json.dumps(summary, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
