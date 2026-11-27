"use client"

import { useLayoutEffect, useRef, useState } from "react"
import { AccentTitle } from "@/components/section-mark"
import { Card, CardContent, CardHeader } from "@/components/ui/card"
import { roiSeries, type RoiGrain, type RoiPoint } from "@/lib/stats"
import type { RaceEntry } from "@/lib/types"
import { cn } from "@/lib/utils"

const CLIP_MAX = 300
const PAD_R = 14
const PAD_T = 16
const PAD_B = 36
const PLOT_H = 214

type ScaleMode = "clip" | "full"

function fullAxisMax(peak: number) {
  const target = Math.max(peak, 100)
  if (target <= 120) return 120
  const padded = target * 1.08
  const rough = padded / 4
  const pow = 10 ** Math.floor(Math.log10(rough))
  const step = [1, 2, 2.5, 5, 10].map((n) => n * pow).find((n) => n >= rough) ?? 10 * pow
  return Math.ceil(padded / step) * step
}

function fullTicks(max: number) {
  const rough = max / 4
  const pow = 10 ** Math.floor(Math.log10(Math.max(rough, 1)))
  const step = [1, 2, 2.5, 5, 10].map((n) => n * pow).find((n) => n >= rough) ?? pow * 10
  const ticks: number[] = []
  for (let value = 0; value <= max + step * 0.01; value += step) {
    ticks.push(Math.round(value))
  }
  if (ticks[ticks.length - 1] !== max) ticks.push(max)
  if (max >= 100 && !ticks.includes(100)) ticks.push(100)
  return [...new Set(ticks)]
    .filter((tick, _, all) => {
      if (tick === 0 || tick === 100 || tick === max) return true
      const gap = Math.abs(tick - 100) / max
      return gap >= 0.08 || !all.includes(100)
    })
    .sort((a, b) => a - b)
}

function spacedTicks(ticks: number[], yOf: (value: number) => number) {
  const ceiling = Math.max(...ticks)
  const priority = [...ticks].sort((a, b) => {
    const rank = (value: number) => (value === 0 || value === ceiling ? 0 : value === 100 ? 1 : 2)
    return rank(a) - rank(b) || a - b
  })
  const kept: number[] = []
  for (const tick of priority) {
    const y = yOf(tick)
    if (kept.some((other) => Math.abs(yOf(other) - y) < 16)) continue
    kept.push(tick)
  }
  return kept.sort((a, b) => a - b)
}

function labelIndexes(count: number) {
  if (count <= 0) return []
  if (count <= 2) return Array.from({ length: count }, (_, index) => index)
  return [0, Math.floor(count / 2), count - 1]
}

function formatRoi(value: number) {
  return `${value.toFixed(1)}%`
}

function RateValue({ value }: { value: number }) {
  const hot = value >= 100
  const low = value <= 50
  return (
    <span
      className={cn(
        "inline-flex items-baseline rounded-md px-1.5 py-0.5 font-heading text-2xl leading-none tabular-nums",
        low
          ? "bg-rose-50 font-bold text-rose-700"
          : hot
            ? "bg-profit font-bold text-profit-foreground ring-1 ring-[#d4b15a]"
            : "font-semibold text-foreground"
      )}
    >
      {value.toFixed(1)}
      <span className="ml-0.5 text-xs font-medium">%</span>
    </span>
  )
}

export function RoiChart({ entries, compact = false }: { entries: RaceEntry[]; compact?: boolean }) {
  const plotH = compact ? 112 : PLOT_H
  const [open, setOpen] = useState(true)
  const [grain, setGrain] = useState<RoiGrain>("month")
  const [scaleMode, setScaleMode] = useState<ScaleMode>("clip")
  const [activeState, setActiveState] = useState<{ key: string; index: number } | null>(null)
  const plotRef = useRef<HTMLDivElement>(null)
  const [plotWidth, setPlotWidth] = useState(360)

  const points = roiSeries(entries, grain)
  const seriesKey = `${grain}:${points.length}:${points[0]?.key ?? ""}:${points.at(-1)?.key ?? ""}`
  const active = activeState && activeState.key === seriesKey ? activeState.index : null
  const selected = active ?? (points.length > 0 ? points.length - 1 : -1)
  const focus: RoiPoint | null = selected >= 0 ? points[selected] : null

  const peak = points.reduce(
    (max, point) => Math.max(max, point.summary.winRoi, point.summary.placeRoi),
    0
  )
  const maxY = scaleMode === "clip" ? CLIP_MAX : fullAxisMax(peak)
  const ticks = spacedTicks(scaleMode === "clip" ? [0, 100, 200, 300] : fullTicks(maxY), (value) => {
    const shown = Math.max(0, Math.min(maxY, value))
    return PAD_T + (plotH - PAD_T - PAD_B) - (shown / maxY) * (plotH - PAD_T - PAD_B)
  })
  const padLeft = String(Math.round(maxY)).length >= 4 ? 62 : 52
  const shownLabels = new Set(labelIndexes(points.length))

  useLayoutEffect(() => {
    if (!open || points.length === 0) return
    const el = plotRef.current
    if (!el) return
    const apply = () => {
      const next = Math.max(280, Math.round(el.clientWidth))
      setPlotWidth((current) => (current === next ? current : next))
    }
    apply()
    const observer = new ResizeObserver(apply)
    observer.observe(el)
    return () => observer.disconnect()
  }, [open, points.length])

  const innerW = Math.max(1, plotWidth - padLeft - PAD_R)
  const innerH = plotH - PAD_T - PAD_B
  const xAt = (index: number) =>
    points.length <= 1 ? padLeft + innerW / 2 : padLeft + (index / (points.length - 1)) * innerW
  const yAt = (value: number) => {
    const shown = Math.max(0, Math.min(maxY, value))
    return PAD_T + innerH - (shown / maxY) * innerH
  }
  const plotY = (value: number) => yAt(scaleMode === "clip" ? Math.min(value, CLIP_MAX) : value)
  const line = (pick: (point: RoiPoint) => number) =>
    points
      .map((point, index) => {
        const command = index === 0 ? "M" : "L"
        return `${command}${xAt(index).toFixed(1)},${plotY(pick(point)).toFixed(1)}`
      })
      .join(" ")

  function band(index: number) {
    if (points.length <= 1) return { x: padLeft, w: innerW }
    const left = index === 0 ? padLeft : (xAt(index - 1) + xAt(index)) / 2
    const right = index === points.length - 1 ? plotWidth - PAD_R : (xAt(index) + xAt(index + 1)) / 2
    return { x: left, w: Math.max(0, right - left) }
  }

  return (
    <Card size={compact ? "sm" : "default"} className={compact ? "!py-1.5" : undefined}>
      <CardHeader className={cn("sm:flex-row sm:items-center sm:justify-between", compact ? "flex-row items-center gap-1" : "gap-2")}>
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen((current) => !current)}
          className="min-w-0 text-left"
        >
          <AccentTitle
            as="span"
            title="回収率の推移"
            description={compact ? undefined : "点をタップすると詳細を表示します。赤の破線は100%の基準です。"}
            titleClassName={compact ? "text-base" : undefined}
          />
        </button>
        <div className={cn("flex items-center justify-end gap-1", compact ? "flex-nowrap" : "flex-wrap gap-2")}>
          <div className="inline-flex rounded-xl bg-muted/80 p-0.5" role="group" aria-label="縦軸の上限">
            {(
              [
                ["clip", compact ? "300%" : "上限300%表示"],
                ["full", compact ? "全体" : "全体表示"],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                aria-pressed={scaleMode === id}
                onClick={() => setScaleMode(id)}
                className={cn(
                  "rounded-lg px-2.5 py-1.5 text-xs font-medium",
                  scaleMode === id
                    ? "bg-card text-foreground shadow-sm ring-1 ring-foreground/10"
                    : "text-muted-foreground hover:text-foreground"
                )}
              >
                {label}
              </button>
            ))}
          </div>
          <div className="inline-flex rounded-xl bg-muted/80 p-0.5" role="radiogroup" aria-label="推移の単位">
            {(
              [
                ["month", "月別"],
                ["year", "年別"],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                role="radio"
                aria-checked={grain === id}
                onClick={() => setGrain(id)}
                className={cn(
                  "rounded-lg px-3 py-1.5 text-xs font-medium",
                  grain === id
                    ? "bg-card text-primary shadow-sm ring-1 ring-foreground/10"
                    : "text-muted-foreground hover:text-foreground"
                )}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      </CardHeader>
      {open ? (
        <CardContent className={compact ? "space-y-1 border-t pt-2" : "space-y-3 border-t pt-4"}>
          {points.length === 0 ? (
            <p className="py-10 text-center text-sm text-muted-foreground">
              条件に一致するデータがありません。
            </p>
          ) : (
            <>
              <div className={cn("flex items-center text-xs", compact ? "gap-x-3" : "flex-wrap gap-x-4 gap-y-1")}>
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-0.5 w-5 bg-primary" />
                  単勝回収率
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-0.5 w-5 bg-[#b0893e]" />
                  複勝回収率
                </span>
                <span className="inline-flex items-center gap-1.5 font-medium text-[#f43f5e]">
                  <span className="w-5 border-t border-dashed border-[#f43f5e]" />
                  100%
                </span>
                {!compact && scaleMode === "clip" && peak > CLIP_MAX ? (
                  <span className="text-muted-foreground">
                    {grain === "year" ? "300%を超える年は上端に揃えています" : "300%を超える月は上端に揃えています"}
                  </span>
                ) : null}
              </div>

              {focus && (!compact || active !== null) ? (
                <dl className="grid grid-cols-2 gap-3 rounded-xl bg-muted/50 px-3 py-3 ring-1 ring-foreground/10">
                  <div className="min-w-0">
                    <dt className="text-[11px] text-muted-foreground">{grain === "year" ? "対象年" : "対象年月"}</dt>
                    <dd className="mt-1 truncate font-heading text-xl leading-none tabular-nums">{focus.label}</dd>
                  </div>
                  <div className="min-w-0">
                    <dt className="text-[11px] text-muted-foreground">対象レース数</dt>
                    <dd className="mt-1 font-heading text-2xl leading-none tabular-nums">
                      {focus.summary.starts}
                      <span className="ml-0.5 text-sm font-medium text-muted-foreground">走</span>
                    </dd>
                  </div>
                  <div className="min-w-0">
                    <dt className="text-[11px] text-muted-foreground">単勝回収率</dt>
                    <dd className="mt-1">
                      <RateValue value={focus.summary.winRoi} />
                    </dd>
                  </div>
                  <div className="min-w-0">
                    <dt className="text-[11px] text-muted-foreground">複勝回収率</dt>
                    <dd className="mt-1">
                      <RateValue value={focus.summary.placeRoi} />
                    </dd>
                  </div>
                </dl>
              ) : null}

              <div ref={plotRef} className="w-full">
                <svg
                  viewBox={`0 0 ${plotWidth} ${plotH}`}
                  className="block h-auto w-full touch-manipulation"
                  role="img"
                  aria-label={`${grain === "year" ? "年別" : "月別"}の単勝回収率と複勝回収率。${focus ? `${focus.label}は単勝${formatRoi(focus.summary.winRoi)}、複勝${formatRoi(focus.summary.placeRoi)}` : ""}`}
                >
                  {ticks.map((tick) => (
                    <g key={tick}>
                      {tick !== 100 ? (
                        <line
                          x1={padLeft}
                          x2={plotWidth - PAD_R}
                          y1={yAt(tick)}
                          y2={yAt(tick)}
                          stroke="currentColor"
                          className={tick === 0 ? "text-border" : "text-border/70"}
                          strokeWidth={tick === 0 ? 1.25 : 1}
                        />
                      ) : null}
                      <text
                        x={padLeft - 8}
                        y={yAt(tick)}
                        textAnchor="end"
                        dominantBaseline="middle"
                        fontSize="12"
                        fontWeight={tick === 100 ? 700 : 500}
                        fill={tick === 100 ? "#f43f5e" : "currentColor"}
                        className={tick === 100 ? undefined : "text-muted-foreground"}
                      >
                        {tick}%
                      </text>
                    </g>
                  ))}
                  <line
                    x1={padLeft}
                    x2={plotWidth - PAD_R}
                    y1={yAt(100)}
                    y2={yAt(100)}
                    stroke="#f43f5e"
                    strokeDasharray="5 4"
                    strokeWidth="1.75"
                  />
                  <path
                    d={line((point) => point.summary.placeRoi)}
                    fill="none"
                    stroke="#b0893e"
                    strokeWidth="2.5"
                    strokeLinejoin="round"
                    strokeLinecap="round"
                  />
                  <path
                    d={line((point) => point.summary.winRoi)}
                    fill="none"
                    stroke="currentColor"
                    className="text-primary"
                    strokeWidth="2.5"
                    strokeLinejoin="round"
                    strokeLinecap="round"
                  />
                  {points.map((point, index) => {
                    const winClipped = scaleMode === "clip" && point.summary.winRoi > CLIP_MAX
                    const placeClipped = scaleMode === "clip" && point.summary.placeRoi > CLIP_MAX
                    const isOn = index === selected
                    return (
                      <g key={point.key}>
                        {placeClipped ? (
                          <circle
                            cx={xAt(index)}
                            cy={plotY(point.summary.placeRoi)}
                            r={7}
                            fill="none"
                            stroke="#f43f5e"
                            strokeWidth="1.25"
                          />
                        ) : null}
                        {winClipped ? (
                          <circle
                            cx={xAt(index)}
                            cy={plotY(point.summary.winRoi)}
                            r={7}
                            fill="none"
                            stroke="#f43f5e"
                            strokeWidth="1.25"
                          />
                        ) : null}
                        <circle
                          cx={xAt(index)}
                          cy={plotY(point.summary.placeRoi)}
                          r={isOn ? 4.5 : 3}
                          fill="#b0893e"
                          stroke="var(--card)"
                          strokeWidth={isOn ? 2 : 0}
                        />
                        <circle
                          cx={xAt(index)}
                          cy={plotY(point.summary.winRoi)}
                          r={isOn ? 4.5 : 3}
                          className="fill-primary"
                          stroke="var(--card)"
                          strokeWidth={isOn ? 2 : 0}
                        />
                        {shownLabels.has(index) ? (
                          <text
                            x={xAt(index)}
                            y={plotH - 12}
                            textAnchor={
                              points.length <= 1 ? "middle" : index === 0 ? "start" : index === points.length - 1 ? "end" : "middle"
                            }
                            fontSize="11"
                            fill="currentColor"
                            className="text-muted-foreground"
                          >
                            {point.label}
                          </text>
                        ) : null}
                      </g>
                    )
                  })}
                  {points.map((point, index) => {
                    const hit = band(index)
                    return (
                      <rect
                        key={`${point.key}-hit`}
                        x={hit.x}
                        y={PAD_T}
                        width={hit.w}
                        height={innerH}
                        fill={index === selected ? "rgba(55, 110, 80, 0.08)" : "transparent"}
                        className="cursor-pointer"
                        onClick={() => setActiveState({ key: seriesKey, index })}
                      >
                        <title>{`${point.label} 単勝 ${formatRoi(point.summary.winRoi)} 複勝 ${formatRoi(point.summary.placeRoi)}`}</title>
                      </rect>
                    )
                  })}
                  {selected >= 0 ? (
                    <line
                      x1={xAt(selected)}
                      x2={xAt(selected)}
                      y1={PAD_T}
                      y2={plotH - PAD_B}
                      stroke="currentColor"
                      className="text-primary/55"
                      strokeDasharray="3 3"
                      pointerEvents="none"
                    />
                  ) : null}
                </svg>
              </div>
            </>
          )}
        </CardContent>
      ) : null}
    </Card>
  )
}
