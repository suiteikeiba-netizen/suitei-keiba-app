"use client"

import { useEffect, useMemo, useState } from "react"
import {
  BATTLE_CARD_HEIGHT,
  BATTLE_CARD_WIDTH,
  battleResultFromPlan,
  renderBattleEntryCardDataUrl,
  renderBattleResultCardDataUrl,
  type BattleEntryCardInput,
} from "@/lib/battle-sns-image"
import type { ChaosDiagnosis } from "@/lib/chaos"
import { resolveStatPlanSelection, type StatBoard } from "@/lib/stat-plan"
import type { UpcomingRace } from "@/lib/upcoming"
import { modalBodyClass, modalHeaderClass, ModalFrame } from "@/components/modal-frame"
import { cn } from "@/lib/utils"

type SnsMode = "instagram" | "x"

export type BattleSnsSource = {
  race: UpcomingRace
  diagnosis: ChaosDiagnosis
  statBoard: StatBoard | null
}

type Slide = {
  id: string
  title: string
  filename: string
  dataUrl: string
}

function dataUrlToFile(dataUrl: string, filename: string): File | null {
  try {
    const [head, body] = dataUrl.split(",")
    if (!head || !body) return null
    const mimeMatch = /data:([^;]+);/.exec(head)
    const mime = mimeMatch?.[1] ?? "image/png"
    const binary = atob(body)
    const bytes = new Uint8Array(binary.length)
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i)
    return new File([bytes], filename, { type: mime })
  } catch {
    return null
  }
}

function triggerDownload(dataUrl: string, filename: string) {
  const link = document.createElement("a")
  link.href = dataUrl
  link.download = filename
  document.body.appendChild(link)
  link.click()
  document.body.removeChild(link)
}

function isTouchIosDevice() {
  if (typeof navigator === "undefined") return false
  return /iPhone|iPad|iPod/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)
}

async function saveSlide(slide: Slide) {
  if (!slide.dataUrl) return
  if (isTouchIosDevice() && typeof navigator.share === "function") {
    const file = dataUrlToFile(slide.dataUrl, slide.filename)
    if (file && typeof navigator.canShare === "function" && navigator.canShare({ files: [file] })) {
      try {
        await navigator.share({ files: [file], title: slide.title })
        return
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") return
      }
    }
  }
  triggerDownload(slide.dataUrl, slide.filename)
}

export function BattleSnsModal({
  source,
  scope,
  initialMode = "x",
  onClose,
}: {
  source: BattleSnsSource
  scope: "entry" | "result"
  initialMode?: SnsMode
  onClose: () => void
}) {
  const mode = initialMode
  const isInstagram = mode === "instagram"
  const selection = useMemo(
    () => (source.statBoard ? resolveStatPlanSelection(source.statBoard) : null),
    [source.statBoard]
  )
  const plan = selection?.plan
  const [slide, setSlide] = useState<Slide | null>(null)
  const [downloading, setDownloading] = useState(false)

  useEffect(() => {
    if (!plan?.active) {
      setSlide(null)
      return
    }
    const unitYen = 100
    const slug = source.race.meetingDate || "battle"
    const raf = window.requestAnimationFrame(() => {
      if (scope === "entry") {
        const input: BattleEntryCardInput = {
          race: source.race,
          chaosLevel: source.diagnosis.level,
          tickets: plan.tickets,
          unitYen,
          pointCount: plan.pointCount,
          totalYen: plan.pointCount * unitYen,
        }
        const dataUrl = renderBattleEntryCardDataUrl(input)
        setSlide({
          id: "battle-entry",
          title: `${source.race.raceName} 勝負レース確定カード`,
          filename: `battle-entry-${slug}-${source.race.raceNo}r.png`,
          dataUrl,
        })
        return
      }
      const { stake, payout } = battleResultFromPlan(plan, source.race.payouts, unitYen)
      const dataUrl = renderBattleResultCardDataUrl({
        race: source.race,
        chaosLevel: source.diagnosis.level,
        stake,
        payout,
      })
      setSlide({
        id: "battle-result",
        title: `${source.race.raceName} 勝負レース結果カード`,
        filename: `battle-result-${slug}-${source.race.raceNo}r.png`,
        dataUrl,
      })
    })
    return () => window.cancelAnimationFrame(raf)
  }, [plan, scope, source.diagnosis.level, source.race])

  async function handleSave() {
    if (!slide || downloading) return
    setDownloading(true)
    try {
      await saveSlide(slide)
    } finally {
      setDownloading(false)
    }
  }

  const headerLabel = scope === "entry" ? "勝負レース確定カード" : "勝負レース結果カード"
  const sizeLabel = `X縦長（${BATTLE_CARD_WIDTH}×${BATTLE_CARD_HEIGHT}）`

  return (
    <ModalFrame
      labelledBy="battle-sns-modal-title"
      onClose={onClose}
      panelClassName="max-w-3xl border border-[#B7791F]/40 bg-[#FAF9F5] text-[#1A202C] shadow-2xl"
    >
      <div
        className={cn(
          modalHeaderClass,
          "border-b px-4 py-3.5 text-white sm:px-6",
          isInstagram
            ? "border-[#E1306C]/35 bg-gradient-to-r from-[#833AB4] via-[#E1306C] to-[#F77737]"
            : "border-white/15 bg-[#0F1419]"
        )}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-[10px] font-bold tracking-wide text-white/85">{sizeLabel}</p>
            <h2 id="battle-sns-modal-title" className="mt-1 font-heading text-lg font-bold text-white sm:text-xl">
              {headerLabel}
            </h2>
            <p className="mt-1 text-xs text-white/80">
              {source.race.venue}
              {source.race.raceNo}R {source.race.raceName}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="閉じる"
            className="min-h-9 shrink-0 cursor-pointer rounded-md border border-white/35 bg-black/20 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-black/35"
          >
            × 閉じる
          </button>
        </div>
      </div>

      <div className={cn(modalBodyClass, "space-y-4 px-4 py-4 sm:px-6")}>
        {!plan?.active ? (
          <p className="text-sm text-[#4A5568]">買い目がない、または見送りレースのため画像を生成できません。</p>
        ) : !slide ? (
          <p className="text-sm text-[#4A5568]">画像をレンダリングしています...</p>
        ) : (
          <>
            <div className="overflow-hidden rounded-xl border border-[#1B4332]/25 bg-[#102820] p-2">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={slide.dataUrl}
                alt={slide.title}
                className="mx-auto max-h-[min(70vh,720px)] w-auto cursor-zoom-in"
                onClick={handleSave}
              />
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <button
                type="button"
                onClick={handleSave}
                disabled={downloading}
                className="inline-flex h-11 cursor-pointer items-center justify-center rounded-lg bg-[#1B4332] px-4 text-sm font-bold text-white hover:bg-[#14382f] disabled:opacity-60"
              >
                {downloading ? "保存処理中..." : "この画像を保存"}
              </button>
              <button
                type="button"
                onClick={onClose}
                className="inline-flex h-11 cursor-pointer items-center justify-center rounded-lg border border-[#CBD5CE] bg-white px-4 text-sm font-bold text-[#1A202C] hover:bg-[#F8FAF9]"
              >
                閉じる
              </button>
            </div>
            <p className="text-[11px] leading-relaxed text-[#4A5568]">
              画像の「保存」ボタンに加え、プレビューを長押しして「写真に保存」も利用できます（iPhone Safari推奨）。
            </p>
          </>
        )}
      </div>
    </ModalFrame>
  )
}