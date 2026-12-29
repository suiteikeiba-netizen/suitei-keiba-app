"use client"

import { useEffect, useMemo, useState } from "react"
import { modalBodyClass, modalHeaderClass, ModalFrame } from "@/components/modal-frame"
import { expectancyCaption, topExpectancy, type ExpectancyPick } from "@/lib/expectancy"
import { drawExpectancyCard } from "@/lib/expectancy-image"
import {
  buildExpectancyResultCaption,
  expectancyResultStats,
  fitXNoUrl,
  type ExpectancyResultStats,
  type ResultCaption,
} from "@/lib/result-caption"
import { siteUrl } from "@/lib/share"
import { buildXIntentUrl } from "@/lib/sns-post-data"
import {
  chunichiLockedCaption,
  downloadChunichiResultInstagram,
  downloadChunichiResultX,
  renderChunichiResultXDataUrl,
  renderExpectancyResultCardDataUrl,
} from "@/lib/sns-result-image"
import type { CardRank } from "@/lib/card"
import type { SpotlightDayResult } from "@/lib/meeting-data"
import type { RaceEntry } from "@/lib/types"
import { meetingDays, type UpcomingRace } from "@/lib/upcoming"
import { inDataWindow, todayInTokyo } from "@/lib/window"
import { cn } from "@/lib/utils"

type SnsMode = "instagram" | "x"
type ExpectancySnsPhase = "forecast" | "update" | "result"

type ExpectancySnsSlide = {
  id: string
  index: number
  title: string
  subtitle: string
  filename: string
  width: number
  height: number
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
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i)
    }
    return new File([bytes], filename, { type: mime })
  } catch {
    return null
  }
}

function triggerAnchorDownload(dataUrl: string, filename: string) {
  const link = document.createElement("a")
  link.href = dataUrl
  link.download = filename
  document.body.appendChild(link)
  link.click()
  document.body.removeChild(link)
}

function isTouchIosDevice() {
  if (typeof navigator === "undefined") return false
  return (
    /iPhone|iPad|iPod/i.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)
  )
}

async function saveSingleSlide(slide: ExpectancySnsSlide) {
  if (!slide.dataUrl) return
  if (isTouchIosDevice() && typeof navigator !== "undefined" && typeof navigator.share === "function") {
    const file = dataUrlToFile(slide.dataUrl, slide.filename)
    if (file && typeof navigator.canShare === "function" && navigator.canShare({ files: [file] })) {
      try {
        await navigator.share({
          files: [file],
          title: slide.title,
        })
        return
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") return
      }
    }
  }
  triggerAnchorDownload(slide.dataUrl, slide.filename)
}

function formatPickSeat(pick: ExpectancyPick) {
  const num = pick.number >= 1 && pick.number <= 18 ? `${pick.number}番` : "未定"
  return `${pick.venue}${pick.raceNo}R ${num} ${pick.name}`
}

function buildForecastXText(dateLabel: string, picks: ExpectancyPick[], phase: "forecast" | "update" = "forecast") {
  const topLines = picks.slice(0, 3).map((pick) => `${pick.place}. ${formatPickSeat(pick)}`)
  const heading =
    phase === "update"
      ? `【${dateLabel}・直前更新版】オッズ確定・注目馬10選`
      : `【${dateLabel}】本日の高期待値・注目馬10選`
  const lead =
    phase === "update"
      ? "最新オッズ反映後の回収率100%超え伏兵・穴馬特注を更新"
      : "回収率100%超え条件合致の伏兵・穴馬をAIデータで厳選"
  const body = [
    lead,
    ...topLines,
    picks.length > 3 ? `ほか全${picks.length}頭は画像一覧にて公開中` : "",
  ]
    .filter(Boolean)
    .join("\n")
  return fitXNoUrl(heading, body, expectancyCaption(dateLabel, picks))
}

function buildForecastIgCaption(dateLabel: string, picks: ExpectancyPick[]) {
  const url = siteUrl()
  const lines = picks.slice(0, 10).map((pick) => {
    const tierLabel = pick.tier === "chuan" ? "【伏兵特注】" : ""
    return `${pick.place}. ${tierLabel}${formatPickSeat(pick)}（${pick.rank}／${pick.score}）`
  })
  return [
    `【${dateLabel}】本日の高期待値・厳選注目馬（最大10頭）`,
    "",
    "8舞台ゼロベースモデル連動の高期待値馬（単勝3.5倍以上の◎・○▲☆）を厳選しました。",
    "",
    ...lines,
    "",
    ...(url ? [`${url}/`] : []),
    expectancyCaption(dateLabel, picks),
  ].join("\n")
}

function buildExpectancyXReplyText(
  phase: ExpectancySnsPhase,
  dateLabel: string,
  picks: ExpectancyPick[]
) {
  const url = siteUrl()
  if (phase === "result") {
    return [
      `▼ 【${dateLabel}】注目馬10選の結果詳細・回収率データはこちら`,
      url || "",
      "#競馬AI #中央競馬 #データ競馬 #翠蹄",
    ]
      .filter(Boolean)
      .join("\n")
  }
  if (phase === "update") {
    return [
      `▼ 【${dateLabel}・直前更新版】最新オッズ反映済みの注目馬10選・全レースAI見解はこちら`,
      url || "",
      expectancyCaption(dateLabel, picks),
    ]
      .filter(Boolean)
      .join("\n")
  }
  return [
    `▼ 【${dateLabel}】厳選注目馬（8舞台ゼロベースモデル連動・高期待値特注）の詳細・最新オッズはこちら`,
    url || "",
    expectancyCaption(dateLabel, picks),
  ]
    .filter(Boolean)
    .join("\n")
}

function ExpectancySnsModal({
  dateLabel,
  fileDate,
  picks,
  dayResultStats,
  resultCaption,
  chunichiCaption,
  initialMode,
  onClose,
}: {
  dateLabel: string
  fileDate: string
  picks: ExpectancyPick[]
  dayResultStats: ExpectancyResultStats | null
  resultCaption: ResultCaption | null
  chunichiCaption: ResultCaption | null
  initialMode?: SnsMode
  onClose: () => void
}) {
  const hasResult = Boolean(dayResultStats)
  const mode: SnsMode = initialMode ?? (hasResult ? "x" : "instagram")
  const isInstagram = mode === "instagram"
  const [phase, setPhase] = useState<ExpectancySnsPhase>(() => (hasResult ? "result" : "forecast"))
  const [slides, setSlides] = useState<ExpectancySnsSlide[]>([])
  const [xTextOverrides, setXTextOverrides] = useState<Record<ExpectancySnsPhase, string | null>>({
    forecast: null,
    update: null,
    result: null,
  })
  const [xReplyOverrides, setXReplyOverrides] = useState<Record<ExpectancySnsPhase, string | null>>({
    forecast: null,
    update: null,
    result: null,
  })
  const [igCaptionOverrides, setIgCaptionOverrides] = useState<Record<ExpectancySnsPhase, string | null>>({
    forecast: null,
    update: null,
    result: null,
  })
  const [copiedTarget, setCopiedTarget] = useState<"x" | "x-reply" | "ig" | "chunichi-x" | "chunichi-ig" | null>(null)
  const [downloadingAll, setDownloadingAll] = useState(false)
  const [zoomSlideId, setZoomSlideId] = useState<string | null>(null)

  const activePhase: ExpectancySnsPhase = hasResult
    ? "result"
    : !isInstagram && phase === "update"
      ? "update"
      : "forecast"

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        if (zoomSlideId) setZoomSlideId(null)
        else onClose()
      }
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [onClose, zoomSlideId])

  useEffect(() => {
    let raf = 0
    raf = window.requestAnimationFrame(() => {
      const rendered: ExpectancySnsSlide[] = []
      const slug = fileDate || "card"
      if (activePhase === "result" && hasResult) {
        const resultUrl = renderExpectancyResultCardDataUrl({ dateLabel, fileDate: slug, picks })
        rendered.push({
          id: "expectancy-result-card",
          index: rendered.length + 1,
          title: "注目馬10選 結果報告カード（1080×1350）",
          subtitle: "確定着順・馬券内率・単複回収率レポート",
          filename: `expectancy-result-${slug}.png`,
          width: 1080,
          height: 1350,
          dataUrl: resultUrl,
        })
      } else if (picks.length > 0) {
        const canvas = document.createElement("canvas")
        drawExpectancyCard(canvas, { dateLabel, picks })
        rendered.push({
          id: "expectancy-forecast-card",
          index: rendered.length + 1,
          title: "本日の高期待値・厳選注目馬カード（1080×1350）",
          subtitle: "回収率100%超え伏兵・穴馬特注の一覧カード",
          filename: `high-expectancy-${slug}.png`,
          width: 1080,
          height: 1350,
          dataUrl: canvas.toDataURL("image/png"),
        })
      }
      if (chunichiCaption) {
        rendered.push({
          id: "chunichi-result-card",
          index: rendered.length + 1,
          title: "中日新聞杯G3 結果報告カード（1080×1350）",
          subtitle: "確定着順・確定印・振り返りレポート",
          filename: "chunichi-shimbun-hai-g3-result.png",
          width: 1080,
          height: 1350,
          dataUrl: renderChunichiResultXDataUrl(),
        })
      }
      setSlides(rendered)
    })
    return () => window.cancelAnimationFrame(raf)
  }, [activePhase, chunichiCaption, dateLabel, fileDate, hasResult, picks])

  const defaultXText = useMemo(() => {
    if (activePhase === "result" && resultCaption) return resultCaption.x
    return buildForecastXText(dateLabel, picks, activePhase === "update" ? "update" : "forecast")
  }, [activePhase, dateLabel, picks, resultCaption])

  const defaultIgCaption = useMemo(() => {
    if (activePhase === "result" && resultCaption) return resultCaption.instagram
    return buildForecastIgCaption(dateLabel, picks)
  }, [activePhase, dateLabel, picks, resultCaption])

  const defaultXReplyText = useMemo(
    () => buildExpectancyXReplyText(activePhase, dateLabel, picks),
    [activePhase, dateLabel, picks]
  )

  const xText = xTextOverrides[activePhase] ?? defaultXText
  const xReplyText = xReplyOverrides[activePhase] ?? defaultXReplyText
  const igCaption = igCaptionOverrides[activePhase] ?? defaultIgCaption
  const xCharCount = xText.length
  const xReplyCharCount = xReplyText.length
  const xIntentHref = useMemo(() => buildXIntentUrl(xText), [xText])
  const xReplyIntentHref = useMemo(() => buildXIntentUrl(xReplyText), [xReplyText])
  const zoomSlide = useMemo(() => slides.find((s) => s.id === zoomSlideId) ?? null, [slides, zoomSlideId])

  async function copyText(target: "x" | "x-reply" | "ig" | "chunichi-x" | "chunichi-ig", text: string) {
    try {
      await navigator.clipboard.writeText(text)
    } catch {
      const el = document.createElement("textarea")
      el.value = text
      el.style.position = "fixed"
      el.style.opacity = "0"
      document.body.appendChild(el)
      el.select()
      document.execCommand("copy")
      document.body.removeChild(el)
    }
    setCopiedTarget(target)
    window.setTimeout(() => {
      setCopiedTarget((prev) => (prev === target ? null : prev))
    }, 2200)
  }

  async function handleDownloadAll() {
    if (downloadingAll || slides.length === 0) return
    setDownloadingAll(true)
    try {
      if (isTouchIosDevice() && typeof navigator !== "undefined" && typeof navigator.share === "function") {
        const files = slides
          .map((s) => dataUrlToFile(s.dataUrl, s.filename))
          .filter((f): f is File => f !== null)
        if (files.length > 0 && typeof navigator.canShare === "function" && navigator.canShare({ files })) {
          try {
            await navigator.share({
              files,
              title: `${dateLabel} 注目馬10選 SNS投稿画像`,
            })
            return
          } catch (err) {
            if (err instanceof DOMException && err.name === "AbortError") return
          }
        }
      }
      for (const slide of slides) {
        triggerAnchorDownload(slide.dataUrl, slide.filename)
        await new Promise((resolve) => window.setTimeout(resolve, 260))
      }
    } finally {
      setDownloadingAll(false)
    }
  }

  return (
    <>
      <ModalFrame
        labelledBy="expectancy-sns-modal-title"
        onClose={onClose}
        panelClassName="max-w-5xl border border-[#B7791F]/40 bg-[#FAF9F5] text-[#1A202C] shadow-2xl"
      >
        {/* モーダルヘッダー（Instagram専用＝グラデーション基調 ／ X専用＝黒・ダーク基調） */}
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
              <div className="mb-1 flex flex-wrap items-center gap-1.5">
                <span
                  className={cn(
                    "inline-flex items-center rounded-full px-2.5 py-0.5 text-[10px] font-extrabold tracking-wide",
                    isInstagram ? "bg-white text-[#C13584]" : "bg-white text-[#0F1419]"
                  )}
                >
                  {isInstagram ? "Instagram専用" : "X（旧Twitter）専用"}
                </span>
                <span className="rounded bg-white/15 px-1.5 py-0.5 text-[10px] font-extrabold text-white">
                  厳選注目馬
                </span>
                <span className="rounded border border-white/35 bg-black/20 px-2 py-0.5 text-[10px] font-bold text-white">
                  {activePhase === "result"
                    ? "【確定後・結果報告版】"
                    : activePhase === "update"
                      ? "【直前・更新版】"
                      : "【開催前・予想版】"}
                </span>
              </div>
              <h2
                id="expectancy-sns-modal-title"
                className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 font-heading text-lg font-bold text-white sm:text-2xl"
              >
                <span>本日の高期待値・厳選注目馬（最大10頭）</span>
                <span className="text-xs font-medium text-white/80">{dateLabel}</span>
              </h2>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="閉じる"
              className="min-h-9 shrink-0 cursor-pointer rounded-md border border-white/35 bg-black/20 px-2.5 py-1 text-[11px] font-bold leading-none text-white hover:bg-black/35"
            >
              × 閉じる
            </button>
          </div>

          {/* 段階切替ステップUI（開催前のみ表示・確定後は結果報告画面を直接表示） ＆ 保存ボタン */}
          <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            {hasResult ? null : isInstagram ? (
              <div
                role="tablist"
                aria-label="Instagram投稿段階切替"
                className="grid w-full grid-cols-2 gap-1.5 rounded-xl bg-black/25 p-1 sm:max-w-lg"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={activePhase === "forecast"}
                  onClick={() => {
                    setPhase("forecast")
                    setZoomSlideId(null)
                  }}
                  className={cn(
                    "flex min-h-11 cursor-pointer flex-col items-center justify-center rounded-lg px-2 py-1.5 text-center transition-colors",
                    activePhase === "forecast"
                      ? "bg-white text-[#C13584] shadow-sm"
                      : "text-white/90 hover:bg-white/15 hover:text-white"
                  )}
                >
                  <span className="text-[10px] leading-tight font-extrabold opacity-80">第1段階</span>
                  <span className="text-[11px] leading-tight font-bold sm:text-xs">開催前（予想版）</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={activePhase === "result"}
                  disabled={!hasResult}
                  onClick={() => {
                    setPhase("result")
                    setZoomSlideId(null)
                  }}
                  className={cn(
                    "flex min-h-11 cursor-pointer flex-col items-center justify-center rounded-lg px-2 py-1.5 text-center transition-colors disabled:cursor-not-allowed disabled:opacity-40",
                    activePhase === "result"
                      ? "bg-white text-[#C13584] shadow-sm"
                      : "text-white/90 hover:bg-white/15 hover:text-white"
                  )}
                >
                  <span className="text-[10px] leading-tight font-extrabold opacity-80">第2段階</span>
                  <span className="text-[11px] leading-tight font-bold sm:text-xs">確定後（結果報告版）</span>
                </button>
              </div>
            ) : (
              <div
                role="tablist"
                aria-label="X投稿段階切替"
                className="grid w-full grid-cols-3 gap-1.5 rounded-xl bg-white/10 p-1 sm:max-w-2xl"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={activePhase === "forecast"}
                  onClick={() => {
                    setPhase("forecast")
                    setZoomSlideId(null)
                  }}
                  className={cn(
                    "flex min-h-12 cursor-pointer flex-col items-center justify-center rounded-lg px-1.5 py-1.5 text-center transition-colors",
                    activePhase === "forecast"
                      ? "bg-white text-[#0F1419] shadow-sm"
                      : "text-white/85 hover:bg-white/15 hover:text-white"
                  )}
                >
                  <span className="text-[10px] leading-tight font-extrabold opacity-75">第1段階</span>
                  <span className="text-[11px] leading-tight font-bold sm:text-xs">開催前</span>
                  <span className="hidden text-[10px] leading-tight opacity-75 sm:inline">予想・展望版</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={activePhase === "update"}
                  onClick={() => {
                    setPhase("update")
                    setZoomSlideId(null)
                  }}
                  className={cn(
                    "flex min-h-12 cursor-pointer flex-col items-center justify-center rounded-lg px-1.5 py-1.5 text-center transition-colors",
                    activePhase === "update"
                      ? "bg-white text-[#0F1419] shadow-sm"
                      : "text-white/85 hover:bg-white/15 hover:text-white"
                  )}
                >
                  <span className="text-[10px] leading-tight font-extrabold opacity-75">第2段階</span>
                  <span className="text-[11px] leading-tight font-bold sm:text-xs">直前・更新版</span>
                  <span className="hidden text-[10px] leading-tight opacity-75 sm:inline">オッズ確定・更新</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={activePhase === "result"}
                  disabled={!hasResult}
                  onClick={() => {
                    setPhase("result")
                    setZoomSlideId(null)
                  }}
                  className={cn(
                    "flex min-h-12 cursor-pointer flex-col items-center justify-center rounded-lg px-1.5 py-1.5 text-center transition-colors disabled:cursor-not-allowed disabled:opacity-40",
                    activePhase === "result"
                      ? "bg-white text-[#0F1419] shadow-sm"
                      : "text-white/85 hover:bg-white/15 hover:text-white"
                  )}
                >
                  <span className="text-[10px] leading-tight font-extrabold opacity-75">第3段階</span>
                  <span className="text-[11px] leading-tight font-bold sm:text-xs">確定後</span>
                  <span className="hidden text-[10px] leading-tight opacity-75 sm:inline">結果・ツリー2回</span>
                </button>
              </div>
            )}

            <button
              type="button"
              disabled={downloadingAll || slides.length === 0}
              onClick={handleDownloadAll}
              className={cn(
                "min-h-10 shrink-0 cursor-pointer rounded-full px-4 py-2 text-xs font-extrabold shadow-sm transition hover:brightness-105 disabled:opacity-50",
                isInstagram ? "bg-white text-[#C13584]" : "bg-white text-[#0F1419]"
              )}
            >
              {downloadingAll
                ? "保存中..."
                : slides.length > 1
                  ? `全${slides.length}枚をまとめて保存`
                  : isInstagram
                    ? "Instagram画像を保存"
                    : "X画像を保存"}
            </button>
          </div>

          {/* 集計ステータス */}
          <div className="mt-2 flex flex-wrap items-center gap-2 text-[11px]">
            {dayResultStats ? (
              <span className="inline-flex items-center rounded-full bg-black/25 px-2.5 py-0.5 font-semibold text-white/95 tabular-nums">
                確定 {dayResultStats.settled}頭 ／ 複勝率 {dayResultStats.placeRate.toFixed(1)}% ／ 複勝回収{" "}
                {dayResultStats.placeRoi.toFixed(1)}% ／ 単勝回収 {dayResultStats.winRoi.toFixed(1)}%
              </span>
            ) : (
              <span className="inline-flex items-center rounded-full bg-black/25 px-2.5 py-0.5 text-white/90">
                全{picks.length}頭（開催前データで生成済）
              </span>
            )}
          </div>
        </div>

        {/* モーダル本文 */}
        <div className={cn(modalBodyClass, "space-y-5 p-4 pb-[max(1rem,env(safe-area-inset-bottom))] sm:p-6")}>
          {/* Xモード：全段階共通ツリー型2回構成（1投稿目URLなし140文字以内＋2投稿目ツリー返信） */}
          {mode === "x" ? (
            <section className="space-y-4 rounded-2xl border border-[#E2DFD4] bg-white p-4 shadow-xs">
              <div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-bold text-[#1B4332]">
                      {activePhase === "result"
                        ? "1投稿目：結果報告ポスト（URLなし・140文字以内・編集可）"
                        : activePhase === "update"
                          ? "1投稿目：直前・更新版ポスト（URLなし・140文字以内・編集可）"
                          : "1投稿目：メイン投稿文（URLなし・【予想版】・140文字以内・編集可）"}
                    </h3>
                    <p className="text-[11px] text-[#4A5568]">
                      {activePhase === "result"
                        ? "確定着順・馬券内率・単複回収率をまとめた親ポストです（URLは2投稿目のツリー返信へ分離しています）。"
                        : activePhase === "update"
                          ? "最新オッズ確定後の厳選注目馬（8舞台ゼロベースモデル連動・高期待値特注）の更新ポストです（URLは2投稿目のツリー返信へ分離しています）。"
                          : "本日の厳選注目馬（8舞台ゼロベースモデル連動・高期待値特注）の紹介ポストです（URLは2投稿目のツリー返信へ分離しています）。"}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <span
                      className={cn(
                        "rounded-full px-2.5 py-0.5 text-[11px] font-bold tabular-nums",
                        xCharCount <= 140
                          ? "bg-[#ECFDF5] text-[#15803D] ring-1 ring-[#86EFAC]"
                          : "bg-rose-50 text-rose-700 ring-1 ring-rose-200"
                      )}
                    >
                      X文字数 {xCharCount} / 140
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setXTextOverrides((prev) => ({
                          ...prev,
                          [activePhase]: null,
                        }))
                      }
                      className="cursor-pointer rounded-md border border-[#DCE4DE] bg-[#F4F6F3] px-2 py-1 text-[11px] font-semibold text-[#1B4332] hover:bg-[#E7EFEA]"
                    >
                      自動文に戻す
                    </button>
                  </div>
                </div>
                <textarea
                  value={xText}
                  onChange={(e) =>
                    setXTextOverrides((prev) => ({
                      ...prev,
                      [activePhase]: e.target.value,
                    }))
                  }
                  rows={6}
                  className="mt-2.5 w-full rounded-xl border border-[#D6D3C8] bg-[#FAF9F5] p-3 text-sm leading-6 text-[#1A202C] focus:border-[#1B4332] focus:bg-white focus:outline-none"
                />
                <div className="mt-3 flex flex-wrap items-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => void copyText("x", xText)}
                    className={cn(
                      "inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-full px-4 py-2.5 text-xs font-bold transition sm:text-sm",
                      copiedTarget === "x"
                        ? "bg-[#15803D] text-white"
                        : "border border-[#1B4332] bg-white text-[#1B4332] hover:bg-[#ECFDF5]"
                    )}
                  >
                    {copiedTarget === "x"
                      ? "コピーしました"
                      : activePhase === "result"
                        ? "1投稿目（結果文）をコピー"
                        : "1投稿目をコピー"}
                  </button>
                  <a
                    href={xIntentHref}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center justify-center gap-2 rounded-full bg-black px-5 py-2.5 text-xs font-bold text-white shadow-sm transition hover:bg-neutral-800 sm:text-sm"
                  >
                    <span>X この内容でポストする（Xアプリ起動）</span>
                  </a>
                </div>
              </div>

              <div className="border-t border-[#E2DFD4] pt-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h4 className="text-sm font-bold text-[#1B4332]">
                      2投稿目：ツリー・返信欄用コメント（詳細・ハッシュタグ・URL・編集可）
                    </h4>
                    <p className="text-[11px] text-[#4A5568]">
                      1投稿目をポストした直後に、自分のポストへの返信（ツリー）として貼り付けてください。
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <span
                      className={cn(
                        "rounded-full px-2.5 py-0.5 text-[11px] font-bold tabular-nums",
                        xReplyCharCount <= 140
                          ? "bg-[#ECFDF5] text-[#15803D] ring-1 ring-[#86EFAC]"
                          : "bg-rose-50 text-rose-700 ring-1 ring-rose-200"
                      )}
                    >
                      X文字数 {xReplyCharCount} / 140
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setXReplyOverrides((prev) => ({
                          ...prev,
                          [activePhase]: null,
                        }))
                      }
                      className="cursor-pointer rounded-md border border-[#DCE4DE] bg-[#F4F6F3] px-2 py-1 text-[11px] font-semibold text-[#1B4332] hover:bg-[#E7EFEA]"
                    >
                      自動文に戻す
                    </button>
                  </div>
                </div>
                <textarea
                  value={xReplyText}
                  onChange={(e) =>
                    setXReplyOverrides((prev) => ({
                      ...prev,
                      [activePhase]: e.target.value,
                    }))
                  }
                  rows={4}
                  className="mt-2.5 w-full rounded-xl border border-[#D6D3C8] bg-[#FAF9F5] p-3 text-sm leading-6 text-[#1A202C] focus:border-[#1B4332] focus:bg-white focus:outline-none"
                />
                <div className="mt-2.5 flex flex-wrap items-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => void copyText("x-reply", xReplyText)}
                    className={cn(
                      "inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-full px-4 py-2 text-xs font-bold transition sm:text-sm",
                      copiedTarget === "x-reply"
                        ? "bg-[#15803D] text-white"
                        : "bg-[#1B4332] text-white hover:bg-[#235340]"
                    )}
                  >
                    {copiedTarget === "x-reply"
                      ? "ツリー返信文をコピーしました"
                      : "2投稿目（ツリー返信文）をコピー"}
                  </button>
                  <a
                    href={xReplyIntentHref}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center justify-center gap-2 rounded-full bg-black px-4 py-2 text-xs font-bold text-white shadow-sm transition hover:bg-neutral-800 sm:text-sm"
                  >
                    <span>X この内容でポストする（Xアプリ起動）</span>
                  </a>
                </div>
              </div>

              <p className="text-[11px] text-[#4A5568]">
                ※Xの仕様上、ポスト画面起動後に保存した画像を添付して投稿してください（縦長画像はスマホタイムラインで大きく表示されます）。
              </p>
            </section>
          ) : null}

          {/* Instagramモード：編集可能キャプション＆ハッシュタグ */}
          {mode === "instagram" ? (
            <section className="rounded-2xl border border-[#E2DFD4] bg-white p-4 shadow-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-bold text-[#1B4332]">
                    Instagram キャプション ＆ ハッシュタグ（自動生成・編集可）
                  </h3>
                  <p className="text-[11px] text-[#4A5568]">
                    {activePhase === "result"
                      ? "注目馬10選の結果報告・着順一覧・ハッシュタグをワンタップでコピーできます。"
                      : "注目馬10選の一覧・ハッシュタグをワンタップでコピーできます。"}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    setIgCaptionOverrides((prev) => ({
                      ...prev,
                      [activePhase]: null,
                    }))
                  }
                  className="cursor-pointer rounded-md border border-[#DCE4DE] bg-[#F4F6F3] px-2 py-1 text-[11px] font-semibold text-[#1B4332] hover:bg-[#E7EFEA]"
                >
                  自動文に戻す
                </button>
              </div>
              <textarea
                value={igCaption}
                onChange={(e) =>
                  setIgCaptionOverrides((prev) => ({
                    ...prev,
                    [activePhase]: e.target.value,
                  }))
                }
                rows={9}
                className="mt-2.5 w-full rounded-xl border border-[#D6D3C8] bg-[#FAF9F5] p-3 text-sm leading-6 text-[#1A202C] focus:border-[#1B4332] focus:bg-white focus:outline-none"
              />
              <div className="mt-3 flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => void copyText("ig", igCaption)}
                  className={cn(
                    "inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-full px-5 py-2.5 text-xs font-bold transition sm:text-sm",
                    copiedTarget === "ig"
                      ? "bg-[#15803D] text-white"
                      : "bg-gradient-to-r from-[#833AB4] via-[#E1306C] to-[#F77737] text-white hover:brightness-105"
                  )}
                >
                  {copiedTarget === "ig" ? "キャプションをコピーしました" : "キャプション＆ハッシュタグをコピー"}
                </button>
              </div>
            </section>
          ) : null}

          {/* 2026-12-12 中日新聞杯G3 結果報告ショートカット（該当開催日のみ・選択SNS専用） */}
          {chunichiCaption ? (
            <section
              className={cn(
                "rounded-2xl border p-4 text-white",
                isInstagram
                  ? "border-[#E1306C]/35 bg-gradient-to-r from-[#833AB4] via-[#C13584] to-[#E1306C]"
                  : "border-white/15 bg-[#0F1419]"
              )}
            >
              <h3 className="text-sm font-bold text-white">
                {isInstagram ? "中日新聞杯G3 結果報告（Instagram専用）" : "中日新聞杯G3 結果報告（X専用）"}
              </h3>
              <div className="mt-3 flex flex-wrap gap-2">
                {isInstagram ? (
                  <>
                    <button
                      type="button"
                      onClick={() => downloadChunichiResultInstagram()}
                      className="cursor-pointer rounded-full bg-white px-3.5 py-1.5 text-xs font-bold text-[#C13584] transition hover:brightness-105"
                    >
                      中日新聞杯G3結果（Instagram縦長）
                    </button>
                    <button
                      type="button"
                      onClick={() => void copyText("chunichi-ig", chunichiCaption.instagram)}
                      className="cursor-pointer rounded-full border border-white/75 bg-transparent px-3.5 py-1.5 text-xs font-bold text-white transition hover:bg-white/15"
                    >
                      {copiedTarget === "chunichi-ig" ? "コピーしました" : "結果キャプションをコピー（Instagram専用）"}
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() => downloadChunichiResultX()}
                      className="cursor-pointer rounded-full bg-white px-3.5 py-1.5 text-xs font-bold text-[#0F1419] transition hover:brightness-105"
                    >
                      中日新聞杯G3結果（X縦長）
                    </button>
                    <button
                      type="button"
                      onClick={() => void copyText("chunichi-x", chunichiCaption.x)}
                      className="cursor-pointer rounded-full border border-white/75 bg-transparent px-3.5 py-1.5 text-xs font-bold text-white transition hover:bg-white/15"
                    >
                      {copiedTarget === "chunichi-x" ? "コピーしました" : "結果投稿文をコピー（X専用・140文字以内）"}
                    </button>
                  </>
                )}
              </div>
            </section>
          ) : null}

          {/* スライド画像プレビュー一覧 */}
          <section className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-[#1B4332]">
                {activePhase === "result"
                  ? "注目馬10選 結果報告カードプレビュー（縦長 1080×1350）"
                  : "注目馬10選 カードプレビュー（縦長 1080×1350・予想版）"}
              </h3>
              <span className="text-xs text-[#4A5568]">
                画像をクリック／タップすると高解像度で拡大確認できます
              </span>
            </div>

            {slides.length === 0 ? (
              <div className="flex h-64 items-center justify-center rounded-2xl border border-[#E2DFD4] bg-white">
                <p className="text-sm font-medium text-[#4A5568]">高解像度画像をレンダリングしています...</p>
              </div>
            ) : (
              <div
                className={cn(
                  "grid gap-4",
                  slides.length > 1
                    ? "grid-cols-1 sm:grid-cols-2"
                    : "mx-auto grid w-full max-w-[520px] grid-cols-1"
                )}
              >
                {slides.map((slide) => (
                  <article
                    key={slide.id}
                    className="flex flex-col overflow-hidden rounded-2xl border border-[#E2DFD4] bg-white shadow-xs transition hover:border-[#B7791F]/60"
                  >
                    <div className="flex items-center justify-between gap-2 border-b border-[#EFECE3] bg-[#F8F7F2] px-3 py-2">
                      <div className="min-w-0">
                        <p className="truncate text-xs font-bold text-[#1B4332]">{slide.title}</p>
                        <p className="truncate text-[10px] text-[#4A5568]">{slide.subtitle}</p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setZoomSlideId(slide.id)}
                        className="shrink-0 cursor-pointer rounded-md border border-[#DCE4DE] bg-white px-2 py-1 text-[11px] font-semibold text-[#1B4332] hover:bg-[#ECFDF5]"
                      >
                        拡大
                      </button>
                    </div>
                    <div className="relative bg-[#ECE9DF] p-2">
                      {/* iPhone Safari長押し保存対応のため、実 <img> として描画 */}
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={slide.dataUrl}
                        alt={`${dateLabel} ${slide.title}`}
                        onClick={() => setZoomSlideId(slide.id)}
                        style={{ WebkitTouchCallout: "default" }}
                        className="aspect-[4/5] w-full cursor-zoom-in rounded-lg border border-black/10 bg-[#14382F] object-contain shadow-sm"
                      />
                    </div>
                    <div className="flex items-center justify-between gap-2 px-3 py-2.5">
                      <span className="text-[11px] text-[#4A5568]">長押し保存OK</span>
                      <button
                        type="button"
                        onClick={() => void saveSingleSlide(slide)}
                        className={cn(
                          "cursor-pointer rounded-full px-3.5 py-1.5 text-xs font-bold text-white transition",
                          isInstagram
                            ? "bg-gradient-to-r from-[#833AB4] via-[#E1306C] to-[#F77737] hover:brightness-105"
                            : "bg-[#0F1419] hover:bg-black"
                        )}
                      >
                        この画像を保存
                      </button>
                    </div>
                  </article>
                ))}
              </div>
            )}
          </section>

          {/* iPhone Safari・保存案内バナー */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#B7791F]/35 bg-[#FDF6E7] px-3.5 py-2.5 text-xs text-[#7C4A10]">
            <p className="font-medium leading-relaxed">
              <strong>iPhone Safari対応：</strong>
              各画像の<strong>「保存」ボタン</strong>に加え、画像をそのまま<strong>長押し →「“写真”に保存」</strong>もできます。画像タップで拡大表示します。
            </p>
            <span className="shrink-0 rounded-md bg-white/80 px-2 py-0.5 text-[11px] font-bold text-[#1B4332] ring-1 ring-[#DCE4DE]">
              解像度 1080×1350 (4:5)
            </span>
          </div>
        </div>
      </ModalFrame>

      {/* 拡大ライトボックス */}
      {zoomSlide ? (
        <ModalFrame
          label={zoomSlide.title}
          onClose={() => setZoomSlideId(null)}
          zClassName="z-[60]"
          backdropClassName="bg-black/85"
          panelClassName="max-w-4xl border-0 bg-[#0B281E] text-white shadow-2xl"
        >
          <div className={cn(modalHeaderClass, "flex items-center justify-between gap-2 bg-[#0B281E] px-3 py-2.5 text-white")}>
            <p className="truncate text-sm font-bold">{zoomSlide.title}</p>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void saveSingleSlide(zoomSlide)}
                className="cursor-pointer rounded-full bg-[#E4C56A] px-3.5 py-1.5 text-xs font-extrabold text-[#14382F]"
              >
                保存
              </button>
              <button
                type="button"
                onClick={() => setZoomSlideId(null)}
                className="cursor-pointer rounded-full bg-white/15 px-3 py-1.5 text-xs font-bold text-white hover:bg-white/25"
              >
                × 閉じる
              </button>
            </div>
          </div>
          <div className={cn(modalBodyClass, "flex flex-col items-center gap-3 px-3 pt-1 pb-[max(0.75rem,env(safe-area-inset-bottom))]")}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={zoomSlide.dataUrl}
              alt={zoomSlide.title}
              style={{ WebkitTouchCallout: "default" }}
              className="max-h-[min(70dvh,calc(92dvh-8rem))] w-auto max-w-full rounded-xl border border-white/15 object-contain shadow-2xl"
            />
            {slides.length > 1 ? (
              <div className="flex items-center gap-3 pb-2">
                <button
                  type="button"
                  disabled={zoomSlide.index <= 1}
                  onClick={() => {
                    const prev = slides.find((s) => s.index === zoomSlide.index - 1)
                    if (prev) setZoomSlideId(prev.id)
                  }}
                  className="cursor-pointer rounded-full bg-white/15 px-4 py-1.5 text-xs font-bold text-white hover:bg-white/25 disabled:opacity-35"
                >
                  前の画像
                </button>
                <span className="text-xs font-semibold text-white/80 tabular-nums">
                  {zoomSlide.index} / {slides.length}
                </span>
                <button
                  type="button"
                  disabled={zoomSlide.index >= slides.length}
                  onClick={() => {
                    const next = slides.find((s) => s.index === zoomSlide.index + 1)
                    if (next) setZoomSlideId(next.id)
                  }}
                  className="cursor-pointer rounded-full bg-white/15 px-4 py-1.5 text-xs font-bold text-white hover:bg-white/25 disabled:opacity-35"
                >
                  次の画像 →
                </button>
              </div>
            ) : null}
          </div>
        </ModalFrame>
      ) : null}
    </>
  )
}

const RANK_CLASS: Record<CardRank, string> = {
  S: "bg-[#f4e4b3] text-[#6d5316]",
  A: "bg-primary text-primary-foreground",
  B: "bg-secondary text-secondary-foreground",
  C: "bg-muted text-muted-foreground",
}

export function ExpectancyTen({
  dateLabel,
  fileDate,
  races,
  entries,
  precomputedPicks,
}: {
  dateLabel: string
  fileDate: string
  races?: UpcomingRace[]
  entries?: RaceEntry[]
  precomputedPicks?: ExpectancyPick[]
}) {
  const picks = useMemo(
    () => precomputedPicks ?? topExpectancy(races ?? [], entries ?? []),
    [entries, precomputedPicks, races]
  )
  const [snsModalMode, setSnsModalMode] = useState<SnsMode | null>(null)
  const dayResultStats = useMemo(() => expectancyResultStats(picks), [picks])
  const resultCaption = useMemo(
    () => (dayResultStats ? buildExpectancyResultCaption({ dateLabel, picks }) : null),
    [dateLabel, dayResultStats, picks]
  )
  const chunichiRace = useMemo(
    () => (races ?? []).find((race) => race.raceName.includes("中日新聞杯")) ?? null,
    [races]
  )
  const chunichiCaption = useMemo(
    () => (fileDate.slice(0, 10) === "2026-12-12" ? chunichiLockedCaption(chunichiRace) : null),
    [chunichiRace, fileDate]
  )

  return (
    <div>
      <div className="flex flex-col gap-2 px-4 py-2.5 sm:px-5">
        <div className="min-w-0">
          <p className="text-xs font-semibold tracking-[0.16em] text-[#B7791F]">HIGH EXPECTANCY 10</p>
          <p className="font-heading text-lg leading-snug text-[#1A202C]">本日の高期待値・厳選注目馬（最大10頭）</p>
        </div>
        <div className="grid w-full grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => setSnsModalMode("instagram")}
            disabled={picks.length === 0 && !chunichiCaption}
            className="inline-flex h-9 w-full cursor-pointer items-center justify-center gap-1.5 rounded-lg bg-gradient-to-r from-purple-600 via-pink-600 to-orange-500 px-2.5 text-xs font-bold whitespace-nowrap text-white shadow-xs transition hover:brightness-105 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <svg viewBox="0 0 24 24" aria-hidden className="h-3.5 w-3.5 shrink-0 fill-none stroke-current stroke-2">
              <rect x="3" y="3" width="18" height="18" rx="5" />
              <circle cx="12" cy="12" r="4" />
              <circle cx="17.5" cy="6.5" r="1" className="fill-current stroke-none" />
            </svg>
            <span>Instagram</span>
          </button>
          <button
            type="button"
            aria-label="X SNS出力"
            onClick={() => setSnsModalMode("x")}
            disabled={picks.length === 0 && !chunichiCaption}
            className="inline-flex h-9 w-full cursor-pointer items-center justify-center rounded-lg bg-[#0F1419] px-2.5 text-xs font-bold whitespace-nowrap text-white shadow-xs transition hover:bg-black disabled:cursor-not-allowed disabled:opacity-40"
          >
            <svg viewBox="0 0 24 24" aria-hidden className="h-3.5 w-3.5 shrink-0 fill-current">
              <path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-4.714-6.231-5.401 6.231H2.744l7.727-8.835L1.254 2.25H8.08l4.253 5.622L18.244 2.25zm-1.161 17.52h1.833L7.084 4.126H5.117z" />
            </svg>
          </button>
        </div>
        {dayResultStats ? (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-[#B7791F]/30 bg-[#FDF6E7] px-3 py-2 text-xs text-[#1A202C] tabular-nums sm:text-sm">
            <span className="font-semibold text-[#975A16]">確定 {dayResultStats.settled}頭</span>
            <span>1着 {dayResultStats.wins}頭 · 複勝的中 {dayResultStats.places}頭</span>
            <span>単勝回収 {dayResultStats.winRoi.toFixed(1)}%</span>
            <span>複勝回収 {dayResultStats.placeRoi.toFixed(1)}%</span>
          </div>
        ) : null}
      </div>
      {picks.length > 0 ? (
        <ol className="border-t border-foreground/10">
          {picks.map((pick) => {
            const finish = typeof pick.finish === "number" && pick.finish > 0 ? pick.finish : null
            const winPay = typeof pick.winPayout === "number" ? pick.winPayout : 0
            const placePay = typeof pick.placePayout === "number" ? pick.placePayout : 0
            return (
              <li key={`${pick.venue}-${pick.raceNo}-${pick.number}`} className="flex items-center gap-3 border-b border-foreground/8 px-4 py-2.5 last:border-b-0 sm:px-5">
                <span
                  className={cn(
                    "grid size-8 shrink-0 place-items-center rounded-full text-xs font-bold",
                    pick.place <= 3 ? "bg-[#e4c56a] text-[#3d2d0c]" : "bg-[#1B4332] text-white"
                  )}
                >
                  {pick.place}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-semibold text-[#975A16]">
                    {pick.venue}
                    {pick.raceNo}R · {pick.number}番
                  </p>
                  <p className="flex flex-wrap items-center gap-1.5 text-sm font-semibold text-[#1A202C]">
                    {pick.tier === "teppan" ? (
                      <span className="inline-flex h-4 shrink-0 items-center rounded border border-[#1B4332]/30 bg-[#E8F1EC] px-1.5 text-[10px] leading-none font-bold text-[#1B4332]">
                        [鉄板軸]
                      </span>
                    ) : pick.tier === "chuan" ? (
                      <span className="inline-flex h-4 shrink-0 items-center rounded border border-[#B7791F]/45 bg-[#FDF6E7] px-1.5 text-[10px] leading-none font-bold text-[#975A16]">
                        [純粋15軸・妙味穴]
                      </span>
                    ) : null}
                    <span className="truncate">{pick.name}</span>
                    {finish !== null ? (
                      <span
                        className={cn(
                          "inline-flex h-4 shrink-0 items-center rounded px-1.5 text-[10px] leading-none font-bold tabular-nums",
                          finish === 1
                            ? "bg-[#F3E2A8] text-[#1C1408]"
                            : finish === 2
                              ? "bg-[#D8DCE2] text-[#1C1408]"
                              : finish === 3
                                ? "bg-[#D6A574] text-[#1C1408]"
                                : "bg-[#F2F5F2] text-[#4A5568] ring-1 ring-[#DCE4DE]"
                        )}
                      >
                        {finish}着
                      </span>
                    ) : null}
                  </p>
                  <p className="truncate text-sm leading-relaxed text-[#4A5568]">{pick.reasons}</p>
                  {finish !== null && (winPay > 0 || placePay > 0) ? (
                    <p className="mt-1 flex flex-wrap items-center gap-1.5 text-[10px] font-bold tabular-nums">
                      {winPay > 0 ? (
                        <span className="rounded border border-[#B7791F]/40 bg-[#FDF6E7] px-1.5 py-0.5 text-[#975A16]">
                          単勝的中 {winPay.toLocaleString("ja-JP")}円
                        </span>
                      ) : null}
                      {placePay > 0 ? (
                        <span className="rounded border border-[#86EFAC] bg-[#ECFDF5] px-1.5 py-0.5 text-[#14532D]">
                          複勝的中 {placePay.toLocaleString("ja-JP")}円
                        </span>
                      ) : null}
                    </p>
                  ) : null}
                </div>
                <span className={cn("shrink-0 rounded-full px-2 py-0.5 text-[11px] font-bold", RANK_CLASS[pick.rank])}>{pick.rank}</span>
                <span className="w-8 shrink-0 text-right font-heading text-lg text-[#1A202C] tabular-nums">{pick.score}</span>
              </li>
            )
          })}
        </ol>
      ) : (
        <p className="border-t border-foreground/10 px-4 py-4 text-sm text-muted-foreground sm:px-5">この開催日の注目馬はまだありません</p>
      )}
      {snsModalMode ? (
        <ExpectancySnsModal
          dateLabel={dateLabel}
          fileDate={fileDate}
          picks={picks}
          dayResultStats={dayResultStats}
          resultCaption={resultCaption}
          chunichiCaption={chunichiCaption}
          initialMode={snsModalMode}
          onClose={() => setSnsModalMode(null)}
        />
      ) : null}
    </div>
  )
}

/** タブの外に置く無料の看板。開催日の選択はこのカードだけで完結する。 */
export function ExpectancySpotlight({
  days: precomputedDays,
  entries = [],
  races = [],
  asOf,
}: {
  days?: SpotlightDayResult[]
  entries?: RaceEntry[]
  races?: UpcomingRace[]
  asOf: string
}) {
  const fallbackDays = useMemo(() => (precomputedDays ? [] : meetingDays(races)), [precomputedDays, races])
  const tabDays = useMemo(
    () =>
      precomputedDays
        ? precomputedDays.map((d) => ({ date: d.date, label: d.label, picks: d.picks, races: [] as UpcomingRace[] }))
        : fallbackDays.map((d) => ({
            date: d.date,
            label: d.label,
            picks: undefined as ExpectancyPick[] | undefined,
            races: d.venues.flatMap((v) => v.races),
          })),
    [fallbackDays, precomputedDays]
  )
  const [pickedDate, setPickedDate] = useState("")
  const today = asOf || todayInTokyo()
  const latestDay = tabDays.reduce((max, item) => (item.date > max ? item.date : max), "")
  const isPastFallback = Boolean(latestDay && latestDay < today)
  const defaultDay = tabDays.find((day) => day.date >= today) ?? tabDays[tabDays.length - 1] ?? tabDays[0]
  const selected = tabDays.find((day) => day.date === pickedDate) ?? defaultDay
  const recent = useMemo(
    () => (precomputedDays ? [] : asOf ? entries.filter((entry) => inDataWindow(entry, "standard", asOf)) : entries),
    [asOf, entries, precomputedDays]
  )

  if (!selected) return null

  return (
    <section id="expectancy-spotlight" aria-label="本日の高期待値・厳選注目馬（最大10頭）" className="panel-reveal w-full scroll-mt-16">
      <div className="overflow-hidden rounded-2xl border border-[#B7791F]/30 bg-white text-[#1A202C] shadow-[0_2px_12px_rgba(27,67,50,0.06)]">
        {isPastFallback ? (
          <div className="border-b border-[#D8E2DC] bg-[#F4F7F5] px-3 py-1.5 text-[11px] font-semibold text-[#1B4332]">
            直近開催の確定出走表を表示中（次開催の出走馬確定まで継続表示）
          </div>
        ) : null}
        <div role="tablist" aria-label="開催日" className="flex w-full min-w-0 overflow-x-auto border-b border-foreground/10">
          {tabDays.map((day, index) => {
            const active = day.date === selected.date
            return (
              <button
                key={day.date || `day-${index}`}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setPickedDate(day.date)}
                className={cn(
                  "min-w-[4.75rem] flex-1 basis-0 px-2 py-2 text-center text-xs leading-none font-medium whitespace-nowrap sm:text-sm",
                  index > 0 && "border-l border-foreground/10",
                  active ? "bg-primary text-primary-foreground" : "bg-card text-foreground hover:bg-accent"
                )}
              >
                {day.label}
              </button>
            )
          })}
        </div>
        <ExpectancyTen
          dateLabel={selected.label}
          fileDate={selected.date || "card"}
          races={selected.races}
          entries={recent}
          precomputedPicks={selected.picks}
        />
      </div>
    </section>
  )
}
