"""新AI (v2) vs 旧AI (v1) の精度・回収率比較および、調教基準タイム比較・3つの新視点の効果検証スクリプト。"""

from __future__ import annotations

import json
from pathlib import Path
import sys
from typing import Any

import numpy as np
import pandas as pd

ML_DIR = Path(__file__).resolve().parent
DATA_DIR = ML_DIR / "data"
ART_DIR = ML_DIR / "artifacts"


def _subset_stats(df: pd.DataFrame) -> dict[str, Any]:
    n = int(len(df))
    if n == 0:
        return {"starts": 0, "wins": 0, "win_rate": None, "place_rate": None, "win_roi": None, "place_roi": None, "avg_ai_prob": None}
    wins = int((df["target_win"] == 1).sum())
    places = int((df["target_place"] == 1).sum())
    valid_odds = df[df["has_valid_odds"] == 1]
    if len(valid_odds):
        w_ret = np.where(valid_odds["target_win"] == 1, np.where(valid_odds["win_payout"] > 0, valid_odds["win_payout"], valid_odds["win_odds_clean"] * 100.0), 0.0)
        win_roi = round(float(w_ret.mean()), 1)
    else:
        win_roi = None
    p_ret = np.where(df["target_place"] == 1, np.where(df["place_payout"] > 0, df["place_payout"], df["place_odds"] * 100.0), 0.0)
    place_roi = round(float(p_ret.mean()), 1)
    return {
        "starts": n,
        "wins": wins,
        "win_rate": round(float(wins / n) * 100.0, 2),
        "place_rate": round(float(places / n) * 100.0, 2),
        "win_roi": win_roi,
        "place_roi": place_roi,
        "avg_ai_prob": round(float(df["ai_win_prob"].mean()) * 100.0, 2) if "ai_win_prob" in df.columns else None,
    }


def main() -> int:
    v1_comp = json.loads((ART_DIR / "v1_baseline_snapshot.json").read_text(encoding="utf-8"))
    v2_comp = json.loads((ART_DIR / "model_comparison_phase7.json").read_text(encoding="utf-8"))
    v1_ds_sum = json.loads((ART_DIR / "v1_dataset_summary_snapshot.json").read_text(encoding="utf-8"))
    v2_ds_sum = json.loads((DATA_DIR / "dataset_summary.json").read_text(encoding="utf-8"))
    v1_up = json.loads((ART_DIR / "v1_upset_snapshot.json").read_text(encoding="utf-8"))
    v2_up = json.loads((ART_DIR / "upset_v1" / "upset_metadata.json").read_text(encoding="utf-8"))
    lgbm_meta = json.loads((ART_DIR / "lgbm_win_v1" / "metadata.json").read_text(encoding="utf-8"))

    ds = pd.read_parquet(DATA_DIR / "dataset.parquet")
    ens_test = pd.read_parquet(ART_DIR / "ensemble_lgbm_cb_v1" / "preds_test_calibrated.parquet")
    test_ds = ds[ds["date"].astype(str) > "2025-12-31"].copy()
    merged = test_ds.merge(
        ens_test[["id", "ai_win_prob", "ai_win_rank"]],
        on="id",
        how="inner",
        validate="one_to_one",
    )

    # Top1 ROI on Test
    top1 = merged[merged["ai_win_rank"] == 1]
    top1_stats = _subset_stats(top1)

    # 1. 調教基準タイム比較の効果 (2026 Test)
    tr_valid = merged[merged["train_bench_zscore"].notna()]
    training_breakdown = {
        "coverage_test": round(float(merged["train_bench_zscore"].notna().mean()) * 100.0, 1),
        "good_training (z>=0.85)": _subset_stats(tr_valid[tr_valid["train_bench_zscore"] >= 0.85]),
        "above_avg (0.35<=z<0.85)": _subset_stats(tr_valid[(tr_valid["train_bench_zscore"] >= 0.35) & (tr_valid["train_bench_zscore"] < 0.85)]),
        "average (-0.5<z<0.35)": _subset_stats(tr_valid[(tr_valid["train_bench_zscore"] > -0.5) & (tr_valid["train_bench_zscore"] < 0.35)]),
        "below_avg (-1.0<z<=-0.5)": _subset_stats(tr_valid[(tr_valid["train_bench_zscore"] > -1.0) & (tr_valid["train_bench_zscore"] <= -0.5)]),
        "poor_training (z<=-1.0)": _subset_stats(tr_valid[tr_valid["train_bench_zscore"] <= -1.0]),
    }

    # 2. 新視点1: 継続騎乗回数 (2026 Test)
    streak_breakdown = {
        "new_ride_or_debut (1戦目)": _subset_stats(merged[merged["ride_streak_count"] == 1]),
        "consecutive_2_to_3 (2〜3戦連続)": _subset_stats(merged[merged["ride_streak_count"].isin([2, 3])]),
        "consecutive_4_plus (4戦連続以上)": _subset_stats(merged[merged["ride_streak_count"] >= 4]),
    }

    # 3. 新視点2: 未勝利戦キャリア1戦の過剰人気馬 (2026 Test, 1〜3番人気)
    m_c1_pop = merged[(merged["is_maiden_career1"] == 1) & (merged["popularity_clean"].between(1, 3))]
    maiden_c1_breakdown = {
        "all_popular_maiden_c1 (1-3人気)": _subset_stats(m_c1_pop),
        "high_overrated_risk (risk>=3.0: 着順良・時計遅/着差大)": _subset_stats(m_c1_pop[m_c1_pop["maiden_c1_overrated_risk"] >= 3.0]),
        "clean_strong_c1 (risk<1.0: 時計裏付けあり)": _subset_stats(m_c1_pop[m_c1_pop["maiden_c1_overrated_risk"] < 1.0]),
    }

    # 4. 新視点3: 海外帰り初戦 (2026 Test + Full 10y for larger G1 sample)
    ov_test = merged[merged["is_return_from_overseas"] == 1]
    ov_all_10y = ds[ds["is_return_from_overseas"] == 1]
    ov_g1_10y = ds[ds["is_overseas_return_to_g1"] == 1]
    dom_g1_10y = ds[(ds["race_class"] == "G1") & (ds["is_return_from_overseas"] == 0)]
    overseas_breakdown = {
        "test_2026_overseas_return": _subset_stats(ov_test),
        "full_10y_overseas_return": _subset_stats(ov_all_10y),
        "full_10y_overseas_return_to_g1": _subset_stats(ov_g1_10y),
        "full_10y_domestic_g1_for_ref": _subset_stats(dom_g1_10y),
    }

    # Feature importance highlights for new features
    new_feat_keywords = ("impost", "class", "train_", "ride_streak", "jockey_horse", "maiden_c1", "overseas", "finish_vs_speed", "prev1_margin", "prev1_speed")
    top_feats = lgbm_meta.get("top_features_by_gain", [])
    highlighted_feats = [f for f in top_feats if any(k in f["feature"] for k in new_feat_keywords)]

    report = {
        "data_quality_before_after": {
            "v1": {
                "rows": v1_ds_sum["rows"],
                "impost_coverage": v1_ds_sum["impost_coverage"],
                "prev_margin_coverage": v1_ds_sum["prev_margin_coverage"],
                "prev_speed_coverage": v1_ds_sum["prev_speed_coverage"],
                "feature_count": v1_ds_sum["feature_count"],
            },
            "v2": {
                "rows": v2_ds_sum["rows"],
                "impost_coverage": v2_ds_sum["impost_coverage"],
                "prev_margin_coverage": v2_ds_sum["prev_margin_coverage"],
                "prev_speed_coverage": v2_ds_sum["prev_speed_coverage"],
                "training_bench_coverage": v2_ds_sum.get("training_bench_coverage"),
                "overseas_return_count": v2_ds_sum.get("overseas_return_count"),
                "maiden_career1_count": v2_ds_sum.get("maiden_career1_count"),
                "ride_streak_ge4_count": v2_ds_sum.get("ride_streak_ge4_count"),
                "feature_count": v2_ds_sum["feature_count"],
            },
        },
        "win_model_comparison_test_2026": {
            "v1_ensemble": v1_comp["comparison"]["test"]["ensemble_lgbm_cb_v1"],
            "v2_ensemble": v2_comp["comparison"]["test"]["ensemble_lgbm_cb_v1"],
            "v2_top1_roi": top1_stats,
        },
        "upset_model_comparison_test_2026": {
            "v1_fav1_loses": v1_up["fav1_loses"]["metrics"]["test_calibrated"],
            "v2_fav1_loses": v2_up["fav1_loses"]["metrics"]["test_calibrated"],
            "v1_upset_top3": v1_up["upset_top3"]["metrics"]["test_calibrated"],
            "v2_upset_top3": v2_up["upset_top3"]["metrics"]["test_calibrated"],
        },
        "training_benchmark_impact_2026": training_breakdown,
        "ride_streak_impact_2026": streak_breakdown,
        "maiden_career1_impact_2026": maiden_c1_breakdown,
        "overseas_return_impact": overseas_breakdown,
        "highlighted_top_features": highlighted_feats,
    }

    out_path = ART_DIR / "v2_impact_report.json"
    out_path.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    print(json.dumps(report, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
