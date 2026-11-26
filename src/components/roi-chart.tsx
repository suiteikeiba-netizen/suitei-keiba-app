"use client"

import { useState } from "react"
import { AccentTitle } from "@/components/section-mark"
import { Card, CardContent, CardHeader } from "@/components/ui/card"
import { roiSeries, type RoiGrain } from "@/lib/stats"
import type { RaceEntry } from "@/lib/types"
import { cn } from "@/lib/utils"

const WIDTH = 760
const HEIGHT = 182
const PAD = { l: 40, r: 12, t: 10, b: 26 }

function axisMax(values: number[]) {
  const peak = Math.max(120, ...values)
  return Math.ceil(peak / 20) * 20
}

export function RoiChart({ entries }: { entries: RaceEntry[] }) {
  const [open, setOpen] = useState(true)
  const [grain, setGrain] = useState<RoiGrain>("month")
  const [active, setActive] = useState<number | null>(null)
  const points = roiSeries(entries, grain)
  const maxY = axisMax(points.flatMap((point) => [point.summary.winRoi, point.summary.placeRoi]))
  const innerW = WIDTH - PAD.l - PAD.r
  const innerH = HEIGHT - PAD.t - PAD.b
  const xAt = (index: number) =>
    points.length <= 1 ? PAD.l + innerW / 2 : PAD.l + (index / (points.length - 1)) * innerW
  const yAt = (value: number) => PAD.t + innerH - (value / maxY) * innerH
  const line = (pick: (index: number) => number) =>
    points
      .map((point, index) => {
        const command = index === 0 ? "M" : "L"
        return `${command}${xAt(index).toFixed(1)},${yAt(pick(index)).toFixed(1)}`
      })
      .join(" ")
  const ticks = Array.from({ length: Math.floor(maxY / 20) + 1 }, (_, index) => index * 20)
  const labelStep = points.length > 16 ? Math.ceil(points.length / 8) : 1
  const focus = active !== null && points[active] ? points[active] : points.at(-1) ?? null

  function focusIndex(event: React.MouseEvent<SVGSVGElement>) {
    if (points.length === 0) return
    const rect = event.currentTarget.getBoundingClientRect()
    const x = ((event.clientX - rect.left) / rect.width) * WIDTH
    if (points.length === 1) {
      setActive(0)
      return
    }
    const ratio = (x - PAD.l) / innerW
    const index = Math.round(ratio * (points.length - 1))
    setActive(Math.min(points.length - 1, Math.max(0, index)))
  }

  return (
    <Card>
      <CardHeader className="gap-3 sm:flex-row sm:items-start sm:justify-between">
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen((current) => !current)}
          className="min-w-0 text-left"
        >
          <AccentTitle
            as="span"
            title="回収率の推移"
            description="クリックで開閉。点線は100%の基準です。"
          />
        </button>
        <div className="inline-flex rounded-xl bg-muted/80 p-1" role="radiogroup" aria-label="推移の単位">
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
              onClick={() => {
                setGrain(id)
                setActive(null)
              }}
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
      </CardHeader>
      {open ? (
      <CardContent className="space-y-2 border-t pt-4">
        {points.length === 0 ? (
          <p className="py-10 text-center text-sm text-muted-foreground">
            条件に一致するデータがありません。
          </p>
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-4 text-xs">
              <span className="inline-flex items-center gap-1.5">
                <span className="h-0.5 w-5 bg-primary" />
                単勝回収率
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-0.5 w-5 bg-[#b0893e]" />
                複勝回収率
              </span>
              <span className="inline-flex items-center gap-1.5 text-muted-foreground">
                <span className="w-5 border-t border-dashed border-[#b0893e]" />
                100%
              </span>
              {focus ? (
                <span className="ml-auto tabular-nums text-muted-foreground">
                  {focus.label}　単勝 {focus.summary.winRoi.toFixed(1)}%　複勝{" "}
                  {focus.summary.placeRoi.toFixed(1)}%　{focus.summary.starts}走
                </span>
              ) : null}
            </div>
            <svg
              viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
              className="h-auto w-full"
              role="img"
              aria-label={`${grain === "year" ? "年別" : "月別"}の単勝回収率と複勝回収率`}
              onMouseMove={focusIndex}
              onMouseLeave={() => setActive(null)}
            >
              {ticks.map((tick) => (
                <g key={tick}>
                  <line
                    x1={PAD.l}
                    x2={WIDTH - PAD.r}
                    y1={yAt(tick)}
                    y2={yAt(tick)}
                    stroke="currentColor"
                    className="text-border"
                    strokeWidth={tick === 100 ? 0 : 1}
                  />
                  <text
                    x={PAD.l - 8}
                    y={yAt(tick) + 4}
                    textAnchor="end"
                    className="fill-muted-foreground"
                    fontSize="11"
                  >
                    {tick}
                  </text>
                </g>
              ))}
              <line
                x1={PAD.l}
                x2={WIDTH - PAD.r}
                y1={yAt(100)}
                y2={yAt(100)}
                stroke="#b0893e"
                strokeDasharray="5 5"
                strokeWidth="1.5"
              />
              <path d={line((index) => points[index].summary.placeRoi)} fill="none" stroke="#b0893e" strokeWidth="2.5" />
              <path d={line((index) => points[index].summary.winRoi)} fill="none" stroke="currentColor" className="text-primary" strokeWidth="2.5" />
              {points.map((point, index) => (
                <g key={point.key}>
                  <circle cx={xAt(index)} cy={yAt(point.summary.placeRoi)} r={active === index ? 4.5 : 3} fill="#b0893e" />
                  <circle cx={xAt(index)} cy={yAt(point.summary.winRoi)} r={active === index ? 4.5 : 3} className="fill-primary" />
                  {index % labelStep === 0 || index === points.length - 1 ? (
                    <text
                      x={xAt(index)}
                      y={HEIGHT - 12}
                      textAnchor="middle"
                      className="fill-muted-foreground"
                      fontSize="11"
                    >
                      {point.label}
                    </text>
                  ) : null}
                </g>
              ))}
              {active !== null && points[active] ? (
                <line
                  x1={xAt(active)}
                  x2={xAt(active)}
                  y1={PAD.t}
                  y2={HEIGHT - PAD.b}
                  stroke="currentColor"
                  className="text-primary/40"
                  strokeDasharray="3 3"
                />
              ) : null}
            </svg>
          </>
        )}
      </CardContent>
      ) : null}
    </Card>
  )
}
