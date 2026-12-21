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
  const [phase, setPhase] = useState<SnsRacePhase>(() => resolveSnsRacePhase(source.race))
  const [mode, setMode] = useState<SnsMode>(() =>
    initialMode ??
    (raceHasConfirmedResult(source.race) || showChunichiResultButtons(source.race.raceName, source.race.meetingDate)
      ? "x"
      : "instagram")
  )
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

  const bundle = useMemo(
    () => buildGradedSnsBundle(source, courseReport, phase),
    [courseReport, phase, source]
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
  const xText = xTextOverrides[phase] ?? bundle.xPostText
  const xReplyText = xReplyOverrides[phase] ?? defaultXReplyText
  const igCaption = igCaptionOverrides[phase] ?? bundle.igCaptionText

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
        {/* モーダルヘッダー（スクロールしても画面上部に固定） */}
        <div className={cn(modalHeaderClass, "border-b border-[#E2DFD4] bg-[#14382F] px-4 py-3.5 text-[#F6F3EA] sm:px-6")}>
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <h2
                id="graded-sns-modal-title"
                className="flex flex-wrap items-center gap-2 font-heading text-xl font-bold text-white sm:text-2xl"
              >
                <span className="rounded bg-[#E4C56A] px-1.5 py-0.5 text-xs font-extrabold text-[#14382F]">
                  {bundle.gradeBadge}
                </span>
                <span className="rounded border border-[#E4C56A]/65 bg-white/10 px-2 py-0.5 text-xs font-bold text-[#E4C56A]">
                  【{bundle.phaseLabel}】
                </span>
                <span>{bundle.raceName}</span>
                <span className="text-xs font-medium text-[#F6F3EA]/80">{bundle.courseSummary}</span>
              </h2>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="閉じる"
              className="min-h-9 shrink-0 cursor-pointer rounded-md border border-[#E4C56A]/45 bg-white/10 px-2 py-1 text-[11px] font-bold leading-none text-[#F6F3EA] hover:bg-white/20"
            >
              × 閉じる
            </button>
          </div>

          {/* 3段階手動フェーズ切替 ＆ コース統計バッジ */}
          <div className="mt-3 flex flex-wrap items-center gap-2 text-[11px]">
            <div
              role="group"
              aria-label="出力フェーズ切替"
              className="inline-flex items-center gap-1 rounded-full bg-black/25 p-0.5"
            >
              {(
                [
                  { id: "entries", label: "出走馬確定" },
                  { id: "drawn", label: "枠順確定" },
                  { id: "result", label: "結果報告" },
                ] as const
              ).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setPhase(item.id)
                    setZoomSlideId(null)
                  }}
                  className={cn(
                    "cursor-pointer rounded-full px-2.5 py-1 text-[11px] font-bold transition-colors",
                    phase === item.id
                      ? "bg-[#E4C56A] text-[#14382F]"
                      : "text-[#F6F3EA]/85 hover:bg-white/10 hover:text-white"
                  )}
                >
                  {item.label}
                </button>
              ))}
            </div>
            {courseLoading ? (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-white/12 px-2.5 py-1 text-[#E4C56A]">
                <span className="size-3 animate-spin rounded-full border-2 border-[#E4C56A] border-t-transparent" />
                過去5年コースデータ読込中...
              </span>
            ) : bundle.courseTrends.ready ? (
              <span className="inline-flex items-center rounded-full bg-[#ECFDF5]/15 px-2.5 py-1 font-semibold text-[#86EFAC] ring-1 ring-[#86EFAC]/35">
                コース統計反映済（{bundle.courseTrends.totalStarts.toLocaleString()}走）
              </span>
            ) : (
              <span className="inline-flex items-center rounded-full bg-amber-500/20 px-2.5 py-1 text-amber-200">
                {courseError ?? "基本データで生成済"}
              </span>
            )}
          </div>

          {/* 2モード切替タブ */}
          <div className="mt-2 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div
              role="tablist"
              aria-label="SNSモード切替"
              className="grid w-full grid-cols-2 gap-1.5 rounded-xl bg-black/25 p-1 sm:w-auto sm:min-w-[26rem]"
            >
              <button
                type="button"
                role="tab"
                aria-selected={mode === "instagram"}
                onClick={() => {
                  setMode("instagram")
                  setZoomSlideId(null)
                }}
                className={cn(
                  "cursor-pointer rounded-lg px-3 py-2 text-xs font-bold transition-colors sm:text-sm",
                  mode === "instagram"
                    ? "bg-[#E4C56A] text-[#14382F] shadow-sm"
                    : "text-[#F6F3EA]/85 hover:bg-white/10 hover:text-white"
                )}
              >
                Instagram用（4:5・7枚）
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={mode === "x"}
                onClick={() => {
                  setMode("x")
                  setZoomSlideId(null)
                }}
                className={cn(
                  "cursor-pointer rounded-lg px-3 py-2 text-xs font-bold transition-colors sm:text-sm",
                  mode === "x"
                    ? "bg-[#E4C56A] text-[#14382F] shadow-sm"
                    : "text-[#F6F3EA]/85 hover:bg-white/10 hover:text-white"
                )}
              >
                {bundle.phase === "result"
                  ? "X（旧Twitter）用（縦長1080×1350＋結果文）"
                  : "X（旧Twitter）用（3:4・1枚＋2段ツリー文）"}
              </button>
            </div>

            <button
              type="button"
              disabled={downloadingAll || activeSlides.length === 0}
              onClick={handleDownloadAll}
              className="cursor-pointer rounded-full bg-[#E4C56A] px-3.5 py-1.5 text-xs font-extrabold text-[#14382F] shadow-sm transition hover:brightness-105 disabled:opacity-50"
            >
              {downloadingAll
                ? "保存中..."
                : mode === "instagram"
                  ? "全7枚をまとめて保存"
                  : "保存"}
            </button>
          </div>
        </div>

        {/* モーダル本文（ヘッダー固定のままこのパネル内をスクロール） */}
        <div className={cn(modalBodyClass, "space-y-5 p-4 pb-[max(1rem,env(safe-area-inset-bottom))] sm:p-6")}>
          {hasConfirmedResult ? (
            <section className="rounded-2xl border border-[#C6A15A]/45 bg-[#14382F] p-4 text-[#F6F3EA]">
              <h3 className="text-sm font-bold text-[#E4C56A]">重賞レース結果報告カード（X縦長・Instagram用）</h3>
              <p className="mt-1 text-[11px] leading-5 text-[#F6F3EA]/80">
                確定着順（1着〜3着）・確定払戻金・的中バッジ・AIデータ振り返り・反省を収めた縦長結果報告画像を書き出します。
              </p>
              <div className="mt-3 flex flex-wrap gap-2">
                {isChunichiResult ? (
                  <>
                    <button
                      type="button"
                      onClick={() => downloadChunichiResultX()}
                      className="cursor-pointer rounded-full bg-[#E4C56A] px-3.5 py-1.5 text-xs font-bold text-[#14382F]"
                    >
                      X縦長（1080×1350）
                    </button>
                    <button
                      type="button"
                      onClick={() => downloadChunichiResultInstagram()}
                      className="cursor-pointer rounded-full border border-[#E4C56A]/70 bg-transparent px-3.5 py-1.5 text-xs font-bold text-[#E4C56A]"
                    >
                      Instagram縦長（1080×1350）
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() =>
                        downloadGradedResultX({
                          race,
                          marks: resultMarks,
                          gradeLabel: bundle.gradeBadge,
                        })
                      }
                      className="cursor-pointer rounded-full bg-[#E4C56A] px-3.5 py-1.5 text-xs font-bold text-[#14382F]"
                    >
                      X縦長（1080×1350）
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
                      className="cursor-pointer rounded-full border border-[#E4C56A]/70 bg-transparent px-3.5 py-1.5 text-xs font-bold text-[#E4C56A]"
                    >
                      Instagram正方形（1080×1080）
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
                          "portrait"
                        )
                      }
                      className="cursor-pointer rounded-full border border-[#E4C56A]/70 bg-transparent px-3.5 py-1.5 text-xs font-bold text-[#E4C56A]"
                    >
                      Instagram縦長（1080×1350）
                    </button>
                  </>
                )}
              </div>
              {resultCaption ? (
                <div className="mt-2 flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => void copyResult("x", resultCaption.x)}
                    className="cursor-pointer rounded-full bg-white px-3.5 py-1.5 text-xs font-bold text-[#14382F]"
                  >
                    {resultCopied === "x" ? "コピーしました" : "結果投稿文をコピー（X・URLなし1回完結）"}
                  </button>
                  <button
                    type="button"
                    onClick={() => void copyResult("ig", resultCaption.instagram)}
                    className="cursor-pointer rounded-full bg-white px-3.5 py-1.5 text-xs font-bold text-[#14382F]"
                  >
                    {resultCopied === "ig" ? "コピーしました" : "結果キャプションをコピー（Instagram用）"}
                  </button>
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
                          [phase]: null,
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
                      [phase]: e.target.value,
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
                          [phase]: null,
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
                      [phase]: e.target.value,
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
                      [phase]: null,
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
                    [phase]: e.target.value,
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
                      : "bg-[#1B4332] text-white hover:bg-[#235340]"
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
                        className="cursor-pointer rounded-full bg-[#1B4332] px-3.5 py-1.5 text-xs font-bold text-white transition hover:bg-[#235340]"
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
