"""
勝率予測AI・ベースライン比較用の評価指標とレース内出力生成モジュール。
"""

from __future__ import annotations

import numpy as np
import pandas as pd
from sklearn.metrics import brier_score_loss, log_loss, roc_auc_score


def expected_calibration_error(y_true: np.ndarray, y_prob: np.ndarray, n_bins: int = 10) -> float:
    """等幅ビン（または確率領域）での Expected Calibration Error (ECE) を計算する。"""
    y_true = np.asarray(y_true, dtype=np.float64)
    y_prob = np.clip(np.asarray(y_prob, dtype=np.float64), 0.0, 1.0)
    bins = np.linspace(0.0, 1.0, n_bins + 1)
    ece = 0.0
    n = len(y_true)
    if n == 0:
        return 0.0
    for idx in range(n_bins):
        lo, hi = bins[idx], bins[idx + 1]
        if idx == n_bins - 1:
            mask = (y_prob >= lo) & (y_prob <= hi)
        else:
            mask = (y_prob >= lo) & (y_prob < hi)
        cnt = int(mask.sum())
        if cnt == 0:
            continue
        acc = float(y_true[mask].mean())
        conf = float(y_prob[mask].mean())
        ece += (cnt / n) * abs(acc - conf)
    return float(ece)


def evaluate_binary_probabilities(y_true: np.ndarray, y_prob: np.ndarray) -> dict[str, float]:
    y_t = np.asarray(y_true, dtype=np.int32)
    y_p = np.clip(np.asarray(y_prob, dtype=np.float64), 1e-7, 1.0 - 1e-7)
    return {
        "n_rows": int(len(y_t)),
        "positive_rate": round(float(y_t.mean()), 6),
        "mean_pred_prob": round(float(y_p.mean()), 6),
        "log_loss": round(float(log_loss(y_t, y_p)), 6),
        "brier_score": round(float(brier_score_loss(y_t, y_p)), 6),
        "roc_auc": round(float(roc_auc_score(y_t, y_p)), 6),
        "ece_10": round(float(expected_calibration_error(y_t, y_p, n_bins=10)), 6),
    }


def evaluate_race_ranking(df: pd.DataFrame, score_col: str) -> dict[str, float]:
    """
    レース単位での勝ち馬ランキング性能を算出する。
    スコアが高い順に 1, 2, ... 位を付け、同着や同点時も決定的に評価する。
    """
    work = df[["race_key", "target_win", "target_place", "horse_number", score_col]].copy()
    work = work.sort_values(
        ["race_key", score_col, "horse_number"],
        ascending=[True, False, True],
        kind="mergesort",
    )
    work["_rank"] = work.groupby("race_key", sort=False).cumcount() + 1

    # 1位予測馬の勝率・複勝率
    top1 = work[work["_rank"] == 1]
    n_races = len(top1)
    top1_win = float(top1["target_win"].mean()) if n_races else 0.0
    top1_place = float(top1["target_place"].mean()) if n_races else 0.0

    # 勝ち馬がいるレースでのランキング性能（Top3カバー率・MRR・平均順位）
    winners = work[work["target_win"] == 1]
    top3_cov = float((winners["_rank"] <= 3).mean()) if len(winners) else 0.0
    mrr = float((1.0 / winners["_rank"]).mean()) if len(winners) else 0.0
    mean_win_rank = float(winners["_rank"].mean()) if len(winners) else 0.0

    return {
        "n_races": int(n_races),
        "top1_win_rate": round(top1_win, 6),
        "top1_place_rate": round(top1_place, 6),
        "top3_win_coverage": round(top3_cov, 6),
        "winner_mrr": round(mrr, 6),
        "mean_winner_rank": round(mean_win_rank, 4),
    }


def build_race_prediction_frame(
    df: pd.DataFrame,
    raw_prob: np.ndarray,
    model_version: str,
) -> pd.DataFrame:
    """
    各馬の予測確率からレース内順位・上位馬差・基礎信頼度・モデルバージョン列を付与する。
    （Phase 4で確率校正とレース内合計100%正規化を実施する前提の基礎出力）
    """
    out_cols = [
        "id",
        "race_key",
        "race_id",
        "date",
        "horse",
        "horse_number",
        "actual_field_size",
        "target_win",
        "target_place",
        "finish",
        "win_odds_clean",
        "has_valid_odds",
        "popularity_clean",
        "win_payout",
        "place_payout",
        "place_odds",
        "suitei_pit_base_score",
        "prev1_speed_index",
        "career_starts",
    ]
    out = df[out_cols].copy()
    out["ai_win_prob_raw"] = np.clip(np.asarray(raw_prob, dtype=np.float64), 1e-7, 1.0 - 1e-7)

    # 同一レース内での単純合計正規化（参考値；本格的な確率校正は Phase 4 で実施）
    race_sum = out.groupby("race_key", sort=False)["ai_win_prob_raw"].transform("sum").clip(lower=1e-9)
    out["ai_win_prob_norm_raw"] = out["ai_win_prob_raw"] / race_sum

    # 勝率ランキング（同確率時は馬番昇順）
    out = out.sort_values(
        ["race_key", "ai_win_prob_raw", "horse_number"],
        ascending=[True, False, True],
        kind="mergesort",
    )
    out["ai_win_rank"] = out.groupby("race_key", sort=False).cumcount().add(1).astype("int16")

    # 上位馬の能力差（レース内1位と2位の raw 勝率差、および各馬と1位との差）
    top1_prob = out.groupby("race_key", sort=False)["ai_win_prob_raw"].transform("max")
    second_prob = (
        out.groupby("race_key", sort=False)["ai_win_prob_raw"]
        .transform(lambda s: s.iloc[1] if len(s) >= 2 else s.iloc[0])
    )
    out["ai_top2_prob_gap"] = (top1_prob - second_prob).astype("float32")
    out["ai_prob_diff_from_top"] = (top1_prob - out["ai_win_prob_raw"]).astype("float32")

    # 予測の信頼度（出走馬のうち前走データあり割合 × 上位集中度を 0..1 で表現した参考指標）
    prev_avail = (out["career_starts"] > 0).astype("float32")
    race_prev_ratio = prev_avail.groupby(out["race_key"], sort=False).transform("mean")
    out["ai_prediction_confidence"] = np.clip(
        race_prev_ratio * 0.6 + np.minimum(out["ai_top2_prob_gap"] / 0.15, 1.0) * 0.4,
        0.0,
        1.0,
    ).astype("float32")

    out["model_version"] = model_version
    return out.sort_values(["date", "race_key", "horse_number"], kind="mergesort").reset_index(drop=True)
