# -*- coding: utf-8 -*-
"""JRA-VAN Data Lab. (JV-Link COM, 32-bit Python) から過去10年分の
確定レース(RA/SE/HR/UM)・海外レース(DIFN)・調教データ(SLOP HC / WOOD WC)を
ローカル中間ファイル(JSONL/CSV)へ高速抽出し、64-bit ML環境で Parquet 化するためのスクリプト。

実行例 (32-bit Python):
  py -3-32 ml/extract_jravan_history.py --mode recent   # 直近1年 (option=1, ダイアログなし)
  py -3-32 ml/extract_jravan_history.py --mode full     # 過去10年 (option=4, セットアップ)
  py -3-32 ml/extract_jravan_history.py --mode workouts # 直近調教のみ更新 (option=1)
"""

from __future__ import annotations

import argparse
import csv
import json
import os
import sys
import threading
import time
from collections import defaultdict
from datetime import date, datetime, timedelta
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SCRIPTS_DIR = ROOT / "scripts"
if str(SCRIPTS_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPTS_DIR))

from import_jravan import (  # noqa: E402
    BABA,
    CENTERS,
    SEXES,
    STYLES,
    TRACKS,
    VENUES,
    course_letter,
    farm_label,
    impost_of,
    int_of,
    jv_text_to_bytes,
    lap_type,
    margin_code_seconds,
    owner_type,
    parse_finish_time,
    running_style,
    sire_line,
    strip_newline,
    tenth,
    text_of,
)

OUT_DIR = ROOT / "ml" / "data" / "jravan_extract"

# 調教トレセン区分 (HC/WC pos 12)
TRAIN_CENTERS = {"0": "美浦", "1": "栗東"}
# ウッドチップコース区分 (WC pos 35)
WC_COURSES_MIHO = {"0": "美浦A", "1": "美浦B", "2": "美浦C", "3": "南W", "4": "美浦E"}
WC_COURSES_RITTO = {"0": "栗東A", "1": "栗東B", "2": "CW", "3": "栗東D", "4": "栗東E"}
WC_ROTATIONS = {"0": "右", "1": "左"}


def exact_race_class(grade: str, conditions: list[str], name: str) -> str:
    """新馬・未勝利・1勝・2勝・3勝・OP・G3・G2・G1を正確に分類する。"""
    g = (grade or "").strip()
    if g in ("A", "F"):
        return "G1"
    if g in ("B", "G"):
        return "G2"
    if g in ("C", "H"):
        return "G3"
    joined = " ".join(conditions) + " " + (name or "")
    if "701" in conditions or "新馬" in name:
        return "新馬"
    if "702" in conditions or "703" in conditions or "未勝利" in name or "未出走" in name:
        return "未勝利"
    if "005" in conditions or "1勝" in joined or "５００万" in name or "500万" in name:
        return "1勝"
    if "010" in conditions or "2勝" in joined or "１０００万" in name or "1000万" in name:
        return "2勝"
    if "016" in conditions or "3勝" in joined or "１６００万" in name or "1600万" in name:
        return "3勝"
    if g == "L" or "999" in conditions or "オープン" in name or "OP" in name:
        return "OP"
    return "OP"


def _parse_tenth4(s: str) -> float | None:
    s = s.strip()
    if len(s) != 4 or not s.isdigit() or s in ("0000", "9999"):
        return None
    v = int(s)
    return round(v / 10.0, 1) if v > 0 else None


def _parse_tenth3(s: str) -> float | None:
    s = s.strip()
    if len(s) != 3 or not s.isdigit() or s in ("000", "999"):
        return None
    v = int(s)
    return round(v / 10.0, 1) if v > 0 else None


def parse_hc(text: str) -> dict | None:
    """HC (坂路調教, 58+ chars) をパースする。"""
    if len(text) < 58 or text[2:3] == "0":
        return None
    center = TRAIN_CENTERS.get(text[11:12])
    ymd = text[12:20]
    hhmm = text[20:24]
    blood_id = text[24:34].strip()
    if not center or len(ymd) != 8 or not ymd.isdigit() or not blood_id.strip("0"):
        return None
    t4 = _parse_tenth4(text[34:38])
    l4 = _parse_tenth3(text[38:41])
    t3 = _parse_tenth4(text[41:45])
    l3 = _parse_tenth3(text[45:48])
    t2 = _parse_tenth4(text[48:52])
    l2 = _parse_tenth3(text[52:55])
    t1 = _parse_tenth3(text[55:58])
    if t4 is None or t1 is None:
        return None
    return {
        "blood_id": blood_id,
        "date": f"{ymd[:4]}-{ymd[4:6]}-{ymd[6:8]}",
        "time": hhmm,
        "location": center,
        "course": "坂路",
        "rotation": "",
        "t6f": None,
        "t5f": None,
        "t4f": t4,
        "t3f": t3,
        "t2f": t2,
        "t1f": t1,
        "lap4": l4,
        "lap3": l3,
        "lap2": l2,
        "lap1": t1,
    }


def parse_wc(text: str) -> dict | None:
    """WC (ウッドチップ調教, 103+ chars) をパースする。"""
    if len(text) < 103 or text[2:3] == "0":
        return None
    c_code = text[11:12]
    center = TRAIN_CENTERS.get(c_code)
    ymd = text[12:20]
    hhmm = text[20:24]
    blood_id = text[24:34].strip()
    if not center or len(ymd) != 8 or not ymd.isdigit() or not blood_id.strip("0"):
        return None
    crs_code = text[34:35]
    course = (WC_COURSES_MIHO if c_code == "0" else WC_COURSES_RITTO).get(crs_code, f"{center}W")
    rotation = WC_ROTATIONS.get(text[35:36], "")
    t6 = _parse_tenth4(text[65:69])
    t5 = _parse_tenth4(text[72:76])
    t4 = _parse_tenth4(text[79:83])
    l4 = _parse_tenth3(text[83:86])
    t3 = _parse_tenth4(text[86:90])
    l3 = _parse_tenth3(text[90:93])
    t2 = _parse_tenth4(text[93:97])
    l2 = _parse_tenth3(text[97:100])
    t1 = _parse_tenth3(text[100:103])
    if t4 is None or t1 is None:
        return None
    return {
        "blood_id": blood_id,
        "date": f"{ymd[:4]}-{ymd[4:6]}-{ymd[6:8]}",
        "time": hhmm,
        "location": center,
        "course": course,
        "rotation": rotation,
        "t6f": t6,
        "t5f": t5,
        "t4f": t4,
        "t3f": t3,
        "t2f": t2,
        "t1f": t1,
        "lap4": l4,
        "lap3": l3,
        "lap2": l2,
        "lap1": t1,
    }


def _open_jv():
    import win32com.client

    jv = win32com.client.Dispatch("JVDTLab.JVLink")
    rc = jv.JVInit("UNKNOWN")
    if rc != 0:
        raise RuntimeError(f"JVInit failed with code {rc}")
    return jv


def _start_server_setup_watcher() -> threading.Event:
    """JV-Link option=4 の初回「スタートキット(CD/DVD)を持っていますか？」確認画面に対し、
    自プロセスのダイアログのみ「スタートキットを持っていない（サーバー取得）」→ OK を選択する。"""
    stop_ev = threading.Event()
    mypid = os.getpid()

    def _watch() -> None:
        try:
            import win32con
            import win32gui
            import win32process
        except Exception:
            return
        while not stop_ev.is_set():
            found: list[int] = []

            def _enum_cb(hwnd: int, out: list[int]) -> bool:
                try:
                    _, pid = win32process.GetWindowThreadProcessId(hwnd)
                    if pid == mypid and win32gui.IsWindowVisible(hwnd):
                        if win32gui.GetClassName(hwnd) == "#32770" and win32gui.GetWindowText(hwnd) == "セットアップ":
                            out.append(hwnd)
                except Exception:
                    pass
                return True

            try:
                win32gui.EnumWindows(_enum_cb, found)
            except Exception:
                pass

            for dlg in found:
                no_kit_btn = 0
                ok_btn = 0

                def _child_cb(ch: int, _extra) -> bool:
                    nonlocal no_kit_btn, ok_btn
                    try:
                        cls = win32gui.GetClassName(ch)
                        txt = win32gui.GetWindowText(ch)
                        if cls == "Button" and "持っていない" in txt:
                            no_kit_btn = ch
                        elif cls == "Button" and txt == "OK":
                            ok_btn = ch
                    except Exception:
                        pass
                    return True

                try:
                    win32gui.EnumChildWindows(dlg, _child_cb, None)
                    if no_kit_btn and ok_btn:
                        win32gui.SendMessage(no_kit_btn, win32con.BM_CLICK, 0, 0)
                        time.sleep(0.15)
                        win32gui.SendMessage(ok_btn, win32con.BM_CLICK, 0, 0)
                        print("  [JV-Link] セットアップ画面で「サーバー取得」を自動選択しました。", flush=True)
                        time.sleep(0.5)
                except Exception:
                    pass
            stop_ev.wait(0.3)

    t = threading.Thread(target=_watch, daemon=True)
    t.start()
    return stop_ev


def _iter_jv_records(jv, dataspec: str, from_time: str, option: int, wanted_kinds: set[str]):
    watcher_stop = _start_server_setup_watcher() if option in (3, 4) else None
    try:
        res = jv.JVOpen(dataspec, from_time, option, 0, 0, "")
    finally:
        if watcher_stop is not None:
            watcher_stop.set()
    opened = res[0] if isinstance(res, tuple) else res
    read_cnt = res[1] if isinstance(res, tuple) and len(res) > 1 else 0
    dl_cnt = res[2] if isinstance(res, tuple) and len(res) > 2 else 0
    print(f"JVOpen({dataspec}, from={from_time}, opt={option}) -> rc={opened}, read={read_cnt}, dl={dl_cnt}", flush=True)
    if opened == -1:
        jv.JVClose()
        return
    if opened != 0:
        jv.JVClose()
        raise RuntimeError(f"JVOpen({dataspec}) failed with code {opened}")

    t0 = time.time()
    yielded = 0
    skipped = 0
    wait_dl = 0
    while True:
        r = jv.JVRead("", 110000, "")
        code, buff = (r[0], r[1]) if isinstance(r, tuple) else (r, "")
        if code == 0:
            break
        if code == -1:
            continue
        if code == -3:
            wait_dl += 1
            if wait_dl % 20 == 1:
                st = jv.JVStatus()
                print(f"  [{dataspec}] downloading... status={st} ({time.time() - t0:.1f}s)", flush=True)
            time.sleep(0.25)
            continue
        if code < 0:
            print(f"  [{dataspec}] JVRead stopped with code {code}", flush=True)
            break
        text = buff if isinstance(buff, str) else str(buff or "")
        k = text[:2]
        if k not in wanted_kinds:
            jv.JVSkip()
            skipped += 1
            continue
        yield k, code, text
        yielded += 1
        if yielded % 100000 == 0:
            print(f"  [{dataspec}] read {yielded:,} records (skipped {skipped} files, {time.time() - t0:.1f}s)", flush=True)
    jv.JVClose()
    print(f"  [{dataspec}] DONE: {yielded:,} records, skipped {skipped} files in {time.time() - t0:.1f}s", flush=True)


def extract_races_and_masters(
    jv,
    from_ymd: str,
    option: int,
    out_dir: Path,
    include_recent_diff: bool = True,
) -> dict[str, int]:
    """RACE (RA/SE/HR) + DIFN (UM + 海外RA/SE) を抽出し CSV/JSONL 保存する。"""
    races: dict[tuple, dict] = {}
    runners: dict[tuple, dict] = {}
    payouts: dict[tuple, dict] = {}
    horses: dict[str, dict] = {}
    overseas_races: dict[tuple, dict] = {}
    overseas_runners: dict[tuple, dict] = {}

    def ingest_ra(raw: bytes, is_difn: bool = False) -> None:
        kubun = text_of(raw, 3, 1)
        if kubun in {"0", "9"}:
            return
        year = text_of(raw, 12, 4)
        mmdd = text_of(raw, 16, 4)
        if not (len(year) == 4 and year.isdigit() and len(mmdd) == 4 and mmdd.isdigit()):
            return
        ymd = year + mmdd
        if not is_difn and ymd < from_ymd:
            return
        if is_difn and ymd < "20160101":
            return
        vc = text_of(raw, 20, 2)
        rno = int_of(raw, 26, 2) or 0
        key = (year, mmdd, vc, rno)
        name = text_of(raw, 33, 60) or text_of(raw, 573, 20)
        grade_code = text_of(raw, 615, 1)
        if vc not in VENUES:
            # 海外 (非数字または >= A0) を記録
            if not vc.isdigit():
                overseas_races[key] = {
                    "date": f"{year}-{mmdd[:2]}-{mmdd[2:]}",
                    "venue_code": vc,
                    "race_no": rno,
                    "race_name": name,
                    "grade_code": grade_code,
                    "distance": int_of(raw, 698, 4) or 0,
                }
            return
        if is_difn:
            return
        track = text_of(raw, 706, 2)
        surface, direction, loop = TRACKS.get(track, ("芝", "右", None))
        baba_code = text_of(raw, 889, 1) if surface != "ダート" else (text_of(raw, 890, 1) or text_of(raw, 889, 1))
        conditions = [text_of(raw, pos, 3) for pos in (623, 626, 629, 632, 635)]
        rc_exact = exact_race_class(grade_code, conditions, name)
        races[key] = {
            "date": f"{year}-{mmdd[:2]}-{mmdd[2:]}",
            "race_name": name or f"{VENUES[vc]}{surface}{int_of(raw, 698, 4) or 0}",
            "venue": VENUES[vc],
            "venue_code": vc,
            "race_no": rno,
            "meeting_day": min(max(int_of(raw, 24, 2) or 1, 1), 12),
            "surface": surface,
            "direction": direction,
            "loop": loop or "",
            "distance": int_of(raw, 698, 4) or 0,
            "course_code": course_letter(text_of(raw, 710, 2)),
            "race_class": rc_exact,
            "grade_code": grade_code,
            "field_size": int_of(raw, 884, 2) or int_of(raw, 882, 2) or 0,
            "track_condition": BABA.get(baba_code, "良"),
            "first_3f": tenth(raw, 970, 3),
            "race_last_3f": tenth(raw, 976, 3),
        }

    def ingest_se(raw: bytes, is_difn: bool = False) -> None:
        kubun = text_of(raw, 3, 1)
        if kubun in {"0", "9"}:
            return
        year = text_of(raw, 12, 4)
        mmdd = text_of(raw, 16, 4)
        if not (len(year) == 4 and year.isdigit() and len(mmdd) == 4 and mmdd.isdigit()):
            return
        ymd = year + mmdd
        if not is_difn and ymd < from_ymd:
            return
        if is_difn and ymd < "20160101":
            return
        vc = text_of(raw, 20, 2)
        rno = int_of(raw, 26, 2) or 0
        umaban = int_of(raw, 29, 2) or 0
        finish = int_of(raw, 335, 2) or 0
        abnormal = text_of(raw, 332, 1)
        if vc not in VENUES:
            if not vc.isdigit():
                blood_id = text_of(raw, 31, 10)
                horse = text_of(raw, 41, 36)
                if blood_id.strip("0") or horse:
                    overseas_runners[(year, mmdd, vc, rno, umaban, blood_id)] = {
                        "date": f"{year}-{mmdd[:2]}-{mmdd[2:]}",
                        "venue_code": vc,
                        "race_no": rno,
                        "blood_id": blood_id,
                        "horse": horse,
                        "finish": finish,
                        "jockey": text_of(raw, 307, 8),
                    }
            return
        if is_difn:
            return
        if umaban <= 0 or abnormal not in {"", "0"} or finish <= 0:
            return
        key = (year, mmdd, vc, rno, umaban)
        rank = {"7": 7, "6": 6, "5": 5, "4": 4, "3": 3, "2": 2, "1": 1}.get(kubun, 0)
        cur = runners.get(key)
        if cur and cur["rank"] > rank:
            return
        weight_sign = text_of(raw, 328, 1)
        weight_delta_raw = int_of(raw, 329, 3)
        if weight_delta_raw is None or weight_delta_raw > 60:
            weight_delta: int | str = ""
        else:
            weight_delta = -weight_delta_raw if weight_sign == "-" else weight_delta_raw
        runners[key] = {
            "rank": rank,
            "race_key": (year, mmdd, vc, rno),
            "blood_id": text_of(raw, 31, 10),
            "horse": text_of(raw, 41, 36),
            "gate": min(max(int_of(raw, 28, 1) or 1, 1), 8),
            "umaban": umaban,
            "impost": impost_of(raw),
            "sex": SEXES.get(text_of(raw, 79, 1), "牡"),
            "age": int_of(raw, 83, 2) or 0,
            "center": CENTERS.get(text_of(raw, 85, 1), "美浦"),
            "trainer": text_of(raw, 91, 8),
            "owner_name": text_of(raw, 105, 64),
            "jockey": text_of(raw, 307, 8),
            "jockey_code": text_of(raw, 297, 5),
            "body_weight": int_of(raw, 325, 3) or 0,
            "weight_diff": weight_delta,
            "finish": finish,
            "finish_time_sec": parse_finish_time(raw),
            "margin_code_sec": margin_code_seconds(text_of(raw, 343, 3)),
            "win_odds": tenth(raw, 360, 4) or 0.0,
            "popularity": int_of(raw, 364, 2) or 0,
            "last_3f": tenth(raw, 391, 3),
            "running_style": running_style(text_of(raw, 553, 1), int_of(raw, 358, 2)),
        }

    def ingest_hr(raw: bytes) -> None:
        if text_of(raw, 3, 1) in {"0", "9"}:
            return
        year = text_of(raw, 12, 4)
        mmdd = text_of(raw, 16, 4)
        vc = text_of(raw, 20, 2)
        if vc not in VENUES or (year + mmdd) < from_ymd:
            return
        rno = int_of(raw, 26, 2) or 0
        key = (year, mmdd, vc, rno)
        wins: dict[int, int] = {}
        places: dict[int, int] = {}
        for i in range(3):
            b = 103 + i * 13
            hno = int_of(raw, b, 2) or 0
            pay = int_of(raw, b + 2, 9) or 0
            if hno and pay:
                wins[hno] = pay
        for i in range(5):
            b = 142 + i * 13
            hno = int_of(raw, b, 2) or 0
            pay = int_of(raw, b + 2, 9) or 0
            if hno and pay:
                places[hno] = pay
        payouts[key] = {"win": wins, "place": places}

    def ingest_um(raw: bytes) -> None:
        if text_of(raw, 3, 1) == "0":
            return
        blood_id = text_of(raw, 12, 10)
        if not blood_id.strip("0"):
            return
        legacy = len(raw) < 1600
        if legacy:
            sire = text_of(raw, 205 + 8, 36)
            bms = text_of(raw, 205 + 4 * 44 + 8, 36)
            center = text_of(raw, 821, 1)
            trainer = text_of(raw, 827, 8)
            farm = text_of(raw, 861, 70)
            owner = text_of(raw, 957, 64)
        else:
            sire = text_of(raw, 205 + 10, 36)
            bms = text_of(raw, 205 + 4 * 46 + 10, 36)
            center = text_of(raw, 849, 1)
            trainer = text_of(raw, 855, 8)
            farm = text_of(raw, 891, 72)
            owner = text_of(raw, 989, 64)
        cur = horses.get(blood_id, {})
        if cur.get("sire") and cur.get("sire") != "不明" and (not sire or sire == "不明"):
            return
        horses[blood_id] = {
            "sire": sire or cur.get("sire") or "不明",
            "broodmare_sire": bms or cur.get("broodmare_sire") or "不明",
            "farm_name": farm or cur.get("farm_name") or "",
            "owner_name": owner or cur.get("owner_name") or "",
            "sex": SEXES.get(text_of(raw, 201, 1), "") or cur.get("sex") or "",
            "trainer": trainer or cur.get("trainer") or "",
            "center": CENTERS.get(center, "") or cur.get("center") or "",
        }

    # 1) RACE (option=4 for 10y setup, or option=1 for recent)
    for k, code, text in _iter_jv_records(jv, "RACE", f"{from_ymd}000000", option, {"RA", "SE", "HR"}):
        raw = strip_newline(jv_text_to_bytes(text, code))
        if k == "RA":
            ingest_ra(raw)
        elif k == "SE":
            ingest_se(raw)
        elif k == "HR":
            ingest_hr(raw)

    # Also read latest weekly RACE (option=1) if we ran setup (option=4), so up to today (2026-12-06) is included
    if option in (3, 4):
        recent_ymd = (date.today() - timedelta(days=45)).strftime("%Y%m%d")
        for k, code, text in _iter_jv_records(jv, "RACE", f"{recent_ymd}000000", 1, {"RA", "SE", "HR"}):
            raw = strip_newline(jv_text_to_bytes(text, code))
            if k == "RA":
                ingest_ra(raw)
            elif k == "SE":
                ingest_se(raw)
            elif k == "HR":
                ingest_hr(raw)

    # Also read latest 0B12 (this weekend's confirmed results: past 3 days including today)
    for delta in range(3):
        day_ymd = (date.today() - timedelta(days=delta)).strftime("%Y%m%d")
        try:
            opened = jv.JVRTOpen("0B12", day_ymd)
            if opened != 0:
                jv.JVClose()
                continue
            rt_cnt = 0
            while True:
                r = jv.JVRead("", 110000, "")
                code, buff = (r[0], r[1]) if isinstance(r, tuple) else (r, "")
                if code == 0:
                    break
                if code == -1:
                    continue
                if code == -3:
                    time.sleep(0.15)
                    continue
                if code < 0:
                    break
                text = buff if isinstance(buff, str) else str(buff or "")
                k = text[:2]
                if k not in ("RA", "SE", "HR"):
                    continue
                raw = strip_newline(jv_text_to_bytes(text, code))
                if k == "RA":
                    ingest_ra(raw)
                elif k == "SE":
                    ingest_se(raw)
                elif k == "HR":
                    ingest_hr(raw)
                rt_cnt += 1
            jv.JVClose()
            if rt_cnt:
                print(f"  [0B12 {day_ymd}] read {rt_cnt:,} records", flush=True)
        except Exception:
            try:
                jv.JVClose()
            except Exception:
                pass

    # 2) DIFN (UM horse master + 海外 RA/SE)
    if include_recent_diff:
        # First setup/full if requested, then recent weekly
        if option in (3, 4):
            try:
                for k, code, text in _iter_jv_records(jv, "DIFN", f"{from_ymd}000000", option, {"RA", "SE", "UM"}):
                    raw = strip_newline(jv_text_to_bytes(text, code))
                    if k == "UM":
                        ingest_um(raw)
                    elif k == "RA":
                        ingest_ra(raw, is_difn=True)
                    elif k == "SE":
                        ingest_se(raw, is_difn=True)
            except Exception as err:
                print(f"  [DIFN opt={option}] warning: {err}", flush=True)
        # Always pull recent DIFN (option=1)
        difn_from = (date.today() - timedelta(days=360)).strftime("%Y%m%d")
        try:
            for k, code, text in _iter_jv_records(jv, "DIFN", f"{difn_from}000000", 1, {"RA", "SE", "UM"}):
                raw = strip_newline(jv_text_to_bytes(text, code))
                if k == "UM":
                    ingest_um(raw)
                elif k == "RA":
                    ingest_ra(raw, is_difn=True)
                elif k == "SE":
                    ingest_se(raw, is_difn=True)
        except Exception as err:
            print(f"  [DIFN opt=1] warning: {err}", flush=True)

    # Write JRA race entries CSV
    out_dir.mkdir(parents=True, exist_ok=True)
    race_csv = out_dir / "jravan_race_entries.csv"
    fieldnames = [
        "id", "date", "race_name", "horse", "blood_id", "venue", "surface", "distance",
        "direction", "loop", "course_code", "meeting_day", "race_class", "grade_code",
        "field_size", "sire", "sire_line", "broodmare_sire", "broodmare_sire_line",
        "farm", "sex", "age", "body_weight", "weight_diff", "impost",
        "finish_time_sec", "margin_code_sec", "jockey", "jockey_code", "trainer",
        "center", "owner", "gate", "running_style", "popularity", "track_condition",
        "cushion", "first_3f", "last_3f", "lap_type", "finish",
        "win_odds", "place_odds", "win_payout", "place_payout",
    ]
    n_written = 0
    runners_in_race: dict[tuple, int] = defaultdict(int)
    for r in runners.values():
        runners_in_race[r["race_key"]] += 1

    with race_csv.open("w", encoding="utf-8", newline="") as fp:
        w = csv.DictWriter(fp, fieldnames=fieldnames)
        w.writeheader()
        for key in sorted(runners.keys()):
            runner = runners[key]
            race = races.get(runner["race_key"])
            if not race:
                continue
            master = horses.get(runner["blood_id"], {})
            pay = payouts.get(runner["race_key"], {"win": {}, "place": {}})
            fin = runner["finish"]
            win_pay = pay["win"].get(runner["umaban"], 0) if fin == 1 else 0
            place_pay = pay["place"].get(runner["umaban"], 0) if fin <= 3 else 0
            sire = master.get("sire") or "不明"
            bms = master.get("broodmare_sire") or "不明"
            owner_name = runner["owner_name"] or master.get("owner_name") or ""
            f3 = race["first_3f"] if race["first_3f"] is not None else 35.0
            l3 = runner["last_3f"] if runner["last_3f"] is not None else (race["race_last_3f"] or 35.0)
            w.writerow({
                "id": f"{race['date'].replace('-', '')}-{race['venue_code']}-{race['race_no']:02d}-{runner['umaban']:02d}",
                "date": race["date"],
                "race_name": race["race_name"],
                "horse": runner["horse"] or "不明",
                "blood_id": runner["blood_id"],
                "venue": race["venue"],
                "surface": race["surface"],
                "distance": race["distance"],
                "direction": race["direction"],
                "loop": race["loop"],
                "course_code": race["course_code"],
                "meeting_day": race["meeting_day"],
                "race_class": race["race_class"],
                "grade_code": race["grade_code"],
                "field_size": race["field_size"] or runners_in_race[runner["race_key"]],
                "sire": sire,
                "sire_line": sire_line(sire),
                "broodmare_sire": bms,
                "broodmare_sire_line": sire_line(bms),
                "farm": farm_label(master.get("farm_name") or ""),
                "sex": runner["sex"] or master.get("sex") or "牡",
                "age": runner["age"],
                "body_weight": runner["body_weight"],
                "weight_diff": runner["weight_diff"],
                "impost": runner["impost"],
                "finish_time_sec": runner["finish_time_sec"] if runner["finish_time_sec"] is not None else "",
                "margin_code_sec": runner["margin_code_sec"] if runner["margin_code_sec"] is not None else "",
                "jockey": runner["jockey"] or "不明",
                "jockey_code": runner["jockey_code"],
                "trainer": runner["trainer"] or master.get("trainer") or "不明",
                "center": runner["center"] or master.get("center") or "美浦",
                "owner": owner_type(owner_name),
                "gate": runner["gate"],
                "running_style": runner["running_style"],
                "popularity": runner["popularity"],
                "track_condition": race["track_condition"],
                "cushion": "",
                "first_3f": f3,
                "last_3f": l3,
                "lap_type": lap_type(race["first_3f"], l3),
                "finish": fin,
                "win_odds": runner["win_odds"],
                "place_odds": round(place_pay / 100.0, 1) if place_pay else 0.0,
                "win_payout": win_pay,
                "place_payout": place_pay,
            })
            n_written += 1

    # Write overseas starts CSV
    ov_csv = out_dir / "jravan_overseas.csv"
    ov_fields = ["date", "venue_code", "race_no", "race_name", "grade_code", "distance", "blood_id", "horse", "finish", "jockey"]
    n_ov = 0
    with ov_csv.open("w", encoding="utf-8", newline="") as fp:
        w = csv.DictWriter(fp, fieldnames=ov_fields)
        w.writeheader()
        for key in sorted(overseas_runners.keys()):
            r = overseas_runners[key]
            rc = overseas_races.get((key[0], key[1], key[2], key[3]), {})
            w.writerow({
                "date": r["date"],
                "venue_code": r["venue_code"],
                "race_no": r["race_no"],
                "race_name": rc.get("race_name", ""),
                "grade_code": rc.get("grade_code", ""),
                "distance": rc.get("distance", 0),
                "blood_id": r["blood_id"],
                "horse": r["horse"],
                "finish": r["finish"],
                "jockey": r["jockey"],
            })
            n_ov += 1

    print(f"Saved {n_written:,} JRA race rows -> {race_csv}", flush=True)
    print(f"Saved {n_ov:,} overseas runner rows -> {ov_csv}", flush=True)
    return {"jra_rows": n_written, "overseas_rows": n_ov, "masters": len(horses)}


def extract_workouts(jv, from_ymd: str, option: int, out_dir: Path) -> dict[str, int]:
    """SLOP (HC 坂路) + WOOD (WC ウッドチップ) を抽出して CSV へ保存する。"""
    out_dir.mkdir(parents=True, exist_ok=True)
    wo_csv = out_dir / "jravan_workouts.csv"
    fields = [
        "blood_id", "date", "time", "location", "course", "rotation",
        "t6f", "t5f", "t4f", "t3f", "t2f", "t1f", "lap4", "lap3", "lap2", "lap1",
    ]
    seen: set[tuple] = set()
    hc_n = wc_n = 0

    def _run_spec(ds: str, dt_from: str, opt: int, writer: csv.DictWriter) -> None:
        nonlocal hc_n, wc_n
        kind = "HC" if ds == "SLOP" else "WC"
        try:
            for _k, _code, text in _iter_jv_records(jv, ds, f"{dt_from}000000", opt, {kind}):
                rec = parse_hc(text) if kind == "HC" else parse_wc(text)
                if rec is None:
                    continue
                if rec["date"].replace("-", "") < from_ymd:
                    continue
                dedup_key = (rec["blood_id"], rec["date"], rec["time"], rec["location"], rec["course"])
                if dedup_key in seen:
                    continue
                seen.add(dedup_key)
                writer.writerow({k: ("" if rec[k] is None else rec[k]) for k in fields})
                if kind == "HC":
                    hc_n += 1
                else:
                    wc_n += 1
        except Exception as err:
            print(f"  [{ds} opt={opt}] warning: {err}", flush=True)

    with wo_csv.open("w", encoding="utf-8", newline="") as fp:
        w = csv.DictWriter(fp, fieldnames=fields)
        w.writeheader()
        if option in (3, 4):
            _run_spec("SLOP", from_ymd, option, w)
            # WOOD began around 2021-07
            wood_from = max(from_ymd, "20210701")
            _run_spec("WOOD", wood_from, option, w)
            recent_ymd = (date.today() - timedelta(days=45)).strftime("%Y%m%d")
            _run_spec("SLOP", recent_ymd, 1, w)
            _run_spec("WOOD", recent_ymd, 1, w)
        else:
            # option=1 (within ~1 year)
            slop_from = max(from_ymd, (date.today() - timedelta(days=340)).strftime("%Y%m%d"))
            _run_spec("SLOP", slop_from, 1, w)
            _run_spec("WOOD", slop_from, 1, w)

    print(f"Saved workouts: HC={hc_n:,}, WC={wc_n:,} -> {wo_csv}", flush=True)
    return {"hc_rows": hc_n, "wc_rows": wc_n}


def main() -> int:
    parser = argparse.ArgumentParser(description="Extract JRA-VAN RACE, DIFN(overseas/UM), SLOP, and WOOD data.")
    parser.add_argument("--mode", choices=("recent", "full", "workouts"), default="recent")
    parser.add_argument("--from", dest="from_ymd", default=None, help="YYYYMMDD start date")
    parser.add_argument("--skip-races", action="store_true")
    parser.add_argument("--skip-workouts", action="store_true")
    args = parser.parse_args()

    t0 = time.time()
    jv = _open_jv()
    summary: dict[str, object] = {"mode": args.mode}

    if args.mode == "workouts":
        from_ymd = args.from_ymd or (date.today() - timedelta(days=30)).strftime("%Y%m%d")
        summary["workouts"] = extract_workouts(jv, from_ymd, option=1, out_dir=OUT_DIR)
    elif args.mode == "recent":
        from_ymd = args.from_ymd or (date.today() - timedelta(days=340)).strftime("%Y%m%d")
        if not args.skip_races:
            summary["races"] = extract_races_and_masters(jv, from_ymd, option=1, out_dir=OUT_DIR)
        if not args.skip_workouts:
            summary["workouts"] = extract_workouts(jv, from_ymd, option=1, out_dir=OUT_DIR)
    else:
        from_ymd = args.from_ymd or "20161201"
        if not args.skip_races:
            summary["races"] = extract_races_and_masters(jv, from_ymd, option=4, out_dir=OUT_DIR)
        if not args.skip_workouts:
            summary["workouts"] = extract_workouts(jv, from_ymd, option=4, out_dir=OUT_DIR)

    summary["elapsed_sec"] = round(time.time() - t0, 2)
    (OUT_DIR / "extract_summary.json").write_text(json.dumps(summary, ensure_ascii=False, indent=2), encoding="utf-8")
    print("SUMMARY:", json.dumps(summary, ensure_ascii=False), flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
