"""Phase 5 unit & artifact verification tests for Expected Value engine."""

from __future__ import annotations

import json
import sys
from pathlib import Path

import numpy as np
import pandas as pd

ML_DIR = Path(__file__).resolve().parents[1]
if str(ML_DIR) not in sys.path:
    sys.path.insert(0, str(ML_DIR))

from expected_value import (  # noqa: E402
    CALIB_EV_PATH,
    EV_REPORT_PATH,
    TEST_EV_PATH,
    backtest_ev_strategies,
    compute_expected_value_frame,
    evaluate_win_bet_subset,
)


def test_ev_formulas_and_takeout_normalization() -> None:
    df = pd.DataFrame(
        {
            "race_key": ["R1", "R1", "R1"],
            "ai_win_prob": [0.50, 0.30, 0.20],
            "win_odds_clean": [2.5, 4.0, 5.0],
            "has_valid_odds": [1, 1, 1],
            "ai_win_rank": [1, 2, 3],
            "target_win": [1, 0, 0],
            "win_payout": [250, 0, 0],
        }
    )
    ev = compute_expected_value_frame(df)

    # expected_roi = ai_win_prob * win_odds * 100
    assert np.allclose(ev["expected_roi"], [125.0, 120.0, 100.0])
    # expected_edge = ai_win_prob * win_odds - 1
    assert np.allclose(ev["expected_edge"], [0.25, 0.20, 0.00])
    # market_implied_prob = 1 / win_odds
    assert np.allclose(ev["market_implied_prob"], [0.40, 0.25, 0.20])
    # race_overround = 0.40 + 0.25 + 0.20 = 0.85 < 1.0 -> normalized guarded as NaN;
    # test complete race >= 1.0 below:
    assert ev["market_implied_prob_norm"].isna().all()

    df_complete = pd.DataFrame(
        {
            "race_key": ["R2", "R2", "R2"],
            "ai_win_prob": [0.50, 0.30, 0.20],
            "win_odds_clean": [1.9, 3.2, 5.0],  # overround = 1.0388 >= 1.0; EV = 95, 96, 100
            "has_valid_odds": [1, 1, 1],
            "ai_win_rank": [1, 2, 3],
            "target_win": [0, 1, 0],
        }
    )
    ev2 = compute_expected_value_frame(df_complete)
    assert np.isclose(ev2["market_implied_prob_norm"].sum(), 1.0, atol=1e-12)
    assert np.allclose(
        ev2["prob_edge"],
        ev2["ai_win_prob"] - ev2["market_implied_prob_norm"],
        atol=1e-12,
    )
    assert list(ev2["ai_ev_rank"]) == [3.0, 2.0, 1.0]


def test_missing_odds_never_computed_and_excluded_from_backtest() -> None:
    df = pd.DataFrame(
        {
            "race_key": ["R1", "R1", "R1", "R1"],
            "ai_win_prob": [0.40, 0.30, 0.20, 0.10],
            "win_odds_clean": [2.0, 0.0, np.nan, 15.0],
            "has_valid_odds": [1, 0, 0, 1],
            "ai_win_rank": [1, 2, 3, 4],
            "target_win": [0, 1, 0, 1],
            "win_payout": [0, 0, 0, 1500],
        }
    )
    ev = compute_expected_value_frame(df)

    assert ev["ev_computable"].tolist() == [True, False, False, True]
    for col in ("expected_roi", "expected_edge", "market_implied_prob", "market_implied_prob_norm", "prob_edge", "ai_ev_rank"):
        assert np.isnan(ev.loc[1, col])
        assert np.isnan(ev.loc[2, col])

    # Horse 3 (index 3): ai_win_prob=0.10, win_odds=15.0 -> expected_roi=150.0
    assert np.isclose(ev.loc[3, "expected_roi"], 150.0)
    assert np.isclose(ev.loc[0, "expected_roi"], 80.0)

    metrics = evaluate_win_bet_subset(ev)
    assert metrics["bets"] == 2
    assert metrics["wins"] == 1
    assert np.isclose(metrics["total_stake"], 200.0)
    assert np.isclose(metrics["total_return"], 1500.0)
    assert np.isclose(metrics["actual_win_roi"], 750.0)

    bt = backtest_ev_strategies(ev)
    assert bt["total_rows"] == 4
    assert bt["ev_computable_rows"] == 2
    assert bt["skipped_missing_odds_rows"] == 2


def test_phase5_artifacts_exist_and_consistent() -> None:
    assert EV_REPORT_PATH.exists(), "ev_report.json missing"
    assert CALIB_EV_PATH.exists(), "preds_calib_ev.parquet missing"
    assert TEST_EV_PATH.exists(), "preds_test_ev.parquet missing"

    report = json.loads(EV_REPORT_PATH.read_text(encoding="utf-8"))
    assert report["phase"] == "phase5_expected_value"
    assert report["test"]["total_rows"] == 44203
    assert report["test"]["total_races"] == 3234

    test_df = pd.read_parquet(TEST_EV_PATH)
    invalid = test_df[test_df["ev_computable"] == False]  # noqa: E712
    assert len(invalid) == report["test"]["skipped_missing_odds_rows"]
    assert invalid["expected_roi"].isna().all()
    assert invalid["expected_edge"].isna().all()
    assert invalid["market_implied_prob"].isna().all()

    valid = test_df[test_df["ev_computable"] == True]  # noqa: E712
    assert len(valid) == report["test"]["ev_computable_rows"]
    assert np.allclose(
        valid["expected_roi"],
        valid["ai_win_prob"] * valid["win_odds_clean"] * 100.0,
        rtol=1e-6,
    )
    assert np.allclose(
        valid["expected_edge"],
        valid["ai_win_prob"] * valid["win_odds_clean"] - 1.0,
        rtol=1e-6,
    )
    assert np.allclose(
        valid["market_implied_prob"],
        1.0 / valid["win_odds_clean"],
        rtol=1e-6,
    )
    assert (valid["expected_roi"] >= 0).all()
