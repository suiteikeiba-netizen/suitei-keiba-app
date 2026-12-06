"""
Phase 3: LightGBM 勝率予測AI（二値分類モデル）学習・評価スクリプト。

- 時系列4分割:
  - train: 〜2023-12-31（モデル学習）
  - valid: 2024-01-01〜2024-12-31（early_stopping専用）
  - calib: 2025-01-01〜2025-12-31（Phase 4確率校正専用・学習未使用）
  - test:  2026-01-01〜（最終検証専用・完全未接触）
- 市場オッズ（win_odds / popularity）は学習特徴量に含めず、純粋な実力勝率を学習する。
"""

from __future__ import annotations

from datetime import datetime, timezone
import json
import sys
import time
from pathlib import Path

import lightgbm as lgb
import numpy as np
import pandas as pd
from sklearn.linear_model import LogisticRegression

ML_DIR = Path(__file__).resolve().parent
if str(ML_DIR) not in sys.path:
    sys.path.insert(0, str(ML_DIR))

from features import CATEGORICAL_FEATURES, FEATURE_COLUMNS, NUMERIC_FEATURES, POST_RACE_LEAK_COLUMNS
from metrics import build_race_prediction_frame, evaluate_binary_probabilities, evaluate_race_ranking
from splits import SplitBoundaries, make_time_splits

MODEL_VERSION = "lgbm_win_v1"
FEATURE_VERSION = "pit_features_v1"
DATA_PATH = ML_DIR / "data" / "dataset.parquet"
ARTIFACT_DIR = ML_DIR / "artifacts" / MODEL_VERSION

# 過去データで全行欠損の列（学習特徴量からは除外し、欠損仕様として記録）
ALL_MISSING_IN_HISTORY = ("impost", "cushion")


def prepare_matrix(
    df: pd.DataFrame,
    cat_vocab: dict[str, list[str]] | None = None,
) -> tuple[pd.DataFrame, dict[str, list[str]]]:
    num_cols = [c for c in NUMERIC_FEATURES if c not in ALL_MISSING_IN_HISTORY]
    cat_cols = list(CATEGORICAL_FEATURES)
    cols = cat_cols + num_cols
    X = df[cols].copy()

    vocab: dict[str, list[str]] = {}
    for col in cat_cols:
        s = X[col].fillna("欠損").astype(str)
        if cat_vocab is None:
            cats = sorted(s.unique().tolist())
        else:
            cats = cat_vocab[col]
        vocab[col] = cats
        X[col] = pd.Categorical(s, categories=cats)

    for col in num_cols:
        X[col] = pd.to_numeric(X[col], errors="coerce").astype("float32")
    return X, vocab


def main() -> int:
    started_at = datetime.now(timezone.utc).isoformat()
    t0 = time.time()
    if not DATA_PATH.exists():
        raise FileNotFoundError(f"dataset.parquet が見つかりません: {DATA_PATH}")

    ds = pd.read_parquet(DATA_PATH)
    leak = set(FEATURE_COLUMNS) & set(POST_RACE_LEAK_COLUMNS)
    if leak:
        raise RuntimeError(f"リーク列が検出されました: {leak}")

    bounds = SplitBoundaries()
    splits = make_time_splits(ds, bounds)
    for name, part in splits.items():
        print(f"Split {name:5s}: {len(part):,} 行 / {part['race_key'].nunique():,} レース ({part['date'].min()} 〜 {part['date'].max()})")

    X_train, cat_vocab = prepare_matrix(splits["train"])
    y_train = splits["train"]["target_win"].to_numpy(dtype=np.int32)
    X_valid, _ = prepare_matrix(splits["valid"], cat_vocab)
    y_valid = splits["valid"]["target_win"].to_numpy(dtype=np.int32)
    X_calib, _ = prepare_matrix(splits["calib"], cat_vocab)
    X_test, _ = prepare_matrix(splits["test"], cat_vocab)

    model = lgb.LGBMClassifier(
        objective="binary",
        n_estimators=3000,
        learning_rate=0.03,
        num_leaves=63,
        max_depth=-1,
        min_child_samples=80,
        subsample=0.8,
        subsample_freq=1,
        colsample_bytree=0.8,
        reg_alpha=1.0,
        reg_lambda=5.0,
        random_state=42,
        n_jobs=-1,
        verbose=-1,
    )

    model.fit(
        X_train,
        y_train,
        eval_set=[(X_valid, y_valid)],
        eval_metric="binary_logloss",
        callbacks=[lgb.early_stopping(stopping_rounds=100, verbose=True)],
    )
    best_iter = int(model.best_iteration_ or model.n_estimators)
    print(f"LightGBM 学習完了: best_iteration={best_iter}")

    # 既存ベースライン（suitei_pit_base_score -> TrainのみでLogistic写像した比較用ベースライン）
    baseline_lr = LogisticRegression(C=1.0)
    baseline_lr.fit(splits["train"][["suitei_pit_base_score"]].to_numpy(), y_train)

    ARTIFACT_DIR.mkdir(parents=True, exist_ok=True)
    model.booster_.save_model(str(ARTIFACT_DIR / "model.txt"))

    metrics_by_split: dict[str, dict] = {}
    for split_name, X_split in (("valid", X_valid), ("calib", X_calib), ("test", X_test)):
        part = splits[split_name]
        raw_prob = model.predict_proba(X_split)[:, 1]
        base_prob = baseline_lr.predict_proba(part[["suitei_pit_base_score"]].to_numpy())[:, 1]

        pred_df = build_race_prediction_frame(part, raw_prob, MODEL_VERSION)
        pred_df["baseline_prob"] = base_prob.astype("float32")
        pred_df.to_parquet(ARTIFACT_DIR / f"preds_{split_name}.parquet", index=False)

        lgbm_prob_eval = evaluate_binary_probabilities(part["target_win"].to_numpy(), raw_prob)
        lgbm_norm_eval = evaluate_binary_probabilities(
            pred_df["target_win"].to_numpy(),
            pred_df["ai_win_prob_norm_raw"].to_numpy(),
        )
        lgbm_rank_eval = evaluate_race_ranking(pred_df, "ai_win_prob_raw")

        base_eval = evaluate_binary_probabilities(part["target_win"].to_numpy(), base_prob)
        base_rank_eval = evaluate_race_ranking(part, "suitei_pit_base_score")

        metrics_by_split[split_name] = {
            "lgbm_raw": lgbm_prob_eval,
            "lgbm_race_norm": lgbm_norm_eval,
            "lgbm_ranking": lgbm_rank_eval,
            "legacy_score_baseline": base_eval,
            "legacy_score_ranking": base_rank_eval,
        }

    # 特徴量重要度（gain）
    imp_df = pd.DataFrame(
        {
            "feature": list(X_train.columns),
            "gain": model.booster_.feature_importance(importance_type="gain").tolist(),
            "split": model.booster_.feature_importance(importance_type="split").tolist(),
        }
    ).sort_values("gain", ascending=False)
    top_features = [
        {"feature": row["feature"], "gain": round(float(row["gain"]), 2), "splits": int(row["split"])}
        for _, row in imp_df.head(25).iterrows()
    ]

    completed_at = datetime.now(timezone.utc).isoformat()
    metadata = {
        "model_version": MODEL_VERSION,
        "feature_version": FEATURE_VERSION,
        "algorithm": "LightGBM",
        "objective": "binary",
        "started_at": started_at,
        "completed_at": completed_at,
        "elapsed_sec": round(time.time() - t0, 2),
        "best_iteration": best_iter,
        "splits": {
            name: {
                "rows": int(len(part)),
                "races": int(part["race_key"].nunique()),
                "date_min": str(part["date"].min()),
                "date_max": str(part["date"].max()),
            }
            for name, part in splits.items()
        },
        "train_features": list(X_train.columns),
        "categorical_features": list(CATEGORICAL_FEATURES),
        "excluded_all_missing_features": list(ALL_MISSING_IN_HISTORY),
        "categorical_vocab": cat_vocab,
        "metrics": metrics_by_split,
        "top_features_by_gain": top_features,
    }
    (ARTIFACT_DIR / "metadata.json").write_text(json.dumps(metadata, ensure_ascii=False, indent=2), encoding="utf-8")

    print("\n=== Phase 3 評価結果サマリ（Test: 2026-01-01 〜 2026-12-05） ===")
    print(json.dumps(metrics_by_split["test"], ensure_ascii=False, indent=2))
    print("\nTop 15 Features by Gain:")
    for item in top_features[:15]:
        print(f"  {item['feature']:32s} gain={item['gain']:12.1f} splits={item['splits']}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
