"use client"

import { useEffect, useState } from "react"
import { modalBodyClass, modalHeaderClass, ModalFrame } from "@/components/modal-frame"
import {
  applyLatestMarginHint,
  formatCareerClock,
  formatCareerCount,
  formatCareerDate,
  formatCareerDistance,
  formatCareerGateCompact,
  formatCareerGoing,
  formatCareerImpost,
  formatCareerLast3f,
  formatCareerRaceMargin,
  formatCareerText,
  formatCareerWeight,
  formatCareerWinnerLine,
  type CareerMarginHint,
  type CareerStart,
} from "@/lib/career-table"
import { cachedJson, peekCachedJson } from "@/lib/client-cache"
import { cn } from "@/lib/utils"

type LoadPhase = "loading" | "ready" | "error"

const legendLine = "truncate text-[10px] font-medium leading-[1.15] text-[#4A5568]"
const legendLineWide = "whitespace-nowrap text-[9px] font-medium leading-[1.1] text-[#4A5568]"
const dataLine = "text-[11px] leading-[1.2] text-[#1A202C]"
const dataLineWrap = "whitespace-nowrap text-[10px] leading-[1.2] text-[#1A202C]"
const sep = <span className="text-[#9CA3AF]"> ／ </span>

function finishClass(finish: number) {
  if (finish === 1) return "bg-[#F3E2A8] text-[#1C1408]"
  if (finish === 2) return "bg-[#D8DCE2] text-[#1C1408]"
  if (finish === 3) return "bg-[#D6A574] text-[#1C1408]"
  return "bg-[#F4F6F3] text-[#1A202C]"
}

function speedIndexClass(value: number | null) {
  if (value === null) return "bg-[#E8EDE6] text-[#4A5568]"
  if (value >= 110) return "bg-[#1B4332] text-[#F3E2A8]"
  if (value >= 100) return "bg-[#2D6A4F] text-white"
  if (value >= 90) return "bg-[#95D5B2] text-[#1B4332]"
  return "bg-[#D8E2DC] text-[#1A202C]"
}

function gradeBadgeClass(grade: string) {
  if (grade === "G1" || grade === "Jpn1") return "bg-[#1D4ED8] text-white"
  if (grade === "G2" || grade === "Jpn2") return "bg-[#DC2626] text-white"
  if (grade === "G3" || grade === "Jpn3") return "bg-[#15803D] text-white"
  if (grade === "L") return "bg-[#975A16] text-white"
  if (grade === "OP") return "bg-[#E8EDE6] text-[#1B4332] ring-1 ring-[#1B4332]/30"
  return "bg-[#F1F5F9] text-[#334155] ring-1 ring-[#CBD5E1]"
}

function CareerTableHeader() {
  return (
    <thead>
      <tr className="border-b border-[#1B4332]/35 bg-[#E8EDE6]">
        <th className="w-[50%] border-r border-[#1B4332]/20 px-1 py-0.5 align-top font-normal">
          <div className="space-y-px text-left">
            <p className={legendLine}>年月日 ／ 場名</p>
            <p className={legendLine}>レース名・クラス</p>
            <p className={legendLine}>距離 ／ 馬場状態 ／ 頭数</p>
            <p className={legendLine}>1着馬（2着馬）</p>
          </div>
        </th>
        <th className="w-[50%] px-1 py-0.5 align-top font-normal">
          <div className="space-y-px text-left">
            <p className={legendLine}>着順 ／ 人気 ／ 着差</p>
            <p className={legendLine}>タイム ／ 上がり3F</p>
            <p className={legendLine}>馬体重（増減）</p>
            <p className={legendLineWide}>枠・馬番 ／ 騎手 ／ 斤量 ／ 翠蹄スピード指数</p>
          </div>
        </th>
      </tr>
    </thead>
  )
}

function StartRow({ start, index }: { start: CareerStart; index: number }) {
  const placed = start.finish >= 1 && start.finish <= 3
  const stripe = index % 2 === 1
  const margin = formatCareerRaceMargin(start)
  const speed =
    start.speedIndex !== null ? (
      <span
        className={cn(
          "inline-flex shrink-0 items-center justify-center rounded px-0.5 py-px text-[10px] font-bold tabular-nums",
          speedIndexClass(start.speedIndex),
        )}
      >
        {String(start.speedIndex)}
      </span>
    ) : (
      <span className="text-[10px] font-bold text-[#4A5568]">－</span>
    )

  return (
    <tr className={cn("border-b border-[#C5D4CB] last:border-b-0", stripe ? "bg-[#F4F7F4]" : "bg-white")}>
      <td className="border-r border-[#D5DDD8] px-1 py-0.5 align-top">
        <div className="space-y-px">
          <p className={cn(dataLine, "flex min-w-0 items-center gap-1 text-[#4A5568]")}>
            <span className="truncate">
              {formatCareerDate(start.date)}
              {sep}
              {formatCareerText(start.venue)}
            </span>
            {start.isLocal ? (
              <span className="inline-flex shrink-0 items-center rounded bg-[#FDF6E7] px-1 py-px text-[9px] leading-none font-bold text-[#975A16] ring-1 ring-[#B7791F]/45">
                地方
              </span>
            ) : null}
          </p>
          <p className={cn(dataLine, "flex min-w-0 items-center gap-1 text-[12px] font-bold")}>
            <span className="min-w-0 truncate">{formatCareerText(start.raceName)}</span>
            {start.raceGrade ? (
              <span
                className={cn(
                  "inline-flex shrink-0 items-center rounded px-1 py-px text-[9px] leading-none font-bold",
                  gradeBadgeClass(start.raceGrade),
                )}
              >
                {start.raceGrade}
              </span>
            ) : null}
          </p>
          <p className={dataLineWrap}>
            {formatCareerDistance(start)}
            {sep}
            {formatCareerGoing(start)}
            {sep}
            {formatCareerCount(start.fieldSize, "頭")}
          </p>
          <p className={cn(dataLine, "truncate")}>{formatCareerWinnerLine(start)}</p>
        </div>
      </td>
      <td className="px-1 py-0.5 align-top">
        <div className="space-y-px">
          <p className="flex min-w-0 items-center gap-0.5 whitespace-nowrap text-[11px] leading-[1.2]">
            <span
              className={cn(
                "inline-flex shrink-0 items-center justify-center rounded px-1 py-px text-[11px] font-bold tabular-nums",
                finishClass(start.finish),
                placed && "ring-1 ring-[#1B4332]/25",
              )}
            >
              {start.finish}着
            </span>
            {sep}
            <span className="shrink-0 text-[#1A202C]">{formatCareerCount(start.popularity, "番人気")}</span>
            {sep}
            <span className="min-w-0 truncate font-medium text-[#1A202C]">{margin}</span>
          </p>
          <p className={cn(dataLine, "truncate tabular-nums")}>
            {formatCareerClock(start.timeSec)}
            {sep}
            {formatCareerLast3f(start.last3f)}
          </p>
          <p className={cn(dataLine, "truncate")}>{formatCareerWeight(start)}</p>
          <p className="flex min-w-0 flex-wrap items-center gap-x-0.5 gap-y-px whitespace-nowrap text-[10px] leading-[1.2] text-[#1A202C]">
            <span>{formatCareerGateCompact(start)}</span>
            {sep}
            <span className="max-w-[4.5rem] truncate">{formatCareerText(start.jockey)}</span>
            {sep}
            <span>{formatCareerImpost(start.impost)}</span>
            {sep}
            {speed}
          </p>
        </div>
      </td>
    </tr>
  )
}

export function CareerTableModal({
  horseName,
  sex,
  age,
  through,
  marginHint,
  onClose,
}: {
  horseName: string
  sex: string
  age: number
  through: string
  marginHint: CareerMarginHint | null
  onClose: () => void
}) {
  const [phase, setPhase] = useState<LoadPhase>("loading")
  const [starts, setStarts] = useState<CareerStart[]>([])
  const [message, setMessage] = useState("")
  const hintFinish = marginHint?.finish ?? 0
  const hintMargin = marginHint?.margin ?? ""
  const hintVenue = marginHint?.venue ?? ""
  const hintDistance = marginHint?.distance ?? 0

  useEffect(() => {
    let cancelled = false
    const hint: CareerMarginHint | null = hintMargin
      ? { finish: hintFinish, margin: hintMargin, venue: hintVenue, distance: hintDistance }
      : null
    async function load() {
      const params = new URLSearchParams({ name: horseName })
      if (through) params.set("through", through)
      const url = `/api/career-table?${params.toString()}`
      const peeked = peekCachedJson<{ starts?: CareerStart[]; fallback?: boolean }>(url)
      if (peeked && Array.isArray(peeked.starts) && peeked.starts.length > 0) {
        setStarts(applyLatestMarginHint(peeked.starts, hint))
        setPhase("ready")
        setMessage("")
        if (!peeked.fallback) return
      } else {
        setPhase("loading")
        setMessage("")
      }
      try {
        const body = await cachedJson<{ starts?: CareerStart[]; error?: string; fallback?: boolean }>(
          url,
          "high",
          undefined,
          undefined,
          (data) => Boolean(!data.fallback && Array.isArray(data.starts) && data.starts.length > 0)
        )
        if (cancelled) return
        if (body.error) {
          setPhase("error")
          setMessage(
            /522|520|524|502|503|504|error code/i.test(body.error)
              ? "現在データベースが混み合っています。少し時間をおいて再度お試しください。"
              : body.error
          )
          setStarts([])
          return
        }
        const rows = Array.isArray(body.starts) ? body.starts : []
        setStarts(applyLatestMarginHint(rows, hint))
        setPhase("ready")
      } catch (error) {
        if (cancelled) return
        const raw = error instanceof Error ? error.message : ""
        setPhase("error")
        setMessage(
          !raw || /522|520|524|502|503|504|error code/i.test(raw)
            ? "現在データベースが混み合っています。少し時間をおいて再度お試しください。"
            : raw
        )
        setStarts([])
      }
    }
    void load()
    return () => {
      cancelled = true
    }
  }, [horseName, through, hintFinish, hintMargin, hintVenue, hintDistance])

  const profile = [sex, age > 0 ? `${age}歳` : ""].filter(Boolean).join("")

  return (
    <ModalFrame
      labelledBy="career-table-title"
      onClose={onClose}
      zClassName="z-[70]"
      panelClassName="border border-[#1B4332] bg-[#F8F9F6] text-[#1A202C] shadow-2xl md:max-w-lg"
    >
      <div className={cn(modalHeaderClass, "flex items-start justify-between gap-3 border-b border-[#1B4332] bg-[#1B4332] px-4 py-3 text-white")}>
        <div className="min-w-0">
          <p className="text-[11px] font-bold tracking-wide text-[#F3E2A8]">成績表</p>
          <h3 id="career-table-title" className="truncate font-heading text-lg font-bold">
            {horseName}
            {profile ? <span className="ml-2 text-sm font-medium text-[#E7EFEA]">{profile}</span> : null}
          </h3>
          <p className="text-[11px] text-[#E7EFEA]">
            {phase === "ready" ? `過去の確定成績 ${starts.length}走（新しい順）` : "過去の確定成績"}
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="成績表を閉じる"
          className="shrink-0 cursor-pointer rounded-lg border border-white/30 bg-white/10 px-3 py-1.5 text-xs font-bold text-white hover:bg-white/20"
        >
          × 閉じる
        </button>
      </div>
      <div className={cn(modalBodyClass, "p-2 pb-[max(0.5rem,env(safe-area-inset-bottom))]")}>
        {phase === "loading" ? <p className="px-1 py-6 text-center text-sm text-[#4A5568]">成績表を読み込んでいます</p> : null}
        {phase === "error" ? <p className="px-1 py-6 text-center text-sm text-[#991B1B]">{message || "成績表を取得できませんでした"}</p> : null}
        {phase === "ready" && starts.length === 0 ? <p className="px-1 py-6 text-center text-sm text-[#4A5568]">過去走データなし</p> : null}
        {phase === "ready" && starts.length > 0 ? (
          <div className="overflow-x-auto rounded border border-[#1B4332] bg-white">
            <table className="w-full min-w-[340px] border-collapse table-fixed">
              <colgroup>
                <col className="w-1/2" />
                <col className="w-1/2" />
              </colgroup>
              <CareerTableHeader />
              <tbody>
                {starts.map((start, index) => (
                  <StartRow key={`${start.date}|${start.venue}|${start.raceName}|${start.finish}|${index}`} start={start} index={index} />
                ))}
              </tbody>
            </table>
          </div>
        ) : null}
      </div>
    </ModalFrame>
  )
}