"""
Phase 4: 確率校正・バックテストモジュール。

- Calib（2025年: 47,497走 / 3,455レース）のみを使って scikit-learn による確率校正を学習し、
  Test（2026年: 44,203走 / 3,234レース）で校正精度・信頼性曲線・バックテストを評価する。
- 同一レース内の全頭の勝率合計が 100%（1.0）になるよう整合性を確保する。
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timezone
import json
import pickle
import sys
import time
from pathlib import Path

import numpy as np
import pandas as pd
from sklearn.model_selection import GroupKFold

ML_DIR = Path(__file__).resolve().parent
if str(ML_DIR) not in sys.path:
    sys.path.insert(0, str(ML_DIR))

from calibrator_model import RaceCalibrator, fit_calibrator
from metrics import evaluate_binary_probabilities, evaluate_race_ranking

MODEL_VERSION = "lgbm_win_v1"
CALIBRATION_VERSION = "calibrator_v1"
ARTIFACT_DIR = ML_DIR / "artifacts" / MODEL_VERSION


def reliability_bins(y_true: np.ndarray, y_prob: np.ndarray) -> list[dict]:
    """勝率帯別の実測勝率 vs 予測勝率テーブルを作成する。"""
    edges = [0.0, 0.02, 0.05, 0.08, 0.12, 0.18, 0.25, 0.40, 1.01]
    labels = ["0-2%", "2-5%", "5-8%", "8-12%", "12-18%", "18-25%", "25-40%", "40%+"]
    y_t = np.asarray(y_true, dtype=np.float64)
    y_p = np.asarray(y_prob, dtype=np.float64)
    rows: list[dict] = []
    for idx, label in enumerate(labels):
        lo, hi = edges[idx], edges[idx + 1]
        mask = (y_p >= lo) & (y_p < hi)
        cnt = int(mask.sum())
        if cnt == 0:
            rows.append({"band": label, "count": 0, "wins": 0, "pred_win_rate": None, "actual_win_rate": None, "abs_diff": None})
            continue
        pred_mean = float(y_p[mask].mean())
        actual_mean = float(y_t[mask].mean())
        rows.append(
            {
                "band": label,
                "count": cnt,
                "wins": int(y_t[mask].sum()),
                "pred_win_rate": round(pred_mean, 5),
                "actual_win_rate": round(actual_mean, 5),
                "abs_diff": round(abs(pred_mean - actual_mean), 5),
            }
        )
    return rows


def select_best_method_on_calib(df_calib: pd.DataFrame) -> tuple[str, dict[str, dict]]:
    """Calibデータ内のレースグループ5-fold CVで最適校正手法を選定する（Testには一切触れない）。"""
    methods = ["raw_norm", "platt_norm", "isotonic_norm", "softmax_temp", "isotonic_temp"]
    gkf = GroupKFold(n_splits=5)
    raw = df_calib["ai_win_prob_raw"].to_numpy()
    y = df_calib["target_win"].to_numpy()
    rk = df_calib["race_key"].to_numpy()

    cv_summary: dict[str, dict] = {}
    for method in methods:
        oof = np.zeros(len(df_calib), dtype=np.float64)
        for tr_idx, va_idx in gkf.split(raw, y, groups=rk):
            cal = fit_calibrator(method, raw[tr_idx], y[tr_idx], rk[tr_idx])
            oof[va_idx] = cal.predict(raw[va_idx], rk[va_idx])
        cv_summary[method] = evaluate_binary_probabilities(y, oof)

    # Log Loss 最小かつ ECE 良好な手法を選定
    best = min(methods, key=lambda m: (cv_summary[m]["log_loss"], cv_summary[m]["ece_10"]))
    return best, cv_summary


def main() -> int:
    started_at = datetime.now(timezone.utc).isoformat()
    t0 = time.time()

    calib_path = ARTIFACT_DIR / "preds_calib.parquet"
    test_path = ARTIFACT_DIR / "preds_test.parquet"
    if not calib_path.exists() or not test_path.exists():
        raise FileNotFoundError("Phase 3 の preds_calib.parquet / preds_test.parquet が見つかりません。")

    df_calib = pd.read_parquet(calib_path)
    df_test = pd.read_parquet(test_path)

    best_method, calib_cv = select_best_method_on_calib(df_calib)
    print(f"Calib 5-fold CV 最良校正手法: {best_method}")
    for m, stats in calib_cv.items():
        print(f"  {m:14s}: log_loss={stats['log_loss']:.6f}, brier={stats['brier_score']:.6f}, ece={stats['ece_10']:.6f}")

    # Calib 全件で最良校正モデルをフィット
    calibrator = fit_calibrator(
        best_method,
        df_calib["ai_win_prob_raw"].to_numpy(),
        df_calib["target_win"].to_numpy(),
        df_calib["race_key"],
    )
    # 比較用：既存スコアベースラインも Calib で softmax_temp 校正・レース内正規化（公正な比較）
    base_cal = fit_calibrator(
        "softmax_temp",
        df_calib["baseline_prob"].to_numpy(),
        df_calib["target_win"].to_numpy(),
        df_calib["race_key"],
    )

    for split_name, part in (("calib", df_calib), ("test", df_test)):
        cal_prob = calibrator.predict(part["ai_win_prob_raw"].to_numpy(), part["race_key"])
        part = part.copy()
        part["ai_win_prob"] = cal_prob
        part["calibration_version"] = CALIBRATION_VERSION

        # レース内合計 100% 検証
        sums = part.groupby("race_key", sort=False)["ai_win_prob"].sum()
        max_err = float(np.abs(sums - 1.0).max())
        if max_err > 1e-6:
            raise RuntimeError(f"{split_name} でレース内勝率合計が 1.0 から乖離: max_err={max_err}")

        # 勝率ランキング・上位馬能力差を校正後確率ベースで更新
        part = part.sort_values(
            ["race_key", "ai_win_prob", "horse_number"],
            ascending=[True, False, True],
            kind="mergesort",
        )
        part["ai_win_rank"] = part.groupby("race_key", sort=False).cumcount().add(1).astype("int16")
        top1_p = part.groupby("race_key", sort=False)["ai_win_prob"].transform("max")
        second_p = part.groupby("race_key", sort=False)["ai_win_prob"].transform(lambda s: s.iloc[1] if len(s) >= 2 else s.iloc[0])
        part["ai_top2_prob_gap"] = (top1_p - second_p).astype("float32")
        part["ai_prob_diff_from_top"] = (top1_p - part["ai_win_prob"]).astype("float32")
        part = part.sort_values(["date", "race_key", "horse_number"], kind="mergesort").reset_index(drop=True)
        part.to_parquet(ARTIFACT_DIR / f"preds_{split_name}_calibrated.parquet", index=False)

        if split_name == "test":
            df_test_cal = part

    # Test での詳細バックテスト評価
    y_test = df_test_cal["target_win"].to_numpy()
    p_raw = df_test_cal["ai_win_prob_raw"].to_numpy()
    p_cal = df_test_cal["ai_win_prob"].to_numpy()
    p_base_cal = base_cal.predict(df_test_cal["baseline_prob"].to_numpy(), df_test_cal["race_key"])

    test_metrics = {
        "uncalibrated_raw": evaluate_binary_probabilities(y_test, p_raw),
        "calibrated_ai": evaluate_binary_probabilities(y_test, p_cal),
        "calibrated_legacy_baseline": evaluate_binary_probabilities(y_test, p_base_cal),
        "calibrated_ai_ranking": evaluate_race_ranking(df_test_cal, "ai_win_prob"),
        "legacy_baseline_ranking": evaluate_race_ranking(df_test_cal, "suitei_pit_base_score"),
        "race_sum_max_abs_error": float(np.abs(df_test_cal.groupby("race_key")["ai_win_prob"].sum() - 1.0).max()),
        "reliability_bins_test": reliability_bins(y_test, p_cal),
        "reliability_bins_raw_test": reliability_bins(y_test, p_raw),
    }

    # 簡易ランク別バックテスト（勝率AI順位 1〜5位の単勝・複勝実績；オッズ有効行のみ）
    valid_odds_mask = df_test_cal["has_valid_odds"] == 1
    rank_backtest = []
    for rank in (1, 2, 3, 4, 5):
        sub = df_test_cal[df_test_cal["ai_win_rank"] == rank]
        sub_odds = sub[sub["has_valid_odds"] == 1]
        win_roi = float((sub_odds["target_win"] * sub_odds["win_odds_clean"] * 100).mean()) if len(sub_odds) else 0.0
        place_roi = float((sub["target_place"] * sub["place_odds"] * 100).mean()) if len(sub) else 0.0
        rank_backtest.append(
            {
                "ai_rank": rank,
                "starts": int(len(sub)),
                "win_rate": round(float(sub["target_win"].mean()), 4),
                "place_rate": round(float(sub["target_place"].mean()), 4),
                "avg_pred_prob": round(float(sub["ai_win_prob"].mean()), 4),
                "win_roi_valid_odds": round(win_roi, 1),
                "place_roi_all": round(place_roi, 1),
            }
        )
    test_metrics["rank_backtest_test"] = rank_backtest

    # モデル保存
    with (ARTIFACT_DIR / f"{CALIBRATION_VERSION}.pkl").open("wb") as fp:
        pickle.dump(calibrator, fp)

    report = {
        "model_version": MODEL_VERSION,
        "calibration_version": CALIBRATION_VERSION,
        "selected_method": best_method,
        "selected_temperature": round(float(calibrator.temperature), 6),
        "started_at": started_at,
        "completed_at": datetime.now(timezone.utc).isoformat(),
        "elapsed_sec": round(time.time() - t0, 2),
        "calib_cv_metrics": calib_cv,
        "test_evaluation": test_metrics,
        "valid_odds_coverage_test": round(float(valid_odds_mask.mean()), 4),
    }
    (ARTIFACT_DIR / "calibration_report.json").write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")

    print("\n=== Phase 4 Test (2026年 3,234レース) 校正結果 ===")
    print(json.dumps(
        {
            "selected_method": best_method,
            "uncalibrated_raw": test_metrics["uncalibrated_raw"],
            "calibrated_ai": test_metrics["calibrated_ai"],
            "calibrated_legacy_baseline": test_metrics["calibrated_legacy_baseline"],
            "race_sum_max_abs_error": test_metrics["race_sum_max_abs_error"],
        },
        ensure_ascii=False,
        indent=2,
    ))
    print("\n勝率帯別キャリブレーション精度 (Test):")
    for row in test_metrics["reliability_bins_test"]:
        print(f"  {row['band']:8s} n={row['count']:5d} pred={row['pred_win_rate']} actual={row['actual_win_rate']} diff={row['abs_diff']}")
    print("\nAI勝率順位別バックテスト (Test):")
    for row in rank_backtest:
        print(f"  Rank {row['ai_rank']}: n={row['starts']:4d} pred={row['avg_pred_prob']:.2%} win={row['win_rate']:.2%} place={row['place_rate']:.2%} winROI(有効オッズ)={row['win_roi_valid_odds']}% placeROI={row['place_roi_all']}%")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
