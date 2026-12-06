"""Phase 7: CatBoost 勝率予測AI（比較モデル）学習・確率校正スクリプト。

LightGBM（lgbm_win_v1）と完全に同一の時系列4分割・リーク厳禁特徴量・
Calib 5-fold GroupKFold 確率校正ルールで学習・評価し、厳密なモデル比較に備える。
"""

from __future__ import annotations

from datetime import datetime, timezone
import json
import pickle
import sys
import time
from pathlib import Path

from catboost import CatBoostClassifier, Pool
import numpy as np
import pandas as pd

ML_DIR = Path(__file__).resolve().parent
if str(ML_DIR) not in sys.path:
    sys.path.insert(0, str(ML_DIR))

from calibrate import reliability_bins, select_best_method_on_calib  # noqa: E402
from calibrator_model import fit_calibrator  # noqa: E402
from features import CATEGORICAL_FEATURES, FEATURE_COLUMNS, NUMERIC_FEATURES, POST_RACE_LEAK_COLUMNS  # noqa: E402
from metrics import build_race_prediction_frame, evaluate_binary_probabilities, evaluate_race_ranking  # noqa: E402
from splits import SplitBoundaries, make_time_splits  # noqa: E402
from train_lgbm import ALL_MISSING_IN_HISTORY  # noqa: E402

CB_MODEL_VERSION = "catboost_win_v1"
CB_CALIBRATION_VERSION = "catboost_calibrator_v1"
FEATURE_VERSION = "pit_features_v1"
DATA_PATH = ML_DIR / "data" / "dataset.parquet"
CB_ARTIFACT_DIR = ML_DIR / "artifacts" / CB_MODEL_VERSION


def prepare_catboost_matrix(df: pd.DataFrame) -> tuple[pd.DataFrame, list[str]]:
    """Prepare categorical (string) and numeric (float32, NaN preserved) columns for CatBoost."""
    cat_cols = list(CATEGORICAL_FEATURES)
    num_cols = [c for c in NUMERIC_FEATURES if c not in ALL_MISSING_IN_HISTORY]
    cols = cat_cols + num_cols
    X = df[cols].copy()
    for col in cat_cols:
        X[col] = X[col].fillna("欠損").astype(str)
    for col in num_cols:
        X[col] = pd.to_numeric(X[col], errors="coerce").astype("float32")
    return X, cat_cols


def main() -> int:
    started_at = datetime.now(timezone.utc).isoformat()
    t0 = time.time()
    if not DATA_PATH.exists():
        raise FileNotFoundError(f"dataset.parquet が見つかりません: {DATA_PATH}")

    leak = set(FEATURE_COLUMNS) & set(POST_RACE_LEAK_COLUMNS)
    if leak:
        raise RuntimeError(f"リーク列が検出されました: {leak}")

    ds = pd.read_parquet(DATA_PATH)
    splits = make_time_splits(ds, SplitBoundaries())

    X_train, cat_cols = prepare_catboost_matrix(splits["train"])
    y_train = splits["train"]["target_win"].to_numpy(dtype=np.int32)
    X_valid, _ = prepare_catboost_matrix(splits["valid"])
    y_valid = splits["valid"]["target_win"].to_numpy(dtype=np.int32)
    X_calib, _ = prepare_catboost_matrix(splits["calib"])
    X_test, _ = prepare_catboost_matrix(splits["test"])

    train_pool = Pool(X_train, y_train, cat_features=cat_cols)
    valid_pool = Pool(X_valid, y_valid, cat_features=cat_cols)

    model = CatBoostClassifier(
        iterations=2500,
        learning_rate=0.05,
        depth=6,
        l2_leaf_reg=8.0,
        random_strength=1.0,
        loss_function="Logloss",
        eval_metric="Logloss",
        one_hot_max_size=16,
        max_ctr_complexity=1,
        early_stopping_rounds=100,
        use_best_model=True,
        thread_count=-1,
        random_seed=42,
        verbose=100,
    )
    model.fit(train_pool, eval_set=valid_pool)
    best_iter = int(model.get_best_iteration())
    print(f"CatBoost 学習完了: best_iteration={best_iter}")

    CB_ARTIFACT_DIR.mkdir(parents=True, exist_ok=True)
    model.save_model(str(CB_ARTIFACT_DIR / "model.cbm"))

    raw_metrics: dict[str, dict] = {}
    pred_frames: dict[str, pd.DataFrame] = {}
    for split_name, X_split in (("valid", X_valid), ("calib", X_calib), ("test", X_test)):
        part = splits[split_name]
        raw_prob = model.predict_proba(Pool(X_split, cat_features=cat_cols))[:, 1]
        pred_df = build_race_prediction_frame(part, raw_prob, CB_MODEL_VERSION)
        pred_df.to_parquet(CB_ARTIFACT_DIR / f"preds_{split_name}.parquet", index=False)
        pred_frames[split_name] = pred_df

        raw_metrics[split_name] = {
            "catboost_raw": evaluate_binary_probabilities(part["target_win"].to_numpy(), raw_prob),
            "catboost_race_norm": evaluate_binary_probabilities(
                pred_df["target_win"].to_numpy(),
                pred_df["ai_win_prob_norm_raw"].to_numpy(),
            ),
            "catboost_ranking": evaluate_race_ranking(pred_df, "ai_win_prob_raw"),
        }

    # Phase 4 と同一方式: Calib の 5-fold GroupKFold で確率校正方式を選定
    best_method, calib_cv = select_best_method_on_calib(pred_frames["calib"])
    print(f"CatBoost Calib 5-fold CV 最良校正手法: {best_method}")
    calibrator = fit_calibrator(
        best_method,
        pred_frames["calib"]["ai_win_prob_raw"].to_numpy(),
        pred_frames["calib"]["target_win"].to_numpy(),
        pred_frames["calib"]["race_key"].to_numpy(),
        calibration_version=CB_CALIBRATION_VERSION,
    )
    with (CB_ARTIFACT_DIR / "calibrator_v1.pkl").open("wb") as f:
        pickle.dump(calibrator, f)

    cal_metrics: dict[str, dict] = {}
    for split_name in ("valid", "calib", "test"):
        df_s = pred_frames[split_name].copy()
        cal_probs = calibrator.predict(df_s["ai_win_prob_raw"].to_numpy(), df_s["race_key"].to_numpy())
        df_s["ai_win_prob"] = cal_probs
        df_s["calibration_version"] = CB_CALIBRATION_VERSION
        df_s["ai_win_rank"] = (
            df_s.groupby("race_key", sort=False)["ai_win_prob"]
            .rank(ascending=False, method="first")
            .astype("int16")
        )
        df_s.to_parquet(CB_ARTIFACT_DIR / f"preds_{split_name}_calibrated.parquet", index=False)

        race_sums = df_s.groupby("race_key")["ai_win_prob"].sum()
        cal_metrics[split_name] = {
            "calibrated_prob": evaluate_binary_probabilities(df_s["target_win"].to_numpy(), cal_probs),
            "calibrated_ranking": evaluate_race_ranking(df_s, "ai_win_prob"),
            "race_sum_max_abs_error": float(np.max(np.abs(race_sums.to_numpy() - 1.0))),
            "reliability_bins": reliability_bins(df_s["target_win"].to_numpy(), cal_probs),
        }

    imp_vals = model.get_feature_importance(train_pool, type="FeatureImportance")
    imp_df = pd.DataFrame({"feature": list(X_train.columns), "importance": imp_vals}).sort_values(
        "importance", ascending=False
    )
    top_features = [
        {"feature": row["feature"], "importance": round(float(row["importance"]), 4)}
        for _, row in imp_df.head(25).iterrows()
    ]

    metadata = {
        "model_version": CB_MODEL_VERSION,
        "calibration_version": CB_CALIBRATION_VERSION,
        "feature_version": FEATURE_VERSION,
        "algorithm": "CatBoost",
        "started_at": started_at,
        "completed_at": datetime.now(timezone.utc).isoformat(),
        "elapsed_sec": round(time.time() - t0, 2),
        "best_iteration": best_iter,
        "selected_calibration_method": best_method,
        "calibrator_temperature": float(calibrator.temperature),
        "calib_cv_by_method": calib_cv,
        "raw_metrics": raw_metrics,
        "calibrated_metrics": cal_metrics,
        "top_features_by_importance": top_features,
    }
    (CB_ARTIFACT_DIR / "metadata.json").write_text(
        json.dumps(metadata, ensure_ascii=False, indent=2),
        encoding="utf-8",
    )

    print("\n=== CatBoost (catboost_win_v1) Test (2026 Untouched) Summary ===")
    print(json.dumps(cal_metrics["test"]["calibrated_prob"], ensure_ascii=False, indent=2))
    print(json.dumps(cal_metrics["test"]["calibrated_ranking"], ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
