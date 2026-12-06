from __future__ import annotations

import json
import pickle
import sys
from pathlib import Path

import numpy as np
import pandas as pd
import pytest

ML_DIR = Path(__file__).resolve().parents[1]
if str(ML_DIR) not in sys.path:
    sys.path.insert(0, str(ML_DIR))

from calibrate import CALIBRATION_VERSION, MODEL_VERSION
from calibrator_model import RaceCalibrator, fit_calibrator, normalize_per_race


def test_race_normalization_sums_to_one() -> None:
    probs = np.array([0.2, 0.3, 0.5, 0.05, 0.15])
    rks = np.array(["R1", "R1", "R1", "R2", "R2"])
    norm = normalize_per_race(probs, rks)
    assert norm[:3].sum() == pytest.approx(1.0, abs=1e-7)
    assert norm[3:].sum() == pytest.approx(1.0, abs=1e-7)


def test_calibrator_roundtrip_methods() -> None:
    rng = np.random.default_rng(7)
    raw = rng.uniform(0.01, 0.4, size=200)
    y = (rng.uniform(0.0, 1.0, size=200) < raw).astype(np.int32)
    rks = np.repeat([f"R{i}" for i in range(20)], 10)
    for method in ("raw_norm", "platt_norm", "isotonic_norm", "softmax_temp", "isotonic_temp"):
        cal = fit_calibrator(method, raw, y, rks)
        out = cal.predict(raw, rks)
        assert np.all((out > 0) & (out < 1))
        sums = pd.Series(out).groupby(rks).sum()
        assert np.allclose(sums.to_numpy(), 1.0, atol=1e-6)


def test_phase4_artifacts_and_calibration_quality() -> None:
    art_dir = ML_DIR / "artifacts" / MODEL_VERSION
    report_path = art_dir / "calibration_report.json"
    cal_path = art_dir / f"{CALIBRATION_VERSION}.pkl"
    test_cal_path = art_dir / "preds_test_calibrated.parquet"
    if not report_path.exists():
        pytest.skip("Phase 4 未実行のためスキップ")

    assert cal_path.exists()
    assert test_cal_path.exists()
    with cal_path.open("rb") as fp:
        calibrator = pickle.load(fp)
    assert isinstance(calibrator, RaceCalibrator)

    df_test = pd.read_parquet(test_cal_path)
    sums = df_test.groupby("race_key")["ai_win_prob"].sum()
    assert float(np.abs(sums - 1.0).max()) < 1e-6
    assert not df_test["ai_win_prob"].isna().any()

    report = json.loads(report_path.read_text(encoding="utf-8"))
    te = report["test_evaluation"]
    assert te["calibrated_ai"]["log_loss"] < te["uncalibrated_raw"]["log_loss"]
    assert te["calibrated_ai"]["brier_score"] < te["uncalibrated_raw"]["brier_score"]
    assert te["calibrated_ai"]["log_loss"] < te["calibrated_legacy_baseline"]["log_loss"]
    assert te["calibrated_ai"]["ece_10"] <= 0.01
