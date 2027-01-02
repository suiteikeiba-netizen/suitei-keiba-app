"use client"

import dynamic from "next/dynamic"
import { useEffect, useState } from "react"
import { GateBadge } from "@/components/gate-badge"
import { OverpopularBadge, StatBadgePills } from "@/components/horse-flags"
import type { StatBadge } from "@/lib/stat-plan"
import { modalBodyClass, modalHeaderClass, ModalFrame } from "@/components/modal-frame"
import { Badge } from "@/components/ui/badge"
import type { AiHorsePredictionRecord, RaceAiPredictionBundle } from "@/lib/ai-prediction-types"
import { rideDisplayLabel, type CardRank, type HorseEvaluation, type ValueBadge } from "@/lib/card"
import { formatBestTime, isCloseLoss } from "@/lib/time"
import { overpopularNotice } from "@/lib/overpopular"
import { formatPedigreeTurfBadge, isPedigreeTurfSuperHole } from "@/lib/pedigree-turf-filter"
import { formatCushionPedigreeBadge } from "@/lib/cushion-pedigree-filter"
import { FIRST_TIME_TREASURE_BADGE_LABEL, isFirstTimeTreasureHit } from "@/lib/first-time-treasure"
import { SPEED_INDEX_TREASURE_BADGE_LABEL, isSpeedIndexTreasureHit } from "@/lib/speed-index-filter"
import { HEAVY_TURF_PCI_BADGE_LABEL, isHeavyTurfPciSuperHoleHit } from "@/lib/heavy-turf-pci-filter"
import { formatPaceTreasureBadge } from "@/lib/pace-treasure-filter"
import { formatReboundFrontRunnerBadge } from "@/lib/rebound-front-runner-filter"
import { formatGradedPaceTreasureBadge } from "@/lib/graded-pace-treasure-filter"
import { formatDirtOuterDebutBadge } from "@/lib/dirt-outer-debut-filter"
import {
  buildCautionRescueContext,
  formatModalCaution2RescuedBadge,
  formatModalDangerPopularBadge,
  formatModalHotClusterBadge,
  formatModalMinefieldBadge,
  isDangerPopularHorse,
  isModalHotCluster,
  isModalMinefield,
  isPopularCaution2Rescued,
  isRecoveryOrMeasuredDanger,
  modalHotHitCount,
  recoveryHitCount,
  resolveJockeyGateDanger,
} from "@/lib/recovery-judgment"
import { horseIdentityKey, isPreDrawHorse, type UpcomingHorse, type UpcomingRace } from "@/lib/upcoming"
import { cn } from "@/lib/utils"
import type { ValueAlertBadge } from "@/lib/value-alerts"
import {
  MAX_WATCHLIST_MEMO,
  removeWatchlistEntry,
  upsertWatchlistEntry,
  useWatchlist,
} from "@/lib/watchlist"

const JockeyLab = dynamic(() => import("@/components/lab-profiles").then((mod) => mod.JockeyLab), {
  loading: () => (
    <div
      role="status"
      className="flex flex-col items-center justify-center gap-2.5 rounded-2xl border border-[#E2E8E4] bg-white px-4 py-10 text-center text-sm text-[#4A5568]"
    >
      <span aria-hidden className="inline-block size-5 animate-spin rounded-full border-2 border-[#DCE4DE] border-t-[#1B4332]" />
      <span>過去5年の騎乗成績を読み込み中…</span>
    </div>
  ),
})

const RANK_CLASS: Record<CardRank, string> = {
  S: "bg-[#f4e4b3] text-[#6d5316]",
  A: "bg-primary text-primary-foreground",
  B: "bg-secondary text-secondary-foreground",
  C: "bg-muted text-muted-foreground",
}

const BADGE_CLASS: Record<ValueBadge, string> = {
  軸候補: "bg-primary text-primary-foreground",
  妙味特注: "bg-[#FDF6E7] text-[#975A16] ring-1 ring-[#B7791F]/45",
  単勝妙味あり: "bg-profit text-profit-foreground",
  複勝妙味あり: "bg-accent text-accent-foreground",
  人気ほどの裏付け薄: "bg-destructive/10 text-destructive",
  様子見: "bg-muted text-muted-foreground",
}

/** 2027-01-04開幕以降のライブ表示では廃止済み血統6軸ブロックを出さない（過去frozenは据え置き） */
const LIVE_LEGACY_PEDIGREE_UI_CUTOFF = "2027-01-04"

const MARK_TONE: Record<string, string> = {
  "◎": "text-red-600",
  "〇": "text-blue-600",
  "▲": "text-emerald-700",
  "☆": "text-amber-600",
  "△": "text-orange-600",
  "×": "text-rose-700",
  消: "text-[#4A5568]",
}

const RESCUED_TOP_MARKS = new Set(["◎", "○", "〇", "▲", "☆"])

/**
 * 画面に出している単勝オッズから期待回収率と市場推定勝率を出す。
 * 期待回収率 = round(AI勝率(%) × 単勝オッズ)。
 * 市場推定勝率は 1/オッズ。出走馬のオッズが揃い控除率込みの合計が 1 以上のときだけ正規化する。
 * AIスコア・ロック済み予測そのものは書き換えない。
 */
export function displayedExpectedRoi(aiWinProb: number | null | undefined, winOdds: number | null | undefined) {
  if (typeof aiWinProb !== "number" || !Number.isFinite(aiWinProb) || aiWinProb < 0) return null
  if (typeof winOdds !== "number" || !Number.isFinite(winOdds) || winOdds <= 0) return null
  return Math.round(aiWinProb * 100 * winOdds)
}

export function metricsFromDisplayedOdds(aiWinProb: number, winOdds: number, fieldOdds: readonly number[]) {
  const expectedRoi = displayedExpectedRoi(aiWinProb, winOdds) ?? 0
  const raw = 1 / winOdds
  let overround = 0
  let contributors = 0
  for (const odds of fieldOdds) {
    if (!Number.isFinite(odds) || odds <= 0) continue
    overround += 1 / odds
    contributors += 1
  }
  if (contributors === 0) {
    overround = raw
    contributors = 1
  }
  const marketProb = contributors >= 2 && overround >= 1 ? raw / overround : raw
  return { expectedRoi, marketProb }
}

function fieldOddsForDisplay(race: UpcomingRace, horse: UpcomingHorse, winOdds: number) {
  const selfKey = horseIdentityKey(horse)
  const original = race.horses.find((peer) => horseIdentityKey(peer) === selfKey)
  const lockedApart = Boolean(original && original.winOdds > 0 && Math.abs(original.winOdds - winOdds) >= 0.05)
  if (lockedApart) return [winOdds]
  return race.horses.filter((peer) => !peer.scratched).map((peer) => (horseIdentityKey(peer) === selfKey ? winOdds : peer.winOdds))
}

export function formatMobileBodyWeight(kg: number | null, diff: number | null, scratched: boolean) {
  if (scratched) return "馬体重: 取消"
  if (kg === null) return "馬体重: 未発表"
  if (diff === null) return `馬体重: ${kg}kg`
  const signed = diff > 0 ? `+${diff}` : String(diff)
  return `馬体重: ${kg}kg (${signed})`
}

const RUNNING_STYLE_LABELS = new Set<string>(["逃げ", "先行", "差し", "追込"])

/** 出走表表示用。過去走が無い新馬や、逃げ・先行・差し・追込に確定していない馬は全角ハイフン。 */
export function formatRunningStyleLabel(horse: Pick<UpcomingHorse, "runningStyle" | "prevFinish">): string {
  if (horse.prevFinish === null) return "－"
  const style = String(horse.runningStyle ?? "").trim()
  return RUNNING_STYLE_LABELS.has(style) ? style : "－"
}

type FactorNoteRow = {
  text: string
  delta: number | null
  showZeroDelta?: boolean
  tone?: "default" | "plus" | "minus"
}

type ModalTrainingInfo = {
  bonus: number
  grade: string
  summary: string
}

function resolveModalTrainingInfo(
  aiPrediction: RaceAiPredictionBundle | null | undefined,
  horse: Pick<UpcomingHorse, "number" | "name">
): ModalTrainingInfo | null {
  const meta = aiPrediction?.racePrediction?.metadata
  if (!meta || typeof meta !== "object") return null
  const rec = meta as Record<string, unknown>
  const byNum = rec.trainingByHorse
  const byName = rec.trainingByHorseName
  const trimmedName = horse.name.trim()
  const compactName = trimmedName.replace(/[\s\u3000]+/g, "")
  let raw: unknown = undefined
  if (horse.number > 0 && byNum && typeof byNum === "object" && !Array.isArray(byNum)) {
    raw = (byNum as Record<string, unknown>)[String(horse.number)]
  }
  if (!raw && byName && typeof byName === "object" && !Array.isArray(byName)) {
    const nameMap = byName as Record<string, unknown>
    raw = nameMap[trimmedName] ?? nameMap[compactName]
    if (!raw && compactName) {
      for (const [key, value] of Object.entries(nameMap)) {
        if (key.replace(/[\s\u3000]+/g, "") === compactName) {
          raw = value
          break
        }
      }
    }
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null
  const obj = raw as Record<string, unknown>
  const bonusRaw = typeof obj.bonus === "number" && Number.isFinite(obj.bonus) ? obj.bonus : 0
  const bonus = Math.max(-4, Math.min(4, Math.round(bonusRaw)))
  const grade = typeof obj.grade === "string" ? obj.grade.trim() : ""
  const summary = typeof obj.summary === "string" ? obj.summary.trim() : ""
  if (!summary && !grade && bonus === 0) return null
  return { bonus, grade: grade || "標準", summary }
}

function buildConditionRowsWithTraining(
  rows: FactorNoteRow[],
  aiPrediction: RaceAiPredictionBundle | null | undefined,
  horse: Pick<UpcomingHorse, "number" | "name">
): FactorNoteRow[] {
  const trainingInfo = resolveModalTrainingInfo(aiPrediction, horse)
  const existingIndex = rows.findIndex((row) => row.text.startsWith("調教"))
  if (existingIndex >= 0) {
    return rows.map((row, idx) => {
      if (idx !== existingIndex) return row
      const nextDelta = row.delta !== null ? row.delta : (trainingInfo?.bonus ?? 0)
      return { ...row, delta: nextDelta, showZeroDelta: true }
    })
  }
  const trainingRow: FactorNoteRow =
    trainingInfo && trainingInfo.summary
      ? {
          text: `調教 ${trainingInfo.summary}（${trainingInfo.grade}）`,
          delta: trainingInfo.bonus,
          showZeroDelta: true,
        }
      : {
          text: "調教 追切データなし（標準）",
          delta: 0,
          showZeroDelta: true,
        }
  const weightIdx = rows.findIndex((row) => row.text.startsWith("馬体重"))
  if (weightIdx >= 0) {
    return [...rows.slice(0, weightIdx), trainingRow, ...rows.slice(weightIdx)]
  }
  return [...rows, trainingRow]
}

function describePciType(pci: number): string {
  if (pci < 45) return "ハイペース持続型"
  if (pci < 50) return "やや前傾・持続型"
  if (pci < 53) return "標準・バランス型"
  if (pci < 55) return "やや後傾・瞬発寄り"
  return "瞬発力勝負型"
}

function formatPciPaceItemLabel(
  item: NonNullable<HorseEvaluation["pciPace"]>["items"][number],
  style: string
): string {
  if (item.key === "rpciGap") {
    return style === "差し" || style === "追込"
      ? `ペース・PCI乖離（${style}・RPCI差大）`
      : "ペース・PCI乖離（差し追込・RPCI差大）"
  }
  if (item.key === "turfGoodFastCloser") {
    return "芝良・瞬発力適性（瞬発型×差し追込）"
  }
  if (item.key === "turfWetFront") {
    return "道悪・持続力適性（稍重〜不良×逃げ先行）"
  }
  if (item.key === "slowFastTreasure") {
    return "スロー瞬発力特注（瞬発型×高期待値）"
  }
  return item.label
}

function buildHorsePciDisplayRows(
  originalText: string,
  race: UpcomingRace,
  horse: UpcomingHorse,
  evaluation: HorseEvaluation
): FactorNoteRow[] {
  const pciPace = evaluation.pciPace
  const prevPci =
    typeof horse.prevPci === "number" && Number.isFinite(horse.prevPci) && horse.prevPci > 15 && horse.prevPci < 95
      ? horse.prevPci
      : null
  const recentAvg3 =
    typeof evaluation.heavyTurfPci?.recentPciAvg3 === "number" &&
    Number.isFinite(evaluation.heavyTurfPci.recentPciAvg3)
      ? evaluation.heavyTurfPci.recentPciAvg3
      : null
  const primaryPci = pciPace?.horsePci ?? prevPci ?? recentAvg3

  // 元のコース共通メモからコース好走PCI帯のみ抽出（例：45.0〜49.9(やや前傾)）
  const courseBandMatch = /同コース(?:好走は|の好走PCIは)([^\s、。]+?)(?:が多く|に寄っています)/.exec(originalText)
  const courseBand = courseBandMatch ? courseBandMatch[1] : null
  const finitePciBand = (value: number | null | undefined): value is number =>
    typeof value === "number" && Number.isFinite(value) && value > 20 && value < 85
  const displayRpci =
    (pciPace && finitePciBand(pciPace.horseRpci) ? pciPace.horseRpci : null) ??
    (typeof horse.prevRpci === "number" && finitePciBand(horse.prevRpci) ? horse.prevRpci : null) ??
    (pciPace && finitePciBand(pciPace.courseRpci) ? pciPace.courseRpci : null)
  const displayPci3 =
    (pciPace && finitePciBand(pciPace.horsePci3) ? pciPace.horsePci3 : null) ??
    (pciPace && finitePciBand(pciPace.coursePci3) ? pciPace.coursePci3 : null)

  const style = formatRunningStyleLabel(horse)
  const rows: FactorNoteRow[] = []
  const minusItems = (pciPace?.items ?? []).filter((item) => item.kind === "minus" || item.points < 0)
  const plusItems = (pciPace?.items ?? []).filter((item) => item.kind === "plus" && item.points > 0)
  const pciDelta =
    typeof pciPace?.netPoints === "number" && Number.isFinite(pciPace.netPoints)
      ? pciPace.netPoints
      : [...minusItems, ...plusItems].reduce((sum, item) => sum + item.points, 0)

  // (1) 基本数値行（全馬でPCI・RPCI・PCI3行の右端にPCI補正点数バッジを統一表示）
  const pciStatParts: string[] = []
  if (primaryPci !== null) {
    pciStatParts.push(`PCI：${primaryPci.toFixed(1)}（${describePciType(primaryPci)}）`)
  }
  if (displayRpci !== null) {
    pciStatParts.push(`RPCI：${displayRpci.toFixed(1)}`)
  }
  if (displayPci3 !== null) {
    pciStatParts.push(`PCI3：${displayPci3.toFixed(1)}`)
  }
  if (pciStatParts.length === 0) {
    const courseHint = courseBand ? ` ／ コース傾向：${courseBand}` : ""
    rows.push({
      text: `PCI 個別データなし（初出走・過去走不足${courseHint}）`,
      delta: pciDelta,
      showZeroDelta: true,
    })
  } else {
    rows.push({
      text: pciStatParts.join(" ／ "),
      delta: pciDelta,
      showZeroDelta: true,
    })
  }

  // (2) 減点項目がある場合の独立行（左に理由テキスト、右端に赤系ScoreDeltaBadgeで統一表示）
  for (const item of minusItems) {
    const label = formatPciPaceItemLabel(item, style)
    rows.push({
      text: label,
      delta: item.points,
      tone: "minus",
    })
  }

  // (3) 加点項目がある場合の独立行（左に理由テキスト、右端に緑系ScoreDeltaBadgeで統一表示）
  for (const item of plusItems) {
    const label = formatPciPaceItemLabel(item, style)
    rows.push({
      text: label,
      delta: item.points,
      tone: "plus",
    })
  }

  // PCI加減点ルール非該当時の補足メモ（該当がある場合のみ独立行で表示）
  if (primaryPci !== null && minusItems.length === 0 && plusItems.length === 0) {
    const going = ((race.surface === "ダート" ? race.goingDirt : race.goingTurf) ?? race.trackCondition ?? "").trim()
    const isWet = going === "稍重" || going === "重" || going === "不良"
    const extraNotes: string[] = []
    if (evaluation.heavyTurfPci?.isMatch) {
      extraNotes.push("道悪消耗戦の適性に合致")
    } else if (race.surface === "芝" && isWet && primaryPci < 50) {
      extraNotes.push(`${going}馬場の芝で持続力が活きやすい`)
    } else if (race.surface === "芝" && going === "良" && primaryPci > 53 && (style === "差し" || style === "追込")) {
      extraNotes.push("良馬場の芝で瞬発力が活きやすい")
    }
    const foughtOn =
      isCloseLoss(horse.prevFinish, horse.prevMarginSec) ||
      (horse.prevFinish !== null && horse.prevFinish <= 3)
    if (prevPci !== null && prevPci < 50 && foughtOn) {
      extraNotes.push("前走ハイペース善戦")
    }
    if (extraNotes.length > 0) {
      rows.push({
        text: extraNotes.join("・"),
        delta: null,
      })
    }
  }

  return rows
}

function stripSampleRunCounts(raw: string): string {
  return raw
    .replace(/\s*\d[\d,]*\s*走(?:\s*[・／/])?\s*/g, " ")
    .replace(/（\s+/g, "（")
    .replace(/\s+）/g, "）")
    .replace(/\s{2,}/g, " ")
    .trim()
}

function splitOutsideParens(input: string, delimiter: string): string[] {
  const parts: string[] = []
  let depth = 0
  let start = 0
  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i]
    if (ch === "（" || ch === "(") depth += 1
    else if ((ch === "）" || ch === ")") && depth > 0) depth -= 1
    else if (depth === 0 && input.startsWith(delimiter, i)) {
      parts.push(input.slice(start, i))
      i += delimiter.length - 1
      start = i + 1
    }
  }
  parts.push(input.slice(start))
  return parts.map((part) => part.trim()).filter(Boolean)
}

function parseFactorNoteRow(segment: string): FactorNoteRow {
  let text = stripSampleRunCounts(segment)
  let delta: number | null = null

  // 馬体重 492kg（+4、+2） / 馬体重 492kg (+4、+2) のように増減と加減点が併記されているケース
  const weightMatch = /[（(]\s*([+-]?\d+(?:\.\d+)?)(?:kg)?\s*[、,]\s*([+-]\d+|±0)\s*[）)]$/.exec(text)
  if (weightMatch) {
    const diffToken = weightMatch[1]
    const deltaToken = weightMatch[2]
    delta = deltaToken === "±0" ? 0 : Number(deltaToken)
    text = text
      .replace(
        /[（(]\s*([+-]?\d+(?:\.\d+)?)(?:kg)?\s*[、,]\s*([+-]\d+|±0)\s*[）)]$/,
        ` (${diffToken}kg)`
      )
      .trim()
    return { text, delta: Number.isFinite(delta) ? delta : null }
  }

  // 末尾の括弧付き加減点：（+6） / （-3） / （+0） / （±0）
  const parenDeltaMatch = /[（(]([+-]\d+|±0)[）)]$/.exec(text)
  if (parenDeltaMatch) {
    const token = parenDeltaMatch[1]
    delta = token === "±0" ? 0 : Number(token)
    text = text.slice(0, parenDeltaMatch.index).trim()
    return { text, delta: Number.isFinite(delta) ? delta : null }
  }

  // 末尾の括弧内にラベル＋加減点があるケース：（調教良好 +2） / （調教平凡 -2） / （調教標準 +0）
  const labeledParenDeltaMatch = /[（(]([^（）()]+?)\s+([+-]\d+|±0)[）)]$/.exec(text)
  if (labeledParenDeltaMatch) {
    const innerLabel = labeledParenDeltaMatch[1].trim()
    const deltaToken = labeledParenDeltaMatch[2]
    delta = deltaToken === "±0" ? 0 : Number(deltaToken)
    text = `${text.slice(0, labeledParenDeltaMatch.index).trim()}（${innerLabel}）`
    return { text, delta: Number.isFinite(delta) ? delta : null }
  }

  // 末尾のスペース区切り加減点：完全初騎乗 -2 / 鞍上強化 +4 など
  const trailingDeltaMatch = /\s+([+-]\d+)$/.exec(text)
  if (trailingDeltaMatch) {
    delta = Number(trailingDeltaMatch[1])
    text = text.slice(0, trailingDeltaMatch.index).trim()
    return { text, delta: Number.isFinite(delta) ? delta : null }
  }

  return { text, delta }
}

function parseFactorNoteItems(note: string): FactorNoteRow[] {
  const slashParts = splitOutsideParens(note, " / ")
  const clauses: string[] = []
  for (const part of slashParts) {
    const dotParts = splitOutsideParens(part, "。")
    for (const dotPart of dotParts) {
      // PCI項目の2文目（「前走PCI ...」）は直前のPCI行に統合する
      if (dotPart.startsWith("前走PCI") && clauses.length > 0 && clauses[clauses.length - 1]!.startsWith("PCI")) {
        clauses[clauses.length - 1] = `${clauses[clauses.length - 1]}・${dotPart}`
        continue
      }
      // 括弧外の読点で複数加減点が並ぶケース（「完全初騎乗 -2、鞍上強化 +4」等）のみ分割し、括弧内の「、」は分割しない
      const commaParts = splitOutsideParens(dotPart, "、")
      if (commaParts.length > 1 && commaParts.every((sub) => /[+-]\d+$/.test(sub))) {
        for (const sub of commaParts) {
          clauses.push(sub)
        }
      } else {
        clauses.push(dotPart)
      }
    }
  }
  return clauses.map(parseFactorNoteRow).filter((row) => row.text.length > 0)
}

function isExcludedFactorNoteRow(text: string): boolean {
  const trimmed = text.trim()
  if (!trimmed) return true

  // ペース（PCI）・調教・馬場の評価根拠は必ず残す（PCI行に「前走PCI」が含まれても除外しない）
  if (trimmed.startsWith("PCI") || trimmed.startsWith("調教") || trimmed.startsWith("馬場")) {
    return false
  }

  return (
    trimmed.includes("前走") ||
    trimmed.includes("距離") ||
    trimmed.includes("間隔") ||
    trimmed.includes("休み明け") ||
    trimmed.includes("中1週") ||
    trimmed.includes("中2週") ||
    trimmed.includes("中3週") ||
    trimmed.includes("連闘") ||
    trimmed.includes("テン乗り") ||
    trimmed.includes("乗り替わり") ||
    trimmed.includes("馬体重") ||
    trimmed.includes("スピード指数") ||
    trimmed.includes("持ちタイム") ||
    trimmed.includes("該当成績がありません") ||
    trimmed.includes("血統") ||
    trimmed.includes("調教師")
  )
}

function ScoreDeltaBadge({ delta, showZero = false }: { delta: number | null; showZero?: boolean }) {
  if (delta === null) return null
  if (delta === 0) {
    if (!showZero) return null
    return (
      <span className="shrink-0 rounded-full border border-[#DCE4DE] bg-[#F2F5F2] px-1.5 py-0.5 text-[10px] leading-none font-bold tabular-nums text-[#4A5568]">
        0
      </span>
    )
  }
  if (delta > 0) {
    return (
      <span className="shrink-0 rounded-full border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 text-[10px] leading-none font-bold tabular-nums text-emerald-700">
        +{delta}
      </span>
    )
  }
  return (
    <span className="shrink-0 rounded-full border border-rose-200 bg-rose-50 px-1.5 py-0.5 text-[10px] leading-none font-bold tabular-nums text-rose-700">
      {delta}
    </span>
  )
}

function FactorNoteList({ rows }: { rows: FactorNoteRow[] }) {
  return (
    <ul className="space-y-1 text-xs leading-relaxed text-[#4A5568]">
      {rows.map((row, idx) => (
        <li key={`${row.text}-${idx}`} className="flex items-start justify-between gap-2">
          <span
            className={cn(
              "min-w-0 flex-1 break-words",
              row.tone === "minus" && "font-medium text-rose-700",
              row.tone === "plus" && "font-medium text-emerald-700"
            )}
          >
            ・{row.text}
          </span>
          <ScoreDeltaBadge delta={row.delta} showZero={row.showZeroDelta} />
        </li>
      ))}
    </ul>
  )
}

export function HorseDetailModal({
  race,
  horse,
  evaluation,
  aiHorse,
  aiPrediction = null,
  alerts,
  statBadges = [],
  hasPopularity,
  fastestTime,
  mark,
  systemMark,
  onCycleMark,
  onClose,
  onOpenJockey,
  onOpenCourse,
}: {
  race: UpcomingRace
  horse: UpcomingHorse
  evaluation: HorseEvaluation
  aiHorse: AiHorsePredictionRecord | null
  aiPrediction?: RaceAiPredictionBundle | null
  alerts: ValueAlertBadge[]
  statBadges?: StatBadge[]
  hasPopularity: boolean
  fastestTime: number | null
  mark: string
  systemMark?: string
  onCycleMark: () => void
  onClose: () => void
  onOpenJockey?: (name: string) => void
  onOpenCourse?: (course: { venue: string; surface: string; distance: number }) => void
}) {
  const [stackedJockey, setStackedJockey] = useState<string | null>(null)
  const [jockeyCourse, setJockeyCourse] = useState("")

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return
      if (stackedJockey) {
        setStackedJockey(null)
        setJockeyCourse("")
        return
      }
      onClose()
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [onClose, stackedJockey])

  const horsePreDraw = isPreDrawHorse(horse)
  const hasValidOdds = !horse.scratched && Number.isFinite(horse.winOdds) && horse.winOdds > 0
  const liveMetrics =
    aiHorse && hasValidOdds && Number.isFinite(aiHorse.aiWinProb) && aiHorse.aiWinProb >= 0
      ? metricsFromDisplayedOdds(aiHorse.aiWinProb, horse.winOdds, fieldOddsForDisplay(race, horse, horse.winOdds))
      : null
  const expectedRoi =
    liveMetrics?.expectedRoi ??
    (hasValidOdds ? displayedExpectedRoi(aiHorse?.aiWinProb, horse.winOdds) : null) ??
    (aiHorse && aiHorse.evComputable && aiHorse.expectedRoi !== null ? Math.round(aiHorse.expectedRoi) : null)
  const marketProb =
    liveMetrics?.marketProb ?? (aiHorse && aiHorse.marketImpliedProbNorm !== null ? aiHorse.marketImpliedProbNorm : null)
  const weightText = formatMobileBodyWeight(horse.bodyWeight, horse.bodyWeightDiff, horse.scratched)
  const bestTimeText = formatBestTime(horse.bestCourseTimeSec, horse.bestCourseGoing)
  const isFastest = fastestTime !== null && horse.bestCourseTimeSec === fastestTime
  const hasJockeyGateDanger = resolveJockeyGateDanger(evaluation, statBadges)
  const rescueCtx = buildCautionRescueContext(evaluation)
  const overpopular = overpopularNotice({
    scratched: horse.scratched,
    popularity: horse.popularity,
    hasPopularity,
    expectedRoi,
    lowRoi: isRecoveryOrMeasuredDanger(recoveryHitCount(evaluation), hasJockeyGateDanger, horse.winOdds, rescueCtx),
  })
  const modalCold = recoveryHitCount(evaluation)
  const modalHot = modalHotHitCount(evaluation)
  const modalDangerPop = !horse.scratched && isDangerPopularHorse(horse.popularity, modalCold, hasJockeyGateDanger, horse.winOdds, rescueCtx)
  const modalCaution2Rescued = !horse.scratched && !modalDangerPop && isPopularCaution2Rescued(modalCold, hasJockeyGateDanger, horse.winOdds, horse.popularity, rescueCtx)
  const modalMinefield = !horse.scratched && !modalDangerPop && isModalMinefield(modalCold, rescueCtx)
  const modalHotCluster = !horse.scratched && isModalHotCluster(modalHot, modalCold)
  const gradedPaceMatch = formatGradedPaceTreasureBadge({
    summary: evaluation.gradedPaceTreasure,
    horse,
    peers: race.horses,
    aiWinProb: aiHorse?.aiWinProb,
    expectedRoi,
  })
  const dirtOuterMatch = formatDirtOuterDebutBadge({
    summary: evaluation.dirtOuterDebut,
    horse,
    aiWinProb: aiHorse?.aiWinProb,
    expectedRoi,
    isDangerPopular: modalDangerPop,
    isMinefield: modalMinefield,
  })

  const watchlist = useWatchlist()
  const watched = watchlist.get(horse.name)
  const [memoDraft, setMemoDraft] = useState(() => watched?.memo ?? "")
  const [lastHorseName, setLastHorseName] = useState(horse.name)
  const [memoFeedback, setMemoFeedback] = useState("")
  if (lastHorseName !== horse.name) {
    setLastHorseName(horse.name)
    setMemoDraft(watched?.memo ?? "")
    setMemoFeedback("")
    setStackedJockey(null)
    setJockeyCourse("")
  }

  function closeStackedJockey() {
    setStackedJockey(null)
    setJockeyCourse("")
  }

  function openStackedJockey() {
    const name = horse.jockey.trim()
    if (!name) return
    setJockeyCourse("")
    setStackedJockey(name)
  }

  function handleToggleWatch() {
    if (watched) {
      removeWatchlistEntry(horse.name)
      setMemoFeedback("注目馬から解除しました")
    } else {
      upsertWatchlistEntry(horse.name, memoDraft)
      setMemoFeedback("注目馬に登録しました")
    }
    window.setTimeout(() => setMemoFeedback(""), 2200)
  }

  function handleSaveMemo(event: React.FormEvent) {
    event.preventDefault()
    upsertWatchlistEntry(horse.name, memoDraft)
    setMemoFeedback("注目馬メモを保存しました")
    window.setTimeout(() => setMemoFeedback(""), 2200)
  }

  return (
    <>
    <ModalFrame
      labelledBy="horse-detail-title"
      onClose={onClose}
      panelClassName="max-w-2xl border border-[#E2E8E4] bg-white text-[#1A202C] shadow-2xl shadow-black/20"
    >
        <div className={cn(modalHeaderClass, "flex items-start justify-between gap-3 border-b border-[#E2E8E4] bg-white px-4 py-3 sm:px-5")}>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              {horsePreDraw ? (
                <span className="inline-flex h-5 items-center rounded border border-[#B7791F]/45 bg-[#FDF6E7] px-1.5 text-[11px] leading-none font-bold text-[#975A16]">
                  枠順前
                </span>
              ) : (
                <>
                  <GateBadge gate={horse.gate} />
                  <span className="text-sm font-bold tabular-nums text-[#1A202C]">{horse.number}番</span>
                </>
              )}
              <button
                type="button"
                onClick={onCycleMark}
                aria-label={`${horsePreDraw ? "" : `${horse.number}番`}${horse.name}の予想印を変更`}
                className={cn(
                  "inline-flex h-7 min-w-7 items-center justify-center rounded-md border bg-[#F8F9F6] px-1.5 text-sm font-bold",
                  mark ? cn("border-[#B7791F]/55", MARK_TONE[mark] ?? "text-[#1A202C]") : "border-[#CBD5CE] text-xs text-[#4A5568]"
                )}
              >
                {mark || "印"}
              </button>
              <Badge className={cn("px-1.5", RANK_CLASS[evaluation.rank])}>
                評価 {evaluation.rank} ({horse.scratched ? "取消" : `${evaluation.score}点`})
              </Badge>
            </div>
            <h3 id="horse-detail-title" className="mt-1.5 flex flex-wrap items-center gap-1.5 font-heading text-lg font-bold leading-snug text-[#1B4332]">
              <StatBadgePills badges={statBadges} />
              <span>{horse.name}</span>
            </h3>
            <p className="mt-0.5 text-xs text-[#4A5568]">
              {race.venue} {race.raceNo}R · {horse.sex}{horse.age} · 斤量 {horse.impost}kg ·{" "}
              <button
                type="button"
                className="font-semibold text-[#B7791F] underline decoration-[#B7791F]/60 underline-offset-2"
                onClick={openStackedJockey}
              >
                {horse.jockey}
              </button>
              <span> ／ {formatRunningStyleLabel(horse)}</span>
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="詳細を閉じる"
            className="shrink-0 cursor-pointer rounded-lg border border-[#DCE4DE] bg-[#F4F6F3] px-3 py-1.5 text-xs font-bold text-[#1B4332] hover:bg-[#E7EFEA]"
          >
            × 閉じる
          </button>
        </div>

        <div className={cn(modalBodyClass, "space-y-4 p-4 pb-[max(1rem,env(safe-area-inset-bottom))] sm:p-5")}>
          {overpopular ? (
            <div className="rounded-xl border border-[#C5A059]/70 bg-[#102820] px-3 py-2.5">
              <div className="flex flex-wrap items-center gap-2">
                <OverpopularBadge detail={overpopular.detail} />
              </div>
              <p className="mt-1.5 text-xs leading-relaxed text-[#D7E8DC]">{overpopular.detail}</p>
            </div>
          ) : null}
          {/* My注目馬メモ（端末内保存） */}
          <form
            onSubmit={handleSaveMemo}
            className={cn(
              "rounded-xl border p-3 transition-colors",
              watched ? "border-[#B7791F]/55 bg-[#FDF6E7]/65" : "border-[#E2E8E4] bg-[#F8F9F6]"
            )}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <span className="text-xs font-bold tracking-wide text-[#1B4332]">My注目馬メモ</span>
                {watched ? (
                  <span className="rounded border border-[#B7791F]/50 bg-[#FDF6E7] px-1.5 py-0.5 text-[10px] leading-none font-bold text-[#975A16]">
                    [注目] 登録中
                  </span>
                ) : null}
              </div>
              <button
                type="button"
                onClick={handleToggleWatch}
                className={cn(
                  "inline-flex h-8 cursor-pointer items-center gap-1 rounded-full px-3 text-xs font-bold transition-colors",
                  watched
                    ? "border border-[#B7791F] bg-[#B7791F] text-white hover:bg-[#975A16]"
                    : "border border-[#1B4332]/30 bg-white text-[#1B4332] hover:bg-[#E8F1EC]"
                )}
              >
                <span>{watched ? "登録済み（解除）" : "注目馬に登録"}</span>
              </button>
            </div>
            <div className="mt-2.5 flex items-center gap-1.5">
              <input
                type="text"
                value={memoDraft}
                onChange={(event) => setMemoDraft(event.target.value)}
                placeholder="例：前走直線詰まり、東京なら買い（最大50文字）"
                maxLength={MAX_WATCHLIST_MEMO}
                aria-label={`${horse.name}の注目馬メモ`}
                className="h-9 min-w-0 flex-1 rounded-lg border border-[#CBD5CE] bg-white px-2.5 text-xs text-[#1A202C] placeholder:text-[#718096] focus:border-[#1B4332] focus:outline-none"
              />
              <button
                type="submit"
                className="h-9 shrink-0 cursor-pointer rounded-lg bg-[#1B4332] px-3 text-xs font-bold text-white transition-colors hover:bg-[#143527]"
              >
                保存
              </button>
            </div>
            <div className="mt-1.5 flex items-center justify-between gap-2 text-[11px]">
              <span className={cn("font-medium", memoFeedback ? "text-[#15803D]" : "text-[#4A5568]")}>
                {memoFeedback || "端末内に保存され、次走以降の出走表に自動で表示されます。"}
              </span>
              <span className="shrink-0 tabular-nums text-[#718096]">
                {memoDraft.length}/{MAX_WATCHLIST_MEMO}
              </span>
            </div>
          </form>

          {/* AI機械学習モデル予測＆市場期待値 */}
          <div className="rounded-xl border border-[#E2E8E4] bg-[#F8F9F6] p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs font-bold tracking-wide text-[#1B4332]">AI勝率・期待値予測</p>
              <span className="text-xs font-medium text-[#4A5568]">
                {hasValidOdds
                  ? `単勝 ${horse.winOdds.toFixed(1)}倍${horse.popularity > 0 ? ` (${horse.popularity}番人気)` : ""}`
                  : "人気・オッズ未確定"}
              </span>
            </div>
            {aiHorse && !horse.scratched ? (
              <div className="mt-2.5 grid grid-cols-2 gap-2 sm:grid-cols-4">
                <div className="rounded-lg border border-[#E2E8E4] bg-white px-2.5 py-2">
                  <p className="whitespace-nowrap text-[11px] leading-none text-[#4A5568]">AI勝率（順位）</p>
                  <p className="mt-1.5 text-sm leading-none font-bold whitespace-nowrap tabular-nums text-[#15803D]">
                    {(aiHorse.aiWinProb * 100).toFixed(1)}%
                    {aiHorse.aiWinRank ? <span className="ml-1 text-xs text-[#4A5568]">({aiHorse.aiWinRank}位)</span> : null}
                  </p>
                </div>
                <div
                  className={cn(
                    "rounded-lg border bg-white px-2.5 py-2",
                    expectedRoi !== null && expectedRoi >= 100 ? "border-[#B7791F] bg-[#ECFDF5]" : "border-[#E2E8E4]"
                  )}
                >
                  <p className="whitespace-nowrap text-[11px] leading-none text-[#4A5568]">期待回収率</p>
                  <p
                    className={cn(
                      "mt-1.5 text-sm leading-none font-bold whitespace-nowrap tabular-nums",
                      expectedRoi !== null && expectedRoi >= 100 ? "text-[#14532D]" : "text-[#1A202C]"
                    )}
                  >
                    {expectedRoi !== null ? `${expectedRoi}%` : "オッズ待ち"}
                  </p>
                </div>
                <div className="rounded-lg border border-[#E2E8E4] bg-white px-2.5 py-2">
                  <p className="whitespace-nowrap text-[11px] leading-none text-[#4A5568]">市場推定勝率</p>
                  <p className="mt-1.5 text-sm leading-none font-bold whitespace-nowrap tabular-nums text-[#1A202C]">
                    {marketProb !== null ? `${(marketProb * 100).toFixed(1)}%` : "—"}
                  </p>
                </div>
                <div className="rounded-lg border border-[#E2E8E4] bg-white px-2.5 py-2">
                  <p className="whitespace-nowrap text-[11px] leading-none text-[#4A5568]">総合能力スコア</p>
                  <p className="mt-1.5 text-sm leading-none font-bold whitespace-nowrap tabular-nums text-[#1A202C]">{evaluation.score}点</p>
                </div>
              </div>
            ) : (
              <div className="mt-2 flex flex-wrap items-center gap-3 text-xs text-[#1A202C]">
                <span>総合スコア: <strong className="tabular-nums">{horse.scratched ? "取消" : `${evaluation.score}点`}</strong></span>
                <Badge className={cn("whitespace-normal", BADGE_CLASS[evaluation.badge])}>{evaluation.badge}</Badge>
              </div>
            )}
          </div>

          {/* AI予測スコア算出内訳（8舞台ゼロベース＋環境＆適性補正） */}
          {evaluation.scoreBreakdown && !horse.scratched ? (
            <div className="rounded-xl border border-[#DCE4DE] bg-[#F8F9F6] p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-bold tracking-wide text-[#1B4332]">AI予測スコア・環境＆適性補正 内訳</p>
                {(() => {
                  const modal15Delta = evaluation.modal15?.pureScore ?? evaluation.scoreBreakdown.modal15Points ?? 0
                  const signedDelta = modal15Delta >= 0 ? `+${modal15Delta}` : `${modal15Delta}`
                  return (
                    <span className="text-xs font-bold tabular-nums text-[#1B4332]">
                      AI予測スコア {evaluation.scoreBreakdown.total}点（基礎AI勝率点 {evaluation.scoreBreakdown.basePoints}点 ＋ 環境＆適性補正 {signedDelta}点）
                    </span>
                  )
                })()}
              </div>
              {evaluation.scoreBreakdown.courseProfileLabel ? (
                <div className="mt-2 rounded-lg border border-[#B7791F]/35 bg-[#FDF6E7] px-2.5 py-1.5 text-[11px] font-bold text-[#744210]">
                  {evaluation.scoreBreakdown.courseProfileLabel}
                </div>
              ) : null}
              <div className="mt-2 space-y-1.5 text-xs">
                <div className="flex items-center justify-between gap-2 rounded-lg border border-[#E2E8E4] bg-white px-2.5 py-1.5">
                  <span className="font-medium text-[#1A202C]">{evaluation.scoreBreakdown.baseLabel}</span>
                  <span className="shrink-0 font-bold tabular-nums text-[#1A202C]">
                    {evaluation.scoreBreakdown.basePoints}点
                  </span>
                </div>
                {evaluation.scoreBreakdown.pillars && evaluation.scoreBreakdown.pillars.length > 0 ? (
                  <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-5">
                    {evaluation.scoreBreakdown.pillars.map((pillar) => (
                      <div key={pillar.key} className="rounded-lg border border-[#E2E8E4] bg-white px-2 py-1.5">
                        <div className="flex items-center justify-between gap-1 text-[10px] text-[#4A5568]">
                          <span className="truncate font-medium">{pillar.label}</span>
                          <span className="shrink-0 tabular-nums text-[#975A16]">{pillar.weightPct}%</span>
                        </div>
                        <p className="mt-0.5 text-xs font-bold tabular-nums text-[#1B4332]">{pillar.score}点</p>
                        <div className="mt-1 h-1 w-full overflow-hidden rounded-full bg-[#E6ECE8]">
                          <div
                            className="h-full rounded-full bg-gradient-to-r from-[#1B4332] to-[#B7791F]"
                            style={{ width: `${Math.max(0, Math.min(100, pillar.score))}%` }}
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                ) : null}
              </div>
              {(() => {
                const m15 = evaluation.modal15 ?? evaluation.scoreBreakdown.modal15
                const pureScore = m15?.pureScore ?? 0
                const hotCount = m15?.hotCount ?? 0
                const coldCount = m15?.coldCount ?? 0
                const badgeEffectiveMark = systemMark !== undefined ? systemMark : mark
                const modalDangerPopRescued = modalDangerPop && RESCUED_TOP_MARKS.has(badgeEffectiveMark)
                return (
                  <div className="mt-2 rounded-lg border border-[#1B4332]/25 bg-white p-2.5 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-bold text-[#1B4332]">
                          環境＆適性補正 合計点：{pureScore >= 0 ? `+${pureScore}点` : `${pureScore}点`}
                        </span>
                        {modalDangerPop ? (
                          <span
                            className={
                              modalDangerPopRescued
                                ? "rounded-full border border-slate-300 bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-700"
                                : "rounded-full bg-[#FEF2F2] px-2 py-0.5 text-[10px] font-bold text-[#991B1B] ring-1 ring-[#FCA5A5]"
                            }
                          >
                            {modalDangerPopRescued
                              ? modalCold >= 2
                                ? `注意${modalCold}軸（実力救済）`
                                : "騎手枠脚質注意（実力救済）"
                              : formatModalDangerPopularBadge(modalCold, hasJockeyGateDanger)}
                          </span>
                        ) : null}
                        {modalCaution2Rescued ? (
                          <span className="rounded-full bg-[#FFFBEB] px-2 py-0.5 text-[10px] font-semibold text-[#92400E] ring-1 ring-[#FCD34D]">
                            {formatModalCaution2RescuedBadge()}
                          </span>
                        ) : null}
                        {modalMinefield ? (
                          <span className="rounded-full bg-[#FFF7ED] px-2 py-0.5 text-[10px] font-bold text-[#9A3412] ring-1 ring-[#FDBA74]">
                            {formatModalMinefieldBadge(modalCold)}
                          </span>
                        ) : null}
                        {modalHotCluster ? (
                          <span className="rounded-full bg-[#ECFDF5] px-2 py-0.5 text-[10px] font-bold text-[#0369A1] ring-1 ring-[#7DD3FC]">
                            {formatModalHotClusterBadge(modalHot)}
                          </span>
                        ) : null}
                      </div>
                      <span className="text-[11px] font-semibold tabular-nums text-[#4A5568]">
                        狙い目100%+該当数 {hotCount}件 ／ 注意50%-該当数 {coldCount}件
                      </span>
                    </div>
                    {m15 && m15.items.length > 0 ? (
                      <ul className="mt-1.5 space-y-0.5 text-[11px]">
                        {m15.items.map((item, idx) => (
                          <li
                            key={`${item.axis}-${idx}`}
                            className={cn(
                              "flex items-center justify-between gap-2 rounded px-1.5 py-0.5",
                              item.kind === "hot" ? "bg-[#ECFDF5] text-[#14532D]" : "bg-[#FEF2F2] text-[#991B1B]"
                            )}
                          >
                            <span>
                              ・{item.points > 0 ? `+${item.points}点` : `${item.points}点`}：{item.label}
                            </span>
                            <span className="shrink-0 font-bold tabular-nums">
                              {item.points > 0 ? `+${item.points}点` : `${item.points}点`}
                            </span>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="mt-1 text-[11px] text-[#4A5568]">
                        該当軸なし（10〜15走以上の有効軸で100%以上・50%以下の該当なし）
                      </p>
                    )}
                  </div>
                )
              })()}
              {(() => {
                const ped = evaluation.pedigreeTurf
                if (!ped || !ped.eligible || race.meetingDate >= LIVE_LEGACY_PEDIGREE_UI_CUTOFF) return null
                const m15Pure = evaluation.modal15?.pureScore ?? evaluation.scoreBreakdown?.modal15Points ?? 0
                const pedSuperHole = isPedigreeTurfSuperHole(ped, horse, m15Pure, false)
                const pedBadge = formatPedigreeTurfBadge(ped, pedSuperHole)
                return (
                  <div className="mt-2 rounded-lg border border-[#B7791F]/35 bg-[#FDFBF5] p-2.5 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-bold text-[#1B4332]">
                          芝・厳選血統6軸診断（独立フィルター）：{ped.pureScore >= 0 ? `+${ped.pureScore}点` : `${ped.pureScore}点`}
                        </span>
                        {pedBadge ? (
                          <span
                            className={cn(
                              "rounded-full px-2 py-0.5 text-[10px] font-bold ring-1",
                              pedSuperHole
                                ? "bg-[#FDF6E7] text-[#975A16] ring-[#B7791F]"
                                : "bg-[#ECFDF5] text-[#1B4332] ring-[#6EE7B7]"
                            )}
                          >
                            {pedBadge}
                          </span>
                        ) : null}
                        {ped.isSpecial && ped.isVenueOrGoingBoost ? (
                          <span className="rounded-full bg-[#EFF6FF] px-2 py-0.5 text-[10px] font-bold text-[#1E40AF] ring-1 ring-[#93C5FD]">
                            {ped.isFocusVenue && ped.isBadTrack
                              ? "特定場・道悪ダブルブースト"
                              : ped.isFocusVenue
                                ? "特定場（京都・阪神・札幌）ブースト"
                                : "芝・道悪ブースト"}
                          </span>
                        ) : null}
                      </div>
                      <span className="text-[11px] font-semibold tabular-nums text-[#4A5568]">
                        狙い目 {ped.hotCount}件 ／ 注意 {ped.coldCount}件（15軸スコア非合算）
                      </span>
                    </div>
                    {ped.items.length > 0 ? (
                      <ul className="mt-1.5 space-y-0.5 text-[11px]">
                        {ped.items.map((item, idx) => (
                          <li
                            key={`${item.axis}-${idx}`}
                            className={cn(
                              "flex items-center justify-between gap-2 rounded px-1.5 py-0.5",
                              item.kind === "hot" ? "bg-[#ECFDF5] text-[#14532D]" : "bg-[#FEF2F2] text-[#991B1B]"
                            )}
                          >
                            <span>
                              ・{item.points > 0 ? `+${item.points}点` : `${item.points}点`}：{item.label}
                            </span>
                            <span className="shrink-0 font-bold tabular-nums">
                              {item.points > 0 ? `+${item.points}点` : `${item.points}点`}
                            </span>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="mt-1 text-[11px] text-[#4A5568]">
                        該当軸なし（芝限定・最低10走以上の厳選6軸で100%以上・50%以下の該当なし）
                      </p>
                    )}
                  </div>
                )
              })()}
              {(() => {
                const treasure = evaluation.firstTimeTreasure
                const effectiveMark = systemMark !== undefined ? systemMark : mark
                const coldCnt = recoveryHitCount(evaluation)
                const isDangerPop = isDangerPopularHorse(horse.popularity, coldCnt, hasJockeyGateDanger, horse.winOdds, rescueCtx)
                if (!isFirstTimeTreasureHit(treasure, horse, effectiveMark, isDangerPop) || !treasure) return null
                const m15Pure = evaluation.modal15?.pureScore ?? evaluation.scoreBreakdown?.modal15Points ?? 0
                return (
                  <div className="mt-2 rounded-lg border border-[#B7791F] bg-[#FEF2F2] p-2.5 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="rounded-full bg-[#991B1B] px-2 py-0.5 text-[10px] font-bold text-[#FEF3C7] ring-1 ring-[#B7791F]">
                          {FIRST_TIME_TREASURE_BADGE_LABEL}
                        </span>
                        <span className="font-bold text-[#7F1D1D]">
                          厳密お宝穴条件合致（純粋15軸+{m15Pure}点）
                        </span>
                      </div>
                      <span className="text-[11px] font-semibold tabular-nums text-[#991B1B]">
                        {horse.popularity}番人気 ／ 単勝{horse.winOdds.toFixed(1)}倍
                      </span>
                    </div>
                    <p className="mt-1.5 text-[11px] font-bold text-[#7F1D1D]">
                      一致内容：{treasure.detailText}
                    </p>
                  </div>
                )
              })()}
              {(() => {
                const speedTreasure = evaluation.speedIndexTreasure
                const effectiveMark = systemMark !== undefined ? systemMark : mark
                const coldCnt = recoveryHitCount(evaluation)
                const isDangerPop = isDangerPopularHorse(horse.popularity, coldCnt, hasJockeyGateDanger, horse.winOdds, rescueCtx)
                if (!isSpeedIndexTreasureHit(speedTreasure, horse, effectiveMark, isDangerPop) || !speedTreasure) return null
                const m15Pure = evaluation.modal15?.pureScore ?? evaluation.scoreBreakdown?.modal15Points ?? 0
                return (
                  <div className="mt-2 rounded-lg border border-[#B7791F] bg-[#FDF6E7] p-2.5 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="rounded-full bg-[#975A16] px-2 py-0.5 text-[10px] font-bold text-[#FEF3C7] ring-1 ring-[#B7791F]">
                          {SPEED_INDEX_TREASURE_BADGE_LABEL}
                        </span>
                        <span className="font-bold text-[#744210]">
                          第4お宝穴フィルター合致（純粋15軸+{m15Pure}点）
                        </span>
                      </div>
                      <span className="text-[11px] font-semibold tabular-nums text-[#975A16]">
                        {horse.popularity}番人気 ／ 単勝{horse.winOdds.toFixed(1)}倍
                      </span>
                    </div>
                    <p className="mt-1.5 text-[11px] font-bold text-[#744210]">
                      根拠：{speedTreasure.detailText}
                    </p>
                  </div>
                )
              })()}
              {(() => {
                const htp = evaluation.heavyTurfPci
                if (!htp || !htp.isMatch) return null
                const effectiveMark = systemMark !== undefined ? systemMark : mark
                const coldCnt = recoveryHitCount(evaluation)
                const isDangerPop = isDangerPopularHorse(horse.popularity, coldCnt, hasJockeyGateDanger, horse.winOdds, rescueCtx)
                const isSuperHole = isHeavyTurfPciSuperHoleHit(htp, horse, effectiveMark, isDangerPop)
                const m15Pure = evaluation.modal15?.pureScore ?? evaluation.scoreBreakdown?.modal15Points ?? 0
                return (
                  <div
                    className={cn(
                      "mt-2 rounded-lg border p-2.5 text-xs",
                      isSuperHole
                        ? "border-[#B7791F] bg-[#FEF2F2]"
                        : "border-[#6EE7B7] bg-[#ECFDF5]"
                    )}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span
                          className={cn(
                            "rounded-full px-2 py-0.5 text-[10px] font-bold ring-1",
                            isSuperHole
                              ? "bg-[#991B1B] text-[#FEF3C7] ring-[#B7791F]"
                              : "bg-[#1B4332] text-white ring-[#1B4332]"
                          )}
                        >
                          {HEAVY_TURF_PCI_BADGE_LABEL}
                        </span>
                        <span className={cn("font-bold", isSuperHole ? "text-[#7F1D1D]" : "text-[#14532D]")}>
                          {isSuperHole
                            ? `超お宝ゾーン合致（純粋15軸+${m15Pure}点）`
                            : "本州8場・芝道悪 消耗戦耐性フィルター合致"}
                        </span>
                      </div>
                      <span className={cn("text-[11px] font-semibold tabular-nums", isSuperHole ? "text-[#991B1B]" : "text-[#1B4332]")}>
                        馬場：{htp.going} ／ 近{htp.validRuns}走平均PCI {htp.recentPciAvg3 !== null ? htp.recentPciAvg3.toFixed(1) : "-"}
                      </span>
                    </div>
                    {htp.detailText ? (
                      <p className={cn("mt-1.5 text-[11px] font-medium", isSuperHole ? "text-[#7F1D1D]" : "text-[#14532D]")}>
                        根拠：{htp.detailText}
                      </p>
                    ) : null}
                  </div>
                )
              })()}
              {(() => {
                const effectiveMark = systemMark !== undefined ? systemMark : mark
                const coldCnt = recoveryHitCount(evaluation)
                const isDangerPop = isDangerPopularHorse(horse.popularity, coldCnt, hasJockeyGateDanger, horse.winOdds, rescueCtx)
                const pt = null as ReturnType<typeof formatPaceTreasureBadge>
                void formatPaceTreasureBadge
                if (!pt) return null
                const m15Pure = evaluation.modal15?.pureScore ?? evaluation.scoreBreakdown?.modal15Points ?? 0
                return (
                  <div
                    className={cn(
                      "mt-2 rounded-lg border p-2.5 text-xs",
                      pt.isSuperHole
                        ? "border-[#B7791F] bg-[#FEF2F2]"
                        : "border-[#6EE7B7] bg-[#ECFDF5]"
                    )}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span
                          className={cn(
                            "rounded-full px-2 py-0.5 text-[10px] font-bold ring-1",
                            pt.isSuperHole
                              ? "bg-[#991B1B] text-[#FEF3C7] ring-[#B7791F]"
                              : "bg-[#1B4332] text-white ring-[#1B4332]"
                          )}
                        >
                          {pt.label}
                        </span>
                        <span className={cn("font-bold", pt.isSuperHole ? "text-[#7F1D1D]" : "text-[#14532D]")}>
                          {pt.isSuperHole
                            ? `超お宝ゾーン合致（純粋15軸+${m15Pure}点）`
                            : "展開お宝フィルター合致（独立判定）"}
                        </span>
                      </div>
                      <span className={cn("text-[11px] font-semibold tabular-nums", pt.isSuperHole ? "text-[#991B1B]" : "text-[#1B4332]")}>
                        {horse.popularity > 0 ? `${horse.popularity}番人気` : "人気未確定"} ／ {hasValidOdds ? `単勝${horse.winOdds.toFixed(1)}倍` : "オッズ未確定"}
                      </span>
                    </div>
                    <p className={cn("mt-1.5 text-[11px] font-medium", pt.isSuperHole ? "text-[#7F1D1D]" : "text-[#14532D]")}>
                      根拠：{pt.detailText}
                    </p>
                  </div>
                )
              })()}
              {(() => {
                const coldCnt = recoveryHitCount(evaluation)
                const isDangerPop = isDangerPopularHorse(horse.popularity, coldCnt, hasJockeyGateDanger, horse.winOdds, rescueCtx)
                const rb = formatReboundFrontRunnerBadge(evaluation.reboundFrontRunner, horse, isDangerPop)
                if (!rb) return null
                return (
                  <div
                    className={cn(
                      "mt-2 rounded-lg border p-2.5 text-xs",
                      rb.isSuperHole
                        ? "border-[#B7791F] bg-[#FEF2F2]"
                        : "border-[#6EE7B7] bg-[#ECFDF5]"
                    )}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span
                          className={cn(
                            "rounded-full px-2 py-0.5 text-[10px] font-bold ring-1",
                            rb.isSuperHole
                              ? "bg-[#991B1B] text-[#FEF3C7] ring-[#B7791F]"
                              : "bg-[#1B4332] text-white ring-[#1B4332]"
                          )}
                        >
                          {rb.label}
                        </span>
                        <span className={cn("font-bold", rb.isSuperHole ? "text-[#7F1D1D]" : "text-[#14532D]")}>
                          {rb.isSuperHole
                            ? "超お宝ゾーン合致（中穴帯）"
                            : "出遅れ・後方一変巻き返しフィルター合致（参考シグナル）"}
                        </span>
                      </div>
                      <span className={cn("text-[11px] font-semibold tabular-nums", rb.isSuperHole ? "text-[#991B1B]" : "text-[#1B4332]")}>
                        OOS実績：中穴帯 単勝122.2%・複勝90.5%
                      </span>
                    </div>
                    <p className={cn("mt-1.5 text-[11px] font-medium", rb.isSuperHole ? "text-[#7F1D1D]" : "text-[#14532D]")}>
                      根拠：{rb.detailText}
                    </p>
                  </div>
                )
              })()}
              {gradedPaceMatch ? (
                <div
                  className={cn(
                    "mt-2 rounded-lg border p-2.5 text-xs",
                    gradedPaceMatch.isSuperTreasure
                      ? "border-[#B7791F] bg-[#FEF2F2]"
                      : "border-[#B7791F]/60 bg-[#FDF6E7]"
                  )}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        className={cn(
                          "rounded-full px-2 py-0.5 text-[10px] font-bold ring-1",
                          gradedPaceMatch.isSuperTreasure
                            ? "bg-[#991B1B] text-[#FEF3C7] ring-[#B7791F]"
                            : "bg-[#975A16] text-[#FEF3C7] ring-[#B7791F]"
                        )}
                      >
                        {gradedPaceMatch.label}
                      </span>
                      <span className={cn("font-bold", gradedPaceMatch.isSuperTreasure ? "text-[#7F1D1D]" : "text-[#78350F]")}>
                        {gradedPaceMatch.isSuperTreasure
                          ? "重賞展開特注【超】合致（1番人気4.0倍以上 × 15軸+3点以上）"
                          : "重賞専用・重賞展開特注フィルター合致"}
                      </span>
                    </div>
                    <span className={cn("text-[11px] font-semibold tabular-nums", gradedPaceMatch.isSuperTreasure ? "text-[#991B1B]" : "text-[#975A16]")}>
                      1番人気 {gradedPaceMatch.favWinOdds.toFixed(1)}倍 ／ EV {Math.round(gradedPaceMatch.ev)}%
                    </span>
                  </div>
                  <p className={cn("mt-1.5 text-[11px] font-medium", gradedPaceMatch.isSuperTreasure ? "text-[#7F1D1D]" : "text-[#78350F]")}>
                    根拠：{gradedPaceMatch.detailText}
                  </p>
                </div>
              ) : null}
              {dirtOuterMatch ? (
                <div className="mt-2 rounded-lg border border-[#B7791F]/60 bg-[#FDF6E7] p-2.5 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="rounded-full bg-[#975A16] px-2 py-0.5 text-[10px] font-bold text-[#FEF3C7] ring-1 ring-[#B7791F]">
                        {dirtOuterMatch.label}
                      </span>
                      <span className="font-bold text-[#78350F]">
                        ダート戦専用・外枠初ダート特注フィルター合致
                      </span>
                    </div>
                    <span className="text-[11px] font-semibold tabular-nums text-[#975A16]">
                      {horse.gate}枠 ／ EV {Math.round(dirtOuterMatch.ev)}%
                    </span>
                  </div>
                  <p className="mt-1.5 text-[11px] font-medium text-[#78350F]">
                    根拠：{dirtOuterMatch.detailText}
                  </p>
                </div>
              ) : null}
              {(() => {
                const cp = evaluation.cushionPedigree
                const cpBadge = null as ReturnType<typeof formatCushionPedigreeBadge>
                void formatCushionPedigreeBadge
                if (!cp || !cp.eligible || !cpBadge) return null
                if (!cpBadge && cp.items.length === 0) return null
                return (
                  <div
                    className={cn(
                      "mt-2 rounded-lg border p-2.5 text-xs",
                      cp.isCushionMine
                        ? "border-[#FCA5A5] bg-[#FEF2F2]"
                        : cp.isStrongGood
                          ? "border-[#B7791F]/60 bg-[#FDF6E7]"
                          : "border-[#6EE7B7] bg-[#ECFDF5]"
                    )}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-bold text-[#1B4332]">
                          本州8場・絶対クッション値血統診断（独立フィルター）
                        </span>
                        {cpBadge ? (
                          <span
                            className={cn(
                              "rounded-full px-2 py-0.5 text-[10px] font-bold ring-1",
                              cpBadge.tone === "mine"
                                ? "bg-[#991B1B] text-white ring-[#991B1B]"
                                : cpBadge.tone === "strong"
                                  ? "bg-[#975A16] text-[#FEF3C7] ring-[#B7791F]"
                                  : "bg-[#1B4332] text-white ring-[#1B4332]"
                            )}
                          >
                            {cpBadge.label}
                          </span>
                        ) : null}
                      </div>
                      <span className="text-[11px] font-semibold tabular-nums text-[#4A5568]">
                        実測クッション値 {cp.cushionValue !== null ? cp.cushionValue.toFixed(1) : "-"}（{cp.bandLabel}）
                      </span>
                    </div>
                    {cp.detailText ? (
                      <p className={cn("mt-1.5 text-[11px] font-medium", cp.isCushionMine ? "text-[#991B1B]" : "text-[#1B4332]")}>
                        根拠：{cp.detailText}
                      </p>
                    ) : null}
                  </div>
                )
              })()}
              <div className="mt-2 border-t border-[#DCE4DE] pt-1.5 text-xs">
                <div className="flex items-center justify-between gap-2 text-xs font-bold text-[#1B4332]">
                  <span>→ 最終AI予測スコア（0〜100点収束）</span>
                  <span className="tabular-nums">{evaluation.scoreBreakdown.total}点</span>
                </div>
              </div>
            </div>
          ) : null}

          {/* 評価根拠・内訳（重複項目・ローテ点・血統点を除外し、騎手・コース適性・ペース・調教・馬場のみ表示） */}
          {(() => {
            const rawPaceTrainingRows = buildConditionRowsWithTraining(
              parseFactorNoteItems(evaluation.rotation.note),
              aiPrediction,
              horse
            ).filter((row) => !isExcludedFactorNoteRow(row.text))
            let hasPciSection = false
            const paceTrainingRows = rawPaceTrainingRows.flatMap((row) => {
              if (row.text.startsWith("PCI")) {
                hasPciSection = true
                return buildHorsePciDisplayRows(row.text, race, horse, evaluation)
              }
              return [row]
            })
            if (!hasPciSection && (evaluation.pciPace || (typeof horse.prevPci === "number" && Number.isFinite(horse.prevPci)))) {
              paceTrainingRows.push(...buildHorsePciDisplayRows("", race, horse, evaluation))
            }

            const factorCards: Array<{
              key: string
              label: string
              score: number | null
              rows: FactorNoteRow[]
            }> = [
              ...[evaluation.jockey, evaluation.course].map((item) => ({
                key: item.label,
                label: item.label,
                score: item.score,
                rows: parseFactorNoteItems(item.note).filter((row) => !isExcludedFactorNoteRow(row.text)),
              })),
              {
                key: "ペース・調教・馬場",
                label: "ペース・調教・馬場",
                score: null,
                rows: paceTrainingRows,
              },
            ].filter((card) => card.rows.length > 0)

            if (factorCards.length === 0) return null
            return (
              <div>
                <p className="mb-1 text-xs font-bold tracking-wide text-[#1B4332]">AI評価スコアの内訳・評価根拠</p>
                <p className="mb-2 text-[11px] text-[#4A5568]">
                  ※内訳のプラス・マイナス数値は上段の各項目スコア（基礎点）に反映済みです
                </p>
                <div className="grid gap-2 sm:grid-cols-2">
                  {factorCards.map((card) => (
                    <div key={card.key} className="rounded-xl border border-[#E2E8E4] bg-[#F8F9F6] px-3 py-2.5">
                      <div className="flex items-baseline justify-between gap-2 text-xs font-semibold text-[#1A202C]">
                        <span>{card.label}</span>
                        {card.score !== null ? (
                          <span className="tabular-nums text-[#975A16]">{card.score}点</span>
                        ) : null}
                      </div>
                      {card.score !== null ? (
                        <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-[#E6ECE8]">
                          <div
                            className="h-full rounded-full bg-gradient-to-r from-[#1B4332] to-[#B7791F]"
                            style={{ width: `${Math.max(0, Math.min(100, card.score))}%` }}
                          />
                        </div>
                      ) : null}
                      <div className="mt-2">
                        <FactorNoteList rows={card.rows} />
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )
          })()}

          {/* 過去走・タイム指数・ローテ・馬体 */}
          <div>
            <p className="mb-2 text-xs font-bold tracking-wide text-[#1B4332]">過去走・タイム指数・基本データ</p>
            <div className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-3">
              <div className="rounded-lg border border-[#E2E8E4] bg-[#F8F9F6] px-3 py-2">
                <p className="text-[11px] text-[#4A5568]">前走成績・着差</p>
                <p className="mt-0.5 font-medium text-[#1A202C]">
                  {horse.prevFinish === null ? "初出走" : `${horse.prevFinish}着`}
                  {horse.prevMarginLabel ? ` (${horse.prevMarginLabel})` : ""}
                  {isCloseLoss(horse.prevFinish, horse.prevMarginSec) ? " · 巻き返し注目" : ""}
                </p>
              </div>
              <div className="rounded-lg border border-[#E2E8E4] bg-[#F8F9F6] px-3 py-2">
                <p className="text-[11px] text-[#4A5568]">前走スピード指数</p>
                <p className="mt-0.5 font-semibold tabular-nums text-[#1A202C]">{horse.prevSpeedIndex ?? "—"}</p>
              </div>
              <div className="rounded-lg border border-[#E2E8E4] bg-[#F8F9F6] px-3 py-2">
                <p className="text-[11px] text-[#4A5568]">同コース持ちタイム</p>
                <p className="mt-0.5 font-medium tabular-nums text-[#1A202C]">
                  {bestTimeText}
                  {isFastest ? (
                    <Badge className="ml-1.5 h-4 bg-[#f4e4b3] px-1 py-0 text-[9px] text-[#6d5316]">最速</Badge>
                  ) : null}
                </p>
              </div>
              <div className="rounded-lg border border-[#E2E8E4] bg-[#F8F9F6] px-3 py-2">
                <p className="text-[11px] text-[#4A5568]">馬体重（増減）</p>
                <p className="mt-0.5 font-medium tabular-nums text-[#1A202C]">{weightText.replace("馬体重: ", "")}</p>
              </div>
              <div className="rounded-lg border border-[#E2E8E4] bg-[#F8F9F6] px-3 py-2">
                <p className="text-[11px] text-[#4A5568]">ローテ / 距離 / 騎手</p>
                <p className="mt-0.5 font-medium text-[#1A202C]">{horse.interval} · {horse.distanceChange} · {rideDisplayLabel(horse)}</p>
              </div>
              <div className="rounded-lg border border-[#E2E8E4] bg-[#F8F9F6] px-3 py-2">
                <p className="text-[11px] text-[#4A5568]">血統（父） / 調教師</p>
                <p className="mt-0.5 truncate font-medium text-[#1A202C]">{horse.sire} / {horse.trainer}</p>
              </div>
            </div>
          </div>

          {/* 分析タグ・データアラート */}
          <div className="space-y-2">
            <p className="text-xs font-bold tracking-wide text-[#1B4332]">AI分析タグ・注目根拠</p>
            <div className="flex flex-wrap gap-1.5">
              <Badge className={cn("whitespace-normal", BADGE_CLASS[evaluation.badge])}>{evaluation.badge}</Badge>
            </div>
            {gradedPaceMatch ? (
              <p className="rounded-lg border border-[#B7791F]/55 bg-[#FDF6E7] px-2.5 py-1.5 text-xs font-bold text-[#78350F]">
                {gradedPaceMatch.reasonLine}
              </p>
            ) : null}
            {dirtOuterMatch ? (
              <p className="rounded-lg border border-[#B7791F]/55 bg-[#FDF6E7] px-2.5 py-1.5 text-xs font-bold text-[#78350F]">
                {dirtOuterMatch.reasonLine}
              </p>
            ) : null}
            {alerts.length > 0 ? (
              <div className="flex flex-col gap-1.5 pt-1">
                {alerts.map((badge, idx) => (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => {
                      onClose()
                      if (badge.target === "jockey" && horse.jockey) {
                        onOpenJockey?.(horse.jockey)
                      } else if (badge.target === "course") {
                        onOpenCourse?.({ venue: race.venue, surface: race.surface, distance: race.distance })
                      }
                    }}
                    className={cn(
                      "flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2 text-left text-xs ring-1 transition-colors",
                      badge.type === "buy"
                        ? "bg-[#ECFDF5] text-[#14532D] ring-[#86EFAC] hover:bg-[#DCFCE7]"
                        : "bg-[#FFFBEB] text-[#92400E] ring-[#FCD34D] hover:bg-[#FEF3C7]"
                    )}
                  >
                    <span className="min-w-0">
                      <strong className="block">{badge.text}</strong>
                      <span className="text-xs opacity-85">{badge.detail}</span>
                    </span>
                    <span className="shrink-0 text-[11px] font-semibold underline underline-offset-2">
                      {badge.target === "jockey" ? "騎手分析 →" : "コース分析 →"}
                    </span>
                  </button>
                ))}
              </div>
            ) : null}
          </div>
        </div>
    </ModalFrame>
    {stackedJockey ? (
      <ModalFrame
        labelledBy="horse-jockey-modal-title"
        onClose={closeStackedJockey}
        zClassName="z-[60]"
        panelClassName="md:w-[95vw] md:max-w-6xl border border-[#E2E8E4] bg-[#F8F9F6] text-[#1A202C] shadow-2xl"
      >
        <div className={cn(modalHeaderClass, "flex items-start justify-between gap-3 border-b border-[#E2E8E4] bg-white px-4 py-3 sm:px-5")}>
          <div className="min-w-0">
            <p className="text-[11px] font-bold tracking-wide text-[#B7791F]">騎手別データ</p>
            <h3 id="horse-jockey-modal-title" className="truncate font-heading text-lg font-bold text-[#1B4332]">
              {stackedJockey}
            </h3>
          </div>
          <button
            type="button"
            onClick={closeStackedJockey}
            aria-label="騎手データを閉じる"
            className="shrink-0 cursor-pointer rounded-lg border border-[#DCE4DE] bg-[#F4F6F3] px-3 py-1.5 text-xs font-bold text-[#1B4332] hover:bg-[#E7EFEA]"
          >
            × 閉じる
          </button>
        </div>
        <div className={cn(modalBodyClass, "p-3 pb-[max(1rem,env(safe-area-inset-bottom))] sm:p-5 [&_.top-11]:static")}>
          <JockeyLab
            name={stackedJockey}
            courseKey={jockeyCourse}
            onName={(next) => {
              setJockeyCourse("")
              setStackedJockey(next)
            }}
            onCourse={setJockeyCourse}
          />
        </div>
      </ModalFrame>
    ) : null}
    </>
  )
}
