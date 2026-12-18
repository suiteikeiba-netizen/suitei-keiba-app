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

function Cell({ label, value, emphasize }: { label: string; value: string; emphasize?: boolean }) {
  return (
    <tr className="border-b border-[#D5DDD8] last:border-b-0">
      <th className="w-[8.75rem] border-r border-[#D5DDD8] bg-[#F4F6F3] px-2 py-1.5 text-left text-[11px] font-medium text-[#4A5568]">
        {label}
      </th>
      <td className={cn("px-2 py-1.5 text-[13px] text-[#1A202C]", emphasize && "font-bold")}>{value}</td>
    </tr>
  )
}

function StartTable({ start }: { start: CareerStart }) {
  const placed = start.finish >= 1 && start.finish <= 3
  return (
    <article className="overflow-hidden rounded-md border border-[#1B4332] bg-white">
      <table className="w-full border-collapse">
        <tbody>
          <Cell label="開催日" value={formatCareerDate(start.date)} />
          <Cell label="競馬場" value={formatCareerText(start.venue)} />
          <Cell label="レース名" value={formatCareerText(start.raceName)} emphasize />
          <Cell label="頭数" value={formatCareerCount(start.fieldSize, "頭")} />
          <Cell label="枠番／馬番" value={formatCareerGate(start)} />
          <Cell label="コース／馬場" value={formatCareerCourse(start)} />
          <tr className="border-b border-[#D5DDD8]">
            <th className="w-[8.75rem] border-r border-[#D5DDD8] bg-[#F4F6F3] px-2 py-1.5 text-left text-[11px] font-medium text-[#4A5568]">
              着順
            </th>
            <td className="px-2 py-1.5">
              <span className={cn("inline-flex min-w-8 items-center justify-center rounded px-1.5 py-0.5 text-[13px] font-bold tabular-nums", finishClass(start.finish), placed && "ring-1 ring-[#1B4332]/30")}>
                {start.finish}着
              </span>
            </td>
          </tr>
          <Cell label="人気" value={formatCareerCount(start.popularity, "番人気")} />
          <Cell label="タイム" value={formatCareerClock(start.timeSec)} />
          <Cell label="着差" value={formatCareerText(start.marginLabel)} />
          <Cell label="騎手" value={formatCareerText(start.jockey)} />
          <Cell label="斤量" value={formatCareerImpost(start.impost)} />
          <Cell label="馬体重" value={formatCareerWeight(start)} />
          <Cell label="通過順" value={formatCareerText(start.passing)} />
          <Cell label="上がり3F" value={formatCareerLast3f(start.last3f)} />
          <Cell label={start.opponentKind} value={formatCareerText(start.opponent)} />
          <Cell label="翠蹄スピード指数" value={start.speedIndex !== null ? String(start.speedIndex) : "－"} emphasize />
        </tbody>
      </table>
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
      <div className={cn(modalBodyClass, "space-y-3 p-3 pb-[max(1rem,env(safe-area-inset-bottom))]")}>
        {phase === "loading" ? <p className="px-1 py-6 text-center text-sm text-[#4A5568]">成績表を読み込んでいます</p> : null}
        {phase === "error" ? <p className="px-1 py-6 text-center text-sm text-[#991B1B]">{message || "成績表を取得できませんでした"}</p> : null}
        {phase === "ready" && starts.length === 0 ? <p className="px-1 py-6 text-center text-sm text-[#4A5568]">過去走データなし</p> : null}
        {phase === "ready"
          ? starts.map((start, index) => (
              <StartTable key={`${start.date}|${start.venue}|${start.raceName}|${start.finish}|${index}`} start={start} />
            ))
          : null}
      </div>
    </ModalFrame>
  )
}
