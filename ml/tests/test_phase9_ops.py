"""Phase 9 tests: continuous learning, promotion gate, registry sync, and PS hook."""

from __future__ import annotations

import json
import sys
from pathlib import Path

ML_DIR = Path(__file__).resolve().parents[1]
ROOT_DIR = ML_DIR.parent
if str(ML_DIR) not in sys.path:
    sys.path.insert(0, str(ML_DIR))

from retrain_pipeline import (  # noqa: E402
    REGISTRY_PATH,
    compute_rolling_splits,
    evaluate_promotion_gate,
)
from splits import SplitBoundaries  # noqa: E402


def test_rolling_splits_progression() -> None:
    b_2026 = compute_rolling_splits("2026-12-06")
    assert b_2026 == SplitBoundaries(train_end="2023-12-31", valid_end="2024-12-31", calib_end="2025-12-31")

    b_2027 = compute_rolling_splits("2027-06-15")
    assert b_2027 == SplitBoundaries(train_end="2024-12-31", valid_end="2025-12-31", calib_end="2026-12-31")


def test_champion_challenger_promotion_gate() -> None:
    champ = {"log_loss": 0.222154, "brier_score": 0.061513, "roc_auc": 0.79156}

    better = {"log_loss": 0.220500, "brier_score": 0.061100, "roc_auc": 0.79400}
    res_better = evaluate_promotion_gate(champ, better)
    assert res_better["promoted"] is True
    assert res_better["log_loss_delta"] < 0

    worse_ll = {"log_loss": 0.223000, "brier_score": 0.061700, "roc_auc": 0.79200}
    res_worse = evaluate_promotion_gate(champ, worse_ll)
    assert res_worse["promoted"] is False

    auc_regressed = {"log_loss": 0.221900, "brier_score": 0.061500, "roc_auc": 0.78500}
    res_auc = evaluate_promotion_gate(champ, auc_regressed)
    assert res_auc["promoted"] is False


def test_auto_update_ps1_contains_ai_hook() -> None:
    ps1 = (ROOT_DIR / "scripts" / "auto_update_jravan.ps1").read_text(encoding="utf-8")
    assert "predict_upcoming.py" in ps1
    assert "SkipAiInference" in ps1
    assert "weights" in ps1


def test_model_registry_snapshot_exists_when_synced() -> None:
    if REGISTRY_PATH.exists():
        reg = json.loads(REGISTRY_PATH.read_text(encoding="utf-8"))
        assert reg["models"]
        versions = {m["model_version"] for m in reg["models"]}
        assert {"ensemble_lgbm_cb_v1", "lgbm_win_v1", "catboost_win_v1", "upset_v1"} <= versions
