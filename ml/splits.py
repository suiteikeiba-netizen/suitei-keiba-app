"""
時系列分割ユーティリティ（Phase 3以降共通）。
同一 race_key が異なる分割に混ざることを禁止し、厳密に過去→未来の順で分割する。
"""

from __future__ import annotations

from dataclasses import dataclass

import pandas as pd


@dataclass(frozen=True)
class SplitBoundaries:
    train_end: str = "2023-12-31"
    valid_end: str = "2024-12-31"
    calib_end: str = "2025-12-31"


def make_time_splits(
    df: pd.DataFrame,
    bounds: SplitBoundaries = SplitBoundaries(),
) -> dict[str, pd.DataFrame]:
    dates = df["date"].astype(str)
    splits = {
        "train": df[dates <= bounds.train_end].copy(),
        "valid": df[(dates > bounds.train_end) & (dates <= bounds.valid_end)].copy(),
        "calib": df[(dates > bounds.valid_end) & (dates <= bounds.calib_end)].copy(),
        "test": df[dates > bounds.calib_end].copy(),
    }
    validate_splits(splits)
    return splits


def validate_splits(splits: dict[str, pd.DataFrame]) -> None:
    order = ["train", "valid", "calib", "test"]
    prev_max = ""
    seen_races: set[str] = set()
    for name in order:
        part = splits[name]
        if part.empty:
            raise ValueError(f"分割 '{name}' が空です。")
        d_min = str(part["date"].min())
        d_max = str(part["date"].max())
        if prev_max and d_min <= prev_max:
            raise ValueError(f"時系列逆転または重複: {name}.min={d_min} <= prev.max={prev_max}")
        races = set(part["race_key"].astype(str))
        overlap = seen_races & races
        if overlap:
            raise ValueError(f"分割 '{name}' で race_key 重複 ({len(overlap)} 件)")
        seen_races.update(races)
        prev_max = d_max
