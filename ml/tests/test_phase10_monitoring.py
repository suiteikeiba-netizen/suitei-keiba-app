"""Phase 10 unit & integration tests for live production monitoring."""

from __future__ import annotations

import json
import sys
from pathlib import Path

ML_DIR = Path(__file__).resolve().parents[1]
if str(ML_DIR) not in sys.path:
    sys.path.insert(0, str(ML_DIR))

from monitor_production import MONITORING_REPORT_PATH, evaluate_live_predictions  # noqa: E402


def test_evaluate_live_predictions_settled_and_integrity() -> None:
    pred_races = [
        {
            "race_id": "2026-12-06|中山|11",
            "race_key": "20261206-06-11",
            "race_date": "2026-12-06",
            "prob_fav1_loses": 0.55,
            "prob_upset_top3": 0.22,
            "upset_score": 38.5,
            "upset_tier": "低波乱",
            "race_uncertainty": 0.62,
        }
    ]
    pred_horses = [
        {
            "id": "2026-12-06|中山|11-1",
            "race_id": "2026-12-06|中山|11",
            "race_key": "20261206-06-11",
            "horse_number": 1,
            "is_scratched": False,
            "ai_win_prob": 0.50,
            "win_odds": 2.4,
            "expected_roi": 120.0,
            "ev_computable": True,
        },
        {
            "id": "2026-12-06|中山|11-2",
            "race_id": "2026-12-06|中山|11",
            "race_key": "20261206-06-11",
            "horse_number": 2,
            "is_scratched": False,
            "ai_win_prob": 0.30,
            "win_odds": 4.0,
            "expected_roi": 120.0,
            "ev_computable": True,
        },
        {
            "id": "2026-12-06|中山|11-3",
            "race_id": "2026-12-06|中山|11",
            "race_key": "20261206-06-11",
            "horse_number": 3,
            "is_scratched": False,
            "ai_win_prob": 0.20,
            "win_odds": None,
            "expected_roi": None,
            "ev_computable": False,
        },
    ]
    settled = [
        {"id": "20261206-06-11-01", "date": "2026-12-06", "venue": "中山", "finish": 1, "popularity": 1, "win_odds": 2.4, "win_payout": 240, "place_payout": 130},
        {"id": "20261206-06-11-02", "date": "2026-12-06", "venue": "中山", "finish": 2, "popularity": 2, "win_odds": 4.0, "win_payout": 0, "place_payout": 150},
        {"id": "20261206-06-11-03", "date": "2026-12-06", "venue": "中山", "finish": 3, "popularity": 3, "win_odds": 6.5, "win_payout": 0, "place_payout": 210},
    ]
    models = [{"model_version": "ensemble_lgbm_cb_v1", "role": "win_probability", "is_active": True, "training_completed_at": "2026-12-06T00:00:00+00:00"}]

    report = evaluate_live_predictions(pred_races, pred_horses, settled, models)
    assert report["predicted_races"] == 1
    assert report["settled_races"] == 1
    assert report["pending_races"] == 0
    assert report["integrity"]["probability_sum_ok"] is True
    assert report["integrity"]["no_fake_ev_leak"] is True
    assert report["win_model_live"]["ranking_metrics"]["top1_win_rate"] == 1.0
    assert report["ev_live"]["all_computable"]["bets"] == 2
    assert report["ev_live"]["all_computable"]["actual_win_roi"] == 120.0


def test_monitoring_report_artifact_if_present() -> None:
    if MONITORING_REPORT_PATH.exists():
        data = json.loads(MONITORING_REPORT_PATH.read_text(encoding="utf-8"))
        assert data["integrity"]["probability_sum_ok"] is True
        assert data["integrity"]["no_fake_ev_leak"] is True
