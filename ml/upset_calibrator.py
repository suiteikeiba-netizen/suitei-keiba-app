"""Binary probability calibrator for Phase 6 race-level upset models."""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np
from sklearn.isotonic import IsotonicRegression
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import log_loss
from sklearn.model_selection import KFold

EPS = 1e-6


def _clip(p: np.ndarray) -> np.ndarray:
    return np.clip(np.asarray(p, dtype=np.float64), EPS, 1.0 - EPS)


def _logit(p: np.ndarray) -> np.ndarray:
    c = _clip(p)
    return np.log(c / (1.0 - c))


@dataclass
class UpsetBinaryCalibrator:
    method: str  # "raw", "platt", "isotonic"
    platt: LogisticRegression | None = None
    isotonic: IsotonicRegression | None = None

    def predict(self, raw_prob: np.ndarray) -> np.ndarray:
        p = _clip(raw_prob)
        if self.method == "raw":
            return p
        if self.method == "platt":
            assert self.platt is not None
            return _clip(self.platt.predict_proba(_logit(p).reshape(-1, 1))[:, 1])
        if self.method == "isotonic":
            assert self.isotonic is not None
            return _clip(self.isotonic.predict(p))
        raise ValueError(f"Unknown calibration method: {self.method}")


def fit_binary_calibrator(method: str, raw_prob: np.ndarray, y_true: np.ndarray) -> UpsetBinaryCalibrator:
    p = _clip(raw_prob)
    y = np.asarray(y_true, dtype=np.int32)
    if method == "raw":
        return UpsetBinaryCalibrator(method="raw")
    if method == "platt":
        lr = LogisticRegression(C=1.0, max_iter=1000)
        lr.fit(_logit(p).reshape(-1, 1), y)
        return UpsetBinaryCalibrator(method="platt", platt=lr)
    if method == "isotonic":
        iso = IsotonicRegression(y_min=EPS, y_max=1.0 - EPS, out_of_bounds="clip")
        iso.fit(p, y)
        return UpsetBinaryCalibrator(method="isotonic", isotonic=iso)
    raise ValueError(f"Unknown calibration method: {method}")


def select_best_binary_calibrator(
    raw_prob: np.ndarray,
    y_true: np.ndarray,
    n_splits: int = 5,
    random_state: int = 42,
) -> tuple[UpsetBinaryCalibrator, dict[str, float]]:
    """Compare raw / platt / isotonic by 5-fold CV log loss on Calib and fit winner."""
    p = _clip(raw_prob)
    y = np.asarray(y_true, dtype=np.int32)
    kf = KFold(n_splits=n_splits, shuffle=True, random_state=random_state)
    cv_scores: dict[str, float] = {}

    for method in ("raw", "platt", "isotonic"):
        oof = np.zeros(len(p), dtype=np.float64)
        for tr_idx, va_idx in kf.split(p):
            cal = fit_binary_calibrator(method, p[tr_idx], y[tr_idx])
            oof[va_idx] = cal.predict(p[va_idx])
        cv_scores[method] = float(log_loss(y, oof))

    best_method = min(cv_scores, key=lambda k: cv_scores[k])
    final_cal = fit_binary_calibrator(best_method, p, y)
    return final_cal, cv_scores
