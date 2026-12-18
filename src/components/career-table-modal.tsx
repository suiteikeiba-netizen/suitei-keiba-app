"use client"

import { useEffect, useState } from "react"
import { modalBodyClass, modalHeaderClass, ModalFrame } from "@/components/modal-frame"
import {
  applyLatestMarginHint,
  formatCareerClock,
  formatCareerCount,
  formatCareerCourse,
  formatCareerDate,
  formatCareerGate,
  formatCareerImpost,
  formatCareerLast3f,
  formatCareerText,
  formatCareerWeight,
  type CareerMarginHint,
  type CareerStart,
} from "@/lib/career-table"
import { cn } from "@/lib/utils"

type LoadPhase = "loading" | "ready" | "error"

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

function CareerTableHeader() {
  return (
    <header className="grid grid-cols-2 border-b border-[#1B4332]/40 bg-[#E8EDE6] text-[11px] font-bold leading-none text-[#1B4332]">
      <div className="border-r border-[#1B4332]/20 px-1.5 py-1 text-center">レース情報</div>
      <div className="px-1.5 py-1 text-center">成績・データ</div>
    </header>
  )
}

function StartBlock({ start, index }: { start: CareerStart; index: number }) {
  const placed = start.finish >= 1 && start.finish <= 3
  const stripe = index % 2 === 1
  return (
    <article
      className={cn(
        "grid grid-cols-2 border-b border-[#C5D4CB] last:border-b-0",
        stripe ? "bg-[#F4F7F4]" : "bg-white",
      )}
    >
      <div className="min-w-0 space-y-px border-r border-[#D5DDD8] px-1.5 py-1">
        <p className="truncate text-[11px] leading-[1.25] text-[#4A5568]">
          {formatCareerDate(start.date)}
          <span className="text-[#9CA3AF]"> ／ </span>
          {formatCareerText(start.venue)}
        </p>
        <p className="truncate text-[12px] font-bold leading-[1.25] text-[#1A202C]">{formatCareerText(start.raceName)}</p>
        <p className="truncate text-[11px] leading-[1.25] text-[#1A202C]">
          {formatCareerCourse(start)}
          <span className="text-[#9CA3AF]"> ／ </span>
          {formatCareerCount(start.fieldSize, "頭")}
        </p>
        <p className="truncate text-[11px] leading-[1.25] text-[#1A202C]">
          <span className="text-[10px] font-medium text-[#4A5568]">{start.opponentKind}</span>
          <span className="text-[#9CA3AF]"> </span>
          {formatCareerText(start.opponent)}
        </p>
      </div>
      <div className="min-w-0 space-y-px px-1.5 py-1">
        <p className="flex min-w-0 items-center gap-1 text-[11px] leading-[1.25]">
          <span
            className={cn(
              "inline-flex shrink-0 items-center justify-center rounded px-1 py-px text-[12px] font-bold tabular-nums",
              finishClass(start.finish),
              placed && "ring-1 ring-[#1B4332]/25",
            )}
          >
            {start.finish}着
          </span>
          <span className="truncate text-[#4A5568]">{formatCareerCount(start.popularity, "番人気")}</span>
        </p>
        <p className="truncate text-[11px] leading-[1.25] tabular-nums text-[#1A202C]">
          {formatCareerClock(start.timeSec)}
          <span className="text-[#9CA3AF]"> ／ </span>
          {formatCareerText(start.marginLabel)}
          <span className="text-[#9CA3AF]"> ／ </span>
          {formatCareerLast3f(start.last3f)}
        </p>
        <p className="truncate text-[11px] leading-[1.25] text-[#1A202C]">
          {formatCareerWeight(start)}
          <span className="text-[#9CA3AF]"> ／ </span>
          {formatCareerText(start.passing)}
        </p>
        <p className="truncate text-[11px] leading-[1.25] text-[#1A202C]">
          {formatCareerGate(start)}
          <span className="text-[#9CA3AF]"> ／ </span>
          {formatCareerText(start.jockey)}
          <span className="text-[#9CA3AF]"> ／ </span>
          {formatCareerImpost(start.impost)}
        </p>
        <p className="flex min-w-0 items-center gap-1 leading-[1.25]">
          <span className="shrink-0 text-[10px] font-medium text-[#4A5568]">翠蹄スピード指数</span>
          <span
            className={cn(
              "inline-flex shrink-0 items-center justify-center rounded px-1 py-px text-[11px] font-bold tabular-nums",
              speedIndexClass(start.speedIndex),
            )}
          >
            {start.speedIndex !== null ? String(start.speedIndex) : "－"}
          </span>
        </p>
      </div>
    </article>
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
    const controller = new AbortController()
    let cancelled = false
    const hint: CareerMarginHint | null = hintMargin
      ? { finish: hintFinish, margin: hintMargin, venue: hintVenue, distance: hintDistance }
      : null
    async function load() {
      setPhase("loading")
      setMessage("")
      try {
        const params = new URLSearchParams({ name: horseName })
        if (through) params.set("through", through)
        const response = await fetch(`/api/career-table?${params.toString()}`, { signal: controller.signal })
        const body = (await response.json()) as { starts?: CareerStart[]; error?: string }
        if (cancelled) return
        if (!response.ok) {
          setPhase("error")
          setMessage(body.error || "成績表を取得できませんでした")
          setStarts([])
          return
        }
        const rows = Array.isArray(body.starts) ? body.starts : []
        setStarts(applyLatestMarginHint(rows, hint))
        setPhase("ready")
      } catch (error) {
        if (cancelled || (error instanceof DOMException && error.name === "AbortError")) return
        setPhase("error")
        setMessage("成績表を取得できませんでした")
        setStarts([])
      }
    }
    void load()
    return () => {
      cancelled = true
      controller.abort()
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
          <div className="overflow-hidden rounded border border-[#1B4332] bg-white">
            <CareerTableHeader />
            {starts.map((start, index) => (
              <StartBlock key={`${start.date}|${start.venue}|${start.raceName}|${start.finish}|${index}`} start={start} index={index} />
            ))}
          </div>
        ) : null}
      </div>
    </ModalFrame>
  )
}