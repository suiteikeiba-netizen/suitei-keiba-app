"""Phase 7 unit & comparison verification tests (CatBoost vs LightGBM vs Ensemble)."""

from __future__ import annotations

import json
import sys
from pathlib import Path

import numpy as np
import pandas as pd

ML_DIR = Path(__file__).resolve().parents[1]
if str(ML_DIR) not in sys.path:
    sys.path.insert(0, str(ML_DIR))

from compare_models import CB_DIR, ENS_DIR, REPORT_PATH, _blend_raw_prob, select_blend_weight_on_calib  # noqa: E402


def test_blend_raw_prob_endpoints_and_monotonicity() -> None:
    p_lg = np.array([0.2, 0.5, 0.8])
    p_cb = np.array([0.3, 0.4, 0.6])
    assert np.allclose(_blend_raw_prob(p_lg, p_cb, 1.0), p_lg, atol=1e-6)
    assert np.allclose(_blend_raw_prob(p_lg, p_cb, 0.0), p_cb, atol=1e-6)
    mid = _blend_raw_prob(p_lg, p_cb, 0.5)
    assert np.all((mid >= np.minimum(p_lg, p_cb) - 1e-9) & (mid <= np.maximum(p_lg, p_cb) + 1e-9))


def test_select_blend_weight_on_synthetic_calib() -> None:
    rng = np.random.default_rng(7)
    n_races = 60
    n_per = 5
    rk = np.repeat([f"R{i}" for i in range(n_races)], n_per)
    true_z = rng.normal(0, 1, size=n_races * n_per)
    p_true = 1.0 / (1.0 + np.exp(-true_z))
    y = rng.binomial(1, p_true)
    p_lg = np.clip(1.0 / (1.0 + np.exp(-(true_z + rng.normal(0, 0.5, size=len(y))))), 1e-4, 1 - 1e-4)
    p_cb = np.clip(1.0 / (1.0 + np.exp(-(true_z + rng.normal(0, 0.5, size=len(y))))), 1e-4, 1 - 1e-4)

    best_w, grid = select_blend_weight_on_calib(p_lg, p_cb, y, rk)
    assert 0.0 <= best_w <= 1.0
    assert len(grid) == 11


def test_phase7_catboost_and_comparison_artifacts() -> None:
    assert (CB_DIR / "model.cbm").exists(), "CatBoost model.cbm missing"
    assert (CB_DIR / "metadata.json").exists(), "CatBoost metadata.json missing"
    assert (CB_DIR / "preds_test_calibrated.parquet").exists(), "CatBoost test calibrated parquet missing"
    assert (ENS_DIR / "preds_test_calibrated.parquet").exists(), "Ensemble test calibrated parquet missing"
    assert REPORT_PATH.exists(), "model_comparison_phase7.json missing"

    report = json.loads(REPORT_PATH.read_text(encoding="utf-8"))
    assert report["phase"] == "phase7_catboost_comparison"
    assert report["adopted_model"] in ("lgbm_win_v1", "catboost_win_v1", "ensemble_lgbm_cb_v1")

    test_comp = report["comparison"]["test"]
    base_ll = test_comp["legacy_score_baseline"]["probability_metrics"]["log_loss"]
    cb_ll = test_comp["catboost_win_v1"]["probability_metrics"]["log_loss"]
    lg_ll = test_comp["lgbm_win_v1"]["probability_metrics"]["log_loss"]
    ens_ll = test_comp["ensemble_lgbm_cb_v1"]["probability_metrics"]["log_loss"]

    assert cb_ll < base_ll, "CatBoost must beat legacy baseline"
    assert ens_ll < base_ll, "Ensemble must beat legacy baseline"
    assert min(lg_ll, cb_ll, ens_ll) < base_ll

    # Every race in CatBoost & Ensemble calibrated predictions must sum to 1.0
    for df_path in (CB_DIR / "preds_test_calibrated.parquet", ENS_DIR / "preds_test_calibrated.parquet"):
        df = pd.read_parquet(df_path, columns=["race_key", "ai_win_prob"])
        sums = df.groupby("race_key")["ai_win_prob"].sum()
        assert np.max(np.abs(sums.to_numpy() - 1.0)) < 1e-6
