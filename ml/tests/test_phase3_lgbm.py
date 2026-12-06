from __future__ import annotations

import json
import sys
from pathlib import Path

import numpy as np
import pandas as pd
import pytest

ML_DIR = Path(__file__).resolve().parents[1]
if str(ML_DIR) not in sys.path:
    sys.path.insert(0, str(ML_DIR))

from metrics import build_race_prediction_frame, evaluate_binary_probabilities, evaluate_race_ranking
from splits import make_time_splits


def test_make_time_splits_disjoint_and_chronological() -> None:
    rows = []
    for d, rk in [
        ("2023-12-28", "20231228-06-01"),
        ("2024-05-01", "20240501-05-01"),
        ("2025-05-01", "20250501-05-01"),
        ("2026-05-01", "20260501-05-01"),
    ]:
        for hn in (1, 2):
            rows.append({"date": d, "race_key": rk, "horse_number": hn})
    splits = make_time_splits(pd.DataFrame(rows))
    assert list(splits.keys()) == ["train", "valid", "calib", "test"]
    assert len(splits["train"]) == 2
    assert len(splits["test"]) == 2


def test_metrics_and_prediction_frame() -> None:
    df = pd.DataFrame(
        [
            {
                "id": "20260104-06-01-01",
                "race_key": "20260104-06-01",
                "race_id": "2026-01-04|中山|1",
                "date": "2026-01-04",
                "horse": "馬A",
                "horse_number": 1,
                "actual_field_size": 2,
                "target_win": 1,
                "target_place": 1,
                "finish": 1,
                "win_odds_clean": 2.0,
                "has_valid_odds": 1,
                "popularity_clean": 1.0,
                "win_payout": 200,
                "place_payout": 110,
                "place_odds": 1.1,
                "suitei_pit_base_score": 65.0,
                "prev1_speed_index": 72.0,
                "career_starts": 3,
            },
            {
                "id": "20260104-06-01-02",
                "race_key": "20260104-06-01",
                "race_id": "2026-01-04|中山|1",
                "date": "2026-01-04",
                "horse": "馬B",
                "horse_number": 2,
                "actual_field_size": 2,
                "target_win": 0,
                "target_place": 0,
                "finish": 2,
                "win_odds_clean": 5.0,
                "has_valid_odds": 1,
                "popularity_clean": 2.0,
                "win_payout": 0,
                "place_payout": 0,
                "place_odds": 0.0,
                "suitei_pit_base_score": 52.0,
                "prev1_speed_index": 60.0,
                "career_starts": 2,
            },
        ]
    )
    probs = np.array([0.4, 0.1])
    ev = evaluate_binary_probabilities(df["target_win"].to_numpy(), probs)
    assert ev["roc_auc"] == 1.0
    rk = evaluate_race_ranking(pd.DataFrame({"race_key": df["race_key"], "target_win": df["target_win"], "target_place": df["target_place"], "horse_number": df["horse_number"], "score": probs}), "score")
    assert rk["top1_win_rate"] == 1.0
    assert rk["top3_win_coverage"] == 1.0

    pred = build_race_prediction_frame(df, probs, "lgbm_win_v1")
    assert list(pred["ai_win_rank"]) == [1, 2]
    assert pred["ai_top2_prob_gap"].iloc[0] == pytest.approx(0.3, abs=1e-5)
    assert (pred["model_version"] == "lgbm_win_v1").all()
    assert pred["ai_win_prob_norm_raw"].sum() == pytest.approx(1.0, abs=1e-6)


def test_lgbm_artifacts_and_baseline_improvement() -> None:
    art_dir = ML_DIR / "artifacts" / "lgbm_win_v1"
    meta_path = art_dir / "metadata.json"
    if not meta_path.exists():
        pytest.skip("lgbm_win_v1 未学習のためスキップ")

    assert (art_dir / "model.txt").exists()
    for split in ("valid", "calib", "test"):
        p = art_dir / f"preds_{split}.parquet"
        assert p.exists()
        df = pd.read_parquet(p)
        assert not df["ai_win_prob_raw"].isna().any()
        assert not df["ai_win_rank"].isna().any()

    meta = json.loads(meta_path.read_text(encoding="utf-8"))
    test_m = meta["metrics"]["test"]
    assert test_m["lgbm_raw"]["log_loss"] < test_m["legacy_score_baseline"]["log_loss"]
    assert test_m["lgbm_raw"]["brier_score"] < test_m["legacy_score_baseline"]["brier_score"]
    assert test_m["lgbm_raw"]["roc_auc"] > test_m["legacy_score_baseline"]["roc_auc"]
    assert test_m["lgbm_ranking"]["top1_win_rate"] > test_m["legacy_score_ranking"]["top1_win_rate"]
    assert test_m["lgbm_ranking"]["top3_win_coverage"] > test_m["legacy_score_ranking"]["top3_win_coverage"]
