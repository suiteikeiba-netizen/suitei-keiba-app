"""Phase 6 unit & artifact verification tests for AI Upset Prediction Engine."""

from __future__ import annotations

import json
import sys
from pathlib import Path

import numpy as np
import pandas as pd

ML_DIR = Path(__file__).resolve().parents[1]
if str(ML_DIR) not in sys.path:
    sys.path.insert(0, str(ML_DIR))

from upset_features import (  # noqa: E402
    FORBIDDEN_UPSET_LEAK_COLUMNS,
    RACE_DATASET_PATH,
    UPSET_FEATURE_COLUMNS,
    UPSET_NO_ODDS_FEATURE_COLUMNS,
    build_race_upset_features,
)
from upset_model import (  # noqa: E402
    UPSET_ARTIFACT_DIR,
    assign_upset_tier,
    compute_upset_score,
)


def test_upset_feature_columns_no_leak() -> None:
    overlap = set(UPSET_FEATURE_COLUMNS) & set(FORBIDDEN_UPSET_LEAK_COLUMNS)
    assert not overlap, f"Leak columns found in UPSET_FEATURE_COLUMNS: {overlap}"

    for col in UPSET_NO_ODDS_FEATURE_COLUMNS:
        assert "odds" not in col.lower() and "market" not in col.lower() and "fav1" not in col.lower(), (
            f"Market/odds column leaked into UPSET_NO_ODDS_FEATURE_COLUMNS: {col}"
        )


def test_build_race_upset_features_with_and_without_odds() -> None:
    rows = []
    # Race 1: full odds & targets (favorite loses -> winner is 4th popular)
    r1 = [
        (1, 0.45, 2.0, 1.0, 0, "先行", 1, 72.0, 62.0),
        (2, 0.25, 3.8, 2.0, 0, "差し", 0, 68.0, 58.0),
        (3, 0.15, 6.5, 3.0, 0, "追込", 0, 60.0, 55.0),
        (4, 0.15, 14.0, 4.0, 1, "逃げ", 1, 59.0, 54.0),
    ]
    for hn, prob, odds, pop, tw, style, ff, sc, sp in r1:
        rows.append(
            {
                "id": f"R1-{hn}",
                "race_key": "R1",
                "race_id": "R1",
                "date": "2026-01-05",
                "year": 2026,
                "venue": "中山",
                "surface": "芝",
                "race_class": "1勝クラス",
                "track_condition": "良",
                "distance": 1600,
                "race_no": 10,
                "month": 1,
                "is_turf": 1,
                "is_dirt": 0,
                "is_jump": 0,
                "is_named_race": 0,
                "actual_field_size": 4,
                "horse_number": hn,
                "ai_win_prob": prob,
                "ai_win_prob_raw": prob,
                "win_odds_clean": odds,
                "popularity_clean": pop,
                "target_win": tw,
                "win_payout": 1400 if tw == 1 else 0,
                "prev1_running_style": style,
                "prev_front_runner_flag": ff,
                "prev1_pci": 52.0,
                "prev1_rpci": 51.0,
                "suitei_pit_base_score": sc,
                "prev1_speed_index": sp,
                "career_starts": 5,
                "days_since_prev": 28.0,
                "jockey_change_flag": 0,
                "abs_distance_diff": 0.0,
                "surface_change": 0,
                "jockey_pit_win_rate": 0.12,
                "sire_pit_win_rate": 0.10,
                "body_weight_diff_abs": 4.0,
            }
        )

    # Race 2: pre-odds live case (win_odds_clean=NaN, popularity_clean=NaN)
    for hn, prob in ((1, 0.30), (2, 0.30), (3, 0.20), (4, 0.20)):
        rows.append(
            {
                "id": f"R2-{hn}",
                "race_key": "R2",
                "race_id": "R2",
                "date": "2026-01-05",
                "year": 2026,
                "venue": "京都",
                "surface": "ダート",
                "race_class": "未勝利",
                "track_condition": "良",
                "distance": 1200,
                "race_no": 2,
                "month": 1,
                "is_turf": 0,
                "is_dirt": 1,
                "is_jump": 0,
                "is_named_race": 0,
                "actual_field_size": 4,
                "horse_number": hn,
                "ai_win_prob": prob,
                "ai_win_prob_raw": prob,
                "win_odds_clean": np.nan,
                "popularity_clean": np.nan,
                "target_win": 0,
                "win_payout": 0,
                "prev1_running_style": "差し",
                "prev_front_runner_flag": 0,
                "prev1_pci": 48.0,
                "prev1_rpci": 49.0,
                "suitei_pit_base_score": 50.0,
                "prev1_speed_index": np.nan,
                "career_starts": 1,
                "days_since_prev": 90.0,
                "jockey_change_flag": 1,
                "abs_distance_diff": 400.0,
                "surface_change": 1,
                "jockey_pit_win_rate": 0.08,
                "sire_pit_win_rate": 0.09,
                "body_weight_diff_abs": 2.0,
            }
        )

    df = pd.DataFrame(rows)
    res = build_race_upset_features(df, include_targets=True).set_index("race_key")
    assert set(res.index) == {"R1", "R2"}

    # R1 checks
    assert np.isclose(res.loc["R1", "ai_top1_prob"], 0.45)
    assert np.isclose(res.loc["R1", "ai_top1_top2_gap"], 0.20)
    assert res.loc["R1", "nige_count"] == 1.0
    assert res.loc["R1", "ai_market_top1_match"] == 1.0
    assert res.loc["R1", "ai_market_top3_overlap"] == 3.0
    assert res.loc["R1", "target_fav1_loses"] == 1.0
    assert res.loc["R1", "target_upset_top3"] == 1.0

    # R2 checks (missing odds -> market fields NaN cleanly, structural fields finite)
    assert np.isnan(res.loc["R2", "market_fav1_odds"])
    assert np.isnan(res.loc["R2", "ai_market_l1_divergence"])
    assert np.isfinite(res.loc["R2", "ai_prob_norm_entropy"])
    assert res.loc["R2", "low_experience_ratio"] == 1.0
    assert res.loc["R2", "layoff_ratio"] == 1.0


def test_upset_score_and_tier_assignment() -> None:
    scores = compute_upset_score(np.array([0.40, 0.65, 0.85]), np.array([0.10, 0.35, 0.55]))
    assert np.allclose(scores, [25.0, 50.0, 70.0])
    tiers = assign_upset_tier(scores, low_upper=45.0, high_lower=55.0)
    assert tiers.tolist() == ["低波乱", "中波乱", "高波乱"]


def test_phase6_artifacts_and_evaluation() -> None:
    assert RACE_DATASET_PATH.exists(), "race_upset_dataset.parquet missing"
    meta_path = UPSET_ARTIFACT_DIR / "upset_metadata.json"
    assert meta_path.exists(), "upset_metadata.json missing"
    for fname in (
        "fav1_loses_model.txt",
        "upset_top3_model.txt",
        "fav1_loses_calibrator.pkl",
        "upset_top3_calibrator.pkl",
        "upset_preds_calib.parquet",
        "upset_preds_test.parquet",
    ):
        assert (UPSET_ARTIFACT_DIR / fname).exists(), f"Missing artifact: {fname}"

    meta = json.loads(meta_path.read_text(encoding="utf-8"))
    for key in ("fav1_loses", "upset_top3"):
        te = meta[key]["metrics"]["test_calibrated"]
        base = meta[key]["metrics"]["test_constant_baseline"]
        assert te["log_loss"] < base["log_loss"], f"{key} did not beat constant baseline LogLoss"
        assert te["roc_auc"] > 0.55, f"{key} ROC-AUC unexpectedly low: {te['roc_auc']}"

    # Monotonic separation across 低波乱 < 中波乱 < 高波乱 on both Calib and Test
    for split in ("calib", "test"):
        tiers = {r["tier"]: r for r in meta["tier_evaluation"][split]}
        assert tiers["低波乱"]["actual_fav1_loses_rate"] < tiers["中波乱"]["actual_fav1_loses_rate"] < tiers["高波乱"]["actual_fav1_loses_rate"]
        assert tiers["低波乱"]["actual_upset_top3_rate"] < tiers["中波乱"]["actual_upset_top3_rate"] < tiers["高波乱"]["actual_upset_top3_rate"]

    test_df = pd.read_parquet(UPSET_ARTIFACT_DIR / "upset_preds_test.parquet")
    assert len(test_df) == 3234
    assert test_df["prob_fav1_loses"].between(0.0, 1.0).all()
    assert test_df["prob_upset_top3"].between(0.0, 1.0).all()
    assert set(test_df["upset_tier"].unique()) == {"低波乱", "中波乱", "高波乱"}
