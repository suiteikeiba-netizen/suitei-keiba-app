// [LOCKED CORE LOGIC] AIスコア・印・判定・買い目・集計・ロック処理の心臓部。UI修正時の変更厳禁。
import { todayInTokyo } from "@/lib/window"

/** 発走何分前にAIの印・スコア・買い目を完全確定ロックするか */
export const LOCK_MINUTES_BEFORE_POST = 10

/** 発走10分前ロック時点で確定した各馬の単勝オッズ・人気 */
export type LockedHorseOdds = {
  winOdds: number
  popularity: number
}

export type RaceLockStatus = {
  /** true = 発走10分前のフルスナップショットで完全確定ロック済み */
  locked: boolean
  /** true = 発走10分前のロック境界を過ぎている（または確定結果あり） */
  pastCutoff: boolean
  /** true = DBに検証済みのフルスナップショット（評価・印・AI勝率・期待値）が存在する */
  hasVerifiedSnapshot: boolean
  /** 発走10分前の基準時刻（ISO文字列, +09:00） */
  lockCutoffAt: string | null
  /** 最終更新 または 最終確定 の時刻（ISO文字列） */
  timestampAt: string | null
  /** 日本時間 HH:MM 表示用 */
  timeLabel: string
  /** 画面に表示する状態文言（絵文字なし） */
  statusText: string
}

/** `YYYY-MM-DD` と `HH:MM`（日本時間）から発走時刻のミリ秒タイムスタンプを返す。 */
export function parsePostTimeMs(meetingDate: string, postTime: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(meetingDate)) return null
  const m = /^(\d{1,2}):(\d{2})$/.exec(postTime.trim())
  if (!m) return null
  const hh = m[1].padStart(2, "0")
  const mm = m[2]
  const ms = Date.parse(`${meetingDate}T${hh}:${mm}:00+09:00`)
  return Number.isFinite(ms) ? ms : null
}

/** 発走10分前（ロック境界）のミリ秒タイムスタンプを返す。 */
export function lockCutoffMs(meetingDate: string, postTime: string): number | null {
  const postMs = parsePostTimeMs(meetingDate, postTime)
  if (postMs === null) return null
  return postMs - LOCK_MINUTES_BEFORE_POST * 60 * 1000
}

/** 任意のミリ秒タイムスタンプを `+09:00` 付きのISO文字列に整形する。 */
export function formatJstIso(ms: number): string {
  const jst = new Date(ms + 9 * 60 * 60 * 1000)
  const yyyy = jst.getUTCFullYear()
  const mo = String(jst.getUTCMonth() + 1).padStart(2, "0")
  const dd = String(jst.getUTCDate()).padStart(2, "0")
  const hh = String(jst.getUTCHours()).padStart(2, "0")
  const mi = String(jst.getUTCMinutes()).padStart(2, "0")
  const ss = String(jst.getUTCSeconds()).padStart(2, "0")
  return `${yyyy}-${mo}-${dd}T${hh}:${mi}:${ss}+09:00`
}

/** ISO文字列またはミリ秒タイムスタンプを日本時間 `HH:MM` に整形する。 */
export function formatJstTimeHHMM(value: string | number | null | undefined): string {
  if (value === null || value === undefined || value === "") return ""
  const ms = typeof value === "number" ? value : Date.parse(value)
  if (!Number.isFinite(ms)) return ""
  const jst = new Date(ms + 9 * 60 * 60 * 1000)
  const hh = String(jst.getUTCHours()).padStart(2, "0")
  const mi = String(jst.getUTCMinutes()).padStart(2, "0")
  return `${hh}:${mi}`
}

/** そのレースが発走10分前のロック境界を過ぎているか判定する。 */
export function isPastLockCutoff(
  meetingDate: string,
  postTime: string,
  nowMs = Date.now(),
  hasConfirmedResult = false
): boolean {
  if (hasConfirmedResult) return true
  const cutoff = lockCutoffMs(meetingDate, postTime)
  if (cutoff !== null) return nowMs >= cutoff
  if (/^\d{4}-\d{2}-\d{2}$/.test(meetingDate)) {
    return meetingDate < todayInTokyo(new Date(nowMs))
  }
  return false
}

/**
 * 出走表・推奨印パネルに表示する「最終更新 / 最終確定」ステータスを構築する。
 * 実際に検証済みフルスナップショットで固定されている場合のみ「最終確定（以降の変更なし）」と表示し、
 * スナップショット未保存のまま発走後を迎えたレースは実態に合わせて参考表示として扱う。
 */
export function buildRaceLockStatus(args: {
  meetingDate: string
  postTime: string
  hasConfirmedResult?: boolean
  lockedFromDb?: boolean
  hasVerifiedSnapshot?: boolean
  lockedAt?: string | null
  updatedAt?: string | null
  nowMs?: number
}): RaceLockStatus {
  const nowMs = args.nowMs ?? Date.now()
  const cutoff = lockCutoffMs(args.meetingDate, args.postTime)
  const lockCutoffAt = cutoff !== null ? formatJstIso(cutoff) : null
  const pastCutoff = isPastLockCutoff(
    args.meetingDate,
    args.postTime,
    nowMs,
    Boolean(args.hasConfirmedResult)
  )
  const hasVerifiedSnapshot = Boolean(args.hasVerifiedSnapshot)
  const locked = hasVerifiedSnapshot && (Boolean(args.lockedFromDb) || pastCutoff)

  if (locked) {
    let chosenMs: number | null = null
    for (const candidate of [args.lockedAt, args.updatedAt]) {
      if (!candidate) continue
      const parsed = Date.parse(candidate)
      if (!Number.isFinite(parsed)) continue
      if (cutoff !== null && parsed > cutoff) continue
      chosenMs = parsed
      break
    }
    if (chosenMs === null && cutoff !== null) {
      chosenMs = cutoff
    }
    if (chosenMs === null && args.lockedAt) {
      const parsed = Date.parse(args.lockedAt)
      if (Number.isFinite(parsed)) chosenMs = parsed
    }
    const timestampAt = chosenMs !== null ? formatJstIso(chosenMs) : lockCutoffAt
    const timeLabel = formatJstTimeHHMM(timestampAt)
    const statusText = timeLabel
      ? `最終確定 ${timeLabel}（発走10分前確定済・以降の変更なし）`
      : "最終確定済（発走10分前確定済・以降の変更なし）"
    return {
      locked: true,
      pastCutoff: true,
      hasVerifiedSnapshot: true,
      lockCutoffAt,
      timestampAt,
      timeLabel,
      statusText,
    }
  }

  const updatedMs = args.updatedAt ? Date.parse(args.updatedAt) : NaN
  const timestampAt = Number.isFinite(updatedMs) ? formatJstIso(updatedMs) : null
  const timeLabel = formatJstTimeHHMM(timestampAt)

  if (pastCutoff) {
    const statusText = timeLabel
      ? `発走後（確定スナップショット未保存・最終更新 ${timeLabel} 参考表示）`
      : "発走後（確定スナップショット未保存・参考表示）"
    return {
      locked: false,
      pastCutoff: true,
      hasVerifiedSnapshot: false,
      lockCutoffAt,
      timestampAt,
      timeLabel,
      statusText,
    }
  }

  const statusText = timeLabel
    ? `最終更新 ${timeLabel}（発走10分前まで最新オッズ・馬体重で自動更新）`
    : "最終更新 確認中（発走10分前まで最新オッズ・馬体重で自動更新）"

  return {
    locked: false,
    pastCutoff: false,
    hasVerifiedSnapshot,
    lockCutoffAt,
    timestampAt,
    timeLabel,
    statusText,
  }
}
