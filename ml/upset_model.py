"""Phase 6: Race-level AI Upset Prediction Engine.

Predicts independently from single-horse win probability:
1. prob_fav1_loses: probability that the race's 1st favorite loses (finish != 1)
2. prob_upset_top3: probability that the winner comes from outside top 3 favorites
3. race_uncertainty & upset_tier: 低波乱 / 中波乱 / 高波乱 (thresholds set strictly on Calib)

Strict chronological pipeline:
- train (<=2023): train LightGBM race upset models (using OOF horse probs)
- valid (2024): early stopping
- calib (2025): binary probability calibration & 3-tier threshold determination
- test  (2026): untouched final out-of-sample evaluation
"""

from __future__ import annotations

from datetime import datetime, timezone
import json
import pickle
import sys
import time
from pathlib import Path
from typing import Any

import lightgbm as lgb
import numpy as np
import pandas as pd
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import brier_score_loss, log_loss, roc_auc_score

ML_DIR = Path(__file__).resolve().parent
if str(ML_DIR) not in sys.path:
    sys.path.insert(0, str(ML_DIR))

from metrics import expected_calibration_error  # noqa: E402
from upset_calibrator import UpsetBinaryCalibrator, select_best_binary_calibrator  # noqa: E402
from upset_features import (  # noqa: E402
    FORBIDDEN_UPSET_LEAK_COLUMNS,
    RACE_DATASET_PATH,
    UPSET_CATEGORICAL_FEATURES,
    UPSET_FEATURE_COLUMNS,
    UPSET_NO_ODDS_FEATURE_COLUMNS,
    prepare_upset_matrix,
)

UPSET_MODEL_VERSION = "upset_v1"
UPSET_ARTIFACT_DIR = ML_DIR / "artifacts" / UPSET_MODEL_VERSION


def _eval_binary(y_true: np.ndarray, y_prob: np.ndarray) -> dict[str, float]:
    y = np.asarray(y_true, dtype=np.int32)
    p = np.clip(np.asarray(y_prob, dtype=np.float64), 1e-6, 1.0 - 1e-6)
    return {
        "n_races": int(len(y)),
        "base_rate": float(y.mean()),
        "mean_pred": float(p.mean()),
        "log_loss": float(log_loss(y, p)),
        "brier_score": float(brier_score_loss(y, p)),
        "roc_auc": float(roc_auc_score(y, p)) if len(np.unique(y)) > 1 else 0.5,
        "ece_10": float(expected_calibration_error(y, p, n_bins=10)),
    }


def assign_upset_tier(
    upset_score: np.ndarray | pd.Series,
    low_upper: float,
    high_lower: float,
) -> np.ndarray:
    """Classify upset_score into 低波乱 / 中波乱 / 高波乱 without touching win prob labels."""
    s = np.asarray(upset_score, dtype=np.float64)
    return np.where(s < low_upper, "低波乱", np.where(s < high_lower, "中波乱", "高波乱"))


def compute_upset_score(prob_fav1_loses: np.ndarray, prob_upset_top3: np.ndarray) -> np.ndarray:
    """Composite 0-100 upset risk index combining both independent upset probabilities."""
    return 50.0 * np.asarray(prob_fav1_loses, dtype=np.float64) + 50.0 * np.asarray(prob_upset_top3, dtype=np.float64)


def evaluate_upset_tiers(df: pd.DataFrame, tier_col: str = "upset_tier") -> list[dict[str, Any]]:
    """Summarize actual upset incidence, odds, payout, and uncertainty per tier."""
    rows: list[dict[str, Any]] = []
    for tier in ("低波乱", "中波乱", "高波乱"):
        sub = df[df[tier_col] == tier]
        n = int(len(sub))
        if n == 0:
            rows.append({"tier": tier, "races": 0})
            continue
        f1 = sub["target_fav1_loses"].dropna()
        u3 = sub["target_upset_top3"].dropna()
        wo = sub["winner_odds"].dropna() if "winner_odds" in sub.columns else pd.Series(dtype=float)
        wp = sub["winner_payout"].dropna() if "winner_payout" in sub.columns else pd.Series(dtype=float)
        rows.append(
            {
                "tier": tier,
                "races": n,
                "share": float(n / len(df)),
                "mean_upset_score": float(sub["upset_score"].mean()),
                "mean_prob_fav1_loses": float(sub["prob_fav1_loses"].mean()),
                "actual_fav1_loses_rate": float(f1.mean()) if len(f1) else None,
                "mean_prob_upset_top3": float(sub["prob_upset_top3"].mean()),
                "actual_upset_top3_rate": float(u3.mean()) if len(u3) else None,
                "mean_uncertainty_entropy": float(sub["ai_prob_norm_entropy"].mean()),
                "median_winner_odds": float(wo.median()) if len(wo) else None,
                "mean_winner_odds": float(wo.mean()) if len(wo) else None,
                "mean_winner_payout": float(wp.mean()) if len(wp) else None,
            }
        )
    return rows


def _fit_market_prior(
    train_df: pd.DataFrame,
    y_train: np.ndarray,
    market_feature_col: str,
) -> tuple[LogisticRegression, float]:
    """Fit smooth 1D logistic market prior strictly on Train."""
    med = float(train_df[market_feature_col].median())
    m_tr = train_df[market_feature_col].fillna(med).to_numpy(dtype=np.float64).reshape(-1, 1)
    lr = LogisticRegression(C=1.0, max_iter=500)
    lr.fit(m_tr, y_train)
    return lr, med


def _predict_market_prior(lr: LogisticRegression, median_val: float, df_in: pd.DataFrame, market_feature_col: str) -> np.ndarray:
    m = df_in[market_feature_col].fillna(median_val).to_numpy(dtype=np.float64).reshape(-1, 1)
    return np.clip(lr.predict_proba(m)[:, 1], 1e-6, 1.0 - 1e-6)


def _logit(p: np.ndarray) -> np.ndarray:
    c = np.clip(np.asarray(p, dtype=np.float64), 1e-6, 1.0 - 1e-6)
    return np.log(c / (1.0 - c))


def _expit(z: np.ndarray) -> np.ndarray:
    return 1.0 / (1.0 + np.exp(-np.clip(z, -30.0, 30.0)))


def _train_single_upset_target(
    race_df: pd.DataFrame,
    target_col: str,
    feature_cols: tuple[str, ...],
    market_feature_col: str,
    use_market_init_score: bool = True,
) -> dict[str, Any]:
    """Train + calibrate + evaluate one binary race upset target."""
    sub = race_df[race_df[target_col].notna()].copy()
    splits = {sp: sub[sub["split"] == sp].reset_index(drop=True) for sp in ("train", "valid", "calib", "test")}

    X_train, cat_vocab = prepare_upset_matrix(splits["train"], feature_cols=feature_cols)
    y_train = splits["train"][target_col].to_numpy(dtype=np.int32)
    X_valid, _ = prepare_upset_matrix(splits["valid"], feature_cols=feature_cols, cat_vocab=cat_vocab)
    y_valid = splits["valid"][target_col].to_numpy(dtype=np.int32)
    X_calib, _ = prepare_upset_matrix(splits["calib"], feature_cols=feature_cols, cat_vocab=cat_vocab)
    y_calib = splits["calib"][target_col].to_numpy(dtype=np.int32)
    X_test, _ = prepare_upset_matrix(splits["test"], feature_cols=feature_cols, cat_vocab=cat_vocab)
    y_test = splits["test"][target_col].to_numpy(dtype=np.int32)

    const_prob = float(y_train.mean())
    mkt_lr, mkt_median = _fit_market_prior(splits["train"], y_train, market_feature_col)
    pm_train = _predict_market_prior(mkt_lr, mkt_median, splits["train"], market_feature_col)
    pm_valid = _predict_market_prior(mkt_lr, mkt_median, splits["valid"], market_feature_col)
    pm_calib = _predict_market_prior(mkt_lr, mkt_median, splits["calib"], market_feature_col)
    pm_test = _predict_market_prior(mkt_lr, mkt_median, splits["test"], market_feature_col)

    if use_market_init_score:
        model = lgb.LGBMClassifier(
            objective="binary",
            n_estimators=2000,
            learning_rate=0.015,
            num_leaves=7,
            max_depth=3,
            min_child_samples=150,
            subsample=0.8,
            subsample_freq=1,
            colsample_bytree=0.6,
            reg_alpha=5.0,
            reg_lambda=30.0,
            random_state=42,
            n_jobs=-1,
            verbose=-1,
        )
        model.fit(
            X_train,
            y_train,
            init_score=_logit(pm_train),
            eval_set=[(X_valid, y_valid)],
            eval_init_score=[_logit(pm_valid)],
            eval_metric="binary_logloss",
            callbacks=[lgb.early_stopping(stopping_rounds=80, verbose=False)],
        )
        raw_valid = _expit(_logit(pm_valid) + model.predict(X_valid, raw_score=True))
        raw_calib = _expit(_logit(pm_calib) + model.predict(X_calib, raw_score=True))
        raw_test = _expit(_logit(pm_test) + model.predict(X_test, raw_score=True))
    else:
        model = lgb.LGBMClassifier(
            objective="binary",
            n_estimators=2000,
            learning_rate=0.02,
            num_leaves=15,
            max_depth=4,
            min_child_samples=100,
            subsample=0.8,
            subsample_freq=1,
            colsample_bytree=0.8,
            reg_alpha=3.0,
            reg_lambda=15.0,
            random_state=42,
            n_jobs=-1,
            verbose=-1,
        )
        model.fit(
            X_train,
            y_train,
            eval_set=[(X_valid, y_valid)],
            eval_metric="binary_logloss",
            callbacks=[lgb.early_stopping(stopping_rounds=80, verbose=False)],
        )
        raw_valid = model.predict_proba(X_valid)[:, 1]
        raw_calib = model.predict_proba(X_calib)[:, 1]
        raw_test = model.predict_proba(X_test)[:, 1]

    calibrator, calib_cv_scores = select_best_binary_calibrator(raw_calib, y_calib, n_splits=5)
    cal_valid = calibrator.predict(raw_valid)
    cal_calib = calibrator.predict(raw_calib)
    cal_test = calibrator.predict(raw_test)

    imp = pd.DataFrame(
        {
            "feature": list(X_train.columns),
            "gain": model.booster_.feature_importance(importance_type="gain"),
            "split": model.booster_.feature_importance(importance_type="split"),
        }
    ).sort_values("gain", ascending=False)

    return {
        "model": model,
        "calibrator": calibrator,
        "market_prior_lr": mkt_lr,
        "market_prior_median": mkt_median,
        "market_feature_col": market_feature_col,
        "use_market_init_score": use_market_init_score,
        "cat_vocab": cat_vocab,
        "best_iteration": int(model.best_iteration_ or model.n_estimators),
        "calib_cv_log_loss": calib_cv_scores,
        "selected_calibrator": calibrator.method,
        "metrics": {
            "valid_raw": _eval_binary(y_valid, raw_valid),
            "valid_calibrated": _eval_binary(y_valid, cal_valid),
            "calib_raw": _eval_binary(y_calib, raw_calib),
            "calib_calibrated": _eval_binary(y_calib, cal_calib),
            "test_raw": _eval_binary(y_test, raw_test),
            "test_calibrated": _eval_binary(y_test, cal_test),
            "test_constant_baseline": _eval_binary(y_test, np.full(len(y_test), const_prob)),
            "calib_market_only_baseline": _eval_binary(y_calib, pm_calib),
            "test_market_only_baseline": _eval_binary(y_test, pm_test),
        },
        "top_features": imp.head(15).to_dict(orient="records"),
    }


def main() -> None:
    started_at = datetime.now(timezone.utc).isoformat()
    t0 = time.time()
    if not RACE_DATASET_PATH.exists():
        raise FileNotFoundError(f"race_upset_dataset.parquet が見つかりません: {RACE_DATASET_PATH}")

    leak_overlap = set(UPSET_FEATURE_COLUMNS) & set(FORBIDDEN_UPSET_LEAK_COLUMNS)
    if leak_overlap:
        raise RuntimeError(f"リーク列が検出されました: {leak_overlap}")

    race_df = pd.read_parquet(RACE_DATASET_PATH)

    # Full upset models (residual LightGBM initialized on smooth market logit prior)
    fav1_res = _train_single_upset_target(
        race_df,
        target_col="target_fav1_loses",
        feature_cols=UPSET_FEATURE_COLUMNS,
        market_feature_col="market_fav1_raw_prob",
        use_market_init_score=True,
    )
    top3_res = _train_single_upset_target(
        race_df,
        target_col="target_upset_top3",
        feature_cols=UPSET_FEATURE_COLUMNS,
        market_feature_col="market_top3_prob_sum",
        use_market_init_score=True,
    )

    # Structural no-odds ablation models (pure AI + race + pace + aptitude, zero odds/popularity)
    fav1_no_odds = _train_single_upset_target(
        race_df,
        target_col="target_fav1_loses",
        feature_cols=UPSET_NO_ODDS_FEATURE_COLUMNS,
        market_feature_col="ai_top1_prob",
        use_market_init_score=False,
    )
    top3_no_odds = _train_single_upset_target(
        race_df,
        target_col="target_upset_top3",
        feature_cols=UPSET_NO_ODDS_FEATURE_COLUMNS,
        market_feature_col="ai_top3_prob_sum",
        use_market_init_score=False,
    )

    # Score Calib and Test frames using full models & define 3-tier thresholds strictly on Calib
    calib_df = race_df[race_df["split"] == "calib"].reset_index(drop=True).copy()
    test_df = race_df[race_df["split"] == "test"].reset_index(drop=True).copy()

    def score_frame(df_in: pd.DataFrame) -> pd.DataFrame:
        X_f1, _ = prepare_upset_matrix(df_in, feature_cols=UPSET_FEATURE_COLUMNS, cat_vocab=fav1_res["cat_vocab"])
        X_t3, _ = prepare_upset_matrix(df_in, feature_cols=UPSET_FEATURE_COLUMNS, cat_vocab=top3_res["cat_vocab"])
        X_f1_no, _ = prepare_upset_matrix(df_in, feature_cols=UPSET_NO_ODDS_FEATURE_COLUMNS, cat_vocab=fav1_no_odds["cat_vocab"])
        X_t3_no, _ = prepare_upset_matrix(df_in, feature_cols=UPSET_NO_ODDS_FEATURE_COLUMNS, cat_vocab=top3_no_odds["cat_vocab"])

        pm_f1 = _predict_market_prior(
            fav1_res["market_prior_lr"], fav1_res["market_prior_median"], df_in, "market_fav1_raw_prob"
        )
        pm_t3 = _predict_market_prior(
            top3_res["market_prior_lr"], top3_res["market_prior_median"], df_in, "market_top3_prob_sum"
        )
        p_f1_raw = _expit(_logit(pm_f1) + fav1_res["model"].predict(X_f1, raw_score=True))
        p_t3_raw = _expit(_logit(pm_t3) + top3_res["model"].predict(X_t3, raw_score=True))
        p_f1_cal = fav1_res["calibrator"].predict(p_f1_raw)
        p_t3_cal = top3_res["calibrator"].predict(p_t3_raw)

        p_f1_no = fav1_no_odds["calibrator"].predict(fav1_no_odds["model"].predict_proba(X_f1_no)[:, 1])
        p_t3_no = top3_no_odds["calibrator"].predict(top3_no_odds["model"].predict_proba(X_t3_no)[:, 1])

        out = df_in.copy()
        out["prob_fav1_loses_raw"] = p_f1_raw
        out["prob_fav1_loses"] = p_f1_cal
        out["prob_upset_top3_raw"] = p_t3_raw
        out["prob_upset_top3"] = p_t3_cal
        out["prob_fav1_loses_no_odds"] = p_f1_no
        out["prob_upset_top3_no_odds"] = p_t3_no
        out["upset_score"] = compute_upset_score(p_f1_cal, p_t3_cal)
        out["race_uncertainty"] = out["ai_prob_norm_entropy"].astype("float64")
        out["upset_model_version"] = UPSET_MODEL_VERSION
        return out

    calib_scored = score_frame(calib_df)
    test_scored = score_frame(test_df)

    # Determine 3-tier cutoffs (低波乱 / 中波乱 / 高波乱) from Calib tertiles (strictly Calib!)
    q33, q67 = np.quantile(calib_scored["upset_score"].to_numpy(), [1.0 / 3.0, 2.0 / 3.0])
    low_upper = float(round(q33, 2))
    high_lower = float(round(q67, 2))

    calib_scored["upset_tier"] = assign_upset_tier(calib_scored["upset_score"], low_upper, high_lower)
    test_scored["upset_tier"] = assign_upset_tier(test_scored["upset_score"], low_upper, high_lower)

    calib_tiers = evaluate_upset_tiers(calib_scored)
    test_tiers = evaluate_upset_tiers(test_scored)

    UPSET_ARTIFACT_DIR.mkdir(parents=True, exist_ok=True)
    fav1_res["model"].booster_.save_model(str(UPSET_ARTIFACT_DIR / "fav1_loses_model.txt"))
    top3_res["model"].booster_.save_model(str(UPSET_ARTIFACT_DIR / "upset_top3_model.txt"))
    fav1_no_odds["model"].booster_.save_model(str(UPSET_ARTIFACT_DIR / "fav1_loses_no_odds_model.txt"))
    top3_no_odds["model"].booster_.save_model(str(UPSET_ARTIFACT_DIR / "upset_top3_no_odds_model.txt"))

    with (UPSET_ARTIFACT_DIR / "fav1_loses_calibrator.pkl").open("wb") as f:
        pickle.dump(fav1_res["calibrator"], f)
    with (UPSET_ARTIFACT_DIR / "upset_top3_calibrator.pkl").open("wb") as f:
        pickle.dump(top3_res["calibrator"], f)
    with (UPSET_ARTIFACT_DIR / "fav1_loses_no_odds_calibrator.pkl").open("wb") as f:
        pickle.dump(fav1_no_odds["calibrator"], f)
    with (UPSET_ARTIFACT_DIR / "upset_top3_no_odds_calibrator.pkl").open("wb") as f:
        pickle.dump(top3_no_odds["calibrator"], f)
    with (UPSET_ARTIFACT_DIR / "market_priors.pkl").open("wb") as f:
        pickle.dump(
            {
                "fav1_loses": {
                    "lr": fav1_res["market_prior_lr"],
                    "median": fav1_res["market_prior_median"],
                    "feature": fav1_res["market_feature_col"],
                },
                "upset_top3": {
                    "lr": top3_res["market_prior_lr"],
                    "median": top3_res["market_prior_median"],
                    "feature": top3_res["market_feature_col"],
                },
            },
            f,
        )

    calib_scored.to_parquet(UPSET_ARTIFACT_DIR / "upset_preds_calib.parquet", index=False)
    test_scored.to_parquet(UPSET_ARTIFACT_DIR / "upset_preds_test.parquet", index=False)

    metadata: dict[str, Any] = {
        "phase": "phase6_upset_prediction",
        "upset_model_version": UPSET_MODEL_VERSION,
        "started_at_utc": started_at,
        "completed_at_utc": datetime.now(timezone.utc).isoformat(),
        "elapsed_sec": round(time.time() - t0, 2),
        "feature_counts": {
            "full": len(UPSET_FEATURE_COLUMNS),
            "no_odds": len(UPSET_NO_ODDS_FEATURE_COLUMNS),
        },
        "feature_columns_full": list(UPSET_FEATURE_COLUMNS),
        "feature_columns_no_odds": list(UPSET_NO_ODDS_FEATURE_COLUMNS),
        "categorical_vocab": fav1_res["cat_vocab"],
        "tier_definition": {
            "upset_score_formula": "50 * prob_fav1_loses + 50 * prob_upset_top3",
            "threshold_selection_split": "calib (2025 tertiles; test untouched)",
            "low_upper": low_upper,
            "high_lower": high_lower,
            "labels": {
                "低波乱": f"upset_score < {low_upper}",
                "中波乱": f"{low_upper} <= upset_score < {high_lower}",
                "高波乱": f"upset_score >= {high_lower}",
            },
        },
        "fav1_loses": {
            "best_iteration": fav1_res["best_iteration"],
            "selected_calibrator": fav1_res["selected_calibrator"],
            "calib_cv_log_loss": fav1_res["calib_cv_log_loss"],
            "metrics": fav1_res["metrics"],
            "top_features": fav1_res["top_features"],
            "no_odds_test_metrics": fav1_no_odds["metrics"]["test_calibrated"],
        },
        "upset_top3": {
            "best_iteration": top3_res["best_iteration"],
            "selected_calibrator": top3_res["selected_calibrator"],
            "calib_cv_log_loss": top3_res["calib_cv_log_loss"],
            "metrics": top3_res["metrics"],
            "top_features": top3_res["top_features"],
            "no_odds_test_metrics": top3_no_odds["metrics"]["test_calibrated"],
        },
        "tier_evaluation": {
            "calib": calib_tiers,
            "test": test_tiers,
        },
    }

    (UPSET_ARTIFACT_DIR / "upset_metadata.json").write_text(
        json.dumps(metadata, ensure_ascii=False, indent=2),
        encoding="utf-8",
    )

    print("\n=== Phase 6 Test (2026 Untouched) Upset Model Summary ===")
    for name, res, no_odds in (
        ("fav1_loses (1番人気敗退)", fav1_res, fav1_no_odds),
        ("upset_top3 (上位3人気以外勝利)", top3_res, top3_no_odds),
    ):
        te = res["metrics"]["test_calibrated"]
        mkt = res["metrics"]["test_market_only_baseline"]
        con = res["metrics"]["test_constant_baseline"]
        no = no_odds["metrics"]["test_calibrated"]
        print(f"\n[{name}] (best_iter={res['best_iteration']}, cal={res['selected_calibrator']})")
        print(f"  Full AI Model : LogLoss={te['log_loss']:.6f}, Brier={te['brier_score']:.6f}, AUC={te['roc_auc']:.4f}, ECE={te['ece_10']:.4f}")
        print(f"  No-Odds AI    : LogLoss={no['log_loss']:.6f}, Brier={no['brier_score']:.6f}, AUC={no['roc_auc']:.4f}, ECE={no['ece_10']:.4f}")
        print(f"  Market Only   : LogLoss={mkt['log_loss']:.6f}, Brier={mkt['brier_score']:.6f}, AUC={mkt['roc_auc']:.4f}")
        print(f"  Constant Base : LogLoss={con['log_loss']:.6f}, Brier={con['brier_score']:.6f}")

    print(f"\n=== 3-Tier Cutoffs (Calib tertiles: < {low_upper} 低波乱 / < {high_lower} 中波乱 / >= {high_lower} 高波乱) ===")
    for label, rows in (("Calib (2025)", calib_tiers), ("Test (2026 Untouched)", test_tiers)):
        print(f"\n--- {label} ---")
        for row in rows:
            print(
                f"  {row['tier']}: races={row['races']:4d} ({row['share']*100:4.1f}%) | "
                f"pred_f1={row['mean_prob_fav1_loses']*100:5.1f}% act_f1={row['actual_fav1_loses_rate']*100:5.1f}% | "
                f"pred_u3={row['mean_prob_upset_top3']*100:5.1f}% act_u3={row['actual_upset_top3_rate']*100:5.1f}% | "
                f"medOdds={row['median_winner_odds']:.1f} meanOdds={row['mean_winner_odds']:.1f} meanPay={row['mean_winner_payout']:.0f}"
            )


if __name__ == "__main__":
    main()
