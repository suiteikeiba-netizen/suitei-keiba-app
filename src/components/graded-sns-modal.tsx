"use client"

import { useEffect, useMemo, useState } from "react"
import { cachedJson, peekCachedJson } from "@/lib/client-cache"
import type { CourseReport } from "@/lib/profile-agg"
import {
  renderInstagramSlides,
  renderXSlides,
  type RenderedSnsSlide,
} from "@/lib/sns-post-canvas"
import {
  buildGradedSnsBundle,
  buildXIntentUrl,
  resolveSnsRacePhase,
  xThreadReplyText,
  type GradedSnsSourceInput,
  type SnsRacePhase,
} from "@/lib/sns-post-data"
import { buildGradedResultCaption, gradedMarksFromForecast, raceHasConfirmedResult } from "@/lib/result-caption"
import {
  chunichiLockedCaption,
  downloadChunichiResultInstagram,
  downloadChunichiResultX,
  downloadGradedResultInstagram,
  downloadGradedResultX,
  renderChunichiResultXDataUrl,
  renderGradedResultXDataUrl,
  showChunichiResultButtons,
} from "@/lib/sns-result-image"
import { modalBodyClass, modalHeaderClass, ModalFrame } from "@/components/modal-frame"
import { cn } from "@/lib/utils"

type SnsMode = "instagram" | "x"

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
  return /iPhone|iPad|iPod/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)
}

async function saveSingleSlide(slide: RenderedSnsSlide) {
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

export function GradedSnsModal({
  source,
  initialMode,
  onClose,
}: {
  source: GradedSnsSourceInput
  initialMode?: SnsMode
  onClose: () => void
}) {
  const mode: SnsMode =
    initialMode ??
    (raceHasConfirmedResult(source.race) || showChunichiResultButtons(source.race.raceName, source.race.meetingDate)
      ? "x"
      : "instagram")
  const isInstagram = mode === "instagram"
  const preRacePhase: SnsRacePhase = useMemo(() => {
    const resolved = resolveSnsRacePhase(source.race)
    if (resolved !== "result") return resolved
    const hasDraw = source.race.horses.some((h) => h.number > 0)
    return hasDraw ? "drawn" : "entries"
  }, [source.race])
  const [phase, setPhase] = useState<SnsRacePhase>(() => {
    const resolved = resolveSnsRacePhase(source.race)
    if (mode === "instagram") {
      return resolved === "result" ? "result" : preRacePhase
    }
    return resolved
  })
  const [courseFetch, setCourseFetch] = useState<{
    key: string
    report: CourseReport | null
    error: string | null
  } | null>(() => {
    const params = new URLSearchParams({
      kind: "course",
      venue: source.race.venue,
      surface: source.race.surface,
      distance: String(source.race.distance),
    })
    const peeked = peekCachedJson<{ report?: CourseReport; error?: string }>(`/api/profile?${params.toString()}`)
    if (!peeked) return null
    const key = `${source.race.venue}|${source.race.surface}|${source.race.distance}`
    return {
      key,
      report: peeked.report ?? null,
      error: peeked.report ? null : (peeked.error ?? null),
    }
  })
  const [igSlides, setIgSlides] = useState<RenderedSnsSlide[]>([])
  const [xSlides, setXSlides] = useState<RenderedSnsSlide[]>([])
  const [xTextOverrides, setXTextOverrides] = useState<Record<SnsRacePhase, string | null>>({
    entries: null,
    drawn: null,
    result: null,
  })
  const [xReplyOverrides, setXReplyOverrides] = useState<Record<SnsRacePhase, string | null>>({
    entries: null,
    drawn: null,
    result: null,
  })
  const [igCaptionOverrides, setIgCaptionOverrides] = useState<Record<SnsRacePhase, string | null>>({
    entries: null,
    drawn: null,
    result: null,
  })
  const [copiedTarget, setCopiedTarget] = useState<"x" | "x-reply" | "ig" | null>(null)
  const [resultCopied, setResultCopied] = useState<"x" | "ig" | null>(null)
  const [downloadingAll, setDownloadingAll] = useState(false)
  const [zoomSlideId, setZoomSlideId] = useState<string | null>(null)

  const { race } = source
  const courseKey = `${race.venue}|${race.surface}|${race.distance}`
  const courseReport = courseFetch?.key === courseKey ? courseFetch.report : null
  const courseLoading = courseFetch?.key !== courseKey
  const courseError = courseFetch?.key === courseKey ? courseFetch.error : null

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

  // コース傾向データ（脚質・枠順・消去データ）を既存APIからオンデマンド取得
  useEffect(() => {
    let cancelled = false
    const params = new URLSearchParams({
      kind: "course",
      venue: race.venue,
      surface: race.surface,
      distance: String(race.distance),
    })
    cachedJson<{ report?: CourseReport; error?: string }>(`/api/profile?${params.toString()}`, "high")
      .then((res) => {
        if (cancelled) return
        setCourseFetch({
          key: courseKey,
          report: res.report ?? null,
          error: res.report ? null : (res.error ?? null),
        })
      })
      .catch(() => {
        if (cancelled) return
        setCourseFetch({
          key: courseKey,
          report: null,
          error: "コース統計の取得をスキップして基本データで生成しました。",
        })
      })
    return () => {
      cancelled = true
    }
  }, [courseKey, race.distance, race.surface, race.venue])

  const effectivePhase: SnsRacePhase =
    isInstagram && phase !== "result" ? preRacePhase : phase
  const xPhaseLabel =
    effectivePhase === "entries"
      ? "第1段階・開催前（予想・展望版）"
      : effectivePhase === "drawn"
        ? "第2段階・直前・更新版"
        : "第3段階・確定後（結果報告）"
  const igPhaseLabel =
    effectivePhase === "result" ? "第2段階・確定後（結果報告版）" : "第1段階・開催前（予想版）"

  const bundle = useMemo(
    () => buildGradedSnsBundle(source, courseReport, effectivePhase),
    [courseReport, effectivePhase, source]
  )
  const isChunichiResult = showChunichiResultButtons(race.raceName, race.meetingDate)
  const hasConfirmedResult = raceHasConfirmedResult(race) || isChunichiResult
  const resultMarks = useMemo(() => {
    const fromForecast = gradedMarksFromForecast(source.forecast.marks, race.horses)
    if (fromForecast.length > 0) return fromForecast
    return bundle.marks
      .filter((m) => m.number > 0)
      .map((m) => ({ mark: m.mark, number: m.number, name: m.name }))
  }, [bundle.marks, race.horses, source.forecast.marks])

  const resultCaption = useMemo(() => {
    if (!hasConfirmedResult) return null
    if (isChunichiResult) return chunichiLockedCaption(race)
    if (resultMarks.length > 0) {
      return buildGradedResultCaption({
        raceName: race.raceName,
        marks: resultMarks,
        results: race.results ?? [],
        horses: race.horses,
        payouts: race.payouts,
      })
    }
    return null
  }, [hasConfirmedResult, isChunichiResult, race, resultMarks])

  const defaultXReplyText = bundle.xReplyText || xThreadReplyText()
  const xText = xTextOverrides[effectivePhase] ?? bundle.xPostText
  const xReplyText = xReplyOverrides[effectivePhase] ?? defaultXReplyText
  const igCaption = igCaptionOverrides[effectivePhase] ?? bundle.igCaptionText

  // Canvas画像生成（ブラウザクライアント側で即時描画・全3フェーズ自動切替）
  useEffect(() => {
    let raf = 0
    raf = window.requestAnimationFrame(() => {
      setIgSlides(renderInstagramSlides(bundle))
      if (bundle.phase === "result") {
        const dataUrl = isChunichiResult
          ? renderChunichiResultXDataUrl()
          : renderGradedResultXDataUrl({
              race,
              marks: resultMarks,
              gradeLabel: bundle.gradeBadge,
            })
        const slug = race.meetingDate || "graded"
        setXSlides([
          {
            id: "x-result-portrait",
            index: 1,
            title: "重賞レース結果報告カード（X縦長 1080×1350）",
            subtitle: "確定着順・確定払戻金・的中バッジ・AIデータ振り返り・反省",
            filename: isChunichiResult
              ? "chunichi-shimbun-hai-g3-result-x-portrait.png"
              : `graded-result-${slug}-${race.raceNo}r-x-portrait.png`,
            width: 1080,
            height: 1350,
            dataUrl,
          },
        ])
      } else {
        setXSlides(renderXSlides(bundle))
      }
    })
    return () => window.cancelAnimationFrame(raf)
  }, [bundle, isChunichiResult, race, resultMarks])

  const activeSlides = mode === "instagram" ? igSlides : xSlides
  const zoomSlide = useMemo(
    () => activeSlides.find((s) => s.id === zoomSlideId) ?? null,
    [activeSlides, zoomSlideId]
  )
  const xCharCount = xText.length
  const xReplyCharCount = xReplyText.length
  const xIntentHref = useMemo(() => buildXIntentUrl(xText), [xText])
  const xReplyIntentHref = useMemo(() => buildXIntentUrl(xReplyText), [xReplyText])

  async function copyResult(target: "x" | "ig", text: string) {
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
    setResultCopied(target)
    window.setTimeout(() => {
      setResultCopied((prev) => (prev === target ? null : prev))
    }, 2000)
  }

  async function copyText(target: "x" | "x-reply" | "ig", text: string) {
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
    if (downloadingAll || activeSlides.length === 0) return
    setDownloadingAll(true)
    try {
      // iOS Safari かつ複数ファイル共有可能な場合は一気にネイティブ共有シートへ
      if (isTouchIosDevice() && typeof navigator !== "undefined" && typeof navigator.share === "function") {
        const files = activeSlides
          .map((s) => dataUrlToFile(s.dataUrl, s.filename))
          .filter((f): f is File => f !== null)
        if (files.length > 0 && typeof navigator.canShare === "function" && navigator.canShare({ files })) {
          try {
            await navigator.share({
              files,
              title: `${bundle.raceName} SNS投稿画像`,
            })
            return
          } catch (err) {
            if (err instanceof DOMException && err.name === "AbortError") return
          }
        }
      }
      for (const slide of activeSlides) {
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
      labelledBy="graded-sns-modal-title"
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
                  {bundle.gradeBadge}
                </span>
                <span className="rounded border border-white/35 bg-black/20 px-2 py-0.5 text-[10px] font-bold text-white">
                  【{isInstagram ? igPhaseLabel : xPhaseLabel}】
                </span>
              </div>
              <h2
                id="graded-sns-modal-title"
                className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 font-heading text-lg font-bold text-white sm:text-2xl"
              >
                <span>{bundle.raceName}</span>
                <span className="text-xs font-medium text-white/80">{bundle.courseSummary}</span>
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

          {/* 段階切替ステップUI（Instagram：2段階 ／ X：3段階） */}
          <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            {isInstagram ? (
              <div
                role="tablist"
                aria-label="Instagram投稿段階切替"
                className="grid w-full grid-cols-2 gap-1.5 rounded-xl bg-black/25 p-1 sm:max-w-lg"
              >
                {(
                  [
                    { id: preRacePhase, step: "第1段階", label: "開催前（予想版）" },
                    { id: "result" as const, step: "第2段階", label: "確定後（結果報告版）" },
                  ] as const
                ).map((item) => {
                  const active = item.id === "result" ? effectivePhase === "result" : effectivePhase !== "result"
                  return (
                    <button
                      key={item.step}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => {
                        setPhase(item.id)
                        setZoomSlideId(null)
                      }}
                      className={cn(
                        "flex min-h-11 cursor-pointer flex-col items-center justify-center rounded-lg px-2 py-1.5 text-center transition-colors",
                        active
                          ? "bg-white text-[#C13584] shadow-sm"
                          : "text-white/90 hover:bg-white/15 hover:text-white"
                      )}
                    >
                      <span className="text-[10px] leading-tight font-extrabold opacity-80">{item.step}</span>
                      <span className="text-[11px] leading-tight font-bold sm:text-xs">{item.label}</span>
                    </button>
                  )
                })}
              </div>
            ) : (
              <div
                role="tablist"
                aria-label="X投稿段階切替"
                className="grid w-full grid-cols-3 gap-1.5 rounded-xl bg-white/10 p-1 sm:max-w-2xl"
              >
                {(
                  [
                    { id: "entries" as const, step: "第1段階", label: "開催前", sub: "予想・展望版" },
                    { id: "drawn" as const, step: "第2段階", label: "直前・更新版", sub: "オッズ確定・更新" },
                    { id: "result" as const, step: "第3段階", label: "確定後", sub: "結果・ツリー2回" },
                  ] as const
                ).map((item) => {
                  const active = effectivePhase === item.id
                  return (
                    <button
                      key={item.id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => {
                        setPhase(item.id)
                        setZoomSlideId(null)
                      }}
                      className={cn(
                        "flex min-h-12 cursor-pointer flex-col items-center justify-center rounded-lg px-1.5 py-1.5 text-center transition-colors",
                        active
                          ? "bg-white text-[#0F1419] shadow-sm"
                          : "text-white/85 hover:bg-white/15 hover:text-white"
                      )}
                    >
                      <span className="text-[10px] leading-tight font-extrabold opacity-75">{item.step}</span>
                      <span className="text-[11px] leading-tight font-bold sm:text-xs">{item.label}</span>
                      <span className="hidden text-[10px] leading-tight opacity-75 sm:inline">{item.sub}</span>
                    </button>
                  )
                })}
              </div>
            )}

            <button
              type="button"
              disabled={downloadingAll || activeSlides.length === 0}
              onClick={handleDownloadAll}
              className={cn(
                "min-h-10 shrink-0 cursor-pointer rounded-full px-4 py-2 text-xs font-extrabold shadow-sm transition hover:brightness-105 disabled:opacity-50",
                isInstagram ? "bg-white text-[#C13584]" : "bg-white text-[#0F1419]"
              )}
            >
              {downloadingAll
                ? "保存中..."
                : isInstagram
                  ? "Instagram画像をまとめて保存"
                  : "X画像を保存"}
            </button>
          </div>

          {/* コース統計ステータス */}
          <div className="mt-2 flex flex-wrap items-center gap-2 text-[11px]">
            {courseLoading ? (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-black/25 px-2.5 py-0.5 text-white/90">
                <span className="size-3 animate-spin rounded-full border-2 border-white border-t-transparent" />
                過去5年コースデータ読込中...
              </span>
            ) : bundle.courseTrends.ready ? (
              <span className="inline-flex items-center rounded-full bg-black/25 px-2.5 py-0.5 font-semibold text-white/95">
                コース統計反映済（{bundle.courseTrends.totalStarts.toLocaleString()}走）
              </span>
            ) : (
              <span className="inline-flex items-center rounded-full bg-black/25 px-2.5 py-0.5 text-white/90">
                {courseError ?? "基本データで生成済"}
              </span>
            )}
          </div>
        </div>

        {/* モーダル本文（ヘッダー固定のままこのパネル内をスクロール） */}
        <div className={cn(modalBodyClass, "space-y-5 p-4 pb-[max(1rem,env(safe-area-inset-bottom))] sm:p-6")}>
          {hasConfirmedResult && effectivePhase === "result" ? (
            <section
              className={cn(
                "rounded-2xl border p-4 text-white",
                isInstagram
                  ? "border-[#E1306C]/35 bg-gradient-to-r from-[#833AB4] via-[#C13584] to-[#E1306C]"
                  : "border-white/15 bg-[#0F1419]"
              )}
            >
              <h3 className="text-sm font-bold text-white">
                {isInstagram
                  ? "重賞レース結果報告カード（Instagram専用）"
                  : "重賞レース結果報告カード（X専用）"}
              </h3>
              <p className="mt-1 text-[11px] leading-5 text-white/85">
                確定着順（1着〜3着）・確定払戻金・的中バッジ・AIデータ振り返り・反省を収めた結果報告画像を書き出します。
              </p>
              <div className="mt-3 flex flex-wrap gap-2">
                {isInstagram ? (
                  isChunichiResult ? (
                    <button
                      type="button"
                      onClick={() => downloadChunichiResultInstagram()}
                      className="cursor-pointer rounded-full bg-white px-3.5 py-1.5 text-xs font-bold text-[#C13584]"
                    >
                      Instagram縦長（1080×1350）
                    </button>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={() =>
                          downloadGradedResultInstagram(
                            {
                              race,
                              marks: resultMarks,
                              gradeLabel: bundle.gradeBadge,
                            },
                            "portrait"
                          )
                        }
                        className="cursor-pointer rounded-full bg-white px-3.5 py-1.5 text-xs font-bold text-[#C13584]"
                      >
                        Instagram縦長（1080×1350）
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          downloadGradedResultInstagram(
                            {
                              race,
                              marks: resultMarks,
                              gradeLabel: bundle.gradeBadge,
                            },
                            "square"
                          )
                        }
                        className="cursor-pointer rounded-full border border-white/75 bg-transparent px-3.5 py-1.5 text-xs font-bold text-white"
                      >
                        Instagram正方形（1080×1080）
                      </button>
                    </>
                  )
                ) : isChunichiResult ? (
                  <button
                    type="button"
                    onClick={() => downloadChunichiResultX()}
                    className="cursor-pointer rounded-full bg-white px-3.5 py-1.5 text-xs font-bold text-[#0F1419]"
                  >
                    X縦長（1080×1350）
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() =>
                      downloadGradedResultX({
                        race,
                        marks: resultMarks,
                        gradeLabel: bundle.gradeBadge,
                      })
                    }
                    className="cursor-pointer rounded-full bg-white px-3.5 py-1.5 text-xs font-bold text-[#0F1419]"
                  >
                    X縦長（1080×1350）
                  </button>
                )}
              </div>
              {resultCaption ? (
                <div className="mt-2 flex flex-wrap gap-2">
                  {isInstagram ? (
                    <button
                      type="button"
                      onClick={() => void copyResult("ig", resultCaption.instagram)}
                      className="cursor-pointer rounded-full bg-white px-3.5 py-1.5 text-xs font-bold text-[#C13584]"
                    >
                      {resultCopied === "ig" ? "コピーしました" : "結果キャプションをコピー（Instagram専用）"}
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => void copyResult("x", resultCaption.x)}
                      className="cursor-pointer rounded-full bg-white px-3.5 py-1.5 text-xs font-bold text-[#0F1419]"
                    >
                      {resultCopied === "x" ? "コピーしました" : "結果投稿文をコピー（X専用・140文字以内）"}
                    </button>
                  )}
                </div>
              ) : null}
            </section>
          ) : null}
          {/* Xモード：全3段階共通ツリー型2回構成（1投稿目URLなし140文字以内＋2投稿目ツリー返信） */}
          {mode === "x" ? (
            <section className="space-y-4 rounded-2xl border border-[#E2DFD4] bg-white p-4 shadow-xs">
              <div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-bold text-[#1B4332]">
                      {bundle.phase === "result"
                        ? "1投稿目：結果報告ポスト（URLなし・140文字以内・編集可）"
                        : `1投稿目：メイン投稿文（URLなし・【${bundle.phaseShortLabel}】・140文字以内・編集可）`}
                    </h3>
                    <p className="text-[11px] text-[#4A5568]">
                      {bundle.phase === "result"
                        ? "確定着順・払戻・振り返り・ハッシュタグのみ（URLと誘導文は2投稿目のツリー返信へ分離しています）。"
                        : `レース名・${bundle.phaseShortLabel}表記・${bundle.phase === "entries" ? "注目馬" : "推奨印"}・ハッシュタグのみ（URLと誘導文は2投稿目へ分離しています）。`}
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
                          [effectivePhase]: null,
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
                      [effectivePhase]: e.target.value,
                    }))
                  }
                  rows={6}
                  className="mt-2.5 w-full rounded-xl border border-[#D6D3C8] bg-[#FAF9F5] p-3 text-sm leading-6 text-[#1A202C] focus:border-[#1B4332] focus:bg-white focus:outline-none"
                />
                <div className="mt-3 flex flex-wrap items-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => copyText("x", xText)}
                    className={cn(
                      "inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-full px-4 py-2.5 text-xs font-bold transition sm:text-sm",
                      copiedTarget === "x"
                        ? "bg-[#15803D] text-white"
                        : "border border-[#1B4332] bg-white text-[#1B4332] hover:bg-[#ECFDF5]"
                    )}
                  >
                    {copiedTarget === "x"
                      ? "コピーしました"
                      : bundle.phase === "result"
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
                      2投稿目：ツリー・返信欄用コメント（一言＆URL・編集可）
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
                          [effectivePhase]: null,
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
                      [effectivePhase]: e.target.value,
                    }))
                  }
                  rows={3}
                  className="mt-2.5 w-full rounded-xl border border-[#D6D3C8] bg-[#FAF9F5] p-3 text-sm leading-6 text-[#1A202C] focus:border-[#1B4332] focus:bg-white focus:outline-none"
                />
                <div className="mt-2.5 flex flex-wrap items-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => copyText("x-reply", xReplyText)}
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

          {/* Instagramモード：キャプション＆ハッシュタグ自動生成 */}
          {mode === "instagram" ? (
            <section className="rounded-2xl border border-[#E2DFD4] bg-white p-4 shadow-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-bold text-[#1B4332]">
                    Instagram キャプション ＆ ハッシュタグ（自動生成・編集可）
                  </h3>
                  <p className="text-[11px] text-[#4A5568]">
                    {bundle.phase === "result"
                      ? "確定着順・確定印・振り返り・ハッシュタグをワンタップでコピーできます。"
                      : "7枚カルーセルの目次・注目馬・ハッシュタグをワンタップでコピーできます。"}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    setIgCaptionOverrides((prev) => ({
                      ...prev,
                      [effectivePhase]: null,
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
                    [effectivePhase]: e.target.value,
                  }))
                }
                rows={9}
                className="mt-2.5 w-full rounded-xl border border-[#D6D3C8] bg-[#FAF9F5] p-3 text-sm leading-6 text-[#1A202C] focus:border-[#1B4332] focus:bg-white focus:outline-none"
              />
              <div className="mt-3 flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => copyText("ig", igCaption)}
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

          {/* スライド画像プレビュー一覧 */}
          <section className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-[#1B4332]">
                {mode === "instagram"
                  ? `Instagram カルーセルプレビュー（4:5 ／ 全7枚・${bundle.phaseLabel}）`
                  : bundle.phase === "result"
                    ? "X 結果報告カードプレビュー（縦長 1080×1350）"
                    : `X レポートプレビュー（3:4 ／ 1080×1440・${bundle.phaseLabel}）`}
              </h3>
              <span className="text-xs text-[#4A5568]">
                画像をクリック/タップすると高解像度で拡大確認できます
              </span>
            </div>

            {activeSlides.length === 0 ? (
              <div className="flex h-64 items-center justify-center rounded-2xl border border-[#E2DFD4] bg-white">
                <p className="text-sm font-medium text-[#4A5568]">高解像度画像をレンダリングしています...</p>
              </div>
            ) : (
              <div
                className={cn(
                  "grid gap-4",
                  mode === "instagram"
                    ? "grid-cols-1 sm:grid-cols-2 lg:grid-cols-3"
                    : "mx-auto grid w-full max-w-[520px] grid-cols-1"
                )}
              >
                {activeSlides.map((slide) => (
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
                        alt={`${bundle.raceName} ${slide.title}`}
                        onClick={() => setZoomSlideId(slide.id)}
                        style={{ WebkitTouchCallout: "default" }}
                        className={cn(
                          "w-full cursor-zoom-in rounded-lg border border-black/10 bg-[#14382F] object-contain shadow-sm",
                          mode === "instagram" || bundle.phase === "result" ? "aspect-[4/5]" : "aspect-[3/4]"
                        )}
                      />
                    </div>
                    <div className="flex items-center justify-between gap-2 px-3 py-2.5">
                      <span className="text-[11px] text-[#4A5568]">長押し保存OK</span>
                      <button
                        type="button"
                        onClick={() => saveSingleSlide(slide)}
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
              {mode === "instagram"
                ? "解像度 1080×1350 (4:5)"
                : bundle.phase === "result"
                  ? "解像度 1080×1350 (縦長)"
                  : "解像度 1080×1440 (3:4)"}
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
                  onClick={() => saveSingleSlide(zoomSlide)}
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
            <div className="flex items-center gap-3 pb-2">
              <button
                type="button"
                disabled={zoomSlide.index <= 1}
                onClick={() => {
                  const prev = activeSlides.find((s) => s.index === zoomSlide.index - 1)
                  if (prev) setZoomSlideId(prev.id)
                }}
                className="cursor-pointer rounded-full bg-white/15 px-4 py-1.5 text-xs font-bold text-white hover:bg-white/25 disabled:opacity-35"
              >
                ← 前の画像
              </button>
              <span className="text-xs font-semibold text-white/80 tabular-nums">
                {zoomSlide.index} / {activeSlides.length}
              </span>
              <button
                type="button"
                disabled={zoomSlide.index >= activeSlides.length}
                onClick={() => {
                  const next = activeSlides.find((s) => s.index === zoomSlide.index + 1)
                  if (next) setZoomSlideId(next.id)
                }}
                className="cursor-pointer rounded-full bg-white/15 px-4 py-1.5 text-xs font-bold text-white hover:bg-white/25 disabled:opacity-35"
              >
                次の画像 →
              </button>
            </div>
            </div>
        </ModalFrame>
      ) : null}
    </>
  )
}
