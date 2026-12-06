"""Phase 9: Incremental History Refresh & Continuous Retraining / Promotion Pipeline.

Lifecycle:
1. `incremental_refresh_raw_entries`: Pulls newly confirmed `race_entries` rows
   from Supabase (`date >= max_date - lookback_days`) and updates
   `ml/data/raw_race_entries.parquet` + rebuilds `ml/data/dataset.parquet`.
2. `compute_rolling_splits`: Derives chronological Train / Valid / Calib / Test
   date boundaries from the latest confirmed race date.
3. `evaluate_promotion_gate`: Compares Challenger vs Champion strictly on the
   same out-of-sample Test metrics (`log_loss`, `roc_auc`, `brier_score`);
   only promotes models that improve `log_loss` without `roc_auc` regression.
4. `sync_model_registry`: Records active Champion and Challenger run logs to
   `ml/artifacts/model_registry.json` and Supabase `public.ai_model_runs`.
"""

from __future__ import annotations

import argparse
from datetime import datetime, timedelta, timezone
import json
from pathlib import Path
import pickle
import sys
import time
from typing import Any
import urllib.parse
import urllib.request

from catboost import CatBoostClassifier, Pool
import lightgbm as lgb
import numpy as np
import pandas as pd

ML_DIR = Path(__file__).resolve().parent
if str(ML_DIR) not in sys.path:
    sys.path.insert(0, str(ML_DIR))

from calibrate import select_best_method_on_calib  # noqa: E402
from calibrator_model import fit_calibrator  # noqa: E402
from compare_models import _blend_raw_prob, select_blend_weight_on_calib  # noqa: E402
from export_supabase import JRA_VENUES, SELECT_COLUMNS  # noqa: E402
from features import FEATURE_VERSION, build_feature_dataframe  # noqa: E402
from metrics import build_race_prediction_frame, evaluate_binary_probabilities, evaluate_race_ranking  # noqa: E402
from predict_upcoming import _upsert_supabase_table, build_model_runs_records, load_env_local  # noqa: E402
from splits import SplitBoundaries, make_time_splits  # noqa: E402
from train_catboost import prepare_catboost_matrix  # noqa: E402
from train_lgbm import prepare_matrix  # noqa: E402
from training_benchmarks import BENCHMARKS_PATH  # noqa: E402

RAW_DATA_PATH = ML_DIR / "data" / "raw_race_entries.parquet"
DATASET_PATH = ML_DIR / "data" / "dataset.parquet"
REGISTRY_PATH = ML_DIR / "artifacts" / "model_registry.json"
RELEASES_DIR = ML_DIR / "artifacts" / "releases"


def fetch_incremental_race_entries(
    env: dict[str, str],
    since_date: str,
) -> list[dict[str, Any]]:
    """Fetch confirmed JRA race_entries from Supabase with date >= since_date."""
    url = env["NEXT_PUBLIC_SUPABASE_URL"].rstrip("/")
    key = env["SUPABASE_SERVICE_ROLE_KEY"]
    cols = ",".join(SELECT_COLUMNS)
    v_in = urllib.parse.quote("(" + ",".join(JRA_VENUES) + ")")
    headers = {"apikey": key, "Authorization": f"Bearer {key}"}

    rows: list[dict[str, Any]] = []
    offset = 0
    while True:
        path = (
            f"{url}/rest/v1/race_entries?select={cols}"
            f"&venue=in.{v_in}&date=gte.{since_date}&finish=gt.0"
            f"&order=date.asc,id.asc&limit=1000&offset={offset}"
        )
        req = urllib.request.Request(path, headers=headers)
        with urllib.request.urlopen(req, timeout=30) as resp:
            chunk = json.loads(resp.read().decode("utf-8"))
        if not chunk:
            break
        rows.extend(chunk)
        if len(chunk) < 1000:
            break
        offset += 1000
    return rows


def incremental_refresh_raw_entries(
    env: dict[str, str],
    raw_path: Path = RAW_DATA_PATH,
    lookback_days: int = 7,
) -> dict[str, Any]:
    """Merge recent settled Supabase rows into raw_race_entries.parquet cleanly."""
    if not raw_path.exists():
        raise FileNotFoundError(f"raw_race_entries.parquet が見つかりません: {raw_path}")

    existing = pd.read_parquet(raw_path)
    prev_rows = int(len(existing))
    prev_max = str(existing["date"].astype(str).str.slice(0, 10).max())

    since_dt = (datetime.strptime(prev_max, "%Y-%m-%d") - timedelta(days=lookback_days)).strftime("%Y-%m-%d")
    fetched = fetch_incremental_race_entries(env, since_dt)

    if not fetched:
        return {
            "prev_rows": prev_rows,
            "new_rows": prev_rows,
            "fetched_rows": 0,
            "added_rows": 0,
            "prev_max_date": prev_max,
            "new_max_date": prev_max,
            "since_date": since_dt,
        }

    new_df = pd.DataFrame(fetched)
    new_df["date"] = new_df["date"].astype(str).str.slice(0, 10)
    for col in existing.columns:
        if col not in new_df.columns:
            new_df[col] = np.nan

    merged = pd.concat([existing, new_df[existing.columns]], ignore_index=True)
    merged["id"] = merged["id"].astype(str)
    merged = merged.drop_duplicates(subset=["id"], keep="last")
    merged = merged.sort_values(["date", "id"], kind="mergesort").reset_index(drop=True)
    merged.to_parquet(raw_path, index=False)

    new_max = str(merged["date"].astype(str).str.slice(0, 10).max())
    return {
        "prev_rows": prev_rows,
        "new_rows": int(len(merged)),
        "fetched_rows": int(len(new_df)),
        "added_rows": int(len(merged) - prev_rows),
        "prev_max_date": prev_max,
        "new_max_date": new_max,
        "since_date": since_dt,
    }


def compute_rolling_splits(max_date: str) -> SplitBoundaries:
    """Compute chronological Train / Valid / Calib / Test split dates."""
    year = int(str(max_date)[:4])
    if year <= 2026:
        return SplitBoundaries()
    return SplitBoundaries(
        train_end=f"{year - 3}-12-31",
        valid_end=f"{year - 2}-12-31",
        calib_end=f"{year - 1}-12-31",
    )


def evaluate_promotion_gate(
    champion_metrics: dict[str, Any],
    challenger_metrics: dict[str, Any],
    min_log_loss_improvement: float = 0.0,
    max_auc_regression: float = 0.002,
) -> dict[str, Any]:
    """Promote Challenger strictly if it outperforms Champion on out-of-sample Test."""
    c_ll = float(champion_metrics["log_loss"])
    n_ll = float(challenger_metrics["log_loss"])
    c_auc = float(champion_metrics["roc_auc"])
    n_auc = float(challenger_metrics["roc_auc"])
    c_brier = float(champion_metrics.get("brier_score", 1.0))
    n_brier = float(challenger_metrics.get("brier_score", 1.0))

    ll_delta = n_ll - c_ll
    auc_delta = n_auc - c_auc
    brier_delta = n_brier - c_brier

    improved_ll = ll_delta < -abs(min_log_loss_improvement)
    no_auc_drop = auc_delta >= -abs(max_auc_regression)
    promoted = bool(improved_ll and no_auc_drop)

    if promoted:
        reason = (
            f"Challenger promoted: test log_loss improved by {-ll_delta:.6f} "
            f"({c_ll:.6f} -> {n_ll:.6f}), roc_auc delta {auc_delta:+.6f}."
        )
    elif not improved_ll:
        reason = (
            f"Challenger retained in archive: test log_loss did not improve "
            f"(champion={c_ll:.6f}, challenger={n_ll:.6f})."
        )
    else:
        reason = (
            f"Challenger rejected due to roc_auc regression "
            f"(champion={c_auc:.5f}, challenger={n_auc:.5f})."
        )

    return {
        "promoted": promoted,
        "log_loss_delta": round(ll_delta, 6),
        "brier_delta": round(brier_delta, 6),
        "roc_auc_delta": round(auc_delta, 6),
        "reason": reason,
    }


def run_challenger_retrain(
    ds: pd.DataFrame,
    version_tag: str,
    champion_metrics: dict[str, Any],
) -> dict[str, Any]:
    """Train & calibrate a fresh Ensemble Challenger and evaluate against Champion."""
    started_at = datetime.now(timezone.utc).isoformat()
    t0 = time.time()
    max_date = str(ds["date"].astype(str).max())
    bounds = compute_rolling_splits(max_date)
    splits = make_time_splits(ds, bounds)

    # 1. LightGBM challenger
    X_tr, cat_vocab = prepare_matrix(splits["train"])
    y_tr = splits["train"]["target_win"].to_numpy(dtype=np.int32)
    X_va, _ = prepare_matrix(splits["valid"], cat_vocab)
    y_va = splits["valid"]["target_win"].to_numpy(dtype=np.int32)
    X_ca, _ = prepare_matrix(splits["calib"], cat_vocab)
    y_ca = splits["calib"]["target_win"].to_numpy(dtype=np.int32)
    X_te, _ = prepare_matrix(splits["test"], cat_vocab)
    y_te = splits["test"]["target_win"].to_numpy(dtype=np.int32)

    lgbm_model = lgb.LGBMClassifier(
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
    lgbm_model.fit(
        X_tr,
        y_tr,
        eval_set=[(X_va, y_va)],
        eval_metric="binary_logloss",
        callbacks=[lgb.early_stopping(stopping_rounds=100, verbose=False)],
    )

    # 2. CatBoost challenger
    Xc_tr, cb_cats = prepare_catboost_matrix(splits["train"])
    Xc_va, _ = prepare_catboost_matrix(splits["valid"])
    Xc_ca, _ = prepare_catboost_matrix(splits["calib"])
    Xc_te, _ = prepare_catboost_matrix(splits["test"])

    cb_model = CatBoostClassifier(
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
        verbose=False,
    )
    cb_model.fit(Pool(Xc_tr, y_tr, cat_features=cb_cats), eval_set=Pool(Xc_va, y_va, cat_features=cb_cats))

    lg_ca_raw = lgbm_model.predict_proba(X_ca)[:, 1]
    cb_ca_raw = cb_model.predict_proba(Pool(Xc_ca, cat_features=cb_cats))[:, 1]
    lg_te_raw = lgbm_model.predict_proba(X_te)[:, 1]
    cb_te_raw = cb_model.predict_proba(Pool(Xc_te, cat_features=cb_cats))[:, 1]

    rk_ca = splits["calib"]["race_key"].to_numpy()
    rk_te = splits["test"]["race_key"].to_numpy()
    best_w, _ = select_blend_weight_on_calib(lg_ca_raw, cb_ca_raw, y_ca, rk_ca)
    ens_ca_raw = _blend_raw_prob(lg_ca_raw, cb_ca_raw, best_w)
    ens_te_raw = _blend_raw_prob(lg_te_raw, cb_te_raw, best_w)

    calibrator = fit_calibrator("softmax_temp", ens_ca_raw, y_ca, rk_ca, calibration_version=f"{version_tag}_cal")
    ens_te_cal = calibrator.predict(ens_te_raw, rk_te)

    te_frame = build_race_prediction_frame(splits["test"], ens_te_raw, version_tag)
    te_frame["ai_win_prob"] = ens_te_cal
    prob_m = evaluate_binary_probabilities(y_te, ens_te_cal)
    rank_m = evaluate_race_ranking(te_frame, "ai_win_prob")
    gate = evaluate_promotion_gate(champion_metrics, prob_m)

    rel_dir = RELEASES_DIR / version_tag
    rel_dir.mkdir(parents=True, exist_ok=True)
    lgbm_model.booster_.save_model(str(rel_dir / "lgbm_model.txt"))
    cb_model.save_model(str(rel_dir / "catboost_model.cbm"))
    with (rel_dir / "calibrator.pkl").open("wb") as f:
        pickle.dump(calibrator, f)

    completed_at = datetime.now(timezone.utc).isoformat()
    run_record = {
        "model_version": version_tag,
        "algorithm": f"Ensemble(LightGBM({best_w:.1f})+CatBoost({1-best_w:.1f}))",
        "role": "win_probability",
        "is_active": gate["promoted"],
        "feature_version": FEATURE_VERSION,
        "calibration_version": calibrator.calibration_version,
        "training_started_at": started_at,
        "training_completed_at": completed_at,
        "train_date_min": str(splits["train"]["date"].min()),
        "train_date_max": str(splits["train"]["date"].max()),
        "valid_date_min": str(splits["valid"]["date"].min()),
        "valid_date_max": str(splits["valid"]["date"].max()),
        "calib_date_min": str(splits["calib"]["date"].min()),
        "calib_date_max": str(splits["calib"]["date"].max()),
        "test_date_min": str(splits["test"]["date"].min()),
        "test_date_max": str(splits["test"]["date"].max()),
        "metrics": {
            "probability_metrics": prob_m,
            "ranking_metrics": rank_m,
            "promotion_gate": gate,
        },
        "config": {
            "w_lgbm": best_w,
            "temperature": float(calibrator.temperature),
            "elapsed_sec": round(time.time() - t0, 2),
        },
    }
    (rel_dir / "summary.json").write_text(json.dumps(run_record, ensure_ascii=False, indent=2), encoding="utf-8")
    return run_record


def sync_local_and_db_registry(
    extra_runs: list[dict[str, Any]] | None = None,
    sync_db: bool = True,
) -> dict[str, Any]:
    runs = build_model_runs_records()
    if extra_runs:
        promoted_new = any(r.get("is_active") and r.get("role") == "win_probability" for r in extra_runs)
        if promoted_new:
            for r in runs:
                if r.get("role") == "win_probability":
                    r["is_active"] = False
        runs.extend(extra_runs)

    snapshot = {
        "updated_at": datetime.now(timezone.utc).isoformat(),
        "models": runs,
    }
    REGISTRY_PATH.write_text(json.dumps(snapshot, ensure_ascii=False, indent=2), encoding="utf-8")

    db_status = "skipped"
    if sync_db:
        env = load_env_local()
        if "NEXT_PUBLIC_SUPABASE_URL" in env and "SUPABASE_SERVICE_ROLE_KEY" in env:
            ok, msg = _upsert_supabase_table(env, "ai_model_runs", runs, "model_version")
            db_status = msg if ok else f"error: {msg}"
    return {"registry_path": str(REGISTRY_PATH), "model_count": len(runs), "db_status": db_status}


def main() -> int:
    parser = argparse.ArgumentParser(description="Phase 9 incremental refresh & continuous retraining pipeline.")
    parser.add_argument("--refresh-history", action="store_true", help="Incrementally refresh raw_race_entries.parquet and dataset.parquet from Supabase.")
    parser.add_argument("--run-retrain", action="store_true", help="Train Challenger ensemble and evaluate Champion/Challenger promotion gate.")
    parser.add_argument("--version-tag", default=None, help="Challenger version tag (default: timestamp).")
    parser.add_argument("--no-supabase", action="store_true", help="Do not sync registry to Supabase.")
    args = parser.parse_args()

    env = load_env_local()
    if args.refresh_history:
        stats = incremental_refresh_raw_entries(env)
        print("Incremental history refresh:", json.dumps(stats, ensure_ascii=False))
        raw_df = pd.read_parquet(RAW_DATA_PATH)
        feat_df = build_feature_dataframe(raw_df, export_benchmarks_path=BENCHMARKS_PATH)
        feat_df.to_parquet(DATASET_PATH, index=False)
        print(f"Rebuilt dataset.parquet: {len(feat_df):,} rows -> {DATASET_PATH}")

    extra_runs: list[dict[str, Any]] = []
    if args.run_retrain:
        ds = pd.read_parquet(DATASET_PATH)
        base_runs = build_model_runs_records()
        champion = next(r for r in base_runs if r["is_active"] and r["role"] == "win_probability")
        champ_prob_metrics = champion["metrics"]["probability_metrics"]
        tag = args.version_tag or f"ensemble_challenger_{datetime.now(timezone.utc).strftime('%Y%m%d_%H%M')}"
        challenger = run_challenger_retrain(ds, tag, champ_prob_metrics)
        extra_runs.append(challenger)
        print("Challenger evaluation:", json.dumps(challenger["metrics"]["promotion_gate"], ensure_ascii=False))

    reg = sync_local_and_db_registry(extra_runs=extra_runs, sync_db=not args.no_supabase)
    print("Model registry synced:", json.dumps(reg, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
