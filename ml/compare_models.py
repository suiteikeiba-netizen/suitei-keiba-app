"""Phase 7: LightGBM vs CatBoost vs Ensemble 比較検証・採択判定スクリプト。

- 同一の Calib (2025) / Test (2026・完全未接触) データ上で:
  1. 確率精度（Log Loss, Brier Score, ROC-AUC, ECE）
  2. レース順位性能（Top1勝率/複勝率/単勝回収率, Top3勝率, MRR）
  3. 期待値バックテスト（EV>=100%, >=110%, >=120% の実回収率・件数・的中率）
  を比較し、Calib 5-fold CV に基づき実際に性能が改善した方式のみを採択する。
"""

from __future__ import annotations

from datetime import datetime, timezone
import json
import pickle
import sys
from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd
from sklearn.model_selection import GroupKFold

ML_DIR = Path(__file__).resolve().parent
if str(ML_DIR) not in sys.path:
    sys.path.insert(0, str(ML_DIR))

from calibrator_model import clip_prob, fit_calibrator, logit_prob  # noqa: E402
from expected_value import backtest_ev_strategies, compute_expected_value_frame  # noqa: E402
from metrics import build_race_prediction_frame, evaluate_binary_probabilities, evaluate_race_ranking  # noqa: E402

LGBM_DIR = ML_DIR / "artifacts" / "lgbm_win_v1"
CB_DIR = ML_DIR / "artifacts" / "catboost_win_v1"
ENS_DIR = ML_DIR / "artifacts" / "ensemble_lgbm_cb_v1"
REPORT_PATH = ML_DIR / "artifacts" / "model_comparison_phase7.json"

BLEND_WEIGHT_GRID: tuple[float, ...] = tuple(round(i * 0.1, 1) for i in range(11))


def _expit(z: np.ndarray) -> np.ndarray:
    return 1.0 / (1.0 + np.exp(-np.clip(z, -30.0, 30.0)))


def _blend_raw_prob(p_lgbm_raw: np.ndarray, p_cb_raw: np.ndarray, w_lgbm: float) -> np.ndarray:
    z = w_lgbm * logit_prob(clip_prob(p_lgbm_raw)) + (1.0 - w_lgbm) * logit_prob(clip_prob(p_cb_raw))
    return _expit(z)


def select_blend_weight_on_calib(
    p_lgbm_raw: np.ndarray,
    p_cb_raw: np.ndarray,
    y: np.ndarray,
    race_keys: np.ndarray,
) -> tuple[float, dict[str, dict[str, float]]]:
    """Calib の 5-fold GroupKFold で LightGBM と CatBoost の最適ブレンド重みを選定。"""
    gkf = GroupKFold(n_splits=5)
    grid_results: dict[str, dict[str, float]] = {}

    for w in BLEND_WEIGHT_GRID:
        blended_raw = _blend_raw_prob(p_lgbm_raw, p_cb_raw, w)
        oof_cal = np.zeros(len(y), dtype=np.float64)
        for tr_idx, va_idx in gkf.split(blended_raw, y, groups=race_keys):
            cal = fit_calibrator("softmax_temp", blended_raw[tr_idx], y[tr_idx], race_keys[tr_idx])
            oof_cal[va_idx] = cal.predict(blended_raw[va_idx], race_keys[va_idx])
        grid_results[f"{w:.1f}"] = evaluate_binary_probabilities(y, oof_cal)

    best_key = min(grid_results, key=lambda k: (grid_results[k]["log_loss"], grid_results[k]["ece_10"]))
    return float(best_key), grid_results


def _evaluate_candidate_frame(df_cal: pd.DataFrame) -> dict[str, Any]:
    prob_m = evaluate_binary_probabilities(df_cal["target_win"].to_numpy(), df_cal["ai_win_prob"].to_numpy())
    rank_m = evaluate_race_ranking(df_cal, "ai_win_prob")
    ev_df = compute_expected_value_frame(df_cal)
    bt = backtest_ev_strategies(ev_df)
    ev_summary = {
        s["strategy"]: {
            "bets": s["bets"],
            "wins": s["wins"],
            "hit_rate": s["hit_rate"],
            "actual_win_roi": s["actual_win_roi"],
            "avg_expected_roi": s["avg_expected_roi"],
        }
        for s in bt["strategies"]
        if s["strategy"] in ("all_valid_odds", "ev_ge_100", "ev_ge_110", "ev_ge_120", "top_ev_per_race_ge_120")
    }
    return {
        "probability_metrics": prob_m,
        "ranking_metrics": rank_m,
        "ev_backtest": ev_summary,
    }


def _align_frames(lgbm_df: pd.DataFrame, cb_df: pd.DataFrame) -> tuple[pd.DataFrame, pd.DataFrame]:
    cb_aligned = lgbm_df[["id"]].merge(cb_df, on="id", how="inner", validate="one_to_one")
    if len(cb_aligned) != len(lgbm_df):
        raise RuntimeError(f"Frame alignment mismatch: lgbm={len(lgbm_df)} vs cb={len(cb_aligned)}")
    return lgbm_df.reset_index(drop=True), cb_aligned.reset_index(drop=True)


def main() -> int:
    for p in (
        LGBM_DIR / "preds_calib_calibrated.parquet",
        LGBM_DIR / "preds_test_calibrated.parquet",
        CB_DIR / "preds_calib_calibrated.parquet",
        CB_DIR / "preds_test_calibrated.parquet",
    ):
        if not p.exists():
            raise FileNotFoundError(f"必要な比較データが見つかりません: {p}")

    lg_calib, cb_calib = _align_frames(
        pd.read_parquet(LGBM_DIR / "preds_calib_calibrated.parquet"),
        pd.read_parquet(CB_DIR / "preds_calib_calibrated.parquet"),
    )
    lg_test, cb_test = _align_frames(
        pd.read_parquet(LGBM_DIR / "preds_test_calibrated.parquet"),
        pd.read_parquet(CB_DIR / "preds_test_calibrated.parquet"),
    )

    y_calib = lg_calib["target_win"].to_numpy(dtype=np.int32)
    rk_calib = lg_calib["race_key"].to_numpy()

    best_w, blend_cv_grid = select_blend_weight_on_calib(
        lg_calib["ai_win_prob_raw"].to_numpy(),
        cb_calib["ai_win_prob_raw"].to_numpy(),
        y_calib,
        rk_calib,
    )

    # Fit ensemble calibrator strictly on Calib
    ens_calib_raw = _blend_raw_prob(
        lg_calib["ai_win_prob_raw"].to_numpy(),
        cb_calib["ai_win_prob_raw"].to_numpy(),
        best_w,
    )
    ens_test_raw = _blend_raw_prob(
        lg_test["ai_win_prob_raw"].to_numpy(),
        cb_test["ai_win_prob_raw"].to_numpy(),
        best_w,
    )
    ens_calibrator = fit_calibrator(
        "softmax_temp",
        ens_calib_raw,
        y_calib,
        rk_calib,
        calibration_version="ensemble_calibrator_v1",
    )

    def _build_ens_calibrated(base_df: pd.DataFrame, raw_probs: np.ndarray) -> pd.DataFrame:
        out = build_race_prediction_frame(base_df, raw_probs, "ensemble_lgbm_cb_v1")
        for col in ("suitei_pit_base_score", "win_payout", "place_payout", "place_odds", "prev1_speed_index", "career_starts", "baseline_prob"):
            if col in base_df.columns:
                out[col] = base_df[col].to_numpy()
        out["ai_win_prob"] = ens_calibrator.predict(out["ai_win_prob_raw"].to_numpy(), out["race_key"].to_numpy())
        out["calibration_version"] = "ensemble_calibrator_v1"
        out["ai_win_rank"] = (
            out.groupby("race_key", sort=False)["ai_win_prob"]
            .rank(ascending=False, method="first")
            .astype("int16")
        )
        return out

    ens_calib = _build_ens_calibrated(lg_calib, ens_calib_raw)
    ens_test = _build_ens_calibrated(lg_test, ens_test_raw)

    ENS_DIR.mkdir(parents=True, exist_ok=True)
    ens_calib.to_parquet(ENS_DIR / "preds_calib_calibrated.parquet", index=False)
    ens_test.to_parquet(ENS_DIR / "preds_test_calibrated.parquet", index=False)
    with (ENS_DIR / "calibrator_v1.pkl").open("wb") as f:
        pickle.dump(ens_calibrator, f)
    (ENS_DIR / "ensemble_config.json").write_text(
        json.dumps(
            {
                "model_version": "ensemble_lgbm_cb_v1",
                "w_lgbm": best_w,
                "w_catboost": round(1.0 - best_w, 4),
                "calibration_method": ens_calibrator.method,
                "temperature": float(ens_calibrator.temperature),
            },
            ensure_ascii=False,
            indent=2,
        ),
        encoding="utf-8",
    )

    # Compare all models cleanly on Calib and untouched Test
    comparison: dict[str, dict[str, Any]] = {"calib": {}, "test": {}}
    for split_name, frames in (
        ("calib", {"lgbm_win_v1": lg_calib, "catboost_win_v1": cb_calib, "ensemble_lgbm_cb_v1": ens_calib}),
        ("test", {"lgbm_win_v1": lg_test, "catboost_win_v1": cb_test, "ensemble_lgbm_cb_v1": ens_test}),
    ):
        base_df = frames["lgbm_win_v1"]
        comparison[split_name]["legacy_score_baseline"] = {
            "probability_metrics": evaluate_binary_probabilities(base_df["target_win"].to_numpy(), base_df["baseline_prob"].to_numpy()),
            "ranking_metrics": evaluate_race_ranking(base_df, "suitei_pit_base_score"),
        }
        for model_name, mdf in frames.items():
            comparison[split_name][model_name] = _evaluate_candidate_frame(mdf)

    # Adoption decision strictly from Calib 5-fold CV Log Loss
    lg_cv_ll = blend_cv_grid["1.0"]["log_loss"]
    cb_cv_ll = blend_cv_grid["0.0"]["log_loss"]
    best_cv_ll = blend_cv_grid[f"{best_w:.1f}"]["log_loss"]

    if best_w == 1.0:
        adopted = "lgbm_win_v1"
        reason = "Calib 5-fold CV LogLossにおいてLightGBM単独が最良であり、CatBoost追加による改善が認められなかったためLightGBMを継続採用。"
    elif best_w == 0.0:
        adopted = "catboost_win_v1"
        reason = f"Calib 5-fold CV LogLossがLightGBM単独({lg_cv_ll:.6f})からCatBoost単独({cb_cv_ll:.6f})へ改善したためCatBoostを採択。"
    else:
        adopted = "ensemble_lgbm_cb_v1"
        reason = (
            f"Calib 5-fold CV LogLossにおいて、LightGBM({best_w:.1f}) + CatBoost({1.0-best_w:.1f})のブレンド({best_cv_ll:.6f})が "
            f"LightGBM単独({lg_cv_ll:.6f})およびCatBoost単独({cb_cv_ll:.6f})を共に改善したためアンサンブルを採択。"
        )

    report = {
        "phase": "phase7_catboost_comparison",
        "generated_at_utc": datetime.now(timezone.utc).isoformat(),
        "selection_rule": "Minimum 5-fold GroupKFold LogLoss on Calib (2025) without touching Test (2026)",
        "calib_blend_grid": blend_cv_grid,
        "calib_selected_w_lgbm": best_w,
        "ensemble_temperature": float(ens_calibrator.temperature),
        "adopted_model": adopted,
        "adoption_reason": reason,
        "comparison": comparison,
    }
    REPORT_PATH.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")

    print("\n=== Calib 5-fold CV Blend Weight Search ===")
    for w_str, m in blend_cv_grid.items():
        print(f"  w_lgbm={w_str}: LogLoss={m['log_loss']:.6f}, Brier={m['brier_score']:.6f}, AUC={m['roc_auc']:.5f}, ECE={m['ece_10']:.5f}")

    print(f"\nAdopted (strictly from Calib CV): {adopted} (w_lgbm={best_w})")
    print("\n=== Untouched Test (2026) Model Comparison ===")
    print(f"{'Model':22s} {'LogLoss':>9s} {'Brier':>9s} {'AUC':>8s} {'ECE':>8s} {'Top1Win':>8s} {'Top3Cov':>8s} {'MRR':>8s} {'EV>=110 ROI':>12s}")
    for name in ("legacy_score_baseline", "lgbm_win_v1", "catboost_win_v1", "ensemble_lgbm_cb_v1"):
        row = comparison["test"][name]
        pm = row["probability_metrics"]
        rm = row["ranking_metrics"]
        ev_r = row.get("ev_backtest", {}).get("ev_ge_110", {}).get("actual_win_roi")
        ev_str = f"{ev_r:10.2f}%" if ev_r is not None else "        N/A"
        print(
            f"{name:22s} {pm['log_loss']:9.6f} {pm['brier_score']:9.6f} {pm['roc_auc']:8.5f} {pm['ece_10']:8.5f} "
            f"{rm['top1_win_rate']*100:7.2f}% {rm['top3_win_coverage']*100:7.2f}% {rm['winner_mrr']:8.5f} {ev_str}"
        )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
