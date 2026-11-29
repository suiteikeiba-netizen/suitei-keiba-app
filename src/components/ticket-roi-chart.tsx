import { useMemo } from "react"
import { cumulativeAiTicketRoi, type CumulativeRoiPoint } from "@/lib/expectancy-roi"
import type { RaceEntry } from "@/lib/types"

const WIDTH = 320
const HEIGHT = 208
const LEFT = 40
const RIGHT = 8
const TOP = 14
const BOTTOM = 28

function shortDate(iso: string, withDay: boolean) {
  const [year, month, day] = iso.slice(0, 10).split("-")
  if (!year || !month) return iso
  const head = `${year.slice(2)}/${Number(month)}`
  return withDay ? `${head}/${Number(day)}` : head
}

function axisTicks(min: number, max: number) {
  const span = Math.max(max - min, 1)
  const rough = span / 3
  const step = rough <= 12 ? 10 : rough <= 25 ? 20 : rough <= 50 ? 25 : rough <= 100 ? 50 : Math.ceil(rough / 50) * 50
  const values = new Set<number>([100])
  for (let value = Math.ceil(min / step) * step; value <= max + 0.01; value += step) {
    if (value >= min - 0.01 && value <= max + 0.01) values.add(Math.round(value))
  }
  return [...values].sort((a, b) => a - b)
}

function Chart({ points }: { points: CumulativeRoiPoint[] }) {
  const values = points.map((point) => point.roi)
  const rawMin = Math.min(100, ...values)
  const rawMax = Math.max(100, ...values)
  const pad = Math.max(8, (rawMax - rawMin) * 0.12)
  const min = rawMin - pad
  const max = rawMax + pad
  const plotWidth = WIDTH - LEFT - RIGHT
  const plotHeight = HEIGHT - TOP - BOTTOM
  const xOf = (index: number) => LEFT + (points.length === 1 ? plotWidth / 2 : (index / (points.length - 1)) * plotWidth)
  const yOf = (value: number) => TOP + ((max - value) / (max - min)) * plotHeight
  const keptTicks: number[] = []
  for (const value of [...axisTicks(min, max)].sort((a, b) => (a === 100 ? -1 : b === 100 ? 1 : a - b))) {
    if (keptTicks.every((item) => Math.abs(yOf(item) - yOf(value)) >= 16)) keptTicks.push(value)
  }
  keptTicks.sort((a, b) => a - b)
  const spanDays = points.length > 1 ? Date.parse(points[points.length - 1].date) - Date.parse(points[0].date) : 0
  const withDay = Number.isFinite(spanDays) && spanDays < 1000 * 60 * 60 * 24 * 120
  const labelIndexes = [...new Set(points.length === 1 ? [0] : [0, Math.round((points.length - 1) / 2), points.length - 1])]
    .filter((index, position, all) => position === 0 || xOf(index) - xOf(all[position - 1]) >= 52)
  const line = points.map((point, index) => `${xOf(index).toFixed(1)},${yOf(point.roi).toFixed(1)}`).join(" ")
  const area = `${LEFT},${(TOP + plotHeight).toFixed(1)} ${line} ${(LEFT + plotWidth).toFixed(1)},${(TOP + plotHeight).toFixed(1)}`
  const latest = points[points.length - 1]

  return (
    <div className="w-full min-w-0">
      <p className="mb-2 text-sm leading-6 text-[#E6E2D8]">
        直近の累積
        <span className="mx-1 font-heading text-xl font-bold text-[#F3E2A8] tabular-nums">{latest.roi.toFixed(1)}%</span>
        <span className="text-xs text-muted-foreground">（{latest.races}レース）</span>
      </p>
      <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} className="block h-auto w-full" role="img" aria-label={`AI算出買い目の累積回収率は${latest.roi.toFixed(1)}パーセント。検証${latest.races}レース。100%が損益分岐点です。`}>
        <title>AI算出買い目の累積回収率 {latest.roi.toFixed(1)}%</title>
        {keptTicks.map((value) => (
          <g key={value}>
            <line x1={LEFT} x2={LEFT + plotWidth} y1={yOf(value)} y2={yOf(value)} stroke={value === 100 ? "#C4A15A" : "#F3E2A8"} strokeOpacity={value === 100 ? 0.9 : 0.12} strokeDasharray={value === 100 ? "4 3" : undefined} strokeWidth={value === 100 ? 1.25 : 1} />
            <text x={LEFT - 6} y={yOf(value) + 3} textAnchor="end" fill={value === 100 ? "#F3E2A8" : "#E6E2D8"} fontSize="10">
              {value}%
            </text>
          </g>
        ))}
        <polygon points={area} fill="#F3E2A8" fillOpacity="0.16" />
        <polyline points={line} fill="none" stroke="#F3E2A8" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
        <circle cx={xOf(points.length - 1)} cy={yOf(latest.roi)} r="3.5" fill="#F3E2A8" />
        {labelIndexes.map((index) => {
          const anchor = index === 0 ? "start" : index === points.length - 1 ? "end" : "middle"
          const x = index === 0 ? LEFT : index === points.length - 1 ? LEFT + plotWidth : xOf(index)
          return (
            <text key={points[index].races} x={x} y={HEIGHT - 8} textAnchor={anchor} fill="#E6E2D8" fontSize="10">
              {shortDate(points[index].date, withDay)}
            </text>
          )
        })}
      </svg>
      <p className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-[11px] leading-5 text-muted-foreground">
        <span className="inline-flex items-center gap-1.5">
          <span aria-hidden className="inline-block h-0.5 w-4 rounded-full bg-[#F3E2A8]" />
          累積回収率
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span aria-hidden className="inline-block w-4 border-t border-dashed border-[#C4A15A]" />
          損益分岐 100%
        </span>
      </p>
    </div>
  )
}

export function TicketRoiChart({ entries }: { entries: RaceEntry[] }) {
  const points = useMemo(() => cumulativeAiTicketRoi(entries), [entries])

  return (
    <section aria-label="AI算出買い目の累積回収率（検証実績）" className="relative w-full min-w-0 rounded-xl border border-[#C4A15A]/45 bg-[#0E1C16] px-3 pt-4 pb-3 shadow-[0_16px_40px_rgb(0_0_0/0.28)] sm:px-4">
      <div className="mb-3 flex flex-col gap-1.5">
        <h2 className="-mt-7 w-fit max-w-full rounded-sm border border-[#F3E2A8]/45 bg-[#07140F] px-2.5 py-1.5 text-[12px] leading-snug font-medium tracking-[0.06em] text-[#F3E2A8] sm:-mt-8 sm:text-sm">
          AI算出買い目の累積回収率（検証実績）
        </h2>
        <p className="text-[11px] leading-snug font-medium text-[#E6E2D8] sm:text-xs">
          独自スコアから自動算出した買い目の過去検証・推移データ
        </p>
        <p className="text-[11px] leading-5 text-muted-foreground">
          各レースで、その日より前の成績だけを見てスコア1位へ単勝100円を買った累積です。
        </p>
      </div>
      {points.length === 0 ? (
        <p className="py-8 text-center text-sm text-muted-foreground">集計できる検証実績がありません。</p>
      ) : (
        <Chart points={points} />
      )}
    </section>
  )
}
