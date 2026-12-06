"""
確率校正モデル定義（どのスクリプトから pickle.load しても解決できるよう独立モジュール化）。
"""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np
import pandas as pd
from scipy.optimize import minimize_scalar
from sklearn.isotonic import IsotonicRegression
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import log_loss

EPS = 1e-6


def clip_prob(p: np.ndarray) -> np.ndarray:
    return np.clip(np.asarray(p, dtype=np.float64), EPS, 1.0 - EPS)


def logit_prob(p: np.ndarray) -> np.ndarray:
    c = clip_prob(p)
    return np.log(c / (1.0 - c))


def normalize_per_race(probs: np.ndarray, race_keys: pd.Series | np.ndarray) -> np.ndarray:
    """同一レース内の確率合計を 1.0（100%）へ正規化する。"""
    s = pd.Series(clip_prob(probs))
    rk = pd.Series(race_keys).reset_index(drop=True)
    totals = s.groupby(rk, sort=False).transform("sum").clip(lower=1e-12)
    return (s / totals).to_numpy(dtype=np.float64)


def damp_overconfident_per_race(
    probs: np.ndarray,
    race_keys: pd.Series | np.ndarray,
    threshold: float = 0.35,
    slope: float = 0.55,
) -> np.ndarray:
    """勝率35%以上の過信領域のみ上限を緩やかに抑制し、余剰確率を同レース内の他馬へ按分して合計1.0を維持する。"""
    p = np.asarray(probs, dtype=np.float64)
    if slope >= 1.0 or len(p) == 0:
        return p
    df = pd.DataFrame({"rk": pd.Series(race_keys).reset_index(drop=True), "p": p})
    out = np.empty_like(p)
    for _, grp in df.groupby("rk", sort=False):
        idx = grp.index.to_numpy()
        v = grp["p"].to_numpy()
        over = v > threshold
        if not over.any():
            out[idx] = v
            continue
        nv = v.copy()
        nv[over] = threshold + slope * (v[over] - threshold)
        excess = float((v - nv).sum())
        under = ~over
        u_sum = float(nv[under].sum())
        if u_sum > 1e-12:
            nv[under] += excess * (nv[under] / u_sum)
        total = float(nv.sum())
        out[idx] = nv / total if total > 1e-12 else v
    return out


def softmax_per_race(logits: np.ndarray, race_keys: pd.Series | np.ndarray, temperature: float = 1.0) -> np.ndarray:
    """レース内ロジットに温度スケーリングを適用し、合計 1.0 の確率分布を返す。"""
    scaled = np.asarray(logits, dtype=np.float64) / max(float(temperature), 1e-3)
    df = pd.DataFrame({"rk": race_keys, "z": scaled})
    z_max = df.groupby("rk", sort=False)["z"].transform("max")
    exp_z = np.exp(df["z"] - z_max)
    df["ez"] = exp_z
    sum_ez = df.groupby("rk", sort=False)["ez"].transform("sum").clip(lower=1e-12)
    return (exp_z / sum_ez).to_numpy(dtype=np.float64)


@dataclass
class RaceCalibrator:
    method: str
    calibration_version: str
    platt: LogisticRegression | None = None
    isotonic: IsotonicRegression | None = None
    temperature: float = 1.0

    def predict(self, raw_prob: np.ndarray, race_keys: pd.Series | np.ndarray) -> np.ndarray:
        p = clip_prob(raw_prob)
        if self.method == "raw_norm":
            base = normalize_per_race(p, race_keys)
        elif self.method == "platt_norm":
            assert self.platt is not None
            cal = self.platt.predict_proba(logit_prob(p).reshape(-1, 1))[:, 1]
            base = normalize_per_race(cal, race_keys)
        elif self.method == "isotonic_norm":
            assert self.isotonic is not None
            cal = self.isotonic.predict(p)
            base = normalize_per_race(cal, race_keys)
        elif self.method == "softmax_temp":
            base = softmax_per_race(logit_prob(p), race_keys, temperature=self.temperature)
        elif self.method == "isotonic_temp":
            assert self.isotonic is not None
            cal = clip_prob(self.isotonic.predict(p))
            base = softmax_per_race(logit_prob(cal), race_keys, temperature=self.temperature)
        else:
            raise ValueError(f"未知の校正方式: {self.method}")
        thr = float(getattr(self, "damp_threshold", 0.35))
        slope = float(getattr(self, "damp_slope", 0.55))
        return damp_overconfident_per_race(base, race_keys, threshold=thr, slope=slope)


def fit_calibrator(
    method: str,
    raw_prob: np.ndarray,
    y_true: np.ndarray,
    race_keys: pd.Series | np.ndarray,
    calibration_version: str = "calibrator_v1",
) -> RaceCalibrator:
    p = clip_prob(raw_prob)
    y = np.asarray(y_true, dtype=np.int32)
    if method == "raw_norm":
        return RaceCalibrator(method=method, calibration_version=calibration_version)
    if method == "platt_norm":
        lr = LogisticRegression(C=1.0, max_iter=1000)
        lr.fit(logit_prob(p).reshape(-1, 1), y)
        return RaceCalibrator(method=method, calibration_version=calibration_version, platt=lr)
    if method == "isotonic_norm":
        iso = IsotonicRegression(y_min=EPS, y_max=1.0 - EPS, out_of_bounds="clip")
        iso.fit(p, y)
        return RaceCalibrator(method=method, calibration_version=calibration_version, isotonic=iso)
    if method == "softmax_temp":
        logits = logit_prob(p)
        res = minimize_scalar(
            lambda t: float(log_loss(y, clip_prob(softmax_per_race(logits, race_keys, t)))),
            bounds=(0.4, 2.5),
            method="bounded",
        )
        return RaceCalibrator(method=method, calibration_version=calibration_version, temperature=float(res.x))
    if method == "isotonic_temp":
        iso = IsotonicRegression(y_min=EPS, y_max=1.0 - EPS, out_of_bounds="clip")
        iso.fit(p, y)
        cal_logits = logit_prob(clip_prob(iso.predict(p)))
        res = minimize_scalar(
            lambda t: float(log_loss(y, clip_prob(softmax_per_race(cal_logits, race_keys, t)))),
            bounds=(0.4, 2.5),
            method="bounded",
        )
        return RaceCalibrator(
            method=method,
            calibration_version=calibration_version,
            isotonic=iso,
            temperature=float(res.x),
        )
    raise ValueError(f"未知の校正方式: {method}")
